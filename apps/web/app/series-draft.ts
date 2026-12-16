'use client';

import { useEffect, useMemo, useState } from 'react';
import type { GenerateInput, PricingEstimateResponse } from '@media-router/contracts';
import type { ModelConnectGuide } from '@media-router/docs';
import { generationLimit, requestFor, type Estimate } from './series-estimates';

type Pricing =
  | { request: GenerateInput; cost: number; limit: number }
  | { request: GenerateInput; error: string; catalogCost?: number };

async function refreshPrice(request: GenerateInput, signal: AbortSignal): Promise<Pricing> {
  const response = await fetch('/v1/pricing/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
  });
  if (response.status === 400 || response.status === 422)
    return {
      request,
      error: 'This prompt does not meet the model requirements. Edit it or reset the sample.',
    };
  if (!response.ok) throw new Error('Estimate unavailable');
  const plan: PricingEstimateResponse = await response.json();
  const candidate = plan.candidates.find((c) => c.routeId === request.routeId);
  const cost = candidate?.estimatedCostMicros;
  const limit = plan.recommendedMaxCostMicros;
  if (
    plan.estimateOnly !== true ||
    plan.modelId !== request.modelId ||
    plan.operation !== request.operation ||
    !candidate ||
    candidate.issues?.length ||
    !cost ||
    !Number.isSafeInteger(cost) ||
    cost < 0
  ) {
    return {
      request,
      error: 'No estimate for this prompt on the selected route. Edit it or reset the sample.',
    };
  }
  if (
    plan.selectedRouteId !== request.routeId ||
    !candidate.executable ||
    !limit ||
    !Number.isSafeInteger(limit) ||
    limit < cost
  ) {
    return {
      request,
      error: 'No estimate for this prompt on the selected route. Edit it or reset the sample.',
      // A catalog-only gateway can return a price even when it cannot authorize a job.
      ...(plan.selectedRouteId === null && candidate.executable === false && limit === null
        ? { catalogCost: cost }
        : {}),
    };
  }
  return { request, cost, limit };
}

// Drafts are scoped to the current page and exact variant/operation. Changing
// size or duration keeps the user's text, but always invalidates its price.
export function useSeriesDraft(
  guide: ModelConnectGuide | undefined,
  estimate: Estimate | undefined,
) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const id =
    (guide?.modelId ?? estimate?.model.id) + '::' + (guide?.operation ?? estimate?.model.operation);
  const sample = useMemo(
    () => (estimate ? requestFor(estimate) : guide?.sampleRequest),
    [estimate, guide],
  );
  const prompt = edits[id] ?? sample?.input.prompt;
  const edited = prompt !== sample?.input.prompt;
  const request = useMemo(
    () => (sample && edited ? { ...sample, input: { ...sample.input, prompt } } : sample),
    [sample, edited, prompt],
  );
  const [price, setPrice] = useState<Pricing>();
  const [attempt, retry] = useState(0);
  const empty = typeof prompt === 'string' && !prompt.trim();
  const needsPrice = !!estimate && edited && !empty;
  useEffect(() => {
    if (!needsPrice || !request) return;
    const controller = new AbortController();
    let current = true;
    const timer = window.setTimeout(async () => {
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const result = await refreshPrice(request, controller.signal);
        if (current) setPrice(result);
      } catch {
        if (current)
          setPrice({
            request,
            error: 'Couldn’t refresh the estimate. Try again or reset the sample.',
          });
      } finally {
        window.clearTimeout(timeout);
      }
    }, 400);
    return () => {
      current = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [needsPrice, request, attempt]);
  const match = needsPrice && price?.request === request ? price : undefined;
  const error = empty
    ? 'Enter a prompt to continue.'
    : match && 'error' in match
      ? match.error
      : undefined;
  const pending = needsPrice && !match;
  const valid = match && 'cost' in match ? match : undefined;
  const cost = edited ? valid?.cost : estimate?.cost;
  const limit = edited ? valid?.limit : estimate ? generationLimit(estimate) : null;
  function change(text?: string) {
    setEdits((previous) => {
      const next = { ...previous };
      if (text === undefined || text === sample?.input.prompt) delete next[id];
      else next[id] = text;
      return next;
    });
  }
  return {
    request,
    prompt,
    edited,
    cost,
    catalogCost: match && 'error' in match ? match.catalogCost : undefined,
    limit,
    change,
    pending,
    error,
    canRetry: !!error && needsPrice,
    retry: () => {
      setPrice(undefined);
      retry((n) => n + 1);
    },
  };
}
