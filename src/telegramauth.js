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
// payload возможно только внутри этого окна. Невалидный env (NaN/отрицательный)
// не должен молча отключать проверку — откатываемся на дефолт.
const envTtl = Number(process.env.TELEGRAM_AUTH_TTL_SEC || 300);
const MAX_AGE_SEC = Number.isFinite(envTtl) && envTtl >= 0 ? envTtl : 300;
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
  // NaN/отрицательный TTL отключил бы проверку давности (сравнения с NaN всегда false).
  const ttl = Number.isFinite(maxAgeSec) && maxAgeSec >= 0 ? maxAgeSec : 300;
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
  if (nowSec - authDate > ttl || authDate - nowSec > FUTURE_SKEW_SEC) {
    return { ok: false, error: 'stale_auth_date' };
  }

  // По спецификации виджета подписываются ВСЕ поля кроме hash. Нестроковые и
  // нечисловые значения (объекты, массивы, null, boolean) отклоняем, а не
  // исключаем из check-string — иначе подписанный payload можно «дополнить»
  // полем, которое HMAC не заметит (malleability). id/auth_date фронт может
  // прислать числами — числа допустимы.
  for (const k of Object.keys(payload)) {
    if (k === 'hash') continue;
    const t = typeof payload[k];
    if (t !== 'string' && t !== 'number') return { ok: false, error: 'bad_field_type' };
  }
  const dataCheck = Object.keys(payload)
    .filter(k => k !== 'hash')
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

// Общий вход для HMAC-виджета и deep-link: оба пути уже проверили Telegram id.
// Куку сессии ставит startSession, согласия и рефералку применяет роут.
export async function loginTelegramUser({ sub, req, res }) {
  // 1) уже привязанный аккаунт → 2) новый пользователь (email у Telegram нет).
  // Склейки по email, как у Яндекса, здесь нет — Telegram email не отдаёт.
  let user = null;
  const identity = await q.findIdentity('telegram', sub);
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
  await q.addIdentity(user.id, 'telegram', sub, null);
  if (isNew) {
    // Гонка первого входа: два параллельных запроса оба не находят identity,
    // оба создают юзера + бонус, а UNIQUE(provider, provider_sub) пропускает
    // только одну привязку (ON CONFLICT DO NOTHING скрывает проигрыш).
    // Перечитываем: если победил другой юзер — логиним в НЕГО, чтобы обе
    // сессии вели в один аккаунт. Свой свежий юзер остаётся без identity
    // (orphan), его signup_bonus сознательно не возвращаем: случай редкий,
    // компенсация дороже потерянных 2 кредитов.
    const bound = await q.findIdentity('telegram', sub);
    if (bound && bound.user_id !== user.id) {
      user = { id: bound.user_id, email: bound.user_email };
      isNew = false;
    }
  }
  await startSession(user, req, res);
  log({ event: 'login', provider: 'telegram', user_id: user.id, is_new: isNew });
  return { user, isNew };
}

// Вход/регистрация по проверенному payload виджета.
export async function completeTelegramLogin({ payload, consents, req, res }) {
  const check = verifyTelegramAuth(payload, { token: BOT_TOKEN, maxAgeSec: MAX_AGE_SEC });
  if (!check.ok) {
    log({ event: 'telegram_verify_failed', reason: check.error });
    const e = new Error('Не удалось войти через Telegram');
    e.status = 401;
    throw e;
  }
  const result = await loginTelegramUser({ sub: check.sub, req, res });
  return { ...result, consents: consents || {} };
}
