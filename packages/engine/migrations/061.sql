ALTER TABLE mr_mcp_oauth_refresh
  ADD COLUMN IF NOT EXISTS replaced_by_hash text REFERENCES mr_mcp_oauth_refresh(token_hash) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS grace_until timestamptz,
  ADD COLUMN IF NOT EXISTS grace_ciphertext text;

CREATE INDEX IF NOT EXISTS mr_mcp_oauth_refresh_grant_idx
  ON mr_mcp_oauth_refresh (grant_id);
