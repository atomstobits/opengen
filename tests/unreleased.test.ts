import { describe, expect, it, vi } from 'vitest';
import { catalog, modelSeries } from '@media-router/catalog';
import {
  catalogSearchQuerySchema,
  operationLabels,
  unreleasedOperations,
} from '@media-router/contracts';
import { generationOperations, parseGenerationRequest } from '@media-router/contracts/generation';

// The switch is read when the modules load, so a developer's own setting must not reach them.
vi.hoisted(() => {
  delete process.env.NEXT_PUBLIC_OPENGEN_UNRELEASED;
});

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
