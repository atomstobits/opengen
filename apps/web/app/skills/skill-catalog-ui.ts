import {
  reverseVideoInstructions,
  featureSkillSlugs,
  skillCatalog,
  type SkillSummary,
} from '@media-router/contracts';

export type ReverseVideoSourceMode = 'url' | 'attachment' | 'local';
export type ReverseVideoWorkMode = 'replicate' | 'remix';
export type ReverseVideoAspect = 'match' | '9:16' | '16:9' | '1:1';
export type ReverseVideoRenderPreference = 'auto' | 'timeline' | 'composition';
export type ReverseVideoBudgetCap = 'ask' | '2' | '5' | '10' | '25';

export interface ReverseVideoBriefState {
  sourceMode: ReverseVideoSourceMode;
  sourceUrl: string;
  localFileHint: string;
  workMode: ReverseVideoWorkMode;
  reuseVisuals?: boolean;
  reuseAudio?: boolean;
  brief: string;
  aspectRatio: ReverseVideoAspect;
  renderPreference: ReverseVideoRenderPreference;
  includeDiffQa: boolean;
  budgetCap: ReverseVideoBudgetCap;
}

export interface ReverseVideoPreset {
  id: string;
  label: string;
  tagline: string;
  state: Partial<ReverseVideoBriefState>;
}

export interface SkillFaqItem {
  question: string;
  answer: string;
}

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

export interface InspectedVideoPromptContext {
  assetKey: string;
  inspectTaskId?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  shotCount?: number;
}

export const SKILLS_HUB_SEO = {
  title: 'Video Remix with AI Agents | OpenGen MCP Skills',
  description:
    'Remix a reference video with Claude, ChatGPT or Codex. Compare originals and remixes, build a free brief and approve the price before generation.',
  reviewedAt: '2026-12-21',
} as const;

export const SKILLS_HUB_FAQS: readonly SkillFaqItem[] = [
  {
    question: 'What are OpenGen Skills?',
    answer:
      'OpenGen Skills are reusable instructions for AI agents. They use Model Context Protocol (MCP) to combine multiple tools in one workflow. Reverse Video takes a reference clip through shot planning, cost approval, generation and final assembly. Blender Video lets your agent write a 3D scene as a script, check it for free and render it on our GPUs.',
  },
  {
    question: 'What does Reverse Video do?',
    answer:
      'Reverse Video breaks a reference clip into shots so your AI agent can recreate its timing and camera work or apply a new visual style. By default it regenerates every visual and sound. Request reuse of specific assets in your brief. Review the plan and cost before generation.',
  },
  {
    question: 'Can I try Reverse Video for free?',
    answer:
      'Yes, up to the plan and its price. You can watch examples, build a brief, copy the prompt template and check sample prices without an account. With a free Google or GitHub account, you can inspect up to 2 social video links and 10 uploaded clips (up to 2 minutes each) right in your browser or through your MCP agent and price the full plan. Making the video needs workspace credit. Free image generations do not cover a complete video.',
  },
  {
    question: 'What can I use as a reference?',
    answer:
      'Use a clip you own or have permission to adapt. Paste a public HTTPS video or social post link (TikTok, Instagram, YouTube, X or LinkedIn), upload an MP4/MOV/WebM clip in your browser for a free inspection preview, attach a clip in a supported chat, or give a local file path to a coding agent. Selecting a local file starts upload and inspection right away; pasted URLs are not imported until you click Inspect or submit from your agent.',
  },
  {
    question: 'How is the MCP Skills Playground different from the Model Playground?',
    answer:
      'The Model Playground (/playground) runs one exact image, video, or audio model directly in your browser. The MCP Skills Playground (/skills) is MCP-only: it prepares briefs, live MCP tool payloads, and setup snippets for multi-step workflows orchestrated by your own MCP assistant (Claude, ChatGPT, Cursor, Claude Code, or Codex) with $0 OpenGen LLM markup.',
  },
  {
    question: 'Do OpenGen MCP skills require installing local CLIs, FFmpeg, or Chromium?',
    answer:
      'No. Video ingestion, inspection (inspect_video), clip trimming (prepare_video_clip), timeline or headless HTML/CSS/SVG rendering (render_composition), and visual diff QA (diff_video) all run server-side inside OpenGen’s isolated zero-secret media runner.',
  },
  {
    question: 'How do pricing and cost approvals work for MCP skills?',
    answer:
      'Catalog discovery, SKILL.md inspection, and batch cost quotes (estimate_cost / POST /v1/pricing/estimate/batch) are free with zero login required. With a free Google or GitHub account and no credit, you can also inspect up to 2 social links and 10 uploaded videos (up to 2 minutes each) in the browser or via MCP. Once you have added credit, video processing is included within fair-use limits. Billable model generations only run after you approve the itemized batch quote and spend ceiling.',
  },
  {
    question: 'Which AI assistants and MCP clients work with OpenGen Skills?',
    answer:
      'Any Streamable HTTP MCP client supporting OAuth 2.1 DCR + PKCE or Bearer keys works with OpenGen /mcp, including Claude, ChatGPT, Claude Code, Cursor, and Codex. Local workflows can also download /skills/reverse-video/SKILL.md or /skills/blender-video/SKILL.md, or read the same files as MCP resources (opengen://skills/reverse-video and opengen://skills/blender-video).',
  },
];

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

