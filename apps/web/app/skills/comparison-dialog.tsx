'use client';

import type { SkillShowcaseExample } from '../edition-contract';
import { ExampleText, ExampleViewer } from '../example-viewer';
import design from '../example-viewer.module.css';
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
import { formatPublishedDate } from './comparison-format';

export function ComparisonDetailDialog({
  example,
  examplesCount,
  onStep,
  onClose,
  onUseBrief,
}: {
  example: SkillShowcaseExample;
  examplesCount: number;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  onUseBrief: (example: SkillShowcaseExample) => void;
}) {
  const metric = sourceMetric(example);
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
