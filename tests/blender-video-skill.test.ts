import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CODE_VIDEO_FPS,
  CODE_VIDEO_MAX_SECONDS,
  CODE_VIDEO_MIN_RENDER_SECONDS,
  DEFAULT_SCRIPT_CHECK_DAILY_LIMIT,
  DEFAULT_UNFUNDED_SCRIPT_CHECK_LIMIT,
  blenderVideoPrompt,
  codeVideoRatios,
  codeVideoResolutions,
  skillBySlug,
} from '@media-router/contracts';
import { GPU_HOUR_USD_MICROS, catalog, usualCodeVideoMicros } from '@media-router/catalog';
import { buildApp } from '../apps/server/src/app';
import { resolveMarkdownRoute } from '../apps/web/app/agentic-markdown';
import { sitemapPaths } from '../apps/web/app/seo';
import {
  SKILLS_HUB_FAQS,
  findPublishedMcpSkill,
  listPublishedMcpSkills,
} from '../apps/web/app/skills/skill-catalog-ui';

const origin = 'https://opengen.dev';
beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', origin));
afterEach(() => vi.unstubAllEnvs());
const wish = {
  brief: 'Our logo, a copper hexagon, turns once and stops.',
  duration: 8,
  aspectRatio: '9:16',
  resolution: '720p',
} as const;

describe('Blender Video skill', () => {
  it('gives the agent the same limits, sizes and prices as the product', () => {
    const skill = skillBySlug('blender-video', origin)!;
    expect(skill).toContain(`1 to ${CODE_VIDEO_MAX_SECONDS} whole seconds`);
    expect(skill).toContain(`\`FPS\` (${CODE_VIDEO_FPS})`);
    expect(skill).toContain(`$${(GPU_HOUR_USD_MICROS / 1e6).toFixed(2)} an hour`);
    expect(skill).toContain(`minimum of ${CODE_VIDEO_MIN_RENDER_SECONDS} seconds`);
    expect(skill).toContain(
      `never had credit has ${DEFAULT_UNFUNDED_SCRIPT_CHECK_LIMIT} checks, every other one has ${DEFAULT_SCRIPT_CHECK_DAILY_LIMIT} in 24 hours`,
    );
    for (const value of [...codeVideoResolutions, ...codeVideoRatios])
      expect(skill, value).toContain(`\`${value}\``);
    for (const id of [
      'opengen/blender-render',
      'anthropic/claude-opus-5.6',
      'openai/gpt-6.3-astra',
      'openai/gpt-6.2-astra',
    ]) {
      expect(skill).toContain(id);
      expect(
        catalog.routes.some(
          (route) => route.modelId === id && route.operations.includes('code-to-video'),
        ),
        id,
      ).toBe(true);
    }
  });

  it('asks for a free check first and for a yes before anything is charged', () => {
    const skill = skillBySlug('blender-video', origin)!;
    const places = [
      'Call `check_blender_script`',
      'Call `estimate_cost`',
      'Wait for a clear yes',
      'Call `generate`',
    ].map((text) => skill.indexOf(text));
    expect(places.every((place) => place > 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(skill).toContain('Never use a new key to recover');
  });

  it('turns a wish into a prompt that names the skill, the check and the approval', () => {
    const prompt = blenderVideoPrompt(wish, origin);
    for (const text of [
      `${origin}/mcp`,
      `${origin}/skills/blender-video/SKILL.md`,
      'opengen://skills/blender-video',
      wish.brief,
      '8 seconds',
      '9:16',
      '720p',
      'check_blender_script',
      'estimate_cost',
      'only after I say yes',
    ])
      expect(prompt).toContain(text);
    expect(blenderVideoPrompt({}, origin)).toContain('Ask me what the video should show');
    expect(blenderVideoPrompt({}, origin)).not.toContain('undefined');
  });

  it('offers the same prompt inside every MCP client', async () => {
    const app = await buildApp({ publicUrl: origin, env: { NODE_ENV: 'test' } });
    const rpc = async (method: string, params: Record<string, unknown> = {}) => {
      const answer = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      });
      return answer.json().result;
    };
    try {
      const { prompts } = await rpc('prompts/list');
      expect(prompts.map((item: { name: string }) => item.name)).toContain('blender-video');
      const { messages } = await rpc('prompts/get', {
        name: 'blender-video',
        arguments: { ...wish, duration: '8' },
      });
      expect(messages[0].content.text).toBe(blenderVideoPrompt(wish, origin));
      const { contents } = await rpc('resources/read', { uri: 'opengen://skills/blender-video' });
      expect(contents[0].text).toBe(skillBySlug('blender-video', origin));
    } finally {
      await app.close();
    }
  });

  it('has its own page, and search data that fits a result', () => {
    expect(listPublishedMcpSkills().map((item) => item.slug)).toEqual([
      'reverse-video',
      'blender-video',
    ]);
    const card = findPublishedMcpSkill('blender-video')!;
    expect(card.seoTitle.length).toBeLessThanOrEqual(60);
    expect(card.seoTitle.match(/OpenGen/g)).toHaveLength(1);
    expect(card.seoDescription.length).toBeLessThanOrEqual(165);
    expect(card.tools).toContain('check_blender_script');
    expect(card.tools).not.toContain('inspect_video');
    expect(sitemapPaths()).toContain('/skills/blender-video');
    expect(SKILLS_HUB_FAQS[0]!.answer).toContain('Blender Video');
    const cost = card.faqs.find((item) => item.question === 'What does it cost?')!.answer;
    const route = catalog.routes.find((item) => item.modelId === 'opengen/blender-render')!;
    expect(cost).toContain(`$${(GPU_HOUR_USD_MICROS / 1e6).toFixed(2)} per GPU hour`);
    expect(cost).toContain(`minimum of ${CODE_VIDEO_MIN_RENDER_SECONDS} seconds`);
    expect(cost).toContain(`$${(usualCodeVideoMicros(route)! / 1e6).toFixed(2)}`);
    const checks = card.faqs.find((item) => item.question.includes('free checks'))!.answer;
    expect(checks).toContain(`${DEFAULT_UNFUNDED_SCRIPT_CHECK_LIMIT} checks`);
    expect(checks).toContain(`${DEFAULT_SCRIPT_CHECK_DAILY_LIMIT} in 24 hours`);
  });

  it('describes its own steps in Markdown, not the ones of Reverse Video', () => {
    const page = resolveMarkdownRoute('/skills/blender-video.md')!.render!();
    expect(page).toContain('# Blender Video');
    expect(page).toContain('`check_blender_script`');
    expect(page).toContain('POST /v1/media/check-script');
    expect(page).toContain(blenderVideoPrompt({}, origin));
    for (const other of ['inspect_video', 'diff_video', 'visual diff QA'])
      expect(page, other).not.toContain(other);
    const reverse = resolveMarkdownRoute('/skills/reverse-video.md')!.render!();
    expect(reverse).toContain('## 6-Step MCP Execution Pipeline');
    expect(reverse).not.toContain('check_blender_script');
    const hub = resolveMarkdownRoute('/skills.md')!.render!();
    expect(hub).toContain('Published MCP Skills (2)');
    expect(hub).toContain(`${origin}/skills/blender-video/SKILL.md`);
  });
});
