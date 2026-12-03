import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = '123:test-token';
process.env.TELEGRAM_BOT_NAME = 'remontvision_test_bot';

const { createLoginToken, confirmLoginToken, consumeConfirmedToken } = await import('../src/tglogin.js');
const { startTelegramPolling, stopTelegramPolling } = await import('../src/tgbot.js');
const { createRateLimit } = await import('../src/ratelimit.js');

afterEach(async () => {
  await stopTelegramPolling();
});

const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const TOKEN = 'A'.repeat(32);

// Минимальный in-memory аналог атомарных q-операций: сам SQL проверяют integration-тесты.
function tokenStore(rows, now = NOW) {
  return {
    async confirmTelegramLoginToken(token, telegramUserId, username) {
      const row = rows.get(token);
      if (!row || row.createdAt <= now - 600_000) return null;
      if (row.status === 'confirmed' && row.telegram_user_id === String(telegramUserId)) return { ...row };
      if (row.status !== 'pending') return null;
      row.status = 'confirmed';
      row.telegram_user_id = String(telegramUserId);
      row.username = username;
      return { ...row };
    },
    async consumeTelegramLoginToken(token) {
      const row = rows.get(token);
      if (!row || row.status !== 'confirmed' || row.createdAt <= now - 600_000) return null;
      row.status = 'consumed';
      return { ...row };
    },
  };
}

function pendingRow(overrides = {}) {
  return {
    token: TOKEN,
    status: 'pending',
    telegram_user_id: null,
    username: null,
    consents: { offer: true, privacy: true, cross_border: true },
    createdAt: NOW - 1000,
    ...overrides,
  };
}

test('login token has 24 random bytes, bot URL and ten-minute TTL', () => {
  const first = createLoginToken();
  const second = createLoginToken();

  assert.match(first.token, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(Buffer.from(first.token, 'base64url').length, 24);
  assert.notEqual(first.token, second.token);
  assert.equal(first.url, `https://t.me/remontvision_test_bot?start=auth_${first.token}`);
  assert.equal(first.expires_in, 600);
});

test('confirm is idempotent for the same Telegram user on a fresh token', async () => {
  const rows = new Map([[TOKEN, pendingRow()]]);
  const store = tokenStore(rows);
  const profile = { telegramUserId: 424242, username: 'ivan_test' };

  assert.equal(await confirmLoginToken(TOKEN, profile, store), true);
  assert.equal(await confirmLoginToken(TOKEN, profile, store), true);
  assert.equal(rows.get(TOKEN).telegram_user_id, '424242');
  assert.equal(rows.get(TOKEN).username, 'ivan_test');
});

test('confirm rejects another Telegram user and an already consumed token', async () => {
  const rows = new Map([[TOKEN, pendingRow({ status: 'confirmed', telegram_user_id: '424242' })]]);
  const store = tokenStore(rows);

  assert.equal(await confirmLoginToken(TOKEN, { telegramUserId: 848400 }, store), false);
  rows.get(TOKEN).status = 'consumed';
  assert.equal(await confirmLoginToken(TOKEN, { telegramUserId: 424242 }, store), false);
});

test('confirm rejects an expired pending token', async () => {
  const rows = new Map([[TOKEN, pendingRow({ createdAt: NOW - 600_000 })]]);

  assert.equal(await confirmLoginToken(TOKEN, { telegramUserId: 424242 }, tokenStore(rows)), false);
  assert.equal(rows.get(TOKEN).status, 'pending');
});

test('consume returns identity and consents exactly once', async () => {
  const rows = new Map([[TOKEN, pendingRow({ status: 'confirmed', telegram_user_id: '424242', username: 'ivan_test' })]]);
  const store = tokenStore(rows);

  assert.deepEqual(await consumeConfirmedToken(TOKEN, store), {
    telegramUserId: '424242',
    username: 'ivan_test',
    consents: { offer: true, privacy: true, cross_border: true },
  });
  assert.equal(await consumeConfirmedToken(TOKEN, store), null);
});

test('consume rejects an expired confirmed token', async () => {
  const rows = new Map([[TOKEN, pendingRow({
    status: 'confirmed',
    telegram_user_id: '424242',
    createdAt: NOW - 600_001,
  })]]);

  assert.equal(await consumeConfirmedToken(TOKEN, tokenStore(rows)), null);
  assert.equal(rows.get(TOKEN).status, 'confirmed');
});

test('telegram link limiter allows ten requests per minute per IP', () => {
  let now = NOW;
  const limit = createRateLimit({ max: 10, windowMs: 60_000, now: () => now });
  const run = ip => {
    let status = 200;
    let retryAfter = null;
    let allowed = false;
    limit(
      { ip },
      { set: (name, value) => { if (name === 'Retry-After') retryAfter = value; }, status: code => { status = code; return { json: () => {} }; } },
      () => { allowed = true; },
    );
    return { status, retryAfter, allowed };
  };

  for (let i = 0; i < 10; i++) assert.equal(run('192.0.2.10').allowed, true);
  assert.deepEqual(run('192.0.2.10'), { status: 429, retryAfter: '60', allowed: false });
  assert.equal(run('192.0.2.11').allowed, true);
  now += 60_001;
  assert.equal(run('192.0.2.10').allowed, true);
});

function telegramResponse(result) {
  return {
    ok: true,
    json: async () => ({ ok: true, result }),
  };
}

function telegramMessage(updateId, text) {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      from: { id: 424242, is_bot: false, first_name: 'Иван', username: 'ivan_test' },
      chat: { id: 424242, first_name: 'Иван', username: 'ivan_test', type: 'private' },
      date: Math.floor(NOW / 1000),
      text,
    },
  };
}

