-- Forward migration 044: allow verified private audio outputs (MP3 and WAV) in mr_output_receipts.
ALTER TABLE mr_output_receipts
  DROP CONSTRAINT IF EXISTS mr_output_receipts_media_type_check,
  ADD CONSTRAINT mr_output_receipts_media_type_check
    CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'audio/wav'));
