// Одноразовые ссылки входа через deep-link Telegram-бота.
// db.js загружается лениво: чистые unit-тесты не создают пул Postgres.
import crypto from 'node:crypto';

const BOT_NAME = process.env.TELEGRAM_BOT_NAME || '';
export const TELEGRAM_LOGIN_TTL_SEC = 600;

let storePromise;
function defaultStore() {
  storePromise ||= import('./db.js').then(({ q }) => q);
  return storePromise;
}

export function createLoginToken() {
  const token = crypto.randomBytes(24).toString('base64url');
  return {
    token,
    url: `https://t.me/${BOT_NAME}?start=auth_${token}`,
    expires_in: TELEGRAM_LOGIN_TTL_SEC,
  };
}

export async function confirmLoginToken(token, { telegramUserId, username }, store) {
  const db = store || await defaultStore();
  const row = await db.confirmTelegramLoginToken(token, telegramUserId, username || null);
  return Boolean(row);
}

export async function consumeConfirmedToken(token, store) {
  const db = store || await defaultStore();
  const row = await db.consumeTelegramLoginToken(token);
  if (!row) return null;
  return {
    telegramUserId: String(row.telegram_user_id),
    username: row.username || null,
    consents: row.consents || {},
  };
}