export const DEFAULT_REVERSE_VIDEO_BRIEF: ReverseVideoBriefState = {
  sourceMode: 'url',
  sourceUrl: 'https://www.tiktok.com/@creator/video/7400000000000000000',
  localFileHint: './reference-clip.mp4',
  workMode: 'remix',
  brief:
    'Keep the exact shot timing, hook cadence, and camera framing, but restyle the footage into a nocturnal neo-Tokyo specialty coffee launch with crisp kinetic lower-third captions.',
  aspectRatio: 'match',
  renderPreference: 'auto',
  includeDiffQa: true,
  budgetCap: '5',
};

export const REVERSE_VIDEO_PRESETS: readonly ReverseVideoPreset[] = [
  {
    id: 'themed-remix',
    label: 'Themed Remix',
    tagline: 'Keep pacing & cuts, restyle visuals and narration',
    state: {
      sourceMode: 'url',
      workMode: 'remix',
      aspectRatio: 'match',
      renderPreference: 'auto',
      includeDiffQa: true,
      budgetCap: '5',
      brief:
        'Keep the exact shot timing, hook cadence, and camera framing, but restyle the footage into a nocturnal neo-Tokyo specialty coffee launch with crisp kinetic lower-third captions.',
    },
  },
  {
    id: 'faithful-replica',
    label: 'Faithful Replica',
    tagline: 'Match framing, shot rhythm, and typography cleanly',
    state: {
      sourceMode: 'url',
      workMode: 'replicate',
      aspectRatio: 'match',
      renderPreference: 'composition',
      includeDiffQa: true,
      budgetCap: '10',
      brief:
        'Recreate the reference video as closely as possible — clean plates without burned-in source text, matched shot durations, and crisp HTML/CSS/SVG title overlays rendered via Stage 2B.',
    },
  },
  {
    id: 'social-ad-adapt',
    label: '9:16 Social Ad',
    tagline: 'Adapt a reference reel for a new product & voiceover',
    state: {
      sourceMode: 'attachment',
      workMode: 'remix',
      aspectRatio: '9:16',
      renderPreference: 'auto',
      includeDiffQa: true,
      budgetCap: '5',
      brief:
        'Adapt the attached reference reel into a 9:16 vertical product showcase with a fresh 3-beat voiceover script, clean anchor still plates first, and a pilot speaking shot before rendering the full cut.',
    },
  },
];

export interface DetectedSourcePlatform {
  label: string;
  kind: 'social' | 'direct' | 'unknown';
}

