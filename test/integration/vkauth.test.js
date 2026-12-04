import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, closeTestApp } from '../support/app.js';
import { api, sha256Hex } from '../support/helpers.js';
import { q, pool } from '../../src/db.js';

const CONSENTS = { offer: true, privacy: true, cross_border: true };
const originalFetch = globalThis.fetch;
const oldClientId = process.env.VK_CLIENT_ID;
const oldClientSecret = process.env.VK_CLIENT_SECRET;
let currentProfile = null;
let tokenBodies = [];
let vkCalls = 0;
const profilesByCode = new Map();
const profilesByAccessToken = new Map();

function unsignedJwt(payload) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none', typ: 'JWT' })}.${part(payload)}.signature`;
}

// Мокаем только VK HTTPS API; локальные запросы тестового HTTP-клиента идут в исходный fetch.
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url === 'https://id.vk.ru/oauth2/auth') {
    vkCalls++;
    const body = new URLSearchParams(init.body);
    tokenBodies.push(body);
    const configured = profilesByCode.get(body.get('code'));
    const profile = configured?.profile || currentProfile;
    const accessToken = `access-token-${body.get('code')}`;
    profilesByAccessToken.set(accessToken, { ...configured, profile });
    return new Response(JSON.stringify({
      refresh_token: 'refresh-token',
      access_token: accessToken,
      id_token: unsignedJwt({ email: profile?.email, name: 'VK User' }),
      token_type: 'Bearer',
      expires_in: 3600,
      user_id: Number(profile.user_id),
      state: body.get('state'),
      scope: 'email',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url === 'https://id.vk.ru/oauth2/user_info') {
    vkCalls++;
    const body = new URLSearchParams(init.body);
    const configured = profilesByAccessToken.get(body.get('access_token'));
    const profile = configured?.profile || currentProfile;
    return new Response(JSON.stringify({
      user: {
        user_id: String(profile.user_id),
        first_name: 'VK',
        last_name: 'User',
        avatar: null,
        sex: 0,
        verified: true,
        birthday: '',
        ...(profile.email ? { email: profile.email } : {}),
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return originalFetch(input, init);
};

after(async () => {
  globalThis.fetch = originalFetch;
  if (oldClientId === undefined) delete process.env.VK_CLIENT_ID;
  else process.env.VK_CLIENT_ID = oldClientId;
  if (oldClientSecret === undefined) delete process.env.VK_CLIENT_SECRET;
  else process.env.VK_CLIENT_SECRET = oldClientSecret;
  await closeTestApp();
});

function enableVk() {
  process.env.VK_CLIENT_ID = 'integration-client';
  process.env.VK_CLIENT_SECRET = 'integration-service-token';
}

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

async function startFlow(app, { redirectTo = '/cabinet' } = {}) {
  const res = await api(app.url, '/api/auth/vk/start', {
    method: 'POST',
    body: { consents: CONSENTS, redirect_to: redirectTo },
  });
  assert.equal(res.status, 200, res.text);
  const url = new URL(res.json.url);
  const cookies = res.headers.getSetCookie?.() || [res.headers.get('set-cookie')];
  const stateCookie = cookies.map(String).find(value => value.startsWith('rv_oauth_state='));
  assert.ok(stateCookie, res.text);
  return {
    url,
    state: url.searchParams.get('state'),
    cookie: stateCookie.split(';')[0],
    raw: res.text,
  };
}

async function callbackFlow(app, flow, { state = flow.state, code = 'vk-code', deviceId = 'vk-device' } = {}) {
  const query = new URLSearchParams({ code, state, device_id: deviceId });
  const res = await fetch(`${app.url}/api/auth/vk/callback?${query}`, {
    headers: { cookie: flow.cookie },
    redirect: 'manual',
  });
  await res.arrayBuffer();
  return res;
}

async function loginFlow(app, profile) {
  currentProfile = profile;
  tokenBodies = [];
  const flow = await startFlow(app);
  const stateRow = await pool.query('SELECT code_verifier, used_at FROM oauth_states WHERE state = $1', [flow.state]);
  const response = await callbackFlow(app, flow);
  return { flow, stateRow: stateRow.rows[0], response, tokenBody: tokenBodies[0] };
}

function location(res) {
  return new URL(res.headers.get('location'));
}

async function sessionUserId(response) {
  const cookies = response.headers.getSetCookie?.() || [response.headers.get('set-cookie')];
  const cookie = cookies.map(String).find(value => value.startsWith('rv_sid='))?.split(';')[0];
  const token = decodeURIComponent(cookie.slice('rv_sid='.length));
  const session = await q.findSession(sha256Hex(token));
  return session?.user_id;
}

test('disabled VK config hides the flow and start returns 503', async () => {
  delete process.env.VK_CLIENT_ID;
  delete process.env.VK_CLIENT_SECRET;
  const app = await createTestApp();
  const config = await api(app.url, '/api/auth/vk/config');
  assert.equal(config.status, 200);
  assert.deepEqual(config.json, { configured: false });
  const start = await api(app.url, '/api/auth/vk/start', {
    method: 'POST',
    body: { consents: CONSENTS },
  });
  assert.equal(start.status, 503);
});

test('start requires all legal consents', async () => {
  enableVk();
  const app = await createTestApp();
  const res = await api(app.url, '/api/auth/vk/start', {
    method: 'POST',
    body: { consents: { offer: true } },
  });
  assert.equal(res.status, 400);
});

test('full VK flow creates one user, binds identity, grants bonus and consumes state', async () => {
  enableVk();
  const app = await createTestApp();
  const { flow, stateRow, response, tokenBody } = await loginFlow(app, {
    user_id: '10001',
    email: 'New.VK@Test.Local',
  });

  assert.equal(flow.url.origin, 'https://id.vk.ru');
  assert.equal(flow.url.pathname, '/authorize');
  assert.equal(flow.url.searchParams.get('client_id'), 'integration-client');
  assert.equal(flow.url.searchParams.get('response_type'), 'code');
  assert.equal(flow.url.searchParams.get('scope'), 'email');
  assert.equal(flow.url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(flow.url.searchParams.get('code_challenge'));
  assert.equal(flow.url.searchParams.has('code_verifier'), false);
  assert.ok(stateRow.code_verifier);
  assert.equal(flow.raw.includes(stateRow.code_verifier), false);
  assert.equal(tokenBody.get('code_verifier'), stateRow.code_verifier);
  assert.equal(tokenBody.get('device_id'), 'vk-device');
  assert.equal(tokenBody.get('state'), flow.state);
  assert.equal(tokenBody.get('service_token'), 'integration-service-token');

  assert.equal(response.status, 302);
  const target = location(response);
  assert.equal(target.searchParams.get('auth'), 'vk');
  assert.equal(target.searchParams.get('new'), '1');
  const identity = await q.findIdentity('vk', '10001');
  assert.ok(identity);
  assert.equal(identity.user_email, 'new.vk@test.local');
  const cookies = response.headers.getSetCookie?.() || [response.headers.get('set-cookie')];
  const session = cookies.map(String).find(value => value.startsWith('rv_sid='))?.split(';')[0];
  const me = await api(app.url, '/api/me', { cookie: session });
  assert.equal(me.status, 200);
  assert.equal(me.json.balance, 2);
  const consumed = await pool.query('SELECT used_at FROM oauth_states WHERE state = $1', [flow.state]);
  assert.ok(consumed.rows[0].used_at);
});

test('VK email merges with an existing user without a duplicate', async () => {
  enableVk();
  const app = await createTestApp();
  const existing = await q.createUser('merge@test.local');
  const { response } = await loginFlow(app, { user_id: '10002', email: 'Merge@Test.Local' });
  assert.equal(response.status, 302);
  assert.equal(location(response).searchParams.get('new'), '0');
  const identity = await q.findIdentity('vk', '10002');
  assert.equal(identity.user_id, existing.id);
  const users = await pool.query('SELECT id FROM users WHERE email = $1', ['merge@test.local']);
  assert.equal(users.rowCount, 1);
});

test('repeat VK login uses the identity and the same user', async () => {
  enableVk();
  const app = await createTestApp();
  const first = await loginFlow(app, { user_id: '10003', email: 'repeat@test.local' });
  const bound = await q.findIdentity('vk', '10003');
  const second = await loginFlow(app, { user_id: '10003', email: 'repeat@test.local' });
  assert.equal(location(first.response).searchParams.get('new'), '1');
  assert.equal(location(second.response).searchParams.get('new'), '0');
  const identity = await q.findIdentity('vk', '10003');
  assert.equal(identity.user_id, bound.user_id);
  const users = await pool.query('SELECT id FROM users');
  assert.equal(users.rowCount, 1);
});

test('concurrent first VK logins put both sessions on the bound account', async () => {
  enableVk();
  const app = await createTestApp();
  currentProfile = { user_id: '10007', email: 'race@test.local' };
  const firstFlow = await startFlow(app);
  const secondFlow = await startFlow(app);
  const [first, second] = await Promise.all([
    callbackFlow(app, firstFlow),
    callbackFlow(app, secondFlow),
  ]);
  assert.equal(first.status, 302);
  assert.equal(second.status, 302);
  const identity = await q.findIdentity('vk', '10007');
  assert.ok(identity);
  assert.equal(await sessionUserId(first), identity.user_id);
  assert.equal(await sessionUserId(second), identity.user_id);
  assert.equal(await q.creditBalance(identity.user_id), 2);
});

test('concurrent first VK logins without email share the bound account', async () => {
  enableVk();
  const app = await createTestApp();
  currentProfile = { user_id: '10008' };
  const firstFlow = await startFlow(app);
  const secondFlow = await startFlow(app);
  const [first, second] = await Promise.all([
    callbackFlow(app, firstFlow),
    callbackFlow(app, secondFlow),
  ]);
  assert.equal(first.status, 302);
  assert.equal(second.status, 302);
  const identity = await q.findIdentity('vk', '10008');
  assert.ok(identity);
  assert.equal(await sessionUserId(first), identity.user_id);
  assert.equal(await sessionUserId(second), identity.user_id);
  assert.equal(await q.creditBalance(identity.user_id), 2);
});

test('mixed race binds an email-matched session to the identity owner and repeat login', async () => {
  enableVk();
  const app = await createTestApp();
  const existing = await q.createUser('mixed-race@test.local');
  const entered = deferred();
  const release = deferred();
  profilesByCode.set('mixed-existing-code', {
    profile: { user_id: '10009', email: 'mixed-race@test.local' },
  });
  profilesByCode.set('mixed-new-code', { profile: { user_id: '10009' } });
  profilesByCode.set('mixed-repeat-code', {
    profile: { user_id: '10009', email: 'mixed-race@test.local' },
  });
  const existingFlow = await startFlow(app);
  const newFlow = await startFlow(app);

  // Реальный email lookup уже завершён, а identity ещё не привязана: удерживаем
  // эту точку, пока второй callback создаст юзера и выиграет UNIQUE identity.
  const originalFindUserByEmail = q.findUserByEmail;
  q.findUserByEmail = async email => {
    const found = await originalFindUserByEmail(email);
    if (email === 'mixed-race@test.local') {
      entered.resolve();
      await release.promise;
    }
    return found;
  };
  let createdResponse;
  let existingResponse;
  try {
    const existingPromise = callbackFlow(app, existingFlow, { code: 'mixed-existing-code' });
    await entered.promise;
    try {
      createdResponse = await callbackFlow(app, newFlow, { code: 'mixed-new-code' });
    } finally {
      release.resolve();
    }
    existingResponse = await existingPromise;
  } finally {
    release.resolve();
    q.findUserByEmail = originalFindUserByEmail;
  }
  assert.equal(createdResponse.status, 302);
  assert.equal(existingResponse.status, 302);
  const identity = await q.findIdentity('vk', '10009');
  assert.ok(identity);
  assert.notEqual(identity.user_id, existing.id, 'new callback must win the identity before the gated callback');
  assert.equal(await sessionUserId(createdResponse), identity.user_id);
  assert.equal(await sessionUserId(existingResponse), identity.user_id);

  const repeatFlow = await startFlow(app);
  const repeatResponse = await callbackFlow(app, repeatFlow, { code: 'mixed-repeat-code' });
  assert.equal(repeatResponse.status, 302);
  assert.equal(await sessionUserId(repeatResponse), identity.user_id);
});

test('wrong state redirects to auth_error without calling VK', async () => {
  enableVk();
  const app = await createTestApp();
  currentProfile = { user_id: '10004', email: 'wrong-state@test.local' };
  const flow = await startFlow(app);
  const before = vkCalls;
  const response = await callbackFlow(app, flow, { state: 'wrong-state' });
  assert.equal(response.status, 302);
  assert.equal(location(response).searchParams.get('auth_error'), 'vk');
  assert.equal(vkCalls, before);
  assert.equal(await q.findUserByEmail('wrong-state@test.local'), null);
});

test('replayed state cannot create a second session', async () => {
  enableVk();
  const app = await createTestApp();
  currentProfile = { user_id: '10005', email: 'replay@test.local' };
  const flow = await startFlow(app);
  const first = await callbackFlow(app, flow);
  assert.equal(first.status, 302);
  assert.equal(location(first).searchParams.get('auth'), 'vk');
  const before = vkCalls;
  const replay = await callbackFlow(app, flow);
  assert.equal(replay.status, 302);
  assert.equal(location(replay).searchParams.get('auth_error'), 'vk');
  assert.equal(vkCalls, before);
});

test('VK profile without email still creates a user', async () => {
  enableVk();
  const app = await createTestApp();
  const { response } = await loginFlow(app, { user_id: '10006' });
  assert.equal(response.status, 302);
  assert.equal(location(response).searchParams.get('new'), '1');
  const identity = await q.findIdentity('vk', '10006');
  assert.ok(identity);
  assert.equal(identity.user_email, null);
});
