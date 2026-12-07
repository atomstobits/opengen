-- Forward migration 046: Persist private provider-issued draft continuation tokens on mr_jobs
-- (e.g. fal Seedance 2.5 output.draft_id, distinct from queue request_id in upstream_id).
-- Preserves 001..045 immutability and leaves all existing rows intact.

ALTER TABLE mr_jobs
  ADD COLUMN IF NOT EXISTS provider_draft_id text CHECK (
    provider_draft_id IS NULL OR length(provider_draft_id) BETWEEN 1 AND 8192
  );