export function detectSourceUrlPlatform(rawUrl: string): DetectedSourcePlatform | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      return { label: 'TikTok URL', kind: 'social' };
    }
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
      return { label: 'YouTube URL', kind: 'social' };
    }
    if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
      return { label: 'Instagram URL', kind: 'social' };
    }
    if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com')) {
      return { label: 'X / Twitter URL', kind: 'social' };
    }
    if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
      return { label: 'LinkedIn URL', kind: 'social' };
    }
    if (/\.(mp4|mov|webm)(?:$|\?)/i.test(parsed.pathname)) {
      return { label: 'Direct video HTTPS URL', kind: 'direct' };
    }
    return { label: 'Public HTTPS URL', kind: 'unknown' };
  } catch {
    return null;
  }
}

export function resolveCanvasDimensions(aspect: ReverseVideoAspect): {
  width: number;
  height: number;
  label: string;
} {
  switch (aspect) {
    case '9:16':
      return { width: 1080, height: 1920, label: '1080×1920 (9:16 vertical)' };
    case '16:9':
      return {
        width: 1920,
        height: 1080,
        label: '1920×1080 (16:9 widescreen)',
      };
    case '1:1':
      return { width: 1080, height: 1080, label: '1080×1080 (1:1 square)' };
    default:
      return {
        width: 1080,
        height: 1920,
        label: 'Match inspected source canvas',
      };
  }
}

