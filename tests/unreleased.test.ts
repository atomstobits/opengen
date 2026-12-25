import { describe, expect, it } from 'vitest';
import { catalog, modelSeries } from '@media-router/catalog';
import {
  catalogSearchQuerySchema,
  operationLabels,
  unreleasedOperations,
} from '@media-router/contracts';
import { generationOperations, parseGenerationRequest } from '@media-router/contracts/generation';

describe('an operation that is merged but not offered yet', () => {
  it('appears nowhere a customer can reach', () => {
    expect(unreleasedOperations).toEqual([]);
    expect(generationOperations).not.toContain('code-to-video');
    expect(JSON.stringify(catalog)).not.toMatch(/code-to-video|opengen-render|claude-opus/);
    expect(JSON.stringify(modelSeries)).not.toMatch(/claude-opus|blender/);
    expect(catalogSearchQuerySchema.safeParse({ operation: 'code-to-video' }).success).toBe(false);
    expect(() =>
      parseGenerationRequest({
        modelId: 'anthropic/claude-opus-5.6',
        operation: 'code-to-video',
        input: { prompt: 'A cube' },
      }),
    ).toThrow();
  });
  it('already has its name, so releasing it is a change of lists only', () => {
    expect(operationLabels['code-to-video']).toBe('Code to video');
  });
});
