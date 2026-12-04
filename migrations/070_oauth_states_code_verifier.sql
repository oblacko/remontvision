-- PKCE code_verifier хранится на сервере рядом с одноразовым OAuth state.
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS code_verifier TEXT;