test('polling confirms deep-link, greets plain start and commits offset', async () => {
  const calls = [];
  const confirmations = [];
  let updatesSent = false;
  const fetchImpl = async (url, options = {}) => {
    const payload = options.body ? JSON.parse(options.body) : {};
    const method = url.split('/').at(-1);
    calls.push({ method, payload });
    if (method === 'deleteWebhook') return telegramResponse(true);
    if (method === 'sendMessage') return telegramResponse({ message_id: calls.length });
    if (method === 'getUpdates' && !updatesSent) {
      updatesSent = true;
      return telegramResponse([
        telegramMessage(41, `/start auth_${TOKEN}`),
        telegramMessage(42, '/start'),
      ]);
    }
    if (method === 'getUpdates') {
      assert.equal(payload.offset, 43);
      await stopTelegramPolling();
      return telegramResponse([]);
    }
    throw new Error(`unexpected method ${method}`);
  };

  await startTelegramPolling({
    fetchImpl,
    confirm: async (token, profile) => {
      confirmations.push({ token, profile });
      return true;
    },
  });

  assert.deepEqual(confirmations, [{
    token: TOKEN,
    profile: { telegramUserId: 424242, username: 'ivan_test' },
  }]);
  assert.equal(calls[0].method, 'deleteWebhook');
  assert.equal(calls[0].payload.drop_pending_updates, false);
  assert.equal(calls[1].method, 'getUpdates');
  assert.equal(calls[1].payload.timeout, 30);
  const messages = calls.filter(call => call.method === 'sendMessage');
  assert.equal(messages[0].payload.text, 'Вход подтверждён — вернитесь на сайт remontvision.ru');
  assert.match(messages[1].payload.text, /https:\/\/remontvision\.ru/);
  assert.ok(messages.every(call => call.payload.chat_id === 424242));
});

