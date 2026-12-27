import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import type { GenerateInput, OutputAsset } from '@media-router/contracts';
import {
  alibabaCosyVoiceWebSocketUrl,
  createAlibabaMediaAdapter,
  createBytePlusAdapter,
  createDefaultAdapters,
  createElevenLabsAdapter,
  createEngine,
  createFalAdapter,
  createMiniMaxMediaAdapter,
  createPikaAdapter,
  createReplicateAdapter,
  createRunwayAdapter,
  createXaiAdapter,
  isOpaqueBillingRoute,
  listedPriceFallbackQuote,
  loadCoreMigrations,
  opaquePublishedTariffQuote,
  publishedTariffQuote,
  SubmissionLeaseLost,
  SubmissionRejected,
  SubmissionUnknown,
  WebSocketHandshakeError,
  type AdapterContext,
  type EngineCommercialHooks,
  type PublicWebSocketConnector,
  type PublicWebSocketMessage,
  type StoreProviderOutput,
} from '@media-router/engine';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine.js';
import { privateStorageFixture, wavFixture } from './helpers/private-storage.js';
import { keepOpen } from './helpers/keep-open';

keepOpen();

// Minimal valid MP3 (ID3v2 header + frame sync) and WAV (RIFF/WAVE header) payloads for byte-sniff checks.
const VALID_MP3_BYTES = Buffer.concat([
  Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'binary'),
  Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);
const VALID_WAV_BYTES = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x26, 0x00, 0x00, 0x00]),
  Buffer.from('WAVEfmt ', 'ascii'),
  Buffer.from([
    0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0xc0, 0x5d, 0x00, 0x00, 0x80, 0xbb, 0x00, 0x00,
    0x02, 0x00, 0x10, 0x00,
  ]),
  Buffer.from('data', 'ascii'),
  Buffer.from([0x02, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);
// A reference voice. Suppliers refuse one that is too short, so it has a real length.
const VOICE_SAMPLE_BYTES = wavFixture(3);

const FULL_TTS_ENV: NodeJS.ProcessEnv = {
  ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-sg-key',
  ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ws-sg.ap-southeast-1.maas.aliyuncs.com/api/v1',
  ALIBABA_CN_BEIJING_API_KEY: 'ali-bj-key',
  ALIBABA_CN_BEIJING_ENDPOINT: 'https://ws-bj.cn-beijing.maas.aliyuncs.com/api/v1',
  ATLASCLOUD_API_KEY: 'atlascloud-key',
  BYTEPLUS_API_KEY: 'bp-ark-key',
  BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY: 'bp-voice-sg-key',
  BYTEPLUS_VOICE_EU_WEST_API_KEY: 'bp-voice-eu-key',
  ELEVENLABS_API_KEY: 'xi-test-key',
  FAL_KEY: 'fal-key',
  MINIMAX_API_KEY: 'mm-key',
  OPENAI_API_KEY: 'openai-key',
  PIKA_API_KEY: 'pika-key',
  REPLICATE_API_TOKEN: 'rep-token',
  RUNWAYML_API_SECRET: 'runway-secret',
  XAI_API_KEY: 'xai-key',
};

function makeStoreOutput(): {
  stored: Array<{ jobId: string; mediaType: string; byteLength: number }>;
  storeOutput: StoreProviderOutput;
} {
  const stored: Array<{ jobId: string; mediaType: string; byteLength: number }> = [];
  const storeOutput: StoreProviderOutput = async ({ jobId, bytes, mediaType }) => {
    stored.push({ jobId, mediaType, byteLength: bytes.byteLength });
    const asset: OutputAsset = {
      url: `https://outputs.opengen.test/${jobId}.${mediaType === 'audio/wav' ? 'wav' : 'mp3'}`,
      mediaType,
      fidelity: 'unverified',
      byteLength: bytes.byteLength,
    };
    return asset;
  };
  return { stored, storeOutput };
}

function routeAndDeployment(routeId: string) {
  const route = catalog.routes.find((r) => r.id === routeId);
  if (!route) throw new Error(`Route not found: ${routeId}`);
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId);
  if (!deployment) throw new Error(`Deployment not found: ${route.deploymentId}`);
  return { route, deployment };
}

function makeContext(
  routeId: string,
  input: Partial<GenerateInput['input']> = {},
  jobId = '00000000-0000-4000-8000-000000000001',
): AdapterContext {
  const { route, deployment } = routeAndDeployment(routeId);
  const request: GenerateInput = {
    modelId: route.modelId,
    operation: 'text-to-speech',
    routeId: route.id,
    billing: 'managed',
    input: {
      prompt: 'Hello from OpenGen text-to-speech.',
      ...input,
    },
  };
  return { jobId, route, deployment, input: request };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface RecordedWsCall {
  url: string;
  headers: Record<string, string>;
  sent: Array<Record<string, unknown>>;
}

function makeCosyVoiceWsMock(
  handler: (call: {
    url: string;
    headers: Record<string, string>;
    runTask: Record<string, unknown>;
    continueTask?: Record<string, unknown>;
  }) =>
    | Promise<{
        audioChunks?: Buffer[];
        usageCharacters?: number;
        taskUuid?: string;
        fail?: {
          errorCode: string;
          errorMessage: string;
          usageCharacters?: number;
          beforeAudio?: boolean;
        };
      }>
    | {
        audioChunks?: Buffer[];
        usageCharacters?: number;
        taskUuid?: string;
        fail?: {
          errorCode: string;
          errorMessage: string;
          usageCharacters?: number;
          beforeAudio?: boolean;
        };
      },
  options: {
    onConnect?: (url: string, headers: Record<string, string>) => Promise<void> | void;
    handshakeError?: WebSocketHandshakeError;
  } = {},
): { calls: RecordedWsCall[]; connectWebSocket: PublicWebSocketConnector } {
  const calls: RecordedWsCall[] = [];
  const connectWebSocket: PublicWebSocketConnector = async (url, headers) => {
    if (options.onConnect) await options.onConnect(url, headers);
    if (options.handshakeError) throw options.handshakeError;
    const record: RecordedWsCall = { url, headers, sent: [] };
    calls.push(record);
    const pending: PublicWebSocketMessage[] = [];
    let notify: (() => void) | null = null;
    let done = false;
    let runTaskMsg: Record<string, unknown> | null = null;
    let continueTaskMsg: Record<string, unknown> | undefined;

    const push = (msg: PublicWebSocketMessage) => {
      pending.push(msg);
      const wake = notify;
      notify = null;
      wake?.();
    };
    const finish = () => {
      done = true;
      const wake = notify;
      notify = null;
      wake?.();
    };

    return {
      sendText(raw: string) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        record.sent.push(parsed);
        const header = (parsed.header ?? {}) as Record<string, unknown>;
        const action = header.action;
        const taskId = String(header.task_id ?? '');
        if (action === 'run-task') {
          runTaskMsg = parsed;
          push({
            type: 'text',
            data: JSON.stringify({
              header: { event: 'task-started', task_id: taskId, task_uuid: 'ali-ws-uuid-1' },
              payload: {},
            }),
          });
        } else if (action === 'continue-task') {
          continueTaskMsg = parsed;
        } else if (action === 'finish-task') {
          void Promise.resolve(
            handler({
              url,
              headers,
              runTask: runTaskMsg ?? {},
              continueTask: continueTaskMsg,
            }),
          ).then((outcome) => {
            if (outcome.fail) {
              if (!outcome.fail.beforeAudio && outcome.audioChunks?.length) {
                for (const chunk of outcome.audioChunks) push({ type: 'binary', data: chunk });
              }
              push({
                type: 'text',
                data: JSON.stringify({
                  header: {
                    event: 'task-failed',
                    task_id: taskId,
                    error_code: outcome.fail.errorCode,
                    error_message: outcome.fail.errorMessage,
                  },
                  payload:
                    outcome.fail.usageCharacters !== undefined
                      ? { usage: { characters: outcome.fail.usageCharacters } }
                      : {},
                }),
              });
              finish();
              return;
            }
            for (const chunk of outcome.audioChunks ?? [VALID_MP3_BYTES]) {
              push({ type: 'binary', data: chunk });
            }
            push({
              type: 'text',
              data: JSON.stringify({
                header: {
                  event: 'task-finished',
                  task_id: taskId,
                  ...(outcome.taskUuid ? { task_uuid: outcome.taskUuid } : {}),
                },
                payload: {
                  output: {},
                  ...(outcome.usageCharacters !== undefined
                    ? { usage: { characters: outcome.usageCharacters } }
                    : {}),
                },
              }),
            });
            finish();
          });
        }
      },
      close() {
        finish();
      },
      messages() {
        return {
          async *[Symbol.asyncIterator]() {
            while (true) {
              while (pending.length > 0) {
                yield pending.shift()!;
              }
              if (done) return;
              await new Promise<void>((resolve) => {
                notify = resolve;
              });
            }
          },
        };
      },
    };
  };
  return { calls, connectWebSocket };
}

describe('All 51 executable TTS routes — catalog, configuration, and tariff parity', () => {
  const ttsRoutes = catalog.routes.filter(
    (r) => r.operations.includes('text-to-speech') && r.status !== 'retired',
  );
  const executableTtsRoutes = ttsRoutes.filter((r) => r.adapter !== null);
  const comparisonOnlyTtsRoutes = ttsRoutes.filter((r) => r.adapter === null);

  it('wires adapters for all 51 executable TTS routes with zero comparison-only gaps', () => {
    expect(ttsRoutes).toHaveLength(51);
    expect(executableTtsRoutes).toHaveLength(51);
    expect(comparisonOnlyTtsRoutes).toHaveLength(0);
  });

  it('configures, preflights, quotes, and matches listed-price fallback identically on all 51 executable TTS routes', () => {
    const { storeOutput } = makeStoreOutput();
    const configuredAdapters = createDefaultAdapters({ env: FULL_TTS_ENV, storeOutput });
    const unconfiguredAdapters = createDefaultAdapters({ env: {}, storeOutput });
    const noStoreAdapters = createDefaultAdapters({ env: FULL_TTS_ENV });

    const deploymentsById = new Map(catalog.deployments.map((d) => [d.id, d]));

    for (const route of executableTtsRoutes) {
      const deployment = deploymentsById.get(route.deploymentId)!;
      const adapter = configuredAdapters.find((a) => a.id === route.adapter)!;
      expect(adapter, `missing adapter ${route.adapter} for ${route.id}`).toBeDefined();
      expect(adapter.supportedOperations).toContain('text-to-speech');
      expect(adapter.isConfigured(route, deployment), `expected configured: ${route.id}`).toBe(
        true,
      );

      const unconfigured = unconfiguredAdapters.find((a) => a.id === route.adapter)!;
      expect(
        unconfigured.isConfigured(route, deployment),
        `expected unconfigured without keys: ${route.id}`,
      ).toBe(false);

      if (
        (route.adapter === 'byteplus' && route.modelId === 'bytedance/seed-tts-3.0') ||
        (route.adapter === 'alibaba' &&
          deployment.endpointRegion === 'ap-southeast-1' &&
          route.modelId.startsWith('alibaba/cosyvoice-')) ||
        route.adapter === 'openai' ||
        route.adapter === 'elevenlabs' ||
        route.adapter === 'xai' ||
        route.adapter === 'replicate'
      ) {
        const noStore = noStoreAdapters.find((a) => a.id === route.adapter)!;
        expect(
          noStore.isConfigured(route, deployment),
          `inline/auth-download TTS route ${route.id} must require private output storage`,
        ).toBe(false);
      }

      const parsed = parseGenerationRequest({
        modelId: route.modelId,
        operation: 'text-to-speech',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'A quick brown fox jumps over the lazy dog.' },
      });
      expect(
        adapter.preflight!({ route, deployment, input: parsed }),
        `preflight failed for ${route.id}`,
      ).toBeNull();

      const plan = planGeneration(parsed, { executableRouteIds: [route.id] });
      const candidate = plan.candidates.find((c) => c.routeId === route.id)!;
      expect(candidate.executable, `${route.id} should be executable`).toBe(true);
      expect(candidate.estimatedCostMicros).toBeGreaterThan(0);

      const isVariableUnitAudio =
        route.modelId === 'bytedance/seed-audio-1.5' || route.modelId === 'openai/gpt-4o-mini-tts';
      const tariff = publishedTariffQuote(route, parsed);
      if (isVariableUnitAudio) {
        // Duration/token count is output-determined (not a fixed character-1k tariff), so fixed
        // publishedTariffQuote stays null while listedPriceFallbackQuote uses the bounded quote.
        expect(tariff).toBeNull();
      } else {
        expect(tariff?.unit).toBe('character-1k');
        expect(tariff?.amountMicros).toBe(candidate.estimatedCostMicros);
      }

      const fallback = listedPriceFallbackQuote(route, parsed, deployment);
      if (route.modelId === 'bytedance/seed-audio-1.5') {
        // Seed Audio 1.5 reserves the 6-minute ceiling at admission, fails closed without
        // delivered audio duration, and settles against exact verified delivered seconds.
        expect(fallback).toBeNull();
        const deliveredFallback = listedPriceFallbackQuote(route, parsed, deployment, {
          inputMedia: { deliveredOutputDurationSeconds: 10 },
        });
        expect(deliveredFallback?.amountMicros).toBeGreaterThan(0);
        expect(deliveredFallback!.amountMicros).toBeLessThan(candidate.estimatedCostMicros!);
      } else {
        expect(fallback?.amountMicros).toBe(candidate.estimatedCostMicros);
      }

      const expectOpaque =
        (route.adapter === 'byteplus' && route.modelId === 'bytedance/seed-tts-3.0') ||
        ['xai', 'fal', 'runway', 'replicate', 'elevenlabs', 'atlascloud'].includes(route.adapter!);
      expect(isOpaqueBillingRoute(route), `opaque billing check for ${route.id}`).toBe(
        expectOpaque,
      );
      if (expectOpaque && !isVariableUnitAudio) {
        expect(opaquePublishedTariffQuote(route, parsed)?.amountMicros).toBe(
          candidate.estimatedCostMicros,
        );
      } else if (isVariableUnitAudio) {
        expect(opaquePublishedTariffQuote(route, parsed)).toBeNull();
      }
    }
  });
});

