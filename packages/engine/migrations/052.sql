-- Forward migration 052: An app can sign in with the address of a document it
-- publishes, instead of registering (OAuth Client ID Metadata Documents). Its
-- record in `mr_mcp_oauth_clients` is a stored copy of that document, and this
-- column says until when the copy may be used. NULL means the app registered.
-- Preserves 001..051 immutability.

ALTER TABLE mr_mcp_oauth_clients ADD COLUMN IF NOT EXISTS document_expires_at timestamptz;
