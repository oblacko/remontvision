import test, { after } from 'node:test';
import assert from 'node:assert/strict';

// vkauth.js тянет инфраструктурные зависимости, но unit-тесты не открывают БД:
// все внешние HTTP-вызовы получают локальный fetchImpl.
process.env.RV_DATABASE_URL = process.env.RV_DATABASE_URL || 'postgres://test:test@127.0.0.1:5432/test';
const oldClientId = process.env.VK_CLIENT_ID;
const oldClientSecret = process.env.VK_CLIENT_SECRET;

const {
  createVkPkcePair,
  buildVkAuthorizeUrl,
  exchangeVkCode,
  fetchVkProfile,
  vkConfigured,
} = await import('../src/vkauth.js');

after(() => {
  if (oldClientId === undefined) delete process.env.VK_CLIENT_ID;
  else process.env.VK_CLIENT_ID = oldClientId;
  if (oldClientSecret === undefined) delete process.env.VK_CLIENT_SECRET;
  else process.env.VK_CLIENT_SECRET = oldClientSecret;
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function unsignedJwt(payload) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none', typ: 'JWT' })}.${part(payload)}.signature`;
}

const TOKEN_RESPONSE = {
  refresh_token: 'refresh-token',
  access_token: 'access-token',
  id_token: unsignedJwt({ sub: '12345', email: 'jwt@test.local', name: 'JWT User' }),
  token_type: 'Bearer',
  expires_in: 3600,
  user_id: 12345,
  state: 'state-from-vk',
  scope: 'email',
};

const EXCHANGE_INPUT = {
  clientId: 'client-id',
  serviceToken: 'service-token',
  redirectUri: 'https://service.test/api/auth/vk/callback',
  code: 'authorization-code',
  deviceId: 'device-id',
  state: 'state-from-vk',
  codeVerifier: 'verifier-that-must-stay-server-side',
};

test('PKCE pair uses 32 random bytes and the RFC 7636 S256 challenge', () => {
  // Пример из RFC 7636: независимая эталонная пара, а не повтор алгоритма в тесте.
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const randomBytes = size => {
    assert.equal(size, 32);
    return Buffer.from(verifier, 'base64url');
  };
  const pair = createVkPkcePair(randomBytes);
  assert.equal(pair.codeVerifier, verifier);
  assert.equal(pair.codeChallenge, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(pair.codeVerifier.length, 43);
});

test('authorize URL contains OAuth 2.1 and PKCE parameters but no verifier', () => {
  const raw = buildVkAuthorizeUrl({
    clientId: 'client id',
    redirectUri: 'https://service.test/api/auth/vk/callback',
    state: '01234567890123456789012345678912',
    codeChallenge: 'challenge_value',
  });
  const url = new URL(raw);
  assert.equal(url.origin, 'https://id.vk.ru');
  assert.equal(url.pathname, '/authorize');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('client_id'), 'client id');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://service.test/api/auth/vk/callback');
  assert.equal(url.searchParams.get('scope'), 'email');
  assert.equal(url.searchParams.get('state'), '01234567890123456789012345678912');
  assert.equal(url.searchParams.get('code_challenge'), 'challenge_value');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.has('code_verifier'), false);
});

test('token exchange posts all VK-required fields and service_token', async () => {
  let request;
  const fetchImpl = async (url, options) => {
    request = { url: String(url), options };
    return jsonResponse(TOKEN_RESPONSE);
  };
  const result = await exchangeVkCode({ ...EXCHANGE_INPUT, fetchImpl });
  assert.equal(result.access_token, 'access-token');
  assert.equal(result.user_id, 12345);
  assert.equal(request.url, 'https://id.vk.ru/oauth2/auth');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const body = new URLSearchParams(request.options.body);
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('code'), 'authorization-code');
  assert.equal(body.get('code_verifier'), EXCHANGE_INPUT.codeVerifier);
  assert.equal(body.get('redirect_uri'), EXCHANGE_INPUT.redirectUri);
  assert.equal(body.get('client_id'), 'client-id');
  assert.equal(body.get('device_id'), 'device-id');
  assert.equal(body.get('state'), 'state-from-vk');
  assert.equal(body.get('service_token'), 'service-token');
  assert.equal(body.has('client_secret'), false);
});

