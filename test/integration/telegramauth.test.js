import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createTestApp, closeTestApp } from '../support/app.js';
import { api, sha256Hex } from '../support/helpers.js';
import { q, pool } from '../../src/db.js';

// Env — до динамического import src/server.js в createTestApp: модуль telegramauth
// читает TELEGRAM_* при загрузке. Токен тестовый, не настоящий бот.
const TOKEN = '123:test-token';
process.env.TELEGRAM_BOT_TOKEN = TOKEN;
process.env.TELEGRAM_BOT_NAME = 'remontvision_test_bot';

after(closeTestApp);

const CONSENTS = { offer: true, privacy: true, cross_border: true };

// Подпись payload тем же алгоритмом, что проверяет backend (Telegram Login Widget).
function signPayload(fields) {
  const dataCheck = Object.keys(fields).sort().map(k => `${k}=${fields[k]}`).join('\n');
  const secret = crypto.createHash('sha256').update(TOKEN).digest();
  return crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
}

function tgPayload(overrides = {}) {
  const fields = {
    id: 424242,
    first_name: 'Иван',
    username: 'ivan_test',
    auth_date: Math.floor(Date.now() / 1000),
    ...overrides,
  };
  return { ...fields, hash: signPayload(fields) };
}

test('config returns configured and bot name without token', async () => {
  const app = await createTestApp();
  const res = await api(app.url, '/api/auth/telegram/config');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { configured: true, bot_name: 'remontvision_test_bot' });
});

test('verify with a valid payload creates user, identity and session', async () => {
  const app = await createTestApp();
  const res = await api(app.url, '/api/auth/telegram/verify', {
    method: 'POST',
    body: { payload: tgPayload(), consents: CONSENTS },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.is_new, true);

  const setCookie = res.headers.getSetCookie?.() || [res.headers.get('set-cookie')];
  assert.match(String(setCookie[0]), /rv_sid=/);
  const cookie = String(setCookie[0]).split(';')[0];

  const identity = await q.findIdentity('telegram', '424242');
  assert.ok(identity);
  const user = await q.getUserById(identity.user_id);
  assert.equal(user.email, null); // у Telegram нет email
  assert.equal(await q.creditBalance(user.id), 2); // signup_bonus

  const me = await api(app.url, '/api/me', { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.json.balance, 2);
});

test('repeated verify logs into the same user with is_new=false', async () => {
  const app = await createTestApp();
  const first = await api(app.url, '/api/auth/telegram/verify', {
    method: 'POST',
    body: { payload: tgPayload(), consents: CONSENTS },
  });
  assert.equal(first.json.is_new, true);

  const second = await api(app.url, '/api/auth/telegram/verify', {
    method: 'POST',
    body: { payload: tgPayload(), consents: CONSENTS },
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.is_new, false);

  const identity = await q.findIdentity('telegram', '424242');
  assert.equal((await q.creditBalance(identity.user_id)), 2); // бонус не дублируется
});

test('verify with a wrong hash returns 401', async () => {
  const app = await createTestApp();
  const payload = tgPayload();
  payload.hash = '0'.repeat(64); // валидная по форме, но неверная подпись
  const res = await api(app.url, '/api/auth/telegram/verify', {
    method: 'POST',
    body: { payload, consents: CONSENTS },
  });
  assert.equal(res.status, 401);
  assert.match(res.json.error, /Telegram/);
  assert.equal(await q.findIdentity('telegram', '424242'), null);
});

test('verify without consents returns 400 and creates nothing', async () => {
  const app = await createTestApp();
  const res = await api(app.url, '/api/auth/telegram/verify', {
    method: 'POST',
    body: { payload: tgPayload(), consents: { offer: true } },
  });
  assert.equal(res.status, 400);
  // Ни сессии, ни юзера, ни identity: согласия проверяются до логина.
  assert.deepEqual(res.headers.getSetCookie?.() || [], []);
  assert.equal(await q.findIdentity('telegram', '424242'), null);
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  assert.equal(rows[0].n, 0);
});

// Гонка первого входа: оба запроса могут не найти identity и создать по юзеру.
// Итог обязан быть один: identity привязана к одному аккаунту, и обе сессии
// ведут в него (проигравший перечитывает identity после addIdentity).
test('concurrent first logins end up in one account', async () => {
  const app = await createTestApp();
  const payload = tgPayload({ id: 777000 });
  const [r1, r2] = await Promise.all([
    api(app.url, '/api/auth/telegram/verify', { method: 'POST', body: { payload, consents: CONSENTS } }),
    api(app.url, '/api/auth/telegram/verify', { method: 'POST', body: { payload, consents: CONSENTS } }),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);

  const identity = await q.findIdentity('telegram', '777000');
  assert.ok(identity);
  const sessionUserId = async res => {
    const cookie = String((res.headers.getSetCookie?.() || [])[0]).split(';')[0];
    const sess = await q.findSession(sha256Hex(decodeURIComponent(cookie.split('=')[1])));
    return sess?.user_id;
  };
  // Обе сессии указывают на аккаунт из identity.
  assert.equal(await sessionUserId(r1), identity.user_id);
  assert.equal(await sessionUserId(r2), identity.user_id);
  // На итоговом аккаунте ровно один signup_bonus.
  assert.equal(await q.creditBalance(identity.user_id), 2);
  // Повторный вход попадает в тот же аккаунт.
  const again = await api(app.url, '/api/auth/telegram/verify', {
    method: 'POST',
    body: { payload: tgPayload({ id: 777000 }), consents: CONSENTS },
  });
  assert.equal(again.json.is_new, false);
  assert.equal(await sessionUserId(again), identity.user_id);
});
