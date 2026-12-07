import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog } from '@media-router/catalog';
import type { Operation } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import {
  buildPreviewGenerationPlan,
  MAX_PREVIEW_BUDGET_MICROS,
  parseBudgetConfirmUsd,
  SKIPPED_DOCUMENTED_OR_WEIGHTS_ONLY_MODELS,
} from '../scripts/generate-playground-previews';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-examples-'));
const entry = join(temporary, 'examples.cjs');

await build({
  stdin: {
    contents: `
      export {
        PlaygroundExample,
        playgroundExamples,
        getPlaygroundExample,
        adaptExampleInputForOperation,
      } from './apps/web/app/playground-example';
    `,
    resolveDir: ossDir,
    loader: 'tsx',
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  loader: { '.css': 'empty' },
  alias: {
    '@media-router/contracts': resolve(ossDir, 'packages/contracts/src/index.ts'),
    '@media-router/contracts/generation': resolve(ossDir, 'packages/contracts/src/generation.ts'),
    '@media-router/contracts/route-helpers': resolve(
      ossDir,
      'packages/contracts/src/route-helpers.ts',
    ),
    '@media-router/contracts/zod-browser': resolve(ossDir, 'packages/contracts/src/zod-browser.ts'),
    '@media-router/catalog': resolve(ossDir, 'packages/catalog/src/index.ts'),
  },
});

const {
  PlaygroundExample,
  playgroundExamples,
  getPlaygroundExample,
  adaptExampleInputForOperation,
} = requireFromTest(entry) as typeof import('../apps/web/app/playground-example');

afterAll(() => rm(temporary, { recursive: true, force: true }));

function primaryOperationForModel(modelId: string): Operation {
  const activeRoute = catalog.routes.find(
    (route) => route.modelId === modelId && route.status !== 'retired',
  );
  if (activeRoute?.operations[0]) return activeRoute.operations[0];
  const model = catalog.models.find((item) => item.id === modelId);
  if (model?.modality === 'audio') return 'text-to-speech';
  if (model?.modality === 'video') return 'text-to-video';
  return 'text-to-image';
}

describe('54-model starter examples coverage & asset verification', () => {
  it('covers 100% of all 54 catalog models via getPlaygroundExample', () => {
    expect(catalog.models).toHaveLength(54);
    for (const model of catalog.models) {
      const op = primaryOperationForModel(model.id);
      const example = getPlaygroundExample(model.id, op);
      expect(example, `Missing starter example for ${model.id} (${op})`).toBeDefined();
      expect(example!.title.trim().length).toBeGreaterThan(0);
      expect(example!.settings.trim().length).toBeGreaterThan(0);
      expect(example!.notes.trim().length).toBeGreaterThan(0);
    }
  });

  it('passes parseGenerationRequest for every starter entry in playgroundExamples', () => {
    const entries = Object.entries(playgroundExamples);
    expect(entries.length).toBeGreaterThanOrEqual(54);

    for (const [key, example] of entries) {
      expect(example).toBeDefined();
      const colonIdx = key.lastIndexOf(':');
      const modelId = key.slice(0, colonIdx);
      const operation = key.slice(colonIdx + 1) as Operation;

      const input = structuredClone(example!.input);
      if ((operation === 'video-edit' || operation === 'video-extend') && !input.sourceVideo) {
        input.sourceVideo = { assetKey: 'inputs/test/sample.mp4' };
      }
      if (operation === 'image-to-video' && !input.firstFrame && !input.keyframes?.length) {
        input.firstFrame = { assetKey: 'inputs/test/sample.png' };
      }

      expect(() =>
        parseGenerationRequest({
          modelId,
          operation,
          input,
        }),
      ).not.toThrow();
    }
  });

  it('references only existing local files under oss/apps/web/public/playground-examples/', () => {
    const publicRoot = resolve(ossDir, 'apps/web/public');
    for (const [key, example] of Object.entries(playgroundExamples)) {
      if (!example) continue;
      for (const media of [example.reference, example.result]) {
        if (!media) continue;
        if (media.src.startsWith('/')) {
          const diskPath = resolve(publicRoot, media.src.slice(1));
          expect(
            existsSync(diskPath),
            `Referenced local preview ${media.src} for ${key} does not exist at ${diskPath}`,
          ).toBe(true);
        }
      }
    }
  });

  it('renders PlaygroundExample disclosure cleanly across modalities', () => {
    const imageHtml = renderToStaticMarkup(
      createElement(PlaygroundExample, {
        modelId: 'openai/gpt-image-2',
        operation: 'image-edit',
        onLoad: () => {},
      }),
    );
    expect(imageHtml).toContain('Public example');
    expect(imageHtml).toContain('Change the season in a billboard scene');

    const ttsHtml = renderToStaticMarkup(
      createElement(PlaygroundExample, {
        modelId: 'minimax/speech-02-hd',
        operation: 'text-to-speech',
        onLoad: () => {},
      }),
    );
    expect(ttsHtml).toContain('Starter example');
    expect(ttsHtml).toContain('Expressive studio briefing voiceover');
  });

  it('adapts fallback examples cleanly across operations without keeping incompatible aspectRatio/resolution/duration or defaults alongside size', () => {
    const adaptedVideoEdit = getPlaygroundExample('bfl/flux-3-video', 'video-edit');
    expect(adaptedVideoEdit).toBeDefined();
    expect(adaptedVideoEdit!.input.duration).toBeUndefined();

    const adaptedImageEdit = adaptExampleInputForOperation(
      {
        title: 'Test',
        settings: '1K',
        notes: 'Test',
        input: {
          prompt: 'Edit scene',
          aspectRatio: '21:9',
          size: { width: 1024, height: 1024 },
          resolution: '1K',
        },
      },
      'openai/gpt-image-2',
      'image-edit',
    );
    expect(adaptedImageEdit.size).toEqual({ width: 1024, height: 1024 });
    expect(adaptedImageEdit.resolution).toBeUndefined();
    expect(adaptedImageEdit.aspectRatio).toBeUndefined();

    const adaptedSourceToText = adaptExampleInputForOperation(
      {
        title: 'Test',
        settings: '720p',
        notes: 'Test',
        input: {
          prompt: 'Video',
          aspectRatio: 'source',
          resolution: '480p',
          duration: 2,
        },
      },
      'kling/kling-4.0',
      'text-to-video',
    );
    expect(adaptedSourceToText.aspectRatio).toBe('16:9');
    expect(adaptedSourceToText.resolution).toBe('720p');
    expect(adaptedSourceToText.duration).toBe(5);
  });

  it('enforces <= $25 USD cap and skips documented/weights-only models in generate-playground-previews.ts', () => {
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '25'])).not.toThrow();
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '26'])).toThrow();
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '0'])).toThrow();

    const plan = buildPreviewGenerationPlan({ budgetMicros: MAX_PREVIEW_BUDGET_MICROS });
    expect(plan.budgetMicros).toBeLessThanOrEqual(25_000_000);
    expect(plan.totalEstimatedMicros).toBeLessThanOrEqual(25_000_000);
    expect(plan.totalEstimatedMicros).toBeGreaterThan(0);

    for (const skippedId of SKIPPED_DOCUMENTED_OR_WEIGHTS_ONLY_MODELS) {
      expect(
        plan.items.some((item) => item.modelId === skippedId && item.status === 'planned'),
      ).toBe(false);
    }

    const tinyPlan = buildPreviewGenerationPlan({ budgetMicros: 50_000 });
    expect(tinyPlan.totalEstimatedMicros).toBeLessThanOrEqual(50_000);
    expect(tinyPlan.items.some((item) => item.status === 'skipped-over-budget')).toBe(true);
  });
});
