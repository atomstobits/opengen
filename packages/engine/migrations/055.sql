-- Forward migration 055: allow verified private glTF 2.0 binary (.glb) 3D outputs in mr_output_receipts.
-- Preserves 001..054 immutability and leaves all existing rows intact.
ALTER TABLE mr_output_receipts
  DROP CONSTRAINT IF EXISTS mr_output_receipts_media_type_check,
  ADD CONSTRAINT mr_output_receipts_media_type_check
    CHECK (
      media_type IN (
        'image/png',
        'image/jpeg',
        'image/webp',
        'video/mp4',
        'audio/mpeg',
        'audio/wav',
        'model/gltf-binary'
      )
    );
