import { describe, expect, it } from 'vitest';
import {
  billableCharacterCount,
  buildPricingEstimate,
  catalog,
  getCollectionDetail,
  getModel,
  getModelDetail,
  getSeries,
  getSeriesDetail,
  planGeneration,
  searchCatalog,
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
  'elevenlabs/flash-v2.5',
] as const;

describe('Flat per-character TTS catalog routes (Alibaba, Qwen3, xAI, MiniMax 2.8, ByteDance Seed TTS 3.0, ElevenLabs)', () => {
  it('passes full catalog, series, and single-source pricing validation with 17 audio models', () => {
    expect(validateCatalog(catalog)).toEqual([]);
    expect(validateSeriesCatalog()).toEqual([]);
    expect(validateCatalogPricing(catalog)).toEqual([]);

    const ttsCollection = getCollectionDetail('text-to-speech', catalog);
    expect(ttsCollection).toBeDefined();
    expect(ttsCollection!.models).toHaveLength(17);
    const deploymentsById = new Map(catalog.deployments.map((d) => [d.id, d]));
    for (const modelId of NEW_TTS_MODELS) {
      expect(ttsCollection!.models.map((m) => m.id)).toContain(modelId);
      const detail = getModelDetail(modelId, 'text-to-speech');
      expect(detail).toBeDefined();
      expect(detail!.routes.length).toBeGreaterThanOrEqual(1);
      for (const route of detail!.routes) {
        const deployment = deploymentsById.get(route.deploymentId)!;
        const expectedStatus =
          deployment.id === 'elevenlabs-undisclosed' ||
          route.id === 'atlascloud-undisclosed/xai-grok-tts'
            ? 'live-verified'
            : 'documented';
        expect(route.status).toBe(expectedStatus);
        expect(route.adapter).toBe(deployment.providerId);
        expect(route.rates).toHaveLength(1);
        expect(route.rates[0]!.unit).toBe('character-1k');
        expect(route.publishedPricing?.outputRates?.[0]?.unit).toBe('character-1k');
        expect(route.publishedPricing?.outputRates?.[0]?.usdMicros).toBe(route.rates[0]!.usdMicros);
      }
    }

    const speech02 = getModelDetail('minimax/speech-02-hd', 'text-to-speech')!;
    expect(speech02.routes.map((r) => [r.deploymentId, r.adapter])).toEqual([
      ['minimax-undisclosed', 'minimax'],
      ['fal-undisclosed', 'fal'],
    ]);

    const gptTts = getModelDetail('openai/gpt-4o-mini-tts', 'text-to-speech')!;
    expect(gptTts.routes).toHaveLength(1);
    expect(gptTts.routes[0]!.adapter).toBe('openai');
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
      ['atlascloud-undisclosed', 'xai/tts-v1', 16_500],
    ]);

    const mmHd = getModelDetail('minimax/speech-2.8-hd')!;
    expect(mmHd.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['minimax-undisclosed', 100_000],
      ['fal-undisclosed', 100_000],
      ['pika-undisclosed', 85_000],
      ['replicate-undisclosed', 100_000],
      ['atlascloud-undisclosed', 70_000],
    ]);

    const mmTurbo = getModelDetail('minimax/speech-2.8-turbo')!;
    expect(mmTurbo.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['minimax-undisclosed', 60_000],
      ['fal-undisclosed', 60_000],
      ['pika-undisclosed', 51_000],
      ['replicate-undisclosed', 60_000],
      ['atlascloud-undisclosed', 42_000],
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
      ['elevenlabs-undisclosed', 'eleven_v4', 80_000],
      ['runway-undisclosed', 'eleven_v4', 50_000],
      ['fal-undisclosed', 'elevenlabs/tts/eleven-v4', 80_000],
      ['pika-undisclosed', 'elevenlabs/eleven-v4/text-to-speech', 84_000],
      ['atlascloud-undisclosed', 'elevenlabs/v4/text-to-speech', 80_000],
    ]);

    const elevenV4Turbo = getModelDetail('elevenlabs/eleven-v4-turbo')!;
    expect(
      elevenV4Turbo.routes.map((r) => [r.deploymentId, r.upstreamModelId, r.rates[0]!.usdMicros]),
    ).toEqual([
      ['elevenlabs-undisclosed', 'eleven_v4_turbo', 40_000],
      ['runway-undisclosed', 'eleven_v4_turbo', 30_000],
      ['fal-undisclosed', 'elevenlabs/tts/eleven-v4-turbo', 40_000],
      ['pika-undisclosed', 'elevenlabs/eleven-v4-turbo/text-to-speech', 42_000],
      ['atlascloud-undisclosed', 'elevenlabs/v4-turbo/text-to-speech', 40_000],
    ]);

    const elevenMulti2 = getModelDetail('elevenlabs/multilingual-v2')!;
    expect(elevenMulti2.routes.map((r) => [r.deploymentId, r.rates[0]!.usdMicros])).toEqual([
      ['elevenlabs-undisclosed', 80_000],
      ['fal-undisclosed', 100_000],
      ['pika-undisclosed', 105_000],
      ['runway-undisclosed', 200_000],
    ]);

    const elevenFlash = getModelDetail('elevenlabs/flash-v2.5')!;
    expect(
      elevenFlash.routes.map((r) => [r.deploymentId, r.upstreamModelId, r.rates[0]!.usdMicros]),
    ).toEqual([['elevenlabs-undisclosed', 'eleven_flash_v2_5', 40_000]]);

    expect(getSeries('elevenlabs/eleven-v4')?.providerId).toBe('elevenlabs');
    expect(getSeries('elevenlabs/eleven-v3')?.modelIds).toEqual(['elevenlabs/eleven-v3']);
    expect(getSeries('elevenlabs/turbo-v2.5')?.modelIds).toEqual(['elevenlabs/turbo-v2.5']);
    expect(getSeries('elevenlabs/flash-v2.5')?.modelIds).toEqual(['elevenlabs/flash-v2.5']);
  });

  it('computes exact proportional character-1k dry-run quotes including sub-1,000-character prompts and Runway minimums', () => {
    const prompt1500 = 'a'.repeat(1500);

    const elevenPlan = planGeneration({
      modelId: 'elevenlabs/eleven-v4',
      operation: 'text-to-speech',
      input: { prompt: prompt1500, voice: 'Aria', outputFormat: 'mp3' },
    });
    expect(elevenPlan.candidates.map((c) => [c.routeId, c.estimatedCostMicros])).toEqual([
      ['runway-undisclosed/elevenlabs-eleven-v4', 80_000],
      ['atlascloud-undisclosed/elevenlabs-eleven-v4', 120_000],
      ['elevenlabs-undisclosed/elevenlabs-eleven-v4', 120_000],
      ['fal-undisclosed/elevenlabs-eleven-v4', 120_000],
      ['pika-undisclosed/elevenlabs-eleven-v4', 126_000],
    ]);
    expect(elevenPlan.candidates.every((c) => c.executable === false)).toBe(true);

    const minimaxPlan = planGeneration({
      modelId: 'minimax/speech-2.8-turbo',
      operation: 'text-to-speech',
      input: { prompt: prompt1500, voice: 'English_CalmWoman', speed: 1, outputFormat: 'mp3' },
    });
    expect(minimaxPlan.candidates[0]).toMatchObject({
      routeId: 'atlascloud-undisclosed/minimax-speech-2.8-turbo',
      estimatedCostMicros: 63_000,
    });
    expect(minimaxPlan.candidates.map((c) => c.estimatedCostMicros)).toEqual([
      63_000, 76_500, 90_000, 90_000, 90_000,
    ]);

    // Sub-1,000-character Qwen3-TTS Flash prompt (100 chars): SG = 1,000 micros ($0.001), Beijing = 1,147 micros
    const qwenShortEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'qwen/qwen3-tts-flash',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(100), voice: 'Cherry' },
      }),
      {},
    );
    expect(
      qwenShortEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros]),
    ).toEqual([
      ['alibaba-model-studio-ap-southeast-1', 1_000],
      ['alibaba-model-studio-cn-beijing', 1_147],
    ]);
    expect(qwenShortEstimate.lowestEstimatedCostMicros).toBe(1_000);
    expect(qwenShortEstimate.recommendedMaxCostMicros).toBe(1_000);

    // Sub-1,000-character Eleven v4 prompt (100 chars): ElevenLabs ($0.008), fal ($0.008), & Pika ($0.0084) beat Runway's 1-credit ($0.01) minimum
    const elevenShortEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/eleven-v4',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(100), voice: 'Aria', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(
      elevenShortEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros]),
    ).toEqual([
      ['atlascloud-undisclosed', 8_000],
      ['elevenlabs-undisclosed', 8_000],
      ['fal-undisclosed', 8_000],
      ['pika-undisclosed', 8_400],
      ['runway-undisclosed', 10_000],
    ]);
    expect(elevenShortEstimate.lowestEstimatedCostMicros).toBe(8_000);

    // Runway 50-character credit block on Eleven v3 (51 chars => 2 credits = $0.02 vs ElevenLabs $0.00408 and fal/Atlas Cloud $0.0051)
    const elevenV3ShortEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/eleven-v3',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(51), voice: 'Aria', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(
      elevenV3ShortEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros]),
    ).toEqual([
      ['elevenlabs-undisclosed', 4_080],
      ['atlascloud-undisclosed', 5_100],
      ['fal-undisclosed', 5_100],
      ['runway-undisclosed', 20_000],
    ]);

    // Runway whole-credit ceiling rounding on Eleven v4 (5 credits/1k) and v4 Turbo (3 credits/1k)
    for (const [modelId, length, expectedRunwayMicros] of [
      ['elevenlabs/eleven-v4', 200, 10_000], // 1.00 credits -> 1 credit
      ['elevenlabs/eleven-v4', 201, 20_000], // 1.005 credits -> 2 credits
      ['elevenlabs/eleven-v4', 400, 20_000], // 2.00 credits -> 2 credits
      ['elevenlabs/eleven-v4', 401, 30_000], // 2.005 credits -> 3 credits
      ['elevenlabs/eleven-v4', 2_500, 130_000], // 12.50 credits -> 13 credits
      ['elevenlabs/eleven-v4-turbo', 333, 10_000], // 0.999 credits -> 1 credit
      ['elevenlabs/eleven-v4-turbo', 334, 20_000], // 1.002 credits -> 2 credits
      ['elevenlabs/eleven-v4-turbo', 666, 20_000], // 1.998 credits -> 2 credits
      ['elevenlabs/eleven-v4-turbo', 667, 30_000], // 2.001 credits -> 3 credits
      ['elevenlabs/eleven-v4-turbo', 1_000, 30_000], // 3.000 credits -> 3 credits
    ] as const) {
      const plan = planGeneration({
        modelId,
        operation: 'text-to-speech',
        routeId: `runway-undisclosed/${modelId.replace('/', '-')}`,
        input: { prompt: 'a'.repeat(length), voice: 'Maya', outputFormat: 'mp3' },
      });
      expect(plan.candidates[0]!.estimatedCostMicros, `${modelId} @ ${length}`).toBe(
        expectedRunwayMicros,
      );
    }

    // Runway counts each Unicode character (including supplementary emoji) once, not UTF-16 code units
    const runwayV4Route = {
      deploymentId: 'runway-undisclosed',
      modelId: 'elevenlabs/eleven-v4',
    };
    const runwayV3Route = {
      deploymentId: 'runway-undisclosed',
      modelId: 'elevenlabs/eleven-v3',
    };
    const mixedEmoji400 = `${'a'.repeat(200)}${'😀'.repeat(200)}`; // length = 600 UTF-16, 400 Unicode chars
    expect(mixedEmoji400.length).toBe(600);
    expect(billableCharacterCount(runwayV4Route, mixedEmoji400)).toBe(400);
    const emoji400Plan = planGeneration({
      modelId: 'elevenlabs/eleven-v4',
      operation: 'text-to-speech',
      routeId: 'runway-undisclosed/elevenlabs-eleven-v4',
      input: { prompt: mixedEmoji400, voice: 'Maya', outputFormat: 'mp3' },
    });
    expect(emoji400Plan.candidates[0]!.estimatedCostMicros).toBe(20_000);

    const mixedEmoji401 = `${'a'.repeat(200)}${'😀'.repeat(201)}`; // 401 Unicode chars -> 3 credits
    expect(billableCharacterCount(runwayV4Route, mixedEmoji401)).toBe(401);
    const emoji401Plan = planGeneration({
      modelId: 'elevenlabs/eleven-v4',
      operation: 'text-to-speech',
      routeId: 'runway-undisclosed/elevenlabs-eleven-v4',
      input: { prompt: mixedEmoji401, voice: 'Maya', outputFormat: 'mp3' },
    });
    expect(emoji401Plan.candidates[0]!.estimatedCostMicros).toBe(30_000);

    const mixedEmoji50 = `${'a'.repeat(25)}${'😀'.repeat(25)}`; // 50 Unicode chars -> 1 credit on Eleven v3
    expect(mixedEmoji50.length).toBe(75);
    expect(billableCharacterCount(runwayV3Route, mixedEmoji50)).toBe(50);
    const emoji50V3Plan = planGeneration({
      modelId: 'elevenlabs/eleven-v3',
      operation: 'text-to-speech',
      routeId: 'runway-undisclosed/elevenlabs-eleven-v3',
      input: { prompt: mixedEmoji50, voice: 'Maya', outputFormat: 'mp3' },
    });
    expect(emoji50V3Plan.candidates[0]!.estimatedCostMicros).toBe(10_000);

    // Runway 2,500-character limit counts Unicode characters, not UTF-16 code units:
    // 1,500 ASCII + 600 emoji = 2,100 Unicode chars (length 2,700) is accepted (11 credits = 110,000 micros),
    // while 1,500 ASCII + 1,001 emoji = 2,501 Unicode chars is rejected with received = 2,501.
    const runwayEmoji2100 = `${'a'.repeat(1_500)}${'😀'.repeat(600)}`;
    expect(runwayEmoji2100.length).toBe(2_700);
    const emoji2100Estimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/eleven-v4',
        operation: 'text-to-speech',
        routeId: 'runway-undisclosed/elevenlabs-eleven-v4',
        input: { prompt: runwayEmoji2100, voice: 'Maya', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(emoji2100Estimate.candidates[0]!.issues).toEqual([]);
    expect(emoji2100Estimate.candidates[0]!.estimatedCostMicros).toBe(110_000);

    const runwayEmoji2501 = `${'a'.repeat(1_500)}${'😀'.repeat(1_001)}`;
    const emoji2501Estimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/eleven-v4',
        operation: 'text-to-speech',
        routeId: 'runway-undisclosed/elevenlabs-eleven-v4',
        input: { prompt: runwayEmoji2501, voice: 'Maya', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(emoji2501Estimate.candidates[0]!.estimatedCostMicros).toBeNull();
    expect(emoji2501Estimate.candidates[0]!.issues[0]).toMatchObject({
      code: 'invalid_value',
      field: 'input.prompt',
      limit: 2_500,
      received: 2_501,
    });

    // Request-level validation for Eleven v3 counts Unicode code points:
    // 3,000 emoji (6,000 UTF-16 code units) passes parseGenerationRequest and Runway planning (60 credits = 600,000 micros),
    // while 5,001 emoji is rejected by parseGenerationRequest.
    const emoji3000 = '😀'.repeat(3_000);
    expect(emoji3000.length).toBe(6_000);
    const parsedV3Emoji = parseGenerationRequest({
      modelId: 'elevenlabs/eleven-v3',
      operation: 'text-to-speech',
      routeId: 'runway-undisclosed/elevenlabs-eleven-v3',
      input: { prompt: emoji3000, voice: 'Maya', outputFormat: 'mp3' },
    });
    const v3EmojiPlan = planGeneration(parsedV3Emoji);
    expect(v3EmojiPlan.candidates[0]!.issues).toEqual([]);
    expect(v3EmojiPlan.candidates[0]!.estimatedCostMicros).toBe(600_000);

    expect(() =>
      parseGenerationRequest({
        modelId: 'elevenlabs/eleven-v3',
        operation: 'text-to-speech',
        routeId: 'runway-undisclosed/elevenlabs-eleven-v3',
        input: { prompt: '😀'.repeat(5_001), voice: 'Maya', outputFormat: 'mp3' },
      }),
    ).toThrow(GenerationValidationError);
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

  it('enforces provider-specific TTS prompt caps during route comparison and pricing estimates', () => {
    // 3,000-char Eleven v4 prompt exceeds Runway (2,500) while ElevenLabs (10,000), fal (5,000), and Pika (10,000) remain valid
    const v4MidEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/eleven-v4',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(3_000), voice: 'Aria', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(
      v4MidEstimate.candidates.map((c) => [c.routeId, c.estimatedCostMicros, c.issues.length]),
    ).toEqual([
      ['atlascloud-undisclosed/elevenlabs-eleven-v4', 240_000, 0],
      ['elevenlabs-undisclosed/elevenlabs-eleven-v4', 240_000, 0],
      ['fal-undisclosed/elevenlabs-eleven-v4', 240_000, 0],
      ['pika-undisclosed/elevenlabs-eleven-v4', 252_000, 0],
      ['runway-undisclosed/elevenlabs-eleven-v4', null, 1],
    ]);
    expect(v4MidEstimate.lowestEstimatedCostMicros).toBe(240_000);

    // 6,000-char Eleven v4 & v4 Turbo prompts exceed both Runway (2,500) and fal (5,000); Atlas Cloud, ElevenLabs and Pika (10,000) remain priced
    for (const [modelId, expectedElevenMicros, expectedPikaMicros] of [
      ['elevenlabs/eleven-v4', 480_000, 504_000],
      ['elevenlabs/eleven-v4-turbo', 240_000, 252_000],
    ] as const) {
      const estimate = buildPricingEstimate(
        planGeneration({
          modelId,
          operation: 'text-to-speech',
          input: { prompt: 'a'.repeat(6_000), voice: 'Aria', outputFormat: 'mp3' },
        }),
        {},
      );
      const priced = estimate.candidates.filter((c) => c.estimatedCostMicros !== null);
      expect(priced.map((c) => [c.deploymentId, c.estimatedCostMicros])).toEqual([
        ['atlascloud-undisclosed', expectedElevenMicros],
        ['elevenlabs-undisclosed', expectedElevenMicros],
        ['pika-undisclosed', expectedPikaMicros],
      ]);
      expect(estimate.lowestEstimatedCostMicros).toBe(expectedElevenMicros);
      expect(estimate.recommendedMaxCostMicros).toBe(expectedElevenMicros);

      const runwayCandidate = estimate.candidates.find(
        (c) => c.deploymentId === 'runway-undisclosed',
      )!;
      expect(runwayCandidate.estimatedCostMicros).toBeNull();
      expect(runwayCandidate.issues[0]).toMatchObject({
        code: 'invalid_value',
        field: 'input.prompt',
        limit: 2_500,
        received: 6_000,
      });

      const falCandidate = estimate.candidates.find((c) => c.deploymentId === 'fal-undisclosed')!;
      expect(falCandidate.estimatedCostMicros).toBeNull();
      expect(falCandidate.issues[0]).toMatchObject({
        code: 'invalid_value',
        field: 'input.prompt',
        limit: 5_000,
        received: 6_000,
      });
    }

    // 1,500-char Multilingual v2 prompt exceeds Runway's 1,000-character limit while ElevenLabs, fal, and Pika stay valid
    const multi2Estimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/multilingual-v2',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(1_500), voice: 'Aria', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(
      multi2Estimate.candidates.map((c) => [
        c.deploymentId,
        c.estimatedCostMicros,
        c.issues.length,
      ]),
    ).toEqual([
      ['elevenlabs-undisclosed', 120_000, 0],
      ['fal-undisclosed', 150_000, 0],
      ['pika-undisclosed', 157_500, 0],
      ['runway-undisclosed', null, 1],
    ]);
    expect(multi2Estimate.lowestEstimatedCostMicros).toBe(120_000);

    // 6,000-char Multilingual v2 & 12,000-char Turbo v2.5 prompts enforce fal's 5,000-char cap while ElevenLabs & Pika stay valid
    const multi2LongEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/multilingual-v2',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(6_000), voice: 'Aria', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(
      multi2LongEstimate.candidates.map((c) => [
        c.deploymentId,
        c.estimatedCostMicros,
        c.issues.length,
      ]),
    ).toEqual([
      ['elevenlabs-undisclosed', 480_000, 0],
      ['pika-undisclosed', 630_000, 0],
      ['fal-undisclosed', null, 1],
      ['runway-undisclosed', null, 1],
    ]);

    const turboLongEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/turbo-v2.5',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(12_000), voice: 'Aria', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(
      turboLongEstimate.candidates.map((c) => [
        c.deploymentId,
        c.estimatedCostMicros,
        c.issues.length,
      ]),
    ).toEqual([
      ['elevenlabs-undisclosed', 480_000, 0],
      ['pika-undisclosed', 636_000, 0],
      ['fal-undisclosed', null, 1],
    ]);

    // Eleven Flash v2.5 supports 40,000 characters and 0.7..1.2 speed bounds on official ElevenLabs API
    const flashEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'elevenlabs/flash-v2.5',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(1_000), voice: 'George', speed: 1.1, outputFormat: 'mp3' },
      }),
      {},
    );
    expect(flashEstimate.candidates.map((c) => [c.routeId, c.estimatedCostMicros])).toEqual([
      ['elevenlabs-undisclosed/elevenlabs-flash-v2.5', 40_000],
    ]);
    expect(() =>
      parseGenerationRequest({
        modelId: 'elevenlabs/flash-v2.5',
        operation: 'text-to-speech',
        input: { prompt: 'Hello world', voice: 'George', speed: 1.5 },
      }),
    ).toThrow(GenerationValidationError);

    // 20,000-char Grok TTS prompt exceeds fal's 15,000-character limit while official xAI (60,000) stays valid
    const grokEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'xai/grok-tts',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(20_000), voice: 'eve', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(
      grokEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros, c.issues.length]),
    ).toEqual([
      ['xai-undisclosed', 300_000, 0],
      ['atlascloud-undisclosed', null, 1],
      ['fal-undisclosed', null, 1],
    ]);
    expect(grokEstimate.lowestEstimatedCostMicros).toBe(300_000);
    expect(grokEstimate.candidates[1]!.issues[0]).toMatchObject({
      code: 'invalid_value',
      field: 'input.prompt',
      limit: 15_000,
      received: 20_000,
    });
  });

  it('applies BytePlus Voice 2x Chinese character weighting when quoting Seed TTS 3.0', () => {
    const bpRoute = {
      deploymentId: 'byteplus-voice-ap-southeast-1',
      modelId: 'bytedance/seed-tts-3.0',
    };
    const falRoute = {
      deploymentId: 'fal-undisclosed',
      modelId: 'bytedance/seed-tts-3.0',
    };

    expect(billableCharacterCount(bpRoute, 'Hello!')).toBe(6);
    expect(billableCharacterCount(bpRoute, '你好世界')).toBe(8);
    expect(billableCharacterCount(bpRoute, '[happy] 你好，world!')).toBe(19);
    // Supplementary CJK ideograph counts as 2 characters (one Han code point, not split UTF-16 surrogates)
    expect(billableCharacterCount(bpRoute, '\u{20000}')).toBe(2);
    expect(billableCharacterCount(falRoute, '你好世界')).toBe(4);

    // 1,000 Chinese BMP characters => 2,000 BytePlus billable chars ($0.04) vs 1,000 fal chars ($0.02)
    const chineseEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'bytedance/seed-tts-3.0',
        operation: 'text-to-speech',
        input: { prompt: '中'.repeat(1_000), voice: 'stokie_en', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(chineseEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros])).toEqual([
      ['fal-undisclosed', 20_000],
      ['byteplus-voice-ap-southeast-1', 40_000],
      ['byteplus-voice-eu-west', 40_000],
    ]);
    expect(chineseEstimate.lowestEstimatedCostMicros).toBe(20_000);

    // Mixed prompt: 600 ASCII + 300 Chinese = 900 raw chars (fal: $0.018), 1,200 BytePlus chars ($0.024)
    const mixedPrompt = `[happy] ${'a'.repeat(592)}${'中'.repeat(300)}`;
    const mixedEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'bytedance/seed-tts-3.0',
        operation: 'text-to-speech',
        input: { prompt: mixedPrompt, voice: 'stokie_en', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(mixedEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros])).toEqual([
      ['fal-undisclosed', 18_000],
      ['byteplus-voice-ap-southeast-1', 24_000],
      ['byteplus-voice-eu-west', 24_000],
    ]);

    // Pure English 1,000 chars => equal $0.02 across BytePlus SG, BytePlus EU, and fal
    const englishEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'bytedance/seed-tts-3.0',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(1_000), voice: 'stokie_en', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(englishEstimate.candidates.map((c) => c.estimatedCostMicros)).toEqual([
      20_000, 20_000, 20_000,
    ]);
  });

  it('applies Alibaba Model Studio 2x Han character weighting for CosyVoice v3 and Qwen3-TTS Flash while keeping Replicate Qwen3-TTS 1x', () => {
    const cosyFlashSg = {
      deploymentId: 'alibaba-model-studio-ap-southeast-1',
      modelId: 'alibaba/cosyvoice-v3-flash',
    };
    const cosyPlusBj = {
      deploymentId: 'alibaba-model-studio-cn-beijing',
      modelId: 'alibaba/cosyvoice-v3-plus',
    };
    const qwenFlashSg = {
      deploymentId: 'alibaba-model-studio-ap-southeast-1',
      modelId: 'qwen/qwen3-tts-flash',
    };
    const qwenReplicate = {
      deploymentId: 'replicate-undisclosed',
      modelId: 'qwen/qwen3-tts',
    };

    // Alibaba documented examples: Han (Chinese/kanji/hanja) = 2, Latin/digits/kana/Hangul/punctuation = 1
    expect(billableCharacterCount(cosyFlashSg, '你好')).toBe(4);
    expect(billableCharacterCount(cosyFlashSg, '中a文123')).toBe(8);
    expect(billableCharacterCount(cosyFlashSg, '你好。')).toBe(5);
    expect(billableCharacterCount(cosyFlashSg, '東京ひらがな한글')).toBe(10); // 2 kanji (4) + 4 kana (4) + 2 Hangul (2)
    expect(billableCharacterCount(cosyPlusBj, '\u{20000}')).toBe(2);
    expect(billableCharacterCount(qwenFlashSg, '你好世界')).toBe(8);
    expect(billableCharacterCount(qwenReplicate, '你好世界')).toBe(4);

    // 1,000 Chinese chars on CosyVoice v3 Flash => 2,000 billable chars ($0.026 SG, $0.028670 Beijing)
    const cosyEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'alibaba/cosyvoice-v3-flash',
        operation: 'text-to-speech',
        input: { prompt: '中'.repeat(1_000), voice: 'longanyang', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(cosyEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros])).toEqual([
      ['alibaba-model-studio-ap-southeast-1', 26_000],
      ['alibaba-model-studio-cn-beijing', 28_670],
    ]);

    // 500 Chinese chars on Qwen3-TTS Flash => 1,000 billable chars ($0.01 SG, $0.011469 Beijing)
    const qwenEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'qwen/qwen3-tts-flash',
        operation: 'text-to-speech',
        input: { prompt: '中'.repeat(500), voice: 'Cherry' },
      }),
      {},
    );
    expect(qwenEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros])).toEqual([
      ['alibaba-model-studio-ap-southeast-1', 10_000],
      ['alibaba-model-studio-cn-beijing', 11_469],
    ]);
  });

  it('applies MiniMax 2x Han character weighting on official MiniMax and Replicate Speech routes while keeping fal and Pika 1x', () => {
    const mmOfficial = {
      deploymentId: 'minimax-undisclosed',
      modelId: 'minimax/speech-2.8-hd',
    };
    const mmReplicate = {
      deploymentId: 'replicate-undisclosed',
      modelId: 'minimax/speech-2.8-turbo',
    };
    const mmFal = {
      deploymentId: 'fal-undisclosed',
      modelId: 'minimax/speech-2.8-hd',
    };
    const mmPika = {
      deploymentId: 'pika-undisclosed',
      modelId: 'minimax/speech-2.8-hd',
    };

    expect(billableCharacterCount(mmOfficial, '你好世界')).toBe(8);
    expect(billableCharacterCount(mmOfficial, '中a文123')).toBe(8);
    expect(billableCharacterCount(mmOfficial, '\u{20000}')).toBe(2);
    expect(billableCharacterCount(mmReplicate, '你好世界')).toBe(8);
    expect(billableCharacterCount(mmFal, '你好世界')).toBe(4);
    expect(billableCharacterCount(mmPika, '你好世界')).toBe(4);

    // 1,000 Chinese chars on Speech 2.8 HD => Pika $0.085, fal $0.10, MiniMax & Replicate $0.20 (2,000 weighted chars)
    const hdEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'minimax/speech-2.8-hd',
        operation: 'text-to-speech',
        input: { prompt: '中'.repeat(1_000), voice: 'English_CalmWoman', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(hdEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros])).toEqual([
      ['atlascloud-undisclosed', 70_000],
      ['pika-undisclosed', 85_000],
      ['fal-undisclosed', 100_000],
      ['minimax-undisclosed', 200_000],
      ['replicate-undisclosed', 200_000],
    ]);

    // 1,000 Chinese chars on Speech 2.8 Turbo => Atlas Cloud $0.042, Pika $0.051, fal $0.06, MiniMax & Replicate $0.12 (2,000 weighted chars)
    const turboEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'minimax/speech-2.8-turbo',
        operation: 'text-to-speech',
        input: { prompt: '中'.repeat(1_000), voice: 'English_CalmWoman', outputFormat: 'mp3' },
      }),
      {},
    );
    expect(turboEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros])).toEqual([
      ['atlascloud-undisclosed', 42_000],
      ['pika-undisclosed', 51_000],
      ['fal-undisclosed', 60_000],
      ['minimax-undisclosed', 120_000],
      ['replicate-undisclosed', 120_000],
    ]);
  });

  it('onboards ByteDance Seed Audio 1.5 across official BytePlus ModelArk and fal with output-second pricing, bounded reservations, and multimodal reference rules', () => {
    const detail = getModelDetail('bytedance/seed-audio-1.5', 'text-to-speech')!;
    expect(detail).toBeDefined();
    expect(detail.model.modality).toBe('audio');
    expect(detail.model.authorProviderIds).toEqual(['byteplus']);
    expect(
      detail.routes.map((r) => [
        r.id,
        r.deploymentId,
        r.adapter,
        r.upstreamModelId,
        r.rates[0]!.unit,
        r.rates[0]!.usdMicros,
      ]),
    ).toEqual([
      [
        'byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5',
        'byteplus-modelark-ap-southeast-1',
        'byteplus',
        'dola-seed-audio-1-5-261128',
        'output-second',
        2_500,
      ],
      [
        'fal-undisclosed/bytedance-seed-audio-1.5',
        'fal-undisclosed',
        'fal',
        'bytedance/seed-audio-1.5/text-to-audio',
        'output-second',
        2_500,
      ],
      [
        'atlascloud-undisclosed/bytedance-seed-audio-1.5',
        'atlascloud-undisclosed',
        'atlascloud',
        'bytedance/seed-audio-1.5/text-to-audio',
        'output-second',
        3_200,
      ],
    ]);
    expect(getSeries('bytedance/seed-audio-1.5')?.modelIds).toEqual(['bytedance/seed-audio-1.5']);

    const schema = getGenerationSchema('bytedance/seed-audio-1.5', 'text-to-speech')!;
    const props = schema.properties as Record<string, Record<string, unknown>>;
    expect(props.speed).toMatchObject({ minimum: 0.5, maximum: 2 });
    expect(props.outputFormat).toMatchObject({ enum: ['mp3', 'wav'] });
    expect(props.references).toBeDefined();
    expect(props.watermark).toBeDefined();
    expect(props.voice).toBeUndefined();

    // Conservative managed ceiling ($0.90 = 360s * $0.0025/s) holds across plain, audio-ref, and image-ref modes on both routes
    for (const input of [
      { prompt: 'Warm narration over gentle snow ambience.', outputFormat: 'mp3' as const },
      {
        prompt: 'Speak in the narrator voice from the reference audio clip.',
        references: [
          { type: 'audio' as const, asset: { url: 'https://media.example.com/voice-1.wav' } },
          { type: 'audio' as const, asset: { url: 'https://media.example.com/voice-2.mp3' } },
        ],
        speed: 1.15,
        outputFormat: 'wav' as const,
      },
      {
        prompt: 'Create matching holiday ambience for this cozy living room scene.',
        references: [
          { type: 'image' as const, asset: { url: 'https://media.example.com/scene.png' } },
        ],
      },
    ]) {
      const plan = planGeneration(
        {
          modelId: 'bytedance/seed-audio-1.5',
          operation: 'text-to-speech',
          input,
        },
        {
          executableRouteIds: [
            'byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5',
            'fal-undisclosed/bytedance-seed-audio-1.5',
          ],
        },
      );
      expect(
        plan.candidates.map((c) => [c.routeId, c.estimatedCostMicros, c.issues.length]),
      ).toEqual([
        ['byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5', 900_000, 0],
        ['fal-undisclosed/bytedance-seed-audio-1.5', 900_000, 0],
        ['atlascloud-undisclosed/bytedance-seed-audio-1.5', 1_152_000, 0],
      ]);
      expect(plan.reservationMicros).toBe(900_000);
    }

    // Watermark is supported on official BytePlus ModelArk and rejected on fal and Atlas Cloud
    const wmEstimate = buildPricingEstimate(
      planGeneration({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-speech',
        input: { prompt: 'Test watermark handling.', watermark: true },
      }),
      {},
    );
    expect(
      wmEstimate.candidates.map((c) => [c.deploymentId, c.estimatedCostMicros, c.issues.length]),
    ).toEqual([
      ['byteplus-modelark-ap-southeast-1', 900_000, 0],
      ['atlascloud-undisclosed', null, 1],
      ['fal-undisclosed', null, 1],
    ]);
    expect(wmEstimate.candidates[1]!.issues[0]).toMatchObject({
      code: 'unsupported_argument',
      field: 'input.watermark',
    });

    // Reject mixing audio + image references, >6 audio references, >1 image reference, or out-of-range speed
    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-speech',
        input: {
          prompt: 'Mixed refs should fail.',
          references: [
            { type: 'audio', asset: { url: 'https://media.example.com/voice.wav' } },
            { type: 'image', asset: { url: 'https://media.example.com/scene.png' } },
          ],
        },
      }),
    ).toThrow(GenerationValidationError);

    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-speech',
        input: {
          prompt: 'Too many audio refs.',
          references: Array.from({ length: 7 }, (_, i) => ({
            type: 'audio' as const,
            asset: { url: `https://media.example.com/v${i}.wav` },
          })),
        },
      }),
    ).toThrow(GenerationValidationError);

    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-speech',
        input: {
          prompt: 'Too many image refs.',
          references: [
            { type: 'image', asset: { url: 'https://media.example.com/s1.png' } },
            { type: 'image', asset: { url: 'https://media.example.com/s2.png' } },
          ],
        },
      }),
    ).toThrow(GenerationValidationError);

    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-speech',
        input: { prompt: 'Too fast.', speed: 2.5 },
      }),
    ).toThrow(GenerationValidationError);
  });

  it('supports zero-shot reference-vocal voice cloning discovery, contract validation, and free-enrollment pricing on CosyVoice v3, Qwen3-TTS, and Seed Audio 1.5', () => {
    const voiceCloneModels = searchCatalog('', {
      operation: 'text-to-speech',
      inputRole: 'references.audio',
    });
    expect(voiceCloneModels.map((m) => m.id).sort()).toEqual([
      'alibaba/cosyvoice-v3-flash',
      'alibaba/cosyvoice-v3-plus',
      'bytedance/seed-audio-1.5',
      'qwen/qwen3-tts',
    ]);

    const imageRefTtsModels = searchCatalog('', {
      operation: 'text-to-speech',
      inputRole: 'references.image',
    });
    expect(imageRefTtsModels.map((m) => m.id)).toEqual(['bytedance/seed-audio-1.5']);

    // Zero-shot single audio reference preserves exact character-1k billing on CosyVoice v3 & Replicate Qwen3-TTS
    for (const [modelId, expectedLowest] of [
      ['alibaba/cosyvoice-v3-flash', 13_000],
      ['alibaba/cosyvoice-v3-plus', 26_000],
      ['qwen/qwen3-tts', 20_000],
    ] as const) {
      const estimate = buildPricingEstimate(
        planGeneration({
          modelId,
          operation: 'text-to-speech',
          input: {
            prompt: 'a'.repeat(1_000),
            references: [{ type: 'audio', asset: { url: 'https://media.example.com/ref.wav' } }],
          },
        }),
        {},
      );
      expect(estimate.lowestEstimatedCostMicros).toBe(expectedLowest);
      expect(estimate.candidates.every((c) => c.issues.length === 0)).toBe(true);

      // Cannot combine explicit preset `voice` with `references.audio`
      expect(() =>
        parseGenerationRequest({
          modelId,
          operation: 'text-to-speech',
          input: {
            prompt: 'Conflict test',
            voice: 'Serena',
            references: [{ type: 'audio', asset: { url: 'https://media.example.com/ref.wav' } }],
          },
        }),
      ).toThrow(GenerationValidationError);

      // Reject >1 audio reference or image reference
      expect(() =>
        parseGenerationRequest({
          modelId,
          operation: 'text-to-speech',
          input: {
            prompt: 'Two clips',
            references: [
              { type: 'audio', asset: { url: 'https://media.example.com/ref1.wav' } },
              { type: 'audio', asset: { url: 'https://media.example.com/ref2.wav' } },
            ],
          },
        }),
      ).toThrow(GenerationValidationError);

      expect(() =>
        parseGenerationRequest({
          modelId,
          operation: 'text-to-speech',
          input: {
            prompt: 'Image ref not supported',
            references: [{ type: 'image', asset: { url: 'https://media.example.com/img.png' } }],
          },
        }),
      ).toThrow(GenerationValidationError);
    }

    // Preset-only TTS models continue rejecting references
    for (const presetOnlyModel of [
      'qwen/qwen3-tts-flash',
      'bytedance/seed-tts-3.0',
      'xai/grok-tts',
      'minimax/speech-2.8-hd',
      'elevenlabs/eleven-v4',
    ] as const) {
      expect(() =>
        parseGenerationRequest({
          modelId: presetOnlyModel,
          operation: 'text-to-speech',
          input: {
            prompt: 'Preset-only test',
            references: [{ type: 'audio', asset: { url: 'https://media.example.com/ref.wav' } }],
          },
        }),
      ).toThrow(GenerationValidationError);
    }
  });
});
