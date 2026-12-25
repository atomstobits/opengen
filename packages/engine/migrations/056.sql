-- Forward migration 056: Real-time interactive world sessions control plane,
-- frozen per-session credentials, concurrency slots, key-budget tracking, and
-- non-breaking mr_ledger linkage (preserving existing mr_ledger_kind_check).
-- Preserves 001..055 immutability and leaves all existing rows intact.

CREATE TABLE IF NOT EXISTS mr_world_sessions (
  id uuid PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES mr_workspaces(id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  route_snapshot jsonb NOT NULL CHECK (jsonb_typeof(route_snapshot) = 'object'),
  deployment_snapshot jsonb NOT NULL CHECK (jsonb_typeof(deployment_snapshot) = 'object'),
  status text NOT NULL CHECK (
    status IN ('creating', 'active', 'closing', 'ended', 'settled', 'failed')
  ),
  protocol text NOT NULL CHECK (
    protocol IN ('fal-wma-webrtc-proxy', 'google-interactions-webrtc', 'google-interactions-ws')
  ),
  upstream_session_id text,
  upstream_request_id text,
  max_duration_seconds integer NOT NULL CHECK (max_duration_seconds BETWEEN 1 AND 3600),
  min_billable_seconds integer NOT NULL DEFAULT 1 CHECK (min_billable_seconds >= 0),
  creating_expires_at timestamptz NOT NULL,
  activated_at timestamptz,
  deadline_at timestamptz,
  last_heartbeat_at timestamptz,
  heartbeat_timeout_seconds integer CHECK (
    heartbeat_timeout_seconds IS NULL OR heartbeat_timeout_seconds BETWEEN 10 AND 300
  ),
  closing_requested_at timestamptz,
  ended_at timestamptz,
  closed_at timestamptz,
  settled_at timestamptz,
  end_reason text CHECK (
    end_reason IS NULL OR end_reason IN (
      'client_ended',
      'deadline_reached',
      'heartbeat_timeout',
      'handshake_timeout',
      'provider_ended',
      'provider_failed',
      'admission_failed',
      'operator_reconciled'
    )
  ),
  token_mint_count integer NOT NULL DEFAULT 0 CHECK (token_mint_count BETWEEN 0 AND 10),
  relay_ticket_hash text CHECK (relay_ticket_hash IS NULL OR relay_ticket_hash ~ '^[a-f0-9]{64}$'),
  relay_connected_at timestamptz,
  reserved_micros bigint NOT NULL CHECK (reserved_micros >= 0),
  settled_micros bigint CHECK (
    settled_micros IS NULL OR (settled_micros >= 0 AND settled_micros <= reserved_micros)
  ),
  upstream_cost_micros bigint CHECK (upstream_cost_micros IS NULL OR upstream_cost_micros >= 0),
  billing_poll_pending boolean NOT NULL DEFAULT false,
  billing_poll_deadline_at timestamptz,
  reconciliation_required boolean NOT NULL DEFAULT false,
  teardown_attempts integer NOT NULL DEFAULT 0 CHECK (teardown_attempts >= 0),
  lease_until timestamptz,
  next_poll_at timestamptz NOT NULL DEFAULT now(),
  attribution jsonb,
  metadata jsonb NOT NULL DEFAULT '{}',
  effective_policy jsonb,
  error text,
  structured_error jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key),
  UNIQUE (id, workspace_id)
);

CREATE INDEX IF NOT EXISTS mr_world_sessions_reaper
  ON mr_world_sessions (status, next_poll_at, lease_until)
  WHERE status IN ('creating', 'active', 'closing', 'ended');

CREATE INDEX IF NOT EXISTS mr_world_sessions_deadline
  ON mr_world_sessions (deadline_at)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS mr_world_sessions_workspace
  ON mr_world_sessions (workspace_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS mr_world_session_credentials (
  world_session_id uuid NOT NULL,
  workspace_id text NOT NULL,
  deployment_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('injected', 'managed', 'byok')),
  identity text NOT NULL CHECK (identity ~ '^(injected|managed|byok):[a-f0-9]{64}$'),
  ciphertext text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_session_id, deployment_id),
  FOREIGN KEY (world_session_id, workspace_id) REFERENCES mr_world_sessions (id, workspace_id),
  CHECK ((kind = 'injected') = (ciphertext IS NULL))
);

CREATE TABLE IF NOT EXISTS mr_world_session_key_reservations (
  world_session_id uuid PRIMARY KEY REFERENCES mr_world_sessions (id),
  workspace_id text NOT NULL,
  key_id uuid NOT NULL,
  admission_month date NOT NULL,
  reserved_micros bigint NOT NULL CHECK (reserved_micros >= 0),
  settled_micros bigint CHECK (settled_micros IS NULL OR (settled_micros >= 0 AND settled_micros <= reserved_micros)),
  admitted_at timestamptz NOT NULL,
  settled_at timestamptz,
  FOREIGN KEY (workspace_id, key_id, admission_month)
    REFERENCES mr_key_months (workspace_id, key_id, admission_month)
);

CREATE INDEX IF NOT EXISTS mr_world_session_key_reservations_subject
  ON mr_world_session_key_reservations (workspace_id, key_id, admission_month);

CREATE TABLE IF NOT EXISTS mr_world_session_slots (
  world_session_id uuid PRIMARY KEY REFERENCES mr_world_sessions (id),
  workspace_id text NOT NULL REFERENCES mr_workspaces(id),
  workspace_pool_id text NOT NULL REFERENCES mr_execution_pools(id),
  provider_pool_id text NOT NULL REFERENCES mr_execution_pools(id),
  state text NOT NULL CHECK (state IN ('occupied', 'unknown', 'released')),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  release_evidence text
);

CREATE INDEX IF NOT EXISTS mr_world_session_slots_workspace_active
  ON mr_world_session_slots (workspace_pool_id)
  WHERE state IN ('occupied', 'unknown');

CREATE INDEX IF NOT EXISTS mr_world_session_slots_provider_active
  ON mr_world_session_slots (provider_pool_id)
  WHERE state IN ('occupied', 'unknown');

-- Non-breaking mr_ledger linkage: reuses existing ('reserve', 'settle', 'release') kinds
-- without modifying mr_ledger_kind_check (which EE extends in 028.sql/031.sql).
ALTER TABLE mr_ledger
  ADD COLUMN IF NOT EXISTS world_session_id uuid REFERENCES mr_world_sessions (id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mr_ledger_single_subject'
  ) THEN
    ALTER TABLE mr_ledger
      ADD CONSTRAINT mr_ledger_single_subject
      CHECK (NOT (job_id IS NOT NULL AND world_session_id IS NOT NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS mr_ledger_world_session_kind
  ON mr_ledger (world_session_id, kind)
  WHERE world_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS mr_ledger_activity_world_session
  ON mr_ledger (workspace_id, world_session_id)
  INCLUDE (kind, amount_micros, available_delta_micros, reserved_delta_micros)
  WHERE world_session_id IS NOT NULL;
