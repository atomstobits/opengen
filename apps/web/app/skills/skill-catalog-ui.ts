import { featureSkillSlugs, skillCatalog, type SkillSummary } from '@media-router/contracts';
import {
  DEFAULT_REVERSE_VIDEO_BRIEF,
  REVERSE_VIDEO_PRESETS,
  SAMPLE_BATCH_ESTIMATE_REQUEST,
  SKILLS_HUB_FAQS,
  buildReverseVideoMcpPrompt,
  buildReverseVideoPipelineSteps,
  detectSourceUrlPlatform,
  resolveCanvasDimensions,
  type DetectedSourcePlatform,
  type InspectedVideoPromptContext,
  type McpPipelineStepSpec,
  type ReverseVideoAspect,
  type ReverseVideoBriefState,
  type ReverseVideoBudgetCap,
  type ReverseVideoPreset,
  type ReverseVideoRenderPreference,
  type ReverseVideoSourceMode,
  type ReverseVideoWorkMode,
  type SkillFaqItem,
} from './reverse-video-brief';

export {
  DEFAULT_REVERSE_VIDEO_BRIEF,
  REVERSE_VIDEO_PRESETS,
  SAMPLE_BATCH_ESTIMATE_REQUEST,
  SKILLS_HUB_FAQS,
  buildReverseVideoMcpPrompt,
  buildReverseVideoPipelineSteps,
  detectSourceUrlPlatform,
  resolveCanvasDimensions,
  type DetectedSourcePlatform,
  type InspectedVideoPromptContext,
  type McpPipelineStepSpec,
  type ReverseVideoAspect,
  type ReverseVideoBriefState,
  type ReverseVideoBudgetCap,
  type ReverseVideoPreset,
  type ReverseVideoRenderPreference,
  type ReverseVideoSourceMode,
  type ReverseVideoWorkMode,
  type SkillFaqItem,
};

export interface McpSkillCatalogCard {
  slug: string;
  title: string;
  seoTitle: string;
  seoDescription: string;
  badge: string;
  tagline: string;
  summary: string;
  mcpPromptName: string;
  resourceUri: string;
  skillDocPath: string;
  reviewedAt: string;
  tools: readonly string[];
  zeroInstallNote: string;
  /** Set when the skill has steps of its own. Without it, pages show the ones of Reverse Video. */
  steps?: readonly SkillStep[];
  faqs: readonly SkillFaqItem[];
}

export interface SkillStep {
  title: string;
  /** Absent when the user's own agent does the step without us. */
  tool?: string;
  restEndpoint?: string;
  billing: string;
  detail: string;
}

export const SKILLS_HUB_SEO = {
  title: 'Video Remix with AI Agents | OpenGen MCP Skills',
  description:
    'Remix a reference video with Claude, ChatGPT or Codex. Compare originals and remixes, build a free brief and approve the price before generation.',
  reviewedAt: '2026-12-21',
} as const;

