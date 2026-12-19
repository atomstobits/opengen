import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REVERSE_VIDEO_BRIEF,
  SAMPLE_BATCH_ESTIMATE_REQUEST,
  buildReverseVideoMcpPrompt,
  buildReverseVideoPipelineSteps,
  detectSourceUrlPlatform,
  findPublishedMcpSkill,
  listPublishedMcpSkills,
  resolveCanvasDimensions,
} from '../apps/web/app/skills/skill-catalog-ui';
import { estimateGenerationPricingBatch } from '@media-router/catalog';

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
});
