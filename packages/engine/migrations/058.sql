-- Forward migration 058: Bounded worker drain coordination state for zero-stranding deploys.
-- Lets an operator pause claiming new queued generation jobs and media tasks before restarting
-- a worker process while in-flight submissions complete and accepted jobs continue polling.
CREATE TABLE IF NOT EXISTS mr_worker_control (
  id integer PRIMARY KEY CHECK (id = 1),
  drain_until timestamptz,
  drain_reason text CHECK (drain_reason IS NULL OR length(drain_reason) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO mr_worker_control (id, drain_until, drain_reason)
VALUES (1, NULL, NULL)
ON CONFLICT (id) DO NOTHING;
