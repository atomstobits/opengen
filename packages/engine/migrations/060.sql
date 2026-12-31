-- Forward migration 060: Retain ended browser MCP OAuth requests independently of unapproved
-- client pruning so 30-day consent drop-off history survives when unapproved clients or expired
-- client-metadata document copies are cleaned up.
CREATE TABLE IF NOT EXISTS mr_mcp_oauth_ended_requests (
  id text PRIMARY KEY,
  client_id text NOT NULL,
  client_name text NOT NULL,
  redirect_uri text NOT NULL,
  resource text NOT NULL,
  scopes jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  archived_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mr_mcp_oauth_ended_requests_expiry
  ON mr_mcp_oauth_ended_requests(expires_at);
