-- No credentials, names, photos or raw Telegram assertions are persisted.
CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  telegram_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (user_id = 'tg:' || telegram_id)
);
CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);

CREATE TABLE auth_oidc_flows (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_oidc_flows_expiry ON auth_oidc_flows(expires_at);

CREATE TABLE auth_init_replays (
  assertion_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_init_replays_expiry ON auth_init_replays(expires_at);
