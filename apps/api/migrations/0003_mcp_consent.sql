-- A consent page is bound to the signed-in Aura account independently of its browser cookie.
CREATE TABLE auth_mcp_consents (
  handle_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_mcp_consents_expiry ON auth_mcp_consents(expires_at);
