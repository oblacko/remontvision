// Вход через VK ID по OAuth 2.1 с обязательным PKCE (S256).
// Redirect URI: ${APP_URL}/api/auth/vk/callback — должен совпадать с настройкой приложения.
// VK_CLIENT_SECRET — optional service_token конфиденциального приложения VK ID.
// Актуальные endpoint'ы и параметры: https://id.vk.com/about/business/go/docs/ru/vkid/latest/vk-id/connection/api-description
import crypto from 'node:crypto';
import { q } from './db.js';
import { log } from './openrouter.js';
import { grantCredits } from './payments.js';
import { directFetch } from './proxy.js';
import { startSession } from './auth.js';
import { appBaseUrl } from './oauth.js';

const STATE_COOKIE = 'rv_oauth_state';
const STATE_TTL_MIN = 10;
const VK_AUTHORIZE_URL = 'https://id.vk.ru/authorize';
const VK_TOKEN_URL = 'https://id.vk.ru/oauth2/auth';
const VK_USER_INFO_URL = 'https://id.vk.ru/oauth2/user_info';

function clientId() {
  return process.env.VK_CLIENT_ID || '';
}

function serviceToken() {
  return process.env.VK_CLIENT_SECRET || '';
}

export function vkConfigured() {
  return Boolean(clientId());
}

function oauthError(message, status = 400, redirectTo) {
  const e = new Error(message);
  e.status = status;
  if (redirectTo) e.redirectTo = redirectTo;
  return e;
}

function vkRedirectUri(req) {
  return `${appBaseUrl(req)}/api/auth/vk/callback`;
}

function readCookie(req, name) {
  const raw = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return raw ? decodeURIComponent(raw.slice(name.length + 1)) : null;
}

// Только внутренний путь: нельзя увести редирект на чужой домен.
function safeRedirectPath(value) {
  const route = String(value || '').trim();
  if (!route.startsWith('/') || route.startsWith('//') || route.startsWith('/\\')) return '/';
  return route;
}

// 32 случайных байта дают base64url-строку на 43 символа — минимум по RFC 7636 и VK ID.
export function createVkPkcePair(randomBytes = crypto.randomBytes) {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function buildVkAuthorizeUrl({ clientId: id, redirectUri, state, codeChallenge }) {
  const url = new URL(VK_AUTHORIZE_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', 'email');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

// POST /api/auth/vk/start: verifier остаётся в БД, браузер получает только challenge.
export async function startVk({ consents, redirectTo, req, res }) {
  if (!vkConfigured()) throw oauthError('Вход через VK ID не настроен', 503);
  const state = crypto.randomBytes(24).toString('base64url');
  const { codeVerifier, codeChallenge } = createVkPkcePair();
  await q.createOauthState(state, 'vk', consents || {}, safeRedirectPath(redirectTo), STATE_TTL_MIN, codeVerifier);
  const secure = appBaseUrl(req).startsWith('https') ? '; Secure' : '';
  res.append('Set-Cookie', `${STATE_COOKIE}=${encodeURIComponent(state)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${STATE_TTL_MIN * 60}${secure}`);
  return {
    url: buildVkAuthorizeUrl({
      clientId: clientId(),
      redirectUri: vkRedirectUri(req),
      state,
      codeChallenge,
    }),
  };
}

export async function exchangeVkCode({
  clientId: id,
  serviceToken: secret,
  redirectUri,
  code,
  deviceId,
  state,
  codeVerifier,
  fetchImpl = directFetch,
}) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: String(code),
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
    client_id: id,
    device_id: String(deviceId),
    state: String(state),
  });
  // В документации VK ID секрет конфиденциального приложения называется service_token.
  if (secret) body.set('service_token', secret);

  let tokenRes;
  try {
    tokenRes = await fetchImpl(VK_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch {
    throw oauthError('Не удалось связаться с VK ID', 502);
  }
  if (!tokenRes.ok) throw oauthError(`VK ID не выдал токен (${tokenRes.status})`, 502);
  let tokenJson;
  try {
    tokenJson = await tokenRes.json();
  } catch {
    throw oauthError('VK ID вернул некорректный ответ на обмен кода', 502);
  }
  if (!tokenJson.access_token) throw oauthError('VK ID не выдал access_token', 502);
  if (tokenJson.state !== String(state)) throw oauthError('VK ID вернул токен с неверным state', 502);
  return tokenJson;
}

function decodeIdTokenPayload(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}

export async function fetchVkProfile({ clientId: id, accessToken, idToken, fetchImpl = directFetch }) {
  let failureStatus = 0;
  try {
    const infoRes = await fetchImpl(VK_USER_INFO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, access_token: accessToken }).toString(),
    });
    if (!infoRes.ok) {
      failureStatus = infoRes.status;
    } else {
      try {
        const info = await infoRes.json();
        if (info.user && typeof info.user === 'object' && !Array.isArray(info.user)) return info.user;
      } catch {
        // Ниже пробуем профиль из id_token, если VK вернул не JSON.
      }
    }
  } catch {
    // userinfo — основной источник; временная недоступность допускает fallback ниже.
  }

  // Подпись здесь не проверяется: payload используется только как резервные поля профиля.
  // Сам id_token получен сервером напрямую от VK ID вместе с access_token.
  const fallback = decodeIdTokenPayload(idToken);
  if (fallback) return fallback;
  const suffix = failureStatus ? ` (${failureStatus})` : '';
  throw oauthError(`Не удалось получить профиль VK ID${suffix}`, 502);
}

