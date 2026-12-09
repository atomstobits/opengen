import { describe, expect, it } from 'vitest';
import { catalog, planGeneration as quote } from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import {
  PRICING_AUDIT_ALLOWED_HOSTS,
  assertAllowedPricingUrl,
  auditCatalogPricing,
  extractAlibabaPricing,
  extractBflPricing,
  extractBytePlusPricing,
  extractFalModelPricing,
  extractGooglePricing,
  extractKlingPricing,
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
  it('enforces a strict credential-free HTTPS allowlist of provider pricing hosts', () => {
    expect(PRICING_AUDIT_ALLOWED_HOSTS).toContain('fal.ai');
    expect(PRICING_AUDIT_ALLOWED_HOSTS).toContain('api.dev.pika.art');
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
      'Billing is calculated per second of generated video. Video costs **$0.17** per second at **720p**, **$0.29** per second at **1080p**, **$0.40** per second at **2K** and **$0.80** per second at **4K**. A **10-second** video at **720p** costs **$1.70**.';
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
  });

  it('extracts structured tiers from Replicate, Pika, BFL, Alibaba, BytePlus, Google, Kling, MiniMax, OpenAI, Runway, and xAI', () => {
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

    const alibaba = extractAlibabaPricing(
      '<table><tr><th>Model ID</th><th>Service Deployment Scope</th><th>Output video resolution</th><th>Output unit price</th></tr>' +
        '<tr><td>happyhorse-1.1-t2v</td><td>International</td><td>720P</td><td>&#36;0.14&#47;s</td></tr>' +
        '<tr><td>happyhorse-1.1-t2v</td><td>Global</td><td>720P</td><td>$0.123769/s</td></tr></table>',
    );
    expect(alibaba['happyhorse-1.1']?.international['720p']).toBe(140_000);
    expect(alibaba['happyhorse-1.1']?.global['720p']).toBe(123_769);

    const bp = extractBytePlusPricing(
      '{\\"insert\\":\\"dola-seedream-5-5-261028\\"},{\\"insert\\":\\"$0.020\\"},{\\"insert\\":\\"$0.035\\"}',
    );
    expect(bp.modelWindows['dola-seedream-5-5-261028']).toContain('$0.035');

    const google = extractGooglePricing(
      '## Gemini Omni 1.1 Flash {% id="gemini-omni-1.1-flash" %}\n' +
        'automatically route to [`gemini-omni-1.2-flash`](/docs/models)\n$1.50 $9.00 $17.50\n' +
        '## Gemini Omni 1.2 Flash {% id="gemini-omni-1.2-flash" %}\n$1.50 $9.00 $12.00\n',
    );
    expect(google['gemini-omni-1.1-flash']?.autoRoutesTo).toBe('gemini-omni-1.2-flash');
    expect(google['gemini-omni-1.2-flash']?.dollarValues).toContain(12);

    const kling = extractKlingPricing(
      '| Kling 4.0 | No Input Video | Per second | 1.0 Unit ($0.157) /s | 1.5 Units ($0.235) /s | 3.5 Units ($0.549) /s |\n' +
        '| Kling 4.0 Flash | No Input Video | Per second | 0.6 Units ($0.094) /s | - | - |',
    );
    expect(kling['kling/kling-4.0']).toEqual({ '720p': 157_000, '1080p': 235_000, '4k': 549_000 });
    expect(kling['kling/kling-4.0-flash']).toEqual({ '720p': 94_000 });

    const mm = extractMiniMaxPricing(
      '<table><tr><td rowSpan="2">**MiniMax-H3**</td><td>768P</td><td>$0.08/s</td></tr><tr><td>2K</td><td>$0.13/s</td></tr></table>\n' +
        '| **MiniMax-H3-Image** Standard | \\$2.30 | \\$1.50 | \\$3.80 |\n' +
        '| **T2A** | speech-2.6-hd / speech-02-hd | \\$100/M characters |',
    );
    expect(mm.videoRates['minimax-h3']).toEqual({ '768p': 80_000, '2k': 130_000 });
    expect(mm.imageTokenDollars['minimax-h3-image']).toEqual([2.3, 1.5, 3.8]);
    expect(mm.speechPerMillionCharsUsd).toBe(100);

    const openai = extractOpenAIPricing(
      '| gpt-image-2 | Image | $8.00 | $30.00 | $2.00 |\n| gpt-image-2 | Text | $5.00 | - | $1.25 |',
      { 'gpt-image-2': 'Model ID: `gpt-image-2`\nStatus: Deprecated' },
    );
    expect(openai['gpt-image-2']?.standardDollars).toEqual([8, 30, 2, 5, 1.25]);
    expect(openai['gpt-image-2']?.deprecated).toBe(true);

    const rw = extractRunwayPricing(
      '| `kling_4` (720p) | 20% off through Nov 30: 12.56 credits. List price: 15.7 and 9.4 credits per second |\n' +
        '| `seedream5_lite` | 4 credits per image, any resolution |',
    );
    expect(rw['kling_4']?.creditsByTier['720p']).toBe(15.7);
    expect(rw['seedream5_lite']?.creditsByTier['*']).toBe(4);

    const xai = extractXaiPricing(
      '<tr><td>grok-imagine-image-2.0</td><td>1K · Low</td><td>$0.04 / img</td></tr>' +
        '<tr><td>1K · Medium</td><td>$0.06 / img</td></tr>' +
        '<tr><td>grok-imagine-video-1.5</td><td>480p</td><td>$0.08 / sec</td></tr>',
    );
    expect(xai['grok-imagine-image-2.0']).toEqual({
      '1k/low': 40_000,
      '1k': 40_000,
      '1k/medium': 60_000,
    });
    expect(xai['grok-imagine-video-1.5']).toEqual({ '480p': 80_000 });
  });

  it('detects rate drift, disallowed redirect escape, and renders markdown reports', async () => {
    const klingRoutes = catalog.routes.filter((r) => r.deploymentId === 'kling-ap-southeast-1');
    const miniCatalog = { ...catalog, routes: klingRoutes };

    // 1. Drift detection when live Kling 4.0 1080p price increases from $0.235 to $0.299
    const driftReport = await auditCatalogPricing({
      catalog: miniCatalog,
      providers: ['kling'],
      now: () => new Date('2026-12-09T17:00:00Z'),
      fetchImpl: async () =>
        new Response(
          '| Kling 4.0 | No Input Video | Per second | 1.0 Unit ($0.157) /s | 1.9 Units ($0.299) /s | 3.5 Units ($0.549) /s |\n' +
            '| Kling 4.0 Flash | No Input Video | Per second | 0.6 Units ($0.094) /s | - | - |',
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
    expect(md).toContain('# OpenGen Provider Pricing Audit (2026-12-09)');
    expect(md).toContain('$0.235');
    expect(md).toContain('$0.299');

    // 2. Redirect to non-allowlisted host fails closed as fetch-error
    const redirectReport = await auditCatalogPricing({
      catalog: miniCatalog,
      providers: ['kling'],
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://untrusted.example.com/pricing.md' },
        }),
    });
    expect(redirectReport.summary.fetchErrors).toBe(1);
    expect(redirectReport.summary.errorRoutes).toBe(klingRoutes.length);
  });

  it('verifies 2026-12-09 managed-billing updates across fal FLUX 3, HappyHorse 1.1, Seedream 5.5, and Replicate Wan 3.0', () => {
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

    // fal FLUX 3 Image & Klein: exact flat per-image tier pricing ($0.041–$0.607 & $0.009–$0.036)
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

    // Replicate Wan 3.0 updated published rates ($0.05/$0.10/$0.20)
    const repWan = catalog.routes.find((r) => r.id === 'replicate-undisclosed/alibaba-wan-3.0')!;
    expect(repWan.publishedPricing?.outputRates?.map((r) => [r.resolution, r.usdMicros])).toEqual([
      ['480p', 50_000],
      ['720p', 100_000],
      ['1080p', 200_000],
    ]);
  });
});
