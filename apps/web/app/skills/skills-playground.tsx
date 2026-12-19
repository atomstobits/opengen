'use client';

import { useCallback, useMemo, useState } from 'react';
import { McpIcon } from '../brand-icons';
import { formatUsdCents } from '../format-usd';
import { usePublicOrigin } from '../public-origin';
import { AppLink, Footer, Icon, SiteHeader } from '../ui';
import {
  DEFAULT_REVERSE_VIDEO_BRIEF,
  REVERSE_VIDEO_PRESETS,
  SAMPLE_BATCH_ESTIMATE_REQUEST,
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

interface McpClientSnippet {
  id: string;
  label: string;
  code: (origin: string) => string;
  hint: string;
}

const MCP_CLIENT_SNIPPETS: readonly McpClientSnippet[] = [
  {
    id: 'claude',
    label: 'Claude',
    code: (origin) => `${origin}/mcp`,
    hint: 'Customize → Connectors → Add custom connector with OAuth (DCR), then paste the prompt above.',
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    code: (origin) => `${origin}/mcp`,
    hint: 'Plugins → Add custom MCP server → OAuth (DCR), then paste the prompt above.',
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    code: (origin) =>
      `claude mcp add --transport http opengen ${origin}/mcp && claude mcp login opengen`,
    hint: 'Registers OpenGen MCP with browser OAuth (zero local video tooling required).',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    code: (origin) =>
      JSON.stringify({ mcpServers: { opengen: { url: `${origin}/mcp` } } }, null, 2),
    hint: 'Add to ~/.cursor/mcp.json and approve browser OAuth when Cursor connects.',
  },
  {
    id: 'codex',
    label: 'Codex',
    code: (origin) =>
      `codex mcp add opengen --url ${origin}/mcp\ncodex mcp login opengen --scopes read,generate --oauth-client-registration dcr`,
    hint: 'Connects Streamable HTTP MCP with read + generate scopes.',
  },
  {
    id: 'skill-plugin',
    label: 'Install skill locally',
    code: (origin) => `npx @opengen-dev/cli skills install --origin ${origin}`,
    hint: 'Optional: installs the opengen + reverse-video SKILL.md bundle for local agent hosts.',
  },
];

interface BatchQuoteItem {
  index: number;
  modelId: string;
  operation: string;
  selectedRouteId?: string | null;
  estimatedCostMicros?: number | null;
  recommendedMaxCostMicros?: number | null;
}

interface LiveDryRunResult {
  readonlyToolsCount: number | null;
  skillBytes: number | null;
  totalEstimatedMicros: number | null;
  totalRecommendedMaxMicros: number | null;
  unknownEstimateCount: number;
  items: BatchQuoteItem[];
  sourceNote: string;
}

type MonitorTab = 'prompt' | 'pipeline' | 'dry-run';

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function SkillsPlayground({
  initialSkillSlug = 'reverse-video',
  initialOrigin,
}: {
  initialSkillSlug?: string;
  initialOrigin: string;
}) {
  const origin = usePublicOrigin() || initialOrigin;
  const skills = useMemo(() => listPublishedMcpSkills(), []);
  const activeSkill: McpSkillCatalogCard =
    skills.find((item) => item.slug === initialSkillSlug) ?? skills[0]!;

  const [state, setState] = useState<ReverseVideoBriefState>(DEFAULT_REVERSE_VIDEO_BRIEF);
  const [activePreset, setActivePreset] = useState<string>('themed-remix');
  const [monitorTab, setMonitorTab] = useState<MonitorTab>('prompt');
  const [selectedClientId, setSelectedClientId] = useState<string>('claude');
  const [selectedStepId, setSelectedStepId] = useState<string>('inspect');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [dryRunLoading, setDryRunLoading] = useState(false);
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<LiveDryRunResult | null>(null);

  const detectedPlatform = useMemo(
    () => (state.sourceMode === 'url' ? detectSourceUrlPlatform(state.sourceUrl) : null),
    [state.sourceMode, state.sourceUrl],
  );

  const generatedPrompt = useMemo(() => buildReverseVideoMcpPrompt(state, origin), [state, origin]);

  const pipelineSteps = useMemo(() => buildReverseVideoPipelineSteps(state), [state]);
  const activeStep = pipelineSteps.find((step) => step.id === selectedStepId) ?? pipelineSteps[0]!;

  const activeClient =
    MCP_CLIENT_SNIPPETS.find((client) => client.id === selectedClientId) ?? MCP_CLIENT_SNIPPETS[0]!;

  const handleCopy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    }
  }, []);

  const applyPreset = useCallback((presetId: string) => {
    const found = REVERSE_VIDEO_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePreset(presetId);
    setState((prev) => ({ ...prev, ...found.state }));
  }, []);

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
        totalRecommendedMaxCostMicros?: number | null;
        unknownEstimateCount?: number;
        estimates?: Array<{
          modelId?: string;
          operation?: string;
          selected?: { routeId?: string; estimatedCostMicros?: number | null } | null;
          lowestEstimatedCostMicros?: number | null;
          recommendedMaxCostMicros?: number | null;
          candidates?: Array<{ routeId?: string; estimatedCostMicros?: number | null }>;
        }>;
      };

      const skillText = skillRes.ok ? await skillRes.text() : null;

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
          recommendedMaxCostMicros: entry.recommendedMaxCostMicros ?? null,
        };
      });

      setDryRunResult({
        readonlyToolsCount,
        skillBytes: skillText ? new TextEncoder().encode(skillText).byteLength : null,
        totalEstimatedMicros:
          batchJson.totalEstimatedCostMicros ?? batchJson.totalLowestEstimatedCostMicros ?? null,
        totalRecommendedMaxMicros: batchJson.totalRecommendedMaxCostMicros ?? null,
        unknownEstimateCount: batchJson.unknownEstimateCount ?? 0,
        items,
        sourceNote:
          readonlyToolsCount !== null
            ? 'Live zero-auth probe verified /mcp/readonly, /skills/reverse-video/SKILL.md, and /v1/pricing/estimate/batch.'
            : 'Verified /skills/reverse-video/SKILL.md and local /v1/pricing/estimate/batch (connect an API backend for live /mcp/readonly tool count).',
      });
    } catch (error) {
      setDryRunError(
        error instanceof Error ? error.message : 'Unable to complete live zero-auth MCP dry-run.',
      );
    } finally {
      setDryRunLoading(false);
    }
  }, []);

  return (
    <>
      <SiteHeader active="skills" />
      <main className={`page-width ${styles.page}`}>
        <section className={styles.hero} aria-labelledby="skills-playground-title">
          <div className={styles.heroTop}>
            <div className={styles.kickerRow}>
              <span className={styles.mcpBadge}>
                <McpIcon />
                MCP-Only Playground
              </span>
              <span className={styles.kickerNote}>
                Agentic multi-step workflows · Zero local installs · Powered by your own MCP
                assistant
              </span>
            </div>
            <AppLink href="/playground" className={styles.modelPlaygroundLink}>
              Need single-model generation? Open Model Playground <Icon name="arrow" size={14} />
            </AppLink>
          </div>

          <h1 id="skills-playground-title" className={styles.heroTitle}>
            MCP Skills Playground
          </h1>
          <p className={styles.heroLead}>
            Configure multi-step creative skills like <strong>Reverse Video</strong> and hand a
            ready-to-execute brief straight to Claude, ChatGPT, Cursor, Claude Code, Codex, or
            Antigravity over OpenGen MCP. Your assistant orchestrates the reasoning while OpenGen
            runs media inspection, batch pricing, model generation, and headless composition
            server-side.
          </p>

          <div className={styles.skillRail} role="navigation" aria-label="Published MCP skills">
            <span className={styles.skillRailLabel}>Skills</span>
            {skills.map((skill) => {
              const isActive = skill.slug === activeSkill.slug;
              return (
                <AppLink
                  key={skill.slug}
                  href={`/skills/${skill.slug}`}
                  className={`${styles.skillTab} ${isActive ? styles.skillTabActive : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span>{skill.title}</span>
                  <span className={styles.skillTabMeta}>{skill.tools.length} MCP tools</span>
                </AppLink>
              );
            })}
            <span className={styles.skillTabMuted}>More MCP workflow skills coming next</span>
          </div>
        </section>

        <section className={styles.studio} aria-label={`${activeSkill.title} MCP studio`}>
          <div className={styles.composerPane}>
            <div className={styles.paneHeader}>
              <div>
                <span className={styles.paneEyebrow}>Step 1 · Configure Brief</span>
                <h2 className={styles.paneTitle}>{activeSkill.title} Brief Builder</h2>
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>Starter scenarios</span>
              <div className={styles.presetRow}>
                {REVERSE_VIDEO_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`${styles.presetButton} ${
                      activePreset === preset.id ? styles.presetButtonActive : ''
                    }`}
                    onClick={() => applyPreset(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.field}>
              <div className={styles.fieldRow}>
                <span className={styles.fieldLabel}>Source video input</span>
                {detectedPlatform ? (
                  <span
                    className={
                      detectedPlatform.kind === 'social' || detectedPlatform.kind === 'direct'
                        ? styles.platformTag
                        : styles.platformTagMuted
                    }
                  >
                    {detectedPlatform.label}
                  </span>
                ) : null}
              </div>
              <div className={styles.segmented} role="group" aria-label="Source video input mode">
                {(
                  [
                    ['url', 'Video / Social URL'],
                    ['attachment', 'Chat Attachment'],
                    ['local', 'Local File'],
                  ] as readonly [ReverseVideoSourceMode, string][]
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={state.sourceMode === value}
                    className={`${styles.segButton} ${
                      state.sourceMode === value ? styles.segButtonActive : ''
                    }`}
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
                    className={styles.textInput}
                    value={state.sourceUrl}
                    placeholder="https://www.tiktok.com/... or https://.../clip.mp4"
                    onChange={(event) =>
                      setState((prev) => ({ ...prev, sourceUrl: event.target.value }))
                    }
                  />
                  <p className={styles.inlineHint}>
                    Supports TikTok, YouTube, Instagram, X, LinkedIn (on Cloud gateways), or direct
                    HTTPS MP4/WebM/MOV URLs up to 100 MiB.
                  </p>
                </>
              ) : state.sourceMode === 'local' ? (
                <>
                  <input
                    type="text"
                    aria-label="Local reference video path"
                    className={styles.textInput}
                    value={state.localFileHint}
                    placeholder="./reference-clip.mp4"
                    onChange={(event) =>
                      setState((prev) => ({ ...prev, localFileHint: event.target.value }))
                    }
                  />
                  <p className={styles.inlineHint}>
                    Your local coding agent uploads the file privately using presigned PUT up to 100
                    MiB.
                  </p>
                </>
              ) : (
                <p className={styles.inlineHint}>
                  Attach the video directly in Claude, ChatGPT, or Antigravity — your assistant
                  ingests it privately via MCP <code>upload_attachment</code>.
                </p>
              )}
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>Workflow mode</span>
              <div
                className={`${styles.segmented} ${styles.segmentedTwo}`}
                role="group"
                aria-label="Reverse video workflow mode"
              >
                <button
                  type="button"
                  aria-pressed={state.workMode === 'remix'}
                  className={`${styles.segButton} ${
                    state.workMode === 'remix' ? styles.segButtonActive : ''
                  }`}
                  onClick={() => setState((prev) => ({ ...prev, workMode: 'remix' }))}
                >
                  Remix (New Theme / Brand)
                </button>
                <button
                  type="button"
                  aria-pressed={state.workMode === 'replicate'}
                  className={`${styles.segButton} ${
                    state.workMode === 'replicate' ? styles.segButtonActive : ''
                  }`}
                  onClick={() => setState((prev) => ({ ...prev, workMode: 'replicate' }))}
                >
                  Replicate (Faithful Remake)
                </button>
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="rv-brief" className={styles.fieldLabel}>
                Creative direction &amp; changes
              </label>
              <textarea
                id="rv-brief"
                className={styles.textarea}
                value={state.brief}
                placeholder="Describe the new theme, narration, product swap, or fidelity requirements..."
                onChange={(event) => setState((prev) => ({ ...prev, brief: event.target.value }))}
              />
            </div>

            <div className={styles.twoColFields}>
              <div className={styles.field}>
                <label htmlFor="rv-aspect" className={styles.fieldLabel}>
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
                  <option value="match">Match source video</option>
                  <option value="9:16">9:16 Vertical (1080×1920)</option>
                  <option value="16:9">16:9 Widescreen (1920×1080)</option>
                  <option value="1:1">1:1 Square (1080×1080)</option>
                </select>
              </div>

              <div className={styles.field}>
                <label htmlFor="rv-render" className={styles.fieldLabel}>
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
                  <option value="auto">Auto (FFmpeg + HTML/CSS/SVG)</option>
                  <option value="timeline">Fast FFmpeg Timeline (Stage 2A)</option>
                  <option value="composition">Headless HTML/CSS/SVG (Stage 2B)</option>
                </select>
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>Upfront spend ceiling (before generate)</span>
              <div className={styles.budgetRow} role="group" aria-label="Upfront spend ceiling">
                {(
                  [
                    ['2', '$2'],
                    ['5', '$5'],
                    ['10', '$10'],
                    ['25', '$25'],
                    ['ask', 'Ask after quote'],
                  ] as readonly [ReverseVideoBudgetCap, string][]
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={state.budgetCap === value}
                    className={`${styles.budgetButton} ${
                      state.budgetCap === value ? styles.budgetButtonActive : ''
                    }`}
                    onClick={() => setState((prev) => ({ ...prev, budgetCap: value }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                checked={state.includeDiffQa}
                onChange={(event) =>
                  setState((prev) => ({ ...prev, includeDiffQa: event.target.checked }))
                }
              />
              <span>
                <span className={styles.toggleTitle}>Run visual QA diff before delivery</span>
                <span className={styles.toggleDesc}>
                  Calls <code>diff_video</code> (Option A included utility) for SSIM/PSNR scores and
                  a side-by-side contact sheet.
                </span>
              </span>
            </label>
          </div>

          <div className={styles.monitorPane}>
            <div className={styles.paneHeader}>
              <div>
                <span className={styles.paneEyebrow}>Step 2 · Launch in Your MCP Assistant</span>
                <h2 className={styles.paneTitle}>MCP Launchpad &amp; Tool Inspector</h2>
              </div>
            </div>

            <div className={styles.monitorTabs} role="tablist" aria-label="MCP Playground views">
              <button
                type="button"
                role="tab"
                aria-selected={monitorTab === 'prompt'}
                className={`${styles.monitorTab} ${
                  monitorTab === 'prompt' ? styles.monitorTabActive : ''
                }`}
                onClick={() => setMonitorTab('prompt')}
              >
                Prompt &amp; Connect
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={monitorTab === 'pipeline'}
                className={`${styles.monitorTab} ${
                  monitorTab === 'pipeline' ? styles.monitorTabActive : ''
                }`}
                onClick={() => setMonitorTab('pipeline')}
              >
                6-Step MCP Pipeline
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={monitorTab === 'dry-run'}
                className={`${styles.monitorTab} ${
                  monitorTab === 'dry-run' ? styles.monitorTabActive : ''
                }`}
                onClick={() => setMonitorTab('dry-run')}
              >
                Live $0 MCP Dry-Run
              </button>
            </div>

            {monitorTab === 'prompt' ? (
              <>
                <div className={styles.promptWell}>
                  <div className={styles.promptWellBar}>
                    <span className={styles.promptWellLabel}>
                      Ready for MCP · {activeSkill.resourceUri}
                    </span>
                    <div className={styles.promptWellActions}>
                      <a
                        href={activeSkill.skillDocPath}
                        className={styles.secondaryLink}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View SKILL.md
                      </a>
                      <button
                        type="button"
                        className={styles.primaryCopyBtn}
                        onClick={() => handleCopy('prompt', generatedPrompt)}
                      >
                        <Icon name={copiedKey === 'prompt' ? 'check' : 'copy'} size={14} />
                        {copiedKey === 'prompt' ? 'Prompt copied' : 'Copy MCP prompt'}
                      </button>
                    </div>
                  </div>
                  <pre className={styles.promptPre}>{generatedPrompt}</pre>
                </div>

                <div className={styles.connectBox}>
                  <span className={styles.fieldLabel}>
                    Connect OpenGen MCP once (OAuth 2.1 DCR)
                  </span>
                  <div className={styles.clientTabs} role="group" aria-label="MCP client setup">
                    {MCP_CLIENT_SNIPPETS.map((client) => (
                      <button
                        key={client.id}
                        type="button"
                        aria-pressed={selectedClientId === client.id}
                        className={`${styles.clientTab} ${
                          selectedClientId === client.id ? styles.clientTabActive : ''
                        }`}
                        onClick={() => setSelectedClientId(client.id)}
                      >
                        {client.label}
                      </button>
                    ))}
                  </div>
                  <div className={styles.snippetRow}>
                    <code className={styles.snippetCode}>{activeClient.code(origin)}</code>
                    <button
                      type="button"
                      className={styles.copyChip}
                      onClick={() =>
                        handleCopy(`client:${activeClient.id}`, activeClient.code(origin))
                      }
                    >
                      {copiedKey === `client:${activeClient.id}` ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className={styles.inlineHint}>
                    {activeClient.hint} <AppLink href="/docs/mcp">Full 21-tool MCP docs →</AppLink>
                  </p>
                </div>
              </>
            ) : monitorTab === 'pipeline' ? (
              <>
                <div className={styles.pipelineList} role="list">
                  {pipelineSteps.map((step) => (
                    <button
                      key={step.id}
                      type="button"
                      className={`${styles.stepBtn} ${
                        activeStep.id === step.id ? styles.stepBtnActive : ''
                      }`}
                      onClick={() => setSelectedStepId(step.id)}
                    >
                      <span className={styles.stepNum}>{step.index}</span>
                      <span className={styles.stepMain}>
                        <span className={styles.stepTitle}>{step.title}</span>
                        <span className={styles.stepTool}>{step.tool}</span>
                      </span>
                      <span
                        className={
                          step.billingKind === 'included'
                            ? styles.billingIncluded
                            : step.billingKind === 'free'
                              ? styles.billingFree
                              : styles.billingBilled
                        }
                      >
                        {step.billingLabel}
                      </span>
                    </button>
                  ))}
                </div>

                <div className={styles.stepDetail}>
                  <div className={styles.fieldRow}>
                    <span className={styles.fieldLabel}>
                      {activeStep.tool} · {activeStep.restEndpoint}
                    </span>
                    <button
                      type="button"
                      className={styles.copyChip}
                      onClick={() =>
                        handleCopy(
                          `step:${activeStep.id}`,
                          JSON.stringify(activeStep.payload, null, 2),
                        )
                      }
                    >
                      {copiedKey === `step:${activeStep.id}` ? 'Copied JSON' : 'Copy JSON'}
                    </button>
                  </div>
                  <p className={styles.stepDetailSummary}>{activeStep.summary}</p>
                  <pre className={styles.jsonPre}>
                    {JSON.stringify(activeStep.payload, null, 2)}
                  </pre>
                </div>
              </>
            ) : (
              <div className={styles.dryRunBox}>
                <div className={styles.dryRunBar}>
                  <div>
                    <strong style={{ display: 'block', fontSize: 14 }}>
                      Zero-auth live check against this OpenGen gateway
                    </strong>
                    <span className={styles.inlineHint}>
                      Probes <code>/mcp/readonly</code>, fetches <code>reverse-video/SKILL.md</code>
                      , and runs a 3-shot sample batch quote at <code>$0</code> spend.
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.primaryCopyBtn}
                    disabled={dryRunLoading}
                    onClick={runLiveDryRun}
                  >
                    {dryRunLoading ? 'Running dry-run…' : 'Run live $0 dry-run'}
                  </button>
                </div>

                {dryRunError ? <div className={styles.errorNote}>{dryRunError}</div> : null}

                {dryRunResult ? (
                  <>
                    <div className={styles.dryRunStats}>
                      <div className={styles.statPlate}>
                        <span className={styles.statLabel}>Public MCP Tools</span>
                        <span className={styles.statValue}>
                          {dryRunResult.readonlyToolsCount ?? '4 (spec)'}
                        </span>
                      </div>
                      <div className={styles.statPlate}>
                        <span className={styles.statLabel}>Skill Spec Size</span>
                        <span className={styles.statValue}>
                          {dryRunResult.skillBytes !== null
                            ? `${(dryRunResult.skillBytes / 1024).toFixed(1)} KiB`
                            : '—'}
                        </span>
                      </div>
                      <div className={styles.statPlate}>
                        <span className={styles.statLabel}>3-Step Sample Quote</span>
                        <span className={styles.statValue}>
                          {dryRunResult.totalEstimatedMicros !== null
                            ? formatUsdCents(dryRunResult.totalEstimatedMicros)
                            : 'Unknown'}
                        </span>
                      </div>
                    </div>

                    <table className={styles.quoteTable}>
                      <thead>
                        <tr>
                          <th>Planned step</th>
                          <th>Selected route</th>
                          <th>Estimate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dryRunResult.items.map((item) => (
                          <tr key={item.index}>
                            <td>
                              <code>{item.modelId}</code> · {item.operation}
                            </td>
                            <td>
                              <code>{item.selectedRouteId ?? 'auto'}</code>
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
                    <p className={styles.inlineHint}>{dryRunResult.sourceNote}</p>
                  </>
                ) : (
                  <p className={styles.inlineHint}>
                    Click <strong>Run live $0 dry-run</strong> to inspect live single-source batch
                    pricing across 1 clean-plate image, 1 video shot, and 1 voiceover track without
                    signing in or spending credit.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        <section
          className={styles.contrastSection}
          aria-label="MCP Skills Playground vs Model Playground"
        >
          <article className={`${styles.contrastCard} ${styles.contrastCardAgent}`}>
            <span className={styles.contrastEyebrow}>You are here · /skills</span>
            <h2 className={styles.contrastTitle}>MCP Skills Playground (MCP-Only)</h2>
            <ul className={styles.contrastList}>
              <li>
                Built for <strong>multi-step workflows</strong> (Reverse Video today; more skills
                next) where reasoning, shot planning, and QA belong in your own AI assistant.
              </li>
              <li>
                <strong>Zero local installs</strong> and <strong>$0 LLM markup</strong> — Claude,
                ChatGPT, Cursor, Claude Code, Codex, or Antigravity drives OpenGen&apos;s 21 MCP
                tools directly.
              </li>
              <li>
                Server-side media utilities (<code>inspect_video</code>,{' '}
                <code>prepare_video_clip</code>, <code>render_composition</code>,{' '}
                <code>diff_video</code>) are included under funded-workspace quotas; you only pay
                for approved AI model generations.
              </li>
            </ul>
            <div className={styles.contrastFooter}>
              <AppLink href="/docs/media-processing">Read Media Processing &amp; Quotas →</AppLink>
            </div>
          </article>

          <article className={styles.contrastCard}>
            <span className={styles.contrastEyebrow}>Separate surface · /playground</span>
            <h2 className={styles.contrastTitle}>Model Playground (Browser-Direct)</h2>
            <ul className={styles.contrastList}>
              <li>
                Built for <strong>single-model runs</strong> — pick an exact variant like Seedance,
                GPT Image, Nano Banana, Kling, or Wan and run directly in the browser.
              </li>
              <li>
                Compare provider routes side-by-side in <code>/playground/compare</code>, preview
                gallery examples, and inspect per-model parameters visually.
              </li>
              <li>
                No external MCP assistant required — sign in and generate right from your browser
                workspace.
              </li>
            </ul>
            <div className={styles.contrastFooter}>
              <AppLink href="/playground">Open Model Playground →</AppLink>
            </div>
          </article>
        </section>
      </main>
      <Footer />
    </>
  );
}
