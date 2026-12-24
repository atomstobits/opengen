import { selectModelRoutes } from '@media-router/catalog/route-order';
import {
  resolveCatalogRoute,
  type Catalog,
  type GenerateInput,
  type Model,
  type Operation,
  type Route,
} from '@media-router/contracts';
import { generationOperations, getGenerationDefinition } from '@media-router/contracts/generation';
import { canonicalModelId } from '@media-router/contracts/route-helpers';
import { playgroundHref } from './links';
import { playgroundExamples } from './playground-example-data';
import { initialPlaygroundRequest, validatePlaygroundRequest } from './playground-request';

/** Wire shape of `error.freeOffer` returned on HTTP 402 `insufficient_balance`. */
export interface PlaygroundFreeOffer {
  readonly modelId: string;
  readonly operation: Operation;
  readonly routeId: string;
  readonly remainingFreeUnits: number | null;
}

/** Catalog-resolved free offer ready to render as a one-click Playground action. */
export interface ResolvedPlaygroundFreeOffer {
  readonly model: Model;
  readonly route: Route;
  readonly operation: Operation;
  readonly providerName: string;
  readonly official: boolean;
  readonly href: string;
  readonly remainingFreeUnits: number | null;
}

/** Action payload rendered inside Playground error alerts and credit callouts. */
export interface PlaygroundFreeOfferAction {
  readonly label: string;
  readonly modelName: string;
  readonly remainingFreeUnits: number | null;
  readonly href: string;
  readonly onApply?: () => void;
}

/**
 * Validates and resolves an API `error.freeOffer` payload against the live catalog.
 * Returns `null` when the payload is malformed, retired, unsupported, or reports `0` remaining units.
 */
export function parsePlaygroundFreeOffer(
  raw: unknown,
  catalog: Catalog,
): ResolvedPlaygroundFreeOffer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.modelId !== 'string' ||
    typeof candidate.operation !== 'string' ||
    typeof candidate.routeId !== 'string'
  ) {
    return null;
  }

  const remainingRaw = candidate.remainingFreeUnits;
  let remainingFreeUnits: number | null;
  if (remainingRaw === null) {
    remainingFreeUnits = null;
  } else if (
    typeof remainingRaw === 'number' &&
    Number.isSafeInteger(remainingRaw) &&
    remainingRaw > 0
  ) {
    remainingFreeUnits = remainingRaw;
  } else {
    return null;
  }

  const operation = candidate.operation as Operation;
  if (!generationOperations.includes(operation)) return null;

  const canonicalId = canonicalModelId(candidate.modelId.trim());
  const model = catalog.models.find((entry) => entry.id === canonicalId);
  if (!model) return null;

  const resolvedRoute = resolveCatalogRoute(catalog, candidate.routeId.trim());
  const route = resolvedRoute?.route;
  if (!route || route.status === 'retired') return null;
  if (route.modelId !== model.id || !route.operations.includes(operation)) return null;

  const deployment = catalog.deployments.find((entry) => entry.id === route.deploymentId);
  const provider = deployment
    ? catalog.providers.find((entry) => entry.id === deployment.providerId)
    : undefined;
  const providerName = provider?.name ?? deployment?.providerId ?? route.id;
  const official = Boolean(deployment && model.authorProviderIds.includes(deployment.providerId));

  return {
    model,
    route,
    operation,
    providerName,
    official,
    href: playgroundHref(model.id, route.id, operation),
    remainingFreeUnits,
  };
}

/** Plain-language CTA label tailored to whether the user is switching models or routes. */
export function formatFreeOfferActionLabel(
  offer: ResolvedPlaygroundFreeOffer,
  current?: { modelId: string; operation: Operation; routeId?: string },
): string {
  const count = offer.remainingFreeUnits != null ? ` (${offer.remainingFreeUnits} left)` : '';
  if (current && current.modelId === offer.model.id && current.operation === offer.operation) {
    if (current.routeId !== offer.route.id) {
      return `Use free ${offer.official ? 'official ' : ''}${offer.providerName} route${count}`;
    }
    return `Switch to free ${offer.model.name} settings${count}`;
  }
  return `Switch to free ${offer.model.name}${count}`;
}

/** Confirmation notice shown in Playground after applying a free-offer switch. */
export function formatFreeOfferSwitchNotice(
  offer: ResolvedPlaygroundFreeOffer,
  preservedPrompt: boolean,
): string {
  const routeDesc = `${offer.official ? 'official ' : ''}${offer.providerName} route`;
  const quota =
    offer.remainingFreeUnits != null
      ? ` — ${offer.remainingFreeUnits} free generation${offer.remainingFreeUnits === 1 ? '' : 's'} left`
      : '';
  const promptNote = preservedPrompt ? ' Kept your prompt.' : '';
  return `Switched to ${offer.model.name} (${routeDesc})${quota}.${promptNote} Select Generate free to submit.`;
}

/**
 * Builds a clean, single-unit managed draft pinned to the free-offer model, operation, and route.
 * Preserves the user's current text prompt when accepted and valid on the target model; otherwise
 * falls back to the seeded public example prompt for text-to-image if available.
 */
export function buildFreeOfferDraft(
  offer: ResolvedPlaygroundFreeOffer,
  currentDraft: GenerateInput,
  catalog: Catalog,
): { draft: GenerateInput; preservedPrompt: boolean } {
  const targetRoutes = selectModelRoutes(offer.model.id, catalog).filter(
    (route) => route.status !== 'retired',
  );
  const fresh = initialPlaygroundRequest(
    offer.model,
    targetRoutes.length ? targetRoutes : [offer.route],
    offer.route.id,
    offer.operation,
  );
  const pinnedBase: GenerateInput = {
    ...fresh,
    routeId: offer.route.id,
    billing: 'managed',
    routing: {
      ...(fresh.routing ?? {}),
      preference: 'cost',
      fallback: false,
    },
  };

  const trimmedPrompt =
    typeof currentDraft.input.prompt === 'string' ? currentDraft.input.prompt.trim() : '';
  const acceptsPrompt = Boolean(
    getGenerationDefinition(offer.model.id, offer.operation)?.commonArguments.includes('prompt'),
  );
  if (trimmedPrompt && acceptsPrompt) {
    try {
      const validated = validatePlaygroundRequest(
        {
          ...pinnedBase,
          input: { ...pinnedBase.input, prompt: trimmedPrompt },
        },
        catalog,
        offer.model.id,
      );
      return { draft: validated, preservedPrompt: true };
    } catch {
      // Fall through to clean defaults when the existing prompt does not fit the target contract.
    }
  }

  const sample = playgroundExamples[`${offer.model.id}:${offer.operation}`];
  if (offer.operation === 'text-to-image' && sample?.result && sample.input.prompt) {
    return {
      draft: {
        ...pinnedBase,
        input: { ...pinnedBase.input, prompt: sample.input.prompt },
      },
      preservedPrompt: false,
    };
  }

  return { draft: pinnedBase, preservedPrompt: false };
}
