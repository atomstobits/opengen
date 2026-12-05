-- Forward migration 041: Track upstream provider cancellation state on mr_jobs
-- and cancellation dispatch attempts on mr_attempts.
-- Preserves 001..039 (and origin/main 040) immutability and leaves all existing rows intact.

ALTER TABLE mr_jobs
  ADD COLUMN cancellation_requested_at timestamptz,
  ADD COLUMN cancellation_state text NOT NULL DEFAULT 'none'
    CHECK (cancellation_state IN ('none', 'requested', 'confirmed', 'rejected', 'unsupported'));

ALTER TABLE mr_attempts
  ADD COLUMN cancel_requested_at timestamptz,
  ADD COLUMN cancel_attempt_count integer NOT NULL DEFAULT 0 CHECK (cancel_attempt_count >= 0),
  ADD COLUMN cancel_response_status text;
