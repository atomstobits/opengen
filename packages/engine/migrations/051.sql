-- Forward migration 051: Index workspace settlement entries in `mr_ledger` by
-- `(workspace_id, created_at DESC) INCLUDE (amount_micros) WHERE kind = 'settle' AND amount_micros > 0`
-- so rolling settled-spend lookups during media utility admission avoid full-table
-- scans while holding workspace locks. Preserves 001..050 immutability.

CREATE INDEX IF NOT EXISTS mr_ledger_workspace_settle_created_idx
  ON mr_ledger (workspace_id, created_at DESC)
  INCLUDE (amount_micros)
  WHERE kind = 'settle' AND amount_micros > 0;