export const REVERSE_VIDEO_FAQS: readonly SkillFaqItem[] = [
  {
    question: 'What does the Reverse Video MCP skill do end to end?',
    answer:
      'Your MCP assistant ingests a reference video into private workspace storage, calls inspect_video to extract probe dimensions, shot cuts, beats, and a keyframe contact sheet, builds a shot-by-shot replication or remix plan, quotes every planned image/video/audio job via batch estimate_cost, generates approved shots on OpenGen, composites the final MP4 with render_composition, and runs diff_video QA.',
  },
  {
    question: 'Do I need FFmpeg, HyperFrames CLI, or a local browser installed?',
    answer:
      'No. All media inspection, clip trimming, FFmpeg timeline assembly (Stage 2A), headless HTML/CSS/SVG motion graphics composition (Stage 2B, noNetwork=true, no GSAP), and SSIM/PSNR visual diffing run server-side through OpenGen MCP.',
  },
  {
    question: 'Which video URLs, uploads, and formats can Reverse Video ingest?',
    answer:
      'Direct HTTPS MP4, WebM, and QuickTime MOV URLs (up to 100 MiB and 3 safe redirects), chat attachments via upload_attachment, local files via presigned PUT (upload_asset), and supported public TikTok, YouTube, Instagram, X, and LinkedIn post URLs on hosted gateways with a configured social video resolver.',
  },
  {
    question: 'How much does Reverse Video cost, and when am I billed?',
    answer:
      'Discovery and batch cost quotes are free ($0), and with a free Google or GitHub account you can inspect up to 2 social links and 10 uploaded clips of up to 2 minutes each (inspect_video) in the browser or via MCP. Additional social links, trimming, rendering and comparing videos need workspace credit, and cost nothing extra within fair-use limits. You only pay standard OpenGen model rates (or $0 OpenGen markup with BYOK) for image, video, and audio generations after approving the itemized batch quote and spend cap.',
  },
  {
    question: 'Why does Reverse Video run via MCP instead of in the browser Model Playground?',
    answer:
      'Reverse engineering a multi-shot video requires reasoning over contact sheets, writing per-shot prompts, selecting models, checking a multi-job budget, and reviewing visual diffs. Running via MCP lets your own Claude, ChatGPT, Cursor, Claude Code, or Codex assistant orchestrate those decisions directly with zero extra LLM markup.',
  },
  {
    question: 'Are uploaded source videos and rendered MP4 outputs private?',
    answer:
      'Yes. Every uploaded reference asset, contact sheet, intermediate clip, and final rendered MP4 remains private to your OpenGen workspace and is served only via short-lived signed /media/:token links. The isolated media runner holds zero database credentials or provider API keys.',
  },
];

export const BLENDER_VIDEO_STEPS: readonly SkillStep[] = [
  {
    title: 'Write the script',
    billing: 'Your own Claude, ChatGPT or Codex',
    detail:
      'Your agent turns your wish into a Blender Python script. The skill tells it what our Blender offers and what usually goes wrong.',
  },
  {
    title: 'Check it for free',
    tool: 'check_blender_script',
    restEndpoint: 'POST /v1/media/check-script',
    billing: 'Free',
    detail:
      'We run the script and send back up to eleven pictures. We also measure problems such as words that are cut off or too small. If the script stops, you get the line and what to change.',
  },
  {
    title: 'Agree on the price',
    tool: 'estimate_cost',
    restEndpoint: 'POST /v1/pricing/estimate',
    billing: 'Free',
    detail: 'Your agent shows you the pictures and the price, and waits for your yes.',
  },
  {
    title: 'Render the video',
    tool: 'generate',
    restEndpoint: 'POST /v1/generations',
    billing: 'GPU time by the second',
    detail: 'You get the MP4, the script and the Blender file, so you can go on working by hand.',
  },
];

export const BLENDER_VIDEO_FAQS: readonly SkillFaqItem[] = [
  {
    question: 'Do I need Blender on my computer?',
    answer:
      'No. Your agent writes the script and OpenGen runs it in Blender 5.2 on its own machines. You also get the Blender file, so you can open the scene in Blender later if you want to.',
  },
  {
    question: 'What does it cost?',
    answer:
      'Checking a script is free. The render costs $4.00 per GPU hour, billed by the second with a minimum of 60 seconds. A usual 5-second video in 1080p costs about $0.15. Your agent shows you the price first and waits for your yes.',
  },
  {
    question: 'How many free checks do I get?',
    answer:
      'A workspace that never had credit has 10 checks. Every other workspace has 50 in 24 hours, also when its balance is zero now. A check that fails because of a problem on our side does not count.',
  },
  {
    question: 'Which agents can do this?',
    answer:
      'Claude, ChatGPT, Claude Code, Codex, Cursor and any other agent that can use an MCP server and write Python. Agents without MCP can use the REST API or the OpenGen CLI.',
  },
  {
    question: 'What works well as a Blender script?',
    answer:
      'Logo reveals, animated charts, titles, product turns, diagrams and abstract loops: anything where words, numbers and shapes must be exact. For filmed people, animals or places, a video model is the better choice.',
  },
  {
    question: 'Can OpenGen write the script for me?',
    answer:
      'Yes. Choose Claude Opus 5.6, GPT-6.3 Astra or GPT-6.2 Astra on OpenGen and describe the video. The model writes the script, looks at the pictures and corrects it. You then pay for its tokens as well as the GPU time.',
  },
];

