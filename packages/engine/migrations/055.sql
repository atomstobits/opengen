-- Forward migration 055: code to video also delivers the Blender script and the Blender file.
ALTER TABLE mr_output_receipts
  DROP CONSTRAINT IF EXISTS mr_output_receipts_media_type_check,
  ADD CONSTRAINT mr_output_receipts_media_type_check
    CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'audio/wav', 'text/x-python', 'application/x-blender'));
