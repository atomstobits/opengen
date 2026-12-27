-- Forward migration 059: Allow `check-script` media tasks, the free try of a customer's Blender
-- script behind `check_blender_script` and POST /v1/media/check-script. Existing rows stay valid.
ALTER TABLE mr_media_tasks DROP CONSTRAINT IF EXISTS mr_media_tasks_kind_check;
ALTER TABLE mr_media_tasks ADD CONSTRAINT mr_media_tasks_kind_check
  CHECK (kind IN ('inspect', 'prepare-clip', 'render', 'diff', 'check-script'));
