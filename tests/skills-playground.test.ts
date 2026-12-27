import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { estimateGenerationPricingBatch } from '@media-router/catalog';
import { webEdition } from '@opengen/web-edition';
import type { SkillShowcaseExample } from '../apps/web/app/edition-contract';
import nextConfig from '../apps/web/next.config';
import { resolveMarkdownRoute } from '../apps/web/app/agentic-markdown';
import { publishedExamples } from '../apps/web/app/skills/published-examples';
import {
  sourceMetric,
  galleryPath,
  watchPath,
  composerPath,
} from '../apps/web/app/skills/example-paths';
import { proxy } from '../apps/web/proxy';
import { GET as llmsGet } from '../apps/web/app/llms.txt/route';
import { GET as docsLlmsGet } from '../apps/web/app/docs/llms.txt/route';
import { GET as llmsFullGet } from '../apps/web/app/llms-full.txt/route';
import { GET as skillMdGet } from '../apps/web/app/skills/[slug]/SKILL.md/route';
import {
  sitemapEntries,
  sitemapPaths,
  skillDetailStructuredData,
  skillExampleVideoStructuredData,
  skillsHubStructuredData,
} from '../apps/web/app/seo';
import { sortByPublishedAtDesc } from '../apps/web/app/skills/skill-examples-sort';
import {
  attachSyncedVideoPair,
  type SyncedVideoLike,
} from '../apps/web/app/skills/synced-video-pair';
import {
  buildExampleEstimateRequests,
  buildInspectedClipEstimatePlan,
  buildInspectedClipEstimateRequests,
  buildWorkflowEstimatePlan,
  fetchWorkflowBatchEstimate,
  splitShotDurationSeconds,
} from '../apps/web/app/skills/example-estimate';
import {
  POST as mediaInspectPost,
  maxDuration as mediaInspectMaxDuration,
} from '../apps/web/app/api/media/inspect/route';
import {
  GET as mediaTaskGet,
  maxDuration as mediaTaskMaxDuration,
} from '../apps/web/app/api/media/tasks/[id]/route';
import {
  GET as mediaTaskLookupGet,
  maxDuration as mediaTaskLookupMaxDuration,
} from '../apps/web/app/api/media/tasks/lookup/route';
import { maxDuration as assetsMaxDuration } from '../apps/web/app/api/assets/route';
import {
  DEFAULT_REVERSE_VIDEO_BRIEF,
  REVERSE_VIDEO_FAQS,
  SAMPLE_BATCH_ESTIMATE_REQUEST,
  SKILLS_HUB_FAQS,
  SKILLS_HUB_SEO,
  buildReverseVideoMcpPrompt,
  buildReverseVideoPipelineSteps,
  detectSourceUrlPlatform,
  findPublishedMcpSkill,
  listPublishedMcpSkills,
  resolveCanvasDimensions,
} from '../apps/web/app/skills/skill-catalog-ui';

beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev'));
afterEach(() => vi.unstubAllEnvs());

function makeRequest(path: string, accept?: string, method = 'GET'): NextRequest {
  const headers = new Headers();
  if (accept !== undefined) headers.set('accept', accept);
  return new NextRequest(new URL(path, 'https://opengen.dev'), { method, headers });
}

