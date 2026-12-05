-- Forward migration 043: Add per-request ad-hoc job webhooks, durable job webhook deliveries,
-- and soft-delete support for workspace webhook subscriptions.
-- Preserves 001..039 immutability (040 is origin/main PR #67; 041 is reserved for Phase 2 upstream cancellation).

ALTER TABLE mr_jobs
  ADD COLUMN IF NOT EXISTS webhook_url text,
  ADD COLUMN IF NOT EXISTS webhook_events jsonb,
  ADD CONSTRAINT mr_jobs_webhook_check CHECK (
    (webhook_url IS NULL AND webhook_events IS NULL)
    OR (
      webhook_url IS NOT NULL
      AND length(webhook_url) BETWEEN 1 AND 2048
      AND webhook_events IS NOT NULL
      AND jsonb_typeof(webhook_events) = 'array'
    )
  );

CREATE TABLE IF NOT EXISTS mr_job_webhook_deliveries (
  id uuid PRIMARY KEY,
  job_id uuid NOT NULL,
  workspace_id text NOT NULL REFERENCES mr_workspaces(id),
  event_type text NOT NULL CHECK (
    event_type IN (
      'generation.started',
      'generation.completed',
      'generation.failed',
      'generation.cancelled',
      'generation.delivery_ready'
    )
  ),
  dedupe_key text NOT NULL UNIQUE,
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'delivering', 'delivered', 'dead', 'cancelled')
  ),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_status_code integer,
  last_error_code text,
  lease_until timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, job_id) REFERENCES mr_jobs(workspace_id, id)
);

CREATE INDEX IF NOT EXISTS mr_job_webhook_deliveries_pending
  ON mr_job_webhook_deliveries(status, next_attempt_at, lease_until);
CREATE INDEX IF NOT EXISTS mr_job_webhook_deliveries_job
  ON mr_job_webhook_deliveries(workspace_id, job_id, created_at DESC);

ALTER TABLE mr_webhook_subscriptions
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS mr_webhook_workspace_active
  ON mr_webhook_subscriptions(workspace_id, created_at DESC)
  WHERE deleted_at IS NULL;