test('polling ignores group chats and invalid Telegram senders', async () => {
  const calls = [];
  const confirmations = [];
  let updatesSent = false;
  const invalidUpdates = [
    telegramMessage(41, `/start auth_${TOKEN}`),
    telegramMessage(42, `/start auth_${TOKEN}`),
    telegramMessage(43, `/start auth_${TOKEN}`),
    telegramMessage(44, `/start auth_${TOKEN}`),
  ];
  invalidUpdates[0].message.chat.type = 'group';
  invalidUpdates[1].message.chat.id = 848400;
  invalidUpdates[2].message.from.is_bot = true;
  delete invalidUpdates[3].message.from;

  const fetchImpl = async (url, options = {}) => {
    const method = url.split('/').at(-1);
    calls.push(method);
    if (method === 'deleteWebhook') return telegramResponse(true);
    if (method === 'sendMessage') return telegramResponse({ message_id: 1 });
    if (method === 'getUpdates' && !updatesSent) {
      updatesSent = true;
      return telegramResponse(invalidUpdates);
    }
    if (method === 'getUpdates') {
      assert.equal(JSON.parse(options.body).offset, 45);
      await stopTelegramPolling();
      return telegramResponse([]);
    }
    throw new Error(`unexpected method ${method}`);
  };

  await startTelegramPolling({
    fetchImpl,
    confirm: async () => {
      confirmations.push(true);
      return true;
    },
  });

  assert.deepEqual(confirmations, []);
  assert.equal(calls.includes('sendMessage'), false);
});

test('sendMessage failure is logged and does not repeat a confirmed update', async () => {
  const delays = [];
  const events = [];
  let updatesSent = false;
  const fetchImpl = async (url, options = {}) => {
    const method = url.split('/').at(-1);
    if (method === 'deleteWebhook') return telegramResponse(true);
    if (method === 'sendMessage') throw new Error('send failed');
    if (method === 'getUpdates' && !updatesSent) {
      updatesSent = true;
      return telegramResponse([telegramMessage(41, `/start auth_${TOKEN}`)]);
    }
    if (method === 'getUpdates') {
      const payload = JSON.parse(options.body);
      assert.equal(payload.offset, 42);
      await stopTelegramPolling();
      return telegramResponse([]);
    }
    throw new Error(`unexpected method ${method}`);
  };

  await startTelegramPolling({
    fetchImpl,
    confirm: async () => true,
    sleep: async ms => {
      delays.push(ms);
      await stopTelegramPolling();
    },
    logger: event => events.push(event),
  });

  assert.deepEqual(delays, []);
  assert.equal(events[0].event, 'telegram_send_error');
  assert.match(events[0].error, /send failed/);
});

test('polling logs a network error, waits five seconds and retries', async () => {
  const methods = [];
  const delays = [];
  const events = [];
  let deleteAttempts = 0;
  const fetchImpl = async url => {
    const method = url.split('/').at(-1);
    methods.push(method);
    if (method === 'deleteWebhook' && ++deleteAttempts === 1) throw new Error('socket down');
    if (method === 'deleteWebhook') return telegramResponse(true);
    if (method === 'getUpdates') {
      await stopTelegramPolling();
      return telegramResponse([]);
    }
    throw new Error(`unexpected method ${method}`);
  };

  await startTelegramPolling({
    fetchImpl,
    sleep: async ms => { delays.push(ms); },
    logger: event => events.push(event),
  });

  assert.deepEqual(delays, [5000]);
  assert.deepEqual(methods, ['deleteWebhook', 'deleteWebhook', 'getUpdates']);
  assert.equal(events[0].event, 'telegram_polling_error');
  assert.match(events[0].error, /socket down/);
});

test('stop aborts an in-flight long poll without logging an error', async () => {
  let pollStarted;
  const started = new Promise(resolve => { pollStarted = resolve; });
  let pollSignal;
  const events = [];
  const fetchImpl = async (url, options = {}) => {
    const method = url.split('/').at(-1);
    if (method === 'deleteWebhook') return telegramResponse(true);
    if (method === 'getUpdates') {
      pollSignal = options.signal;
      pollStarted();
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    }
    throw new Error(`unexpected method ${method}`);
  };

  const polling = startTelegramPolling({ fetchImpl, logger: event => events.push(event) });
  await started;
  await stopTelegramPolling();
  await polling;

  assert.equal(pollSignal.aborted, true);
  assert.deepEqual(events, []);
});
