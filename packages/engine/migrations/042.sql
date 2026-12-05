-- Forward migration 042: Add workspace asset listing index and generation output purge timestamp.
-- Preserves 001..039 immutability (040 is origin/main PR #67; 041 is reserved for Phase 2 upstream cancellation).

CREATE INDEX IF NOT EXISTS mr_owned_assets_workspace_created
  ON mr_owned_assets(workspace_id, created_at DESC, asset_key DESC);

ALTER TABLE mr_jobs
  ADD COLUMN IF NOT EXISTS outputs_purged_at timestamptz;
