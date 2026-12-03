import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, closeTestApp } from '../support/app.js';
import { api } from '../support/helpers.js';
import { q, pool } from '../../src/db.js';

process.env.TELEGRAM_BOT_TOKEN = '123:test-token';
process.env.TELEGRAM_BOT_NAME = 'remontvision_test_bot';

const { confirmLoginToken } = await import('../../src/tglogin.js');

after(closeTestApp);

const CONSENTS = { offer: true, privacy: true, cross_border: true };
const TELEGRAM_ID = 848400;

function responseCookies(res) {
  return res.headers.getSetCookie?.() || [res.headers.get('set-cookie')].filter(Boolean);
}

function namedCookie(res, name) {
  const raw = responseCookies(res).find(value => value.startsWith(`${name}=`));
  assert.ok(raw, `missing ${name} cookie`);
  return { raw, pair: raw.split(';')[0] };
}

async function createLink(app) {
  const res = await api(app.url, '/api/auth/telegram/link', {
    method: 'POST',
    body: { consents: CONSENTS },
  });
  assert.equal(res.status, 200);
  const browser = namedCookie(res, 'rv_tg_browser');
  assert.match(browser.raw, /Path=\/api\/auth\/telegram/);
  assert.match(browser.raw, /HttpOnly/);
  assert.match(browser.raw, /SameSite=Strict/);
  assert.match(browser.raw, /Max-Age=600/);
  const browserSecret = decodeURIComponent(browser.pair.slice('rv_tg_browser='.length));
  assert.match(browserSecret, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(browserSecret, res.json.token);
  return { ...res.json, browserCookie: browser.pair, browserSecret };
}

function sessionCookie(res) {
  return namedCookie(res, 'rv_sid').pair;
}

test('deep-link login creates a session, identity, bonus and legal acceptances once', async () => {
  const app = await createTestApp();
  const link = await createLink(app);
  assert.match(link.token, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(link.url, `https://t.me/remontvision_test_bot?start=auth_${link.token}`);
  assert.equal(link.expires_in, 600);

  const created = await pool.query('SELECT * FROM telegram_login_tokens WHERE token = $1', [link.token]);
  assert.equal(created.rows[0].status, 'pending');
  assert.deepEqual(created.rows[0].consents, CONSENTS);
  assert.match(created.rows[0].browser_hash, /^[0-9a-f]{64}$/);
  assert.notEqual(created.rows[0].browser_hash, link.browserSecret);

  const pending = await api(app.url, `/api/auth/telegram/link/${link.token}`, { cookie: link.browserCookie });
  assert.equal(pending.status, 200);
  assert.deepEqual(pending.json, { status: 'pending' });

  assert.equal(await confirmLoginToken(link.token, {
    telegramUserId: TELEGRAM_ID,
    username: 'deep_link_user',
  }), true);
  assert.equal(await confirmLoginToken(link.token, {
    telegramUserId: TELEGRAM_ID,
    username: 'deep_link_user',
  }), true);
  assert.equal(await confirmLoginToken(link.token, {
    telegramUserId: TELEGRAM_ID + 1,
    username: 'other_user',
  }), false);

  const noCookie = await api(app.url, `/api/auth/telegram/link/${link.token}`);
  assert.equal(noCookie.status, 403);
  assert.deepEqual(noCookie.json, { error: 'Откройте ссылку входа в том же браузере' });
  let afterRejected = await pool.query('SELECT status FROM telegram_login_tokens WHERE token = $1', [link.token]);
  assert.equal(afterRejected.rows[0].status, 'confirmed');

  const otherLink = await createLink(app);
  const wrongCookie = await api(app.url, `/api/auth/telegram/link/${link.token}`, { cookie: otherLink.browserCookie });
  assert.equal(wrongCookie.status, 403);
  assert.deepEqual(wrongCookie.json, { error: 'Откройте ссылку входа в том же браузере' });
  afterRejected = await pool.query('SELECT status FROM telegram_login_tokens WHERE token = $1', [link.token]);
  assert.equal(afterRejected.rows[0].status, 'confirmed');

  const loggedIn = await api(app.url, `/api/auth/telegram/link/${link.token}`, { cookie: link.browserCookie });
  assert.equal(loggedIn.status, 200);
  assert.deepEqual(loggedIn.json, { status: 'ok', is_new: true });
  const cookie = sessionCookie(loggedIn);

  const identity = await q.findIdentity('telegram', String(TELEGRAM_ID));
  assert.ok(identity);
  assert.equal(identity.user_email, null);
  assert.equal(await q.creditBalance(identity.user_id), 2);
  const me = await api(app.url, '/api/me', { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.json.balance, 2);

  const legal = await pool.query(
    'SELECT document, context FROM legal_acceptances WHERE user_id = $1 ORDER BY document',
    [identity.user_id],
  );
  assert.deepEqual(legal.rows, [
    { document: 'cross_border', context: 'signup' },
    { document: 'offer', context: 'signup' },
    { document: 'privacy', context: 'signup' },
  ]);
  const consumed = await pool.query(
    "SELECT status, consumed_at IS NOT NULL AS consumed FROM telegram_login_tokens WHERE token = $1",
    [link.token],
  );
  assert.deepEqual(consumed.rows, [{ status: 'consumed', consumed: true }]);
  assert.equal(await confirmLoginToken(link.token, {
    telegramUserId: TELEGRAM_ID,
    username: 'deep_link_user',
  }), false);

  const sessionsBefore = await pool.query('SELECT COUNT(*)::int AS n FROM sessions');
  const repeated = await api(app.url, `/api/auth/telegram/link/${link.token}`, { cookie: link.browserCookie });
  assert.equal(repeated.status, 410);
  assert.deepEqual(repeated.json, { error: 'Ссылка входа истекла' });
  const sessionsAfter = await pool.query('SELECT COUNT(*)::int AS n FROM sessions');
  assert.equal(sessionsAfter.rows[0].n, sessionsBefore.rows[0].n);
  assert.equal(await q.creditBalance(identity.user_id), 2);
});

test('a second deep-link logs into the existing Telegram account without another bonus', async () => {
  const app = await createTestApp();
  const first = await createLink(app);
  await confirmLoginToken(first.token, { telegramUserId: TELEGRAM_ID, username: 'same_user' });
  const firstLogin = await api(app.url, `/api/auth/telegram/link/${first.token}`, { cookie: first.browserCookie });
  assert.equal(firstLogin.json.is_new, true);

  const second = await createLink(app);
  await confirmLoginToken(second.token, { telegramUserId: TELEGRAM_ID, username: 'same_user' });
  const secondLogin = await api(app.url, `/api/auth/telegram/link/${second.token}`, { cookie: second.browserCookie });
  assert.equal(secondLogin.status, 200);
  assert.deepEqual(secondLogin.json, { status: 'ok', is_new: false });

  const identity = await q.findIdentity('telegram', String(TELEGRAM_ID));
  const users = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  assert.equal(users.rows[0].n, 1);
  assert.equal(await q.creditBalance(identity.user_id), 2);
});

test('parallel polls with the browser cookie create only one session', async () => {
  const app = await createTestApp();
  const link = await createLink(app);
  await confirmLoginToken(link.token, { telegramUserId: TELEGRAM_ID, username: 'race_user' });

  const responses = await Promise.all([
    api(app.url, `/api/auth/telegram/link/${link.token}`, { cookie: link.browserCookie }),
    api(app.url, `/api/auth/telegram/link/${link.token}`, { cookie: link.browserCookie }),
  ]);
  assert.deepEqual(responses.map(res => res.status).sort((a, b) => a - b), [200, 410]);
  const rejected = responses.find(res => res.status === 410);
  assert.deepEqual(rejected.json, { error: 'Ссылка входа истекла' });

  const sessions = await pool.query('SELECT COUNT(*)::int AS n FROM sessions');
  const users = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  assert.equal(sessions.rows[0].n, 1);
  assert.equal(users.rows[0].n, 1);
  const identity = await q.findIdentity('telegram', String(TELEGRAM_ID));
  assert.equal(await q.creditBalance(identity.user_id), 2);
});

test('an unknown token returns 410 without creating a session', async () => {
  const app = await createTestApp();
  const res = await api(app.url, `/api/auth/telegram/link/${'x'.repeat(32)}`);
  assert.equal(res.status, 410);
  assert.deepEqual(res.json, { error: 'Ссылка входа истекла' });
  assert.deepEqual(res.headers.getSetCookie?.() || [], []);
});

test('an expired token cannot be confirmed or consumed', async () => {
  const app = await createTestApp();
  const link = await createLink(app);
  await pool.query(
    "UPDATE telegram_login_tokens SET created_at = now() - interval '11 minutes' WHERE token = $1",
    [link.token],
  );

  assert.equal(await confirmLoginToken(link.token, { telegramUserId: TELEGRAM_ID }), false);
  const res = await api(app.url, `/api/auth/telegram/link/${link.token}`, { cookie: link.browserCookie });
  assert.equal(res.status, 410);
  assert.deepEqual(res.json, { error: 'Ссылка входа истекла' });
  assert.equal(await q.findIdentity('telegram', String(TELEGRAM_ID)), null);
  const users = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  assert.equal(users.rows[0].n, 0);
});

test('link without all consents returns 400 and stores nothing', async () => {
  const app = await createTestApp();
  const res = await api(app.url, '/api/auth/telegram/link', {
    method: 'POST',
    body: { consents: { offer: true } },
  });
  assert.equal(res.status, 400);
  const tokens = await pool.query('SELECT COUNT(*)::int AS n FROM telegram_login_tokens');
  assert.equal(tokens.rows[0].n, 0);
});
