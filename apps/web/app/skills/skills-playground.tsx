'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { McpIcon } from '../brand-icons';
import type { SkillShowcaseExample } from '../edition-contract';
import { formatUsdCents } from '../format-usd';
import { usePublicOrigin } from '../public-origin';
import { AppLink, Footer, Icon, SiteHeader } from '../ui';
import { ReverseVideoExamples } from './reverse-video-examples';
import {
  DEFAULT_REVERSE_VIDEO_BRIEF,
  REVERSE_VIDEO_PRESETS,
  SAMPLE_BATCH_ESTIMATE_REQUEST,
  SKILLS_HUB_FAQS,
  buildReverseVideoMcpPrompt,
  buildReverseVideoPipelineSteps,
  detectSourceUrlPlatform,
  listPublishedMcpSkills,
  type McpSkillCatalogCard,
  type ReverseVideoAspect,
  type ReverseVideoBriefState,
  type ReverseVideoBudgetCap,
  type ReverseVideoRenderPreference,
  type ReverseVideoSourceMode,
} from './skill-catalog-ui';
import styles from './skills-playground.module.css';

interface McpClientOption {
  id: string;
  label: string;
  docSlug?: string;
  code: (origin: string) => string;
  hint: string;
}

const MCP_CLIENT_OPTIONS: readonly McpClientOption[] = [
  {
    id: 'claude',
    label: 'Claude',
    docSlug: 'claude',
    code: (origin) => `${origin}/mcp`,
    hint: 'Customize → Connectors → Add custom connector with OAuth (DCR), then paste the prompt.',
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    docSlug: 'chatgpt',
    code: (origin) => `${origin}/mcp`,
    hint: 'Plugins → Add custom MCP server → OAuth (DCR), then paste the prompt.',
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    docSlug: 'claude-code',
    code: (origin) =>
      `claude mcp add --transport http opengen ${origin}/mcp\nclaude mcp login opengen`,
    hint: 'Registers OpenGen MCP with browser OAuth — zero local FFmpeg or browser installs needed.',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    docSlug: 'cursor',
    code: (origin) =>
      JSON.stringify({ mcpServers: { opengen: { url: `${origin}/mcp` } } }, null, 2),
    hint: 'Merge into ~/.cursor/mcp.json and approve browser OAuth when Cursor connects.',
  },
  {
    id: 'codex',
    label: 'Codex',
    docSlug: 'codex',
    code: (origin) =>
      `codex mcp add opengen --url ${origin}/mcp\ncodex mcp login opengen --scopes read,generate --oauth-client-registration dcr`,
    hint: 'Connects Streamable HTTP MCP with read and generate scopes.',
  },
  {
    id: 'cli-skill',
    label: 'Install skill',
    docSlug: 'mcp',
    code: (origin) =>
      `mkdir -p ~/.agents/skills/reverse-video\ncurl -fsSL ${origin}/skills/reverse-video/SKILL.md -o ~/.agents/skills/reverse-video/SKILL.md`,
    hint: 'Download reverse-video SKILL.md locally, or read it over MCP via resource opengen://skills/reverse-video.',
  },
];

const WORKFLOW_STAGES = [
  {
    id: 'acquire-inspect',
    num: '01',
    tag: 'Included utility',
    title: 'Acquire & inspect video',
    toolsLabel: 'upload_asset · inspect_video',
    stepIds: ['ingest', 'inspect'] as const,
  },
  {
    id: 'plan-quote',
    num: '02',
    tag: 'Free dry-run',
    title: 'Plan shots & approve cost',
    toolsLabel: 'find_models · estimate_cost',
    stepIds: ['quote'] as const,
  },
  {
    id: 'generate-render',
    num: '03',
    tag: 'Pay per model',
    title: 'Generate, render & diff',
    toolsLabel: 'generate · render · diff',
    stepIds: ['generate', 'render', 'diff'] as const,
  },
] as const;

type WorkflowStageId = (typeof WORKFLOW_STAGES)[number]['id'];

interface BatchQuoteItem {
  index: number;
  modelId: string;
  operation: string;
  selectedRouteId?: string | null;
  estimatedCostMicros?: number | null;
}