export const MCP_FEATURE_SKILLS: readonly McpSkillCatalogCard[] = [
  {
    slug: 'reverse-video',
    title: 'Reverse Video',
    seoTitle: 'Reverse Video MCP Skill — Inspect, Remix & Render | OpenGen',
    seoDescription:
      'Break down any reference video via MCP with zero local installs. Inspect shots, batch-quote models, render FFmpeg or HTML/CSS/SVG cuts, and run diff QA.',
    badge: 'MCP-only · Zero local installs',
    tagline:
      'Break down any reference video into shots, quote the whole plan, and recreate or remix it.',
    summary:
      'Your MCP assistant ingests a reference video (social URL, direct link, or upload), inspects shot cuts and pacing server-side, quotes all planned image/video/audio generations in one batch, generates approved shots on OpenGen, composites timeline or headless HTML/CSS/SVG motion graphics, and runs visual diff QA.',
    mcpPromptName: 'reverse-video',
    resourceUri: 'opengen://skills/reverse-video',
    skillDocPath: '/skills/reverse-video/SKILL.md',
    reviewedAt: '2026-12-19',
    tools: [
      'upload_asset',
      'inspect_video',
      'find_models',
      'estimate_cost',
      'prepare_video_clip',
      'generate',
      'render_composition',
      'diff_video',
    ],
    zeroInstallNote:
      'Runs 100% server-side through OpenGen MCP — no local FFmpeg, Chromium, Python, or rendering CLIs.',
    faqs: REVERSE_VIDEO_FAQS,
  },
  {
    slug: 'blender-video',
    title: 'Blender Video',
    seoTitle: 'Blender Skill for Claude, ChatGPT & Codex | OpenGen',
    seoDescription:
      'Your AI agent writes a Blender script. OpenGen checks it for free, shows you pictures and renders the video on a GPU. You need no Blender of your own.',
    badge: 'No Blender install',
    tagline:
      'Your agent writes a Blender script, checks it for free and renders the video on our GPUs.',
    summary:
      'Your agent writes the scene as a Blender Python script, checks it for free with pictures and measured problems, agrees on the GPU price with you and renders the video.',
    mcpPromptName: 'blender-video',
    resourceUri: 'opengen://skills/blender-video',
    skillDocPath: '/skills/blender-video/SKILL.md',
    reviewedAt: '2026-12-26',
    tools: [
      'check_blender_script',
      'media_task_get',
      'estimate_cost',
      'generate',
      'job_get',
      'render_composition',
    ],
    zeroInstallNote: 'Blender runs on OpenGen. You install nothing.',
    steps: BLENDER_VIDEO_STEPS,
    faqs: BLENDER_VIDEO_FAQS,
  },
];

export function listPublishedMcpSkills(): readonly McpSkillCatalogCard[] {
  const published = new Set(featureSkillSlugs);
  const bySlug = new Map<string, SkillSummary>(skillCatalog.map((item) => [item.slug, item]));
  return MCP_FEATURE_SKILLS.filter((skill) => published.has(skill.slug)).map((skill) => {
    const manifest = bySlug.get(skill.slug);
    return manifest ? { ...skill, summary: manifest.description } : skill;
  });
}

export function findPublishedMcpSkill(slug: string): McpSkillCatalogCard | null {
  return listPublishedMcpSkills().find((item) => item.slug === slug) ?? null;
}
