import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Operation } from '@media-router/contracts';
import {
  GenerationValidationError,
  generationModelIds,
  generationOperations,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
  validateGenerationInput,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  createAlibabaAdapter,
  createBytePlusAdapter,
  createEngine,
  createFalAdapter,
  createReplicateAdapter,
} from '@media-router/engine';
import { createBytePlusVideoAdapter } from '../packages/engine/src/byteplus-video';
import { falImageInput } from '../packages/engine/src/fal-images';
import { detectInputMediaType, inspectInputBytes } from '../packages/engine/src/input-media';
import { createDefaultAdapters } from '../packages/engine/src/providers';
import {
  computeControlRouteCompatibility,
  getPlaygroundFields,
  resolveSmartDurationConstraint,
} from '../apps/web/app/playground-fields';

const testDir = dirname(fileURLToPath(import.meta.url));
const schemaBaseDir = resolve(testDir, 'fixtures/fal-openapi');

const allEnv: Record<string, string> = {
  FAL_KEY: 'fal-test',
  OPENAI_API_KEY: 'oa-test',
  GEMINI_API_KEY: 'gem-test',
  BFL_API_KEY: 'bfl-test',
  XAI_API_KEY: 'xai-test',
  BYTEPLUS_API_KEY: 'bp-test',
  REPLICATE_API_TOKEN: 'rep-test',
  RUNWAYML_API_SECRET: 'rw-test',
  MINIMAX_API_KEY: 'mm-test',
  PIKA_API_KEY: 'pika-test',
  KLING_API_KEY: 'kling-test',
  ALIBABA_CN_BEIJING_API_KEY: 'ali-test',
  ALIBABA_CN_BEIJING_ENDPOINT: 'https://dashscope.aliyuncs.com/api/v1',
  ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-test',
  ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
  ALIBABA_AP_NORTHEAST_1_API_KEY: 'ali-test',
  ALIBABA_AP_NORTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
  ALIBABA_EU_CENTRAL_1_API_KEY: 'ali-test',
  ALIBABA_EU_CENTRAL_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
  ALIBABA_US_EAST_1_API_KEY: 'ali-test',
  ALIBABA_US_EAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
  ALIBABA_CN_HONGKONG_API_KEY: 'ali-test',
  ALIBABA_CN_HONGKONG_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
};

const defaultAdapters = new Map(
  createDefaultAdapters({ env: allEnv, captureOutputs: async () => [] }).map((adapter) => [
    adapter.id,
    adapter,
  ]),
);

