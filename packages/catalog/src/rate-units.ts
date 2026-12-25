import type { Model, Rate } from '@media-router/contracts';

export function expectedRateUnitsForModality(modality: Model['modality']): readonly Rate['unit'][] {
  if (modality === 'image') return ['image', 'megapixel'];
  if (modality === 'video') return ['output-second'];
  if (modality === '3d') return ['model'];
  if (modality === 'world') return ['session-second'];
  return ['character-1k', 'output-second'];
}
