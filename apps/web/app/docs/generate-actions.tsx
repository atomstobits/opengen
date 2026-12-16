'use client';

import { useEffect, useState, useRef } from 'react';
import { generationRequests } from '@media-router/docs/generation-request';
import { McpIcon, ModelIcon } from '../brand-icons';
import { usePublicOrigin } from '../public-origin';
import { samplePlaygroundHref } from '../links';
import { formatUsdMicros } from '../route-pricing-comparison';
import { requestFor, settingsLabel, type Estimate } from '../series-estimates';
import { CopyButton, Icon } from '../ui';
import styles from './price-lab.module.css';

// A new selection remounts this component. Both copy actions must reuse one
// client-generated key for the exact request, including on repeated clicks.
export function GenerateActions({ quote, limit }: { quote: Estimate; limit: number | null }) {
  const { model, preset, rate } = quote;
  const origin = usePublicOrigin();
  const panel = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState('');
  const [preview, setPreview] = useState<'prompt' | 'curl'>();
  useEffect(() => {
    setKey(
      crypto.randomUUID?.() ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join(''),
    );
  }, []);
  useEffect(() => {
    if (preview) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [preview]);
  const snippets =
    key && limit !== null && Number.isSafeInteger(limit) && limit > 0
      ? generationRequests(origin, { ...requestFor(quote), maxCostMicros: limit }, key)
      : undefined;
  return (
    <section className={styles.generate} aria-label="Generate with MCP and API">
      <div className={styles.generationRow}>
        <div className={styles.generationTitle}>
          <h3>Generate this sample</h3>
          <span>
            {limit && limit > 0 ? 'Limit ' + formatUsdMicros(limit) : 'Limit unavailable'}
          </span>
        </div>
        <div className={styles.actions}>
          <CopyButton
            label="Copy MCP prompt"
            prefix={<McpIcon size={18} />}
            text={snippets?.prompt ?? ''}
            disabled={!snippets}
            onCopyStart={() => setPreview('prompt')}
          />
          <CopyButton
            label="Copy cURL"
            prefix={<Icon name="code" size={18} />}
            text={snippets?.curl ?? ''}
            disabled={!snippets}
            onCopyStart={() => setPreview('curl')}
          />
          <a href={samplePlaygroundHref(model.id, rate.id, model.operation, preset)}>
            Open in Playground <Icon name="arrow" size={17} />
          </a>
        </div>
      </div>
      <div className={styles.summary}>
        <span>
          <ModelIcon modelId={model.id} size={15} inline />
          {model.name} · {settingsLabel(preset)} · {rate.label}
        </span>
        <span>Copying is free. Running the request uses credits.</span>
      </div>
      {preview && snippets && (
        <div ref={panel} className={styles.generationPreview}>
          <div>
            <strong>
              {preview === 'prompt' ? 'MCP generation prompt' : 'API generation request'}
            </strong>
            <button
              aria-label="Close generation preview"
              type="button"
              onClick={() => setPreview(undefined)}
            >
              <Icon name="close" />
            </button>
          </div>
          <p>
            {preview === 'prompt'
              ? 'Paste into your agent. Confirm the route and spending limit before you approve.'
              : 'Set OPENGEN_API_KEY and review the prompt and limit before running this billable request.'}{' '}
            Reuse this request ID for retries.
          </p>
          <pre tabIndex={0} aria-label="Generation preview" className={styles.code}>
            {snippets[preview]}
          </pre>
        </div>
      )}
    </section>
  );
}
