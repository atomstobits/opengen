'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import { canonicalModelId, type Operation } from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import { CopyForAgentButton } from './agent-copy-button';
import { playgroundHref } from './links';
import { Icon } from './ui';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Resolves an optional `?variant=` query parameter from `window.location.search`
 * after hydration without forcing the Next.js route out of static/ISR caching.
 */
export function useSelectedVariantParam(
  validModelIds: readonly string[],
  initialVariant?: string,
): string | undefined {
  const [selectedVariant, setSelectedVariant] = useState<string | undefined>(initialVariant);

  useIsomorphicLayoutEffect(() => {
    if (initialVariant !== undefined || typeof window === 'undefined') return;
    const sync = () => {
      const raw = new URLSearchParams(window.location.search).get('variant')?.trim();
      if (!raw) {
        setSelectedVariant(undefined);
        return;
      }
      const canonical = canonicalModelId(raw);
      setSelectedVariant(validModelIds.includes(canonical) ? canonical : undefined);
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [initialVariant, validModelIds]);

  return selectedVariant;
}

/**
 * Resolves an optional `?operation=` query parameter from `window.location.search`
 * after hydration without forcing the Next.js route out of static/ISR caching.
 */
export function useSelectedOperationParam(initialOperation?: Operation): Operation | undefined {
  const [selectedOperation, setSelectedOperation] = useState<Operation | undefined>(
    initialOperation,
  );

  useIsomorphicLayoutEffect(() => {
    if (initialOperation !== undefined || typeof window === 'undefined') return;
    const sync = () => {
      const raw = new URLSearchParams(window.location.search).get('operation')?.trim();
      if (raw && (generationOperations as readonly string[]).includes(raw)) {
        setSelectedOperation(raw as Operation);
      } else {
        setSelectedOperation(undefined);
      }
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [initialOperation]);

  return selectedOperation;
}

export function SeriesHeroActions({
  defaultModelId,
  validModelIds,
  defaultOperationByModel,
  agentPromptByModel,
  selectedVariant: initialVariant,
}: {
  defaultModelId: string;
  validModelIds: readonly string[];
  defaultOperationByModel: Readonly<Record<string, Operation>>;
  agentPromptByModel: Readonly<Record<string, string>>;
  selectedVariant?: string;
}) {
  const selectedVariant = useSelectedVariantParam(validModelIds, initialVariant);
  const heroModelId = selectedVariant ?? defaultModelId;
  const heroOperation = defaultOperationByModel[heroModelId];
  return (
    <div className="series-hero-actions">
      <a className="button button-dark" href={playgroundHref(heroModelId)}>
        Open playground <Icon name="arrow" size={15} />
      </a>
      <CopyForAgentButton
        variant="hero"
        modelId={heroModelId}
        operation={heroOperation}
        prompt={agentPromptByModel[heroModelId]}
      />
      <a className="button series-connect-action" href="#connect">
        <Icon name="code" size={15} />
        <span>Connect &amp; API</span>
      </a>
    </div>
  );
}

export function SeriesWalkthroughCallout({
  validModelIds,
  firstFrameModelIds,
  selectedVariant: initialVariant,
}: {
  validModelIds: readonly string[];
  firstFrameModelIds: readonly string[];
  selectedVariant?: string;
}) {
  const selectedVariant = useSelectedVariantParam(validModelIds, initialVariant);
  const visible = selectedVariant
    ? firstFrameModelIds.includes(selectedVariant)
    : firstFrameModelIds.length > 0;
  if (!visible) return null;
  return (
    <p>
      Working with a reference image?{' '}
      <a href="/docs/guides/image-to-video">Follow the image-to-video walkthrough</a> for private
      uploads, model inspection, generation and retrieval.
    </p>
  );
}
