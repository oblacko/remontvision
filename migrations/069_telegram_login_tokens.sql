-- 069_telegram_login_tokens: одноразовые deep-link входы через Telegram-бота.
-- Согласия фиксируются при создании ссылки и применяются к пользователю при consume.
CREATE TABLE IF NOT EXISTS telegram_login_tokens (
  token            TEXT PRIMARY KEY,
  browser_hash     TEXT,
  telegram_user_id BIGINT,
  username         TEXT,
  status           TEXT NOT NULL DEFAULT 'pending',
  consents         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at     TIMESTAMPTZ,
  consumed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_telegram_login_tokens_created_at
  ON telegram_login_tokens (created_at);
