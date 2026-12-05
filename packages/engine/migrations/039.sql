-- Forward migration 039: Add caller idempotency key and request hash to mr_comparison_runs
-- for direct single-step POST /v1/comparisons admission and read-only lookup recovery.
-- Preserves 001..038 immutability and leaves all existing rows intact.

ALTER TABLE mr_comparison_runs
  ADD COLUMN idempotency_key text,
  ADD COLUMN request_hash text,
  ADD CHECK (
    (idempotency_key IS NULL AND request_hash IS NULL)
    OR (
      idempotency_key IS NOT NULL
      AND length(idempotency_key) BETWEEN 1 AND 200
      AND request_hash IS NOT NULL
      AND request_hash ~ '^[0-9a-f]{64}$'
    )
  );

CREATE UNIQUE INDEX mr_comparison_idempotency
  ON mr_comparison_runs(workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