export function buildReverseVideoMcpPrompt(
  state: ReverseVideoBriefState,
  origin: string,
  inspected?: InspectedVideoPromptContext | null,
): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const skillUrl = `${cleanOrigin}/skills/reverse-video/SKILL.md`;
  const inspectedDetails = inspected
    ? [
        inspected.width && inspected.height ? `${inspected.width}×${inspected.height}` : null,
        inspected.durationSeconds ? `${inspected.durationSeconds.toFixed(1)}s` : null,
        inspected.shotCount ? `${inspected.shotCount} detected cuts` : null,
      ]
        .filter(Boolean)
        .join(', ')
    : '';
  const sourceLine = inspected
    ? inspected.inspectTaskId
      ? `Already ingested private workspace assetKey: ${inspected.assetKey}${inspectedDetails ? ` (${inspectedDetails})` : ''}. Completed browser inspection task ID: ${inspected.inspectTaskId} (retrieve via media_task_get instead of re-uploading or re-running inspect_video).`
      : `Already ingested private workspace assetKey: ${inspected.assetKey}${inspectedDetails ? ` (${inspectedDetails})` : ''}. Reuse this assetKey directly with inspect_video instead of re-uploading.`
    : state.sourceMode === 'url'
      ? `Source video URL: ${state.sourceUrl.trim() || '<paste-public-or-social-video-url>'}`
      : state.sourceMode === 'attachment'
        ? 'Source video: I will attach the reference clip directly in this chat (ingest it with MCP upload_attachment).'
        : `Source video (local file): ${state.localFileHint.trim() || './reference-clip.mp4'} (upload privately via MCP upload_asset presign_prepare -> PUT -> presign_complete).`;

  const modeLine =
    state.workMode === 'replicate'
      ? 'Mode: Replicate (match original framing, shot rhythm, timing, and layout as closely as possible).'
      : 'Mode: Remix (preserve source shot pacing and structure while applying the creative direction below).';

  const aspectLine =
    state.aspectRatio === 'match'
      ? 'Target canvas: Match the inspected source video dimensions and fps.'
      : `Target canvas: ${resolveCanvasDimensions(state.aspectRatio).label}.`;

  const renderLine =
    state.renderPreference === 'timeline'
      ? 'Assembly mode: Prefer render_composition(mode="timeline") for fast deterministic FFmpeg cuts and audio mixing.'
      : state.renderPreference === 'composition'
        ? 'Assembly mode: Use render_composition(mode="composition") with self-contained HTML + CSS Animations/WAAPI + SVG overlays (no GSAP, no external scripts).'
        : 'Assembly mode: Choose render_composition(mode="timeline") for pure footage cuts, or mode="composition" (self-contained HTML/CSS/SVG, no GSAP) if the video needs crisp kinetic captions or UI motion graphics.';

  const budgetLine =
    state.budgetCap === 'ask'
      ? 'Budget cap: Show the full batch estimate_cost breakdown first and wait for my explicit spend ceiling before calling generate.'
      : `Budget ceiling: Keep total planned spend under $${state.budgetCap}.00 USD (maxCostMicros <= ${Number(state.budgetCap) * 1_000_000}), and still pause for my explicit approval of the shot plan + batch estimate_cost before calling generate.`;

  const qaLine = state.includeDiffQa
    ? 'Verification: Run diff_video comparing the source assetKey against the rendered MP4 and include SSIM/PSNR + side-by-side QA notes before finishing.'
    : 'Verification: Skip diff_video unless a rendered shot needs visual troubleshooting.';

  const briefText = state.brief.trim()
    ? `Creative direction:\n${state.brief.trim()}`
    : 'Creative direction: Propose the cleanest shot-by-shot recreation plan after inspecting the source contact sheet.';

  const stepOneGuardrail = inspected?.inspectTaskId
    ? `1. Confirm rights/authorization first, then retrieve the completed browser inspection via media_task_get(id="${inspected.inspectTaskId}") (GET /v1/media/tasks/${inspected.inspectTaskId}) and reuse assetKey "${inspected.assetKey}" — do not re-upload or call inspect_video again unless the user switches clips.`
    : '1. Confirm rights/authorization first, then ingest privately (upload_asset / upload_attachment) and call inspect_video.';

  return [
    `Use OpenGen MCP (${cleanOrigin}/mcp) and follow the reverse-video skill at ${skillUrl} (MCP resource opengen://skills/reverse-video or prompt "reverse-video"). Zero local installs — keep all media processing server-side on OpenGen.`,
    '',
    'Run parameters:',
    `- ${sourceLine}`,
    `- ${modeLine}`,
    reverseVideoInstructions(state.reuseVisuals, state.reuseAudio),
    `- ${aspectLine}`,
    `- ${renderLine}`,
    `- ${budgetLine}`,
    `- ${qaLine}`,
    '',
    briefText,
    '',
    'Required execution guardrails:',
    stepOneGuardrail,
    '2. Inspect the contact sheet and shot boundaries, pick exact executable catalog models via find_models / get_model, and run estimate_cost in batch mode (requests: [...]).',
    '3. Present the shot-by-shot Generation Plan with itemized + total USD estimates and WAIT for my approval before submitting any billable generate call.',
    '4. Stage fresh images -> 1 pilot shot -> remaining shots and audio (skip only approved reuse) under one metadata.project tag, assemble with render_composition, and return clickable Open/Download links, job IDs, expiresAt timestamps, and settled spend.',
  ].join('\n');
}

export interface McpPipelineStepSpec {
  id: string;
  index: string;
  tool: string;
  restEndpoint: string;
  title: string;
  billingLabel: string;
  billingKind: 'included' | 'free' | 'billed';
  summary: string;
  payload: Record<string, unknown>;
}