// GET /api/auth/vk/callback: одноразовый state, обмен кода, вход/регистрация, сессия.
export async function completeVkLogin({ query, req, res }) {
  const code = query?.code;
  const state = query?.state;
  const deviceId = query?.device_id;
  const cookieState = readCookie(req, STATE_COOKIE);
  const st = state ? await q.consumeOauthState(String(state), 'vk') : null;
  const redirectTo = safeRedirectPath(st?.redirect_to || '/');
  // State расходуется атомарно и дополнительно сверяется с cookie против login CSRF.
  if (!st) throw oauthError('Ссылка входа устарела, попробуйте ещё раз', 400, redirectTo);
  if (!cookieState || cookieState !== String(state)) throw oauthError('Проверка state не пройдена', 400, redirectTo);
  if (!code) throw oauthError('VK ID не вернул код авторизации', 400, redirectTo);
  if (!deviceId) throw oauthError('VK ID не вернул device_id', 400, redirectTo);

  let tokenJson;
  let profile;
  try {
    tokenJson = await exchangeVkCode({
      clientId: clientId(),
      serviceToken: serviceToken(),
      redirectUri: vkRedirectUri(req),
      code: String(code),
      deviceId: String(deviceId),
      state: String(state),
      codeVerifier: st.code_verifier,
    });
    profile = await fetchVkProfile({
      clientId: clientId(),
      accessToken: tokenJson.access_token,
      idToken: tokenJson.id_token,
    });
  } catch (e) {
    if (!e.redirectTo) e.redirectTo = redirectTo;
    throw e;
  }

  // user_id из token-ответа получен по серверному каналу; userinfo уточняет профиль и email.
  const tokenSub = String(tokenJson.user_id || '').trim();
  const profileSub = String(profile.user_id || '').trim();
  if (tokenSub && profileSub && tokenSub !== profileSub) {
    throw oauthError('VK ID вернул разные идентификаторы пользователя', 502, redirectTo);
  }
  const sub = tokenSub || profileSub;
  if (!sub) throw oauthError('VK ID не вернул идентификатор пользователя', 502, redirectTo);
  const email = String(profile.email || '').trim().toLowerCase() || null;

  // 1) уже привязанный аккаунт → 2) склейка по e-mail → 3) новый пользователь.
  let user = null;
  const identity = await q.findIdentity('vk', sub);
  if (identity) {
    user = { id: identity.user_id, email: identity.user_email };
  } else if (email) {
    user = await q.findUserByEmail(email);
  }
  let isNew = false;
  if (!user) {
    try {
      user = await q.createUser(email);
      isNew = true;
      log({ event: 'user_created', provider: 'vk', user_id: user.id, email });
      await grantCredits(user.id, 2, 'signup_bonus');
    } catch (e) {
      // Два первых входа с одним email могут одновременно не найти пользователя.
      // Проигравший читает победившую запись вместо второго signup и ошибки unique.
      if (!email || e.code !== '23505') throw e;
      user = await q.findUserByEmail(email);
      if (!user) throw e;
    }
  }
  await q.addIdentity(user.id, 'vk', sub, email);
  if (isNew) {
    // Для NULL email unique-ограничения нет: после гонки перечитываем identity,
    // чтобы обе сессии вели в аккаунт, который выиграл UNIQUE(provider, provider_sub).
    const bound = await q.findIdentity('vk', sub);
    if (bound && bound.user_id !== user.id) {
      user = { id: bound.user_id, email: bound.user_email };
      isNew = false;
    }
  }
  await startSession(user, req, res);
  log({ event: 'login', provider: 'vk', user_id: user.id, email, is_new: isNew });
  return { user, isNew, consents: st.consents || {}, redirectTo };
}