describe('Official TTS provider adapters', () => {
  it('BytePlus Voice Seed TTS 3.0 streams JSONL MP3 across SG and EU deployments with strict regional keys and rejects invalid inputs', async () => {
    for (const [routeId, expectedHost, expectedApiKey] of [
      [
        'byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0',
        'voice.ap-southeast-1.bytepluses.com',
        'bp-voice-sg-key',
      ],
      [
        'byteplus-voice-eu-west/bytedance-seed-tts-3.0',
        'voice.eu-west.bytepluses.com',
        'bp-voice-eu-key',
      ],
    ] as const) {
      const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
      const { stored, storeOutput } = makeStoreOutput();
      const adapter = createBytePlusAdapter({
        env: FULL_TTS_ENV,
        storeOutput,
        fetch: async (input, init) => {
          requests.push({
            url: String(input),
            headers: new Headers(init?.headers),
            body: JSON.parse(String(init?.body)) as Record<string, unknown>,
          });
          const part1 = VALID_MP3_BYTES.subarray(0, 10).toString('base64');
          const part2 = VALID_MP3_BYTES.subarray(10).toString('base64');
          const jsonl = [
            JSON.stringify({ event: 'ready', session_id: 'sess-1' }),
            JSON.stringify({ event: 'audio', audio: part1 }),
            JSON.stringify({ event: 'audio', audio: part2 }),
            JSON.stringify({
              event: 'final',
              is_final: true,
              reason: 'TTS_STREAM_FINAL_REASON_CLOSED',
            }),
          ].join('\n');
          return new Response(jsonl, { status: 200, headers: { 'Content-Type': 'text/plain' } });
        },
      });

      const ctx = makeContext(routeId, {
        prompt: 'Welcome to Seed TTS 3.0!',
        voice: 'multi_female_jane_v3_uranus_bigtts',
        speed: 1.25,
        systemPrompt: 'Warm and energetic',
        outputFormat: 'mp3',
      });
      const res = await adapter.submit(ctx);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.url).toBe(
        `https://${expectedHost}/api/v3/text-to-speech/multi_female_jane_v3_uranus_bigtts/streaming`,
      );
      expect(requests[0]!.headers.get('X-Api-Key')).toBe(expectedApiKey);
      expect(requests[0]!.headers.get('X-Request-Id')).toBe(ctx.jobId);
      expect(requests[0]!.body).toEqual({
        text: 'Welcome to Seed TTS 3.0!',
        model_id: 'dola-seed-tts-3.0',
        output_format: { format: 'mp3', sample_rate: 24_000, bit_rate: 160_000 },
        enable_subtitle: false,
        voice_settings: { speed: 1.25, instructions: ['Warm and energetic'] },
      });
      expect(res.immediateResult?.status).toBe('succeeded');
      expect(res.immediateResult?.billedCostMicros).toBeNull();
      expect(res.immediateResult?.outputs?.[0]?.mediaType).toBe('audio/mpeg');
      expect(stored).toHaveLength(1);
    }

    // Default voice (omitted) and canonical short aliases (e.g. Playground `stokie_en` / `dylan_en`) map to official v3 voice IDs.
    {
      const mappedUrls: string[] = [];
      const { storeOutput: mappedStore } = makeStoreOutput();
      const mappedAdapter = createBytePlusAdapter({
        env: FULL_TTS_ENV,
        storeOutput: mappedStore,
        fetch: async (input) => {
          mappedUrls.push(String(input));
          const jsonl = [
            JSON.stringify({ event: 'ready', session_id: 'sess-map' }),
            JSON.stringify({ event: 'audio', audio: VALID_MP3_BYTES.toString('base64') }),
            JSON.stringify({
              event: 'final',
              is_final: true,
              reason: 'TTS_STREAM_FINAL_REASON_CLOSED',
            }),
          ].join('\n');
          return new Response(jsonl, { status: 200, headers: { 'Content-Type': 'text/plain' } });
        },
      });
      await mappedAdapter.submit(
        makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0', {
          prompt: 'Default voice test',
          outputFormat: 'mp3',
        }),
      );
      await mappedAdapter.submit(
        makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0', {
          prompt: 'Playground alias test',
          voice: 'stokie_en',
          outputFormat: 'mp3',
        }),
      );
      await mappedAdapter.submit(
        makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0', {
          prompt: 'Dylan alias test',
          voice: 'dylan_en',
          outputFormat: 'mp3',
        }),
      );
      await mappedAdapter.submit(
        makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0', {
          prompt: 'Legacy TTS 2.0 default alias test',
          voice: 'en_female_jane_uranus_bigtts',
          outputFormat: 'mp3',
        }),
      );
      expect(mappedUrls).toEqual([
        'https://voice.ap-southeast-1.bytepluses.com/api/v3/text-to-speech/multi_female_stokie_v3_uranus_bigtts/streaming',
        'https://voice.ap-southeast-1.bytepluses.com/api/v3/text-to-speech/multi_female_stokie_v3_uranus_bigtts/streaming',
        'https://voice.ap-southeast-1.bytepluses.com/api/v3/text-to-speech/multi_male_yangguangjieshuonan_v3_uranus_bigtts/streaming',
        'https://voice.ap-southeast-1.bytepluses.com/api/v3/text-to-speech/multi_female_jane_v3_uranus_bigtts/streaming',
      ]);
    }

    const { storeOutput } = makeStoreOutput();
    const sg = routeAndDeployment('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0');
    const eu = routeAndDeployment('byteplus-voice-eu-west/bytedance-seed-tts-3.0');

    // Regional isolation: SG key configures only SG; EU key configures only EU; unscoped legacy key configures neither.
    const sgOnlyAdapter = createBytePlusAdapter({
      env: { BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY: 'bp-voice-sg-only' },
      storeOutput,
    });
    expect(sgOnlyAdapter.isConfigured(sg.route, sg.deployment)).toBe(true);
    expect(sgOnlyAdapter.isConfigured(eu.route, eu.deployment)).toBe(false);
    await expect(
      sgOnlyAdapter.submit(makeContext('byteplus-voice-eu-west/bytedance-seed-tts-3.0')),
    ).rejects.toThrow(/BYTEPLUS_VOICE_EU_WEST_API_KEY/);

    const euOnlyAdapter = createBytePlusAdapter({
      env: { BYTEPLUS_VOICE_EU_WEST_API_KEY: 'bp-voice-eu-only' },
      storeOutput,
    });
    expect(euOnlyAdapter.isConfigured(eu.route, eu.deployment)).toBe(true);
    expect(euOnlyAdapter.isConfigured(sg.route, sg.deployment)).toBe(false);
    await expect(
      euOnlyAdapter.submit(makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0')),
    ).rejects.toThrow(/BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY/);

    const legacyUnscopedAdapter = createBytePlusAdapter({
      env: { BYTEPLUS_VOICE_API_KEY: 'legacy-unscoped-key' },
      storeOutput,
    });
    expect(legacyUnscopedAdapter.isConfigured(sg.route, sg.deployment)).toBe(false);
    expect(legacyUnscopedAdapter.isConfigured(eu.route, eu.deployment)).toBe(false);

    const adapter = createBytePlusAdapter({ env: FULL_TTS_ENV, storeOutput });
    // Path traversal voice ID rejected in preflight
    expect(
      adapter.preflight!(
        makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0', {
          voice: '../admin',
        }),
      ),
    ).toMatch(/voice ID/i);
    // WAV rejected in preflight
    expect(
      adapter.preflight!(
        makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0', {
          outputFormat: 'wav',
        }),
      ),
    ).toMatch(/MP3/i);

    // Incomplete JSONL stream fails closed as SubmissionUnknown
    const incompleteAdapter = createBytePlusAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      fetch: async () =>
        new Response(
          JSON.stringify({ event: 'audio', audio: VALID_MP3_BYTES.toString('base64') }) + '\n',
          { status: 200 },
        ),
    });
    await expect(
      incompleteAdapter.submit(makeContext('byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0')),
    ).rejects.toBeInstanceOf(SubmissionUnknown);
  });

  it('BytePlus ModelArk executes Seed Audio 1.5 with reference audio/image, speech_rate conversion, and usage.duration_ms settlement', async () => {
    const calls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const adapter = createBytePlusAdapter({
      env: FULL_TTS_ENV,
      fetch: async (input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push({ url: String(input), headers: new Headers(init?.headers), body });
        if (calls.length === 1) {
          return jsonResponse({
            id: 'cga-audio-1',
            model: 'dola-seed-audio-1-5-261128',
            content: {
              audios: [{ url: 'https://ark-content.tos-ap-southeast-1.volces.com/a1.wav' }],
            },
            usage: { duration_ms: 12_500 },
          });
        }
        return jsonResponse({
          id: 'cga-audio-2',
          model: 'dola-seed-audio-1-5-261128',
          content: [
            {
              audios: [{ url: 'https://ark-content.tos-ap-southeast-1.volces.com/a2.mp3' }],
            },
          ],
          usage: {},
        });
      },
    });

    // 1. Reference-audio voice cloning with speed=1.5 (+50 speech_rate), WAV, watermark=true
    const audioRefCtx: AdapterContext = {
      ...makeContext('byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5', {
        prompt: 'Speak warmly in the reference voice.',
        references: [
          { type: 'audio', asset: { url: 'https://media.example.com/voice-a.wav' } },
          { type: 'audio', asset: { url: 'https://media.example.com/voice-b.mp3' } },
        ],
        speed: 1.5,
        outputFormat: 'wav',
        watermark: true,
      }),
      costEvidenceScope: {
        workspaceId: 'ws-test',
        jobId: '00000000-0000-4000-8000-000000000001',
        routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5',
        attemptId: 'att-1',
        providerId: 'byteplus',
        deploymentId: 'byteplus-modelark-ap-southeast-1',
        upstreamReference: 'no-upstream-id:att-1',
        credentialIdentity: 'env:byteplus',
      },
    };
    const audioRefRes = await adapter.submit(audioRefCtx);
    expect(calls[0]!.url).toBe(
      'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations',
    );
    expect(calls[0]!.headers.get('Authorization')).toBe('Bearer bp-ark-key');
    expect(calls[0]!.body).toEqual({
      model: 'dola-seed-audio-1-5-261128',
      content: [
        { type: 'text', text: 'Speak warmly in the reference voice.' },
        {
          type: 'audio_url',
          audio_url: { url: 'https://media.example.com/voice-a.wav' },
          role: 'reference_audio',
        },
        {
          type: 'audio_url',
          audio_url: { url: 'https://media.example.com/voice-b.mp3' },
          role: 'reference_audio',
        },
      ],
      output_format: 'wav',
      audio_config: { sample_rate: 44_100, speech_rate: 50 },
      watermark: true,
    });
    expect(audioRefRes.immediateResult?.status).toBe('succeeded');
    // 12,500 ms * 2,500 micros/s / 1,000 = 31,250 micros
    expect(audioRefRes.immediateResult?.billedCostMicros).toBe(31_250);
    expect(audioRefRes.immediateResult?.costEvidence?.evidence).toMatchObject({
      basis: 'qualified-actual-usage',
      reference: 'byteplus-audio:cga-audio-1',
      lines: [{ quantity: 12_500, unitRateMicros: 2_500, ratePerUnits: 1_000 }],
    });
    expect(audioRefRes.immediateResult?.outputs?.[0]).toMatchObject({
      url: 'https://ark-content.tos-ap-southeast-1.volces.com/a1.wav',
      mediaType: 'audio/wav',
    });

    // 2. Single reference image + speed=0.5 (-50 speech_rate) + missing duration_ms => billedCostMicros: null
    const imageRefRes = await adapter.submit(
      makeContext('byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5', {
        prompt: 'Warm fireside holiday ambience.',
        references: [{ type: 'image', asset: { url: 'https://media.example.com/tree.png' } }],
        speed: 0.5,
        outputFormat: 'mp3',
      }),
    );
    expect(calls[1]!.body).toEqual({
      model: 'dola-seed-audio-1-5-261128',
      content: [
        { type: 'text', text: 'Warm fireside holiday ambience.' },
        {
          type: 'image_url',
          image_url: { url: 'https://media.example.com/tree.png' },
          role: 'reference_image',
        },
      ],
      output_format: 'mp3',
      audio_config: { sample_rate: 44_100, speech_rate: -50 },
      watermark: false,
    });
    expect(imageRefRes.immediateResult?.status).toBe('succeeded');
    expect(imageRefRes.immediateResult?.billedCostMicros).toBeNull();
    expect(imageRefRes.immediateResult?.costEvidence).toBeUndefined();
    expect(imageRefRes.immediateResult?.outputs?.[0]?.mediaType).toBe('audio/mpeg');

    // 3. Preflight rejects mixing audio + image references and >6 audio references
    expect(
      adapter.preflight!(
        makeContext('byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5', {
          references: [
            { type: 'audio', asset: { url: 'https://media.example.com/a.wav' } },
            { type: 'image', asset: { url: 'https://media.example.com/i.png' } },
          ],
        }),
      ),
    ).toMatch(/cannot combine/i);

    // 4. Missing output URL fails closed as SubmissionUnknown
    const missingUrlAdapter = createBytePlusAdapter({
      env: FULL_TTS_ENV,
      fetch: async () => jsonResponse({ id: 'cga-empty', content: { audios: [] } }),
    });
    await expect(
      missingUrlAdapter.submit(
        makeContext('byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5'),
      ),
    ).rejects.toBeInstanceOf(SubmissionUnknown);
  });

  it('Alibaba Model Studio executes CosyVoice v3 (Singapore WebSocket + Beijing HTTP) and Qwen3-TTS Flash (multimodal-generation) with usage settlement', async () => {
    const httpCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const { stored, storeOutput } = makeStoreOutput();
    const { calls: wsCalls, connectWebSocket } = makeCosyVoiceWsMock(() => ({
      audioChunks: [VALID_WAV_BYTES.subarray(0, 16), VALID_WAV_BYTES.subarray(16)],
      usageCharacters: 1_500,
    }));
    const adapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      connectWebSocket,
      fetch: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        httpCalls.push({ url, body });
        if (url.endsWith('/SpeechSynthesizer')) {
          return jsonResponse({
            output: {
              finish_reason: 'stop',
              audio: { url: 'https://dashscope.oss-cn-beijing.aliyuncs.com/cosy-bj.mp3' },
            },
            usage: { characters: 1_000 },
            request_id: 'ali-req-bj-1',
          });
        }
        return jsonResponse({
          output: {
            finish_reason: 'stop',
            audio: {
              url: 'http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/1d/ea/qwen.wav?Expires=1757400000&OSSAccessKeyId=LTAI5t&Signature=abc%2B123%3D',
            },
          },
          usage: { characters: 50 },
          request_id: 'ali-req-2',
        });
      },
    });

    // CosyVoice v3 Flash SG -> WebSocket (/api-ws/v1/inference) with WAV, speed, seed + inline output storage
    const cosyCtx = makeContext('alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash', {
      prompt: 'a'.repeat(1_000),
      voice: 'longanyang',
      outputFormat: 'wav',
      speed: 1.1,
      seed: 42,
    });
    const cosyRes = await adapter.submit(cosyCtx);
    expect(wsCalls).toHaveLength(1);
    expect(wsCalls[0]!.url).toBe(
      alibabaCosyVoiceWebSocketUrl('https://ws-sg.ap-southeast-1.maas.aliyuncs.com/api/v1'),
    );
    expect(wsCalls[0]!.url).toBe(
      'wss://ws-sg.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/inference',
    );
    expect(wsCalls[0]!.headers).toEqual({ Authorization: 'Bearer ali-sg-key' });
    expect(wsCalls[0]!.sent.map((m) => (m.header as Record<string, unknown>).action)).toEqual([
      'run-task',
      'continue-task',
      'finish-task',
    ]);
    expect(wsCalls[0]!.sent[0]!.payload).toEqual({
      task_group: 'audio',
      task: 'tts',
      function: 'SpeechSynthesizer',
      model: 'cosyvoice-v3-flash',
      parameters: {
        text_type: 'PlainText',
        voice: 'longanyang',
        format: 'wav',
        sample_rate: 24_000,
        rate: 1.1,
        seed: 42,
      },
      input: {},
    });
    expect(wsCalls[0]!.sent[1]!.payload).toEqual({
      input: { text: 'a'.repeat(1_000) },
    });
    expect(cosyRes.immediateResult?.status).toBe('succeeded');
    // 1,500 reported chars * $0.013/1k = 19,500 micros (higher than 1,000-char floor of 13,000)
    expect(cosyRes.immediateResult?.billedCostMicros).toBe(19_500);
    expect(cosyRes.immediateResult?.outputs?.[0]).toMatchObject({
      mediaType: 'audio/wav',
      byteLength: VALID_WAV_BYTES.byteLength,
    });
    expect(stored).toHaveLength(1);

    // CosyVoice v3 Plus Beijing -> HTTP non-real-time SpeechSynthesizer
    const bjCosyCtx = makeContext('alibaba-model-studio-cn-beijing/alibaba-cosyvoice-v3-plus', {
      prompt: 'a'.repeat(1_000),
      voice: 'longanhuan',
      outputFormat: 'mp3',
    });
    const bjCosyRes = await adapter.submit(bjCosyCtx);
    expect(httpCalls[0]!.url).toBe(
      'https://ws-bj.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer',
    );
    expect(httpCalls[0]!.body).toEqual({
      model: 'cosyvoice-v3-plus',
      input: {
        text: 'a'.repeat(1_000),
        voice: 'longanhuan',
        format: 'mp3',
        sample_rate: 24_000,
      },
    });
    expect(bjCosyRes.immediateResult?.status).toBe('succeeded');
    expect(bjCosyRes.immediateResult?.billedCostMicros).toBe(28_671);
    expect(bjCosyRes.immediateResult?.outputs?.[0]).toMatchObject({
      url: 'https://dashscope.oss-cn-beijing.aliyuncs.com/cosy-bj.mp3',
      mediaType: 'audio/mpeg',
    });

    // Qwen3-TTS Flash Beijing (WAV, 100 chars prompt vs 50 reported chars -> settles exact usage 574 micros without over-flooring)
    const qwenCtx = makeContext('alibaba-model-studio-cn-beijing/qwen-qwen3-tts-flash', {
      prompt: 'a'.repeat(100),
      voice: 'Cherry',
    });
    const qwenRes = await adapter.submit(qwenCtx);
    expect(httpCalls[1]!.url).toBe(
      'https://ws-bj.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    );
    expect(httpCalls[1]!.body).toEqual({
      model: 'qwen3-tts-flash',
      input: { text: 'a'.repeat(100), voice: 'Cherry' },
    });
    expect(qwenRes.immediateResult?.status).toBe('succeeded');
    // Authoritative usage.characters = 50 => ceil(50 * 11,469 / 1,000) = 574 micros (no synthetic floor to 100 chars)
    expect(qwenRes.immediateResult?.billedCostMicros).toBe(574);
    expect(qwenRes.immediateResult?.supplierCostMicros).toBeUndefined();
    // Documented HTTP Alibaba OSS URL is upgraded to HTTPS with signed query preserved verbatim
    expect(qwenRes.immediateResult?.outputs?.[0]).toMatchObject({
      url: 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/1d/ea/qwen.wav?Expires=1757400000&OSSAccessKeyId=LTAI5t&Signature=abc%2B123%3D',
      mediaType: 'audio/wav',
    });

    // Non-OSS HTTP URLs are still rejected fail-closed as SubmissionUnknown
    const badHttpAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      fetch: async () =>
        jsonResponse({
          output: { finish_reason: 'stop', audio: { url: 'http://evil.example.com/qwen.wav' } },
          usage: { characters: 50 },
        }),
    });
    await expect(badHttpAdapter.submit(qwenCtx)).rejects.toBeInstanceOf(SubmissionUnknown);

    // Default pinned fetch & WebSocket block private-IP resolution on workspace endpoints (DNS rebinding guard)
    const pinnedAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    await expect(
      pinnedAdapter.submit(
        makeContext('alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash'),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);
    await expect(
      pinnedAdapter.submit(
        makeContext('alibaba-model-studio-cn-beijing/alibaba-cosyvoice-v3-flash'),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);

    // Preflight caps
    expect(
      adapter.preflight!(
        makeContext('alibaba-model-studio-ap-southeast-1/qwen-qwen3-tts-flash', {
          prompt: 'x'.repeat(601),
        }),
      ),
    ).toMatch(/600/);
    expect(
      adapter.preflight!(
        makeContext('alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-plus', {
          seed: 70_000,
        }),
      ),
    ).toMatch(/65535/);
  });

  it('Alibaba Model Studio matches 2x Han character reservations, DashScope usage settlement, and missing-usage fallback', async () => {
    const chinese1k = '中'.repeat(1_000);
    const { storeOutput } = makeStoreOutput();
    const { route: cosyRoute, deployment: sgDeployment } = routeAndDeployment(
      'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash',
    );
    const parsedCosy = parseGenerationRequest({
      modelId: 'alibaba/cosyvoice-v3-flash',
      operation: 'text-to-speech',
      routeId: cosyRoute.id,
      billing: 'managed',
      input: { prompt: chinese1k, voice: 'longanyang', outputFormat: 'mp3' },
    });

    // Managed reservation, publishedTariffQuote, and listedPriceFallbackQuote all reserve 2,000 billable chars = 26,000 micros
    const plan = planGeneration(parsedCosy, { executableRouteIds: [cosyRoute.id] });
    expect(plan.reservationMicros).toBe(26_000);
    expect(publishedTariffQuote(cosyRoute, parsedCosy)).toMatchObject({
      unit: 'character-1k',
      quantity: 2_000,
      amountMicros: 26_000,
    });
    expect(listedPriceFallbackQuote(cosyRoute, parsedCosy, sgDeployment)?.amountMicros).toBe(
      26_000,
    );

    // DashScope reports usage.characters = 2,000 => settled matches reservation exactly (no operator shortfall)
    const adapterWithUsage = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      connectWebSocket: makeCosyVoiceWsMock(() => ({
        audioChunks: [VALID_MP3_BYTES],
        usageCharacters: 2_000,
      })).connectWebSocket,
    });
    const resWithUsage = await adapterWithUsage.submit({
      jobId: '00000000-0000-4000-8000-000000000099',
      route: cosyRoute,
      deployment: sgDeployment,
      input: parsedCosy,
    });
    expect(resWithUsage.immediateResult?.billedCostMicros).toBe(26_000);
    expect(resWithUsage.immediateResult?.billedCostMicros).toBeLessThanOrEqual(
      plan.reservationMicros!,
    );

    // Missing usage.characters returns null for delivery fallback, which settles at the full 26,000-micro 2x Han tariff
    const adapterNoUsage = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      connectWebSocket: makeCosyVoiceWsMock(() => ({
        audioChunks: [VALID_MP3_BYTES],
      })).connectWebSocket,
    });
    const resNoUsage = await adapterNoUsage.submit({
      jobId: '00000000-0000-4000-8000-000000000098',
      route: cosyRoute,
      deployment: sgDeployment,
      input: parsedCosy,
    });
    expect(resNoUsage.immediateResult?.billedCostMicros).toBeNull();
    expect(listedPriceFallbackQuote(cosyRoute, parsedCosy, sgDeployment)?.amountMicros).toBe(
      26_000,
    );

    // Qwen3-TTS Flash Beijing with 300 Chinese chars => 600 billable chars => ceil(600 * 11,469 / 1,000) = 6,882 micros
    const { route: qwenRoute, deployment: bjDeployment } = routeAndDeployment(
      'alibaba-model-studio-cn-beijing/qwen-qwen3-tts-flash',
    );
    const parsedQwen = parseGenerationRequest({
      modelId: 'qwen/qwen3-tts-flash',
      operation: 'text-to-speech',
      routeId: qwenRoute.id,
      billing: 'managed',
      input: { prompt: '漢'.repeat(300), voice: 'Cherry' },
    });
    const qwenPlan = planGeneration(parsedQwen, { executableRouteIds: [qwenRoute.id] });
    expect(qwenPlan.reservationMicros).toBe(6_882);
    expect(listedPriceFallbackQuote(qwenRoute, parsedQwen, bjDeployment)?.amountMicros).toBe(6_882);
  });

  it('Alibaba Model Studio CosyVoice v3 zero-shot voice cloning enrolls, polls until OK, synthesizes, and always cleans up ephemeral voice', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const { storeOutput } = makeStoreOutput();
    let queryCount = 0;
    const { calls: wsCalls, connectWebSocket } = makeCosyVoiceWsMock(
      () => ({
        audioChunks: [VALID_MP3_BYTES],
        usageCharacters: 200,
      }),
      {
        onConnect: (url) => {
          calls.push({ url, body: { input: { action: 'ws-synth' } } });
        },
      },
    );
    const adapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      connectWebSocket,
      fetch: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push({ url, body });
        const action = (body.input as Record<string, unknown>).action;
        if (action === 'create_voice') {
          return jsonResponse({
            output: { voice_id: 'cosyvoice-v3-flash-ogtmp-12345' },
            request_id: 'ali-enroll-1',
          });
        }
        if (action === 'query_voice') {
          queryCount += 1;
          return jsonResponse({
            output: { status: queryCount === 1 ? 'DEPLOYING' : 'OK' },
            request_id: `ali-query-${queryCount}`,
          });
        }
        return jsonResponse({ output: {}, request_id: 'ali-del-1' });
      },
    });

    const cloneCtx = makeContext('alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash', {
      prompt: 'Cloned narration test.',
      references: [{ type: 'audio', asset: { url: 'https://media.example.com/host.wav' } }],
      outputFormat: 'mp3',
    });
    expect(adapter.preflight!(cloneCtx)).toBeNull();
    const cloneRes = await adapter.submit(cloneCtx);
    expect(cloneRes.immediateResult?.status).toBe('succeeded');
    expect(cloneRes.immediateResult?.billedCostMicros).toBe(2_600);
    expect(cloneRes.immediateResult?.outputs?.[0]).toMatchObject({
      mediaType: 'audio/mpeg',
      byteLength: VALID_MP3_BYTES.byteLength,
    });
    expect(
      calls.map((c) => [
        c.url.split('/').at(-1),
        (c.body.input as Record<string, unknown>).action ?? 'synth',
      ]),
    ).toEqual([
      ['customization', 'create_voice'],
      ['customization', 'query_voice'],
      ['customization', 'query_voice'],
      ['inference', 'ws-synth'],
      ['customization', 'delete_voice'],
    ]);
    expect(calls[0]!.body).toEqual({
      model: 'voice-enrollment',
      input: {
        action: 'create_voice',
        target_model: 'cosyvoice-v3-flash',
        prefix: 'ogtmp',
        audio: 'https://media.example.com/host.wav',
      },
    });
    expect(
      (
        (wsCalls[0]!.sent[0]!.payload as Record<string, unknown>).parameters as Record<
          string,
          unknown
        >
      ).voice,
    ).toBe('cosyvoice-v3-flash-ogtmp-12345');
    expect(calls[4]!.body).toEqual({
      model: 'voice-enrollment',
      input: {
        action: 'delete_voice',
        voice_id: 'cosyvoice-v3-flash-ogtmp-12345',
      },
    });

    // UNDEPLOYED enrollment rejects with SubmissionRejected before synthesis AND still deletes the ephemeral voice
    const undeployedActions: string[] = [];
    const undeployedAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      fetch: async (input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const action = String((body.input as Record<string, unknown>).action ?? 'synth');
        undeployedActions.push(`${String(input).split('/').at(-1)}:${action}`);
        if (action === 'create_voice') {
          return jsonResponse({ output: { voice_id: 'cosyvoice-v3-plus-ogtmp-bad' } });
        }
        if (action === 'query_voice') {
          return jsonResponse({ output: { status: 'UNDEPLOYED' } });
        }
        return jsonResponse({ output: {} });
      },
    });
    await expect(
      undeployedAdapter.submit(
        makeContext('alibaba-model-studio-cn-beijing/alibaba-cosyvoice-v3-plus', {
          prompt: 'Bad audio sample',
          references: [{ type: 'audio', asset: { url: 'https://media.example.com/noise.wav' } }],
        }),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);
    expect(undeployedActions).toEqual([
      'customization:create_voice',
      'customization:query_voice',
      'customization:delete_voice',
    ]);

    // Synthesis handshake rejection still runs delete_voice cleanup in finally
    const failCleanupActions: string[] = [];
    const synthFailAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      connectWebSocket: makeCosyVoiceWsMock(() => ({}), {
        onConnect: (url) => {
          failCleanupActions.push(`${url.split('/').at(-1)}:ws-synth`);
        },
        handshakeError: new WebSocketHandshakeError(400, { message: 'Invalid parameter' }),
      }).connectWebSocket,
      fetch: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const action = String((body.input as Record<string, unknown>).action ?? 'synth');
        failCleanupActions.push(`${url.split('/').at(-1)}:${action}`);
        if (action === 'create_voice') return jsonResponse({ output: { voice_id: 'cosy-tmp-9' } });
        if (action === 'query_voice') return jsonResponse({ output: { status: 'OK' } });
        return jsonResponse({ output: {} });
      },
    });
    await expect(synthFailAdapter.submit(cloneCtx)).rejects.toBeInstanceOf(SubmissionRejected);
    expect(failCleanupActions).toEqual([
      'customization:create_voice',
      'customization:query_voice',
      'inference:ws-synth',
      'customization:delete_voice',
    ]);

    // Preflight rejects combining preset voice + references.audio, and rejects references on qwen3-tts-flash
    expect(
      adapter.preflight!(
        makeContext('alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash', {
          voice: 'longanyang',
          references: [{ type: 'audio', asset: { url: 'https://media.example.com/host.wav' } }],
        }),
      ),
    ).toMatch(/cannot combine/i);
    expect(
      adapter.preflight!(
        makeContext('alibaba-model-studio-ap-southeast-1/qwen-qwen3-tts-flash', {
          references: [{ type: 'audio', asset: { url: 'https://media.example.com/host.wav' } }],
        }),
      ),
    ).toMatch(/references/i);
  });

  it('Alibaba Model Studio CosyVoice v3 persists enrolled voices, renews submission lease across enrollment and before synthesis, and supports retryable cleanupAssets', async () => {
    // 1. Happy path with engine hooks: renew -> create_voice -> persist -> renew+query -> renew -> synth (delegates delete to cleanupAssets)
    const events: string[] = [];
    const { storeOutput } = makeStoreOutput();
    let queryCount = 0;
    const hookedAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      sleep: async () => {},
      connectWebSocket: makeCosyVoiceWsMock(
        () => ({
          audioChunks: [VALID_MP3_BYTES],
          usageCharacters: 100,
        }),
        {
          onConnect: (url) => {
            events.push(`${url.split('/').at(-1)}:ws-synth`);
          },
        },
      ).connectWebSocket,
      fetch: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const action = String((body.input as Record<string, unknown>).action ?? 'synth');
        events.push(`${url.split('/').at(-1)}:${action}`);
        if (action === 'create_voice') {
          return jsonResponse({ output: { voice_id: 'cosy-v3-persisted-1' } });
        }
        queryCount += 1;
        return jsonResponse({ output: { status: queryCount === 1 ? 'DEPLOYING' : 'OK' } });
      },
    });

    const recorded: string[][] = [];
    const baseCtx = makeContext('alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash', {
      prompt: 'Cloned with durable cleanup.',
      references: [{ type: 'audio', asset: { url: 'https://media.example.com/host.wav' } }],
      outputFormat: 'mp3',
    });
    const hookedRes = await hookedAdapter.submit({
      ...baseCtx,
      renewSubmissionLease: async () => {
        events.push('renew');
      },
      recordProviderAssetIds: async (ids) => {
        recorded.push([...ids]);
        events.push(`persist:${ids.join(',')}`);
      },
    });
    expect(recorded).toEqual([['cosy-v3-persisted-1']]);
    expect(hookedRes.providerAssetIds).toEqual(['cosy-v3-persisted-1']);
    expect(hookedRes.immediateResult?.status).toBe('succeeded');
    expect(events).toEqual([
      'renew',
      'customization:create_voice',
      'persist:cosy-v3-persisted-1',
      'renew',
      'customization:query_voice',
      'renew',
      'customization:query_voice',
      'renew',
      'inference:ws-synth',
    ]);

    // 2. recordProviderAssetIds failure attempts delete_voice and attaches remainingProviderAssetIds when delete fails
    const persistFailActions: string[] = [];
    const persistFailAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      sleep: async () => {},
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const action = String((body.input as Record<string, unknown>).action ?? 'synth');
        persistFailActions.push(action);
        if (action === 'create_voice') {
          return jsonResponse({ output: { voice_id: 'cosy-persist-fail-1' } });
        }
        if (action === 'delete_voice') {
          return jsonResponse({ code: 'InternalError', message: 'busy' }, 503);
        }
        throw new Error(`Unexpected action ${action}`);
      },
    });
    await expect(
      persistFailAdapter.submit({
        ...baseCtx,
        recordProviderAssetIds: async () => {
          throw new Error('DB unavailable');
        },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(SubmissionRejected);
      expect((err as SubmissionRejected).remainingProviderAssetIds).toEqual([
        'cosy-persist-fail-1',
      ]);
      return true;
    });
    expect(persistFailActions).toEqual(['create_voice', 'delete_voice']);

    // 3. SubmissionLeaseLost right before synthesis aborts BEFORE billable synthesis
    const leaseLostActions: string[] = [];
    let renewCalls = 0;
    const leaseLostAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      sleep: async () => {},
      connectWebSocket: async () => {
        throw new Error('WebSocket synthesis must not be called after lease loss');
      },
      fetch: async (input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const action = String((body.input as Record<string, unknown>).action ?? 'synth');
        leaseLostActions.push(`${String(input).split('/').at(-1)}:${action}`);
        if (action === 'create_voice') {
          return jsonResponse({ output: { voice_id: 'cosy-lease-lost-1' } });
        }
        if (action === 'query_voice') {
          return jsonResponse({ output: { status: 'OK' } });
        }
        throw new Error('SpeechSynthesizer must not be called after lease loss');
      },
    });
    await expect(
      leaseLostAdapter.submit({
        ...baseCtx,
        recordProviderAssetIds: async () => {},
        renewSubmissionLease: async () => {
          renewCalls += 1;
          if (renewCalls === 3) throw new SubmissionLeaseLost();
        },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(SubmissionLeaseLost);
      expect((err as SubmissionLeaseLost).remainingProviderAssetIds).toBeUndefined();
      return true;
    });
    expect(leaseLostActions).toEqual(['customization:create_voice', 'customization:query_voice']);

    // 4. SubmissionLeaseLost without recordProviderAssetIds attempts direct delete and returns remainingProviderAssetIds on delete failure
    const unpersistedLeaseActions: string[] = [];
    let unpersistedRenews = 0;
    const unpersistedLeaseAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      sleep: async () => {},
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const action = String((body.input as Record<string, unknown>).action ?? 'synth');
        unpersistedLeaseActions.push(action);
        if (action === 'create_voice') {
          return jsonResponse({ output: { voice_id: 'cosy-unpersisted-lease-1' } });
        }
        if (action === 'delete_voice') {
          return new Response('unavailable', { status: 503 });
        }
        throw new Error(`Unexpected action ${action}`);
      },
    });
    await expect(
      unpersistedLeaseAdapter.submit({
        ...baseCtx,
        renewSubmissionLease: async () => {
          unpersistedRenews += 1;
          if (unpersistedRenews === 2) throw new SubmissionLeaseLost();
        },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(SubmissionLeaseLost);
      expect((err as SubmissionLeaseLost).remainingProviderAssetIds).toEqual([
        'cosy-unpersisted-lease-1',
      ]);
      return true;
    });
    expect(unpersistedLeaseActions).toEqual(['create_voice', 'delete_voice']);

    // 5. Rejection during query_voice attaches remainingProviderAssetIds if delete_voice fails
    const rejectFailDeleteAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      sleep: async () => {},
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const action = String((body.input as Record<string, unknown>).action ?? 'synth');
        if (action === 'create_voice') {
          return jsonResponse({ output: { voice_id: 'cosy-reject-del-fail-1' } });
        }
        if (action === 'query_voice') {
          return jsonResponse({ output: { status: 'UNDEPLOYED' } });
        }
        return jsonResponse({ code: 'Throttling' }, 429);
      },
    });
    await expect(rejectFailDeleteAdapter.submit(baseCtx)).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(SubmissionRejected);
      expect((err as SubmissionRejected).remainingProviderAssetIds).toEqual([
        'cosy-reject-del-fail-1',
      ]);
      return true;
    });

    // 6. cleanupAssets handles 200 OK, 404, VoiceNotFound, transient 503, network failure, and missing credentials
    const cleanupVoices: string[] = [];
    const cleanupAdapter = createAlibabaMediaAdapter({
      env: FULL_TTS_ENV,
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const voiceId = String((body.input as Record<string, unknown>).voice_id);
        cleanupVoices.push(voiceId);
        if (voiceId === 'v-ok') return jsonResponse({ output: {} });
        if (voiceId === 'v-404') return new Response('not found', { status: 404 });
        if (voiceId === 'v-code-not-found') {
          return jsonResponse({ code: 'VoiceNotFound', message: 'already gone' }, 400);
        }
        if (voiceId === 'v-503') return jsonResponse({ code: 'ServiceUnavailable' }, 503);
        throw new Error('network reset');
      },
    });
    const { route: cosyRoute, deployment: sgDeployment } = routeAndDeployment(
      'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash',
    );
    const failedIds = await cleanupAdapter.cleanupAssets!({
      jobId: baseCtx.jobId,
      route: cosyRoute,
      deployment: sgDeployment,
      input: baseCtx.input,
      upstreamId: '',
      assetIds: ['v-ok', 'v-404', 'v-code-not-found', 'v-503', 'v-net'],
    });
    expect(cleanupVoices).toEqual(['v-ok', 'v-404', 'v-code-not-found', 'v-503', 'v-net']);
    expect(failedIds).toEqual(['v-503', 'v-net']);

    const unconfiguredCleanup = createAlibabaMediaAdapter({ env: {} });
    expect(
      await unconfiguredCleanup.cleanupAssets!({
        jobId: baseCtx.jobId,
        route: cosyRoute,
        deployment: sgDeployment,
        input: baseCtx.input,
        upstreamId: '',
        assetIds: ['v-keep-1'],
      }),
    ).toEqual(['v-keep-1']);
  });

  it('MiniMax official T2A v2 submits URL mode, enforces system voices on managed, handles 2x Han and voice fees', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createMiniMaxMediaAdapter({
      env: FULL_TTS_ENV,
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return jsonResponse({
          data: { audio: 'https://cdn.minimax.io/t2a/out.wav', status: 2 },
          extra_info: { usage_characters: 300, usage_voice_count: 0 },
          base_resp: { status_code: 0, status_msg: 'success' },
        });
      },
    });

    const ctx = makeContext('minimax-undisclosed/minimax-speech-2.8-hd', {
      prompt: 'a'.repeat(500),
      voice: 'English_CalmWoman',
      speed: 1.2,
      outputFormat: 'wav',
    });
    const res = await adapter.submit(ctx);
    expect(calls[0]!.url).toBe('https://api.minimax.io/v1/t2a_v2');
    expect(calls[0]!.body).toEqual({
      model: 'speech-2.8-hd',
      text: 'a'.repeat(500),
      stream: false,
      output_format: 'url',
      voice_setting: { voice_id: 'English_CalmWoman', speed: 1.2, vol: 1, pitch: 0 },
      audio_setting: { sample_rate: 32_000, format: 'wav', channel: 1 },
    });
    expect(res.immediateResult?.status).toBe('succeeded');
    // Authoritative usage_characters = 300 settles at 30,000 micros without over-flooring to 500-char prompt estimate
    expect(res.immediateResult?.billedCostMicros).toBe(30_000);
    expect(res.immediateResult?.supplierCostMicros).toBeUndefined();
    expect(res.immediateResult?.outputs?.[0]).toMatchObject({
      url: 'https://cdn.minimax.io/t2a/out.wav',
      mediaType: 'audio/wav',
    });

    // Managed billing rejects custom/unknown voice IDs (first-use voice clone/design fees are unreserved)
    expect(
      adapter.preflight!(
        makeContext('minimax-undisclosed/minimax-speech-2.8-hd', {
          voice: 'custom_cloned_voice_01',
        }),
      ),
    ).toMatch(/system voice/i);

    // BYOK billing permits custom voice IDs on the caller's own MiniMax account
    const byokCtx = makeContext('minimax-undisclosed/minimax-speech-2.8-hd', {
      prompt: 'Custom BYOK voice',
      voice: 'custom_cloned_voice_01',
    });
    byokCtx.input = { ...byokCtx.input, billing: 'byok' };
    expect(adapter.preflight!(byokCtx)).toBeNull();
    const byokRes = await adapter.submit(byokCtx);
    expect(byokRes.immediateResult?.status).toBe('succeeded');
    expect(calls[1]!.body.voice_setting).toMatchObject({ voice_id: 'custom_cloned_voice_01' });

    // Non-zero usage_voice_count fails closed to billedCostMicros: null for reconciliation
    const voiceFeeAdapter = createMiniMaxMediaAdapter({
      env: FULL_TTS_ENV,
      fetch: async () =>
        jsonResponse({
          data: { audio: 'https://cdn.minimax.io/t2a/out.mp3', status: 2 },
          extra_info: { usage_characters: 500, usage_voice_count: 1 },
          base_resp: { status_code: 0, status_msg: 'success' },
        }),
    });
    const voiceFeeRes = await voiceFeeAdapter.submit(
      makeContext('minimax-undisclosed/minimax-speech-2.8-hd', {
        prompt: 'First use fee',
        voice: 'English_CalmWoman',
      }),
    );
    expect(voiceFeeRes.immediateResult?.status).toBe('succeeded');
    expect(voiceFeeRes.immediateResult?.billedCostMicros).toBeNull();

    // 2x Han character reservation, usage settlement, and missing-usage fallback parity on MiniMax and Replicate
    const chinese500 = '中'.repeat(500);
    const { route: mmRoute, deployment: mmDep } = routeAndDeployment(
      'minimax-undisclosed/minimax-speech-2.8-hd',
    );
    const parsedMmZh = parseGenerationRequest({
      modelId: 'minimax/speech-2.8-hd',
      operation: 'text-to-speech',
      routeId: mmRoute.id,
      billing: 'managed',
      input: { prompt: chinese500, voice: 'English_CalmWoman', outputFormat: 'mp3' },
    });
    const mmPlan = planGeneration(parsedMmZh, { executableRouteIds: [mmRoute.id] });
    expect(mmPlan.reservationMicros).toBe(100_000);
    expect(publishedTariffQuote(mmRoute, parsedMmZh)).toMatchObject({
      unit: 'character-1k',
      quantity: 1_000,
      amountMicros: 100_000,
    });
    expect(listedPriceFallbackQuote(mmRoute, parsedMmZh, mmDep)?.amountMicros).toBe(100_000);

    const { route: repRoute, deployment: repDep } = routeAndDeployment(
      'replicate-undisclosed/minimax-speech-2.8-turbo',
    );
    const parsedRepZh = parseGenerationRequest({
      modelId: 'minimax/speech-2.8-turbo',
      operation: 'text-to-speech',
      routeId: repRoute.id,
      billing: 'managed',
      input: { prompt: chinese500, voice: 'English_CalmWoman', outputFormat: 'mp3' },
    });
    const repPlan = planGeneration(parsedRepZh, { executableRouteIds: [repRoute.id] });
    expect(repPlan.reservationMicros).toBe(60_000);
    expect(opaquePublishedTariffQuote(repRoute, parsedRepZh)).toMatchObject({
      unit: 'character-1k',
      quantity: 1_000,
      amountMicros: 60_000,
    });
    expect(listedPriceFallbackQuote(repRoute, parsedRepZh, repDep)?.amountMicros).toBe(60_000);

    // Non-zero base_resp.status_code returns failed
    const failingAdapter = createMiniMaxMediaAdapter({
      env: FULL_TTS_ENV,
      fetch: async () =>
        jsonResponse({ base_resp: { status_code: 2013, status_msg: 'invalid params' } }),
    });
    const failed = await failingAdapter.submit(
      makeContext('minimax-undisclosed/minimax-speech-02-hd'),
    );
    expect(failed.immediateResult?.status).toBe('failed');
  });

  it('xAI official Grok TTS stores verified binary MP3/WAV audio and rejects byte/format mismatch', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const { stored, storeOutput } = makeStoreOutput();
    const adapter = createXaiAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      fetch: async (input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push({ url: String(input), body });
        const fmt = (body.output_format as Record<string, unknown>).codec;
        return new Response(fmt === 'wav' ? VALID_WAV_BYTES : VALID_MP3_BYTES, {
          status: 200,
          headers: { 'Content-Type': fmt === 'wav' ? 'audio/wav' : 'audio/mpeg' },
        });
      },
    });

    const wavRes = await adapter.submit(
      makeContext('xai-undisclosed/xai-grok-tts', {
        prompt: 'Hello from Grok TTS.',
        voice: 'rex',
        speed: 1.2,
        outputFormat: 'wav',
      }),
    );
    expect(calls[0]!.url).toBe('https://api.x.ai/v1/tts');
    expect(calls[0]!.body).toEqual({
      text: 'Hello from Grok TTS.',
      voice_id: 'rex',
      language: 'auto',
      output_format: { codec: 'wav', sample_rate: 24_000 },
      speed: 1.2,
    });
    expect(wavRes.immediateResult?.status).toBe('succeeded');
    expect(wavRes.immediateResult?.outputs?.[0]?.mediaType).toBe('audio/wav');
    expect(stored).toHaveLength(1);

    // Mismatched audio bytes fail closed as SubmissionUnknown
    const badBytesAdapter = createXaiAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      fetch: async () => new Response(VALID_WAV_BYTES, { status: 200 }),
    });
    await expect(
      badBytesAdapter.submit(makeContext('xai-undisclosed/xai-grok-tts', { outputFormat: 'mp3' })),
    ).rejects.toBeInstanceOf(SubmissionUnknown);

    expect(adapter.preflight!(makeContext('xai-undisclosed/xai-grok-tts', { speed: 1.8 }))).toMatch(
      /0\.7.*1\.5/,
    );

    // A failing body.cancel() on a 4xx response must not override SubmissionRejected
    const cancelErrorAdapter = createXaiAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      fetch: async () =>
        new Response(
          new ReadableStream({
            cancel() {
              return Promise.reject(new Error('stream cancel failed'));
            },
          }),
          { status: 400 },
        ),
    });
    await expect(
      cancelErrorAdapter.submit(makeContext('xai-undisclosed/xai-grok-tts')),
    ).rejects.toBeInstanceOf(SubmissionRejected);
  });
});