describe('MCP-only Skills Playground (/skills & /skills/reverse-video)', () => {
  it('exposes reverse-video from the published feature skill catalog', () => {
    const skills = listPublishedMcpSkills();
    expect(skills.map((s) => s.slug)).toContain('reverse-video');
    const rv = findPublishedMcpSkill('reverse-video');
    expect(rv).not.toBeNull();
    expect(rv?.resourceUri).toBe('opengen://skills/reverse-video');
    expect(rv?.skillDocPath).toBe('/skills/reverse-video/SKILL.md');
    expect(findPublishedMcpSkill('nonexistent-skill')).toBeNull();
  });

  it('detects supported social video hosts and direct HTTPS video URLs', () => {
    expect(detectSourceUrlPlatform('https://www.tiktok.com/@a/video/123')).toEqual({
      label: 'TikTok URL',
      kind: 'social',
    });
    expect(detectSourceUrlPlatform('https://youtu.be/abc123')).toEqual({
      label: 'YouTube URL',
      kind: 'social',
    });
    expect(detectSourceUrlPlatform('https://www.instagram.com/reel/abc/')).toEqual({
      label: 'Instagram URL',
      kind: 'social',
    });
    expect(detectSourceUrlPlatform('https://x.com/user/status/12345')).toEqual({
      label: 'X / Twitter URL',
      kind: 'social',
    });
    expect(detectSourceUrlPlatform('https://cdn.example.com/clip.mov')).toEqual({
      label: 'Direct video HTTPS URL',
      kind: 'direct',
    });
    expect(detectSourceUrlPlatform('not-a-url')).toBeNull();
  });

  it('builds tailored MCP launch prompts and 6-step tool payloads for each mode', () => {
    const prompt = buildReverseVideoMcpPrompt(
      {
        ...DEFAULT_REVERSE_VIDEO_BRIEF,
        sourceMode: 'url',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        workMode: 'replicate',
        aspectRatio: '16:9',
        renderPreference: 'composition',
        includeDiffQa: true,
        budgetCap: '10',
      },
      'https://opengen.dev',
    );
    expect(prompt).toContain('https://opengen.dev/skills/reverse-video/SKILL.md');
    expect(prompt).toContain('opengen://skills/reverse-video');
    expect(prompt).toContain('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(prompt).toContain('Mode: Replicate');
    expect(prompt).toContain('independently regenerate all visual and audio assets');
    expect(prompt).toContain('text-to-audio');
    for (const reuseVisuals of [false, true])
      for (const reuseAudio of [false, true]) {
        const text = buildReverseVideoMcpPrompt(
          { ...DEFAULT_REVERSE_VIDEO_BRIEF, reuseVisuals, reuseAudio },
          'https://opengen.dev',
        );
        expect(text.includes('reuse of the source visuals')).toBe(reuseVisuals);
        expect(text.includes('reuse of the source audio')).toBe(reuseAudio);
      }
    expect(prompt).toContain('1920×1080 (16:9 widescreen)');
    expect(prompt).toContain('no GSAP');
    expect(prompt).toContain('$10.00 USD');
    expect(prompt).toContain('diff_video');

    const steps = buildReverseVideoPipelineSteps({
      ...DEFAULT_REVERSE_VIDEO_BRIEF,
      sourceMode: 'attachment',
      aspectRatio: '1:1',
      renderPreference: 'timeline',
    });
    expect(steps).toHaveLength(6);
    expect(steps[0]?.tool).toBe('upload_attachment');
    expect(steps[4]?.payload).toMatchObject({ mode: 'timeline', width: 1080, height: 1080 });
    expect(resolveCanvasDimensions('9:16')).toMatchObject({ width: 1080, height: 1920 });

    // Match source canvas and "Ask" budget cap remain unresolved placeholders, and both clips appear in compositionHtml.
    const defaultSteps = buildReverseVideoPipelineSteps({
      ...DEFAULT_REVERSE_VIDEO_BRIEF,
      aspectRatio: 'match',
      budgetCap: 'ask',
      renderPreference: 'composition',
    });
    expect(defaultSteps[3]?.payload.maxCostMicros).toBe('<approved-budget-micros>');
    expect(defaultSteps[4]?.payload).toMatchObject({
      mode: 'composition',
      width: '<from inspect_video.probe.width>',
      height: '<from inspect_video.probe.height>',
      fps: '<from inspect_video.probe.fps>',
    });
    expect(String(defaultSteps[4]?.payload.compositionHtml)).toContain('./assets/shot_1.mp4');
    expect(String(defaultSteps[4]?.payload.compositionHtml)).toContain('./assets/shot_2.mp4');
    expect(SKILLS_HUB_FAQS.map((f) => f.answer).join(' ')).not.toContain('skills install');
  });

  it('produces a valid multi-modality live batch estimate for the $0 MCP dry-run sample', () => {
    const batch = estimateGenerationPricingBatch(
      SAMPLE_BATCH_ESTIMATE_REQUEST.requests.map((req) => ({
        modelId: req.modelId,
        operation: req.operation,
        billing: req.billing,
        input: { ...req.input },
      })),
    );
    expect(batch.estimates).toHaveLength(3);
    expect(batch.totalLowestEstimatedCostMicros).toBeTypeOf('number');
    expect((batch.totalLowestEstimatedCostMicros ?? 0) > 0).toBe(true);
    expect(batch.totalRecommendedMaxCostMicros).toBeTypeOf('number');
    expect((batch.totalRecommendedMaxCostMicros ?? 0) > 0).toBe(true);
    for (const estimate of batch.estimates) {
      expect((estimate.lowestEstimatedCostMicros ?? 0) > 0).toBe(true);
    }
  });

  it('prices the first image at low quality, also when an example used a model that is shutting down', () => {
    for (const preferredModels of [[], ['openai/gpt-image-2']])
      expect(
        buildWorkflowEstimatePlan({
          shotDurationsSeconds: [5],
          totalDurationSeconds: 5,
          preferredModels,
        }).requests[0],
      ).toMatchObject({
        modelId: 'openai/gpt-image-2.5-flare',
        input: { quality: 'low', resolution: '1K' },
      });
  });

  it('enforces SERP-ready SEO metadata, truthful JSON-LD graphs, and sitemap hygiene', () => {
    const skills = listPublishedMcpSkills();
    const rv = findPublishedMcpSkill('reverse-video')!;

    expect(SKILLS_HUB_SEO.title.length).toBeLessThanOrEqual(60);
    expect(SKILLS_HUB_SEO.description.length).toBeLessThanOrEqual(165);
    expect(SKILLS_HUB_SEO.title.match(/OpenGen/g)?.length).toBe(1);

    expect(rv.seoTitle.length).toBeLessThanOrEqual(60);
    expect(rv.seoDescription.length).toBeLessThanOrEqual(165);
    expect(rv.seoTitle.match(/OpenGen/g)?.length).toBe(1);
    expect(rv.seoTitle).not.toBe(SKILLS_HUB_SEO.title);

    const hubJsonLd = skillsHubStructuredData({
      name: 'OpenGen MCP Skills Playground',
      description: SKILLS_HUB_SEO.description,
      reviewedAt: SKILLS_HUB_SEO.reviewedAt,
      skills,
      faqs: SKILLS_HUB_FAQS,
    });
    const hubGraph = hubJsonLd['@graph'] as Record<string, unknown>[];
    expect(hubGraph.some((node) => node['@type'] === 'BreadcrumbList')).toBe(true);
    expect(hubGraph.some((node) => node['@type'] === 'CollectionPage')).toBe(true);
    expect(hubGraph.some((node) => node['@type'] === 'FAQPage')).toBe(true);
    expect(JSON.stringify(hubJsonLd)).not.toMatch(
      /aggregateRating|ratingValue|priceCurrency|offers/,
    );

    const detailJsonLd = skillDetailStructuredData({
      slug: rv.slug,
      title: rv.title,
      description: rv.seoDescription,
      skillDocPath: rv.skillDocPath,
      reviewedAt: rv.reviewedAt,
      tools: rv.tools,
      faqs: REVERSE_VIDEO_FAQS,
    });
    const detailGraph = detailJsonLd['@graph'] as Record<string, unknown>[];
    expect(detailGraph.some((node) => node['@type'] === 'BreadcrumbList')).toBe(true);
    expect(detailGraph.some((node) => node['@type'] === 'SoftwareApplication')).toBe(false);
    expect(detailGraph.some((node) => node['@type'] === 'SoftwareSourceCode')).toBe(true);
    expect(detailGraph.some((node) => node['@type'] === 'WebPage')).toBe(true);
    const faqNode = detailGraph.find((node) => node['@type'] === 'FAQPage') as {
      mainEntity: unknown[];
    };
    expect(faqNode.mainEntity).toHaveLength(REVERSE_VIDEO_FAQS.length);
    const skillNode = detailGraph.find((node) => node['@type'] === 'SoftwareSourceCode')!;
    expect(skillNode).toMatchObject({
      '@id': 'https://opengen.dev/skills/reverse-video#skill',
      codeRepository: 'https://github.com/atomstobits/opengen',
      programmingLanguage: 'Markdown',
      runtimePlatform: 'Model Context Protocol (MCP)',
      license: 'https://www.apache.org/licenses/LICENSE-2.0',
      isAccessibleForFree: true,
      author: { '@id': 'https://opengen.dev/#organization' },
      creator: { '@id': 'https://opengen.dev/#organization' },
      publisher: { '@id': 'https://opengen.dev/#organization' },
      keywords: [...rv.tools],
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
      },
    });
    for (const disallowedProp of [
      'operatingSystem',
      'applicationCategory',
      'applicationSubCategory',
      'featureList',
    ]) {
      expect(skillNode).not.toHaveProperty(disallowedProp);
    }
    expect(JSON.stringify(detailJsonLd)).not.toMatch(/aggregateRating|ratingValue|"review"/);

    const paths = sitemapPaths();
    expect(paths).toContain('/skills');
    expect(paths).toContain('/skills/reverse-video');
    expect(paths).not.toContain('/skills.md');
    expect(paths).not.toContain('/skills/reverse-video.md');
  });

  it('serves GEO Markdown twins, Accept negotiation, Vary headers, canonical SKILL.md headers, and llms index entries', async () => {
    for (const [mdPath, canonicalPath, heading] of [
      ['/skills.md', '/skills', '# OpenGen MCP Skills Playground'],
      ['/skills/reverse-video.md', '/skills/reverse-video', '# Reverse Video — OpenGen MCP Skill'],
    ] as const) {
      const twin = proxy(makeRequest(mdPath, 'text/html'));
      expect(twin.status, mdPath).toBe(200);
      expect(twin.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(twin.headers.get('vary')).toBe('Accept');
      expect(twin.headers.get('link')).toBe(
        `<https://opengen.dev${canonicalPath}>; rel="canonical"`,
      );
      expect(twin.headers.get('x-robots-tag')).toBe('noindex, follow');
      const twinText = await twin.text();
      expect(twinText).toContain(heading);
      expect(twinText).toContain('## Agent Prompt');
      expect(twinText).toContain('## Frequently Asked Questions');
      expect(twinText, `${mdPath} must not emit backtick-terminated URLs`).not.toMatch(
        /https?:\/\/[^\s`)]+`/,
      );

      const negotiated = proxy(makeRequest(canonicalPath, 'text/markdown'));
      expect(negotiated.status, canonicalPath).toBe(200);
      expect(negotiated.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(negotiated.headers.get('vary')).toBe('Accept');
      expect(negotiated.headers.get('link')).toBe(
        `<https://opengen.dev${canonicalPath}>; rel="canonical"`,
      );
      expect(negotiated.headers.get('x-robots-tag')).toBeNull();
      expect(await negotiated.text()).toBe(twinText);

      const htmlPass = proxy(makeRequest(canonicalPath, 'text/html'));
      expect(htmlPass.headers.get('x-middleware-next')).toBe('1');
      expect(htmlPass.headers.get('vary')).toContain('Accept');
    }

    const unknownMd = proxy(makeRequest('/skills/nonexistent-skill.md', 'text/markdown'));
    expect(unknownMd.status).toBe(404);
    expect(unknownMd.headers.get('content-type')).toBe('text/markdown; charset=utf-8');

    const rawSkillRes = await skillMdGet(
      new Request('https://opengen.dev/skills/reverse-video/SKILL.md'),
      { params: Promise.resolve({ slug: 'reverse-video' }) },
    );
    expect(rawSkillRes.status).toBe(200);
    expect(rawSkillRes.headers.get('link')).toBe(
      '<https://opengen.dev/skills/reverse-video>; rel="canonical"',
    );
    expect(rawSkillRes.headers.get('x-robots-tag')).toBe('noindex, follow');

    const configuredHeaders = (await nextConfig.headers?.()) ?? [];
    expect(configuredHeaders.some((rule) => rule.source === '/skills')).toBe(true);
    expect(
      configuredHeaders.some((rule) => rule.source === '/skills/:slug((?!.*\\.md$)[^/]+)'),
    ).toBe(true);

    const llmsText = await llmsGet().text();
    expect(llmsText).toContain('https://opengen.dev/skills.md');
    expect(llmsText).toContain('https://opengen.dev/skills/reverse-video.md');

    const docsLlmsText = await docsLlmsGet().text();
    expect(docsLlmsText).toContain('https://opengen.dev/skills.md');
    expect(docsLlmsText).toContain('https://opengen.dev/skills/reverse-video.md');

    const llmsFullText = await (await llmsFullGet()).text();
    expect(llmsFullText).toContain('# OpenGen MCP Skills Playground');
    expect(llmsFullText).toContain('# Reverse Video — OpenGen MCP Skill');
    expect(llmsFullText).toContain('## 6-Step MCP Execution Pipeline');
  });

  it('emits verified VideoObject JSON-LD, sitemap freshness, Markdown tables, and SSR markup for side-by-side examples', async () => {
    const sampleExamples: readonly SkillShowcaseExample[] = [
      {
        id: 'older-example',
        skillSlug: 'reverse-video',
        publishedAt: '2026-12-20',
        title: 'Baroque Perfume Replica',
        summary: 'Faithful 4-shot luxury perfume recreation matching original pacing.',
        mode: 'replicate',
        source: {
          platform: 'tiktok',
          postUrl: 'https://www.tiktok.com/@pixury_official/video/7664258461705751821',
          authorHandle: '@pixury_official',
          caption: 'Luxury perfume visuals',
          aspectRatio: '9:16',
          durationSeconds: 14.51,
        },
        media: {
          originalVideoUrl: 'https://media.opengen.dev/skills/reverse-video/v1/older/original.mp4',
          originalPosterUrl:
            'https://media.opengen.dev/skills/reverse-video/v1/older/original-poster.webp',
          replicaVideoUrl: 'https://media.opengen.dev/skills/reverse-video/v1/older/replica.mp4',
          replicaPosterUrl:
            'https://media.opengen.dev/skills/reverse-video/v1/older/replica-poster.webp',
          replicaDurationSeconds: 14.51,
        },
        workflow: {
          brief: 'Recreate all 4 baroque perfume shots with clean studio lighting.',
          models: ['google/nano-banana-3', 'alibaba/happy-wan'],
          renderMode: 'timeline',
          shotCount: 4,
          estimatedCostUsd: 1.3,
          actualCostUsd: 1.26,
        },
        metrics: {
          durationDeltaSeconds: -0.002,
          ssimMean: 0.5714,
          psnrMean: 14.29,
        },
      },
      {
        id: 'newer-remix',
        skillSlug: 'reverse-video',
        publishedAt: '2026-12-28',
        title: 'Neo-Tokyo Coffee Remix',
        summary: 'Rapid-cut TikTok espresso reel restyled into a midnight Tokyo bar.',
        mode: 'remix',
        source: {
          metric: { kind: 'views', count: 12345, observedOn: '2026-12-28', via: 'TikTok' },
          platform: 'tiktok',
          postUrl: 'https://www.tiktok.com/@thenitrobar/video/7051783344266300718',
          authorHandle: '@thenitrobar',
          caption: '#coffeetok #coffeepour',
          aspectRatio: '9:16',
          durationSeconds: 10.0,
        },
        media: {
          originalVideoUrl: 'https://media.opengen.dev/skills/reverse-video/v1/newer/original.mp4',
          originalPosterUrl:
            'https://media.opengen.dev/skills/reverse-video/v1/newer/original-poster.webp',
          replicaVideoUrl: 'https://media.opengen.dev/skills/reverse-video/v1/newer/replica.mp4',
          replicaPosterUrl:
            'https://media.opengen.dev/skills/reverse-video/v1/newer/replica-poster.webp',
          replicaDurationSeconds: 5.0,
        },
        workflow: {
          brief: 'Restyle the rapid-cut latte pours into a rainy Neo-Tokyo espresso bar.',
          models: ['google/nano-banana-3', 'kling/kling-4.0-flash'],
          renderMode: 'timeline',
          shotCount: 6,
          estimatedCostUsd: 0.72,
          actualCostUsd: 0.7,
        },
        metrics: {
          durationDeltaSeconds: -0.003,
          ssimMean: 0.4962,
          psnrMean: 12.11,
        },
      },
    ];

    // Fail-closed VideoObject guard rejects invalid uploadDate, non-image thumbnail, missing/invalid replica duration, or invalid postUrl.
    expect(
      skillExampleVideoStructuredData(
        { ...sampleExamples[0]!, publishedAt: '2026-02-31' },
        'https://opengen.dev/skills/reverse-video',
      ),
    ).toBeNull();
    expect(
      skillExampleVideoStructuredData(
        {
          ...sampleExamples[0]!,
          media: {
            ...sampleExamples[0]!.media,
            replicaPosterUrl: 'https://media.opengen.dev/video.mp4',
          },
        },
        'https://opengen.dev/skills/reverse-video',
      ),
    ).toBeNull();
    expect(
      skillExampleVideoStructuredData(
        {
          ...sampleExamples[0]!,
          media: { ...sampleExamples[0]!.media, replicaDurationSeconds: undefined },
        },
        'https://opengen.dev/skills/reverse-video',
      ),
    ).toBeNull();
    expect(
      skillExampleVideoStructuredData(
        {
          ...sampleExamples[0]!,
          media: { ...sampleExamples[0]!.media, replicaDurationSeconds: 0 },
        },
        'https://opengen.dev/skills/reverse-video',
      ),
    ).toBeNull();
    expect(
      skillExampleVideoStructuredData(
        {
          ...sampleExamples[0]!,
          source: { ...sampleExamples[0]!.source, postUrl: '' },
        },
        'https://opengen.dev/skills/reverse-video',
      ),
    ).toBeNull();

    // Instant-based timestamp sorting normalizes differing timezone offsets cleanly.
    const offsetSorted = sortByPublishedAtDesc([
      { id: 'plus-two-older', publishedAt: '2026-12-21T00:30:00+02:00' }, // 2026-12-20T22:30:00Z
      { id: 'utc-newer', publishedAt: '2026-12-20T23:00:00Z' }, // 2026-12-20T23:00:00Z (30m newer)
    ]);
    expect(offsetSorted.map((x) => x.id)).toEqual(['utc-newer', 'plus-two-older']);

    const rv = findPublishedMcpSkill('reverse-video')!;
    const detailJsonLd = skillDetailStructuredData({
      slug: rv.slug,
      title: rv.title,
      description: rv.seoDescription,
      skillDocPath: rv.skillDocPath,
      reviewedAt: rv.reviewedAt,
      tools: rv.tools,
      faqs: REVERSE_VIDEO_FAQS,
      examples: sampleExamples,
    });
    const detailGraph = detailJsonLd['@graph'] as Record<string, unknown>[];
    const webPage = detailGraph.find((node) => node['@type'] === 'WebPage')!;
    expect(webPage.dateModified).toBe('2026-12-28');
    const videoNodes = detailGraph.filter((node) => node['@type'] === 'VideoObject');
    expect(videoNodes).toHaveLength(2);
    // Newest example appears first in JSON-LD and uses replicaDurationSeconds (5s -> PT5S), not source durationSeconds (10s).
    expect(videoNodes[0]).toMatchObject({
      '@id': 'https://opengen.dev/skills/reverse-video#example-newer-remix',
      url: 'https://opengen.dev/skills/reverse-video/examples/newer-remix',
      name: 'Neo-Tokyo Coffee Remix',
      uploadDate: '2026-12-28T00:00:00Z',
      duration: 'PT5S',
      encodingFormat: 'video/mp4',
      thumbnailUrl: 'https://media.opengen.dev/skills/reverse-video/v1/newer/replica-poster.webp',
      contentUrl: 'https://media.opengen.dev/skills/reverse-video/v1/newer/replica.mp4',
      isBasedOn: 'https://www.tiktok.com/@thenitrobar/video/7051783344266300718',
    });

    const hubJsonLd = skillsHubStructuredData({
      name: 'OpenGen MCP Skills Playground',
      description: SKILLS_HUB_SEO.description,
      reviewedAt: SKILLS_HUB_SEO.reviewedAt,
      skills: listPublishedMcpSkills(),
      faqs: SKILLS_HUB_FAQS,
      examples: sampleExamples,
    });
    const hubGraph = hubJsonLd['@graph'] as Record<string, unknown>[];
    expect(hubGraph.find((node) => node['@type'] === 'CollectionPage')?.dateModified).toBe(
      '2026-12-28',
    );
    expect(hubGraph.filter((node) => node['@type'] === 'VideoObject')).toHaveLength(2);
    expect(JSON.stringify(hubJsonLd)).not.toMatch(
      /aggregateRating|ratingValue|priceCurrency|offers/,
    );

    expect(videoNodes[0]).not.toHaveProperty('interactionStatistic');
    expect(sourceMetric(sampleExamples[0]!)).toBeNull();
    const sample = sampleExamples[1]!;
    expect(sourceMetric(sample)).toMatchObject({
      exact: '12,345 views',
      short: '12.3K views',
      date: 'Dec 28, 2026',
    });
    for (const invalid of [
      { count: -1 },
      { count: NaN },
      { observedOn: '2026-02-30' },
      { via: '' },
    ]) {
      expect(
        sourceMetric({
          ...sample,
          source: { ...sample.source, metric: { ...sample.source.metric!, ...invalid } },
        }),
      ).toBeNull();
    }

    // Sitemap freshness + Markdown twins react automatically when webEdition supplies examples.
    const spy = vi
      .spyOn(webEdition, 'getSkillExamplesSync')
      .mockImplementation((slug) => (slug === 'reverse-video' ? sampleExamples : []));
    try {
      const entries = sitemapEntries();
      expect(entries.find((e) => e.path === '/skills')?.lastModified).toBe('2026-12-28');
      expect(entries.find((e) => e.path === '/skills/reverse-video')?.lastModified).toBe(
        '2026-12-28',
      );

      const watch = watchPath(sample.id);
      // A database snapshot, including an empty one, supersedes build-time entries.
      expect(sitemapEntries([]).some((entry) => entry.path === watch)).toBe(false);
      expect(resolveMarkdownRoute(watch + '.md', undefined, [])).toBeNull();
      const created = { ...sample, id: 'published-after-deploy', title: 'New gallery title' };
      expect(
        resolveMarkdownRoute(watchPath(created.id) + '.md', undefined, [created])?.render?.(),
      ).toContain(created.title);
      expect(resolveMarkdownRoute('/skills.md', undefined, [created])?.render?.()).toContain(
        created.title,
      );
      expect(
        resolveMarkdownRoute('/skills/reverse-video.md', undefined, [created])?.render?.(),
      ).not.toContain(sample.title);
      expect(sitemapEntries([created])).toContainEqual({
        path: watchPath(created.id),
        lastModified: '2026-12-28',
      });

      for (const page of [galleryPath, watch]) {
        expect(entries).toContainEqual({ path: page, lastModified: '2026-12-28' });
        const md = proxy(makeRequest(page + '.md', 'text/html'));
        const accept = proxy(makeRequest(page, 'text/markdown'));
        expect(md.headers.get('link')).toBe('<https://opengen.dev' + page + '>; rel="canonical"');
        expect(accept.headers.get('vary')).toBe('Accept');
        const text = await md.text();
        expect(await accept.text()).toBe(text);
        expect(text).toContain('12,345 views · Dec 28, 2026 · TikTok');
        expect(text).not.toMatch(/\$1\.26|\$0\.70|\| Spend \|/);
        expect(text).toContain(sample.workflow.brief);
        if (page === watch) {
          expect(text).toContain(composerPath(sample.id));
          expect(text).not.toContain(sampleExamples[0]!.title);
        }
      }
      expect(resolveMarkdownRoute(galleryPath + '/unknown.md')).toBeNull();
      expect(resolveMarkdownRoute('/skills/other/examples.md')).toBeNull();
      const detailMd = await proxy(makeRequest('/skills/reverse-video.md', 'text/html')).text();
      expect(detailMd).toContain('- **Reviewed:** 2026-12-28');
      expect(detailMd).toContain('## Side-by-Side Examples (2)');
      expect(detailMd).toContain('Neo-Tokyo Coffee Remix');
      expect(detailMd).toContain(
        'https://media.opengen.dev/skills/reverse-video/v1/newer/replica.mp4',
      );
      expect(detailMd).not.toMatch(/https?:\/\/[^\s`)]+`/);

      const hubMd = await proxy(makeRequest('/skills.md', 'text/html')).text();
      expect(hubMd).toContain('## Featured Side-by-Side Examples (2)');
      expect(hubMd).toContain(watch);
      spy.mockReturnValue([
        sample,
        sample,
        { ...sample, id: 'bad/id' },
        { ...sample, id: 'missing-image', media: { ...sample.media, originalPosterUrl: '' } },
        {
          ...sample,
          id: 'invalid-post',
          source: { ...sample.source, postUrl: 'javascript:alert(1)' },
        },
      ]);
      expect(publishedExamples()).toEqual([sample]);
      spy.mockReturnValue([]);
      expect(sitemapPaths()).not.toContain(galleryPath);
      expect(resolveMarkdownRoute(galleryPath + '.md')).toBeNull();
      expect(resolveMarkdownRoute(watch)).toBeNull();
      expect(hubMd).not.toMatch(/https?:\/\/[^\s`)]+`/);
    } finally {
      spy.mockRestore();
    }

    // SSR rendering via esbuild (matching apps/web Next.js jsx:preserve setup):
    // empty list renders nothing; populated list defaults to newest-first example.
    const ossDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const built = await build({
      entryPoints: [resolve(ossDir, 'apps/web/app/skills/reverse-video-examples.tsx')],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      jsx: 'automatic',
      external: ['react', 'react-dom', 'react/jsx-runtime'],
      plugins: [
        {
          name: 'css-module-stub',
          setup(b) {
            b.onResolve({ filter: /\.css$/ }, (args) => ({
              path: args.path,
              namespace: 'css-stub',
            }));
            b.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({
              contents: 'export default new Proxy({}, { get: (_t, key) => String(key) });',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const requireFromTest = createRequire(import.meta.url);
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    const code = built.outputFiles[0]?.text ?? '';
    new Function('require', 'module', 'exports', code)(requireFromTest, mod, mod.exports);
    const { ReverseVideoExamples } = mod.exports as {
      ReverseVideoExamples: ComponentType<{
        examples: readonly SkillShowcaseExample[];
        onUseBrief: (example: SkillShowcaseExample) => void;
        hub?: boolean;
      }>;
    };
    expect(
      renderToStaticMarkup(
        createElement(ReverseVideoExamples, { examples: [], onUseBrief: () => {} }),
      ),
    ).toBe('');
    const hub = renderToStaticMarkup(
      createElement(ReverseVideoExamples, {
        examples: sampleExamples,
        hub: true,
        onUseBrief: () => {},
      }),
    );
    expect(hub).toContain('View more');
    expect(hub).toContain('12.3K views');
    expect(hub).toContain('data-reel-row="0"');
    expect(hub).toContain('data-reel-row="1"');
    expect(hub).not.toMatch(/<video|role="switch"|\$1\.26|\$0\.70|0 views/);
    for (const ex of sampleExamples) {
      expect(hub).toContain('href="' + watchPath(ex.id) + '"');
      expect(hub).toContain('href="' + composerPath(ex.id) + '"');
      expect(hub.split('id="example-' + ex.id + '"')).toHaveLength(2);
    }
    const html = renderToStaticMarkup(
      createElement(ReverseVideoExamples, { examples: sampleExamples, onUseBrief: () => {} }),
    );
    expect(html).toContain('Original social post vs. OpenGen Reverse Video');
    expect(html).toContain('Neo-Tokyo Coffee Remix');
    expect(html).toContain('Baroque Perfume Replica');
    expect(html).toContain('@thenitrobar');
    expect(html).toContain(
      'https://media.opengen.dev/skills/reverse-video/v1/newer/replica-poster.webp',
    );
    expect(html).toContain('Autoplay');
    expect(html).toContain('data-testid="reverse-video-examples-reel"');
    expect(html).toContain('data-reel-row="0"');
    expect(html).toContain('data-reel-row="1"');
    expect(html).toContain('data-aspect="9:16"');
    expect(html).toContain('data-platform="tiktok"');
    expect(html).toContain('>TikTok<');
    expect(html).toContain(
      'Inspect side-by-side comparison · Original TikTok · Neo-Tokyo Coffee Remix',
    );
    expect(html).toContain('data-duration-seconds="10"');
    expect(html).not.toMatch(/<video[^>]*\bloop\b/);

    // Keep landscape framing for both halves, including direct URLs with no platform label.
    const wideHtml = renderToStaticMarkup(
      createElement(ReverseVideoExamples, {
        examples: [
          {
            ...sampleExamples[0]!,
            id: 'wide-sample',
            source: { ...sampleExamples[0]!.source, platform: 'direct', aspectRatio: '16:9' },
          },
        ],
        onUseBrief: () => {},
      }),
    );
    expect(wideHtml).toContain('data-aspect="16:9"');
    expect(wideHtml).not.toContain('data-aspect="1:1"');
    expect(wideHtml).toContain('data-platform="direct"');
    expect(wideHtml).toContain('>Original<');
    expect(wideHtml).toContain(
      'Inspect side-by-side comparison · Original · Baroque Perfume Replica',
    );
    expect(wideHtml).not.toContain('tileHalfPlatform');
    expect(wideHtml).not.toContain('>Source<');
  });

  it('keeps both comparison videos synced across unequal durations when either replica or original finishes first', async () => {
    class MockVideo implements SyncedVideoLike {
      currentTime = 0;
      duration: number;
      paused = true;
      seeking = false;
      ended = false;
      readyState: number | undefined;
      networkState: number | undefined;
      preload: 'none' | 'metadata' | 'auto' | '' = 'none';
      playCalls = 0;
      pauseCalls = 0;
      loadCalls = 0;
      private listeners = new Map<string, Set<() => void>>();

      constructor(duration: number, readyState?: number, networkState?: number) {
        this.duration = duration;
        this.readyState = readyState;
        this.networkState = networkState;
      }

      load() {
        this.loadCalls += 1;
        this.networkState = 2;
      }

      play() {
        this.playCalls += 1;
        this.paused = false;
        this.ended = false;
        this.emit('play');
        return Promise.resolve();
      }

      pause() {
        this.pauseCalls += 1;
        this.paused = true;
        this.emit('pause');
      }

      finishNaturally() {
        this.currentTime = this.duration;
        this.paused = true;
        this.ended = true;
        // Mirrors HTML5 media spec: browser fires pause (with ended=true) right before ended.
        this.emit('pause');
        this.emit('ended');
      }

      emit(type: string) {
        for (const fn of this.listeners.get(type) ?? []) fn();
      }

      addEventListener(type: string, listener: () => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
      }

      removeEventListener(type: string, listener: () => void) {
        this.listeners.get(type)?.delete(listener);
      }
    }

    // Case 1: Shorter replica (6.38s) vs longer original (6.50s).
    const orig = new MockVideo(6.5);
    const replica = new MockVideo(6.38);
    let playing = false;
    let time = 0;
    let sharedDur = 0;
    const ctrl = attachSyncedVideoPair(orig, replica, {
      fallbackDuration: 6.38,
      onPlayingChange: (next) => {
        playing = next;
      },
      onTimeChange: (next) => {
        time = next;
      },
      onDurationChange: (next) => {
        sharedDur = next;
      },
    });

    orig.emit('loadedmetadata');
    replica.emit('loadedmetadata');
    expect(sharedDur).toBe(6.5);

    ctrl.start();
    await Promise.resolve();
    expect(playing).toBe(true);
    expect(orig.paused).toBe(false);
    expect(replica.paused).toBe(false);

    // Shorter replica reaches end first: original must continue uninterrupted!
    orig.currentTime = 6.38;
    replica.finishNaturally();
    await Promise.resolve();
    expect(orig.paused).toBe(false);
    expect(orig.ended).toBe(false);
    expect(playing).toBe(true);

    // Original plays final segment and finishes -> both loop back to 0 and play again.
    orig.currentTime = 6.45;
    orig.emit('timeupdate');
    expect(time).toBe(6.45);
    orig.finishNaturally();
    await Promise.resolve();
    expect(orig.currentTime).toBe(0);
    expect(replica.currentTime).toBe(0);
    expect(orig.paused).toBe(false);
    expect(replica.paused).toBe(false);
    expect(playing).toBe(true);
    expect(time).toBe(0);

    // Scrubbing past shorter replica clamps replica to 6.38 while original continues playing.
    ctrl.seek(6.42);
    await Promise.resolve();
    expect(orig.currentTime).toBe(6.42);
    expect(replica.currentTime).toBe(6.38);
    expect(orig.paused).toBe(false);
    expect(replica.paused).toBe(true);

    // Manual pause (ended=false) pauses both immediately.
    orig.pause();
    await Promise.resolve();
    expect(orig.paused).toBe(true);
    expect(replica.paused).toBe(true);
    expect(playing).toBe(false);
    ctrl.dispose();

    // Case 2: Shorter original (5.0s) vs longer replica (6.0s).
    const shortOrig = new MockVideo(5.0);
    const longReplica = new MockVideo(6.0);
    let playing2 = false;
    let time2 = 0;
    const ctrl2 = attachSyncedVideoPair(shortOrig, longReplica, {
      fallbackDuration: 5.0,
      onPlayingChange: (next) => {
        playing2 = next;
      },
      onTimeChange: (next) => {
        time2 = next;
      },
      onDurationChange: () => {},
    });

    ctrl2.start();
    await Promise.resolve();
    longReplica.currentTime = 5.0;
    shortOrig.finishNaturally();
    await Promise.resolve();
    expect(longReplica.paused).toBe(false);
    expect(playing2).toBe(true);

    longReplica.currentTime = 5.7;
    longReplica.emit('timeupdate');
    expect(time2).toBe(5.7);

    longReplica.finishNaturally();
    await Promise.resolve();
    expect(shortOrig.currentTime).toBe(0);
    expect(longReplica.currentTime).toBe(0);
    expect(shortOrig.paused).toBe(false);
    expect(longReplica.paused).toBe(false);
    expect(playing2).toBe(true);
    ctrl2.dispose();

    // Case 3: Stale queued `play` task after Pause must not restart the peer video.
    const staleLeft = new MockVideo(8.0);
    const staleRight = new MockVideo(8.0);
    let playing3 = false;
    const ctrl3 = attachSyncedVideoPair(staleLeft, staleRight, {
      fallbackDuration: 8.0,
      onPlayingChange: (next) => {
        playing3 = next;
      },
      onTimeChange: () => {},
      onDurationChange: () => {},
    });
    ctrl3.pause();
    await Promise.resolve();
    // Simulate a stale queued `play` event arriving while staleLeft is already paused.
    staleLeft.emit('play');
    await Promise.resolve();
    expect(staleRight.paused).toBe(true);
    expect(playing3).toBe(false);
    ctrl3.dispose();

    // Case 4: Delayed replica `play()` rejection AFTER async queued `play` events still pauses original and reports error.
    const okOrig = new MockVideo(8.0);
    const brokenReplica = new MockVideo(8.0);
    let rejectReplicaPlay!: (err: Error) => void;
    okOrig.play = () => {
      okOrig.paused = false;
      okOrig.ended = false;
      queueMicrotask(() => okOrig.emit('play'));
      return Promise.resolve();
    };
    brokenReplica.play = () =>
      new Promise<void>((_resolve, reject) => {
        rejectReplicaPlay = reject;
      });
    let playing4 = false;
    let playbackErr: string | null = null;
    const ctrl4 = attachSyncedVideoPair(okOrig, brokenReplica, {
      fallbackDuration: 8.0,
      onPlayingChange: (next) => {
        playing4 = next;
      },
      onTimeChange: () => {},
      onDurationChange: () => {},
      onPlaybackError: (msg) => {
        playbackErr = msg;
      },
    });
    ctrl4.start();
    // Deliver okOrig's queued `play` event BEFORE brokenReplica rejects.
    await Promise.resolve();
    expect(okOrig.paused).toBe(false);
    rejectReplicaPlay(Object.assign(new Error('Unsupported'), { name: 'NotSupportedError' }));
    await Promise.resolve();
    await Promise.resolve();
    expect(okOrig.paused).toBe(true);
    expect(playing4).toBe(false);
    expect(playbackErr).toContain('Unable to play both comparison videos');
    ctrl4.dispose();

    // Case 5: Scrubbing past shorter clip preserves the shared target even when both clips fire async seeking/seeked events.
    const longClip = new MockVideo(10.0);
    const shortClip = new MockVideo(5.0);
    const ctrl5 = attachSyncedVideoPair(longClip, shortClip, {
      fallbackDuration: 10.0,
      onPlayingChange: () => {},
      onTimeChange: () => {},
      onDurationChange: () => {},
    });
    ctrl5.seek(8.0);
    // Simulate browser-queued async seeking/seeked events completing on longClip first, then shortClip.
    longClip.seeking = true;
    longClip.emit('seeking');
    longClip.seeking = false;
    longClip.emit('seeked');
    shortClip.seeking = true;
    shortClip.emit('seeking');
    shortClip.seeking = false;
    shortClip.emit('seeked');
    expect(longClip.currentTime).toBe(8.0);
    expect(shortClip.currentTime).toBe(5.0);
    ctrl5.dispose();

    // Case 6: Showcase tile mode (`waitForBothReady: true`) waits for delayed loading, corrects
    // repeated drift with realistic async seeking/seeked transitions, and loops unequal clips together.
    const tileOrig = new MockVideo(6.0, 4, 1);
    const tileReplica = new MockVideo(Number.NaN, 0, 0);
    let tilePlaying = false;
    let tileDuration = 0;
    const tileCtrl = attachSyncedVideoPair(tileOrig, tileReplica, {
      fallbackDuration: 6.0,
      waitForBothReady: true,
      onPlayingChange: (next) => {
        tilePlaying = next;
      },
      onTimeChange: () => {},
      onDurationChange: (next) => {
        tileDuration = next;
      },
    });

    tileCtrl.start();
    // Repeated start() while waiting must be a no-op (no duplicate load() or premature play()).
    tileCtrl.start();
    expect(tileReplica.preload).toBe('auto');
    expect(tileReplica.loadCalls).toBe(1);
    expect(tileOrig.playCalls).toBe(0);
    expect(tileReplica.playCalls).toBe(0);
    expect(tileOrig.paused).toBe(true);
    expect(tileReplica.paused).toBe(true);
    expect(tilePlaying).toBe(false);

    // Metadata arrives (readyState=1) before frame data: still must not start original early.
    tileReplica.duration = 5.0;
    tileReplica.readyState = 1;
    tileReplica.emit('loadedmetadata');
    expect(tileDuration).toBe(6.0);
    expect(tileOrig.playCalls).toBe(0);

    // Replica buffers first frame -> both clips start synchronously at 0.
    tileReplica.readyState = 2;
    tileReplica.emit('canplay');
    await Promise.resolve();
    expect(tilePlaying).toBe(true);
    expect(tileOrig.paused).toBe(false);
    expect(tileReplica.paused).toBe(false);
    expect(tileOrig.currentTime).toBe(0);
    expect(tileReplica.currentTime).toBe(0);
    expect(tileOrig.playCalls).toBe(1);
    expect(tileReplica.playCalls).toBe(1);

    // Drift #1 with realistic async seeking/seeked lifecycle on replica.
    tileOrig.currentTime = 2.4;
    tileReplica.currentTime = 1.9;
    tileOrig.emit('timeupdate');
    expect(tileReplica.currentTime).toBe(2.4);
    tileReplica.seeking = true;
    tileReplica.emit('seeking');
    tileReplica.seeking = false;
    tileReplica.emit('seeked');

    // Drift #2 verifies pendingSeekSource did not get stuck after async drift correction #1.
    tileOrig.currentTime = 3.6;
    tileReplica.currentTime = 3.1;
    tileOrig.emit('timeupdate');
    expect(tileReplica.currentTime).toBe(3.6);
    tileReplica.seeking = true;
    tileReplica.emit('seeking');
    tileReplica.seeking = false;
    tileReplica.emit('seeked');

    // Shorter 5s replica finishes first -> 6s original finishes uninterrupted; then both restart at 0.
    tileOrig.currentTime = 5.0;
    tileReplica.finishNaturally();
    await Promise.resolve();
    expect(tileOrig.paused).toBe(false);
    expect(tileReplica.paused).toBe(true);
    expect(tileReplica.currentTime).toBe(5.0);

    tileOrig.finishNaturally();
    await Promise.resolve();
    expect(tileOrig.currentTime).toBe(0);
    expect(tileReplica.currentTime).toBe(0);
    expect(tileOrig.paused).toBe(false);
    expect(tileReplica.paused).toBe(false);
    expect(tileOrig.playCalls).toBe(2);
    expect(tileReplica.playCalls).toBe(2);

    // Repeated start() while already playing is a clean no-op.
    tileCtrl.start();
    expect(tileOrig.playCalls).toBe(2);
    expect(tileReplica.playCalls).toBe(2);
    tileCtrl.dispose();

    // Case 7: Pausing or encountering a media error while waiting cancels delayed startup cleanly.
    const cancelOrig = new MockVideo(6.0, 4, 1);
    const cancelReplica = new MockVideo(Number.NaN, 0, 0);
    let cancelPlaying = false;
    const cancelCtrl = attachSyncedVideoPair(cancelOrig, cancelReplica, {
      fallbackDuration: 6.0,
      waitForBothReady: true,
      onPlayingChange: (next) => {
        cancelPlaying = next;
      },
      onTimeChange: () => {},
      onDurationChange: () => {},
    });
    cancelCtrl.start();
    cancelCtrl.pause();
    cancelReplica.duration = 5.0;
    cancelReplica.readyState = 3;
    cancelReplica.emit('canplay');
    await Promise.resolve();
    expect(cancelOrig.playCalls).toBe(0);
    expect(cancelReplica.playCalls).toBe(0);
    expect(cancelPlaying).toBe(false);
    cancelCtrl.dispose();

    const errOrig = new MockVideo(6.0, 4, 1);
    const errReplica = new MockVideo(Number.NaN, 0, 0);
    let errMsg: string | null = null;
    const errCtrl = attachSyncedVideoPair(errOrig, errReplica, {
      fallbackDuration: 6.0,
      waitForBothReady: true,
      onPlayingChange: () => {},
      onTimeChange: () => {},
      onDurationChange: () => {},
      onPlaybackError: (msg) => {
        errMsg = msg;
      },
    });
    errCtrl.start();
    errReplica.emit('error');
    errReplica.readyState = 3;
    errReplica.emit('canplay');
    await Promise.resolve();
    expect(errOrig.playCalls).toBe(0);
    expect(errReplica.playCalls).toBe(0);
    expect(errMsg).toContain('Unable to play both comparison videos');
    errCtrl.dispose();
  });

  it('enriches MCP prompts with inspected private asset keys and builds catalog-valid batch estimates', async () => {
    const prompt = buildReverseVideoMcpPrompt(DEFAULT_REVERSE_VIDEO_BRIEF, 'https://opengen.dev', {
      assetKey: 'inputs/ws-demo/00000000-0000-4000-8000-000000000001.mp4',
      inspectTaskId: '00000000-0000-4000-8000-0000000000aa',
      width: 1080,
      height: 1920,
      durationSeconds: 12.4,
      shotCount: 4,
    });
    expect(prompt).toContain('inputs/ws-demo/00000000-0000-4000-8000-000000000001.mp4');
    expect(prompt).toContain('media_task_get(id="00000000-0000-4000-8000-0000000000aa")');
    expect(prompt).toContain('do not re-upload or call inspect_video again');
    expect(prompt).toContain('1080×1920');
    expect(prompt).toContain('12.4s');
    expect(prompt).toContain('4 detected cuts');

    const exampleRequests = buildExampleEstimateRequests({
      id: 'ex-1',
      skillSlug: 'reverse-video',
      publishedAt: '2026-12-20',
      title: 'Test Example',
      summary: 'Test',
      mode: 'remix',
      source: {
        platform: 'tiktok',
        postUrl: 'https://www.tiktok.com/@demo/video/1',
        authorHandle: '@demo',
        caption: 'demo',
        aspectRatio: '9:16',
        durationSeconds: 15,
      },
      media: {
        originalVideoUrl: 'https://media.opengen.dev/a.mp4',
        originalPosterUrl: 'https://media.opengen.dev/a.webp',
        replicaVideoUrl: 'https://media.opengen.dev/b.mp4',
        replicaPosterUrl: 'https://media.opengen.dev/b.webp',
        replicaDurationSeconds: 15,
      },
      workflow: {
        brief: 'Test brief',
        models: ['google/nano-banana-3', 'bytedance/seedance-2.5'],
        renderMode: 'timeline',
        shotCount: 3,
      },
    });
    const exampleBatch = estimateGenerationPricingBatch(
      exampleRequests.map((req) => ({
        modelId: req.modelId,
        operation: req.operation as 'text-to-image' | 'image-to-video' | 'text-to-audio',
        billing: req.billing,
        input: { ...req.input },
      })),
    );
    expect(exampleBatch.estimates).toHaveLength(5);
    expect((exampleBatch.totalLowestEstimatedCostMicros ?? 0) > 0).toBe(true);

    const inspectedRequests = buildInspectedClipEstimateRequests({
      probe: { durationSeconds: 9.5, width: 1080, height: 1920, fps: 30, hasAudio: true },
      shots: [
        { index: 0, startSeconds: 0, endSeconds: 4.5, durationSeconds: 4.5, midSeconds: 2.25 },
        { index: 1, startSeconds: 4.5, endSeconds: 9.5, durationSeconds: 5.0, midSeconds: 7.0 },
      ],
    });
    const inspectedBatch = estimateGenerationPricingBatch(
      inspectedRequests.map((req) => ({
        modelId: req.modelId,
        operation: req.operation as 'text-to-image' | 'image-to-video' | 'text-to-audio',
        billing: req.billing,
        input: { ...req.input },
      })),
    );
    expect(inspectedBatch.estimates).toHaveLength(4);
    expect((inspectedBatch.totalLowestEstimatedCostMicros ?? 0) > 0).toBe(true);

    // Full shot duration quoting: preserves up to 30s per shot and splits longer shots into
    // catalog-valid segments whose sum equals the full inspected duration.
    expect(splitShotDurationSeconds(30)).toEqual([30]);
    expect(splitShotDurationSeconds(30.4)).toEqual([27, 4]);
    expect(splitShotDurationSeconds(32)).toEqual([28, 4]);
    expect(splitShotDurationSeconds(45)).toEqual([30, 15]);
    expect(splitShotDurationSeconds(65)).toEqual([30, 30, 5]);

    const longClipPlan = buildInspectedClipEstimatePlan({
      probe: { durationSeconds: 45, width: 1080, height: 1920, fps: 30, hasAudio: true },
      shots: [{ index: 0, startSeconds: 0, endSeconds: 45, durationSeconds: 45, midSeconds: 22.5 }],
    });
    expect(longClipPlan.quotedDurationSeconds).toBe(45);
    expect(longClipPlan.videoSegmentCount).toBe(2);
    const longClipBatch = estimateGenerationPricingBatch(
      longClipPlan.requests.map((req) => ({
        modelId: req.modelId,
        operation: req.operation as 'text-to-image' | 'image-to-video' | 'text-to-audio',
        billing: req.billing,
        input: { ...req.input },
      })),
    );
    expect((longClipBatch.totalLowestEstimatedCostMicros ?? 0) > 0).toBe(true);

    // Chunks >20 requests across multiple batch estimator calls and sums totals cleanly.
    const multiShotPlan = buildInspectedClipEstimatePlan({
      probe: { durationSeconds: 100, width: 1080, height: 1920, fps: 30, hasAudio: false },
      shots: Array.from({ length: 22 }, (_, i) => ({
        index: i,
        startSeconds: i * 4.5,
        endSeconds: (i + 1) * 4.5,
        durationSeconds: 4.5,
        midSeconds: i * 4.5 + 2.25,
      })),
    });
    expect(multiShotPlan.requests.length).toBe(23);
    const batchCalls: number[] = [];
    const chunkedEstimate = await fetchWorkflowBatchEstimate(multiShotPlan, {
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { requests: unknown[] };
        batchCalls.push(body.requests.length);
        return new Response(
          JSON.stringify({
            totalEstimatedCostMicros: body.requests.length * 100_000,
            totalRecommendedMaxCostMicros: body.requests.length * 120_000,
            unknownEstimateCount: 0,
            estimates: body.requests.map(() => ({
              modelId: 'bytedance/seedance-2.5',
              operation: 'image-to-video',
              selected: { estimatedCostMicros: 100_000 },
            })),
          }),
          { status: 200 },
        );
      },
    });
    expect(batchCalls).toEqual([20, 3]);
    expect(chunkedEstimate.totalEstimatedMicros).toBe(2_300_000);
    expect(chunkedEstimate.quotedDurationSeconds).toBe(110);
  });

  it('registers browser media inspect proxy routes with 60s Vercel timeout', async () => {
    expect(mediaInspectMaxDuration).toBe(60);
    expect(mediaTaskMaxDuration).toBe(60);
    expect(mediaTaskLookupMaxDuration).toBe(60);
    expect(assetsMaxDuration).toBe(60);
    expect(typeof mediaInspectPost).toBe('function');
    expect(typeof mediaTaskGet).toBe('function');
    expect(typeof mediaTaskLookupGet).toBe('function');
  });
});
