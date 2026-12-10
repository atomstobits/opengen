import { describe, expect, it } from 'vitest';
import {
  catalog,
  getCollectionDetail,
  getModel,
  getModelDetail,
  getSeries,
  getSeriesDetail,
  planGeneration,
  validateCatalog,
  validateCatalogPricing,
  validateSeriesCatalog,
} from '@media-router/catalog';
import {
  GenerationValidationError,
  getGenerationSchema,
  parseGenerationRequest,
} from '@media-router/contracts/generation';

const NEW_TTS_MODELS = [
  'alibaba/cosyvoice-v3-flash',
  'alibaba/cosyvoice-v3-plus',
  'qwen/qwen3-tts-flash',
  'qwen/qwen3-tts',
  'xai/grok-tts',
  'minimax/speech-2.8-hd',
  'minimax/speech-2.8-turbo',
  'bytedance/seed-tts-3.0',
  'elevenlabs/eleven-v4',
  'elevenlabs/eleven-v4-turbo',
  'elevenlabs/eleven-v3',
  'elevenlabs/multilingual-v2',
  'elevenlabs/turbo-v2.5',
] as const;

describe('Flat per-character TTS catalog routes (Alibaba, Qwen3, xAI, MiniMax 2.8, ByteDance Seed TTS 3.0, ElevenLabs)', () => {
  it('passes full catalog, series, and single-source pricing validation with 15 audio models', () => {
    expect(validateCatalog(catalog)).toEqual([]);
    expect(validateSeriesCatalog()).toEqual([]);
    expect(validateCatalogPricing(catalog)).toEqual([]);

    const ttsCollection = getCollectionDetail('text-to-speech', catalog);
    expect(ttsCollection).toBeDefined();
    expect(ttsCollection!.models).toHaveLength(15);
    for (const modelId of NEW_TTS_MODELS) {
      expect(ttsCollection!.models.map((m) => m.id)).toContain(modelId);
      const detail = getModelDetail(modelId, 'text-to-speech');
      expect(detail).toBeDefined();
      expect(detail!.routes.length).toBeGreaterThanOrEqual(1);
      for (const route of detail!.routes) {
        expect(route.status).toBe('documented');
        expect(route.adapter).toBeNull();
        expect(route.rates).toHaveLength(1);
        expect(route.rates[0]!.unit).toBe('character-1k');
        expect(route.publishedPricing?.outputRates?.[0]?.unit).toBe('character-1k');
        expect(route.publishedPricing?.outputRates?.[0]?.usdMicros).toBe(route.rates[0]!.usdMicros);
      }
    }
  });

  it('keeps regional Alibaba CosyVoice v3 and Qwen3-TTS Flash routes distinct from open-weights Replicate Qwen3-TTS', () => {
    const cosyFlash = getModelDetail('alibaba/cosyvoice-v3-flash')!;
    expect(cosyFlash.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['alibaba-model-studio-cn-beijing', 14_335],
      ['alibaba-model-studio-ap-southeast-1', 13_000],
    ]);

    const cosyPlus = getModelDetail('alibaba/cosyvoice-v3-plus')!;
    expect(cosyPlus.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['alibaba-model-studio-cn-beijing', 28_671],
      ['alibaba-model-studio-ap-southeast-1', 26_000],
    ]);

    const qwenFlash = getModelDetail('qwen/qwen3-tts-flash')!;
    expect(qwenFlash.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['alibaba-model-studio-cn-beijing', 11_469],
      ['alibaba-model-studio-ap-southeast-1', 10_000],
    ]);

    const qwenOpen = getModel('qwen/qwen3-tts')!;
    expect(qwenOpen.openness).toBe('open-weights');
    expect(qwenOpen.license).toContain('Apache-2.0');
    const qwenOpenDetail = getModelDetail('qwen/qwen3-tts')!;
    expect(
      qwenOpenDetail.routes.map((r) => [r.deploymentId, r.upstreamModelId, r.rates[0]!.usdMicros]),
    ).toEqual([['replicate-undisclosed', 'qwen/qwen3-tts', 20_000]]);

    const qwenSeries = getSeriesDetail('qwen/qwen3-tts')!;
    expect(qwenSeries.models.map((m) => m.id)).toEqual(['qwen/qwen3-tts-flash', 'qwen/qwen3-tts']);
  });

  it('exposes exact multi-provider price comparisons for xAI Grok TTS, MiniMax Speech 2.8, ByteDance Seed TTS 3.0, and ElevenLabs', () => {
    const grok = getModelDetail('xai/grok-tts')!;
    expect(
      grok.routes.map((r) => [r.deploymentId, r.upstreamModelId, r.rates[0]!.usdMicros]),
    ).toEqual([
      ['xai-undisclosed', 'grok-tts', 15_000],
      ['fal-undisclosed', 'xai/tts/v1', 15_000],
    ]);

    const mmHd = getModelDetail('minimax/speech-2.8-hd')!;
    expect(mmHd.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['minimax-undisclosed', 100_000],
      ['fal-undisclosed', 100_000],
      ['pika-undisclosed', 85_000],
      ['replicate-undisclosed', 100_000],
    ]);

    const mmTurbo = getModelDetail('minimax/speech-2.8-turbo')!;
    expect(mmTurbo.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['minimax-undisclosed', 60_000],
      ['fal-undisclosed', 60_000],
      ['pika-undisclosed', 51_000],
      ['replicate-undisclosed', 60_000],
    ]);

    const seedTts = getModelDetail('bytedance/seed-tts-3.0')!;
    expect(
      seedTts.routes.map((r) => [r.deploymentId, r.upstreamModelId, r.rates[0]!.usdMicros]),
    ).toEqual([
      ['byteplus-voice-ap-southeast-1', 'dola-seed-tts-3.0', 20_000],
      ['byteplus-voice-eu-west', 'dola-seed-tts-3.0', 20_000],
      ['fal-undisclosed', 'bytedance/seed-tts/v3', 20_000],
    ]);

    const elevenV4 = getModelDetail('elevenlabs/eleven-v4')!;
    expect(
      elevenV4.routes.map((r) => [r.deploymentId, r.upstreamModelId, r.rates[0]!.usdMicros]),
    ).toEqual([
      ['runway-undisclosed', 'eleven_v4', 50_000],
      ['fal-undisclosed', 'elevenlabs/tts/eleven-v4', 80_000],
      ['pika-undisclosed', 'elevenlabs/eleven-v4/text-to-speech', 84_000],
    ]);

    const elevenV4Turbo = getModelDetail('elevenlabs/eleven-v4-turbo')!;
    expect(
      elevenV4Turbo.routes.map((r) => [r.deploymentId, r.upstreamModelId, r.rates[0]!.usdMicros]),
    ).toEqual([
      ['runway-undisclosed', 'eleven_v4_turbo', 30_000],
      ['fal-undisclosed', 'elevenlabs/tts/eleven-v4-turbo', 40_000],
      ['pika-undisclosed', 'elevenlabs/eleven-v4-turbo/text-to-speech', 42_000],
    ]);

    const elevenMulti2 = getModelDetail('elevenlabs/multilingual-v2')!;
    expect(elevenMulti2.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['fal-undisclosed', 100_000],
      ['pika-undisclosed', 105_000],
      ['runway-undisclosed', 200_000],
    ]);

    expect(getSeries('elevenlabs/eleven-v4')?.providerId).toBe('elevenlabs');
    expect(getSeries('elevenlabs/eleven-v3')?.modelIds).toEqual(['elevenlabs/eleven-v3']);
    expect(getSeries('elevenlabs/turbo-v2.5')?.modelIds).toEqual(['elevenlabs/turbo-v2.5']);
  });

  it('computes exact upfront character-1k dry-run quotes and ranks cheapest routes first', () => {
    const prompt1500 = 'a'.repeat(1500); // ceil(1500 / 1000) = 2 units

    const elevenPlan = planGeneration({
      modelId: 'elevenlabs/eleven-v4',
      operation: 'text-to-speech',
      input: { prompt: prompt1500, voice: 'Aria', outputFormat: 'mp3' },
    });
    expect(elevenPlan.candidates.map((c) => [c.routeId, c.estimatedCostMicros])).toEqual([
      ['runway-undisclosed/elevenlabs-eleven-v4', 100_000],
      ['fal-undisclosed/elevenlabs-eleven-v4', 160_000],
      ['pika-undisclosed/elevenlabs-eleven-v4', 168_000],
    ]);
    expect(elevenPlan.candidates.every((c) => c.executable === false)).toBe(true);

    const minimaxPlan = planGeneration({
      modelId: 'minimax/speech-2.8-turbo',
      operation: 'text-to-speech',
      input: { prompt: prompt1500, voice: 'English_CalmWoman', speed: 1, outputFormat: 'mp3' },
    });
    expect(minimaxPlan.candidates[0]).toMatchObject({
      routeId: 'pika-undisclosed/minimax-speech-2.8-turbo',
      estimatedCostMicros: 102_000,
    });
    expect(minimaxPlan.candidates.map((c) => c.estimatedCostMicros)).toEqual([
      102_000, 120_000, 120_000, 120_000,
    ]);
  });

  it('enforces model-specific prompt limits, speed bounds, and audio outputFormat rules', () => {
    expect(() =>
      parseGenerationRequest({
        modelId: 'qwen/qwen3-tts-flash',
        operation: 'text-to-speech',
        input: { prompt: 'x'.repeat(601), voice: 'Cherry' },
      }),
    ).toThrow(GenerationValidationError);

    expect(() =>
      parseGenerationRequest({
        modelId: 'xai/grok-tts',
        operation: 'text-to-speech',
        input: { prompt: 'Hello world', voice: 'eve', speed: 1.8 },
      }),
    ).toThrow(GenerationValidationError);

    expect(() =>
      parseGenerationRequest({
        modelId: 'elevenlabs/multilingual-v2',
        operation: 'text-to-speech',
        input: { prompt: 'Hello world', voice: 'Aria', speed: 1.5 },
      }),
    ).toThrow(GenerationValidationError);

    expect(() =>
      parseGenerationRequest({
        modelId: 'elevenlabs/eleven-v4',
        operation: 'text-to-speech',
        input: { prompt: 'Hello world', voice: 'Aria', outputFormat: 'wav' },
      }),
    ).toThrow(GenerationValidationError);

    const grokSchema = getGenerationSchema('xai/grok-tts', 'text-to-speech')!;
    const grokProps = grokSchema.properties as Record<string, Record<string, unknown>>;
    expect(grokProps.speed).toMatchObject({ minimum: 0.7, maximum: 1.5 });
    expect(grokProps.outputFormat).toMatchObject({ enum: ['mp3', 'wav'] });

    const elevenV4Schema = getGenerationSchema('elevenlabs/eleven-v4', 'text-to-speech')!;
    const elevenProps = elevenV4Schema.properties as Record<string, Record<string, unknown>>;
    expect(elevenProps.outputFormat).toMatchObject({ enum: ['mp3'] });
    expect(elevenProps.speed).toBeUndefined();
  });
});