describe('Aggregator TTS provider adapters (fal, Pika, Runway, Replicate)', () => {
  it('fal handles all 10 TTS endpoints with exact field mappings, queue polling, and route-specific preflight rejections', async () => {
    const submits: Array<{ url: string; body: Record<string, unknown> }> = [];
    const polls: string[] = [];
    const adapter = createFalAdapter({
      env: FULL_TTS_ENV,
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          submits.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
          return jsonResponse({ request_id: `fal-req-${submits.length}` });
        }
        polls.push(url);
        if (url.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        return jsonResponse({
          audio: {
            url: 'https://v3.fal.media/files/audio/result.mp3',
            content_type: 'audio/mpeg',
          },
        });
      },
    });

    // 1. Seed TTS 3.0 on fal
    const seedCtx = makeContext('fal-undisclosed/bytedance-seed-tts-3.0', {
      prompt: 'Hi Seed!',
      voice: 'stokie_en',
      speed: 1.1,
      systemPrompt: 'Calm narrator',
      outputFormat: 'mp3',
    });
    const seedSubmit = await adapter.submit(seedCtx);
    expect(submits[0]!.url).toBe('https://queue.fal.run/bytedance/seed-tts/v3');
    expect(submits[0]!.body).toEqual({
      text: 'Hi Seed!',
      voice: 'stokie_en',
      output_format: 'mp3',
      speed: 1.1,
      voice_instruction: 'Calm narrator',
    });
    const seedPoll = await adapter.poll({ ...seedCtx, upstreamId: seedSubmit.upstreamId! });
    expect(polls[0]).toBe(
      `https://queue.fal.run/bytedance/seed-tts/requests/${seedSubmit.upstreamId}/status`,
    );
    expect(seedPoll.status).toBe('succeeded');
    expect(seedPoll.outputs?.[0]?.mediaType).toBe('audio/mpeg');

    // 2. MiniMax Speech 02 HD uses `text`, while Speech 2.8 HD/Turbo use `prompt`
    await adapter.submit(
      makeContext('fal-undisclosed/minimax-speech-02-hd', { prompt: 'Zero two' }),
    );
    expect(submits[1]!.body.text).toBe('Zero two');
    expect(submits[1]!.body.prompt).toBeUndefined();

    await adapter.submit(
      makeContext('fal-undisclosed/minimax-speech-2.8-hd', { prompt: 'Two eight' }),
    );
    expect(submits[2]!.body.prompt).toBe('Two eight');
    expect(submits[2]!.body.text).toBeUndefined();

    // 3. xAI TTS on fal supports WAV and rejects `speed`
    const xaiWavCtx = makeContext('fal-undisclosed/xai-grok-tts', {
      prompt: 'Grok wav',
      outputFormat: 'wav',
    });
    const xaiSub = await adapter.submit(xaiWavCtx);
    expect(submits[3]!.body.output_format).toEqual({ codec: 'wav', sample_rate: 24_000 });
    const xaiPoll = await adapter.poll({ ...xaiWavCtx, upstreamId: xaiSub.upstreamId! });
    expect(xaiPoll.outputs?.[0]?.mediaType).toBe('audio/wav');
    expect(
      adapter.preflight!(makeContext('fal-undisclosed/xai-grok-tts', { speed: 1.1 })),
    ).not.toBeNull();

    // 4. MiniMax on fal rejects WAV (AudioSetting enum is mp3|pcm|flac)
    expect(
      adapter.preflight!(
        makeContext('fal-undisclosed/minimax-speech-2.8-turbo', { outputFormat: 'wav' }),
      ),
    ).toMatch(/MP3/i);

    // 5. ElevenLabs v4 sends mp3_44100_128 and rejects > 5,000 chars; Multilingual v2 sends speed (0.7..1.2)
    await adapter.submit(
      makeContext('fal-undisclosed/elevenlabs-eleven-v4', { prompt: 'Hello v4' }),
    );
    expect(submits[4]!.body).toMatchObject({
      text: 'Hello v4',
      voice: 'Rachel',
      output_format: 'mp3_44100_128',
    });
    expect(
      adapter.preflight!(
        makeContext('fal-undisclosed/elevenlabs-eleven-v4', { prompt: 'a'.repeat(5_001) }),
      ),
    ).toMatch(/5,000/);

    await adapter.submit(
      makeContext('fal-undisclosed/elevenlabs-multilingual-v2', { prompt: 'Hello v2', speed: 1.1 }),
    );
    expect(submits[5]!.body).toMatchObject({ text: 'Hello v2', speed: 1.1 });
    expect(
      adapter.preflight!(makeContext('fal-undisclosed/elevenlabs-multilingual-v2', { speed: 1.5 })),
    ).toMatch(/0\.7.*1\.2/);

    // 6. Authoritative fal billing-events pre-discount TTS charge below raw input-character estimate is NOT over-floored
    // (500-char MiniMax Speech 2.8 HD input estimates 50,000 micros, but authoritative pre-discount cost_subtotal = $0.03 = 30,000 micros)
    const falBilledAdapter = createFalAdapter({
      env: { ...FULL_TTS_ENV, FAL_BILLING_KEY: 'fal-billing-key' },
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') return jsonResponse({ request_id: 'fal-tts-short-1' });
        if (url.includes('billing-events')) {
          return jsonResponse({
            billing_events: [
              {
                request_id: 'fal-tts-short-1',
                endpoint: 'fal-ai/minimax/speech-2.8-hd',
                cost_estimate_nano_usd: 25_000_000,
                cost_subtotal: '0.03',
              },
            ],
            has_more: false,
            next_cursor: null,
          });
        }
        if (url.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        return jsonResponse({
          audio: { url: 'https://v3.fal.media/files/audio/short.mp3', content_type: 'audio/mpeg' },
        });
      },
    });
    const shortFalCtx = makeContext('fal-undisclosed/minimax-speech-2.8-hd', {
      prompt: 'a'.repeat(500),
    });
    const shortFalSub = await falBilledAdapter.submit(shortFalCtx);
    const shortFalPoll = await falBilledAdapter.poll({
      ...shortFalCtx,
      upstreamId: shortFalSub.upstreamId!,
    });
    expect(shortFalPoll.status).toBe('succeeded');
    expect(shortFalPoll.billedCostMicros).toBe(30_000);
    expect(shortFalPoll.supplierCostMicros).toBe(25_000);

    // 7. Seed Audio 1.5 on fal: audio_urls, image_url, 3-segment queue poll URL, preflight checks, and FAL_BILLING_KEY settlement without over-flooring to $0.90
    const seedAudioCtx = makeContext('fal-undisclosed/bytedance-seed-audio-1.5', {
      prompt: 'Narrate with cloned timbre.',
      references: [
        { type: 'audio', asset: { url: 'https://media.example.com/ref-1.wav' } },
        { type: 'audio', asset: { url: 'https://media.example.com/ref-2.mp3' } },
      ],
      speed: 1.2,
      outputFormat: 'wav',
    });
    const seedAudioSub = await adapter.submit(seedAudioCtx);
    const seedAudioSubmit = submits.at(-1)!;
    expect(seedAudioSubmit.url).toBe(
      'https://queue.fal.run/bytedance/seed-audio-1.5/text-to-audio',
    );
    expect(seedAudioSubmit.body).toEqual({
      prompt: 'Narrate with cloned timbre.',
      audio_urls: ['https://media.example.com/ref-1.wav', 'https://media.example.com/ref-2.mp3'],
      output_format: 'wav',
      speed: 1.2,
      enable_safety_checker: true,
    });
    const seedAudioPoll = await adapter.poll({
      ...seedAudioCtx,
      upstreamId: seedAudioSub.upstreamId!,
    });
    expect(polls.at(-2)).toBe(
      `https://queue.fal.run/bytedance/seed-audio-1.5/requests/${seedAudioSub.upstreamId}/status`,
    );
    expect(seedAudioPoll.status).toBe('succeeded');
    expect(seedAudioPoll.outputs?.[0]?.mediaType).toBe('audio/wav');

    // Single image_url reference on Seed Audio 1.5 fal route
    await adapter.submit(
      makeContext('fal-undisclosed/bytedance-seed-audio-1.5', {
        prompt: 'Score this winter room.',
        references: [{ type: 'image', asset: { url: 'https://media.example.com/room.png' } }],
      }),
    );
    expect(submits.at(-1)!.body).toEqual({
      prompt: 'Score this winter room.',
      image_url: 'https://media.example.com/room.png',
      output_format: 'mp3',
      enable_safety_checker: true,
    });

    // BytePlus native v3 voice IDs and legacy default translate back cleanly on fal failover
    await adapter.submit(
      makeContext('fal-undisclosed/bytedance-seed-tts-3.0', {
        prompt: 'Fallback voice test',
        voice: 'multi_female_jane_v3_uranus_bigtts',
        outputFormat: 'mp3',
      }),
    );
    expect(submits.at(-1)!.body).toMatchObject({
      text: 'Fallback voice test',
      voice: 'jane_en',
      output_format: 'mp3',
    });
    await adapter.submit(
      makeContext('fal-undisclosed/bytedance-seed-tts-3.0', {
        prompt: 'Legacy fallback voice test',
        voice: 'en_female_jane_uranus_bigtts',
        outputFormat: 'mp3',
      }),
    );
    expect(submits.at(-1)!.body).toMatchObject({
      text: 'Legacy fallback voice test',
      voice: 'jane_en',
      output_format: 'mp3',
    });
    expect(
      adapter.preflight!(
        makeContext('fal-undisclosed/bytedance-seed-audio-1.5', { watermark: true }),
      ),
    ).toMatch(/watermark/i);
    expect(
      adapter.preflight!(
        makeContext('fal-undisclosed/bytedance-seed-audio-1.5', {
          references: [
            { type: 'audio', asset: { url: 'https://media.example.com/a.wav' } },
            { type: 'image', asset: { url: 'https://media.example.com/i.png' } },
          ],
        }),
      ),
    ).toMatch(/cannot combine/i);

    const falSeedAudioBilled = createFalAdapter({
      env: { ...FULL_TTS_ENV, FAL_BILLING_KEY: 'fal-billing-key' },
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') return jsonResponse({ request_id: 'fal-seed-audio-1' });
        if (url.includes('billing-events')) {
          return jsonResponse({
            billing_events: [
              {
                request_id: 'fal-seed-audio-1',
                endpoint: 'bytedance/seed-audio-1.5/text-to-audio',
                cost_estimate_nano_usd: 20_000_000,
                cost_subtotal: '0.025',
              },
            ],
            has_more: false,
            next_cursor: null,
          });
        }
        if (url.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        return jsonResponse({
          audio: {
            url: 'https://v3.fal.media/files/audio/seed-audio.mp3',
            content_type: 'audio/mpeg',
          },
        });
      },
    });
    const seedAudioBillCtx = makeContext('fal-undisclosed/bytedance-seed-audio-1.5', {
      prompt: 'Ten second clip.',
    });
    const seedAudioBillSub = await falSeedAudioBilled.submit(seedAudioBillCtx);
    const seedAudioBillPoll = await falSeedAudioBilled.poll({
      ...seedAudioBillCtx,
      upstreamId: seedAudioBillSub.upstreamId!,
    });
    expect(seedAudioBillPoll.status).toBe('succeeded');
    expect(seedAudioBillPoll.billedCostMicros).toBe(25_000);
    expect(seedAudioBillPoll.supplierCostMicros).toBe(20_000);
  });

  it('Pika handles all 6 TTS endpoints, validates audio content_type, and settles authoritative billing', async () => {
    const submits: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createPikaAdapter({
      env: FULL_TTS_ENV,
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          submits.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
          return jsonResponse({ id: `pika-job-${submits.length}`, status: 'queued' });
        }
        const isWav = url.endsWith('pika-job-1');
        return jsonResponse({
          id: isWav ? 'pika-job-1' : 'pika-job-2',
          status: 'completed',
          output: {
            media_type: 'audio',
            audio: {
              url: isWav
                ? 'https://api.dev.pika.art/v1/files/audio.wav'
                : 'https://api.dev.pika.art/v1/files/audio.mp3',
              content_type: isWav ? 'audio/wav' : 'audio/mpeg',
            },
          },
          billing: { state: 'settled', charge_micro_usd: 42_500 },
        });
      },
    });

    // MiniMax 2.8 HD on Pika with WAV + speed
    const mmCtx = makeContext('pika-undisclosed/minimax-speech-2.8-hd', {
      prompt: 'a'.repeat(500),
      voice: 'Wise_Woman',
      speed: 1.2,
      outputFormat: 'wav',
    });
    const mmSub = await adapter.submit(mmCtx);
    expect(submits[0]!.url).toBe(
      'https://api.dev.pika.art/v1/media/minimax/minimax-speech-2.8-hd/text-to-speech',
    );
    expect(submits[0]!.body).toEqual({
      text: 'a'.repeat(500),
      voice_id: 'Wise_Woman',
      format: 'wav',
      speed: 1.2,
    });
    const mmPoll = await adapter.poll({ ...mmCtx, upstreamId: mmSub.upstreamId! });
    expect(mmPoll.status).toBe('succeeded');
    expect(mmPoll.billedCostMicros).toBe(42_500);
    expect(mmPoll.outputs?.[0]?.mediaType).toBe('audio/wav');

    // ElevenLabs v4 uses `voice`, Multilingual v2 uses `voice_id` and rejects `speed`
    const v4Ctx = makeContext('pika-undisclosed/elevenlabs-eleven-v4', {
      prompt: 'a'.repeat(500),
      voice: 'talia',
    });
    const v4Sub = await adapter.submit(v4Ctx);
    expect(submits[1]!.body).toEqual({ text: 'a'.repeat(500), voice: 'talia' });
    const v4Poll = await adapter.poll({ ...v4Ctx, upstreamId: v4Sub.upstreamId! });
    expect(v4Poll.status).toBe('succeeded');
    expect(v4Poll.outputs?.[0]?.mediaType).toBe('audio/mpeg');

    await adapter.submit(
      makeContext('pika-undisclosed/elevenlabs-multilingual-v2', { prompt: 'Hi' }),
    );
    expect(submits[2]!.body).toEqual({ text: 'Hi', voice_id: '21m00Tcm4TlvDq8ikWAM' });
    expect(
      adapter.preflight!(
        makeContext('pika-undisclosed/elevenlabs-multilingual-v2', { speed: 1.0 }),
      ),
    ).not.toBeNull();

    // Authoritative Pika TTS charge below raw input-character estimate settles directly without over-flooring
    const pikaShortAdapter = createPikaAdapter({
      env: FULL_TTS_ENV,
      fetch: async (_input, init) => {
        if (init?.method === 'POST') return jsonResponse({ id: 'pika-short-1', status: 'queued' });
        return jsonResponse({
          id: 'pika-short-1',
          status: 'completed',
          output: {
            media_type: 'audio',
            audio: {
              url: 'https://api.dev.pika.art/v1/files/short.mp3',
              content_type: 'audio/mpeg',
            },
          },
          billing: { state: 'settled', charge_micro_usd: 25_500 },
        });
      },
    });
    const pikaShortCtx = makeContext('pika-undisclosed/minimax-speech-2.8-hd', {
      prompt: 'a'.repeat(500),
    });
    const pikaShortSub = await pikaShortAdapter.submit(pikaShortCtx);
    const pikaShortPoll = await pikaShortAdapter.poll({
      ...pikaShortCtx,
      upstreamId: pikaShortSub.upstreamId!,
    });
    expect(pikaShortPoll.billedCostMicros).toBe(25_500);
    expect(pikaShortPoll.supplierCostMicros).toBeUndefined();
  });

  it('Runway executes all 4 ElevenLabs TTS models with preset/custom UUID voices and prompt caps', async () => {
    const submits: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const adapter = createRunwayAdapter({
      env: FULL_TTS_ENV,
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          submits.push({
            url,
            headers: new Headers(init.headers),
            body: JSON.parse(String(init.body)) as Record<string, unknown>,
          });
          return jsonResponse({ id: `rw-task-${submits.length}` });
        }
        return jsonResponse({
          id: 'rw-task-1',
          status: 'SUCCEEDED',
          output: ['https://dnznrvs05pmza.cloudfront.net/audio/sample.mp3'],
        });
      },
    });

    // Preset voice
    const v4Ctx = makeContext('runway-undisclosed/elevenlabs-eleven-v4', {
      prompt: 'Hello Runway Eleven v4.',
      voice: 'Rachel',
    });
    const v4Sub = await adapter.submit(v4Ctx);
    expect(submits[0]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_speech');
    expect(submits[0]!.headers.get('X-Runway-Version')).toBe('2024-11-06');
    expect(submits[0]!.body).toEqual({
      model: 'eleven_v4',
      promptText: 'Hello Runway Eleven v4.',
      voice: { type: 'runway-preset', presetId: 'Rachel' },
    });
    const v4Poll = await adapter.poll({ ...v4Ctx, upstreamId: v4Sub.upstreamId! });
    expect(v4Poll.status).toBe('succeeded');
    expect(v4Poll.outputs?.[0]?.mediaType).toBe('audio/mpeg');

    // Custom UUID v4 voice
    const customUuid = '12345678-1234-4123-8123-123456789abc';
    await adapter.submit(
      makeContext('runway-undisclosed/elevenlabs-eleven-v3', {
        prompt: 'Custom voice test',
        voice: customUuid,
      }),
    );
    expect(submits[1]!.body.voice).toEqual({ type: 'custom', id: customUuid });

    // Unknown voice, speed, and prompt cap rejected
    expect(
      adapter.preflight!(
        makeContext('runway-undisclosed/elevenlabs-eleven-v4', { voice: 'NotARunwayPreset' }),
      ),
    ).toMatch(/preset voice/i);
    expect(
      adapter.preflight!(
        makeContext('runway-undisclosed/elevenlabs-multilingual-v2', { speed: 1.0 }),
      ),
    ).not.toBeNull();
    expect(
      adapter.preflight!(
        makeContext('runway-undisclosed/elevenlabs-multilingual-v2', { prompt: 'x'.repeat(1_001) }),
      ),
    ).toMatch(/1,000/);

    // Runway Unicode character cap: 1,500 ASCII + 600 emoji = 2,100 Unicode chars (length 2,700) accepted; 2,501 rejected
    expect(
      adapter.preflight!(
        makeContext('runway-undisclosed/elevenlabs-eleven-v4', {
          prompt: `${'a'.repeat(1_500)}${'😀'.repeat(600)}`,
        }),
      ),
    ).toBeNull();
    expect(
      adapter.preflight!(
        makeContext('runway-undisclosed/elevenlabs-eleven-v4', {
          prompt: `${'a'.repeat(1_500)}${'😀'.repeat(1_001)}`,
        }),
      ),
    ).toMatch(/2,500/);
  });

  it('Replicate executes Qwen3-TTS and MiniMax Speech 2.8 HD/Turbo and enforces replicate.delivery host check', async () => {
    const submits: Array<{ url: string; body: Record<string, unknown> }> = [];
    const { stored, storeOutput } = makeStoreOutput();
    const adapter = createReplicateAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      readAsset: async (url) => ({
        bytes: url.endsWith('.wav') ? VALID_WAV_BYTES : VALID_MP3_BYTES,
        mediaType: url.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg',
      }),
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          submits.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
          return jsonResponse({ id: `rep-pred-${submits.length}` });
        }
        const isQwen = url.endsWith('rep-pred-1');
        return jsonResponse({
          id: isQwen ? 'rep-pred-1' : 'rep-pred-2',
          status: 'succeeded',
          output: isQwen
            ? 'https://replicate.delivery/xezq/qwen-out.wav'
            : 'https://replicate.delivery/xezq/mm-out.mp3',
        });
      },
    });

    // Qwen3-TTS
    const qwenCtx = makeContext('replicate-undisclosed/qwen-qwen3-tts', {
      prompt: 'Hello Qwen3-TTS!',
      voice: 'Ryan',
      systemPrompt: 'Calm and clear',
    });
    const qwenSub = await adapter.submit(qwenCtx);
    expect(submits[0]!.url).toBe('https://api.replicate.com/v1/models/qwen/qwen3-tts/predictions');
    expect(submits[0]!.body).toEqual({
      input: {
        mode: 'custom_voice',
        text: 'Hello Qwen3-TTS!',
        speaker: 'Ryan',
        language: 'auto',
        style_instruction: 'Calm and clear',
      },
    });
    const qwenPoll = await adapter.poll({ ...qwenCtx, upstreamId: qwenSub.upstreamId! });
    expect(qwenPoll.status).toBe('succeeded');
    expect(qwenPoll.outputs?.[0]?.mediaType).toBe('audio/wav');

    // MiniMax Speech 2.8 Turbo
    const mmCtx = makeContext('replicate-undisclosed/minimax-speech-2.8-turbo', {
      prompt: 'Hello MiniMax on Replicate!',
      voice: 'English_Wiselady',
      speed: 1.2,
      outputFormat: 'mp3',
    });
    const mmSub = await adapter.submit(mmCtx);
    expect(submits[1]!.url).toBe(
      'https://api.replicate.com/v1/models/minimax/speech-2.8-turbo/predictions',
    );
    expect(submits[1]!.body).toEqual({
      input: {
        text: 'Hello MiniMax on Replicate!',
        voice_id: 'English_Wiselady',
        audio_format: 'mp3',
        speed: 1.2,
      },
    });
    const mmPoll = await adapter.poll({ ...mmCtx, upstreamId: mmSub.upstreamId! });
    expect(mmPoll.status).toBe('succeeded');
    expect(mmPoll.outputs?.[0]?.mediaType).toBe('audio/mpeg');
    expect(stored).toHaveLength(2);

    // Reject unknown Qwen3 speaker
    expect(
      adapter.preflight!(makeContext('replicate-undisclosed/qwen-qwen3-tts', { voice: 'Unknown' })),
    ).toMatch(/Serena/);

    // Qwen3-TTS zero-shot voice_clone via references.audio (omits speaker, preserves optional style_instruction)
    const qwenCloneCtx = makeContext('replicate-undisclosed/qwen-qwen3-tts', {
      prompt: 'Clone this speaker cleanly.',
      references: [{ type: 'audio', asset: { url: 'https://media.example.com/speaker.wav' } }],
      systemPrompt: 'Warm conversational tone',
    });
    expect(adapter.preflight!(qwenCloneCtx)).toBeNull();
    await adapter.submit(qwenCloneCtx);
    expect(submits[2]!.url).toBe('https://api.replicate.com/v1/models/qwen/qwen3-tts/predictions');
    expect(submits[2]!.body).toEqual({
      input: {
        mode: 'voice_clone',
        text: 'Clone this speaker cleanly.',
        reference_audio: 'https://media.example.com/speaker.wav',
        language: 'auto',
        style_instruction: 'Warm conversational tone',
      },
    });
    expect(
      adapter.preflight!(
        makeContext('replicate-undisclosed/qwen-qwen3-tts', {
          voice: 'Ryan',
          references: [{ type: 'audio', asset: { url: 'https://media.example.com/speaker.wav' } }],
        }),
      ),
    ).toMatch(/cannot combine/i);
    expect(
      adapter.preflight!(
        makeContext('replicate-undisclosed/qwen-qwen3-tts', {
          references: [{ type: 'image', asset: { url: 'https://media.example.com/img.png' } }],
        }),
      ),
    ).toMatch(/image|audio/i);

    // Reject spoofed output host
    const spoofAdapter = createReplicateAdapter({
      env: FULL_TTS_ENV,
      storeOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-spoof',
          status: 'succeeded',
          output: 'https://evil.example.com/out.wav',
        }),
    });
    await expect(spoofAdapter.poll({ ...qwenCtx, upstreamId: 'rep-spoof' })).rejects.toThrow(
      /Unrecognized Replicate output host/,
    );
  });

  it('rejects synchronous submit cleanly when API key is missing', async () => {
    const adapter = createMiniMaxMediaAdapter({ env: {} });
    await expect(
      adapter.submit(makeContext('minimax-undisclosed/minimax-speech-02-hd')),
    ).rejects.toBeInstanceOf(SubmissionRejected);
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;

function createTtsFeeCommercialHooks(): EngineCommercialHooks {
  const policyId = 'tts-test-smart-fee';
  const policyVersion = 1;
  const basisPoints = 500;
  return {
    hasActiveBillingHold: async () => false,
    applyPlanFee(input, options, basePlan) {
      const plan = basePlan(input, options);
      if (plan.reservationMicros === null || (input.billing ?? 'managed') !== 'managed') {
        return { plan, snapshot: null };
      }
      const feeOf = (micros: number) =>
        Number((BigInt(micros) * BigInt(basisPoints) + 9999n) / 10000n);
      const feeMicros = feeOf(plan.reservationMicros);
      const grossMicros = plan.reservationMicros + feeMicros;
      const candidates = plan.candidates.map((candidate) => {
        if (candidate.estimatedCostMicros === null) return candidate;
        const nominalFeeEstimateMicros = feeOf(candidate.estimatedCostMicros);
        return {
          ...candidate,
          billing: {
            providerEstimateMicros: candidate.estimatedCostMicros,
            nominalFeeEstimateMicros,
            customerEstimateMicros: candidate.estimatedCostMicros + nominalFeeEstimateMicros,
          },
        };
      });
      return {
        plan: { ...plan, candidates, reservationMicros: grossMicros },
        snapshot: {
          policy: { id: policyId, version: policyVersion },
          service: 'smart',
          appliedBasisPoints: basisPoints,
        },
      };
    },
    feePolicy: {
      id: policyId,
      version: policyVersion,
      settleVerifiedCost(snapshot, { reservedMicros, customerCeilingMicros, evidence, expected }) {
        for (const key of [
          'attemptId',
          'providerId',
          'deploymentId',
          'upstreamReference',
        ] as const) {
          if (evidence[key] !== expected[key]) return { status: 'pending' };
        }
        if (evidence.currency !== 'USD') return { status: 'pending' };
        let providerCostMicros: number;
        if (evidence.basis === 'qualified-actual-usage') {
          const lines = evidence.lines as Array<{
            quantity: number;
            unitRateMicros: number;
            ratePerUnits: number;
          }>;
          if (evidence.complete !== true || !Array.isArray(lines) || lines.length === 0)
            return { status: 'pending' };
          let num = 0n;
          let den = 1n;
          for (const line of lines) {
            num =
              num * BigInt(line.ratePerUnits) +
              BigInt(line.quantity) * BigInt(line.unitRateMicros) * den;
            den *= BigInt(line.ratePerUnits);
          }
          providerCostMicros = Number((num + den - 1n) / den);
        } else if (evidence.basis === 'verified-delivery-published-tariff') {
          if (evidence.deliveryVerified !== true || evidence.unit !== 'character-1k')
            return { status: 'pending' };
          providerCostMicros = Number(evidence.amountMicros);
        } else if (
          evidence.basis === 'provider-billed-usd' ||
          evidence.basis === 'operator-audited'
        ) {
          providerCostMicros = Number(evidence.amountMicros);
        } else {
          return { status: 'pending' };
        }
        const ceiling = Math.min(reservedMicros, customerCeilingMicros);
        const nominalFeeMicros = Number(
          (BigInt(providerCostMicros) * BigInt(snapshot.appliedBasisPoints) + 9999n) / 10000n,
        );
        const customerProviderDebitMicros = Math.min(providerCostMicros, ceiling);
        const remainingForFee = Math.max(0, ceiling - customerProviderDebitMicros);
        const collectedFeeMicros = Math.min(nominalFeeMicros, remainingForFee);
        const waivedFeeMicros = nominalFeeMicros - collectedFeeMicros;
        const operatorOverrunMicros = Math.max(0, providerCostMicros - customerProviderDebitMicros);
        const customerTotalMicros = customerProviderDebitMicros + collectedFeeMicros;
        return {
          status: 'settled',
          statement: {
            providerCostMicros,
            customerProviderDebitMicros,
            nominalFeeMicros,
            collectedFeeMicros,
            waivedFeeMicros,
            operatorOverrunMicros,
            customerTotalMicros,
            evidence: evidence as { readonly basis: string; readonly [key: string]: unknown },
          },
        };
      },
    },
  };
}

describe.skipIf(!databaseUrl)(
  'Engine end-to-end TTS settlement with fee_admission (synchronous usage, synchronous opaque, and Runway credits/Unicode)',
  () => {
    it(
      'settles Alibaba & MiniMax synchronous TTS via attempt-bound qualified-actual-usage, holds missing usage/voice fees for operator audit, and settles BytePlus/xAI/Runway opaque tariffs',
      { timeout: 60_000 },
      async () => {
        const isolated = await isolatedEngineDatabase(databaseUrl!, 'tts_fee_engine');
        const storage = privateStorageFixture();
        let aliCall = 0;
        let mmCall = 0;
        let rwCall = 0;
        let falBillingPolls = 0;

        const alibaba = createAlibabaMediaAdapter({
          env: FULL_TTS_ENV,
          storeOutput: (i) => storage.putOutput(i),
          connectWebSocket: makeCosyVoiceWsMock(() => {
            aliCall += 1;
            if (aliCall === 1) {
              return {
                audioChunks: [VALID_MP3_BYTES],
                usageCharacters: 750,
                taskUuid: 'ali-fee-req-1',
              };
            }
            // Missing usage.characters -> fails closed under fee_admission
            return {
              audioChunks: [VALID_MP3_BYTES],
              taskUuid: 'ali-fee-req-2',
            };
          }).connectWebSocket,
        });

        const minimax = createMiniMaxMediaAdapter({
          env: FULL_TTS_ENV,
          fetch: async () => {
            mmCall += 1;
            if (mmCall === 1) {
              return jsonResponse({
                data: { audio: 'https://cdn.minimax.io/t2a/fee-1.mp3', status: 2 },
                extra_info: { usage_characters: 300, usage_voice_count: 0 },
                trace_id: 'mm-fee-trace-1',
                base_resp: { status_code: 0, status_msg: 'success' },
              });
            }
            // Non-zero usage_voice_count -> fails closed under fee_admission
            return jsonResponse({
              data: { audio: 'https://cdn.minimax.io/t2a/fee-2.mp3', status: 2 },
              extra_info: { usage_characters: 300, usage_voice_count: 1 },
              trace_id: 'mm-fee-trace-2',
              base_resp: { status_code: 0, status_msg: 'success' },
            });
          },
        });

        let bpAudioCall = 0;
        const byteplus = createBytePlusAdapter({
          env: FULL_TTS_ENV,
          storeOutput: (i) => storage.putOutput(i),
          fetch: async (input) => {
            const url = String(input);
            if (url.includes('/api/v3/contents/generations')) {
              bpAudioCall += 1;
              if (bpAudioCall === 1) {
                return jsonResponse({
                  id: 'cga-fee-1',
                  model: 'dola-seed-audio-1-5-261128',
                  content: {
                    audios: [
                      { url: 'https://ark-content.tos-ap-southeast-1.volces.com/seed-1.mp3' },
                    ],
                  },
                  usage: { duration_ms: 12_500 },
                });
              }
              return jsonResponse({
                id: 'cga-fee-2',
                model: 'dola-seed-audio-1-5-261128',
                content: {
                  audios: [{ url: 'https://ark-content.tos-ap-southeast-1.volces.com/seed-2.mp3' }],
                },
                usage: {},
              });
            }
            const jsonl = [
              JSON.stringify({ event: 'ready', session_id: 'bp-fee-sess' }),
              JSON.stringify({ event: 'audio', audio: VALID_MP3_BYTES.toString('base64') }),
              JSON.stringify({
                event: 'final',
                is_final: true,
                reason: 'TTS_STREAM_FINAL_REASON_CLOSED',
              }),
            ].join('\n');
            return new Response(jsonl, { status: 200 });
          },
        });

        const xai = createXaiAdapter({
          env: FULL_TTS_ENV,
          storeOutput: (i) => storage.putOutput(i),
          fetch: async () =>
            new Response(VALID_WAV_BYTES, {
              status: 200,
              headers: { 'Content-Type': 'audio/wav' },
            }),
        });

        const runway = createRunwayAdapter({
          env: FULL_TTS_ENV,
          fetch: async (_url, init) => {
            if (init?.method === 'POST') {
              rwCall += 1;
              return jsonResponse({ id: `rw-fee-task-${rwCall}` });
            }
            return jsonResponse({
              id: `rw-fee-task-${rwCall}`,
              status: 'SUCCEEDED',
              output: ['https://dnznrvs05pmza.cloudfront.net/audio/rw-fee.mp3'],
            });
          },
        });

        const pika = createPikaAdapter({
          env: FULL_TTS_ENV,
          fetch: async (_url, init) => {
            if (init?.method === 'POST') {
              return jsonResponse({ id: 'pika-fee-job-1', status: 'queued' });
            }
            return jsonResponse({
              id: 'pika-fee-job-1',
              status: 'completed',
              output: {
                media_type: 'audio',
                audio: {
                  url: 'https://api.dev.pika.art/v1/files/pika-fee.mp3',
                  content_type: 'audio/mpeg',
                },
              },
              billing: { state: 'settled', charge_micro_usd: 42_500 },
            });
          },
        });

        const fal = createFalAdapter({
          env: { ...FULL_TTS_ENV, FAL_BILLING_KEY: 'fal-billing-key' },
          fetch: async (input, init) => {
            const url = String(input);
            if (init?.method === 'POST') {
              return jsonResponse({ request_id: 'fal-fee-req-1' });
            }
            if (url.includes('billing-events')) {
              falBillingPolls += 1;
              if (falBillingPolls === 1) {
                // First billing lookup not indexed yet -> triggers deferred pollBilling
                return jsonResponse({ billing_events: [], has_more: false, next_cursor: null });
              }
              return jsonResponse({
                billing_events: [
                  {
                    request_id: 'fal-fee-req-1',
                    endpoint: 'bytedance/seed-tts/v3',
                    cost_estimate_nano_usd: 20_000_000,
                  },
                ],
                has_more: false,
                next_cursor: null,
              });
            }
            if (url.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
            return jsonResponse({
              audio: {
                url: 'https://v3.fal.media/files/audio/fal-fee.mp3',
                content_type: 'audio/mpeg',
              },
            });
          },
        });

        const engine = isolated.bind(
          createEngine({
            databaseUrl: isolated.databaseUrl,
            storage,
            pollIntervalMs: 0,
            adapters: [alibaba, minimax, byteplus, xai, runway, pika, fal],
            commercialHooks: createTtsFeeCommercialHooks(),
            migrationProvider: async () => [
              ...(await loadCoreMigrations()),
              {
                name: '999-test-fee-columns.sql',
                sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
              },
            ],
            delivery: {
              maxAttempts: 1,
              download: async (source) =>
                source.mediaType === 'audio/wav' ? VALID_WAV_BYTES : VALID_MP3_BYTES,
            },
            inputDownloader: async () => ({
              bytes: VOICE_SAMPLE_BYTES,
              mediaType: 'audio/wav',
              byteLength: VOICE_SAMPLE_BYTES.length,
              sha256: createHash('sha256').update(VOICE_SAMPLE_BYTES).digest('hex'),
            }),
          }),
        );

        try {
          await engine.initialize();
          const ws = `tts-fee-ws-${randomUUID()}`;
          await engine.ensureWorkspace(ws, 3_000_000);

          // 1. Alibaba CosyVoice v3 Flash (1,000-char prompt, 750 reported chars) settles immediately via qualified-actual-usage
          const aliJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-ali-1',
            input: {
              modelId: 'alibaba/cosyvoice-v3-flash',
              routeId: 'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(1_000), voice: 'longanyang', outputFormat: 'mp3' },
            },
          });
          // Reserved = 13_000 + 5% (650) = 13_650
          expect(aliJob.reservedMicros).toBe(13_650);
          const aliDone = await workUntilJob(
            engine,
            ws,
            aliJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          // 750 chars * 13_000 / 1000 = 9_750; 5% fee = 488 -> customer total = 10_238
          expect(aliDone).toMatchObject({
            status: 'succeeded',
            deliveryStatus: 'available',
            settledMicros: 10_238,
            billing: {
              costStatus: 'verified',
              providerCostMicros: 9_750,
              collectedFeeMicros: 488,
              customerTotalMicros: 10_238,
            },
          });
          const aliEvidence = (
            await engine.pool.query('SELECT fee_cost_evidence FROM mr_jobs WHERE id=$1', [
              aliJob.id,
            ])
          ).rows[0].fee_cost_evidence;
          expect(aliEvidence.evidence).toMatchObject({
            basis: 'qualified-actual-usage',
            reference: 'alibaba-tts:ali-fee-req-1',
            lines: [{ quantity: 750, unitRateMicros: 13_000, ratePerUnits: 1000 }],
          });
          expect(aliEvidence.evidence.upstreamReference).toMatch(/^no-upstream-id:/);
          expect(JSON.stringify(aliDone)).not.toContain(aliEvidence.evidence.upstreamReference);

          // 2. Alibaba missing usage fails closed to pending under fee_admission, then settles via operator audit
          const aliMissing = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-ali-2',
            input: {
              modelId: 'alibaba/cosyvoice-v3-flash',
              routeId: 'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(1_000), voice: 'longanyang', outputFormat: 'mp3' },
            },
          });
          const aliMissingDone = await workUntilJob(
            engine,
            ws,
            aliMissing.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(aliMissingDone).toMatchObject({
            settledMicros: null,
            billing: { costStatus: 'pending' },
          });
          const aliAudited = await engine.reconcile(
            ws,
            aliMissing.id,
            {
              action: 'settle',
              reference: 'ali-audit-1',
              note: 'Audited Alibaba DashScope billing export.',
              evidenceUrl: 'https://dashscope.console.aliyun.com/billing',
              costBasis: 'operator-audited',
              billedCostMicros: 13_000,
            },
            { operatorId: 'op-test' },
          );
          expect(aliAudited).toMatchObject({
            settledMicros: 13_650,
            billing: { costStatus: 'verified', providerCostMicros: 13_000 },
          });

          // 3. MiniMax Speech 2.8 HD settles exact metered usage (300 chars -> 30_000 + 1_500 = 31_500)
          const mmJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-mm-1',
            input: {
              modelId: 'minimax/speech-2.8-hd',
              routeId: 'minimax-undisclosed/minimax-speech-2.8-hd',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(500), voice: 'English_CalmWoman', outputFormat: 'mp3' },
            },
          });
          expect(mmJob.reservedMicros).toBe(52_500);
          const mmDone = await workUntilJob(
            engine,
            ws,
            mmJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(mmDone).toMatchObject({
            settledMicros: 31_500,
            billing: {
              costStatus: 'verified',
              providerCostMicros: 30_000,
              collectedFeeMicros: 1_500,
              customerTotalMicros: 31_500,
            },
          });

          // 4. MiniMax non-zero usage_voice_count fails closed to pending under fee_admission
          const mmVoiceFee = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-mm-2',
            input: {
              modelId: 'minimax/speech-2.8-hd',
              routeId: 'minimax-undisclosed/minimax-speech-2.8-hd',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(500), voice: 'English_CalmWoman', outputFormat: 'mp3' },
            },
          });
          const mmVoiceFeeDone = await workUntilJob(
            engine,
            ws,
            mmVoiceFee.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(mmVoiceFeeDone).toMatchObject({
            settledMicros: null,
            billing: { costStatus: 'pending' },
          });

          // 5. Synchronous opaque BytePlus Voice & xAI Grok TTS settle via verified-delivery-published-tariff
          const bpJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-bp-1',
            input: {
              modelId: 'bytedance/seed-tts-3.0',
              routeId: 'byteplus-voice-ap-southeast-1/bytedance-seed-tts-3.0',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(1_000), voice: 'stokie_en', outputFormat: 'mp3' },
            },
          });
          expect(bpJob.reservedMicros).toBe(21_000);
          const bpDone = await workUntilJob(
            engine,
            ws,
            bpJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(bpDone).toMatchObject({
            settledMicros: 21_000,
            billing: {
              costStatus: 'published-tariff',
              providerCostMicros: 20_000,
              collectedFeeMicros: 1_000,
              customerTotalMicros: 21_000,
            },
          });

          const xaiJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-xai-1',
            input: {
              modelId: 'xai/grok-tts',
              routeId: 'xai-undisclosed/xai-grok-tts',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(1_000), voice: 'eve', outputFormat: 'wav' },
            },
          });
          expect(xaiJob.reservedMicros).toBe(15_750);
          const xaiDone = await workUntilJob(
            engine,
            ws,
            xaiJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(xaiDone).toMatchObject({
            settledMicros: 15_750,
            billing: {
              costStatus: 'published-tariff',
              providerCostMicros: 15_000,
              collectedFeeMicros: 750,
              customerTotalMicros: 15_750,
            },
          });

          // 6. Runway Eleven v4 whole-credit rounding (201 chars -> 2 credits = 20_000) & Unicode emoji counting (200 ASCII + 200 emoji = 400 chars -> 2 credits = 20_000)
          const rw201 = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-rw-201',
            input: {
              modelId: 'elevenlabs/eleven-v4',
              routeId: 'runway-undisclosed/elevenlabs-eleven-v4',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(201), voice: 'Maya', outputFormat: 'mp3' },
            },
          });
          expect(rw201.reservedMicros).toBe(21_000);
          const rw201Done = await workUntilJob(
            engine,
            ws,
            rw201.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(rw201Done).toMatchObject({
            settledMicros: 21_000,
            billing: {
              costStatus: 'published-tariff',
              providerCostMicros: 20_000,
              collectedFeeMicros: 1_000,
              customerTotalMicros: 21_000,
            },
          });

          const rwEmoji = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-rw-emoji',
            input: {
              modelId: 'elevenlabs/eleven-v4',
              routeId: 'runway-undisclosed/elevenlabs-eleven-v4',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: {
                prompt: `${'a'.repeat(200)}${'😀'.repeat(200)}`,
                voice: 'Maya',
                outputFormat: 'mp3',
              },
            },
          });
          expect(rwEmoji.reservedMicros).toBe(21_000);
          const rwEmojiDone = await workUntilJob(
            engine,
            ws,
            rwEmoji.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(rwEmojiDone).toMatchObject({
            settledMicros: 21_000,
            billing: {
              costStatus: 'published-tariff',
              providerCostMicros: 20_000,
              collectedFeeMicros: 1_000,
              customerTotalMicros: 21_000,
            },
          });
          const rwEvidence = (
            await engine.pool.query('SELECT fee_cost_evidence FROM mr_jobs WHERE id=$1', [
              rwEmoji.id,
            ])
          ).rows[0].fee_cost_evidence;
          expect(rwEvidence.evidence).toMatchObject({
            basis: 'verified-delivery-published-tariff',
            unit: 'character-1k',
            quantity: 400,
            amountMicros: 20_000,
          });

          // 7. Pika TTS settles authoritative billing.charge_micro_usd via attempt-bound provider-billed-usd evidence
          const pikaJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-pika-1',
            input: {
              modelId: 'minimax/speech-2.8-hd',
              routeId: 'pika-undisclosed/minimax-speech-2.8-hd',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(500), voice: 'English_CalmWoman', outputFormat: 'mp3' },
            },
          });
          expect(pikaJob.reservedMicros).toBe(44_625);
          const pikaDone = await workUntilJob(
            engine,
            ws,
            pikaJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(pikaDone).toMatchObject({
            settledMicros: 44_625,
            billing: {
              costStatus: 'verified',
              providerCostMicros: 42_500,
              collectedFeeMicros: 2_125,
              customerTotalMicros: 44_625,
            },
          });
          const pikaEvidence = (
            await engine.pool.query('SELECT fee_cost_evidence FROM mr_jobs WHERE id=$1', [
              pikaJob.id,
            ])
          ).rows[0].fee_cost_evidence;
          expect(pikaEvidence.evidence).toMatchObject({
            basis: 'provider-billed-usd',
            reference: 'pika-billing:pika-fee-job-1',
            upstreamReference: 'pika-fee-job-1',
            amountMicros: 42_500,
          });

          // 8. fal TTS with FAL_BILLING_KEY settles via deferred pollBilling with attempt-bound provider-billed-usd evidence
          const falJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-fal-1',
            input: {
              modelId: 'bytedance/seed-tts-3.0',
              routeId: 'fal-undisclosed/bytedance-seed-tts-3.0',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'a'.repeat(1_000), voice: 'stokie_en', outputFormat: 'mp3' },
            },
          });
          expect(falJob.reservedMicros).toBe(21_000);
          const falDelivered = await workUntilJob(
            engine,
            ws,
            falJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          // Initial billing-events response was empty -> held pending until deferred pollBilling succeeds
          expect(falDelivered).toMatchObject({
            settledMicros: null,
            billing: { costStatus: 'pending' },
          });
          await engine.pool.query('UPDATE mr_jobs SET next_poll_at=clock_timestamp() WHERE id=$1', [
            falJob.id,
          ]);
          const falSettled = await workUntilJob(
            engine,
            ws,
            falJob.id,
            (j) => j.settledMicros !== null,
          );
          expect(falSettled).toMatchObject({
            settledMicros: 21_000,
            billing: {
              costStatus: 'verified',
              providerCostMicros: 20_000,
              collectedFeeMicros: 1_000,
              customerTotalMicros: 21_000,
            },
          });
          const falEvidence = (
            await engine.pool.query('SELECT fee_cost_evidence FROM mr_jobs WHERE id=$1', [
              falJob.id,
            ])
          ).rows[0].fee_cost_evidence;
          expect(falEvidence.evidence).toMatchObject({
            basis: 'provider-billed-usd',
            reference: 'fal-billing:fal-fee-req-1',
            upstreamReference: 'fal-fee-req-1',
            amountMicros: 20_000,
          });

          // 9. BytePlus ModelArk Seed Audio 1.5 settles exact usage.duration_ms (12,500 ms = 31,250 micros + 5% = 32,813)
          // without over-flooring to the $0.90 reservation, and holds missing duration_ms pending under fee_admission
          const seedAudioJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-seed-audio-1',
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: {
                prompt: 'Welcome to OpenGen Seed Audio 1.5.',
                references: [
                  { type: 'audio', asset: { url: 'https://media.example.com/voice-ref.wav' } },
                ],
                outputFormat: 'mp3',
              },
            },
          });
          // Reserved = 900_000 + 5% (45_000) = 945_000
          expect(seedAudioJob.reservedMicros).toBe(945_000);
          const seedAudioDone = await workUntilJob(
            engine,
            ws,
            seedAudioJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          // 12,500 ms * 2,500 / 1,000 = 31,250; 5% fee = 1,563 -> customer total = 32,813
          expect(seedAudioDone).toMatchObject({
            status: 'succeeded',
            deliveryStatus: 'available',
            settledMicros: 32_813,
            billing: {
              costStatus: 'verified',
              providerCostMicros: 31_250,
              collectedFeeMicros: 1_563,
              customerTotalMicros: 32_813,
            },
          });
          const seedAudioEvidence = (
            await engine.pool.query('SELECT fee_cost_evidence FROM mr_jobs WHERE id=$1', [
              seedAudioJob.id,
            ])
          ).rows[0].fee_cost_evidence;
          expect(seedAudioEvidence.evidence).toMatchObject({
            basis: 'qualified-actual-usage',
            reference: 'byteplus-audio:cga-fee-1',
            lines: [{ quantity: 12_500, unitRateMicros: 2_500, ratePerUnits: 1_000 }],
          });

          const seedAudioMissing = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'tts-fee-seed-audio-2',
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: { prompt: 'Missing duration usage.', outputFormat: 'mp3' },
            },
          });
          const seedAudioMissingDone = await workUntilJob(
            engine,
            ws,
            seedAudioMissing.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(seedAudioMissingDone).toMatchObject({
            settledMicros: null,
            billing: { costStatus: 'pending' },
          });
        } finally {
          await engine.close();
          await isolated.close();
        }
      },
    );

    it(
      'durably persists and retries Alibaba CosyVoice v3 ephemeral voice cleanup across synchronous completion and rejection',
      { timeout: 60_000 },
      async () => {
        const isolated = await isolatedEngineDatabase(databaseUrl!, 'tts_ali_voice_cleanup');
        const storage = privateStorageFixture();
        let enrollCounter = 0;
        let sawPersistedBeforeSynth = false;
        const deleteAttempts = new Map<string, number>();
        let engineRef: ReturnType<typeof createEngine> | null = null;
        let activeJobId: string | null = null;

        const alibaba = createAlibabaMediaAdapter({
          env: FULL_TTS_ENV,
          storeOutput: (i) => storage.putOutput(i),
          sleep: async () => {},
          connectWebSocket: makeCosyVoiceWsMock(async () => {
            if (engineRef && activeJobId) {
              const row = (
                await engineRef.pool.query<{ provider_asset_ids: unknown }>(
                  'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
                  [activeJobId],
                )
              ).rows[0];
              sawPersistedBeforeSynth =
                Array.isArray(row?.provider_asset_ids) &&
                row.provider_asset_ids.includes('cosy-e2e-voice-1');
            }
            return {
              audioChunks: [VALID_MP3_BYTES],
              usageCharacters: 100,
              taskUuid: 'ali-e2e-synth-1',
            };
          }).connectWebSocket,
          fetch: async (input, init) => {
            const url = String(input);
            const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
            const reqInput = body.input as Record<string, unknown>;
            if (url.endsWith('/services/audio/tts/customization')) {
              const action = String(reqInput.action);
              if (action === 'create_voice') {
                enrollCounter += 1;
                return jsonResponse({
                  output: { voice_id: `cosy-e2e-voice-${enrollCounter}` },
                  request_id: `ali-e2e-create-${enrollCounter}`,
                });
              }
              if (action === 'query_voice') {
                const voiceId = String(reqInput.voice_id);
                return jsonResponse({
                  output: { status: voiceId === 'cosy-e2e-voice-2' ? 'UNDEPLOYED' : 'OK' },
                  request_id: `ali-e2e-query-${voiceId}`,
                });
              }
              if (action === 'delete_voice') {
                const voiceId = String(reqInput.voice_id);
                const attempt = (deleteAttempts.get(voiceId) ?? 0) + 1;
                deleteAttempts.set(voiceId, attempt);
                if (attempt === 1) {
                  return jsonResponse({ code: 'ServiceUnavailable' }, 503);
                }
                return voiceId === 'cosy-e2e-voice-2'
                  ? new Response('not found', { status: 404 })
                  : jsonResponse({ output: {} });
              }
            }
            throw new Error(`Unexpected HTTP call in Singapore CosyVoice test: ${url}`);
          },
        });

        const engine = isolated.bind(
          createEngine({
            databaseUrl: isolated.databaseUrl,
            storage,
            pollIntervalMs: 0,
            adapters: [alibaba],
            delivery: {
              maxAttempts: 1,
              download: async () => VALID_MP3_BYTES,
            },
            inputDownloader: async () => ({
              bytes: VALID_WAV_BYTES,
              mediaType: 'audio/wav',
              byteLength: VALID_WAV_BYTES.length,
              sha256: createHash('sha256').update(VALID_WAV_BYTES).digest('hex'),
            }),
          }),
        );
        engineRef = engine;

        try {
          await engine.initialize();
          const ws = `tts-ali-cleanup-ws-${randomUUID()}`;
          await engine.ensureWorkspace(ws, 1_000_000);

          // 1. Synchronous completion persists voice before synthesis, retains ID when first delete fails (503), and clears it on retry
          const okJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'ali-cleanup-ok-1',
            input: {
              modelId: 'alibaba/cosyvoice-v3-flash',
              routeId: 'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: {
                prompt: 'Retryable voice cleanup test.',
                references: [
                  { type: 'audio', asset: { url: 'https://media.example.com/host.wav' } },
                ],
                outputFormat: 'mp3',
              },
            },
          });
          activeJobId = okJob.id;
          expect(await engine.workOnce()).toBe(true);
          expect(sawPersistedBeforeSynth).toBe(true);
          const okJobState = await engine.getJob(ws, okJob.id);
          expect(okJobState?.status).toBe('succeeded');
          expect(deleteAttempts.get('cosy-e2e-voice-1')).toBe(1);
          const retainedAfterFirstDelete = (
            await engine.pool.query<{ provider_asset_ids: unknown }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [okJob.id],
            )
          ).rows[0]?.provider_asset_ids;
          expect(retainedAfterFirstDelete).toEqual(['cosy-e2e-voice-1']);

          // Subsequent worker ticks deliver output and retry cleanupPendingProviderAssets -> delete_voice succeeds -> clears provider_asset_ids
          const delivered = await workUntilJob(
            engine,
            ws,
            okJob.id,
            (j) => j.deliveryStatus === 'available',
          );
          expect(delivered.deliveryStatus).toBe('available');
          for (
            let tick = 0;
            tick < 5 && (deleteAttempts.get('cosy-e2e-voice-1') ?? 0) < 2;
            tick++
          ) {
            await engine.workOnce();
          }
          expect(deleteAttempts.get('cosy-e2e-voice-1')).toBe(2);
          const clearedAfterRetry = (
            await engine.pool.query<{ provider_asset_ids: unknown }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [okJob.id],
            )
          ).rows[0]?.provider_asset_ids;
          expect(clearedAfterRetry).toBeNull();

          // 2. Enrollment rejection retains voice ID when immediate delete fails (503), then clears it on retry (404 idempotent)
          const rejectedJob = await engine.submit({
            workspaceId: ws,
            idempotencyKey: 'ali-cleanup-reject-2',
            input: {
              modelId: 'alibaba/cosyvoice-v3-flash',
              routeId: 'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash',
              operation: 'text-to-speech',
              routing: { fallback: false },
              input: {
                prompt: 'Rejected enrollment cleanup test.',
                references: [
                  { type: 'audio', asset: { url: 'https://media.example.com/bad-host.wav' } },
                ],
                outputFormat: 'mp3',
              },
            },
          });
          activeJobId = rejectedJob.id;
          expect(await engine.workOnce()).toBe(true);
          const rejectedState = await engine.getJob(ws, rejectedJob.id);
          expect(rejectedState?.status).toBe('failed');
          expect(deleteAttempts.get('cosy-e2e-voice-2')).toBe(1);
          const retainedOnReject = (
            await engine.pool.query<{ provider_asset_ids: unknown }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [rejectedJob.id],
            )
          ).rows[0]?.provider_asset_ids;
          expect(retainedOnReject).toEqual(['cosy-e2e-voice-2']);

          await engine.pool.query('UPDATE mr_jobs SET next_poll_at=clock_timestamp() WHERE id=$1', [
            rejectedJob.id,
          ]);
          expect(await engine.workOnce()).toBe(true);
          expect(deleteAttempts.get('cosy-e2e-voice-2')).toBe(2);
          const clearedOnRejectRetry = (
            await engine.pool.query<{ provider_asset_ids: unknown }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [rejectedJob.id],
            )
          ).rows[0]?.provider_asset_ids;
          expect(clearedOnRejectRetry).toBeNull();
        } finally {
          await engine.close();
          await isolated.close();
        }
      },
    );
  },
);