export function buildReverseVideoPipelineSteps(
  state: ReverseVideoBriefState,
): readonly McpPipelineStepSpec[] {
  const canvas = resolveCanvasDimensions(state.aspectRatio);
  const matchSourceCanvas = state.aspectRatio === 'match';
  const renderMode = state.renderPreference === 'timeline' ? 'timeline' : 'composition';
  const maxCostMicros: number | string =
    state.budgetCap === 'ask' ? '<approved-budget-micros>' : Number(state.budgetCap) * 1_000_000;

  const ingestPayload: Record<string, unknown> =
    state.sourceMode === 'url'
      ? {
          source: 'url',
          type: 'video',
          url: state.sourceUrl.trim() || 'https://example.com/reference.mp4',
          idempotencyKey: 'rv-upload-001',
        }
      : state.sourceMode === 'attachment'
        ? {
            type: 'video',
            idempotencyKey: 'rv-attach-001',
            file: '<chat-video-attachment>',
          }
        : {
            source: 'presign_prepare',
            mediaType: 'video/mp4',
            size: 14_500_000,
          };

  return [
    {
      id: 'ingest',
      index: '01',
      tool: state.sourceMode === 'attachment' ? 'upload_attachment' : 'upload_asset',
      restEndpoint: 'POST /v1/assets',
      title: 'Ingest reference video privately',
      billingLabel: '2 free social links · Free file uploads',
      billingKind: 'included',
      summary:
        'Imports direct HTTPS videos (MP4/WebM/MOV, up to 3 safe redirects) or supported public social URLs into workspace-private storage.',
      payload: ingestPayload,
    },
    {
      id: 'inspect',
      index: '02',
      tool: 'inspect_video',
      restEndpoint: 'POST /v1/media/inspect',
      title: 'Inspect shots, beats & contact sheet',
      billingLabel: '10 free, then included with credit',
      billingKind: 'included',
      summary:
        'Runs on the isolated zero-secret media runner: probes exact dimensions/fps/codecs, detects shot cuts & audio beats, and generates a private keyframe contact sheet.',
      payload: {
        asset: { assetKey: 'inputs/<workspaceId>/<source-uuid>.mp4' },
        includeContactSheet: true,
        includeBeats: true,
        maxFrames: 12,
        idempotencyKey: 'rv-inspect-001',
        waitMs: 20000,
      },
    },
    {
      id: 'quote',
      index: '03',
      tool: 'estimate_cost',
      restEndpoint: 'POST /v1/pricing/estimate/batch',
      title: 'Batch-quote every planned shot',
      billingLabel: 'Free dry-run',
      billingKind: 'free',
      summary:
        'Computes itemized and aggregate USD quotes across up to 20 image, video, and audio jobs and checks workspace balance before any spend.',
      payload: {
        requests: [
          {
            modelId: 'openai/gpt-image-2.5-flare',
            operation: 'text-to-image',
            reverseVideo: { project: 'reverse-plan:demo' },
            input: {
              prompt: 'Clean anchor plate without burned-in text',
              quality: 'medium',
            },
          },
          {
            modelId: 'bytedance/seedance-2.5',
            operation: 'image-to-video',
            reverseVideo: { project: 'reverse-plan:demo' },
            input: {
              firstFrame: { assetKey: 'inputs/<workspaceId>/<clean-plate>.png' },
              audio: true,
              prompt: 'Shot 1 recreation matching source framing',
              duration: 5,
              resolution: '720p',
            },
          },
        ],
      },
    },
    {
      id: 'generate',
      index: '04',
      tool: 'prepare_video_clip + generate',
      restEndpoint: 'POST /v1/media/prepare-clip · POST /v1/generations',
      title: 'Prep clips & generate approved shots',
      billingLabel: 'Billed per model',
      billingKind: 'billed',
      summary:
        'Generate images from the shot descriptions. Animate those approved images and create fresh audio. Reuse only the original assets you explicitly choose.',
      payload: {
        idempotencyKey: 'rv-shot-01-a1',
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        reverseVideo: { project: 'reverse-plan:demo' },
        billing: 'managed',
        maxCostMicros,
        metadata: {
          project: 'reverse-plan:demo',
          tags: { workflow: 'reverse-video', stage: 'video', shot: 'shot_1' },
        },
        input: {
          prompt: state.brief.trim() || 'Recreated shot matching reference pacing',
          firstFrame: { assetKey: 'inputs/<workspaceId>/<clean-plate>.png' },
          audio: true,
          duration: 5,
          resolution: '720p',
        },
      },
    },
    {
      id: 'render',
      index: '05',
      tool: 'render_composition',
      restEndpoint: 'POST /v1/media/render',
      title: 'Composite final MP4 server-side',
      billingLabel: 'Included with credit',
      billingKind: 'included',
      summary:
        'Assembles generated clips and audio tracks via Stage 2A FFmpeg timeline or Stage 2B headless HTML/CSS/SVG motion graphics (zero UI, no GSAP, noNetwork=true).',
      payload: {
        reverseVideo: { project: 'reverse-plan:demo' },
        mode: renderMode,
        width: matchSourceCanvas ? '<from inspect_video.probe.width>' : canvas.width,
        height: matchSourceCanvas ? '<from inspect_video.probe.height>' : canvas.height,
        fps: matchSourceCanvas ? '<from inspect_video.probe.fps>' : 30,
        durationSeconds: 10,
        clips: [
          {
            id: 'shot_1',
            asset: { jobId: '<shot-1-job-uuid>', outputIndex: 0 },
            startSeconds: 0,
            durationSeconds: 5,
          },
          {
            id: 'shot_2',
            asset: { jobId: '<shot-2-job-uuid>', outputIndex: 0 },
            startSeconds: 5,
            durationSeconds: 5,
          },
        ],
        ...(renderMode === 'composition'
          ? {
              compositionHtml:
                '<!doctype html><html><head><style>@keyframes rise{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@keyframes s1{0%,49.9%{opacity:1}50%,100%{opacity:0}}@keyframes s2{0%,49.9%{opacity:0}50%,100%{opacity:1}}.clip{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.shot1{animation:s1 10s linear forwards}.shot2{animation:s2 10s linear forwards}.cap{position:absolute;left:48px;bottom:64px;animation:rise .6s ease both}</style></head><body><video class="clip shot1" data-start="0" data-duration="5" src="./assets/shot_1.mp4"></video><video class="clip shot2" data-start="5" data-duration="5" src="./assets/shot_2.mp4"></video><div class="cap">Fresh kinetic lower-third</div></body></html>',
            }
          : {}),
        registerAsAsset: true,
        idempotencyKey: 'rv-render-001',
        waitMs: 25000,
      },
    },
    {
      id: 'diff',
      index: '06',
      tool: 'diff_video',
      restEndpoint: 'POST /v1/media/diff',
      title: 'Visual & metric QA comparison',
      billingLabel: 'Included with credit',
      billingKind: 'included',
      summary:
        'Measures duration delta and aligned SSIM/PSNR metrics between the reference and rendered MP4, plus a private side-by-side comparison contact sheet.',
      payload: {
        referenceAsset: { assetKey: 'inputs/<workspaceId>/<source-uuid>.mp4' },
        candidateAsset: {
          assetKey: 'inputs/<workspaceId>/<rendered-uuid>.mp4',
        },
        maxFrames: 6,
        idempotencyKey: 'rv-diff-001',
        waitMs: 20000,
      },
    },
  ];
}

export const SAMPLE_BATCH_ESTIMATE_REQUEST = {
  requests: [
    {
      modelId: 'openai/gpt-image-2.5-flare',
      operation: 'text-to-image',
      billing: 'managed',
      input: {
        prompt: 'Clean anchor plate without burned-in text',
        quality: 'low',
        resolution: '1K',
      },
    },
    {
      modelId: 'bytedance/seedance-2.5',
      operation: 'image-to-video',
      billing: 'managed',
      input: {
        firstFrame: { assetKey: 'REPLACE_WITH_GENERATED_IMAGE_KEY' },
        audio: true,
        prompt: 'Shot 1 — nocturnal neo-Tokyo coffee bar macro pour',
        duration: 5,
        resolution: '720p',
      },
    },
    {
      modelId: 'bytedance/seed-audio-1.5',
      operation: 'text-to-audio',
      billing: 'managed',
      input: {
        prompt:
          '[Original instrumental score. Quiet piano over a soft beat with rain on glass. No speech.]',
        outputFormat: 'mp3',
      },
    },
  ],
} as const;