test('token exchange omits service_token for a public application', async () => {
  let body;
  const fetchImpl = async (_url, options) => {
    body = new URLSearchParams(options.body);
    return jsonResponse(TOKEN_RESPONSE);
  };
  await exchangeVkCode({ ...EXCHANGE_INPUT, serviceToken: '', fetchImpl });
  assert.equal(body.has('service_token'), false);
});

test('token HTTP errors become sanitized 502 errors', async () => {
  const fetchImpl = async () => jsonResponse({
    error: 'invalid_grant',
    error_description: 'verifier-that-must-stay-server-side must not leak',
  }, 400);
  await assert.rejects(
    exchangeVkCode({ ...EXCHANGE_INPUT, fetchImpl }),
    error => {
      assert.equal(error.status, 502);
      assert.match(error.message, /VK ID/);
      assert.equal(error.message.includes(EXCHANGE_INPUT.codeVerifier), false);
      return true;
    },
  );
});

test('token response without access_token is rejected', async () => {
  const fetchImpl = async () => jsonResponse({ ...TOKEN_RESPONSE, access_token: '' });
  await assert.rejects(
    exchangeVkCode({ ...EXCHANGE_INPUT, fetchImpl }),
    error => error.status === 502 && /access_token/.test(error.message),
  );
});

test('token response with a different state is rejected', async () => {
  const fetchImpl = async () => jsonResponse({ ...TOKEN_RESPONSE, state: 'another-state' });
  await assert.rejects(
    exchangeVkCode({ ...EXCHANGE_INPUT, fetchImpl }),
    error => error.status === 502 && /state/.test(error.message),
  );
});

test('user_info is preferred and returns the documented user object', async () => {
  const user = {
    user_id: '12345',
    first_name: 'Иван',
    last_name: 'Петров',
    avatar: 'https://example.test/avatar.jpg',
    sex: 2,
    verified: true,
    birthday: '01.01.2000',
    email: 'User@Test.Local',
  };
  let request;
  const fetchImpl = async (url, options) => {
    request = { url: String(url), options };
    return jsonResponse({ user });
  };
  const profile = await fetchVkProfile({
    clientId: 'client-id',
    accessToken: 'access-token',
    idToken: TOKEN_RESPONSE.id_token,
    fetchImpl,
  });
  assert.deepEqual(profile, user);
  assert.equal(request.url, 'https://id.vk.ru/oauth2/user_info');
  assert.equal(request.options.method, 'POST');
  const body = new URLSearchParams(request.options.body);
  assert.equal(body.get('client_id'), 'client-id');
  assert.equal(body.get('access_token'), 'access-token');
});

test('id_token payload is a profile fallback when user_info is unavailable', async () => {
  const fetchImpl = async () => jsonResponse({ error: 'temporarily_unavailable' }, 503);
  const profile = await fetchVkProfile({
    clientId: 'client-id',
    accessToken: 'access-token',
    idToken: TOKEN_RESPONSE.id_token,
    fetchImpl,
  });
  assert.equal(profile.email, 'jwt@test.local');
  assert.equal(profile.name, 'JWT User');
});

test('user_info failure without a valid id_token is rejected', async () => {
  const fetchImpl = async () => jsonResponse({ error: 'invalid_token' }, 401);
  await assert.rejects(
    fetchVkProfile({ clientId: 'client-id', accessToken: 'bad', idToken: '', fetchImpl }),
    error => error.status === 502 && /профил/.test(error.message),
  );
});

test('VK configuration requires only client id', () => {
  delete process.env.VK_CLIENT_ID;
  delete process.env.VK_CLIENT_SECRET;
  assert.equal(vkConfigured(), false);
  process.env.VK_CLIENT_ID = 'public-client';
  assert.equal(vkConfigured(), true);
  process.env.VK_CLIENT_SECRET = 'confidential-service-token';
  assert.equal(vkConfigured(), true);
});
