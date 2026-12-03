import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// telegramauth.js тянет db.js (и payments.js), которые падают без RV_DATABASE_URL.
// Соединение не открывается: тестируем только чистую verifyTelegramAuth без БД.
process.env.RV_DATABASE_URL = process.env.RV_DATABASE_URL || 'postgres://test:test@127.0.0.1:5432/test';

// verifyTelegramAuth — чистая функция: токен передаётся параметром, env и БД не нужны.
const { verifyTelegramAuth } = await import('../src/telegramauth.js');

const TOKEN = '123:test-token';
const NOW = 1_800_000_000_000; // фиксированное «сейчас», чтобы тесты не зависели от часов
const NOW_SEC = Math.floor(NOW / 1000);

// Тот же алгоритм, что описан в документации Telegram Login Widget:
// data-check-string = key=value (кроме hash), отсортированные по ключу, через \n;
// secret = sha256(token); hash = HMAC_SHA256(data-check-string, secret) hex.
function signPayload(fields, token = TOKEN) {
  const dataCheck = Object.keys(fields)
    .sort()
    .map(k => `${k}=${fields[k]}`)
    .join('\n');
  const secret = crypto.createHash('sha256').update(token).digest();
  return crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
}

function validPayload(overrides = {}) {
  const fields = {
    id: 424242,
    first_name: 'Иван',
    last_name: 'Тестов',
    username: 'ivan_test',
    photo_url: 'https://t.me/i/userpic/320/ivan.jpg',
    auth_date: NOW_SEC - 10,
    ...overrides,
  };
  return { ...fields, hash: signPayload(fields) };
}

test('valid payload passes and returns sub and profile', () => {
  const res = verifyTelegramAuth(validPayload(), { token: TOKEN, now: NOW });
  assert.equal(res.ok, true);
  assert.equal(res.sub, '424242');
  assert.equal(res.profile.username, 'ivan_test');
  assert.equal(res.profile.first_name, 'Иван');
});

test('wrong hash is rejected', () => {
  const payload = validPayload();
  payload.hash = signPayload(payload, '123:another-token');
  const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
  assert.equal(res.ok, false);
});

test('tampered field breaks the signature', () => {
  const payload = validPayload();
  payload.username = 'evil_user';
  const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
  assert.equal(res.ok, false);
});

test('stale auth_date is rejected', () => {
  const payload = validPayload({ auth_date: NOW_SEC - 301 });
  const res = verifyTelegramAuth(payload, { token: TOKEN, maxAgeSec: 300, now: NOW });
  assert.equal(res.ok, false);
});

test('fresh auth_date within ttl passes', () => {
  const payload = validPayload({ auth_date: NOW_SEC - 299 });
  const res = verifyTelegramAuth(payload, { token: TOKEN, maxAgeSec: 300, now: NOW });
  assert.equal(res.ok, true);
});

test('auth_date from the future is rejected', () => {
  const payload = validPayload({ auth_date: NOW_SEC + 3600 });
  const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
  assert.equal(res.ok, false);
});

test('missing hash is rejected', () => {
  const payload = validPayload();
  delete payload.hash;
  const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
  assert.equal(res.ok, false);
});

test('missing id is rejected', () => {
  const fields = { first_name: 'Иван', auth_date: NOW_SEC };
  const payload = { ...fields, hash: signPayload(fields) };
  const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
  assert.equal(res.ok, false);
});

test('non-scalar id is rejected', () => {
  const fields = { id: { nested: 1 }, auth_date: NOW_SEC };
  const payload = { ...fields, hash: signPayload({ ...fields, id: '[object Object]' }) };
  const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
  assert.equal(res.ok, false);
});

test('non-scalar field values are rejected, not skipped', () => {
  // По спецификации подписываются ВСЕ поля кроме hash: нестроковые значения
  // нельзя молча исключать из check-string — иначе подписанный payload можно
  // «дополнить» полем, которое HMAC не заметит.
  for (const value of [null, true, false, ['x'], { a: 1 }]) {
    const payload = { ...validPayload(), extra: value };
    const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
    assert.equal(res.ok, false, `value: ${JSON.stringify(value)}`);
    assert.equal(res.error, 'bad_field_type');
  }
});

test('invalid maxAgeSec falls back to the default ttl', () => {
  // NaN/отрицательный TTL не должен отключать проверку давности.
  const stale = validPayload({ auth_date: NOW_SEC - 301 });
  assert.equal(verifyTelegramAuth(stale, { token: TOKEN, maxAgeSec: NaN, now: NOW }).ok, false);
  assert.equal(verifyTelegramAuth(stale, { token: TOKEN, maxAgeSec: -5, now: NOW }).ok, false);
  const fresh = validPayload({ auth_date: NOW_SEC - 299 });
  assert.equal(verifyTelegramAuth(fresh, { token: TOKEN, maxAgeSec: NaN, now: NOW }).ok, true);
});

test('extra fields participate in the signature', () => {
  // Лишнее поле, подписанное ботом, — ок.
  const signed = validPayload({ extra_field: 'bonus' });
  assert.equal(verifyTelegramAuth(signed, { token: TOKEN, now: NOW }).ok, true);
  // А лишнее поле, добавленное после подписи, — подпись не сходится.
  const unsigned = validPayload();
  unsigned.injected = 'later';
  assert.equal(verifyTelegramAuth(unsigned, { token: TOKEN, now: NOW }).ok, false);
});

test('numeric id and auth_date are accepted as numbers', () => {
  // Фронт может прислать id/auth_date числами, а не строками — подпись считается по строковому виду.
  const fields = { id: 424242, auth_date: NOW_SEC - 5, first_name: 'Иван' };
  const payload = { ...fields, hash: signPayload(fields) };
  const res = verifyTelegramAuth(payload, { token: TOKEN, now: NOW });
  assert.equal(res.ok, true);
  assert.equal(res.sub, '424242');
});
