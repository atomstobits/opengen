import { link, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog, planGeneration as quote } from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { publishedTariffQuote } from '../packages/engine/src/opaque-tariff.js';
import { assertDistinctReportPaths, parseAuditCliArgs } from '../scripts/audit-provider-pricing.js';
import {
  PRICING_AUDIT_ALLOWED_HOSTS,
  PRICING_AUDIT_LIMITS,
  assertAllowedPricingUrl,
  auditCatalogPricing,
  extractAlibabaPricing,
  extractAtlasCloudCatalogPricing,
  extractBflPricing,
  extractBytePlusPricing,
  extractBytePlusVoicePricing,
  extractDenominatedTokenRates,
  extractElevenLabsPricing,
  extractFalModelPricing,
  extractGooglePricing,
  extractKlingPricing,
  extractMetaPricing,
  extractMiniMaxPricing,
  extractOpenAIPricing,
  extractPikaCatalogPricing,
  extractReplicateModelPricing,
  extractResolutionRatesFromProse,
  extractRunwayPricing,
  extractXaiPricing,
  formatPricingAuditMarkdown,
} from '../packages/catalog/src/maintenance/pricing-audit.js';

describe('provider pricing audit module (zero-network unit tests)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces a strict credential-free HTTPS allowlist of provider pricing hosts', () => {
    expect(PRICING_AUDIT_ALLOWED_HOSTS).toContain('fal.ai');
    expect(PRICING_AUDIT_ALLOWED_HOSTS).toContain('api.dev.pika.art');
    expect(PRICING_AUDIT_ALLOWED_HOSTS).toContain('elevenlabs.io');
    expect(PRICING_AUDIT_ALLOWED_HOSTS).toContain('www.atlascloud.ai');
    expect(PRICING_AUDIT_ALLOWED_HOSTS).toContain('dev.meta.ai');
    expect(assertAllowedPricingUrl('https://fal.ai/models/kling/v4/text-to-video').hostname).toBe(
      'fal.ai',
    );
    expect(() => assertAllowedPricingUrl('http://fal.ai/models/kling/v4/text-to-video')).toThrow(
      /HTTPS/,
    );
    expect(() => assertAllowedPricingUrl('https://user:pass@fal.ai/models/x')).toThrow(
      /credentialed/,
    );
    expect(() => assertAllowedPricingUrl('https://127.0.0.1/pricing')).toThrow(/allowlist/);
    expect(() => assertAllowedPricingUrl('https://evil.example.com/pricing')).toThrow(/allowlist/);
  });

  it('validates CLI --provider arguments and rejects invalid, missing, or flag-like values', () => {
    expect(parseAuditCliArgs(['--provider', 'kling', '--fail-on-error'])).toMatchObject({
      providers: ['kling'],
      failOnError: true,
      failOnDrift: false,
    });
    expect(parseAuditCliArgs(['--provider=fal,elevenlabs'])).toMatchObject({
      providers: ['fal', 'elevenlabs'],
    });
    expect(() => parseAuditCliArgs(['--provider', 'klign'])).toThrow(/Unknown provider/);
    expect(() => parseAuditCliArgs(['--provider', '--fail-on-error'])).toThrow(
      /requires a non-flag value/,
    );
    expect(() => parseAuditCliArgs(['--provider'])).toThrow(/requires a non-flag value/);
    expect(() => parseAuditCliArgs(['--unknown-flag'])).toThrow(/Unknown argument/);
    expect(() => parseAuditCliArgs(['--json', './audit.json', '--markdown', 'audit.json'])).toThrow(
      /different files/,
    );
    expect(parseAuditCliArgs(['--deadline-ms', '600000']).deadlineMs).toBe(600_000);
    expect(() => parseAuditCliArgs(['--deadline-ms', '0'])).toThrow(/--deadline-ms/);
  });

  it('resolves fal Next.js RSC chunks including $<hex> pointers, publicEndpointBilling, and deprecation flags', () => {
    const payload =
      'For every second of 720p video you will be charged **$0.14/second**. For 1080p video you will be charged **$0.18/second**.';
    const rscChunk =
      `140:T${Buffer.byteLength(payload, 'utf8').toString(16)},${payload}\n` +
      '5:["$","div",null,{"pricingInfoOverride":"$140","deprecated":false,"removed":false,"status":"public"}]';
    const html = `<script>self.__next_f.push([1,${JSON.stringify(rscChunk)}])</script>`;
    const extracted = extractFalModelPricing(html);
    expect(extracted.pricingInfoOverride).toContain('$0.14/second');
    expect(extracted.resolutionRatesMicros['720p']).toBe(140_000);
    expect(extracted.resolutionRatesMicros['1080p']).toBe(180_000);
    expect(extracted.deprecated).toBe(false);
    expect(extracted.removed).toBe(false);

    const flatHtml = `<script>self.__next_f.push([1,${JSON.stringify('{"pricingInfoOverride":null,"publicEndpointBilling":{"price":0.035,"billing_unit":"image"},"deprecated":true,"removed":false}')}])</script>`;
    const flat = extractFalModelPricing(flatHtml);
    expect(flat.unitPriceUsd).toBe(0.035);
    expect(flat.billingUnit).toBe('image');
    expect(flat.deprecated).toBe(true);
  });

  it('parses fal prose resolution rates without confusing multi-second worked examples or promos', () => {
    const prose =
      'Billing is calculated per second of generated video. Video costs **$0.17** per second at **720p**, **$0.29** per second at **1080p**, **$0.40** per second at **2K** and **$0.80** per second at **4K**. A **10-second** video at **720p** costs **$1.70**. Extending by 8 seconds at 1080p costs $0.98.';
    expect(extractResolutionRatesFromProse(prose)).toEqual({
      '720p': 170_000,
      '1080p': 290_000,
      '2k': 400_000,
      '4k': 800_000,
    });

    const fluxImage =
      'Your request will cost **$0.041** at 768×768, **$0.048** at 1K, **$0.07** at 1.5K, **$0.10** at 2K, and **$0.607** at 4K per image.';
    expect(extractResolutionRatesFromProse(fluxImage)).toEqual({
      '768sq': 41_000,
      '1k': 48_000,
      '1.5k': 70_000,
      '2k': 100_000,
      '4k': 607_000,
    });

    const grokEdit =
      'Cost is **$0.05** per second of 480p output video (**$0.07** at 720p) plus **$0.01** per second of input video. For example, a **6-second** 480p video from a 6-second input costs **$0.36**.';
    expect(extractResolutionRatesFromProse(grokEdit)).toEqual({
      '480p': 50_000,
      '720p': 70_000,
    });
  });

  it('extracts structured tiers across all 15 providers without leaking derivative models or collapsing endpoints', () => {
    const repHtml = `<script type="application/json">${JSON.stringify({
      billingConfig: {
        current_tiers: [
          {
            criteria: [{ title: 'target resolution', value: '480p' }],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.05' }],
          },
          {
            criteria: [{ title: 'target resolution', value: '1080p' }],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.20' }],
          },
        ],
      },
    })}</script>`;
    const rep = extractReplicateModelPricing(repHtml);
    expect(rep.tiers).toHaveLength(2);
    expect(rep.tiers[0]!.priceMicros).toBe(50_000);
    expect(rep.tiers[1]!.priceMicros).toBe(200_000);

    const pika = extractPikaCatalogPricing({
      apis: [
        {
          api_id: 'alibaba/happywan/text-to-video',
          display_pricing: {
            components: [
              {
                role: 'output',
                unit: { type: 'output_second', quantity: 1 },
                price_tiers: [
                  { spec: { resolution: '480p' }, micro_usd: 50_000 },
                  { spec: { resolution: '1080p' }, micro_usd: 200_000 },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(pika.get('alibaba/happywan/text-to-video')?.resolutionRatesMicros).toEqual({
      '480p': 50_000,
      '1080p': 200_000,
    });

    const bfl = extractBflPricing(
      '<h3>FLUX 3 Image</h3><dl><dt>768 × 768</dt><dd>$0.041 /img</dd><dt>4K</dt><dd>$0.607 /img</dd></dl>' +
        '<h3>FLUX 3 Video</h3><dl><dt>Text / Image → Video, HD</dt><dd>$0.15 /s</dd><dt>Video → Video, FHD</dt><dd>$0.27 /s</dd></dl>',
    );
    expect(bfl['bfl/flux-3-image']).toEqual({ '768sq': 41_000, '4k': 607_000 });
    expect(bfl['bfl/flux-3-video']).toEqual({ '720p': 150_000 });
    expect(bfl['bfl/flux-3-video:video-extend']).toEqual({ '1080p': 270_000 });

    // Alibaba keeps happyhorse-1.1-t2v / i2v / r2v separate instead of merging under one key
    const alibaba = extractAlibabaPricing(
      '<table><tr><th>Model ID</th><th>Service Deployment Scope</th><th>Output video resolution</th><th>Output unit price</th></tr>' +
        '<tr><td>happyhorse-1.1-t2v</td><td>International</td><td>720P</td><td>&#36;0.14&#47;s</td></tr>' +
        '<tr><td>happyhorse-1.1-t2v</td><td>Global</td><td>720P</td><td>$0.123769/s</td></tr>' +
        '<tr><td>happyhorse-1.1-i2v</td><td>International</td><td>720P</td><td>$0.19/s</td></tr></table>',
    );
    expect(alibaba['happyhorse-1.1-t2v']?.international['720p']).toBe(140_000);
    expect(alibaba['happyhorse-1.1-t2v']?.global['720p']).toBe(123_769);
    expect(alibaba['happyhorse-1.1-i2v']?.international['720p']).toBe(190_000);

    const bp = extractBytePlusPricing(
      '## Image generation models\n' +
        '|Model ID |Input image |Output image |\n' +
        '|---|---|---|\n' +
        '|`dola-seedream-5-5-261028` |$0.008 |* 921,600 ≤ P ≤ 1536² × 1.05² (2,601,123.84): $0.020<br>* 1536² × 1.05² < P ≤ 2048² × 1.05²: $0.035<br>* 2048² × 1.05² < P ≤ 2880²: $0.079 |\n' +
        '|`seedream-5-0-lite-260128` |Free |$0.099 |\n' +
        '## Audio generation models\n' +
        '|Model name |Task type |Output unit price (per minute) |\n' +
        '|---|---|---|\n' +
        '|Dola-Seed-Audio-1.5 |Text-to-audio |$0.15 |\n',
    );
    expect(bp.imageOutputRatesMicros['dola-seedream-5-5-261028']).toEqual({
      '1k': 20_000,
      '1.5k': 20_000,
      '2k': 35_000,
      '4k': 79_000,
    });
    expect(bp.imageInputSurchargeMicros['dola-seedream-5-5-261028']).toBe(8_000);
    expect(bp.audioPerMinuteUsd['dola-seed-audio-1-5-261128']).toBe(0.15);

    const bpVideoSplitAndMultiRow = extractBytePlusPricing(
      '## Video generation models\n' +
        '**Input without video**\n' +
        '| Model ID | Online inference | Online inference | Online inference | Online inference | Offline inference |\n' +
        '| --- | --- | --- | --- | --- | --- |\n' +
        '| | 480p | 720p | 1080p | 4K | 480p and 720p |\n' +
        '| `dreamina-seedance-2-5-260628` | $10.70 | $10.70 | $11.70 | $4.70 | $5.35 |\n' +
        '| `dreamina-seedance-2-0-260128` | $7.00 | $7.00 | $7.70 | $4.00 | $3.50 |\n' +
        '| `seedance-1-0-pro-250528` | $2.50 | $2.50 | $2.50 | - | $1.25 |\n' +
        '**Input with video**\n' +
        '| Model ID | 480p and 720p | 1080p | 4K | Offline inference |\n' +
        '| --- | --- | --- | --- | --- |\n' +
        '| `dreamina-seedance-2-5-260628` | $6.40 | $7.00 | $2.90 | - |\n' +
        '| `dreamina-seedance-2-0-260128` | $4.30 | $4.70 | $2.40 | - |\n',
    );
    expect(bpVideoSplitAndMultiRow.videoTokenComponents['dreamina-seedance-2-5-260628']).toEqual({
      'video:480p:no-video': 10.7,
      'video:720p:no-video': 10.7,
      'video:1080p:no-video': 11.7,
      'video:4k:no-video': 4.7,
      'video:480p:with-video': 6.4,
      'video:720p:with-video': 6.4,
      'video:1080p:with-video': 7,
      'video:4k:with-video': 2.9,
    });
    expect(bpVideoSplitAndMultiRow.videoTokenComponents['dreamina-seedance-2-0-260128']).toEqual({
      'video:480p:no-video': 7,
      'video:720p:no-video': 7,
      'video:1080p:no-video': 7.7,
      'video:4k:no-video': 4,
      'video:480p:with-video': 4.3,
      'video:720p:with-video': 4.3,
      'video:1080p:with-video': 4.7,
      'video:4k:with-video': 2.4,
    });
    expect(
      bpVideoSplitAndMultiRow.videoTokenComponents['seedance-1-0-pro-250528']?.video_token,
    ).toBe(2.5);

    const bpVideoUnrecognizedHeaders = extractBytePlusPricing(
      '## Video generation models\n' +
        '**Input without video**\n' +
        '| Model ID | Tier A | Tier B | Tier C |\n' +
        '| --- | --- | --- | --- |\n' +
        '| `dreamina-seedance-2-5-260628` | $10.70 | $11.70 | $4.70 |\n',
    );
    expect(bpVideoUnrecognizedHeaders.videoTokenComponents).toEqual({});

    const bpVoice = extractBytePlusVoicePricing(
      '{\\"insert\\":\\"TTS 3.0\\"},{\\"insert\\":\\"$30\\"},{\\"insert\\":\\"Pay-as-you-go\\"},{\\"insert\\":\\"$20\\\\n\\"},{\\"insert\\":\\"Pay-as-you-go\\"}',
    );
    expect(bpVoice.tts3Per1kCharsMicros).toBe(20_000);

    const eleven = extractElevenLabsPricing(
      'The Text to Speech API costs $0.08 per 1,000 characters on Eleven v4 , v3 , and Multilingual v2, and $0.04 on Eleven v4 Turbo, v3 Conversational, and Flash and Turbo models.',
    );
    expect(eleven['eleven_v4']).toBe(80_000);
    expect(eleven['eleven_v4_turbo']).toBe(40_000);
    expect(eleven['eleven_flash_v2_5']).toBe(40_000);

    const google = extractGooglePricing(
      '## Gemini Omni 1.1 Flash {#gemini-omni-1.1-flash}\n' +
        'automatically route to [`gemini-omni-1.2-flash`](/docs/models)\n' +
        '## Gemini Omni 1.2 Flash {#gemini-omni-1.2-flash}\n' +
        '<table><tr><th>Feature</th><th>Free Tier</th><th>Paid Tier, per 1M tokens in USD</th></tr>' +
        '<tr><td>Input price</td><td>Free</td><td>$1.50</td></tr>' +
        '<tr><td>Output price</td><td>Free</td><td>$9.00 (text) $12.00 (video)</td></tr></table>\n',
    );
    expect(google['gemini-omni-1.1-flash']?.autoRoutesTo).toBe('gemini-omni-1.2-flash');
    expect(google['gemini-omni-1.2-flash']?.componentRates).toEqual({
      input: 1.5,
      text_output: 9,
      video_output: 12,
    });

    const kling = extractKlingPricing(
      '| Model | Input Video | Unit | Price (480p) | Price (720p) | Price (1080p) | Price (4K) |\n' +
        '| --- | --- | --- | --- | --- | --- | --- |\n' +
        '| Kling 4.5 Preview | No Input Video | Per second | ~~0.42~~ 0.31 Units (~~$0.066~~ $0.049) /s | - | ~~1.57~~ 1.26 Units (~~$0.246~~ $0.197) /s | - |\n' +
        '| Kling 4.0 | No Input Video | Per second | - | 1.0 Unit ($0.157) /s | 1.5 Units ($0.235) /s | 3.5 Units ($0.549) /s |\n' +
        '| Kling 4.0 Flash | No Input Video | Per second | - | 0.6 Units ($0.094) /s | - | - |',
      '| Kling Image 4.0 | Image Generation | Per image | Standard | 2K | $0.063 |\n' +
        '| Kling Image 4.0 | Image Generation | Per image | Standard | 4K | $0.094 |',
    );
    expect(kling['kling/kling-4.5-preview']).toEqual({ '480p': 49_000, '1080p': 197_000 });
    expect(kling['kling/kling-4.0']).toEqual({ '720p': 157_000, '1080p': 235_000, '4k': 549_000 });
    expect(kling['kling/kling-4.0-flash']).toEqual({ '720p': 94_000 });
    expect(kling['kling/kling-image-4.0']).toEqual({ '2k': 63_000, '4k': 94_000 });

    const klingWith480pHeader = extractKlingPricing(
      '| Model | Features | Billing Type | Price (480p) | Price (720p) | Price (1080p) | Price (4K) |\n' +
        '| --- | --- | --- | --- | --- | --- | --- |\n' +
        '| Kling 4.5 Preview | No Input Video | Per second | 0.31 Units ($0.049) /s | - | 1.25 Units ($0.197) /s | - |\n' +
        '| Kling 4.0 | No Input Video (Input videos include reference videos.) | Per second | - | 1.0 Unit ($0.157) /s | 1.5 Units ($0.235) /s | 3.5 Units ($0.549) /s |\n' +
        '| Kling 4.0 Flash | No Input Video (Input videos include reference videos.) | Per second | - | 0.6 Units ($0.094) /s | - | - |',
    );
    expect(klingWith480pHeader['kling/kling-4.5-preview']).toEqual({
      '480p': 49_000,
      '1080p': 197_000,
    });
    expect(klingWith480pHeader['kling/kling-4.0']).toEqual({
      '720p': 157_000,
      '1080p': 235_000,
      '4k': 549_000,
    });
    expect(klingWith480pHeader['kling/kling-4.0-flash']).toEqual({ '720p': 94_000 });

    const klingUnrecognizedHeader = extractKlingPricing(
      '| Model | Features | Billing Type | Price (HD) | Price (UHD) | Price (FHD) |\n' +
        '| --- | --- | --- | --- | --- | --- |\n' +
        '| Kling 4.0 | No Input Video | Per second | $0.157 | $0.235 | $0.549 |\n' +
        '| Kling 4.0 Flash | No Input Video | Per second | $0.094 | - | - |',
    );
    expect(klingUnrecognizedHeader['kling/kling-4.0']).toEqual({});
    expect(klingUnrecognizedHeader['kling/kling-4.0-flash']).toEqual({});

    const klingRenamedHeader = extractKlingPricing(
      '| Video Model | Features | Billing Type | Price (HD) | Price (UHD) | Price (FHD) |\n' +
        '| --- | --- | --- | --- | --- | --- |\n' +
        '| Kling 4.0 | No Input Video | Per second | $0.157 | $0.235 | $0.549 |',
    );
    expect(klingRenamedHeader['kling/kling-4.0']).toEqual({});

    const klingHeaderlessSevenCols = extractKlingPricing(
      '| Kling 4.0 | No Input Video | Per second | - | $0.157 | $0.235 | $0.549 |',
    );
    expect(klingHeaderlessSevenCols['kling/kling-4.0']).toEqual({});

    const klingShortHeader = extractKlingPricing(
      '| Model | Features | Billing Type | Price |\n' +
        '| --- | --- | --- | --- |\n' +
        '| Kling 4.0 | No Input Video | Per second | $0.157 | $0.235 | $0.549 |\n\n' +
        '| Video Model | Features | Billing Type | Price |\n' +
        '| --- | --- | --- | --- |\n' +
        '| Kling 4.0 Flash | No Input Video | Per second | $0.094 | - | - |',
    );
    expect(klingShortHeader['kling/kling-4.0']).toEqual({});
    expect(klingShortHeader['kling/kling-4.0-flash']).toEqual({});

    // MiniMax clears active video model on excluded MiniMax-H3-Max-Turbo rows
    const mm = extractMiniMaxPricing(
      '<table><tr><td rowSpan="2">**MiniMax-H3-Max**</td><td>480P</td><td>$0.05/s</td></tr>' +
        '<tr><td>768P</td><td>$0.08/s</td></tr>' +
        '<tr><td rowSpan="2">**MiniMax-H3-Max-Turbo**</td><td>480P</td><td>$0.025/s</td></tr>' +
        '<tr><td>1080P</td><td>$0.08/s</td></tr></table>\n' +
        '| **MiniMax-H3-Image** Standard | \\$2.30 | \\$1.50 | \\$3.80 |\n' +
        '| **T2A** | speech-2.8-hd / speech-02-hd | \\$100/M characters |',
    );
    expect(mm.videoRates['minimax-h3-max']).toEqual({ '480p': 50_000, '768p': 80_000 });
    expect(mm.videoRates['minimax-h3-max']?.['1080p']).toBeUndefined();
    expect(mm.imageTokenComponents['minimax-h3-image']).toEqual({
      text_input: 2.3,
      image_input: 1.5,
      image_output: 3.8,
    });
    expect(mm.speechPerMillionCharsByModel['speech-2.8-hd']).toBe(100);
    expect(mm.speechPerMillionCharsUsd).toBe(100);

    const openai = extractOpenAIPricing(
      '| Model | Modality | Input | Output | Cached |\n' +
        '| --- | --- | --- | --- | --- |\n' +
        '| gpt-image-2 | Image | $8.00 | $30.00 | $2.00 |\n' +
        '| gpt-image-2 | Text | $5.00 | - | $1.25 |',
      { 'gpt-image-2': 'Model ID: `gpt-image-2`\nStatus: Deprecated' },
    );
    expect(openai['gpt-image-2']?.componentRates).toEqual({
      image_input: 8,
      image_output: 30,
      cached_image_input: 2,
      text_input: 5,
      cached_text_input: 1.25,
    });
    expect(openai['gpt-image-2']?.deprecated).toBe(true);

    const rw = extractRunwayPricing(
      '| `kling_4` (720p) | 20% off through Nov 30: 12.56 credits. List price: 15.7 and 9.4 credits per second |\n' +
        '| `seedream5_lite` | 4 credits per image, any resolution |\n' +
        '## GPT Image 2\n' +
        '| Quality | 1K / 2K | 4K |\n| --- | --- | --- |\n| `low` | 2 | 4 |\n| `medium` | 5 | 8 |\n',
    );
    expect(rw['kling_4']?.creditsByTier['720p']).toBe(15.7);
    expect(rw['seedream5_lite']?.creditsByTier['*']).toBe(4);
    expect(rw['gpt_image_2']?.creditsByTier).toMatchObject({
      '1k/low': 2,
      '2k/low': 2,
      '4k/low': 4,
      '1k/medium': 5,
      '4k/medium': 8,
    });

    const xai = extractXaiPricing(
      '<tr><td>grok-imagine-image-2.0</td><td>1K · Low</td><td>$0.04 / img</td></tr>' +
        '<tr><td>1K · Medium</td><td>$0.06 / img</td></tr>' +
        '<tr><td>grok-imagine-video-1.5</td><td>480p</td><td>$0.08 / sec</td></tr>' +
        '<tr><td>Text to Speech</td><td>$4.20 / 1M chars</td></tr>',
    );
    expect(xai['grok-imagine-image-2.0']).toEqual({
      '1k/low': 40_000,
      '1k': 40_000,
      '1k/medium': 60_000,
    });
    expect(xai['grok-imagine-video-1.5']).toEqual({ '480p': 80_000 });
    expect(xai['grok-tts']).toEqual({ '': 4_200 });
  });

  it('detects rate drift, missing tiers, disallowed redirects (without following), and oversized streaming bodies', async () => {
    const klingRoutes = catalog.routes.filter(
      (r) => r.deploymentId === 'kling-ap-southeast-1' && r.modelId !== 'kling/kling-image-4.0',
    );
    const miniCatalog = { ...catalog, routes: klingRoutes };

    // 1. Drift detection when live Kling 4.0 1080p price increases from $0.235 to $0.299
    const driftReport = await auditCatalogPricing({
      catalog: miniCatalog,
      providers: ['kling'],
      now: () => new Date('2026-12-15T17:00:00Z'),
      fetchImpl: async () =>
        new Response(
          '| Model | Input Video | Unit | Price (480p) | Price (720p) | Price (1080p) | Price (4K) |\n' +
            '| --- | --- | --- | --- | --- | --- | --- |\n' +
            '| Kling 4.5 Preview | No Input Video | Per second | 0.42 Units ($0.066) /s | - | 1.57 Units ($0.246) /s | - |\n' +
            '| Kling 4.0 | No Input Video | Per second | - | 1.0 Unit ($0.157) /s | 1.9 Units ($0.299) /s | 3.5 Units ($0.549) /s |\n' +
            '| Kling 4.0 Flash | No Input Video | Per second | - | 0.6 Units ($0.094) /s | - | - |',
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        ),
    });
    expect(driftReport.summary.driftCount).toBe(1);
    expect(driftReport.summary.driftedRoutes).toBe(1);
    expect(driftReport.findings[0]).toMatchObject({
      providerId: 'kling',
      kind: 'rate-drift',
      tier: '1080p',
      catalogValue: '$0.235',
      liveValue: '$0.299',
    });
    const md = formatPricingAuditMarkdown(driftReport);
    expect(md).toContain('# OpenGen Provider Pricing Audit (2026-12-15)');
    expect(md).toContain('$0.235');
    expect(md).toContain('$0.299');

    // 2. Missing live tier (4K omitted from live table) reports parse-error instead of silently passing
    const missingTierReport = await auditCatalogPricing({
      catalog: miniCatalog,
      providers: ['kling'],
      fetchImpl: async () =>
        new Response(
          '| Model | Input Video | Unit | Price (480p) | Price (720p) | Price (1080p) | Price (4K) |\n' +
            '| --- | --- | --- | --- | --- | --- | --- |\n' +
            '| Kling 4.5 Preview | No Input Video | Per second | 0.42 Units ($0.066) /s | - | 1.57 Units ($0.246) /s | - |\n' +
            '| Kling 4.0 | No Input Video | Per second | - | 1.0 Unit ($0.157) /s | 1.5 Units ($0.235) /s | - |\n' +
            '| Kling 4.0 Flash | No Input Video | Per second | - | 0.6 Units ($0.094) /s | - | - |',
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        ),
    });
    expect(missingTierReport.summary.errorRoutes).toBe(1);
    expect(missingTierReport.findings).toContainEqual(
      expect.objectContaining({
        providerId: 'kling',
        kind: 'parse-error',
        tier: '4k',
        liveValue: '(missing)',
      }),
    );

    // 3. Redirect to non-allowlisted host fails closed and NEVER calls fetchImpl for the redirected host
    const requestedUrls: string[] = [];
    const redirectReport = await auditCatalogPricing({
      catalog: miniCatalog,
      providers: ['kling'],
      fetchImpl: async (inputUrl) => {
        requestedUrls.push(String(inputUrl));
        return new Response(null, {
          status: 302,
          headers: { location: 'https://untrusted.example.com/pricing.md' },
        });
      },
    });
    expect(requestedUrls).toEqual(['https://kling.ai/document-api/pricing/base/video.md']);
    expect(redirectReport.summary.fetchErrors).toBe(1);
    expect(redirectReport.summary.errorRoutes).toBe(klingRoutes.length);

    // 4. Streaming response exceeding 4 MiB aborts early while reading chunks without buffering full body
    let chunksPulled = 0;
    let streamCancelled = false;
    let fetchCalls = 0;
    const oversizedReport = await auditCatalogPricing({
      catalog: miniCatalog,
      providers: ['kling'],
      fetchImpl: async () => {
        fetchCalls += 1;
        const chunk = new Uint8Array(1024 * 1024); // 1 MiB per chunk
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            chunksPulled += 1;
            controller.enqueue(chunk);
          },
          cancel() {
            streamCancelled = true;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/markdown' },
        });
      },
    });
    expect(fetchCalls).toBe(1);
    expect(streamCancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(
      Math.ceil(PRICING_AUDIT_LIMITS.maxResponseBytes / (1024 * 1024)) + 2,
    );
    expect(oversizedReport.summary.fetchErrors).toBe(1);
    expect(oversizedReport.sources[0]?.error).toMatch(/exceeded max allowed size/i);
  });

  it('catches published quality drift, component-swapped token drift, OpenAI model-page errors, Runway detail drift, and fal token/empty-body failures', async () => {
    // GPT Image 2 is used below. The check leaves out a route once it has closed.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-27T17:00:00Z'));
    // 1. xAI medium quality drift detected alongside fixed low-quality route.rates
    const xaiRoute = catalog.routes.find(
      (r) => r.id === 'xai-undisclosed/xai-grok-imagine-image-2.0',
    )!;
    const xaiDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [xaiRoute] },
      providers: ['xai'],
      fetchImpl: async () =>
        new Response(
          '<table>' +
            '<tr><td>grok-imagine-image-2.0</td><td>$0.01 / img</td><td>1K · Low</td><td>$0.04 / img</td></tr>' +
            '<tr><td>1K · Medium</td><td>$0.09 / img</td></tr>' +
            '<tr><td>1.5K · Low</td><td>$0.05 / img</td></tr>' +
            '<tr><td>1.5K · Medium</td><td>$0.07 / img</td></tr>' +
            '<tr><td>2K · Low</td><td>$0.06 / img</td></tr>' +
            '<tr><td>2K · Medium</td><td>$0.08 / img</td></tr>' +
            '</table>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(xaiDrift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        tier: '1k/medium',
        catalogValue: '$0.06',
        liveValue: '$0.09',
      }),
    );

    // 2. Google swapped component token rates (input vs text_output swapped) caught as token-rate-drift
    const googleRoute = catalog.routes.find(
      (r) => r.id === 'google-undisclosed/google-gemini-omni-1.2-flash',
    )!;
    const googleSwap = await auditCatalogPricing({
      catalog: { ...catalog, routes: [googleRoute] },
      providers: ['google'],
      fetchImpl: async () =>
        new Response(
          '## Gemini Omni 1.2 Flash {#gemini-omni-1.2-flash}\n' +
            '<table><tr><th>Feature</th><th>Free Tier</th><th>Paid Tier, per 1M tokens in USD</th></tr>' +
            '<tr><td>Input price</td><td>Free</td><td>$9.00</td></tr>' +
            '<tr><td>Output price</td><td>Free</td><td>$1.50 (text) $12.00 (video)</td></tr></table>\n',
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        ),
    });
    expect(googleSwap.summary.driftCount).toBe(2);
    expect(googleSwap.findings.map((f) => f.tier)).toContain('input');
    expect(googleSwap.findings.map((f) => f.tier)).toContain('text_output');

    // 3. OpenAI failed model-page fetch attaches fetch-error directly to the affected route
    const openaiRoute = catalog.routes.find(
      (r) => r.id === 'openai-undisclosed/openai-gpt-image-2',
    )!;
    const openaiErr = await auditCatalogPricing({
      catalog: { ...catalog, routes: [openaiRoute] },
      providers: ['openai'],
      fetchImpl: async (url) => {
        if (String(url).endsWith('/models/gpt-image-2')) {
          return new Response('Upstream error', { status: 500 });
        }
        return new Response(
          '| Model | Modality | Input | Output | Cached |\n' +
            '| --- | --- | --- | --- | --- |\n' +
            '| gpt-image-2 | Image | $8.00 | $30.00 | $2.00 |\n' +
            '| gpt-image-2 | Text | $5.00 | - | $1.25 |\n',
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        );
      },
    });
    expect(openaiErr.summary.errorRoutes).toBe(1);
    expect(openaiErr.findings).toContainEqual(
      expect.objectContaining({
        routeId: openaiRoute.id,
        kind: 'fetch-error',
        sourceUrl: 'https://developers.openai.com/api/docs/models/gpt-image-2',
      }),
    );

    // 4. Runway complex credit-table drift (gpt_image_2 -> 9999 credits) and unparseable credit rows both fail
    const rwRoute = catalog.routes.find((r) => r.id === 'runway-undisclosed/openai-gpt-image-2')!;
    const rwDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [rwRoute] },
      providers: ['runway'],
      fetchImpl: async () =>
        new Response(
          '| `gpt_image_2` | See table below (2 to 9999 credits) |\n' +
            '## GPT Image 2\n' +
            '| Quality | 1K / 2K | 4K |\n| --- | --- | --- |\n' +
            '| `low` | 9999 | 4 |\n| `medium` | 5 | 8 |\n| `high` | 15 | 22 |\n| `auto` | 15 | 22 |\n',
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        ),
    });
    expect(rwDrift.summary.driftedRoutes).toBe(1);
    expect(rwDrift.findings).toContainEqual(
      expect.objectContaining({ kind: 'rate-drift', liveValue: '$99.99' }),
    );

    const rwUnparsed = await auditCatalogPricing({
      catalog: { ...catalog, routes: [rwRoute] },
      providers: ['runway'],
      fetchImpl: async () =>
        new Response('| `gpt_image_2` | See table below (2 to 22 credits) |\n', {
          status: 200,
          headers: { 'content-type': 'text/markdown' },
        }),
    });
    expect(rwUnparsed.summary.errorRoutes).toBe(1);
    expect(rwUnparsed.findings[0]?.kind).toBe('parse-error');

    // 5. fal token normalization strictly obeys denominator (10x hike $50/$80/$300 per 1M is NOT normalized away)
    const tenX = extractDenominatedTokenRates(
      'Text tokens (per 1M): $50.00 input. Image tokens (per 1M): $80.00 input, $300.00 output.',
    );
    expect(tenX.find((r) => r.component === 'image_output')?.usdPerMillion).toBe(300);

    const falGptRoute = catalog.routes.find((r) => r.id === 'fal-undisclosed/openai-gpt-image-2')!;
    const falTokenDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falGptRoute] },
      providers: ['fal'],
      fetchImpl: async () => {
        const ov =
          'Text tokens (per 1M): $50.00 input. Image tokens (per 1M): $80.00 input, $300.00 output.';
        const rsc = `{"pricingInfoOverride":${JSON.stringify(ov)},"deprecated":false,"removed":false,"endpointMessages":[]}`;
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falTokenDrift.summary.driftedRoutes).toBe(1);
    expect(falTokenDrift.findings.some((f) => f.kind === 'token-rate-drift')).toBe(true);

    // 6. fal HTTP 200 without inline RSC pricing data fails as parse-error (never marked verified)
    const falEmpty = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falGptRoute] },
      providers: ['fal'],
      fetchImpl: async () =>
        new Response('<html><body>Loading...</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    expect(falEmpty.summary.errorRoutes).toBe(1);
    expect(falEmpty.summary.verifiedRoutes).toBe(0);
    expect(falEmpty.findings[0]?.kind).toBe('parse-error');

    // 7. Multi-operation fal & Pika token routes compare every operation endpoint separately
    // so unchanged text-to-image prices can never mask image-edit drift.
    const falNb21 = catalog.routes.find((r) => r.id === 'fal-undisclosed/google-nano-banana-2.1')!;
    const falEditDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falNb21] },
      providers: ['fal'],
      fetchImpl: async (url) => {
        const isEdit = String(url).endsWith('/edit');
        const ov = isEdit
          ? 'Text/thinking tokens (per 1M): $17.64 input, $88.23 output. Image tokens (per 1M): $17.64 input, $352.94 output.'
          : 'Text/thinking tokens (per 1M): $1.764 input, $8.823 output. Image tokens (per 1M): $1.764 input, $35.294 output.';
        const rsc = `{"pricingInfoOverride":${JSON.stringify(ov)},"deprecated":false,"removed":false,"endpointMessages":[]}`;
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falEditDrift.summary.driftedRoutes).toBe(1);
    expect(falEditDrift.findings.every((f) => f.operation === 'image-edit')).toBe(true);
    expect(falEditDrift.findings.length).toBeGreaterThanOrEqual(3);

    const pikaNb21 = catalog.routes.find(
      (r) => r.id === 'pika-undisclosed/google-nano-banana-2.1',
    )!;
    const pikaEditDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [pikaNb21] },
      providers: ['pika'],
      fetchImpl: async () =>
        Response.json({
          apis: [
            {
              api_id: pikaNb21.upstreamEndpoints!['text-to-image'],
              display_pricing: {
                components: [
                  {
                    role: 'input',
                    name: 'input',
                    unit: { type: 'input_token', quantity: 1_000_000 },
                    price_tiers: [{ micro_usd: 1_500_000 }],
                  },
                  {
                    role: 'output',
                    name: 'text_output',
                    unit: { type: 'text_output_token', quantity: 1_000_000 },
                    price_tiers: [{ micro_usd: 7_500_000 }],
                  },
                  {
                    role: 'output',
                    name: 'image_output',
                    unit: { type: 'image_output_token', quantity: 1_000_000 },
                    price_tiers: [{ micro_usd: 30_000_000 }],
                  },
                ],
              },
            },
            {
              api_id: pikaNb21.upstreamEndpoints!['image-edit'],
              display_pricing: {
                components: [
                  {
                    role: 'input',
                    name: 'input',
                    unit: { type: 'input_token', quantity: 1_000_000 },
                    price_tiers: [{ micro_usd: 15_000_000 }],
                  },
                  {
                    role: 'output',
                    name: 'text_output',
                    unit: { type: 'text_output_token', quantity: 1_000_000 },
                    price_tiers: [{ micro_usd: 75_000_000 }],
                  },
                  {
                    role: 'output',
                    name: 'image_output',
                    unit: { type: 'image_output_token', quantity: 1_000_000 },
                    price_tiers: [{ micro_usd: 300_000_000 }],
                  },
                ],
              },
            },
          ],
        }),
    });
    expect(pikaEditDrift.summary.driftedRoutes).toBe(1);
    expect(pikaEditDrift.findings.every((f) => f.operation === 'image-edit')).toBe(true);
    expect(pikaEditDrift.findings.length).toBe(3);

    // 8. Hybrid per-second + input-token fal route (Gemini Omni 1.2 Flash) reports parse-error
    // if live page keeps video rates but drops its input-token surcharge clause.
    const falOmni = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/google-gemini-omni-1.2-flash',
    )!;
    const falOmniMissingInput = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falOmni] },
      providers: ['fal'],
      fetchImpl: async () => {
        const ov =
          'For 360p, $0.0273/second. For 720p, $0.0819/second. For 1080p, $0.1229/second. For 4K, $0.2457/second.';
        const rsc = `{"pricingInfoOverride":${JSON.stringify(ov)},"deprecated":false,"removed":false,"endpointMessages":[]}`;
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falOmniMissingInput.summary.errorRoutes).toBe(1);
    expect(falOmniMissingInput.findings).toContainEqual(
      expect.objectContaining({
        routeId: falOmni.id,
        kind: 'parse-error',
        tier: 'input',
        liveValue: '(missing)',
      }),
    );

    // 8b. Hybrid fal route that retains input-token surcharge but drops all output-second tiers
    // reports missing output tiers as parse-error rather than passing via token-only verification.
    const falOmniMissingVideo = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falOmni] },
      providers: ['fal'],
      fetchImpl: async () => {
        const ov = 'Input tokens cost $1.50 per 1M input tokens.';
        const rsc = `{"pricingInfoOverride":${JSON.stringify(ov)},"deprecated":false,"removed":false,"endpointMessages":[]}`;
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falOmniMissingVideo.summary.errorRoutes).toBe(1);
    expect(falOmniMissingVideo.findings).toContainEqual(
      expect.objectContaining({
        routeId: falOmni.id,
        kind: 'parse-error',
        tier: '720p',
        liveValue: '(missing)',
      }),
    );

    // 9. Unrecognized token label on one component never discards component identity for other parsed components
    // (swapped text_input / image_input still caught alongside parse-error for unrecognized image_output).
    const falSwapUnrecognized = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falGptRoute] },
      providers: ['fal'],
      fetchImpl: async () => {
        const ov =
          'Per 1M tokens: $8 text input; $5 image input; $10 text output; $30 generated picture tokens.';
        const rsc = `{"pricingInfoOverride":${JSON.stringify(ov)},"deprecated":false,"removed":false,"endpointMessages":[]}`;
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falSwapUnrecognized.summary.errorRoutes).toBe(1);
    expect(falSwapUnrecognized.findings).toContainEqual(
      expect.objectContaining({
        kind: 'token-rate-drift',
        tier: 'text_input',
        catalogValue: '$5/1M',
        liveValue: '$8/1M',
      }),
    );
    expect(falSwapUnrecognized.findings).toContainEqual(
      expect.objectContaining({
        kind: 'token-rate-drift',
        tier: 'image_input',
        catalogValue: '$8/1M',
        liveValue: '$5/1M',
      }),
    );
    expect(falSwapUnrecognized.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
        tier: 'image_output',
        liveValue: '(missing)',
      }),
    );
  });

  it('keeps fal FLUX 3 Klein non-square aspect ratios and explicit sizes consistent without over-flooring settlements', () => {
    const kleinRoute = catalog.routes.find((r) => r.id === 'fal-undisclosed/bfl-flux-3-klein')!;
    const squareReq = parseGenerationRequest({
      modelId: 'bfl/flux-3-klein',
      operation: 'text-to-image',
      routeId: kleinRoute.id,
      billing: 'managed',
      input: { prompt: 'Studio ceramic', resolution: '1K', aspectRatio: '1:1' },
    });
    const wideRatioReq = parseGenerationRequest({
      modelId: 'bfl/flux-3-klein',
      operation: 'text-to-image',
      routeId: kleinRoute.id,
      billing: 'managed',
      input: { prompt: 'Studio ceramic', resolution: '1K', aspectRatio: '16:9' },
    });
    const wideSizeReq = parseGenerationRequest({
      modelId: 'bfl/flux-3-klein',
      operation: 'text-to-image',
      routeId: kleinRoute.id,
      billing: 'managed',
      input: { prompt: 'Studio ceramic', size: { width: 1024, height: 576 } },
    });

    // Square 1K (1024x1024 = 1.05 MP) keeps exact $0.009 fixed tariff
    expect(quote(squareReq, { executableRouteIds: [kleinRoute.id] }).reservationMicros).toBe(9_000);
    expect(publishedTariffQuote(kleinRoute, squareReq)?.amountMicros).toBe(9_000);

    // Non-square 1K 16:9 maps to 1024x576 (<= 768x768 area) = $0.008 in both aspectRatio and size forms,
    // and publishedTariffQuote returns null so authoritative fal billing is never over-floored.
    expect(quote(wideRatioReq, { executableRouteIds: [kleinRoute.id] }).reservationMicros).toBe(
      8_000,
    );
    expect(quote(wideSizeReq, { executableRouteIds: [kleinRoute.id] }).reservationMicros).toBe(
      8_000,
    );
    expect(publishedTariffQuote(kleinRoute, wideRatioReq)).toBeNull();
    expect(publishedTariffQuote(kleinRoute, wideSizeReq)).toBeNull();
  });

  it('verifies managed-billing updates across fal FLUX 3, HappyHorse 1.1, Seedream 5.5, Grok 2.0 1.5K, and Replicate Wan 3.0', () => {
    const imgAsset = { url: 'https://example.com/in.png' };
    const vidAsset = { url: 'https://example.com/in.mp4' };

    // fal HappyHorse 1.1: 720p = $0.14/s, 1080p = $0.18/s
    const hhRoute = catalog.routes.find((r) => r.id === 'fal-undisclosed/alibaba-happy-horse-1.1')!;
    expect(
      quote(
        parseGenerationRequest({
          modelId: 'alibaba/happy-horse-1.1',
          operation: 'reference-to-video',
          routeId: hhRoute.id,
          billing: 'managed',
          input: {
            prompt: 'Dance',
            resolution: '1080p',
            duration: 5,
            references: [{ type: 'image', asset: imgAsset }],
          },
        }),
        { executableRouteIds: [hhRoute.id] },
      ).reservationMicros,
    ).toBe(900_000);

    // fal Seedream 5.5: 2K = $0.0525 (+ $0.012/input image on edit)
    const sdRoute = catalog.routes.find((r) => r.id === 'fal-undisclosed/bytedance-seedream-5.5')!;
    expect(
      quote(
        parseGenerationRequest({
          modelId: 'bytedance/seedream-5.5',
          operation: 'image-edit',
          routeId: sdRoute.id,
          billing: 'managed',
          input: {
            prompt: 'Enhance',
            resolution: '2K',
            references: [{ type: 'image', asset: imgAsset }],
          },
        }),
        { executableRouteIds: [sdRoute.id] },
      ).reservationMicros,
    ).toBe(64_500);

    // fal FLUX 3 Image: exact flat per-image tier pricing ($0.041–$0.607)
    const fluxImgRoute = catalog.routes.find((r) => r.id === 'fal-undisclosed/bfl-flux-3-image')!;
    expect(
      quote(
        parseGenerationRequest({
          modelId: 'bfl/flux-3-image',
          operation: 'text-to-image',
          routeId: fluxImgRoute.id,
          billing: 'managed',
          input: { prompt: 'Studio glass', resolution: '2K' },
        }),
        { executableRouteIds: [fluxImgRoute.id] },
      ).reservationMicros,
    ).toBe(100_000);

    // fal FLUX 3 Max Video: 4K = $0.80/s (5s = $4.00)
    const fluxMaxRoute = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/fal-flux-3-max-video',
    )!;
    expect(
      quote(
        parseGenerationRequest({
          modelId: 'fal/flux-3-max-video',
          operation: 'text-to-video',
          routeId: fluxMaxRoute.id,
          billing: 'managed',
          input: { prompt: 'Ocean', resolution: '4K', duration: 5 },
        }),
        { executableRouteIds: [fluxMaxRoute.id] },
      ).reservationMicros,
    ).toBe(4_000_000);

    // fal FLUX 3 Video extend: 720p = $0.41/s, 1080p = $0.53/s; edit = $0.03/s
    const fluxVidRoute = catalog.routes.find((r) => r.id === 'fal-undisclosed/bfl-flux-3-video')!;
    expect(
      quote(
        parseGenerationRequest({
          modelId: 'bfl/flux-3-video',
          operation: 'video-extend',
          routeId: fluxVidRoute.id,
          billing: 'managed',
          input: { prompt: 'Continue', resolution: '1080p', duration: 5, sourceVideo: vidAsset },
        }),
        { executableRouteIds: [fluxVidRoute.id] },
      ).reservationMicros,
    ).toBe(2_650_000);
    expect(
      quote(
        parseGenerationRequest({
          modelId: 'bfl/flux-3-video',
          operation: 'video-edit',
          routeId: fluxVidRoute.id,
          billing: 'managed',
          input: { prompt: 'Recolor', sourceVideo: vidAsset },
        }),
        { executableRouteIds: [fluxVidRoute.id], inputMedia: { sourceVideoDurationSeconds: 5 } },
      ).reservationMicros,
    ).toBe(180_000);

    // fal Grok Imagine Image 2.0: 1K exact fixed tariff ($0.04), 1.5K conservative 2K managed ceiling ($0.06)
    const falGrokRoute = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/xai-grok-imagine-image-2.0',
    )!;
    const grok15kReq = parseGenerationRequest({
      modelId: 'xai/grok-imagine-image-2.0',
      operation: 'text-to-image',
      routeId: falGrokRoute.id,
      billing: 'managed',
      input: { prompt: 'Desert light', resolution: '1.5K' },
    });
    expect(quote(grok15kReq, { executableRouteIds: [falGrokRoute.id] }).reservationMicros).toBe(
      60_000,
    );
    expect(publishedTariffQuote(falGrokRoute, grok15kReq)).toBeNull();

    // Replicate Wan 3.0 updated published rates AND executable managed quotes ($0.05/$0.10/$0.20)
    const repWan = catalog.routes.find((r) => r.id === 'replicate-undisclosed/alibaba-wan-3.0')!;
    expect(repWan.publishedPricing?.outputRates?.map((r) => [r.resolution, r.usdMicros])).toEqual([
      ['480p', 50_000],
      ['720p', 100_000],
      ['1080p', 200_000],
    ]);
    for (const [resolution, expectedMicros] of [
      ['480p', 250_000],
      ['720p', 500_000],
      ['1080p', 1_000_000],
    ] as const) {
      expect(
        quote(
          parseGenerationRequest({
            modelId: 'alibaba/wan-3.0',
            operation: 'text-to-video',
            routeId: repWan.id,
            billing: 'managed',
            input: { prompt: 'Bamboo forest in mist', resolution, duration: 5 },
          }),
          { executableRouteIds: [repWan.id] },
        ).reservationMicros,
      ).toBe(expectedMicros);
    }

    // bria/remove-background strictly rejects prompts at parseGenerationRequest, so $0.018 no-prompt rate always holds
    expect(() =>
      parseGenerationRequest({
        modelId: 'bria/remove-background',
        operation: 'background-remove',
        routeId: 'fal-undisclosed/bria-remove-background',
        billing: 'managed',
        input: { prompt: 'Remove background', references: [{ type: 'image', asset: imgAsset }] },
      }),
    ).toThrow(/input\.prompt: prompt is not a supported argument/i);
  });

  it('enforces row boundaries, unit/denomination normalization, BFL video-edit, shared-URL ops, hybrid op overrides, concurrency and deadlines', async () => {
    // 1. Invalid concurrency and deadlineMs rejected at API boundary
    await expect(auditCatalogPricing({ providers: ['kling'], concurrency: 0 })).rejects.toThrow(
      /concurrency/i,
    );
    await expect(auditCatalogPricing({ providers: ['kling'], deadlineMs: 0 })).rejects.toThrow(
      /deadlineMs/i,
    );

    // 2. Audit deadline aborts slow fetches and records fetch-error without hanging
    const klingRoutes = catalog.routes.filter(
      (r) => r.deploymentId === 'kling-ap-southeast-1' && r.modelId !== 'kling/kling-image-4.0',
    );
    const deadlineReport = await auditCatalogPricing({
      catalog: { ...catalog, routes: klingRoutes },
      providers: ['kling'],
      deadlineMs: 25,
      fetchImpl: async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
        }),
    });
    expect(deadlineReport.summary.fetchErrors).toBe(1);
    expect(deadlineReport.sources[0]?.error).toMatch(/deadline exceeded/i);

    // 3. Pika fixed output prices normalize by unit.quantity and ignore unsupported output units
    const pikaScaled = extractPikaCatalogPricing({
      apis: [
        {
          api_id: 'alibaba/happywan/text-to-video',
          display_pricing: {
            components: [
              {
                role: 'output',
                unit: { type: 'output_second', quantity: 2 },
                price_tiers: [{ spec: { resolution: '480p' }, micro_usd: 50_000 }],
              },
              {
                role: 'output',
                unit: { type: 'output_frame_1080p', quantity: 1000 },
                price_tiers: [{ spec: { resolution: '1080p' }, micro_usd: 200_000 }],
              },
            ],
          },
        },
      ],
    });
    expect(pikaScaled.get('alibaba/happywan/text-to-video')?.resolutionRatesMicros).toEqual({
      '480p': 25_000,
    });

    // 4. BytePlus column/tier boundaries prevent sibling-column or sibling-tier prices in the same row from masking drift
    const bpRoute = catalog.routes.find(
      (r) => r.id === 'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5',
    )!;
    const bpDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [bpRoute] },
      providers: ['byteplus'],
      fetchImpl: async () =>
        new Response(
          '## Image generation models\n' +
            '|Model ID |Input image |Output image |\n' +
            '|---|---|---|\n' +
            '|`dola-seedream-5-5-261028` |$0.035 |* 921,600 ≤ P ≤ 1536² × 1.05²: $0.020<br>* 1536² × 1.05² < P ≤ 2048² × 1.05²: $0.040<br>* 2048² × 1.05² < P ≤ 2880²: $0.079 |\n' +
            '|`seedream-5-0-lite-260128` |Free |$0.035 |\n',
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(bpDrift.summary.driftedRoutes).toBe(1);
    expect(bpDrift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        tier: '2k',
        catalogValue: '$0.035',
        liveValue: '$0.04',
      }),
    );
    expect(bpDrift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        tier: 'input-image surcharge',
        catalogValue: '$0.008',
        liveValue: '$0.035',
      }),
    );

    // 5. Google per-1,000-token cell normalizes to $1500/1M (drift), and missing denomination fails closed
    const googleRoute = catalog.routes.find(
      (r) => r.id === 'google-undisclosed/google-gemini-omni-1.2-flash',
    )!;
    const googlePer1k = await auditCatalogPricing({
      catalog: { ...catalog, routes: [googleRoute] },
      providers: ['google'],
      fetchImpl: async () =>
        new Response(
          '## Gemini Omni 1.2 Flash {#gemini-omni-1.2-flash}\n' +
            '<table><tr><th>Feature</th><th>Free Tier</th><th>Paid Tier, per 1M tokens in USD</th></tr>' +
            '<tr><td>Input price</td><td>Free</td><td>$1.50 per 1,000 tokens</td></tr>' +
            '<tr><td>Output price</td><td>Free</td><td>$9.00 (text) $12.00 (video)</td></tr></table>\n',
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        ),
    });
    expect(googlePer1k.summary.driftedRoutes).toBe(1);
    expect(googlePer1k.findings).toContainEqual(
      expect.objectContaining({
        kind: 'token-rate-drift',
        tier: 'input',
        catalogValue: '$1.5/1M',
        liveValue: '$1500/1M',
      }),
    );

    const googleMissingDenom = await auditCatalogPricing({
      catalog: { ...catalog, routes: [googleRoute] },
      providers: ['google'],
      fetchImpl: async () =>
        new Response(
          '## Gemini Omni 1.2 Flash {#gemini-omni-1.2-flash}\n' +
            '<table><tr><th>Feature</th><th>Free Tier</th><th>Paid Tier</th></tr>' +
            '<tr><td>Input price</td><td>Free</td><td>$1.50</td></tr>' +
            '<tr><td>Output price</td><td>Free</td><td>$9.00 (text) $12.00 (video)</td></tr></table>\n',
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        ),
    });
    expect(googleMissingDenom.summary.errorRoutes).toBe(1);
    expect(googleMissingDenom.findings).toContainEqual(
      expect.objectContaining({ kind: 'parse-error', tier: 'input', liveValue: '(missing)' }),
    );

    // 6. BFL video-edit drift is detected alongside text-to-video and video-extend
    const bflVideo = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-video')!;
    const bflEditDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [bflVideo] },
      providers: ['bfl'],
      fetchImpl: async () =>
        new Response(
          '<h3>FLUX 3 Video</h3><dl>' +
            '<dt>Text / Image → Video, HD</dt><dd>$0.15 /s</dd>' +
            '<dt>Text / Image → Video, FHD</dt><dd>$0.24 /s</dd>' +
            '<dt>Text / Image → Video, QHD (2K)</dt><dd>$0.28 /s</dd>' +
            '<dt>Text / Image → Video, UHD (4K)</dt><dd>$0.41 /s</dd>' +
            '<dt>Video → Video, HD</dt><dd>$0.21 /s</dd>' +
            '<dt>Video → Video, FHD</dt><dd>$0.27 /s</dd>' +
            '<dt>Video → Video, QHD (2K)</dt><dd>$0.31 /s</dd>' +
            '<dt>Video → Video, UHD (4K)</dt><dd>$0.45 /s</dd>' +
            '</dl><h3>FLUX Video Edit</h3><dl><dt>Fast</dt><dd>$0.05 /s</dd></dl>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(bflEditDrift.summary.driftedRoutes).toBe(1);
    expect(bflEditDrift.findings).toContainEqual(
      expect.objectContaining({
        operation: 'video-edit',
        kind: 'rate-drift',
        catalogValue: '$0.03',
        liveValue: '$0.05',
      }),
    );

    // 7. Replicate criteria-free input metric never acts as flat output price
    const repInputHtml = `<script type="application/json">${JSON.stringify({
      billingConfig: {
        current_tiers: [
          {
            criteria: [],
            prices: [{ metric: 'video_input_duration_seconds', price: '$0.05' }],
          },
        ],
      },
    })}</script>`;
    const repInputParsed = extractReplicateModelPricing(repInputHtml);
    expect(repInputParsed.flatPriceMicros).toBeNull();
    const repWan = catalog.routes.find((r) => r.id === 'replicate-undisclosed/alibaba-wan-3.0')!;
    const repInputAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [repWan] },
      providers: ['replicate'],
      fetchImpl: async () =>
        new Response(repInputHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    expect(repInputAudit.summary.errorRoutes).toBe(1);
    expect(repInputAudit.summary.verifiedRoutes).toBe(0);

    // 8. fal flat billing_unit mismatch (seconds on an image route) fails as missing evidence
    const falBria = catalog.routes.find((r) => r.id === 'fal-undisclosed/bria-remove-background')!;
    const falUnitMismatch = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falBria] },
      providers: ['fal'],
      fetchImpl: async () => {
        const rsc = JSON.stringify({
          pricingInfoOverride: null,
          publicEndpointBilling: { price: 0.018, billing_unit: 'seconds' },
          deprecated: false,
          removed: false,
          endpointMessages: [],
        });
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falUnitMismatch.summary.errorRoutes).toBe(1);
    expect(falUnitMismatch.summary.verifiedRoutes).toBe(0);

    // 9. Shared upstream URL compares EVERY mapped operation without dropping the second operation
    const sharedFalRoute = {
      ...falBria,
      id: 'fal-undisclosed/test-shared-url',
      operations: ['text-to-image' as const, 'image-edit' as const],
      upstreamEndpoints: {
        'text-to-image': 'test/shared-image',
        'image-edit': 'test/shared-image',
      },
      rates: [],
      publishedPricing: {
        ...falBria.publishedPricing!,
        outputRates: [{ resolution: '', unit: 'image' as const, usdMicros: 40_000 }],
      },
      operationCapabilities: {
        'image-edit': {
          publishedPricing: {
            ...falBria.publishedPricing!,
            outputRates: [{ resolution: '', unit: 'image' as const, usdMicros: 60_000 }],
          },
        },
      },
    };
    const sharedFetchUrls: string[] = [];
    const sharedAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [sharedFalRoute] },
      providers: ['fal'],
      fetchImpl: async (u) => {
        sharedFetchUrls.push(String(u));
        const rsc = JSON.stringify({
          pricingInfoOverride: null,
          publicEndpointBilling: { price: 0.04, billing_unit: 'images' },
          deprecated: false,
          removed: false,
          endpointMessages: [],
        });
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(sharedFetchUrls).toEqual(['https://fal.ai/models/test/shared-image']);
    expect(sharedAudit.summary.driftedRoutes).toBe(1);
    expect(sharedAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'rate-drift',
        catalogValue: '$0.06',
        liveValue: '$0.04',
      }),
    );

    // 10. Hybrid fal route operation override requires its own endpoint to verify its token surcharge
    const falOmni = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/google-gemini-omni-1.2-flash',
    )!;
    const hybridOverrideRoute = {
      ...falOmni,
      id: 'fal-undisclosed/test-hybrid-override',
      upstreamEndpoints: {
        'text-to-video': 'test/hybrid-t2v',
        'video-edit': 'test/hybrid-edit',
      },
      operationCapabilities: {
        'video-edit': {
          publishedPricing: {
            ...falOmni.publishedPricing!,
            summary: 'Output video: $0.0819 / second at 720p, plus $2.00 / 1M input tokens.',
            outputRates: [
              { resolution: '720p', unit: 'output-second' as const, usdMicros: 81_900 },
            ],
          },
        },
      },
    };
    const hybridOverrideAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [hybridOverrideRoute] },
      providers: ['fal'],
      fetchImpl: async (u) => {
        const isEdit = String(u).endsWith('/hybrid-edit');
        const ov = isEdit
          ? 'For 720p, $0.0819/second.'
          : 'For 360p, $0.0273/second. For 720p, $0.0819/second. For 1080p, $0.1229/second. For 4K, $0.2457/second. Input tokens cost $1.50 per 1M input tokens.';
        const rsc = JSON.stringify({
          pricingInfoOverride: ov,
          deprecated: false,
          removed: false,
          endpointMessages: [],
        });
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(hybridOverrideAudit.summary.errorRoutes).toBe(1);
    expect(hybridOverrideAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'video-edit',
        kind: 'parse-error',
        tier: 'input',
        liveValue: '(missing)',
      }),
    );

    // 11. Replicate conditional video-input tiers are audited separately (drift and missing tiers caught)
    const repSeedance25 = catalog.routes.find(
      (r) => r.id === 'replicate-undisclosed/bytedance-seedance-2.5',
    )!;
    const repVideoInDriftHtml = `<script type="application/json">${JSON.stringify({
      billingConfig: {
        current_tiers: [
          {
            criteria: [
              { title: 'model variant', value: 'non_video_in' },
              { title: 'target resolution', value: '480p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.1028' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'non_video_in' },
              { title: 'target resolution', value: '720p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.2312' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'video_in' },
              { title: 'target resolution', value: '480p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$4.304' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'video_in' },
              { title: 'target resolution', value: '720p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$9.676' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'video_in' },
              { title: 'target resolution', value: '4k' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$4.60' }],
          },
        ],
      },
    })}</script>`;
    const repVideoInDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [repSeedance25] },
      providers: ['replicate'],
      fetchImpl: async () =>
        new Response(repVideoInDriftHtml, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    expect(repVideoInDrift.summary.driftedRoutes).toBe(1);
    expect(repVideoInDrift.summary.driftCount).toBe(2);
    expect(repVideoInDrift.routes[0]?.checkedRates).toBe(5);
    expect(repVideoInDrift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        tier: '480p (video input)',
        catalogValue: '$0.4304',
        liveValue: '$4.304',
      }),
    );
    expect(repVideoInDrift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        tier: '720p (video input)',
        catalogValue: '$0.9676',
        liveValue: '$9.676',
      }),
    );

    const repVideoInMissingHtml = `<script type="application/json">${JSON.stringify({
      billingConfig: {
        current_tiers: [
          {
            criteria: [
              { title: 'model variant', value: 'non_video_in' },
              { title: 'target resolution', value: '480p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.1028' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'non_video_in' },
              { title: 'target resolution', value: '720p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.2312' }],
          },
        ],
      },
    })}</script>`;
    const repVideoInMissing = await auditCatalogPricing({
      catalog: { ...catalog, routes: [repSeedance25] },
      providers: ['replicate'],
      fetchImpl: async () =>
        new Response(repVideoInMissingHtml, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    expect(repVideoInMissing.summary.errorRoutes).toBe(1);
    expect(repVideoInMissing.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
        tier: '480p (video input)',
        liveValue: '(missing)',
      }),
    );

    // 12. fal image-edit input-image surcharge drift and missing surcharge are caught independently
    const falSeedream55 = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/bytedance-seedream-5.5',
    )!;
    const falSurchargeDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falSeedream55] },
      providers: ['fal'],
      fetchImpl: async (u) => {
        const isEdit = String(u).endsWith('/edit');
        const ov = isEdit
          ? 'Output image costs $0.03 at 1K, $0.03 at 1.5K, $0.0525 at 2K, plus $0.12 per input image.'
          : 'Output image costs $0.03 at 1K, $0.03 at 1.5K, $0.0525 at 2K.';
        const rsc = JSON.stringify({
          pricingInfoOverride: ov,
          deprecated: false,
          removed: false,
          endpointMessages: [],
        });
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falSurchargeDrift.summary.driftedRoutes).toBe(1);
    expect(falSurchargeDrift.routes[0]?.checkedRates).toBe(7);
    expect(falSurchargeDrift.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'rate-drift',
        tier: 'input-image surcharge',
        catalogValue: '$0.012',
        liveValue: '$0.12',
      }),
    );

    const falSurchargeMissing = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falSeedream55] },
      providers: ['fal'],
      fetchImpl: async () => {
        const ov = 'Output image costs $0.03 at 1K, $0.03 at 1.5K, $0.0525 at 2K.';
        const rsc = JSON.stringify({
          pricingInfoOverride: ov,
          deprecated: false,
          removed: false,
          endpointMessages: [],
        });
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falSurchargeMissing.summary.errorRoutes).toBe(1);
    expect(falSurchargeMissing.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'parse-error',
        tier: 'input-image surcharge',
        liveValue: '(missing)',
      }),
    );

    // 13. Pika Seedance shared 480p/720p video-input price expands to BOTH 480p and 720p components
    const pikaSeedance20 = catalog.routes.find(
      (r) => r.id === 'pika-undisclosed/bytedance-seedance-2.0',
    )!;
    const pika720WithVideoDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [pikaSeedance20] },
      providers: ['pika'],
      fetchImpl: async () =>
        Response.json({
          apis: [
            {
              api_id: pikaSeedance20.upstreamEndpoints!['text-to-video'],
              display_pricing: {
                components: [
                  {
                    role: 'output',
                    name: 'video_output',
                    unit: { type: 'video_output_token', quantity: 1_000_000 },
                    price_tiers: [
                      { spec: { resolution: '480p' }, micro_usd: 7_000_000 },
                      { spec: { resolution: '720p' }, micro_usd: 7_000_000 },
                      { spec: { resolution: '1080p' }, micro_usd: 7_700_000 },
                      { spec: { resolution: '4k' }, micro_usd: 4_000_000 },
                    ],
                  },
                ],
              },
            },
            {
              api_id: pikaSeedance20.upstreamEndpoints!['image-to-video'],
              display_pricing: {
                components: [
                  {
                    role: 'output',
                    name: 'video_output',
                    unit: { type: 'video_output_token', quantity: 1_000_000 },
                    price_tiers: [
                      { spec: { resolution: '480p' }, micro_usd: 7_000_000 },
                      { spec: { resolution: '720p' }, micro_usd: 7_000_000 },
                      { spec: { resolution: '1080p' }, micro_usd: 7_700_000 },
                      { spec: { resolution: '4k' }, micro_usd: 4_000_000 },
                    ],
                  },
                ],
              },
            },
            {
              api_id: pikaSeedance20.upstreamEndpoints!['reference-to-video'],
              display_pricing: {
                components: [
                  {
                    role: 'output',
                    name: 'video_output',
                    unit: { type: 'video_output_token', quantity: 1_000_000 },
                    price_tiers: [
                      {
                        spec: { resolution: '480p', variant: 'no-video-input' },
                        micro_usd: 7_000_000,
                      },
                      {
                        spec: { resolution: '720p', variant: 'no-video-input' },
                        micro_usd: 7_000_000,
                      },
                      {
                        spec: { resolution: '1080p', variant: 'no-video-input' },
                        micro_usd: 7_700_000,
                      },
                      {
                        spec: { resolution: '4k', variant: 'no-video-input' },
                        micro_usd: 4_000_000,
                      },
                      {
                        spec: { resolution: '480p', variant: 'with-video-input' },
                        micro_usd: 4_300_000,
                      },
                      {
                        spec: { resolution: '720p', variant: 'with-video-input' },
                        micro_usd: 43_000_000,
                      },
                      {
                        spec: { resolution: '1080p', variant: 'with-video-input' },
                        micro_usd: 4_700_000,
                      },
                      {
                        spec: { resolution: '4k', variant: 'with-video-input' },
                        micro_usd: 2_400_000,
                      },
                    ],
                  },
                ],
              },
            },
          ],
        }),
    });
    expect(pika720WithVideoDrift.summary.driftedRoutes).toBe(1);
    expect(pika720WithVideoDrift.findings).toContainEqual(
      expect.objectContaining({
        operation: 'reference-to-video',
        kind: 'token-rate-drift',
        tier: '720p (with video input)',
        catalogValue: '$4.3/1M',
        liveValue: '$43/1M',
      }),
    );

    // 14. fal Kling combined video-edit compares strictly by resolution key (swapped 720p/1080p rates caught)
    const falKling4 = catalog.routes.find((r) => r.id === 'fal-undisclosed/kling-kling-4.0')!;
    const falKlingSwapped = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falKling4] },
      providers: ['fal'],
      fetchImpl: async (u) => {
        const isEdit = String(u).includes('/video-edit') || String(u).includes('/edit');
        const ov = isEdit
          ? 'Billable seconds equal the input plus output duration. Video costs **$0.141** per second at **720p** and **$0.094** per second at **1080p**.'
          : 'Video costs **$0.157** per second at **720p** and **$0.235** per second at **1080p**.';
        const rsc = JSON.stringify({
          pricingInfoOverride: ov,
          deprecated: false,
          removed: false,
          endpointMessages: [],
        });
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(falKlingSwapped.summary.driftedRoutes).toBe(1);
    expect(falKlingSwapped.findings).toContainEqual(
      expect.objectContaining({
        operation: 'video-edit',
        kind: 'rate-drift',
        tier: '720p (video input)',
        catalogValue: '$0.094',
        liveValue: '$0.141',
      }),
    );
    expect(falKlingSwapped.findings).toContainEqual(
      expect.objectContaining({
        operation: 'video-edit',
        kind: 'rate-drift',
        tier: '1080p (video input)',
        catalogValue: '$0.141',
        liveValue: '$0.094',
      }),
    );

    // 15. Pika billing unit preserved through comparison (per-request rejected against output-second)
    //     and hybrid fixed+token Pika endpoints check tokens independently of matching fixed rates
    const pikaHappyWan = catalog.routes.find((r) => r.id === 'pika-undisclosed/alibaba-happy-wan')!;
    const pikaUnitMismatch = await auditCatalogPricing({
      catalog: { ...catalog, routes: [pikaHappyWan] },
      providers: ['pika'],
      fetchImpl: async () =>
        Response.json({
          apis: Object.values(pikaHappyWan.upstreamEndpoints!).map((api_id) => ({
            api_id,
            display_pricing: {
              components: [
                {
                  role: 'output',
                  unit: { type: 'request', quantity: 2 },
                  price_tiers: [
                    { spec: { resolution: '480p' }, micro_usd: 100_000 },
                    { spec: { resolution: '720p' }, micro_usd: 200_000 },
                    { spec: { resolution: '1080p' }, micro_usd: 400_000 },
                  ],
                },
              ],
            },
          })),
        }),
    });
    expect(pikaUnitMismatch.summary.errorRoutes).toBe(1);
    expect(pikaUnitMismatch.findings).toContainEqual(
      expect.objectContaining({ kind: 'parse-error', tier: '480p', liveValue: '(missing)' }),
    );

    const pikaSeedream = catalog.routes.find(
      (r) => r.id === 'pika-undisclosed/bytedance-seedream-5.0-pro',
    )!;
    const hybridPikaRoute = {
      ...pikaSeedream,
      id: 'pika-undisclosed/test-hybrid-fixed-token',
      operations: ['image-edit' as const],
      upstreamEndpoints: { 'image-edit': 'test/hybrid-edit' },
      operationCapabilities: {
        'image-edit': {
          publishedPricing: {
            ...pikaSeedream.publishedPricing!,
            summary:
              '$0.03825 / output image at 1K; $0.0765 at 2K (+$0.00255 / input image on edit); plus $1.50 per 1M input tokens.',
          },
        },
      },
    };
    const hybridPikaTokenDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [hybridPikaRoute] },
      providers: ['pika'],
      fetchImpl: async () =>
        Response.json({
          apis: [
            {
              api_id: 'test/hybrid-edit',
              display_pricing: {
                components: [
                  {
                    role: 'output',
                    unit: { type: 'image', quantity: 1 },
                    price_tiers: [
                      { spec: { resolution: '1k' }, micro_usd: 38_250 },
                      { spec: { resolution: '1.5k' }, micro_usd: 38_250 },
                      { spec: { resolution: '2k' }, micro_usd: 76_500 },
                    ],
                  },
                  {
                    role: 'input',
                    unit: { type: 'input_image', quantity: 1 },
                    price_tiers: [{ micro_usd: 2_550 }],
                  },
                  {
                    role: 'input',
                    unit: { type: 'input_token', quantity: 1_000_000 },
                    price_tiers: [{ micro_usd: 3_000_000 }],
                  },
                ],
              },
            },
          ],
        }),
    });
    expect(hybridPikaTokenDrift.summary.driftedRoutes).toBe(1);
    expect(hybridPikaTokenDrift.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'token-rate-drift',
        tier: 'input',
        catalogValue: '$1.5/1M',
        liveValue: '$3/1M',
      }),
    );

    // 16. Replicate negative video-input criteria, tier metric enforcement, operation overrides, and order-independent flat selection
    const repMetricMismatchHtml = `<script type="application/json">${JSON.stringify({
      billingConfig: {
        current_tiers: [
          {
            criteria: [
              { title: 'model variant', value: 'non_video_in' },
              { title: 'video input', value: 'without-video-input' },
              { title: 'target resolution', value: '480p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.1028' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'non_video_in' },
              { title: 'target resolution', value: '720p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.2312' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'video_in' },
              { title: 'target resolution', value: '480p' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$0.4304' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'video_in' },
              { title: 'target resolution', value: '720p' },
            ],
            prices: [{ metric: 'output_count', price: '$0.9676' }],
          },
          {
            criteria: [
              { title: 'model variant', value: 'video_in' },
              { title: 'target resolution', value: '4k' },
            ],
            prices: [{ metric: 'video_output_duration_seconds', price: '$4.60' }],
          },
        ],
      },
    })}</script>`;
    const repMetricMismatch = await auditCatalogPricing({
      catalog: { ...catalog, routes: [repSeedance25] },
      providers: ['replicate'],
      fetchImpl: async () =>
        new Response(repMetricMismatchHtml, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    expect(repMetricMismatch.summary.errorRoutes).toBe(1);
    expect(repMetricMismatch.findings).toEqual([
      expect.objectContaining({
        kind: 'parse-error',
        tier: '720p (video input)',
        liveValue: '(missing)',
      }),
    ]);

    const repQwenImg = catalog.routes.find(
      (r) => r.id === 'replicate-undisclosed/alibaba-qwen-image-3.0-pro',
    )!;
    const sharedRepOpRoute = {
      ...repQwenImg,
      id: 'replicate-undisclosed/test-shared-op-override',
      operations: ['text-to-image' as const, 'image-edit' as const],
      upstreamEndpoints: {
        'text-to-image': 'test/shared-rep',
        'image-edit': 'test/shared-rep',
      },
      rates: [],
      publishedPricing: {
        ...repQwenImg.publishedPricing!,
        outputRates: [{ resolution: '1K', unit: 'image' as const, usdMicros: 40_000 }],
      },
      operationCapabilities: {
        'image-edit': {
          publishedPricing: {
            ...repQwenImg.publishedPricing!,
            outputRates: [{ resolution: '1K', unit: 'image' as const, usdMicros: 60_000 }],
          },
        },
      },
    };
    const repFlatOrderHtml = `<script type="application/json">${JSON.stringify({
      billingConfig: {
        current_tiers: [
          { criteria: [], prices: [{ metric: 'video_output_duration_seconds', price: '$0.99' }] },
          { criteria: [], prices: [{ metric: 'image_output_count', price: '$0.04' }] },
        ],
      },
    })}</script>`;
    const repSharedOpAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [sharedRepOpRoute] },
      providers: ['replicate'],
      fetchImpl: async () =>
        new Response(repFlatOrderHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    expect(repSharedOpAudit.summary.driftedRoutes).toBe(1);
    expect(repSharedOpAudit.findings).toEqual([
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'rate-drift',
        catalogValue: '$0.06',
        liveValue: '$0.04',
      }),
    ]);

    // 17. CLI report path check rejects symlinks and hardlinks pointing to the same file
    const tempDir = await mkdtemp(join(tmpdir(), 'opengen-audit-paths-'));
    try {
      const jsonFile = join(tempDir, 'audit.json');
      const symMd = join(tempDir, 'audit-sym.md');
      const hardMd = join(tempDir, 'audit-hard.md');
      const distinctMd = join(tempDir, 'distinct.md');
      await writeFile(jsonFile, '{}', 'utf8');
      await symlink(jsonFile, symMd);
      await link(jsonFile, hardMd);
      await expect(assertDistinctReportPaths(jsonFile, symMd)).rejects.toThrow(/same file/i);
      await expect(assertDistinctReportPaths(jsonFile, hardMd)).rejects.toThrow(/same file/i);
      await expect(assertDistinctReportPaths(jsonFile, distinctMd)).resolves.toBeUndefined();
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }

    // 18. xAI input-video and input-image surcharges are audited independently alongside output rates
    const xaiVideoEdit = catalog.routes.find(
      (r) => r.id === 'xai-undisclosed/xai-grok-imagine-video',
    )!;
    const xaiInputDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [xaiVideoEdit] },
      providers: ['xai'],
      fetchImpl: async () =>
        new Response(
          '<table>' +
            '<tr><td>grok-imagine-video</td><td>$0.99 / sec $0.002 / img</td><td>480p</td><td>$0.05 / sec</td></tr>' +
            '<tr><td>720p</td><td>$0.07 / sec</td></tr>' +
            '</table>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(xaiInputDrift.summary.driftedRoutes).toBe(1);
    expect(xaiInputDrift.routes[0]?.checkedRates).toBe(4);
    expect(xaiInputDrift.findings).toEqual([
      expect.objectContaining({
        kind: 'rate-drift',
        tier: 'input-video surcharge',
        catalogValue: '$0.01',
        liveValue: '$0.99',
      }),
    ]);

    const xaiInputMissing = await auditCatalogPricing({
      catalog: { ...catalog, routes: [xaiVideoEdit] },
      providers: ['xai'],
      fetchImpl: async () =>
        new Response(
          '<table>' +
            '<tr><td>grok-imagine-video</td><td>480p</td><td>$0.05 / sec</td></tr>' +
            '<tr><td>720p</td><td>$0.07 / sec</td></tr>' +
            '</table>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(xaiInputMissing.summary.errorRoutes).toBe(1);
    expect(xaiInputMissing.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
        tier: 'input-video surcharge',
        liveValue: '(missing)',
      }),
    );

    // 19. Atlas Cloud RSC catalog parser extracts fixed, quality-tiered, Seedance 2.x token, GPT Image discount, and MiniMax H3 Image hybrid tiers, and flags drift
    const atlasFixtureModels = [
      {
        id: 'black-forest-labs/flux-3/text-to-image',
        pricing: {
          resolutions: [
            { resolution: '768sq', image: 0.02255 },
            { resolution: '1k', image: 0.0275 },
            { resolution: '2k', image: 0.1111 },
            { resolution: '4k', image: 0.4411 },
          ],
        },
      },
      {
        id: 'black-forest-labs/flux-3/edit',
        pricing: {
          resolutions: [
            { resolution: '768sq', image: 0.02255 },
            { resolution: '1k', image: 0.0275 },
            { resolution: '2k', image: 0.1111 },
            { resolution: '4k', image: 0.4411 },
          ],
        },
      },
      {
        id: 'xai/grok-imagine-image-2.0/text-to-image',
        price_rows: [
          { row_id: 'tier-low-1k', billing_unit: '/image', our_price: 0.04 },
          { row_id: 'tier-low-2k', billing_unit: '/image', our_price: 0.06 },
          { row_id: 'tier-medium-1k', billing_unit: '/image', our_price: 0.06 },
          { row_id: 'tier-medium-2k', billing_unit: '/image', our_price: 0.08 },
        ],
      },
      {
        id: 'openai/gpt-image-2.5-flare/text-to-image',
        price_rows: [
          {
            row_id: 'low-1024x1024',
            billing_unit: '/image',
            our_price: 0.003835,
            official_price: 0.0059,
          },
        ],
      },
      {
        id: 'bytedance/seedance-2.5/text-to-video',
        price_rows: [
          { row_id: 'video-tokens-with-video', billing_unit: '/1m tokens', our_price: 7.8 },
        ],
      },
    ];
    const rscPayload = JSON.stringify({ models: atlasFixtureModels });
    const atlasHtml = `<html><script>self.__next_f.push([1,${JSON.stringify(rscPayload)}])</script></html>`;
    const parsedAtlas = extractAtlasCloudCatalogPricing(atlasHtml);
    expect(
      parsedAtlas.get('black-forest-labs/flux-3/text-to-image')?.resolutionRatesMicros,
    ).toEqual({
      '768sq': 22_550,
      '1k': 27_500,
      '2k': 111_100,
      '4k': 441_100,
    });
    expect(
      parsedAtlas.get('xai/grok-imagine-image-2.0/text-to-image')?.qualityResolutionRatesMicros,
    ).toEqual({
      '1k/low': 40_000,
      '2k/low': 60_000,
      '1k/medium': 60_000,
      '2k/medium': 80_000,
    });
    expect(parsedAtlas.get('openai/gpt-image-2.5-flare/text-to-image')?.discount).toBeCloseTo(
      0.65,
      4,
    );
    expect(
      parsedAtlas.get('bytedance/seedance-2.5/text-to-video')?.withVideoTokenRatePerMillionUsd,
    ).toBe(7.8);

    const atlasFlux = catalog.routes.find(
      (r) => r.id === 'atlascloud-undisclosed/bfl-flux-3-image',
    )!;
    const atlasClean = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasFlux] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(atlasHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    expect(atlasClean.summary.driftedRoutes).toBe(0);
    expect(atlasClean.summary.errorRoutes).toBe(0);
    expect(atlasClean.summary.verifiedRoutes).toBe(1);

    const driftedAtlasHtml = atlasHtml.replace('0.0275', '0.0399');
    const atlasDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasFlux] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(driftedAtlasHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    expect(atlasDrift.summary.driftedRoutes).toBe(1);
    expect(atlasDrift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        catalogValue: '$0.0275',
        liveValue: '$0.0399',
      }),
    );

    // 18. Atlas Cloud audit hardening: null rows, Grok low-2k preservation, GPT Image absolute rows,
    // Seedance no-video/I2V/missing token row, MiniMax H3 Image edit/missing token, runtime-only op, and unit mismatch
    // 18a. Malformed null elements in pricing.resolutions and price_rows do not abort extraction
    const malformedPayload = JSON.stringify({
      models: [
        {
          id: 'black-forest-labs/flux-3/text-to-image',
          pricing: { resolutions: [null, { resolution: '1k', image: '0.0275' }] },
          price_rows: [null, { row_id: 'tier-2k', billing_unit: '/pic', our_price: '0.1111' }],
        },
      ],
    });
    const parsedMalformed = extractAtlasCloudCatalogPricing(
      `<script>self.__next_f.push([1,${JSON.stringify(malformedPayload)}])</script>`,
    );
    expect(
      parsedMalformed.get('black-forest-labs/flux-3/text-to-image')?.resolutionRatesMicros,
    ).toEqual({ '1k': 27_500, '2k': 111_100 });

    // 18b. Grok Image 2.0 never overwrites tier-low-2k with tier-medium-1k
    const grokPricePayload = JSON.stringify({
      models: [
        {
          id: 'xai/grok-imagine-image-2.0/text-to-image',
          pricing: {
            resolutions: [
              { resolution: '1k', image: '0.06' },
              { resolution: '2k', image: '0.08' },
            ],
          },
          price_rows: [
            { row_id: 'tier-low-1k', billing_unit: '/pic', our_price: '0.04' },
            { row_id: 'tier-low-2k', billing_unit: '/pic', our_price: '0.07' },
            { row_id: 'tier-medium-1k', billing_unit: '/pic', our_price: '0.06' },
            { row_id: 'tier-medium-2k', billing_unit: '/pic', our_price: '0.08' },
          ],
        },
      ],
    });
    const parsedGrok = extractAtlasCloudCatalogPricing(
      `<script>self.__next_f.push([1,${JSON.stringify(grokPricePayload)}])</script>`,
    );
    expect(
      parsedGrok.get('xai/grok-imagine-image-2.0/text-to-image')?.resolutionRatesMicros['2k'],
    ).toBe(70_000);

    // 18c. GPT Image cannot verify from discount alone when absolute sample rows are missing or drifted
    const atlasGptFlare = catalog.routes.find(
      (r) => r.id === 'atlascloud-undisclosed/openai-gpt-image-2.5-flare',
    )!;
    const gptDiscountOnlyPayload = JSON.stringify({
      models: [
        {
          id: 'openai/gpt-image-2.5-flare/text-to-image',
          discount: 0.65,
          price_rows: [
            { row_id: 'low-1024x1024', billing_unit: '/image', our_price: '0.055822' },
            { row_id: 'medium-1024x1024', billing_unit: '/image', our_price: '0.086242' },
            { row_id: 'high-1024x1024', billing_unit: '/image', our_price: '0.188968' },
          ],
        },
        { id: 'openai/gpt-image-2.5-flare/edit', discount: 0.65, price_rows: [] },
      ],
    });
    const gptMissingAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasGptFlare] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(gptDiscountOnlyPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(gptMissingAudit.summary.errorRoutes).toBe(1);
    expect(gptMissingAudit.summary.verifiedRoutes).toBe(0);
    expect(gptMissingAudit.findings.filter((f) => f.operation === 'text-to-image')).toEqual([]);
    expect(gptMissingAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'parse-error',
        message: expect.stringMatching(/missing absolute sample price rows/i),
      }),
    );

    // 18d. Seedance 2.5 audits exact 1080p no-video tariff on I2V and fails closed when R2V token row is missing
    const atlasSeedance25 = catalog.routes.find(
      (r) => r.id === 'atlascloud-undisclosed/bytedance-seedance-2.5',
    )!;
    const seedanceDriftPayload = JSON.stringify({
      models: [
        {
          id: 'bytedance/seedance-2.5/text-to-video',
          price_rows: [
            { row_id: '480p', billing_unit: '/s (estimated)', our_price: '0.1309800375' },
            { row_id: '720p', billing_unit: '/s (estimated)', our_price: '0.2816775' },
            { row_id: '1080p', billing_unit: '/s (estimated)', our_price: '0.6971518125' },
          ],
        },
        {
          id: 'bytedance/seedance-2.5/image-to-video',
          price_rows: [
            { row_id: '480p', billing_unit: '/s (estimated)', our_price: '0.1309800375' },
            { row_id: '720p', billing_unit: '/s (estimated)', our_price: '0.2816775' },
            { row_id: '1080p', billing_unit: '/s (estimated)', our_price: '0.950000' },
          ],
        },
        {
          id: 'bytedance/seedance-2.5/reference-to-video',
          price_rows: [
            { row_id: '480p', billing_unit: '/s (estimated)', our_price: '0.1309800375' },
            { row_id: '720p', billing_unit: '/s (estimated)', our_price: '0.2816775' },
            { row_id: '1080p', billing_unit: '/s (estimated)', our_price: '0.6971518125' },
          ],
        },
      ],
    });
    const seedanceAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasSeedance25] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(seedanceDriftPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(seedanceAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-to-video',
        kind: 'token-rate-drift',
        tier: '1080p no-video tokens',
      }),
    );
    expect(seedanceAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'reference-to-video',
        kind: 'parse-error',
        message: expect.stringMatching(/video-tokens-with-video/i),
      }),
    );

    // Control: supplying valid video-tokens-with-video clears the R2V parse-error while I2V drift remains
    const seedanceWithTokenPayload = JSON.stringify({
      models: [
        ...JSON.parse(seedanceDriftPayload).models.slice(0, 2),
        {
          id: 'bytedance/seedance-2.5/reference-to-video',
          price_rows: [
            { row_id: '480p', billing_unit: '/s (estimated)', our_price: '0.1309800375' },
            { row_id: '720p', billing_unit: '/s (estimated)', our_price: '0.2816775' },
            { row_id: '1080p', billing_unit: '/s (estimated)', our_price: '0.6971518125' },
            {
              row_id: 'video-tokens-with-video',
              billing_unit: '/1M video tokens',
              our_price: '7.80',
            },
          ],
        },
      ],
    });
    const seedanceControlAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasSeedance25] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(seedanceWithTokenPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(
      seedanceControlAudit.findings.filter((f) => f.operation === 'reference-to-video'),
    ).toEqual([]);
    expect(seedanceControlAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-to-video',
        kind: 'token-rate-drift',
        tier: '1080p no-video tokens',
      }),
    );

    // 18e. MiniMax H3 Image audits edit base/extra-ref separately and reports missing text-input token row
    const atlasH3Image = catalog.routes.find(
      (r) => r.id === 'atlascloud-undisclosed/minimax-h3-image',
    )!;
    const h3EditDriftPayload = JSON.stringify({
      models: [
        {
          id: 'minimax/h3-image/text-to-image',
          price_rows: [
            { row_id: 'base-0', billing_unit: '/pic', our_price: '0.020997' },
            { row_id: 'base-1', billing_unit: '/pic', our_price: '0.003348' },
          ],
        },
        {
          id: 'minimax/h3-image/edit',
          price_rows: [
            { row_id: 'base-0', billing_unit: '/pic', our_price: '0.035000' },
            { row_id: 'base-1', billing_unit: '/pic', our_price: '0.003348' },
            { row_id: 'base-2', billing_unit: '/pic', our_price: '0.009000' },
            {
              row_id: 'token-3',
              model_label: 'Per 1M text input tokens (prompt)',
              billing_unit: '/1M tokens',
              our_price: '2.07',
            },
          ],
        },
      ],
    });
    const h3ImgAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasH3Image] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(h3EditDriftPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(h3ImgAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'text-to-image',
        kind: 'parse-error',
        message: expect.stringMatching(/text input token/i),
      }),
    );
    expect(h3ImgAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'rate-drift',
        tier: 'edit base (<=2K, 1 ref)',
      }),
    );
    expect(h3ImgAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'rate-drift',
        tier: 'edit extra-reference',
      }),
    );

    // 18f. Runtime-only edit endpoint on FLUX 3 Image must NOT report verified even when T2I matches
    const fluxRuntimeEditPayload = JSON.stringify({
      models: [
        {
          id: 'black-forest-labs/flux-3/text-to-image',
          price_rows: [
            { row_id: 'tier-768sq', billing_unit: '/pic', our_price: '0.02255' },
            { row_id: 'tier-1k', billing_unit: '/pic', our_price: '0.0275' },
            { row_id: 'tier-2k', billing_unit: '/pic', our_price: '0.1111' },
            { row_id: 'tier-4k', billing_unit: '/pic', our_price: '0.4411' },
          ],
        },
        {
          id: 'black-forest-labs/flux-3/edit',
          price_rows: [{ row_id: 'runtime', billing_unit: '/pic' }],
        },
      ],
    });
    const fluxRuntimeEditAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasFlux] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(fluxRuntimeEditPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(fluxRuntimeEditAudit.routes[0]?.status).not.toBe('verified');
    expect(fluxRuntimeEditAudit.findings).toContainEqual(
      expect.objectContaining({ operation: 'image-edit', kind: 'parse-error' }),
    );

    // 18g. Billing-unit mismatch: xAI TTS changing from $0.015/1k chars to $0.90/minute (both 15,000 micros) fails audit
    const atlasXaiTts = catalog.routes.find((r) => r.id === 'atlascloud-undisclosed/xai-grok-tts')!;
    const xaiUnitSwapPayload = JSON.stringify({
      models: [
        {
          id: 'xai/grok-tts/text-to-speech',
          price_rows: [{ row_id: 'base', billing_unit: '/minute', our_price: '0.90' }],
        },
      ],
    });
    const xaiUnitSwapAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasXaiTts] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(xaiUnitSwapPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(xaiUnitSwapAudit.routes[0]?.status).not.toBe('verified');
    expect(xaiUnitSwapAudit.summary.errorRoutes).toBe(1);

    // 18h. Unit hardening: /mp distinct from image, explicit unsupported /frame rejected,
    // null video falls back to image, minute normalized in resolutions & price_rows,
    // /1M characters rejected, malformed object fields skipped safely, exact-tier unit mismatch
    // not masked by flat `*`, MiniMax catalog-only tariff change triggers drift, and missing base-0
    // is not masked by pricing.resolutions 2k.
    const unitHardeningExtracted = extractAtlasCloudCatalogPricing(
      JSON.stringify([
        {
          id: 'test/unit-checks',
          discount: { toString: null },
          pricing: {
            resolutions: [
              { resolution: '2K', video: null, image: '0.06' },
              { resolution: '480p', video: '0.90', unit: '/minute' },
              { resolution: '720p', video: { toString: null } },
            ],
          },
          price_rows: [
            { row_id: 'tier-1k', billing_unit: '/mp', our_price: '0.0275' },
            { row_id: 'tier-4k', billing_unit: '/frame', our_price: '0.4411' },
            { row_id: '1080p', billing_unit: 'minute', our_price: '1.20' },
            { row_id: 'tier-2k', billing_unit: '/pic', our_price: { toString: null } },
            {
              row_id: 'video-tokens-with-video',
              billing_unit: '/1M characters',
              our_price: '7.812',
            },
          ],
        },
        {
          id: 'minimax/h3-image/text-to-image',
          price_rows: [
            {
              row_id: 'token-9',
              model_label: 'Per 1M image output tokens',
              billing_unit: '/1M tokens',
              our_price: '2.07',
            },
          ],
        },
      ]),
    );
    const unitCheck = unitHardeningExtracted.get('test/unit-checks')!;
    expect(unitCheck.discount).toBeNull();
    expect(unitCheck.resolutionRatesMicros['2k']).toBe(60_000);
    expect(unitCheck.resolutionUnits['2k']).toBe('image');
    expect(unitCheck.resolutionRatesMicros['480p']).toBe(15_000);
    expect(unitCheck.resolutionUnits['480p']).toBe('output-second');
    expect(unitCheck.resolutionRatesMicros['1080p']).toBe(20_000);
    expect(unitCheck.resolutionUnits['1080p']).toBe('output-second');
    expect(unitCheck.resolutionUnits['1k']).toBe('megapixel');
    expect(unitCheck.resolutionUnits['4k']).toBe('unsupported');
    expect(unitCheck.withVideoTokenRatePerMillionUsd).toBeNull();
    expect(
      unitHardeningExtracted.get('minimax/h3-image/text-to-image')?.textTokenRatePerMillionUsd,
    ).toBeNull();

    // Exact-tier incompatible unit (/mp or /s) must NOT be masked by flat `standard` (/pic) rate
    const fluxUnitMaskedPayload = JSON.stringify({
      models: [
        {
          id: 'black-forest-labs/flux-3/text-to-image',
          price_rows: [
            { row_id: 'standard', billing_unit: '/pic', our_price: '0.0275' },
            { row_id: 'tier-768sq', billing_unit: '/pic', our_price: '0.02255' },
            { row_id: 'tier-1k', billing_unit: '/mp', our_price: '0.0275' },
            { row_id: 'tier-2k', billing_unit: '/pic', our_price: '0.1111' },
            { row_id: 'tier-4k', billing_unit: '/frame', our_price: '0.4411' },
          ],
        },
        {
          id: 'black-forest-labs/flux-3/edit',
          price_rows: [
            { row_id: 'tier-768sq', billing_unit: '/pic', our_price: '0.02255' },
            { row_id: 'tier-1k', billing_unit: '/pic', our_price: '0.0275' },
            { row_id: 'tier-2k', billing_unit: '/pic', our_price: '0.1111' },
            { row_id: 'tier-4k', billing_unit: '/pic', our_price: '0.4411' },
          ],
        },
      ],
    });
    const fluxUnitMaskedAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasFlux] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(fluxUnitMaskedPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(fluxUnitMaskedAudit.routes[0]?.status).not.toBe('verified');
    expect(fluxUnitMaskedAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'text-to-image',
        kind: 'parse-error',
        message: expect.stringMatching(/incompatible billing unit "megapixel"/i),
      }),
    );
    expect(fluxUnitMaskedAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'text-to-image',
        kind: 'parse-error',
        message: expect.stringMatching(/incompatible billing unit "unsupported"/i),
      }),
    );

    // MiniMax catalog-only tariff change with live fixture fixed triggers drift, AND missing base-0
    // with matching pricing.resolutions 2k still reports missing base-0 parse-error.
    const h3CleanLivePayload = JSON.stringify({
      models: [
        {
          id: 'minimax/h3-image/text-to-image',
          price_rows: [
            { row_id: 'base-0', billing_unit: '/pic', our_price: '0.020997' },
            { row_id: 'base-1', billing_unit: '/pic', our_price: '0.003348' },
            {
              row_id: 'token-2',
              model_label: 'Per 1M text input tokens (prompt)',
              billing_unit: '/1M tokens',
              our_price: '2.07',
            },
          ],
        },
        {
          id: 'minimax/h3-image/edit',
          pricing: { resolutions: [{ resolution: '2K', image: '0.023922' }] },
          price_rows: [
            { row_id: 'base-1', billing_unit: '/pic', our_price: '0.003348' },
            { row_id: 'base-2', billing_unit: '/pic', our_price: '0.004545' },
            {
              row_id: 'token-3',
              model_label: 'Per 1M text input tokens (prompt)',
              billing_unit: '/1M tokens',
              our_price: '2.07',
            },
          ],
        },
      ],
    });
    const mutatedH3Route = {
      ...atlasH3Image,
      publishedPricing: {
        ...atlasH3Image.publishedPricing!,
        summary: atlasH3Image.publishedPricing!.summary.replace('$2.07/1M', '$3.00/1M'),
      },
    };
    const h3CatalogMutationAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [mutatedH3Route] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(h3CleanLivePayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(h3CatalogMutationAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'text-to-image',
        kind: 'token-rate-drift',
        catalogValue: '$3/1M',
        liveValue: '$2.07/1M',
      }),
    );
    expect(h3CatalogMutationAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'image-edit',
        kind: 'parse-error',
        message: expect.stringMatching(/base-0/i),
      }),
    );

    // 18i. Additional review-hardening regressions:
    //  - GPT Image sample rows & inferred discount require billing_unit === 'image'
    //  - Per-minute duration rows preserve inferred resolution tier (720p) before flat fallback
    //  - Add-on rows (price_role: 'addon') never overwrite flat character-1k base pricing
    //  - MiniMax H3 Image base-1/base-2 reject incompatible units (/frame)
    //  - HTTP 200 empty Atlas catalog reports parse-error (not fetch-error)
    //  - Seedance 2.x audits runtime atlasCloudSeedanceTokenRateNano(..., true) even if summary matches live
    const reviewHardeningExtracted = extractAtlasCloudCatalogPricing(
      JSON.stringify([
        {
          id: 'openai/gpt-image-2.5-flare/text-to-image',
          price_rows: [
            {
              row_id: 'low-1024x1024',
              billing_unit: '/frame',
              our_price: '0.055822',
              official_price: '0.08588',
            },
          ],
        },
        {
          id: 'test/per-minute-tiered',
          price_rows: [
            {
              row_id: 'output-duration-1',
              billing_unit: '/minute',
              our_price: '1.20',
              quote_defaults: { resolution: '720p' },
            },
          ],
        },
        {
          id: 'test/addon-does-not-clobber-base',
          price_rows: [
            { row_id: 'base', billing_unit: '/1K characters', our_price: '0.015' },
            {
              row_id: 'extra-audio-addon',
              price_role: 'addon',
              billing_unit: '/minute',
              our_price: '0.90',
            },
          ],
        },
        {
          id: 'minimax/h3-image/edit',
          price_rows: [
            { row_id: 'base-0', billing_unit: '/pic', our_price: '0.023922' },
            { row_id: 'base-1', billing_unit: '/frame', our_price: '0.003348' },
            { row_id: 'base-2', billing_unit: '/frame', our_price: '0.004545' },
          ],
        },
      ]),
    );
    expect(
      reviewHardeningExtracted.get('openai/gpt-image-2.5-flare/text-to-image')
        ?.gptImageSampleRowsMicros,
    ).toEqual({});
    expect(
      reviewHardeningExtracted.get('openai/gpt-image-2.5-flare/text-to-image')?.discount,
    ).toBeNull();
    expect(
      reviewHardeningExtracted.get('test/per-minute-tiered')?.resolutionRatesMicros['720p'],
    ).toBe(20_000);
    expect(reviewHardeningExtracted.get('test/per-minute-tiered')?.resolutionUnits['720p']).toBe(
      'output-second',
    );
    expect(reviewHardeningExtracted.get('test/addon-does-not-clobber-base')?.flatPriceUnit).toBe(
      'character-1k',
    );
    expect(reviewHardeningExtracted.get('test/addon-does-not-clobber-base')?.flatPriceMicros).toBe(
      15_000,
    );
    expect(reviewHardeningExtracted.get('minimax/h3-image/edit')?.extraMpMicros).toBeNull();
    expect(reviewHardeningExtracted.get('minimax/h3-image/edit')?.extraRefMicros).toBeNull();

    const emptyCatalogAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [atlasXaiTts] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response('<html><body>no models here</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    expect(emptyCatalogAudit.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
        message: expect.stringMatching(/zero parsed models/i),
      }),
    );

    const driftedWithVideoSummaryRoute = {
      ...atlasSeedance25,
      publishedPricing: {
        ...atlasSeedance25.publishedPricing!,
        summary: atlasSeedance25.publishedPricing!.summary.replace(
          /\$[0-9.]+\/1M\s+with\s+reference\s+video/i,
          '$8.50/1M with reference video',
        ),
      },
    };
    const driftedWithVideoPayload = JSON.stringify({
      models: [
        {
          id: 'bytedance/seedance-2.5/text-to-video',
          price_rows: [
            { row_id: '480p', billing_unit: '/s (estimated)', our_price: '0.1309800375' },
            { row_id: '720p', billing_unit: '/s (estimated)', our_price: '0.2816775' },
            { row_id: '1080p', billing_unit: '/s (estimated)', our_price: '0.6971518125' },
          ],
        },
        {
          id: 'bytedance/seedance-2.5/image-to-video',
          price_rows: [
            { row_id: '480p', billing_unit: '/s (estimated)', our_price: '0.1309800375' },
            { row_id: '720p', billing_unit: '/s (estimated)', our_price: '0.2816775' },
            { row_id: '1080p', billing_unit: '/s (estimated)', our_price: '0.6971518125' },
          ],
        },
        {
          id: 'bytedance/seedance-2.5/reference-to-video',
          price_rows: [
            { row_id: '480p', billing_unit: '/s (estimated)', our_price: '0.1309800375' },
            { row_id: '720p', billing_unit: '/s (estimated)', our_price: '0.2816775' },
            { row_id: '1080p', billing_unit: '/s (estimated)', our_price: '0.6971518125' },
            {
              row_id: 'video-tokens-with-video',
              billing_unit: '/1M video tokens',
              our_price: '8.50',
            },
          ],
        },
      ],
    });
    const seedanceRuntimeWithVideoAudit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [driftedWithVideoSummaryRoute] },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(
          `<script>self.__next_f.push([1,${JSON.stringify(driftedWithVideoPayload)}])</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    expect(seedanceRuntimeWithVideoAudit.findings).toContainEqual(
      expect.objectContaining({
        operation: 'reference-to-video',
        kind: 'token-rate-drift',
        tier: '720p video-tokens-with-video',
      }),
    );

    // 20. Official Meta Muse Video 2 output + input-video rates are audited cleanly and fail closed on drift/missing tables
    const metaMuse = catalog.routes.find((r) => r.id === 'meta-undisclosed/meta-muse-video-2')!;
    const metaDocDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [metaMuse] },
      providers: ['meta'],
      fetchImpl: async () =>
        new Response(
          [
            '### Muse Video',
            '',
            'Model: `muse-video-2.0`',
            '',
            '| Component | Price |',
            '| --- | --- |',
            '| Generated video | $0.08 per second |',
            '| Input video | $0.12 per second |',
          ].join('\n'),
          { status: 200, headers: { 'content-type': 'text/markdown' } },
        ),
    });
    expect(metaDocDrift.summary.driftedRoutes).toBe(1);
    expect(metaDocDrift.findings).toEqual([
      expect.objectContaining({
        kind: 'rate-drift',
        tier: 'input-video surcharge',
        catalogValue: '$0.08/s',
        liveValue: '$0.12/s',
      }),
    ]);

    const metaDocMissing = await auditCatalogPricing({
      catalog: { ...catalog, routes: [metaMuse] },
      providers: ['meta'],
      fetchImpl: async () =>
        new Response('# Pricing\nNo video table present.', {
          status: 200,
          headers: { 'content-type': 'text/markdown' },
        }),
    });
    expect(metaDocMissing.summary.errorRoutes).toBe(1);
    expect(metaDocMissing.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
      }),
    );

    expect(
      extractMetaPricing(
        [
          '### Muse Video',
          'Model: `muse-video-2.0`',
          '| Component | Price |',
          '| --- | --- |',
          '| Generated video | $0.08 per second |',
          '| Input video | $0.08 per second |',
        ].join('\n'),
      ),
    ).toEqual({
      'muse-video-2.0': {
        outputRatesMicros: { '720p': 80_000 },
        inputVideoSecondMicros: 80_000,
      },
    });

    // 21. BytePlus multi-row header split (480p / 720p / 1080p / 4K) parses Seedance 2.6 & 2.5 cleanly without column shift
    const bpMultiRowMd = [
      '## Video generation models',
      '',
      '**Input without video**',
      '|Model ID |Online inference | | | |',
      '|---|---|---|---|---|',
      '||480p |720p |1080p |4K |',
      '|`dreamina-seedance-2-6-261215` |Not supported |$11.70 |$12.80 |$5.20 |',
      '|`dreamina-seedance-2-5-260628` |$11.00 |$11.00 |$12.00 |Not supported |',
      '',
      '**Input with video**',
      '|Model ID |Online inference | | | |',
      '|---|---|---|---|---|',
      '||480p |720p |1080p |4K |',
      '|`dreamina-seedance-2-6-261215` |Not supported |$7.00 |$7.70 |$3.20 |',
      '|`dreamina-seedance-2-5-260628` |$6.60 |$6.60 |$7.20 |Not supported |',
    ].join('\n');
    const bpMultiRow = extractBytePlusPricing(bpMultiRowMd);
    expect(bpMultiRow.videoTokenComponents['dreamina-seedance-2-6-261215']).toEqual({
      'video:720p:no-video': 11.7,
      'video:1080p:no-video': 12.8,
      'video:4k:no-video': 5.2,
      'video:720p:with-video': 7.0,
      'video:1080p:with-video': 7.7,
      'video:4k:with-video': 3.2,
    });
    expect(bpMultiRow.videoTokenComponents['dreamina-seedance-2-5-260628']).toEqual({
      'video:480p:no-video': 11.0,
      'video:720p:no-video': 11.0,
      'video:1080p:no-video': 12.0,
      'video:480p:with-video': 6.6,
      'video:720p:with-video': 6.6,
      'video:1080p:with-video': 7.2,
    });

    // 22. fal "With a video input" prose extracts 720p / 1080p / 4K with-video rates cleanly and audits Seedance 2.6
    const falSeedance26Prose =
      'Your request will cost $0.0234 per 1,000 tokens for 720p, $0.0256 per 1,000 tokens for 1080p and $0.0104 per 1,000 tokens for 4K video. With a video input, it costs $0.0140 per 1,000 tokens for 720p, $0.0154 for 1080p and $0.0064 for 4K.';
    expect(extractDenominatedTokenRates(falSeedance26Prose)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ component: 'video:720p:no-video', usdPerMillion: 23.4 }),
        expect.objectContaining({ component: 'video:1080p:no-video', usdPerMillion: 25.6 }),
        expect.objectContaining({ component: 'video:4k:no-video', usdPerMillion: 10.4 }),
        expect.objectContaining({ component: 'video:720p:with-video', usdPerMillion: 14.0 }),
        expect.objectContaining({ component: 'video:1080p:with-video', usdPerMillion: 15.4 }),
        expect.objectContaining({ component: 'video:4k:with-video', usdPerMillion: 6.4 }),
      ]),
    );

    const bpSeedance26Route = catalog.routes.find(
      (r) => r.id === 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6',
    )!;
    const bp26Clean = await auditCatalogPricing({
      catalog: { ...catalog, routes: [bpSeedance26Route] },
      providers: ['byteplus'],
      fetchImpl: async () =>
        new Response(bpMultiRowMd, { status: 200, headers: { 'content-type': 'text/markdown' } }),
    });
    expect(bp26Clean.summary.driftCount).toBe(0);
    expect(bp26Clean.summary.errorRoutes).toBe(0);

    const bp26Drift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [bpSeedance26Route] },
      providers: ['byteplus'],
      fetchImpl: async () =>
        new Response(bpMultiRowMd.replace('$3.20', '$3.90'), {
          status: 200,
          headers: { 'content-type': 'text/markdown' },
        }),
    });
    expect(bp26Drift.summary.driftedRoutes).toBe(1);
    expect(bp26Drift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'token-rate-drift',
        tier: '4k (with video input)',
      }),
    );

    const falSeedance26Route = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/bytedance-seedance-2.6',
    )!;
    const fal26Clean = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falSeedance26Route] },
      providers: ['fal'],
      fetchImpl: async () => {
        const chunk =
          `140:T${Buffer.byteLength(falSeedance26Prose, 'utf8').toString(16)},${falSeedance26Prose}\n` +
          '5:["$","div",null,{"pricingInfoOverride":"$140","deprecated":false,"removed":false,"status":"public","endpointMessages":[]}]';
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(fal26Clean.summary.driftCount).toBe(0);
    expect(fal26Clean.summary.errorRoutes).toBe(0);

    const rwSeedance26 = extractRunwayPricing(
      [
        '| `seedance2_6` (720p) | 32 credits per second of output video, plus 16 credits per second of input video (128 credit minimum) |',
        '| `seedance2_6` (1080p) | 72 credits per second of output video, plus 36 credits per second of input video (128 credit minimum) |',
        '| `seedance2_6` (4K) | 117 credits per second of output video, plus 61 credits per second of input video (128 credit minimum) |',
      ].join('\n'),
    );
    expect(rwSeedance26['seedance2_6']?.creditsByTier).toEqual({
      '720p': 32,
      '1080p': 72,
      '4k': 117,
    });
  });

  it('audits trailing-period 4K token summaries, leading-tier token clauses, fal output-at-tier prose, fal stem-separation pricing, and 2026-12-22 managed quotes', async () => {
    // 1. Trailing-period "at 4K." in fal Seedance 2.6 summary must be audited (catches 4k no-video drift)
    const falSeedance26Route = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/bytedance-seedance-2.6',
    )!;
    const fal26Drifted4kProse =
      'Your request will cost $0.0234 per 1,000 tokens for 720p, $0.0256 per 1,000 tokens for 1080p and $0.0120 per 1,000 tokens for 4K video. With a video input, it costs $0.0140 per 1,000 tokens for 720p, $0.0154 for 1080p and $0.0064 for 4K.';
    const fal26Drift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [falSeedance26Route] },
      providers: ['fal'],
      fetchImpl: async () => {
        const chunk =
          `140:T${Buffer.byteLength(fal26Drifted4kProse, 'utf8').toString(16)},${fal26Drifted4kProse}\n` +
          '5:["$","div",null,{"pricingInfoOverride":"$140","deprecated":false,"removed":false,"status":"public","endpointMessages":[]}]';
        return new Response(`<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(fal26Drift.summary.driftedRoutes).toBe(1);
    expect(fal26Drift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'token-rate-drift',
        tier: '4k (no video input)',
        catalogValue: '$10.4/1M',
        liveValue: '$12/1M',
      }),
    );

    // 2. Leading resolution-tier clauses ("At 480p, 720p and 1080p, ... At 4K, the corresponding rates are approximately ...")
    const seedance20RefProse =
      'Your request is priced per 1,000 video tokens. At 480p, 720p and 1080p, the rate is $0.014 without video references or $0.0086016 with video references. At 4K, the corresponding rates are approximately $0.008 and $0.0048.';
    expect(extractDenominatedTokenRates(seedance20RefProse)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ component: 'video:480p:no-video', usdPerMillion: 14 }),
        expect.objectContaining({ component: 'video:720p:no-video', usdPerMillion: 14 }),
        expect.objectContaining({ component: 'video:1080p:no-video', usdPerMillion: 14 }),
        expect.objectContaining({
          component: 'video:480p:with-video',
          usdPerMillion: expect.closeTo(8.6016, 6),
        }),
        expect.objectContaining({ component: 'video:4k:no-video', usdPerMillion: 8 }),
        expect.objectContaining({ component: 'video:4k:with-video', usdPerMillion: 4.8 }),
      ]),
    );

    // Successive leading-tier subclauses bind strictly to their own prices without swapping tiers
    const successiveLeadingProse =
      'Per 1,000 video tokens. At 720p, the rate is $0.0256 per 1,000 video tokens, and at 1080p, the rate is $0.0234 per 1,000 video tokens.';
    expect(extractDenominatedTokenRates(successiveLeadingProse)).toEqual([
      expect.objectContaining({ component: 'video:720p:no-video', usdPerMillion: 25.6 }),
      expect.objectContaining({ component: 'video:1080p:no-video', usdPerMillion: 23.4 }),
    ]);

    // 3. fal prose "$0.066 per second of output at 480p (Draft Mode) and $0.246 per second at 1080p"
    expect(
      extractResolutionRatesFromProse(
        'Your request will cost $0.066 per second of output at 480p (Draft Mode) and $0.246 per second at 1080p.',
      ),
    ).toEqual({
      '480p': 66_000,
      '1080p': 246_000,
    });

    // 4. fal per-audio-minute per-stem verification (clean match, rate drift, and fail-closed unit/prose check)
    const falSeedAudioRoute = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/bytedance-seed-audio-1.5',
    )!;
    const stemOnlyRoute = {
      ...falSeedAudioRoute,
      operations: ['audio-separation' as const],
      rates: [],
      upstreamEndpoints: {
        'audio-separation': 'bytedance/seed-audio-1.5/stem-separation',
      },
    };
    const makeFalStemHtml = (unit: string, price: number, override: string) => {
      const payload = JSON.stringify({
        publicEndpointBilling: {
          price,
          billing_unit: unit,
        },
        pricingInfoOverride: override,
        deprecated: false,
        removed: false,
        endpointMessages: [],
        status: 'public',
        endpointMessages: [],
      });
      return new Response(
        `<script>self.__next_f.push([1,${JSON.stringify(`5:["$","div",null,${payload}]`)}])</script>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    };
    const stemClean = await auditCatalogPricing({
      catalog: { ...catalog, routes: [stemOnlyRoute] },
      providers: ['fal'],
      fetchImpl: async () =>
        makeFalStemHtml(
          'minutes',
          0.05,
          'Your request will cost $0.05 per minute of audio for each stem returned.',
        ),
    });
    expect(stemClean.summary.driftCount).toBe(0);
    expect(stemClean.summary.errorRoutes).toBe(0);

    const stemDrift = await auditCatalogPricing({
      catalog: { ...catalog, routes: [stemOnlyRoute] },
      providers: ['fal'],
      fetchImpl: async () =>
        makeFalStemHtml(
          'minutes',
          0.08,
          'Your request will cost $0.08 per minute of audio for each stem returned.',
        ),
    });
    expect(stemDrift.summary.driftedRoutes).toBe(1);
    expect(stemDrift.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        operation: 'audio-separation',
        tier: 'per audio minute per stem',
        catalogValue: '$0.05/min/stem',
        liveValue: '$0.08/min/stem',
      }),
    );

    const stemBadUnit = await auditCatalogPricing({
      catalog: { ...catalog, routes: [stemOnlyRoute] },
      providers: ['fal'],
      fetchImpl: async () =>
        makeFalStemHtml('seconds', 0.05, 'Your request will cost $0.05 per second.'),
    });
    expect(stemBadUnit.summary.errorRoutes).toBe(1);
    expect(stemBadUnit.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
        operation: 'audio-separation',
      }),
    );

    // Missing pricingInfoOverride fails closed (minute metadata alone does not confirm per-stem billing)
    const stemMissingOverride = await auditCatalogPricing({
      catalog: { ...catalog, routes: [stemOnlyRoute] },
      providers: ['fal'],
      fetchImpl: async () => makeFalStemHtml('minutes', 0.05, ''),
    });
    expect(stemMissingOverride.summary.errorRoutes).toBe(1);
    expect(stemMissingOverride.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
        operation: 'audio-separation',
      }),
    );

    // Conflicting billing metadata ($0.05) and per-stem override prose ($0.08) fails closed
    const stemConflict = await auditCatalogPricing({
      catalog: { ...catalog, routes: [stemOnlyRoute] },
      providers: ['fal'],
      fetchImpl: async () =>
        makeFalStemHtml(
          'minutes',
          0.05,
          'Your request will cost $0.08 per minute of audio for each stem returned.',
        ),
    });
    expect(stemConflict.summary.errorRoutes).toBe(1);
    expect(stemConflict.findings).toContainEqual(
      expect.objectContaining({
        kind: 'parse-error',
        operation: 'audio-separation',
      }),
    );

    // 5. Verified 2026-12-22 managed quotes: Pika Kling 4.0 (-20% list), fal H3 Max Turbo R2V, Atlas Cloud Nano Banana 3 (-25%)
    const pikaKling40Quote = quote(
      parseGenerationRequest({
        modelId: 'kling/kling-4.0',
        routeId: 'pika-undisclosed/kling-kling-4.0',
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Ocean tide', resolution: '720p', duration: 5 },
      }),
      { executableRouteIds: ['pika-undisclosed/kling-kling-4.0'] },
    );
    expect(pikaKling40Quote.reservationMicros).toBe(628_000); // 5 * $0.1256

    const pikaKling40OmniQuote = quote(
      parseGenerationRequest({
        modelId: 'kling/kling-4.0',
        routeId: 'pika-undisclosed/kling-kling-4.0',
        operation: 'reference-to-video',
        billing: 'managed',
        input: {
          prompt: 'Warm lantern glow',
          resolution: '1080p',
          duration: 5,
          references: [{ type: 'video', asset: { url: 'https://example.com/in.mp4' } }],
        },
      }),
      {
        executableRouteIds: ['pika-undisclosed/kling-kling-4.0'],
        inputMedia: { referenceVideoDurationsSeconds: [6] },
      },
    );
    // 5s output + 7s bounded video-input ceiling (6s + 1s container padding) = 12s * $0.1128 = $1.3536
    expect(pikaKling40OmniQuote.reservationMicros).toBe(1_353_600);

    const nb3Quote = quote(
      parseGenerationRequest({
        modelId: 'google/nano-banana-3',
        routeId: 'atlascloud-undisclosed/google-nano-banana-3',
        operation: 'text-to-image',
        billing: 'managed',
        input: { prompt: 'Studio ceramic bowl', resolution: '4K' },
      }),
      { executableRouteIds: ['atlascloud-undisclosed/google-nano-banana-3'] },
    );
    // The image, and at most one token per byte of the prompt.
    expect(nb3Quote.reservationMicros).toBe(96_094);
  });
});