describe('Official ElevenLabs direct TTS adapter', () => {
  it('submits Eleven v4 with preset voice name resolution, xi-api-key header, MP3 magic-byte verification, and opaque published-tariff handoff', async () => {
    const { storeOutput, stored } = makeStoreOutput();
    const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const adapter = createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-secret-key' },
      storeOutput,
      fetch: async (url, init) => {
        calls.push({
          url: String(url),
          headers: Object.fromEntries(new Headers(init?.headers).entries()),
          body: JSON.parse(String(init?.body ?? '{}')),
        });
        return new Response(VALID_MP3_BYTES, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            // Plan-denominated credit count (e.g. 0.4 credits/char on Starter) must not override list USD tariff
            'character-cost': '50',
            'request-id': 'req_el_v4_001',
          },
        });
      },
    });

    const ctx = makeContext('elevenlabs-undisclosed/elevenlabs-eleven-v4', {
      prompt: 'a'.repeat(125),
      voice: 'aria',
      outputFormat: 'mp3',
    });

    const result = await adapter.submit(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'https://api.elevenlabs.io/v1/text-to-speech/9BWtsMINqrJLrRacOk9x?output_format=mp3_44100_128',
    );
    expect(calls[0]!.headers['xi-api-key']).toBe('xi-secret-key');
    expect(calls[0]!.headers.accept).toBe('audio/mpeg');
    expect(calls[0]!.body).toEqual({
      text: 'a'.repeat(125),
      model_id: 'eleven_v4',
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.mediaType).toBe('audio/mpeg');
    expect(result.immediateResult).toMatchObject({
      status: 'succeeded',
      billedCostMicros: null,
    });
    expect(result.immediateResult?.costEvidence).toBeUndefined();
  });

  it('forwards voice_settings.speed on Flash v2.5 and returns opaque null billing even when character-cost is present', async () => {
    const { storeOutput } = makeStoreOutput();
    const bodies: unknown[] = [];
    const adapter = createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-secret-key' },
      storeOutput,
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(VALID_MP3_BYTES, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'character-cost': '20',
            'request-id': 'req_el_flash_001',
          },
        });
      },
    });

    const ctx = makeContext('elevenlabs-undisclosed/elevenlabs-flash-v2.5', {
      prompt: 'a'.repeat(100),
      voice: 'JBFqnCBsd6RMkjVDRZzb',
      speed: 1.15,
      outputFormat: 'mp3',
    });

    const result = await adapter.submit(ctx);
    expect(bodies[0]).toEqual({
      text: 'a'.repeat(100),
      model_id: 'eleven_flash_v2_5',
      voice_settings: { speed: 1.15 },
    });
    expect(result.immediateResult).toMatchObject({
      status: 'succeeded',
      billedCostMicros: null,
    });
    expect(result.immediateResult?.costEvidence).toBeUndefined();
    expect(opaquePublishedTariffQuote(ctx.route, ctx.input)).toMatchObject({
      unit: 'character-1k',
      quantity: 100,
      unitRateMicros: 40_000,
      amountMicros: 4_000,
    });
  });

  it.skipIf(!databaseUrl)(
    'settles full and half-rate ElevenLabs routes via verified-delivery published tariff in Core engine',
    async () => {
      const isolated = await isolatedEngineDatabase(databaseUrl!);
      const storage = privateStorageFixture();
      const bodies: unknown[] = [];
      const adapter = createElevenLabsAdapter({
        env: { ELEVENLABS_API_KEY: 'xi-secret-key' },
        storeOutput: (item) => storage.putOutput(item),
        fetch: async (_url, init) => {
          bodies.push(JSON.parse(String(init?.body ?? '{}')));
          return new Response(VALID_MP3_BYTES, {
            status: 200,
            headers: {
              'Content-Type': 'audio/mpeg',
              'character-cost': '20',
              'request-id': 'req_el_opaque_001',
            },
          });
        },
      });
      const engine = isolated.bind(
        createEngine({
          databaseUrl: isolated.databaseUrl,
          storage,
          pollIntervalMs: 0,
          adapters: [adapter],
        }),
      );
      try {
        await engine.initialize();
        const ws = 'ws-elevenlabs-opaque';
        await engine.ensureWorkspace(ws, 1_000_000);

        const flashJob = await engine.submit({
          workspaceId: ws,
          idempotencyKey: 'el-flash-opaque-1',
          input: {
            modelId: 'elevenlabs/flash-v2.5',
            operation: 'text-to-speech',
            routeId: 'elevenlabs-undisclosed/elevenlabs-flash-v2.5',
            routing: { fallback: false },
            input: {
              prompt: 'a'.repeat(100),
              voice: 'JBFqnCBsd6RMkjVDRZzb',
              speed: 1.15,
              outputFormat: 'mp3',
            },
          },
        });
        const flashSettled = await workUntilJob(
          engine,
          ws,
          flashJob.id,
          (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
        );
        expect(flashSettled.settledMicros).toBe(4_000); // 100 chars * $0.04/1k

        const v4Job = await engine.submit({
          workspaceId: ws,
          idempotencyKey: 'el-v4-opaque-1',
          input: {
            modelId: 'elevenlabs/eleven-v4',
            operation: 'text-to-speech',
            routeId: 'elevenlabs-undisclosed/elevenlabs-eleven-v4',
            routing: { fallback: false },
            input: {
              prompt: 'a'.repeat(125),
              voice: 'George',
              outputFormat: 'mp3',
            },
          },
        });
        const v4Settled = await workUntilJob(
          engine,
          ws,
          v4Job.id,
          (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
        );
        expect(v4Settled.settledMicros).toBe(10_000); // 125 chars * $0.08/1k

        expect(bodies[0]).toEqual({
          text: 'a'.repeat(100),
          model_id: 'eleven_flash_v2_5',
          voice_settings: { speed: 1.15 },
        });
        expect(bodies[1]).toEqual({
          text: 'a'.repeat(125),
          model_id: 'eleven_v4',
        });
        const dbRows = (
          await engine.pool.query(
            'SELECT id, settled_micros::text, upstream_cost_micros::text FROM mr_jobs WHERE id IN ($1, $2) ORDER BY created_at',
            [flashJob.id, v4Job.id],
          )
        ).rows;
        expect(dbRows).toEqual([
          { id: flashJob.id, settled_micros: '4000', upstream_cost_micros: null },
          { id: v4Job.id, settled_micros: '10000', upstream_cost_micros: null },
        ]);
        expect(
          await engine.pendingReconciliations({ workspaceId: ws, kind: 'customer-hold' }),
        ).toEqual([]);
      } finally {
        await engine.close();
        await isolated.close();
      }
    },
  );

  it('enforces standard preset voices identically across managed and BYOK, rejects custom/prototype/traversal voices, and rejects unsupported fields or non-MP3 bytes', async () => {
    const { storeOutput } = makeStoreOutput();
    const adapter = createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-secret-key' },
      storeOutput,
      fetch: async () => new Response(VALID_MP3_BYTES, { status: 200 }),
    });

    // Both managed and BYOK reject custom/Voice Library IDs, prototype property names, and traversal strings identically
    for (const billing of ['managed', 'byok'] as const) {
      for (const badVoice of [
        'CustomLibVoiceId1234',
        'constructor',
        'toString',
        '__proto__',
        '../other/endpoint',
      ]) {
        const badCtx = makeContext('elevenlabs-undisclosed/elevenlabs-eleven-v4', {
          voice: badVoice,
        });
        badCtx.input.billing = billing;
        expect(adapter.preflight!(badCtx)).toContain('standard ElevenLabs preset voices only');
      }

      // Both managed and BYOK accept curated standard preset names and canonical standard voice IDs identically
      const byNameCtx = makeContext('elevenlabs-undisclosed/elevenlabs-flash-v2.5', {
        voice: 'George',
      });
      byNameCtx.input.billing = billing;
      expect(adapter.preflight!(byNameCtx)).toBeNull();
      const submitted = await adapter.submit(byNameCtx);
      expect(submitted.immediateResult?.status).toBe('succeeded');
      expect(submitted.immediateResult?.billedCostMicros).toBeNull();

      const byIdCtx = makeContext('elevenlabs-undisclosed/elevenlabs-flash-v2.5', {
        voice: 'JBFqnCBsd6RMkjVDRZzb',
      });
      byIdCtx.input.billing = billing;
      expect(adapter.preflight!(byIdCtx)).toBeNull();
    }

    // Speed rejected on Eleven v4, out-of-range speed rejected on Flash v2.5
    const v4Speed = makeContext('elevenlabs-undisclosed/elevenlabs-eleven-v4', { speed: 1.0 });
    expect(adapter.preflight!(v4Speed)).toContain('does not implement speed');
    const flashBadSpeed = makeContext('elevenlabs-undisclosed/elevenlabs-flash-v2.5', {
      speed: 1.5,
    });
    expect(adapter.preflight!(flashBadSpeed)).toContain('between 0.7 and 1.2');

    // Non-MP3 payload rejected as SubmissionUnknown; HTTP 400 -> SubmissionRejected; HTTP 500 -> SubmissionUnknown
    const badAudioAdapter = createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-secret-key' },
      storeOutput,
      fetch: async () => new Response(Buffer.from('not-an-mp3-payload'), { status: 200 }),
    });
    await expect(
      badAudioAdapter.submit(makeContext('elevenlabs-undisclosed/elevenlabs-eleven-v4')),
    ).rejects.toBeInstanceOf(SubmissionUnknown);

    const err400Adapter = createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-secret-key' },
      storeOutput,
      fetch: async () => new Response('bad request', { status: 400 }),
    });
    await expect(
      err400Adapter.submit(makeContext('elevenlabs-undisclosed/elevenlabs-eleven-v4')),
    ).rejects.toBeInstanceOf(SubmissionRejected);

    const err500Adapter = createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-secret-key' },
      storeOutput,
      fetch: async () => new Response('upstream error', { status: 500 }),
    });
    await expect(
      err500Adapter.submit(makeContext('elevenlabs-undisclosed/elevenlabs-eleven-v4')),
    ).rejects.toBeInstanceOf(SubmissionUnknown);
  });
});