function findRouteAndDeployment(
  modelId: string,
  adapterId: string,
  operation: Operation,
  region?: string,
) {
  const route = catalog.routes.find(
    (entry) =>
      entry.modelId === modelId &&
      entry.adapter === adapterId &&
      entry.operations.includes(operation) &&
      entry.status !== 'retired' &&
      (!region || entry.deploymentId.endsWith(region)),
  );
  if (!route) throw new Error(`Missing active route for ${modelId} (${adapterId}, ${operation})`);
  const deployment = catalog.deployments.find((entry) => entry.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment ${route.deploymentId}`);
  return { route, deployment };
}

function adapterContext(
  modelId: string,
  adapterId: string,
  operation: Operation,
  inputArgs: GenerateInput['input'],
  previousUpstreamId?: string,
  region?: string,
) {
  const { route, deployment } = findRouteAndDeployment(modelId, adapterId, operation, region);
  return {
    jobId: randomUUID(),
    workspaceId: 'ws-challenger',
    route,
    deployment,
    previousUpstreamId,
    input: parseGenerationRequest({
      modelId: route.modelId,
      operation,
      input: inputArgs,
    }),
  };
}

function loadSavedSchema(relativePath: string) {
  return JSON.parse(readFileSync(resolve(schemaBaseDir, relativePath), 'utf8')) as Record<
    string,
    unknown
  >;
}

function makePglitePool(db: PGlite): Pool {
  const query = async (text: string, values?: unknown[]) => {
    if (!values || values.length === 0) {
      const results = await db.exec(text);
      const last = results.at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const result = await db.query(text, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  return {
    query,
    connect: async () => ({ query, release() {} }),
    end: async () => {},
  } as unknown as Pool;
}

import { audioTaskExample, isAudioTask } from '@media-router/contracts';
function minimalValidInput(
  modelId: string,
  operation: Operation,
  options: { includeOptionalPrompt?: boolean } = {},
): GenerateInput['input'] {
  const def = getGenerationDefinition(modelId, operation)!;
  if (isAudioTask(operation)) return audioTaskExample(operation);
  const allowed = new Set([...def.commonArguments, ...def.modelSpecificArguments]);
  const input: Record<string, unknown> = {};
  if (
    def.promptRequired ||
    (options.includeOptionalPrompt && operation !== 'text-to-speech' && allowed.has('prompt'))
  ) {
    input.prompt = 'A serene alpine valley at sunrise.';
  }
  if (operation === 'code-to-video' && !def.promptRequired) input.script = 'import bpy';
  if (
    operation === 'image-edit' ||
    operation === 'image-upscale' ||
    operation === 'background-remove' ||
    operation === 'image-to-3d'
  ) {
    input.references = [{ type: 'image', asset: { url: 'https://example.com/input.png' } }];
  } else if (operation === 'image-to-video') {
    input.firstFrame = { url: 'https://example.com/first.png' };
  } else if (operation === 'reference-to-video') {
    input.references = [{ type: 'image', asset: { url: 'https://example.com/ref.png' } }];
  } else if (operation === 'video-edit' || operation === 'video-extend') {
    input.sourceVideo = { url: 'https://example.com/source.mp4' };
  } else if (operation === '3d-retexture') {
    input.sourceMesh = { url: 'https://example.com/source.glb' };
    if (allowed.has('prompt')) {
      if (!input.prompt) input.prompt = 'Weathered brushed bronze PBR finish.';
    } else if (allowed.has('references')) {
      input.references = [{ type: 'image', asset: { url: 'https://example.com/style.png' } }];
    }
  } else if (operation === '3d-rig') {
    input.sourceMesh = { url: 'https://example.com/source.glb' };
  } else if (operation === 'world-session') {
    input.maxDurationSeconds = def.capabilities.session?.defaultMaxDurationSeconds ?? 60;
    if (!def.promptRequired && allowed.has('firstFrame')) {
      input.firstFrame = { url: 'https://example.com/seed.png' };
    } else if (!def.promptRequired && allowed.has('references')) {
      input.references = [{ type: 'image', asset: { url: 'https://example.com/seed.png' } }];
    }
  }
  return input as GenerateInput['input'];
}

describe('1. Exhaustive 103-model / 232-pair schema, UI field, duration, source, promptExpansion & compatibility sweep', () => {
  it('validates all 103 models and all 232 (modelId, operation) pairs across schema, parser, UI fields, and route compatibility', () => {
    expect(generationModelIds).toHaveLength(103);

    let pairCount = 0;
    let textOnlyCount = 0;
    let activeVideoDurationPairs = 0;
    let promptExpansionPairs = 0;
    const videoOps = new Set<Operation>([
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ]);

    for (const modelId of generationModelIds) {
      for (const operation of generationOperations) {
        const schema = getGenerationSchema(modelId, operation);
        if (!schema) continue;
        pairCount += 1;

        const def = getGenerationDefinition(modelId, operation)!;
        const props = schema.properties as Record<string, Record<string, unknown>>;
        const fields = getPlaygroundFields(modelId, operation, undefined, catalog.routes);
        const compat = computeControlRouteCompatibility({
          modelId,
          operation,
          routes: catalog.routes,
        });

        // Field parity & schema descriptions
        expect(fields.map((f) => f.name).sort()).toEqual(Object.keys(props).sort());
        for (const [propName, propSchema] of Object.entries(props)) {
          expect(typeof propSchema.description).toBe('string');
          expect((propSchema.description as string).trim().length).toBeGreaterThan(0);
          expect(fields.find((f) => f.name === propName)?.description).toBe(propSchema.description);
          expect(compat.byField[propName as keyof typeof compat.byField]).toBeDefined();
        }

        // Minimal valid input parses cleanly
        const parsed = parseGenerationRequest({
          modelId,
          operation,
          input: minimalValidInput(modelId, operation),
        });
        expect(parsed.modelId).toBe(modelId);
        expect(parsed.operation).toBe(operation);

        // Text-only operations exclude 'source' everywhere and reject it in parser
        if (operation === 'text-to-image' || operation === 'text-to-video') {
          textOnlyCount += 1;
          expect(def.capabilities.aspectRatios).not.toContain('source');
          expect(props.aspectRatio?.enum).not.toContain('source');
          const aspectField = fields.find((f) => f.name === 'aspectRatio');
          if (aspectField?.choices) {
            expect(aspectField.choices).not.toContain('source');
          }
          expect(() =>
            parseGenerationRequest({
              modelId,
              operation,
              input: { ...minimalValidInput(modelId, operation), aspectRatio: 'source' },
            }),
          ).toThrow(GenerationValidationError);
        }

        // All 79 active video duration pairs have non-empty discrete choices or valid continuous bounds
        if (videoOps.has(operation) && 'duration' in props) {
          const activeRoutes = catalog.routes.filter(
            (r) =>
              r.modelId === modelId && r.status !== 'retired' && r.operations.includes(operation),
          );
          if (activeRoutes.length > 0) {
            activeVideoDurationPairs += 1;
            const constraint = resolveSmartDurationConstraint({
              modelId,
              operation,
              catalog,
            });
            const durationField = fields.find((f) => f.name === 'duration');
            expect(
              constraint,
              `Missing SmartDurationConstraint for ${modelId}:${operation}`,
            ).toBeDefined();
            expect(
              durationField,
              `Missing duration PlaygroundField for ${modelId}:${operation}`,
            ).toBeDefined();
            expect(constraint!.min).toBeGreaterThan(0);
            expect(constraint!.max).toBeGreaterThanOrEqual(constraint!.min);
            if (constraint!.discreteValues) {
              expect(durationField!.choices?.length ?? 0).toBeGreaterThan(0);
            } else {
              expect(constraint!.max).toBeGreaterThan(constraint!.min);
              expect(durationField!.minimum).toBe(constraint!.min);
              expect(durationField!.maximum).toBe(constraint!.max);
            }
          }
        }

        // promptExpansion UI descriptor strictly matches schema.properties.promptExpansion
        if ('promptExpansion' in props) {
          promptExpansionPairs += 1;
          const peSchema = props.promptExpansion!;
          const peField = fields.find((f) => f.name === 'promptExpansion')!;
          if (peSchema.type === 'boolean') {
            expect(peField.promptExpansionType).toBe('boolean');
            expect(peField.choices).toEqual([true, false]);
          } else if (Array.isArray(peSchema.enum)) {
            expect(peField.promptExpansionType).toBe('enum');
            expect(peField.choices).toEqual(peSchema.enum);
          } else if (Array.isArray(peSchema.oneOf)) {
            expect(peField.promptExpansionType).toBe('enum');
            const expectedChoices: unknown[] = [];
            for (const branch of peSchema.oneOf as Array<Record<string, unknown>>) {
              if (branch.type === 'boolean') expectedChoices.push(true, false);
              if (Array.isArray(branch.enum)) expectedChoices.push(...branch.enum);
            }
            expect(peField.choices).toEqual(expectedChoices);
          } else {
            throw new Error(`Unexpected promptExpansion schema for ${modelId}:${operation}`);
          }
        }
      }
    }

    expect(pairCount).toBe(232);
    expect(textOnlyCount).toBe(57);
    expect(activeVideoDurationPairs).toBe(96);
    expect(promptExpansionPairs).toBe(25);
  });

  it('ensures every caps.aspectRatios option on an active (modelId, operation) is executable on at least one active route', () => {
    const deadRatios: string[] = [];

    for (const modelId of generationModelIds) {
      for (const operation of generationOperations) {
        const def = getGenerationDefinition(modelId, operation);
        const schema = getGenerationSchema(modelId, operation);
        if (
          !def ||
          !schema ||
          !('aspectRatio' in (schema.properties as object)) ||
          def.capabilities.aspectRatios.length === 0
        ) {
          continue;
        }

        const activeRoutes = catalog.routes.filter(
          (r) =>
            r.modelId === modelId && r.status !== 'retired' && r.operations.includes(operation),
        );
        if (activeRoutes.length === 0) continue;

        for (const ratio of def.capabilities.aspectRatios) {
          let checked = 0;
          let accepted = 0;
          let sampleError = '';
          for (const route of activeRoutes) {
            const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
            const adapter = route.adapter ? defaultAdapters.get(route.adapter) : undefined;
            if (!adapter?.preflight) continue;
            if (adapter.supportedOperations && !adapter.supportedOperations.includes(operation)) {
              continue;
            }
            checked += 1;

            const baseInput = minimalValidInput(modelId, operation, {
              includeOptionalPrompt: true,
            });
            const candidateInput: GenerateInput['input'] = {
              ...baseInput,
              ...(def.defaults.resolution ? { resolution: def.defaults.resolution } : {}),
              ...(def.modality === 'video' && 'duration' in (schema.properties as object)
                ? {
                    duration:
                      operation === 'video-extend' && modelId === 'xai/grok-imagine-video'
                        ? 5
                        : (route.durations[0] ?? def.capabilities.duration?.minimum ?? 5),
                  }
                : {}),
              aspectRatio: ratio,
            };
            const parsed = parseGenerationRequest({ modelId, operation, input: candidateInput });
            const routeIssues = validateRouteInput(parsed, route);
            if (routeIssues.length > 0) {
              sampleError ||= routeIssues[0]!.message;
              continue;
            }
            const err = adapter.preflight({ route, deployment, input: parsed });
            if (err) {
              sampleError ||= err;
            } else {
              accepted += 1;
            }
          }
          if (checked > 0 && accepted === 0) {
            deadRatios.push(`${modelId}:${operation} ratio=${ratio} (${sampleError})`);
          }
        }
      }
    }

    expect(deadRatios).toEqual([]);
  });

  it('rejects or preserves bfl/flux-3-klein image-edit 2K source aspectRatio without silently emitting 1:1 (2048x2048)', () => {
    const ctx = adapterContext('bfl/flux-3-klein', 'fal', 'image-edit', {
      prompt: 'Adjust lighting.',
      resolution: '2K',
      aspectRatio: 'source',
      references: [{ type: 'image', asset: { url: 'https://example.com/a.png' } }],
    });
    const result = falImageInput(ctx);
    expect(result).not.toBeNull();
    if (result && 'body' in result) {
      // Must NOT silently coerce aspectRatio: 'source' into 2048x2048 (1:1)
      expect(result.body.image_size).toBeUndefined();
    }
  });

  it('reports accurate per-route compatibility in computeControlRouteCompatibility for bfl promptExpansion and route-specific aspectRatios', () => {
    const fluxKleinCompat = computeControlRouteCompatibility({
      modelId: 'bfl/flux-3-klein',
      operation: 'text-to-image',
      routes: catalog.routes,
      args: { prompt: 'A crystal cube', promptExpansion: true },
    });
    expect(fluxKleinCompat.totalEligible).toBe(2);
    expect(fluxKleinCompat.byField.promptExpansion?.supportedCount).toBe(1);

    const nanoAutoCompat = computeControlRouteCompatibility({
      modelId: 'google/nano-banana-2',
      operation: 'text-to-image',
      routes: catalog.routes,
      args: { prompt: 'A crystal cube', aspectRatio: 'auto' },
    });
    expect(nanoAutoCompat.totalEligible).toBe(4);
    expect(nanoAutoCompat.byField.aspectRatio?.supportedCount).toBe(3);

    const seedreamAutoCompat = computeControlRouteCompatibility({
      modelId: 'bytedance/seedream-5.0-pro',
      operation: 'text-to-image',
      routes: catalog.routes,
      args: { prompt: 'A crystal cube', aspectRatio: 'auto' },
    });
    expect(seedreamAutoCompat.totalEligible).toBe(6);
    expect(seedreamAutoCompat.byField.aspectRatio?.supportedCount).toBe(5);
  });
});

describe('2. Adapter preflight, saved fal OpenAPI schema parity, and media magic-byte spoofing probes', () => {
  it('alibaba/wan-3.0 & wan-3.0-prime reject string promptExpansion, >1 document, and document on T2V/I2V; fal payload matches saved OpenAPI schemas', async () => {
    const ajv = new Ajv2020({ strict: false });
    const falCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (url, init) => {
        falCalls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({ request_id: `wan-${falCalls.length}` });
      }),
    });
    const alibaba = createAlibabaAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-test',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
      },
    });

    for (const modelId of ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'] as const) {
      for (const badExpansion of ['disabled', 'fast', 'none', 'balanced', 'quality'] as const) {
        expect(() =>
          parseGenerationRequest({
            modelId,
            operation: 'text-to-video',
            input: {
              prompt: 'Test.',
              resolution: '720p',
              duration: 5,
              promptExpansion: badExpansion,
            },
          }),
        ).toThrow(GenerationValidationError);

        expect(
          validateGenerationInput({
            modelId,
            operation: 'text-to-video',
            input: {
              prompt: 'Test.',
              resolution: '720p',
              duration: 5,
              promptExpansion: badExpansion,
            },
          }),
        ).toContainEqual(
          expect.objectContaining({ code: 'invalid_value', field: 'input.promptExpansion' }),
        );

        const baseFalCtx = adapterContext(modelId, 'fal', 'text-to-video', {
          prompt: 'Test.',
          resolution: '720p',
          duration: 5,
        });
        baseFalCtx.input.input.promptExpansion = badExpansion;
        expect(fal.preflight!(baseFalCtx)).toMatch(/boolean/i);

        const baseAliCtx = adapterContext(
          modelId,
          'alibaba',
          'text-to-video',
          { prompt: 'Test.', resolution: '720p', duration: 5 },
          undefined,
          'ap-southeast-1',
        );
        baseAliCtx.input.input.promptExpansion = badExpansion;
        expect(alibaba.preflight!(baseAliCtx)).toMatch(/boolean/i);
      }

      // Reject document on text-to-video and >1 document on reference-to-video
      expect(() =>
        parseGenerationRequest({
          modelId,
          operation: 'text-to-video',
          input: {
            prompt: 'Doc on T2V.',
            resolution: '720p',
            duration: 5,
            references: [{ type: 'document', asset: { url: 'https://example.com/a.pdf' } }],
          },
        }),
      ).toThrow(GenerationValidationError);

      expect(() =>
        parseGenerationRequest({
          modelId,
          operation: 'reference-to-video',
          input: {
            prompt: 'Two docs on R2V.',
            resolution: '720p',
            duration: 5,
            references: [
              { type: 'document', asset: { url: 'https://example.com/a.pdf' } },
              { type: 'document', asset: { url: 'https://example.com/b.pdf' } },
            ],
          },
        }),
      ).toThrow(GenerationValidationError);
    }

    // Validate actual submitted bodies against saved fal OpenAPI schemas (additionalProperties: false)
    await fal.submit(
      adapterContext('alibaba/wan-3.0', 'fal', 'text-to-video', {
        prompt: 'Lantern street',
        resolution: '720p',
        duration: 5,
        thinking: true,
        promptExpansion: false,
      }),
    );
    const t2vDoc = loadSavedSchema('fal-alibaba__wan-3.0__text-to-video.json') as {
      schema: { input: Record<string, unknown>; components: Record<string, unknown> };
    };
    const validateT2v = ajv.compile({
      ...t2vDoc.schema.input,
      additionalProperties: false,
      components: { schemas: t2vDoc.schema.components },
    });
    expect(validateT2v(falCalls[0]!.body), JSON.stringify(validateT2v.errors)).toBe(true);
    expect(falCalls[0]!.body).toMatchObject({
      enable_thinking: true,
      enable_prompt_expansion: false,
    });

    await fal.submit(
      adapterContext('alibaba/wan-3.0', 'fal', 'reference-to-video', {
        prompt: 'Follow @Image1 brief',
        resolution: '1080p',
        duration: 5,
        thinking: false,
        promptExpansion: true,
        references: [
          { type: 'image', asset: { url: 'https://example.com/char.png' } },
          { type: 'document', asset: { url: 'https://example.com/brief.pdf' } },
        ],
      }),
    );
    const r2vDoc = loadSavedSchema('fal-alibaba__wan-3.0__reference-to-video.json') as {
      schema: { input: Record<string, unknown>; components: Record<string, unknown> };
    };
    const validateR2v = ajv.compile({
      ...r2vDoc.schema.input,
      additionalProperties: false,
      components: { schemas: r2vDoc.schema.components },
    });
    expect(validateR2v(falCalls[1]!.body), JSON.stringify(validateR2v.errors)).toBe(true);
    expect(falCalls[1]!.body).toMatchObject({
      enable_thinking: false,
      enable_prompt_expansion: true,
      file_url: 'https://example.com/brief.pdf',
      reference_image_urls: ['https://example.com/char.png'],
    });
  });

  it('bytedance/seedream-5.0-pro rejects boolean promptExpansion, maps fast to enhance_prompt_mode, and fails closed on BytePlus/Replicate', async () => {
    const ajv = new Ajv2020({ strict: false });
    for (const badExpansion of [true, false, 'disabled', 'balanced'] as const) {
      expect(() =>
        parseGenerationRequest({
          modelId: 'bytedance/seedream-5.0-pro',
          operation: 'text-to-image',
          input: { prompt: 'Studio vase', promptExpansion: badExpansion },
        }),
      ).toThrow(GenerationValidationError);
    }

    const falBodies: Record<string, unknown>[] = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (_url, init) => {
        falBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ request_id: `sd-${falBodies.length}` });
      }),
    });

    await fal.submit(
      adapterContext('bytedance/seedream-5.0-pro', 'fal', 'text-to-image', {
        prompt: 'Ceramic vase',
        resolution: '2K',
        aspectRatio: '1:1',
        promptExpansion: 'fast',
      }),
    );
    const t2iOpenApi = loadSavedSchema(
      'bytedance__seedream__v5__pro__text-to-image.openapi.json',
    ) as {
      inputSchemaName: string;
      components: { schemas: Record<string, Record<string, unknown>> };
    };
    const validateSdT2i = ajv.compile({
      ...t2iOpenApi.components.schemas[t2iOpenApi.inputSchemaName]!,
      additionalProperties: false,
      components: t2iOpenApi.components,
    });
    expect(validateSdT2i(falBodies[0]), JSON.stringify(validateSdT2i.errors)).toBe(true);
    expect(falBodies[0]).toMatchObject({ enhance_prompt_mode: 'fast' });

    await fal.submit(
      adapterContext('bytedance/seedream-5.0-pro', 'fal', 'image-edit', {
        prompt: 'Clean background',
        resolution: '2K',
        aspectRatio: '1:1',
        promptExpansion: 'standard',
        references: [{ type: 'image', asset: { url: 'https://example.com/vase.png' } }],
      }),
    );
    const editOpenApi = loadSavedSchema('bytedance__seedream__v5__pro__edit.openapi.json') as {
      inputSchemaName: string;
      components: { schemas: Record<string, Record<string, unknown>> };
    };
    const validateSdEdit = ajv.compile({
      ...editOpenApi.components.schemas[editOpenApi.inputSchemaName]!,
      additionalProperties: false,
      components: editOpenApi.components,
    });
    expect(validateSdEdit(falBodies[1]), JSON.stringify(validateSdEdit.errors)).toBe(true);
    expect(falBodies[1]).toMatchObject({ enhance_prompt_mode: 'standard' });

    const byteplus = createBytePlusAdapter({ env: { BYTEPLUS_API_KEY: 'bp-test' } });
    expect(
      byteplus.preflight!(
        adapterContext('bytedance/seedream-5.0-pro', 'byteplus', 'text-to-image', {
          prompt: 'Ceramic vase',
          resolution: '2K',
          aspectRatio: '1:1',
          promptExpansion: 'fast',
        }),
      ),
    ).toMatch(/does not implement promptExpansion/i);

    const replicate = createReplicateAdapter({ env: { REPLICATE_API_TOKEN: 'rep-test' } });
    expect(
      replicate.preflight!(
        adapterContext('bytedance/seedream-5.0-pro', 'replicate', 'text-to-image', {
          prompt: 'Ceramic vase',
          resolution: '2K',
          aspectRatio: '1:1',
          promptExpansion: 'fast',
        }),
      ),
    ).toMatch(/does not implement promptExpansion/i);
  });

  it('google/nano-banana-2.1:image-edit emits pdf_url without image_urls for document-only input and validates against OpenAPI; pro/2 reject document on fal', async () => {
    const ajv = new Ajv2020({ strict: false });
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({ request_id: `nb-${calls.length}` });
      }),
    });

    await fal.submit(
      adapterContext('google/nano-banana-2.1', 'fal', 'image-edit', {
        prompt: 'Turn page 1 into a poster',
        resolution: '1K',
        references: [{ type: 'document', asset: { url: 'https://example.com/spec.pdf' } }],
      }),
    );

    expect(calls[0]!.url).toBe('https://queue.fal.run/google/nano-banana-2.1/edit');
    expect(calls[0]!.body.pdf_url).toBe('https://example.com/spec.pdf');
    expect(calls[0]!.body).not.toHaveProperty('image_urls');

    const nbOpenApi = loadSavedSchema('google__nano-banana-2.1__edit.openapi.json') as {
      inputSchemaName: string;
      components: { schemas: Record<string, Record<string, unknown>> };
    };
    const validateNb = ajv.compile({
      ...nbOpenApi.components.schemas[nbOpenApi.inputSchemaName]!,
      additionalProperties: false,
      components: nbOpenApi.components,
    });
    expect(validateNb(calls[0]!.body), JSON.stringify(validateNb.errors)).toBe(true);

    for (const modelId of ['google/nano-banana-pro', 'google/nano-banana-2'] as const) {
      expect(() =>
        adapterContext(modelId, 'fal', 'image-edit', {
          prompt: 'Edit from PDF',
          resolution: '1K',
          references: [{ type: 'document', asset: { url: 'https://example.com/spec.pdf' } }],
        }),
      ).toThrow('does not qualify document references');
    }
  });

  it('bytedance/seedance-2.5 draftJobId rejects draft+draftJobId, Flash, BytePlus, and non-draft jobs, and validates fal draft/complete payloads across codecs', async () => {
    const ajv = new Ajv2020({ strict: false });
    const draftCompleteDoc = loadSavedSchema(
      'fal-bytedance__seedance-2.5__draft__complete.json',
    ) as {
      schema: { input: Record<string, unknown>; components: Record<string, unknown> };
    };
    const validateDraftComplete = ajv.compile({
      ...draftCompleteDoc.schema.input,
      additionalProperties: false,
      components: { schemas: draftCompleteDoc.schema.components },
    });

    const draftJobId = randomUUID();
    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Bad', resolution: '480p', draft: true, draftJobId },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5-flash',
        operation: 'text-to-video',
        input: { prompt: 'Bad flash', resolution: '720p', draftJobId },
      }),
    ).toThrow(GenerationValidationError);

    const byteplusVideo = createBytePlusVideoAdapter({ env: { BYTEPLUS_API_KEY: 'bp-test' } });
    expect(
      byteplusVideo.preflight!(
        adapterContext('bytedance/seedance-2.5', 'byteplus', 'text-to-video', {
          prompt: 'Bad bp',
          resolution: '1080p',
          draftJobId,
        }),
      ),
    ).toBe(
      'Native BytePlus Seedance 2.5 drafts cannot be finalized through OpenGen; start a new draft on fal, Pika, or Runway to use draft finalization.',
    );

    const falCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (url, init) => {
        falCalls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({ request_id: `final-${falCalls.length}` });
      }),
    });

    // Reject draft+draftJobId at adapter preflight even if constructed manually
    const combinedCtx = adapterContext(
      'bytedance/seedance-2.5',
      'fal',
      'text-to-video',
      { prompt: 'Bad', resolution: '1080p', draftJobId },
      'draft-upstream-1',
    );
    combinedCtx.input.input.draft = true;
    expect(fal.preflight!(combinedCtx)).toMatch(/cannot combine draft and draftJobId/i);

    for (const codec of ['auto', 'H264', 'H265'] as const) {
      await fal.submit(
        adapterContext(
          'bytedance/seedance-2.5',
          'fal',
          'text-to-video',
          { prompt: 'Finalize', resolution: '1080p', draftJobId, codec },
          `draft-upstream-${codec}`,
        ),
      );
      const sent = falCalls.at(-1)!;
      expect(sent.url).toBe('https://queue.fal.run/bytedance/seedance-2.5/draft/complete');
      expect(sent.body).toEqual({
        draft_id: `draft-upstream-${codec}`,
        resolution: '1080p',
        codec,
      });
      expect(validateDraftComplete(sent.body), JSON.stringify(validateDraftComplete.errors)).toBe(
        true,
      );
    }

    // Engine resolveInput must reject a draftJobId pointing to a non-draft Seedance 2.5 job
    const db = new PGlite();
    try {
      const pool = makePglitePool(db);
      const engine = createEngine({ pool, statusPool: pool, adapters: [fal, byteplusVideo] });
      await engine.initialize();
      await db.query("INSERT INTO mr_workspaces(id,available_micros) VALUES('ws-draft',1000000)");
      const { route, deployment } = findRouteAndDeployment(
        'bytedance/seedance-2.5',
        'fal',
        'text-to-video',
      );
      const nonDraftJobId = randomUUID();
      const nonDraftInput = parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Regular render', resolution: '720p', duration: 5 },
      });
      await db.query(
        `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,upstream_id,reserved_micros,settled_micros,completed_at)
         VALUES($1,'ws-draft',$2,$2,$3,$4,$5,'succeeded','fal-normal-job',0,0,now())`,
        [
          nonDraftJobId,
          `non-draft-${nonDraftJobId}`,
          JSON.stringify(nonDraftInput),
          JSON.stringify(route),
          JSON.stringify(deployment),
        ],
      );
      const finalizeNonDraft = parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Finalize non-draft', draftJobId: nonDraftJobId, codec: 'H264' },
      });
      await expect(engine.resolveInput('ws-draft', finalizeNonDraft)).rejects.toMatchObject({
        code: 'invalid_continuation',
      });
    } finally {
      await db.close();
    }
  }, 60_000);

  it('rejects %PDF- magic-byte spoofing for PNG-renamed-to-PDF and non-PDF payloads declared as application/pdf', () => {
    const validPng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );
    expect(detectInputMediaType(validPng)).toBe('image/png');
    expect(() => inspectInputBytes(validPng, 'application/pdf')).toThrow();

    const truncatedPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    expect(detectInputMediaType(truncatedPng)).toBeNull();
    expect(() => inspectInputBytes(truncatedPng, 'application/pdf')).toThrow();

    for (const spoofed of [
      Buffer.from('<!DOCTYPE html><html><body>not a pdf</body></html>', 'utf8'),
      Buffer.from('PK\x03\x04fake-zip', 'latin1'),
      Buffer.from('%PDF', 'utf8'), // 4 bytes, missing trailing '-'
    ]) {
      expect(detectInputMediaType(spoofed)).toBeNull();
      expect(() => inspectInputBytes(spoofed, 'application/pdf')).toThrow();
    }

    const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');
    expect(detectInputMediaType(validPdf)).toBe('application/pdf');
    expect(inspectInputBytes(validPdf, 'application/pdf')).toMatchObject({
      mediaType: 'application/pdf',
      byteLength: validPdf.length,
    });
  });

  it('publishes draftJobId continuation alternatives in Seedance 2.5 image-to-video and reference-to-video JSON Schemas', async () => {
    const { default: Ajv2020 } = await import('ajv/dist/2020.js');
    const { getGenerationSchema } = await import('@media-router/contracts/generation');
    const ajv = new Ajv2020({ strict: false });
    const draftJobId = randomUUID();

    for (const operation of ['image-to-video', 'reference-to-video'] as const) {
      const schema = getGenerationSchema('bytedance/seedance-2.5', operation);
      expect(schema).toBeDefined();
      const validate = ajv.compile(schema!);

      // Media-free continuation with draftJobId passes the published JSON Schema.
      expect(
        validate({ prompt: 'Finalize draft', draftJobId, resolution: '1080p', codec: 'H264' }),
        `bytedance/seedance-2.5 ${operation} draftJobId: ${ajv.errorsText(validate.errors)}`,
      ).toBe(true);

      // Missing both media and draftJobId still fails the published JSON Schema.
      expect(validate({ prompt: 'Missing media and draftJobId', resolution: '1080p' })).toBe(false);
    }

    // Standard i2v models without draftJobId continue to require firstFrame in JSON Schema.
    const flashSchema = getGenerationSchema('bytedance/seedance-2.5-flash', 'image-to-video');
    expect(flashSchema).toBeDefined();
    expect(ajv.compile(flashSchema!)({ prompt: 'No frame', resolution: '720p' })).toBe(false);
  });
});
