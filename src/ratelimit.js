// In-memory rate limit: MAX запросов за WINDOW_MS на IP, скользящее окно.
// Без зависимостей. Ограничение: один инстанс = одна память (масштабирование — в Redis, см. п.14).

const MAX = Number(process.env.RATE_LIMIT_MAX || 5);
const WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 3_600_000);

function limiter({ max, windowMs, now = Date.now }) {
  const hits = new Map();
  // Раз в 10 минут выметаем мёртвые ключи, чтобы Map не рос от случайных IP.
  const sweeper = setInterval(() => {
    const at = now();
    for (const [key, arr] of hits) {
      if (!arr.some(t => at - t < windowMs)) hits.delete(key);
    }
  }, 600_000);
  sweeper.unref();

  const middleware = (req, res, next) => {
    if (!max || max <= 0) return next();
    const at = now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const arr = (hits.get(key) || []).filter(t => at - t < windowMs);
    if (arr.length >= max) {
      hits.set(key, arr);
      const retryAfter = Math.max(1, Math.ceil((windowMs - (at - arr[0])) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: `Слишком много запросов: лимит ${max} за ${Math.round(windowMs / 60000)} мин. Повторите через ${retryAfter} с.`,
      });
    }
    arr.push(at);
    hits.set(key, arr);
    next();
  };
  return { middleware, hits };
}

const defaultLimiter = limiter({ max: MAX, windowMs: WINDOW_MS });
export const rateLimit = defaultLimiter.middleware;

// Отдельные in-memory лимиты для роутов с другим окном (один инстанс = одна память).
export function createRateLimit(options) {
  return limiter(options).middleware;
}

// для юнит-тестов
export function _resetHits() { defaultLimiter.hits.clear(); }
