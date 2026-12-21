-- Forward migration 050: Persist managed route and supply cooldown windows across
-- API and worker processes so verified pre-acceptance quota, rate-limit, and
-- overload rejections temporarily deprioritize affected managed routes in favor
-- of healthy backups. Preserves 001..049 immutability.

CREATE TABLE IF NOT EXISTS mr_managed_route_cooldowns (
  scope_key text PRIMARY KEY,
  scope_kind text NOT NULL CHECK (scope_kind IN ('supply', 'route')),
  provider_code text NOT NULL,
  consecutive_rejections integer NOT NULL DEFAULT 1 CHECK (consecutive_rejections >= 1),
  cooldown_until timestamptz NOT NULL,
  last_rejected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mr_managed_route_cooldowns_until_idx
  ON mr_managed_route_cooldowns (cooldown_until);
