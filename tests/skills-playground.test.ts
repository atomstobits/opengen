import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { estimateGenerationPricingBatch } from '@media-router/catalog';
import nextConfig from '../apps/web/next.config';
import { proxy } from '../apps/web/proxy';
import { GET as llmsGet } from '../apps/web/app/llms.txt/route';
import { GET as docsLlmsGet } from '../apps/web/app/docs/llms.txt/route';
import { GET as llmsFullGet } from '../apps/web/app/llms-full.txt/route';
import { GET as skillMdGet } from '../apps/web/app/skills/[slug]/SKILL.md/route';
import {
  sitemapPaths,
  skillDetailStructuredData,
  skillsHubStructuredData,
} from '../apps/web/app/seo';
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

    const llmsFullText = await llmsFullGet().text();
    expect(llmsFullText).toContain('# OpenGen MCP Skills Playground');
    expect(llmsFullText).toContain('# Reverse Video — OpenGen MCP Skill');
    expect(llmsFullText).toContain('## 6-Step MCP Execution Pipeline');
  });
});
