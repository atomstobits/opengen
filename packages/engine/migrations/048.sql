-- Forward migration 048: Persist workspace-private media utility tasks (`mr_media_tasks`)
-- powering `inspect_video`, `prepare_video_clip`, `render_composition`, and `diff_video`
-- across REST and MCP, with Option B-ready compute telemetry (`wall_ms`, `output_seconds`,
-- `mode`, `upstream_cost_micros`) and lease-based worker execution.
-- Preserves 001..047 immutability and leaves all existing tables intact.

CREATE TABLE IF NOT EXISTS mr_media_tasks (
  id uuid PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES mr_workspaces(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('inspect', 'prepare-clip', 'render', 'diff')),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  input jsonb NOT NULL,
  result jsonb,
  outputs jsonb NOT NULL DEFAULT '[]'::jsonb,
  error jsonb,
  wall_ms integer,
  output_seconds double precision,
  mode text,
  upstream_cost_micros bigint,
  lease_owner text,
  lease_until timestamptz,
  attempt_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS mr_media_tasks_workspace_created_idx
  ON mr_media_tasks (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS mr_media_tasks_claim_idx
  ON mr_media_tasks (status, lease_until, created_at ASC)
  WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS mr_media_tasks_workspace_status_idx
  ON mr_media_tasks (workspace_id, status)
  WHERE status IN ('queued', 'running');

CREATE TABLE IF NOT EXISTS mr_media_task_asset_pins (
  asset_key text NOT NULL REFERENCES mr_owned_assets(asset_key) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES mr_workspaces(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES mr_media_tasks(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_key, task_id)
);

CREATE INDEX IF NOT EXISTS mr_media_task_asset_pins_task_idx
  ON mr_media_task_asset_pins (workspace_id, task_id);
