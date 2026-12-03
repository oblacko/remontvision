// Вход через Telegram Login Widget: https://core.telegram.org/widgets/login
// Ключи: TELEGRAM_BOT_TOKEN (секрет проверки подписи, наружу не отдаём),
//        TELEGRAM_BOT_NAME (публичное имя бота — фронт рисует кнопку).
// Поток: виджет на фронте → payload с hash → POST /api/auth/telegram/verify →
//        проверка HMAC-подписи токеном бота → поиск/создание юзера → наша сессия.
// State-кука, как у Яндекса, не нужна: подпись Telegram сама доказывает подлинность
// payload, а повторное использование ограничено свежестью auth_date (TTL).
import crypto from 'node:crypto';
import { q } from './db.js';
import { log } from './openrouter.js';
import { grantCredits } from './payments.js';
import { startSession } from './auth.js';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const BOT_NAME = process.env.TELEGRAM_BOT_NAME || '';
// Сколько секунд payload считается свежим. Переиспользование перехваченного
// payload возможно только внутри этого окна.
const MAX_AGE_SEC = Number(process.env.TELEGRAM_AUTH_TTL_SEC || 300);
// Допуск на расхождение часов сервера и Telegram для auth_date «из будущего».
const FUTURE_SKEW_SEC = 30;

export function telegramConfigured() {
  return Boolean(BOT_TOKEN && BOT_NAME);
}

// Имя бота публично (его видно в кнопке виджета), токен — никогда.
export function telegramBotName() {
  return BOT_NAME;
}

// Проверка подписи виджета. Чистая функция: токен и «сейчас» — параметрами,
// чтобы unit-тесты не зависели от env и часов.
// Возвращает { ok: true, sub, profile } | { ok: false, error }.
export function verifyTelegramAuth(payload, { token, maxAgeSec = 300, now = Date.now() } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'no_payload' };
  }
  const hash = typeof payload.hash === 'string' ? payload.hash : '';
  if (!hash) return { ok: false, error: 'no_hash' };
  const id = payload.id;
  // id — только скаляр: объект/массив дал бы мусорный sub вида "[object Object]".
  if ((typeof id !== 'string' && typeof id !== 'number') || String(id).trim() === '') {
    return { ok: false, error: 'no_id' };
  }
  const authDate = Number(payload.auth_date);
  if (!Number.isFinite(authDate)) return { ok: false, error: 'no_auth_date' };
  const nowSec = Math.floor(now / 1000);
  if (nowSec - authDate > maxAgeSec || authDate - nowSec > FUTURE_SKEW_SEC) {
    return { ok: false, error: 'stale_auth_date' };
  }

  // data-check-string: все поля, кроме hash, отсортированные по ключу, через \n.
  // В подпись идут только скаляры: id/auth_date фронт может прислать числами.
  const dataCheck = Object.keys(payload)
    .filter(k => k !== 'hash')
    .filter(k => typeof payload[k] === 'string' || typeof payload[k] === 'number')
    .sort()
    .map(k => `${k}=${payload[k]}`)
    .join('\n');
  // Секрет — sha256 от токена бота (двоичный digest, не hex).
  const secret = crypto.createHash('sha256').update(String(token)).digest();
  const expected = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const gotBuf = Buffer.from(hash, 'utf8');
  // timingSafeEqual требует равной длины — длину проверяем отдельно (она не секретна).
  if (expectedBuf.length !== gotBuf.length || !crypto.timingSafeEqual(expectedBuf, gotBuf)) {
    return { ok: false, error: 'bad_hash' };
  }

  const profile = {};
  for (const k of ['id', 'first_name', 'last_name', 'username', 'photo_url']) {
    if (payload[k] !== undefined && payload[k] !== null) profile[k] = String(payload[k]);
  }
  return { ok: true, sub: String(id), profile };
}

// Вход/регистрация по проверенному payload. Куку сессии ставит startSession.
// Возвращает данные для записи согласий и рефералки — их вызывает роут.
export async function completeTelegramLogin({ payload, consents, req, res }) {
  const check = verifyTelegramAuth(payload, { token: BOT_TOKEN, maxAgeSec: MAX_AGE_SEC });
  if (!check.ok) {
    log({ event: 'telegram_verify_failed', reason: check.error });
    const e = new Error('Не удалось войти через Telegram');
    e.status = 401;
    throw e;
  }

  // 1) уже привязанный аккаунт → 2) новый пользователь (email у Telegram нет).
  // Склейки по email, как у Яндекса, здесь нет — виджет email не отдаёт.
  let user = null;
  const identity = await q.findIdentity('telegram', check.sub);
  if (identity) {
    user = { id: identity.user_id, email: identity.user_email };
  }
  let isNew = false;
  if (!user) {
    user = await q.createUser(null); // email nullable
    isNew = true;
    log({ event: 'user_created', provider: 'telegram', user_id: user.id });
    await grantCredits(user.id, 2, 'signup_bonus'); // как при e-mail-регистрации
  }
  await q.addIdentity(user.id, 'telegram', check.sub, null);
  await startSession(user, req, res);
  log({ event: 'login', provider: 'telegram', user_id: user.id, is_new: isNew });
  return { user, isNew, consents: consents || {} };
}
