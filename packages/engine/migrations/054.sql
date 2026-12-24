-- Forward migration 054: A command-line tool on a machine without a browser can sign
-- in while the person approves on another device (OAuth 2.0 Device Authorization Grant,
-- RFC 8628). Such a sign-in is an ordinary row in `mr_mcp_oauth_requests` with three
-- more values: the hash of the secret the tool asks with, the short code the person
-- compares, and the time the tool last asked. All three are NULL for every other sign-in.
-- The short code is cleared once the person has answered, so it can be given out again.
-- Preserves 001..053 immutability.

ALTER TABLE mr_mcp_oauth_requests
  ADD COLUMN IF NOT EXISTS device_code_hash text,
  ADD COLUMN IF NOT EXISTS user_code text,
  ADD COLUMN IF NOT EXISTS last_polled_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS mr_mcp_oauth_requests_device_code
  ON mr_mcp_oauth_requests(device_code_hash) WHERE device_code_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mr_mcp_oauth_requests_user_code
  ON mr_mcp_oauth_requests(user_code) WHERE user_code IS NOT NULL;
