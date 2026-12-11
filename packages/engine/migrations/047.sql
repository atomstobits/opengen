-- Forward migration 047: Persist private provider-ingested temporary media asset IDs on mr_jobs
-- (e.g. BytePlus ModelArk Assets API IDs referenced via asset://<id> during Seedance 2.x tasks)
-- so workers can delete them best-effort once the upstream task reaches a terminal state.
-- Preserves 001..046 immutability and leaves all existing rows intact.

ALTER TABLE mr_jobs
  ADD COLUMN IF NOT EXISTS provider_asset_ids jsonb CHECK (
    provider_asset_ids IS NULL OR (
      jsonb_typeof(provider_asset_ids) = 'array' AND jsonb_array_length(provider_asset_ids) <= 64
    )
  );
