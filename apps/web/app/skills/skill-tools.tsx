'use client';
import { useCallback, useMemo, useState } from 'react';
import { ModelIcon, ProviderIcon } from '../brand-icons';
import { formatUsdCents } from '../format-usd';
import {
  SAMPLE_BATCH_ESTIMATE_REQUEST,
  buildReverseVideoPipelineSteps,
  type ReverseVideoBriefState,
} from './reverse-video-brief';
import { exampleModelName } from './example-paths';
import styles from './skills-playground.module.css';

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
  providerId?: string;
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
    try {
      textarea.select();
      return document.execCommand('copy');
    } finally {
      textarea.remove();
    }
  } catch {
    return false;
  }
}

export function useSkillCopy() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const handleCopy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    }
    return ok;
  }, []);

  return { copiedKey, handleCopy };
}

export function SkillTools({ state }: { state: ReverseVideoBriefState }) {
  const quote = useSampleQuote();
  return <WorkflowPanel state={state} quote={quote} />;
}

export function WorkflowPanel({
  state,
  quote,
}: {
  state: ReverseVideoBriefState;
  quote: ReturnType<typeof useSampleQuote>;
}) {
  const { copiedKey, handleCopy } = useSkillCopy();
  const [activeStageId, setActiveStageId] = useState<WorkflowStageId>('acquire-inspect');
  const [inspectOpen, setInspectOpen] = useState<boolean>(false);
  const [selectedStepId, setSelectedStepId] = useState<string>('inspect');
  const { dryRunLoading, dryRunError, dryRunResult, runLiveDryRun } = quote;
  const pipelineSteps = useMemo(() => buildReverseVideoPipelineSteps(state), [state]);
  const activeStage =
    WORKFLOW_STAGES.find((stage) => stage.id === activeStageId) ?? WORKFLOW_STAGES[0];
  const stageSteps = pipelineSteps.filter((step) =>
    (activeStage.stepIds as readonly string[]).includes(step.id),
  );
  const activeStep =
    stageSteps.find((step) => step.id === selectedStepId) ?? stageSteps[0] ?? pipelineSteps[0]!;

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

  return (
    <section className={styles.workflowCard} aria-label="How your MCP assistant runs this skill">
      <div className={styles.workflowHeader}>
        <h2 className={styles.workflowHeading}>How your assistant executes it</h2>
        <span className={styles.workflowSub}>Select a stage to inspect sample MCP requests</span>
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
          <pre className={styles.jsonPre + ' og-private-content ph-no-capture'}>
            {JSON.stringify(activeStep.payload, null, 2)}
          </pre>
        </div>
      ) : null}

      <div className={styles.quoteSection}>
        <div className={styles.quoteTop}>
          <div className={styles.quoteIntro}>
            <span className={styles.quoteTitle}>Sample quote &amp; skill check</span>
            <span className={styles.hint}>
              This free check uses a fixed image, video and speech sample. Your agent prices your
              actual brief separately.
            </span>
          </div>
          <button
            type="button"
            className={styles.utilityCopyBtn}
            disabled={dryRunLoading}
            onClick={() => void runLiveDryRun()}
          >
            {dryRunLoading ? 'Checking…' : dryRunResult ? 'Refresh prices' : 'Check sample prices'}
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
                  <th>Provider</th>
                  <th>Estimate</th>
                </tr>
              </thead>
              <tbody>
                {dryRunResult.items.map((item) => (
                  <tr key={item.index}>
                    <td>
                      <span className={styles.quoteModel} title={item.modelId}>
                        <ModelIcon modelId={item.modelId} inline size={15} />
                        {exampleModelName(item.modelId)}
                      </span>
                      <span className={styles.quoteOp}>{item.operation}</span>
                    </td>
                    <td>
                      <span className={styles.quoteRoute}>
                        {item.providerId ? (
                          <>
                            <ProviderIcon
                              providerId={item.providerId}
                              size={14}
                              style={{
                                display: 'inline-block',
                                verticalAlign: '-.1em',
                                marginRight: '4px',
                              }}
                            />
                            {(
                              {
                                atlascloud: 'Atlas Cloud',
                                byteplus: 'BytePlus',
                                elevenlabs: 'ElevenLabs',
                                openai: 'OpenAI',
                              } as Record<string, string>
                            )[item.providerId] ?? item.providerId}
                          </>
                        ) : (
                          '—'
                        )}
                      </span>
                    </td>
                    <td>
                      {item.estimatedCostMicros !== null && item.estimatedCostMicros !== undefined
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
  );
}

export function useSampleQuote() {
  const [dryRunLoading, setDryRunLoading] = useState(false);
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<LiveDryRunResult | null>(null);

  const runLiveDryRun = useCallback(async () => {
    setDryRunLoading(true);
    setDryRunError(null);
    try {
      const [batchRes, skillRes, mcpRes] = await Promise.all([
        fetch('/v1/pricing/estimate/batch', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify(SAMPLE_BATCH_ESTIMATE_REQUEST),
        }),
        fetch('/skills/reverse-video/SKILL.md', {
          method: 'GET',
          headers: { accept: 'text/markdown, text/plain' },
        }),
        fetch('/mcp/readonly', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
            params: {},
          }),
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
          selectedRouteId?: string;
          selected?: {
            routeId?: string;
            estimatedCostMicros?: number | null;
          } | null;
          lowestEstimatedCostMicros?: number | null;
          candidates?: Array<{
            providerId?: string;
            executable?: boolean;
            routeId?: string;
            estimatedCostMicros?: number | null;
          }>;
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
        const routeId = entry.selectedRouteId ?? entry.selected?.routeId;
        const chosen = entry.candidates?.find(
          (row) => routeId && row.routeId === routeId && row.executable !== false,
        );
        return {
          index: idx,
          modelId:
            entry.modelId ?? SAMPLE_BATCH_ESTIMATE_REQUEST.requests[idx]?.modelId ?? 'unknown',
          operation:
            entry.operation ?? SAMPLE_BATCH_ESTIMATE_REQUEST.requests[idx]?.operation ?? 'unknown',
          providerId: chosen?.providerId,
          estimatedCostMicros:
            chosen?.estimatedCostMicros ?? entry.selected?.estimatedCostMicros ?? null,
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

  return { dryRunLoading, dryRunError, dryRunResult, runLiveDryRun };
}
