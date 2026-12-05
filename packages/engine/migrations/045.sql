-- Forward migration 045: Persist optional non-secret display profile fields on mr_identities
-- so signed-in browser sessions can render verified email, handle, and avatar instead of raw workspace IDs.
-- Preserves 001..044 immutability and leaves all existing rows intact.

ALTER TABLE mr_identities
  ADD COLUMN IF NOT EXISTS email text CHECK (email IS NULL OR length(email) BETWEEN 3 AND 254),
  ADD COLUMN IF NOT EXISTS handle text CHECK (handle IS NULL OR length(handle) BETWEEN 1 AND 120),
  ADD COLUMN IF NOT EXISTS avatar_url text CHECK (
    avatar_url IS NULL
    OR (length(avatar_url) BETWEEN 8 AND 2048 AND avatar_url LIKE 'https://%')
  );