interface LiveDryRunResult {
  readonlyToolsCount: number | null;
  skillOk: boolean;
  skillStatus: number | null;
  skillBytes: number | null;
  totalEstimatedMicros: number | null;
  items: BatchQuoteItem[];
  sourceNote: string;
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy selection copy fallback.
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function SkillsPlayground({
  mode = 'hub',
  initialSkillSlug = 'reverse-video',
  initialOrigin,
  examples = [],
}: {
  mode?: 'hub' | 'detail';
  initialSkillSlug?: string;
  initialOrigin: string;
  examples?: readonly SkillShowcaseExample[];
}) {
  const origin = usePublicOrigin() || initialOrigin;
  const skills = useMemo(() => listPublishedMcpSkills(), []);
  const activeSkill: McpSkillCatalogCard =
    skills.find((item) => item.slug === initialSkillSlug) ?? skills[0]!;
  const activeExamples = useMemo(
    () => examples.filter((item) => item.skillSlug === activeSkill.slug),
    [examples, activeSkill.slug],
  );
  const visibleFaqs = mode === 'detail' ? activeSkill.faqs : SKILLS_HUB_FAQS;
  const markdownTwinPath = mode === 'detail' ? `/skills/${activeSkill.slug}.md` : '/skills.md';

  const [state, setState] = useState<ReverseVideoBriefState>(DEFAULT_REVERSE_VIDEO_BRIEF);
  const [activePreset, setActivePreset] = useState<string>('themed-remix');
  const [bridgeTab, setBridgeTab] = useState<string>('prompt');
  const [activeStageId, setActiveStageId] = useState<WorkflowStageId>('acquire-inspect');
  const [inspectOpen, setInspectOpen] = useState<boolean>(false);
  const [selectedStepId, setSelectedStepId] = useState<string>('inspect');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const skillMenuRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const [dryRunLoading, setDryRunLoading] = useState(false);
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<LiveDryRunResult | null>(null);

  const detectedPlatform = useMemo(
    () => (state.sourceMode === 'url' ? detectSourceUrlPlatform(state.sourceUrl) : null),
    [state.sourceMode, state.sourceUrl],
  );

  const generatedPrompt = useMemo(() => buildReverseVideoMcpPrompt(state, origin), [state, origin]);

  const pipelineSteps = useMemo(() => buildReverseVideoPipelineSteps(state), [state]);
  const activeStage =
    WORKFLOW_STAGES.find((stage) => stage.id === activeStageId) ?? WORKFLOW_STAGES[0];
  const stageSteps = pipelineSteps.filter((step) =>
    (activeStage.stepIds as readonly string[]).includes(step.id),
  );
  const activeStep =
    stageSteps.find((step) => step.id === selectedStepId) ?? stageSteps[0] ?? pipelineSteps[0]!;

  const activeClient = MCP_CLIENT_OPTIONS.find((c) => c.id === bridgeTab) ?? null;

  const advancedSummary = useMemo(() => {
    const canvasText = state.aspectRatio === 'match' ? 'Match' : state.aspectRatio;
    const renderText =
      state.renderPreference === 'auto'
        ? 'Auto 2A+2B'
        : state.renderPreference === 'timeline'
          ? 'FFmpeg'
          : 'HTML/CSS/SVG';
    return `${canvasText} · ${renderText} · ${state.includeDiffQa ? 'Diff QA' : 'No diff'}`;
  }, [state.aspectRatio, state.renderPreference, state.includeDiffQa]);

  const handleCopy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    }
  }, []);

  const handlePreCopy = useCallback(
    (key: string, text: string) => {
      if (typeof window !== 'undefined' && window.getSelection()?.toString()) return;
      void handleCopy(key, text);
    },
    [handleCopy],
  );

  useEffect(() => {
    if (!skillMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!skillMenuRef.current?.contains(event.target as Node | null)) {
        setSkillMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSkillMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [skillMenuOpen]);

  const applyPreset = useCallback((presetId: string) => {
    const found = REVERSE_VIDEO_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePreset(presetId);
    setState((prev) => ({ ...prev, ...found.state }));
  }, []);

  const handleUseExampleBrief = useCallback((example: SkillShowcaseExample) => {
    setActivePreset(`example:${example.id}`);
    setState((prev) => ({
      ...prev,
      sourceMode: 'url',
      sourceUrl: example.source.postUrl,
      workMode: example.mode,
      brief: example.workflow.brief,
      aspectRatio: example.source.aspectRatio,
      renderPreference: example.workflow.renderMode,
      includeDiffQa: true,
    }));
    setBridgeTab('prompt');
    composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const selectStage = useCallback(
    (stageId: WorkflowStageId) => {
      const stage = WORKFLOW_STAGES.find((item) => item.id === stageId);
      if (!stage) return;
      if (activeStageId === stageId && inspectOpen) {
        setInspectOpen(false);
        return;
      }
      setActiveStageId(stageId);
      setSelectedStepId(stage.stepIds[0]);
      setInspectOpen(true);
    },
    [activeStageId, inspectOpen],
  );

  const runLiveDryRun = useCallback(async () => {
    setDryRunLoading(true);
    setDryRunError(null);
    try {
      const [batchRes, skillRes, mcpRes] = await Promise.all([
        fetch('/v1/pricing/estimate/batch', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(SAMPLE_BATCH_ESTIMATE_REQUEST),
        }),
        fetch('/skills/reverse-video/SKILL.md', {
          method: 'GET',
          headers: { accept: 'text/markdown, text/plain' },
        }),
        fetch('/mcp/readonly', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        }).catch(() => null),
      ]);

      if (!batchRes.ok) {
        throw new Error(`Batch estimator returned HTTP ${batchRes.status}.`);
      }
      const batchJson = (await batchRes.json()) as {
        totalEstimatedCostMicros?: number | null;
        totalLowestEstimatedCostMicros?: number | null;
        estimates?: Array<{
          modelId?: string;
          operation?: string;
          selected?: { routeId?: string; estimatedCostMicros?: number | null } | null;
          lowestEstimatedCostMicros?: number | null;
          candidates?: Array<{ routeId?: string; estimatedCostMicros?: number | null }>;
        }>;
      };

      const skillOk = skillRes.ok;
      const skillStatus = skillRes.status;
      const skillText = skillOk ? await skillRes.text() : null;

      let readonlyToolsCount: number | null = null;
      if (mcpRes && mcpRes.ok) {
        const raw = await mcpRes.text();
        try {
          const jsonText = raw.trim().startsWith('{')
            ? raw
            : (raw
                .split('\n')
                .find((line) => line.startsWith('data: '))
                ?.slice(6) ?? '');
          const parsed = jsonText ? JSON.parse(jsonText) : null;
          if (Array.isArray(parsed?.result?.tools)) {
            readonlyToolsCount = parsed.result.tools.length;
          }
        } catch {
          readonlyToolsCount = null;
        }
      }

      const items: BatchQuoteItem[] = (batchJson.estimates ?? []).map((entry, idx) => {
        const cheapestCandidate = (entry.candidates ?? [])
          .filter((c) => typeof c.estimatedCostMicros === 'number')
          .sort((a, b) => (a.estimatedCostMicros ?? 0) - (b.estimatedCostMicros ?? 0))[0];
        return {
          index: idx,
          modelId:
            entry.modelId ?? SAMPLE_BATCH_ESTIMATE_REQUEST.requests[idx]?.modelId ?? 'unknown',
          operation:
            entry.operation ?? SAMPLE_BATCH_ESTIMATE_REQUEST.requests[idx]?.operation ?? 'unknown',
          selectedRouteId: entry.selected?.routeId ?? cheapestCandidate?.routeId ?? null,
          estimatedCostMicros:
            entry.selected?.estimatedCostMicros ?? entry.lowestEstimatedCostMicros ?? null,
        };
      });

      const skillNote = skillOk
        ? 'reverse-video/SKILL.md'
        : `SKILL.md unavailable (HTTP ${skillStatus})`;
      setDryRunResult({
        readonlyToolsCount,
        skillOk,
        skillStatus,
        skillBytes: skillText !== null ? new TextEncoder().encode(skillText).byteLength : null,
        totalEstimatedMicros:
          batchJson.totalEstimatedCostMicros ?? batchJson.totalLowestEstimatedCostMicros ?? null,
        items,
        sourceNote:
          readonlyToolsCount !== null
            ? skillOk
              ? `Verified ${readonlyToolsCount} public /mcp/readonly tools, ${skillNote}, and live batch quotes.`
              : `Verified ${readonlyToolsCount} public /mcp/readonly tools and live batch quotes; ${skillNote}.`
            : skillOk
              ? `Verified ${skillNote} and live catalog batch quotes (zero auth, $0 spent).`
              : `Verified live catalog batch quotes (zero auth, $0 spent); ${skillNote}.`,
      });
    } catch (error) {
      setDryRunError(
        error instanceof Error ? error.message : 'Unable to complete live zero-auth quote check.',
      );
    } finally {
      setDryRunLoading(false);
    }
  }, []);

  return (
    <>
      <SiteHeader active="skills" />
      <main className={`page-width ${styles.page}`}>
        <div className={styles.toolbar}>
          <div className={styles.toolbarTitle}>
            {mode === 'detail' ? (
              <nav className={styles.inlineBreadcrumb} aria-label="Breadcrumb">
                <AppLink href="/skills" className={styles.breadcrumbParent}>
                  Skills
                </AppLink>
                <span className={styles.breadcrumbSep} aria-hidden="true">
                  /
                </span>
              </nav>
            ) : null}
            <h1>{mode === 'detail' ? activeSkill.title : 'MCP Skills Playground'}</h1>
            <span className={styles.mcpPill}>
              <McpIcon />
              MCP-only
            </span>
          </div>
          <div className={styles.tools}>
            <AppLink href="/playground">Model Playground →</AppLink>
            <AppLink href="/docs/media-processing">Media docs</AppLink>
            <a href={activeSkill.skillDocPath} target="_blank" rel="noreferrer">
              SKILL.md ↗
            </a>
          </div>
        </div>

        {activeExamples.length > 0 ? (
          <ReverseVideoExamples examples={activeExamples} onUseBrief={handleUseExampleBrief} />
        ) : null}

        <div className={styles.layout} id="composer" ref={composerRef}>
          {/* Left column: Playground-consistent composer card */}
          <section className={styles.editor} aria-label={`${activeSkill.title} brief composer`}>
            <div className={styles.editorHeader}>
              {mode === 'hub' ? (
                <AppLink
                  href={`/skills/${activeSkill.slug}`}
                  className={styles.skillPicker}
                  aria-label={`Open ${activeSkill.title} MCP skill details`}
                >
                  <span className={styles.skillPickerLabel}>Skill</span>
                  <span className={styles.skillPickerDivider} aria-hidden="true" />
                  <span className={styles.skillPickerName}>{activeSkill.title}</span>
                  <span className={styles.skillPickerTag}>MCP skill</span>
                  <span className={styles.skillPickerArrow} aria-hidden="true">
                    <Icon name="arrow" size={14} />
                  </span>
                </AppLink>
              ) : (
                <div className={styles.skillPickerWrap} ref={skillMenuRef}>
                  <button
                    type="button"
                    className={styles.skillPicker}
                    aria-haspopup="menu"
                    aria-expanded={skillMenuOpen}
                    aria-label={`Skill: ${activeSkill.title}. Open skill switcher`}
                    onClick={() => setSkillMenuOpen((open) => !open)}
                  >
                    <span className={styles.skillPickerLabel}>Skill</span>
                    <span className={styles.skillPickerDivider} aria-hidden="true" />
                    <span className={styles.skillPickerName}>{activeSkill.title}</span>
                    <span className={styles.skillPickerTag}>MCP skill</span>
                    <span
                      className={styles.skillPickerChevron}
                      data-open={skillMenuOpen}
                      aria-hidden="true"
                    >
                      <Icon name="chevron" size={14} />
                    </span>
                  </button>
                  {skillMenuOpen ? (
                    <div
                      className={styles.skillPickerMenu}
                      role="menu"
                      aria-label="Published MCP skills"
                    >
                      {skills.map((skill) =>
                        skill.slug === activeSkill.slug ? (
                          <button
                            key={skill.slug}
                            type="button"
                            role="menuitem"
                            aria-current="page"
                            className={`${styles.skillMenuItem} ${styles.skillMenuItemActive}`}
                            onClick={() => setSkillMenuOpen(false)}
                          >
                            <span>{skill.title}</span>
                            <span className={styles.skillMenuBadge}>Active</span>
                          </button>
                        ) : (
                          <AppLink
                            key={skill.slug}
                            href={`/skills/${skill.slug}`}
                            role="menuitem"
                            className={styles.skillMenuItem}
                            onClick={() => setSkillMenuOpen(false)}
                          >
                            <span>{skill.title}</span>
                            <span className={styles.skillMenuBadge}>MCP skill</span>
                          </AppLink>
                        ),
                      )}
                      <div className={styles.skillMenuDivider} aria-hidden="true" />
                      <AppLink
                        href="/skills"
                        role="menuitem"
                        className={styles.skillMenuItem}
                        onClick={() => setSkillMenuOpen(false)}
                      >
                        <span>All MCP Skills</span>
                        <span className={styles.skillMenuMeta}>/skills</span>
                      </AppLink>
                      <a
                        href={activeSkill.skillDocPath}
                        target="_blank"
                        rel="noreferrer"
                        role="menuitem"
                        className={styles.skillMenuItem}
                        onClick={() => setSkillMenuOpen(false)}
                      >
                        <span>Open SKILL.md ↗</span>
                        <span className={styles.skillMenuMeta}>Markdown</span>
                      </a>
                    </div>
                  ) : null}
                </div>
              )}

              <div className={styles.tasks} role="group" aria-label="Workflow mode">
                <button
                  type="button"
                  className={`${styles.taskBtn}${state.workMode === 'remix' ? ' ph-no-deadclick' : ''}`}
                  data-active={state.workMode === 'remix'}
                  aria-pressed={state.workMode === 'remix'}
                  onClick={() => setState((prev) => ({ ...prev, workMode: 'remix' }))}
                >
                  Remix theme
                </button>
                <button
                  type="button"
                  className={`${styles.taskBtn}${state.workMode === 'replicate' ? ' ph-no-deadclick' : ''}`}
                  data-active={state.workMode === 'replicate'}
                  aria-pressed={state.workMode === 'replicate'}
                  onClick={() => setState((prev) => ({ ...prev, workMode: 'replicate' }))}
                >
                  Faithful replica
                </button>
              </div>
            </div>

            <div className={styles.editorBody}>
              <div className={styles.field}>
                <div className={styles.labelRow}>
                  <span className={styles.label}>Reference video</span>
                  {detectedPlatform ? (
                    <span className={styles.platformBadge}>{detectedPlatform.label}</span>
                  ) : null}
                </div>
                <div className={styles.sourceTabs} role="group" aria-label="Video input method">
                  {(
                    [
                      ['url', 'Video URL'],
                      ['attachment', 'Chat upload'],
                      ['local', 'Local file'],
                    ] as readonly [ReverseVideoSourceMode, string][]
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`${styles.sourceTab}${state.sourceMode === value ? ' ph-no-deadclick' : ''}`}
                      aria-pressed={state.sourceMode === value}
                      onClick={() => setState((prev) => ({ ...prev, sourceMode: value }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {state.sourceMode === 'url' ? (
                  <>
                    <input
                      type="url"
                      aria-label="Source video URL"
                      className={styles.input}
                      value={state.sourceUrl}
                      placeholder="https://www.tiktok.com/... or https://.../clip.mp4"
                      onChange={(event) =>
                        setState((prev) => ({ ...prev, sourceUrl: event.target.value }))
                      }
                    />
                    <p className={styles.hint}>
                      TikTok, YouTube, Instagram, X, LinkedIn, or HTTPS MP4/MOV (≤ 100 MiB).
                    </p>
                  </>
                ) : state.sourceMode === 'local' ? (
                  <>
                    <input
                      type="text"
                      aria-label="Local reference video path"
                      className={styles.input}
                      value={state.localFileHint}
                      placeholder="./reference-clip.mp4"
                      onChange={(event) =>
                        setState((prev) => ({ ...prev, localFileHint: event.target.value }))
                      }
                    />
                    <p className={styles.hint}>
                      Your local coding agent uploads privately via presigned PUT (≤ 100 MiB).
                    </p>
                  </>
                ) : (
                  <p className={styles.hint}>
                    Drop the video into Claude, ChatGPT, or Antigravity — your assistant ingests it
                    privately with <code>upload_attachment</code>.
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="rv-brief" className={styles.label}>
                  {state.workMode === 'remix'
                    ? 'How should we restyle or adapt it?'
                    : 'Replication notes'}
                </label>
                <textarea
                  id="rv-brief"
                  className={styles.textarea}
                  value={state.brief}
                  placeholder="Describe the new theme, narration, product swap, or shot requirements..."
                  onChange={(event) => setState((prev) => ({ ...prev, brief: event.target.value }))}
                />
                <div className={styles.ideasBlock}>
                  <span className={styles.ideasLabel}>
                    <Icon name="spark" size={12} />
                    Prompt ideas
                  </span>
                  <div className={styles.ideasRow}>
                    {REVERSE_VIDEO_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={styles.ideaButton}
                        data-active={activePreset === preset.id}
                        onClick={() => applyPreset(preset.id)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className={styles.field}>
                <span className={styles.label}>Spend ceiling (pauses for approval first)</span>
                <div className={styles.budgetRow} role="group" aria-label="Upfront spend ceiling">
                  {(
                    [
                      ['2', '$2'],
                      ['5', '$5'],
                      ['10', '$10'],
                      ['25', '$25'],
                      ['ask', 'Ask'],
                    ] as readonly [ReverseVideoBudgetCap, string][]
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`${styles.budgetBtn}${state.budgetCap === value ? ' ph-no-deadclick' : ''}`}
                      aria-pressed={state.budgetCap === value}
                      onClick={() => setState((prev) => ({ ...prev, budgetCap: value }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <details className={styles.advanced}>
                <summary>
                  <span className={styles.advancedSummaryLabel}>Output &amp; QA options</span>
                  <span className={styles.advancedSummaryMeta}>{advancedSummary}</span>
                </summary>
                <div className={styles.advancedBody}>
                  <div className={styles.twoCol}>
                    <div className={styles.field}>
                      <label htmlFor="rv-aspect" className={styles.label}>
                        Target canvas
                      </label>
                      <select
                        id="rv-aspect"
                        className={styles.select}
                        value={state.aspectRatio}
                        onChange={(event) =>
                          setState((prev) => ({
                            ...prev,
                            aspectRatio: event.target.value as ReverseVideoAspect,
                          }))
                        }
                      >
                        <option value="match">Match source</option>
                        <option value="9:16">9:16 Vertical</option>
                        <option value="16:9">16:9 Widescreen</option>
                        <option value="1:1">1:1 Square</option>
                      </select>
                    </div>
                    <div className={styles.field}>
                      <label htmlFor="rv-render" className={styles.label}>
                        Server renderer
                      </label>
                      <select
                        id="rv-render"
                        className={styles.select}
                        value={state.renderPreference}
                        onChange={(event) =>
                          setState((prev) => ({
                            ...prev,
                            renderPreference: event.target.value as ReverseVideoRenderPreference,
                          }))
                        }
                      >
                        <option value="auto">Auto (2A + 2B)</option>
                        <option value="timeline">FFmpeg timeline</option>
                        <option value="composition">HTML / CSS / SVG</option>
                      </select>
                    </div>
                  </div>
                  <label className={styles.checkRow}>
                    <input
                      type="checkbox"
                      checked={state.includeDiffQa}
                      onChange={(event) =>
                        setState((prev) => ({ ...prev, includeDiffQa: event.target.checked }))
                      }
                    />
                    <span>
                      Run visual QA diff (<code>diff_video</code>) comparing source vs rendered MP4
                      before delivery.
                    </span>
                  </label>
                </div>
              </details>
            </div>

            <div className={styles.editorFooter}>
              <div className={styles.footerMeta}>
                <span>
                  <strong>$0 LLM markup</strong> · Utilities included
                </span>
                <button
                  type="button"
                  className={styles.footerDryRunLink}
                  onClick={() => void runLiveDryRun()}
                >
                  {dryRunLoading ? 'Checking…' : 'Check $0 quote →'}
                </button>
              </div>
              <button
                type="button"
                className={styles.primarySubmit}
                onClick={() => {
                  setBridgeTab('prompt');
                  void handleCopy('prompt', generatedPrompt);
                }}
              >
                <Icon name={copiedKey === 'prompt' ? 'check' : 'copy'} size={15} />
                {copiedKey === 'prompt'
                  ? 'Prompt copied — paste in your MCP assistant'
                  : 'Copy MCP prompt'}
              </button>
            </div>
          </section>

          {/* Right column: DocsConnectBridge-consistent launch card + 3-stage workflow */}
          <div className={styles.side}>
            <section className={styles.bridge} aria-label="MCP prompt and client setup">
              <div className={styles.bridgeTop}>
                <div className={styles.bridgeIntro}>
                  <span className={styles.eyebrowRow}>
                    <span className={styles.dot} aria-hidden="true" />
                    <span className={styles.eyebrow}>
                      MCP Launchpad · {activeSkill.resourceUri}
                    </span>
                  </span>
                  <h2 className={styles.bridgeTitle}>
                    Run with Claude, ChatGPT, Cursor, Claude Code, or Codex
                  </h2>
                  <p className={styles.bridgeCopy}>
                    Your assistant handles shot planning and prompts using OpenGen&apos;s 21 MCP
                    tools. No local FFmpeg, Chromium, or rendering CLI required.
                  </p>
                </div>
              </div>

              <div className={styles.tabRow}>
                <div className={styles.clientTabs} role="tablist" aria-label="Prompt or MCP client">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bridgeTab === 'prompt'}
                    className={`${styles.clientTab}${bridgeTab === 'prompt' ? ' ph-no-deadclick' : ''}`}
                    onClick={() => setBridgeTab('prompt')}
                  >
                    <Icon name="spark" size={12} />
                    Launch prompt
                  </button>
                  {MCP_CLIENT_OPTIONS.map((client) => (
                    <button
                      key={client.id}
                      type="button"
                      role="tab"
                      aria-selected={bridgeTab === client.id}
                      className={`${styles.clientTab}${bridgeTab === client.id ? ' ph-no-deadclick' : ''}`}
                      onClick={() => setBridgeTab(client.id)}
                    >
                      {client.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.switcherBody}>
                {bridgeTab === 'prompt' || !activeClient ? (
                  <>
                    <pre
                      className={styles.copyablePre}
                      data-copied={copiedKey === 'prompt'}
                      title="Click to copy prompt"
                      onClick={() => handlePreCopy('prompt', generatedPrompt)}
                    >
                      {generatedPrompt}
                    </pre>
                    <div className={styles.actionBar}>
                      <div className={styles.actionGroup}>
                        <button
                          type="button"
                          className={styles.primaryCopyBtn}
                          onClick={() => void handleCopy('prompt', generatedPrompt)}
                        >
                          <Icon name={copiedKey === 'prompt' ? 'check' : 'copy'} size={13} />
                          {copiedKey === 'prompt' ? 'Copied prompt' : 'Copy prompt'}
                        </button>
                        <button
                          type="button"
                          className={styles.utilityCopyBtn}
                          onClick={() => void handleCopy('mcp-url', `${origin}/mcp`)}
                        >
                          {copiedKey === 'mcp-url' ? 'Copied /mcp URL' : 'Copy /mcp URL'}
                        </button>
                      </div>
                      <a
                        href={activeSkill.skillDocPath}
                        className={styles.rawLink}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View SKILL.md ↗
                      </a>
                    </div>
                  </>
                ) : (
                  <>
                    <pre
                      className={styles.copyablePre}
                      data-copied={copiedKey === `client:${activeClient.id}`}
                      title="Click to copy setup snippet"
                      onClick={() =>
                        handlePreCopy(`client:${activeClient.id}`, activeClient.code(origin))
                      }
                    >
                      {activeClient.code(origin)}
                    </pre>
                    <p className={styles.hint}>{activeClient.hint}</p>
                    <div className={styles.actionBar}>
                      <div className={styles.actionGroup}>
                        <button
                          type="button"
                          className={styles.primaryCopyBtn}
                          onClick={() =>
                            void handleCopy(`client:${activeClient.id}`, activeClient.code(origin))
                          }
                        >
                          <Icon
                            name={copiedKey === `client:${activeClient.id}` ? 'check' : 'copy'}
                            size={13}
                          />
                          {copiedKey === `client:${activeClient.id}` ? 'Copied' : 'Copy setup'}
                        </button>
                        <button
                          type="button"
                          className={styles.utilityCopyBtn}
                          onClick={() => setBridgeTab('prompt')}
                        >
                          Back to prompt
                        </button>
                      </div>
                      {activeClient.docSlug ? (
                        <AppLink
                          href={`/docs/clients/${activeClient.docSlug}`}
                          className={styles.rawLink}
                        >
                          {activeClient.label} guide →
                        </AppLink>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            </section>

            <section
              className={styles.workflowCard}
              aria-label="How your MCP assistant runs this skill"
            >
              <div className={styles.workflowHeader}>
                <h2 className={styles.workflowHeading}>How your assistant executes it</h2>
                <span className={styles.workflowSub}>
                  Click any stage to inspect live MCP tool JSON
                </span>
              </div>

              <div className={styles.stageGrid}>
                {WORKFLOW_STAGES.map((stage) => {
                  const selected = inspectOpen && activeStageId === stage.id;
                  return (
                    <button
                      key={stage.id}
                      type="button"
                      className={styles.stageBtn}
                      aria-pressed={selected}
                      onClick={() => selectStage(stage.id)}
                    >
                      <span className={styles.stageTop}>
                        <span className={styles.stageNum}>{stage.num}</span>
                        <span className={styles.stageTag}>{stage.tag}</span>
                      </span>
                      <span className={styles.stageTitle}>{stage.title}</span>
                      <span className={styles.stageTools}>{stage.toolsLabel}</span>
                    </button>
                  );
                })}
              </div>

              {inspectOpen ? (
                <div className={styles.inspectorPanel}>
                  <div className={styles.inspectorBar}>
                    <div className={styles.inspectorPills}>
                      {stageSteps.map((step) => (
                        <button
                          key={step.id}
                          type="button"
                          className={styles.inspectorPill}
                          aria-pressed={activeStep.id === step.id}
                          onClick={() => setSelectedStepId(step.id)}
                        >
                          {step.tool}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className={styles.utilityCopyBtn}
                      onClick={() =>
                        void handleCopy(
                          `step:${activeStep.id}`,
                          JSON.stringify(activeStep.payload, null, 2),
                        )
                      }
                    >
                      {copiedKey === `step:${activeStep.id}` ? 'Copied JSON' : 'Copy JSON'}
                    </button>
                  </div>
                  <p className={styles.inspectorDesc}>
                    {activeStep.summary} (<code>{activeStep.restEndpoint}</code>)
                  </p>
                  <pre className={styles.jsonPre}>
                    {JSON.stringify(activeStep.payload, null, 2)}
                  </pre>
                </div>
              ) : null}

              <div className={styles.quoteSection}>
                <div className={styles.quoteTop}>
                  <div className={styles.quoteIntro}>
                    <span className={styles.quoteTitle}>Live $0 batch quote &amp; skill check</span>
                    <span className={styles.hint}>
                      Checks <code>reverse-video/SKILL.md</code> and quotes a 3-step image + video +
                      speech plan.
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.utilityCopyBtn}
                    disabled={dryRunLoading}
                    onClick={() => void runLiveDryRun()}
                  >
                    {dryRunLoading
                      ? 'Checking…'
                      : dryRunResult
                        ? 'Refresh $0 check'
                        : 'Run $0 check'}
                  </button>
                </div>

                {dryRunError ? <div className={styles.errorNote}>{dryRunError}</div> : null}

                {dryRunResult ? (
                  <>
                    <div className={styles.quoteSummaryRow}>
                      <span className={styles.quoteHeadline}>
                        3-step sample total ·{' '}
                        {dryRunResult.skillOk
                          ? `SKILL.md ${
                              dryRunResult.skillBytes !== null
                                ? `${(dryRunResult.skillBytes / 1024).toFixed(1)} KiB`
                                : 'ready'
                            }`
                          : `SKILL.md unavailable (HTTP ${dryRunResult.skillStatus ?? 'error'})`}
                      </span>
                      <span className={styles.quoteTotal}>
                        {dryRunResult.totalEstimatedMicros !== null
                          ? formatUsdCents(dryRunResult.totalEstimatedMicros)
                          : 'Unknown'}
                      </span>
                    </div>
                    <table className={styles.quoteTable}>
                      <thead>
                        <tr>
                          <th>Step</th>
                          <th>Cheapest route</th>
                          <th>Estimate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dryRunResult.items.map((item) => (
                          <tr key={item.index}>
                            <td>
                              <span className={styles.quoteModel}>{item.modelId}</span>
                              <span className={styles.quoteOp}>{item.operation}</span>
                            </td>
                            <td>
                              <span className={styles.quoteRoute}>
                                {item.selectedRouteId ?? 'auto'}
                              </span>
                            </td>
                            <td>
                              {item.estimatedCostMicros !== null &&
                              item.estimatedCostMicros !== undefined
                                ? formatUsdCents(item.estimatedCostMicros)
                                : 'Unknown'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className={styles.hint}>{dryRunResult.sourceNote}</p>
                  </>
                ) : null}
              </div>
            </section>
          </div>
        </div>

        {/* Docs-style directory section distinguishing the two playgrounds */}
        <section className={styles.dirSection} aria-labelledby="two-playgrounds-heading">
          <div className={styles.dirHeader}>
            <h2 id="two-playgrounds-heading">Two playgrounds, two workflows</h2>
            <span className={styles.dirCount}>MCP skills vs single-model runs</span>
          </div>
          <div className={styles.topicGrid}>
            <AppLink
              href={mode === 'hub' ? `/skills/${activeSkill.slug}` : '/docs/media-processing'}
              className={styles.topicCard}
            >
              <div className={styles.topicTop}>
                <h3>
                  {mode === 'hub'
                    ? `${activeSkill.title} MCP Skill`
                    : 'MCP Skills Playground (here)'}
                </h3>
                <span className={styles.topicBadge}>MCP-only</span>
              </div>
              <p>
                Built for multi-step agent skills like Reverse Video — your MCP assistant handles
                shot breakdown, prompt writing, batch cost approval, and QA while OpenGen runs media
                utilities and model calls server-side.
              </p>
              <span className={styles.topicPath}>
                {mode === 'hub'
                  ? `/skills/${activeSkill.slug} · ${activeSkill.skillDocPath} →`
                  : '/skills · /docs/media-processing →'}
              </span>
            </AppLink>

            <AppLink href="/playground" className={styles.topicCard}>
              <div className={styles.topicTop}>
                <h3>Model Playground</h3>
                <span className={styles.topicBadge}>Browser-direct</span>
              </div>
              <p>
                Built for direct single-model runs in your browser — pick an exact variant like
                Seedance, GPT Image, Nano Banana, Kling, or Wan, compare routes, and generate
                immediately without an MCP assistant.
              </p>
              <span className={styles.topicPath}>/playground · /playground/compare →</span>
            </AppLink>
          </div>
        </section>

        {/* Server-rendered factual Q&A matching FAQPage JSON-LD & GEO Markdown twins */}
        <section className={styles.dirSection} id="faq" aria-labelledby="skills-faq-heading">
          <div className={styles.dirHeader}>
            <h2 id="skills-faq-heading">Frequently asked questions</h2>
            <span className={styles.dirCount}>
              {mode === 'detail' ? `${activeSkill.title} · Zero local installs` : 'MCP Skills FAQ'}
            </span>
          </div>
          <div className={styles.faqGrid}>
            {visibleFaqs.map((item) => (
              <article key={item.question} className={styles.faqCard}>
                <h3>{item.question}</h3>
                <p>{item.answer}</p>
              </article>
            ))}
          </div>
          <nav className={styles.resourceRow} aria-label="Machine-readable and documentation links">
            <span>Machine-readable &amp; docs:</span>
            <a href={markdownTwinPath}>Page as Markdown (.md)</a>
            <a href={activeSkill.skillDocPath}>{activeSkill.slug}/SKILL.md</a>
            <AppLink href="/docs/media-processing">Media Processing API</AppLink>
            <AppLink href="/docs/mcp">21 MCP Tools</AppLink>
            <AppLink href="/docs/clients">Connect an Agent</AppLink>
            {mode === 'detail' ? (
              <AppLink href="/skills">All MCP Skills</AppLink>
            ) : (
              <AppLink href={`/skills/${activeSkill.slug}`}>{activeSkill.title} Detail</AppLink>
            )}
          </nav>
        </section>
      </main>
      <Footer />
    </>
  );
}