describe('Specialized audio tasks', () => {
  it('sends the chosen fal endpoint and preserves the returned tracks in provider order', async () => {
    const url = 'https://assets.example.com/source.mp4',
      audio = { url: 'https://assets.example.com/result.wav' },
      video = { url: 'https://assets.example.com/movie.mp4' };
    const scenarios = [
      {
        operation: 'video-translation',
        path: 'video-translation',
        args: { sourceVideo: { url }, targetLanguage: 'fr' },
        expectBody: { video_url: url, target_language: 'fr' },
        response: { audio, video },
        mime: ['video/mp4', 'audio/wav'],
      },
      {
        operation: 'video-dubbing',
        path: 'video-dubbing',
        args: { sourceVideo: { url }, prompt: 'New dialogue', speed: 1.1 },
        expectBody: { video_url: url, prompt: 'New dialogue', speed: 1.1 },
        response: { audio },
        mime: ['audio/wav'],
      },
      {
        operation: 'audio-separation',
        path: 'stem-separation',
        args: { references: [{ type: 'audio', asset: { url: audio.url } }] },
        expectBody: { audio_url: audio.url },
        response: {
          stems: [
            { type: 'music', audio },
            { type: 'vocals', audio: { url: 'https://assets.example.com/two.wav' } },
          ],
        },
        mime: ['audio/wav', 'audio/wav'],
      },
    ] as const;
    for (const item of scenarios) {
      const calls: { url: string; body: Record<string, unknown> }[] = [];
      const adapter = createFalAdapter({
        env: FULL_TTS_ENV,
        fetch: async (input, init) => {
          if (init?.method === 'POST') {
            calls.push({ url: String(input), body: JSON.parse(String(init.body)) });
            return jsonResponse({ request_id: 'audio-request' });
          }
          if (String(input).endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
          return jsonResponse(item.response);
        },
      });
      const ctx = makeContext('fal-undisclosed/bytedance-seed-audio-1.5');
      ctx.input = parseGenerationRequest({
        modelId: ctx.route.modelId,
        operation: item.operation,
        input: { ...item.args, outputFormat: 'wav' },
      });
      expect(adapter.preflight?.(ctx)).toBeNull();
      const submitted = await adapter.submit(ctx);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe('https://queue.fal.run/bytedance/seed-audio-1.5/' + item.path);
      expect(calls[0]!.body).toMatchObject({
        ...item.expectBody,
        enable_safety_checker: true,
        output_format: 'wav',
      });
      const r = await adapter.poll({ ...ctx, upstreamId: submitted.upstreamId });
      expect(r.status).toBe('succeeded');
      if (r.status === 'succeeded') {
        expect(r.outputs.map((o) => o.mediaType)).toEqual(item.mime);
        if (item.operation === 'audio-separation')
          expect(r.outputs.map((o) => o.stem)).toEqual(['music', 'vocals']);
      }
    }
  });
  it('uses the Replicate voice_design mode, without a preset or clone', async () => {
    const ctx = makeContext('replicate-undisclosed/qwen-qwen3-tts');
    ctx.input.operation = 'voice-design';
    ctx.input.input = { prompt: 'Hello.', systemPrompt: 'Warm, expressive storyteller' };
    let body;
    const adapter = createReplicateAdapter({
      env: FULL_TTS_ENV,
      storeOutput: makeStoreOutput().storeOutput,
      fetch: async (_, init) => {
        body = JSON.parse(String(init?.body));
        return jsonResponse({ id: 'fixture-id', status: 'starting' });
      },
    });
    await adapter.submit(ctx);
    expect(body).toMatchObject({
      input: {
        mode: 'voice_design',
        text: 'Hello.',
        voice_description: 'Warm, expressive storyteller',
      },
    });
  });
  it.each(['eleven-v4', 'eleven-v4-turbo'])(
    'counts Unicode code points for official %s speech',
    (variant) => {
      const adapter = createElevenLabsAdapter({
        env: FULL_TTS_ENV,
        storeOutput: makeStoreOutput().storeOutput,
      });
      const validate = (prompt: string) =>
        adapter.preflight!(makeContext('elevenlabs-undisclosed/elevenlabs-' + variant, { prompt }));
      expect(validate('a'.repeat(100_000))).toBeNull();
      expect(validate('🎵'.repeat(100_000))).toBeNull();
      expect(validate('🎵'.repeat(100_001))).toContain('100,000');
    },
  );

  it('bills spoken text only and submits a single multi-voice ElevenLabs dialogue', async () => {
    const ctx = makeContext('elevenlabs-undisclosed/elevenlabs-eleven-v3');
    ctx.input.operation = 'text-to-dialogue';
    ctx.input.input = { prompt: 'George: Hi\nSarah: Bye' };
    let body, url;
    const adapter = createElevenLabsAdapter({
      env: FULL_TTS_ENV,
      storeOutput: makeStoreOutput().storeOutput,
      fetch: async (u, init) => {
        url = String(u);
        body = JSON.parse(String(init?.body));
        return new Response(new Uint8Array(VALID_MP3_BYTES), {
          headers: { 'content-type': 'audio/mpeg' },
        });
      },
    });
    await adapter.submit(ctx);
    expect(url).toContain('/v1/text-to-dialogue?');
    expect(body).toMatchObject({
      inputs: [
        { text: 'Hi', voice_id: expect.any(String) },
        { text: 'Bye', voice_id: expect.any(String) },
      ],
      model_id: 'eleven_v3',
    });
    expect(publishedTariffQuote(ctx.route, ctx.input)?.amountMicros).toBe(400);
  });
  it('settles only measured usage for variable audio workloads', () => {
    for (const [operation, micros] of [
      ['audio-separation', 25000],
      ['video-dubbing', 110000],
      ['video-translation', 90000],
    ] as const) {
      const ctx = makeContext('fal-undisclosed/bytedance-seed-audio-1.5');
      ctx.input.operation = operation;
      expect(listedPriceFallbackQuote(ctx.route, ctx.input, ctx.deployment)).toBeNull();
      const h = {
        sourceAudioDurationSeconds: 10,
        deliveredOutputCount: 3,
        sourceVideoDurationSeconds: 6,
        deliveredOutputDurationSeconds: 11,
      };
      expect(
        listedPriceFallbackQuote(ctx.route, ctx.input, ctx.deployment, { inputMedia: h })
          ?.amountMicros,
      ).toBe(micros);
    }
  });
});
