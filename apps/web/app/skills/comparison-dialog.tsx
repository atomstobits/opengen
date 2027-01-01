'use client';

import { useEffect, useState } from 'react';
import type { SkillShowcaseExample } from '../edition-contract';
import { ExampleText, ExampleViewer } from '../example-viewer';
import design from '../example-viewer.module.css';
import { formatUsdPrice } from '../format-usd';
import { Icon } from '../ui';
import { ModelIcon } from '../brand-icons';
import { ExamplePlayer } from './example-player';
import {
  exampleModelName,
  sourceMetric,
  lengthLabel,
  watchPath,
  modeLabel,
  platform,
  validUrl,
} from './example-paths';
import {
  buildExampleEstimatePlan,
  fetchWorkflowBatchEstimate,
  type LiveWorkflowEstimate,
} from './example-estimate';
import { formatPublishedDate } from './comparison-format';

export interface DialogSignupAction {
  href: string;
  onClick: (event: React.MouseEvent<HTMLAnchorElement>) => void;
}

export function ComparisonDetailDialog({
  example,
  examplesCount,
  onStep,
  onClose,
  onUseBrief,
  signupAction,
}: {
  example: SkillShowcaseExample;
  examplesCount: number;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  onUseBrief: (example: SkillShowcaseExample) => void;
  signupAction?: DialogSignupAction;
}) {
  const metric = sourceMetric(example);
  const [estimate, setEstimate] = useState<LiveWorkflowEstimate | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setEstimate(null);
    setEstimateLoading(true);
    const plan = buildExampleEstimatePlan(example);
    fetchWorkflowBatchEstimate(plan, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setEstimate(res);
          setEstimateLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setEstimateLoading(false);
        }
      });
    return () => controller.abort();
  }, [example]);

  return (
    <ExampleViewer
      title={example.title}
      wide
      identity={
        <>
          Reverse Video · {modeLabel(example)} · {lengthLabel(example)}
        </>
      }
      close={onClose}
      step={examplesCount > 1 ? onStep : undefined}
      actions={
        <>
          <a href={watchPath(example.id)}>
            Example page <Icon name="arrow" size={14} />
          </a>
          <button
            type="button"
            onClick={() => {
              onClose();
              onUseBrief(example);
            }}
          >
            Use in Reverse Video <Icon name="arrow" size={15} />
          </button>
        </>
      }
    >
      <ExamplePlayer key={example.id} example={example} embedded />
      <div className={design.details}>
        <span>
          {example.workflow.shotCount} shots · {example.source.aspectRatio}
        </span>
        {validUrl(example.source.postUrl) && (
          <a href={example.source.postUrl} target="_blank" rel="noreferrer">
            {example.source.authorHandle} · {platform(example)} ↗
          </a>
        )}
        {metric && (
          <span>
            Original post · {metric.exact} · {metric.date} · {metric.source}
          </span>
        )}
      </div>
      <div className={design.models}>
        {example.workflow.models.map((id) => (
          <span key={id}>
            <ModelIcon modelId={id} size={16} />
            {exampleModelName(id)}
          </span>
        ))}
      </div>
      <div className={design.workflowBox} aria-label="Workflow breakdown and sample cost">
        <div className={design.workflowRow}>
          <div className={design.workflowFacts}>
            <span>
              {example.workflow.shotCount} {example.workflow.shotCount === 1 ? 'shot' : 'shots'}
            </span>
            <span>{lengthLabel(example)}</span>
            <span>
              {example.workflow.renderMode === 'timeline'
                ? 'FFmpeg timeline'
                : 'HTML/CSS/SVG composition'}
            </span>
          </div>
          <div className={design.workflowPrice}>
            <span>Live catalog sample</span>
            <strong>
              {estimateLoading
                ? 'Pricing…'
                : estimate?.totalEstimatedMicros != null
                  ? formatUsdPrice(estimate.totalEstimatedMicros, true)
                  : 'Quote before run'}
            </strong>
          </div>
        </div>
        <p className={design.workflowNote}>
          {estimate && estimate.items.length > 0
            ? estimate.items
                .map(
                  (item) =>
                    `${item.count}× ${exampleModelName(item.modelId)}${item.subtotalMicros !== null ? ` (${formatUsdPrice(item.subtotalMicros)})` : ''}`,
                )
                .join(' · ') + ' · Final cost approved before generation.'
            : 'Your agent quotes the exact models and waits for approval before spending.'}
        </p>
        {signupAction && (
          <div className={design.workflowCta}>
            <span>Inspect up to 2 social links &amp; 10 clips free · No card needed</span>
            <a
              href={signupAction.href}
              rel="nofollow"
              onClick={(event) => {
                signupAction.onClick(event);
                if (event.defaultPrevented) onClose();
              }}
            >
              Sign up free to remix <Icon name="arrow" size={14} />
            </a>
          </div>
        )}
      </div>
      <p className={design.summary}>{example.summary}</p>
      <ExampleText text={example.workflow.brief} kind="brief" />
      <div className={design.links}>
        <details>
          <summary>Source and production details</summary>
          <p>{example.source.caption}</p>
          <p>
            Published {formatPublishedDate(example.publishedAt, true)} ·{' '}
            {example.workflow.renderMode === 'timeline' ? 'Timeline' : 'Composition'}
            {example.workflow.wallTimeLabel && ' · ' + example.workflow.wallTimeLabel}
            {example.metrics?.ssimMean != null && ' · SSIM ' + example.metrics.ssimMean.toFixed(2)}
            {example.metrics?.durationDeltaSeconds != null &&
              ' · Δ ' + example.metrics.durationDeltaSeconds.toFixed(3) + 's'}
          </p>
        </details>
      </div>
    </ExampleViewer>
  );
}
