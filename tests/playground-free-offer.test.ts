import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import {
  buildFreeOfferDraft,
  consumeFreeOfferHandoff,
  formatFreeOfferActionLabel,
  formatFreeOfferSwitchNotice,
  parsePlaygroundFreeOffer,
  writeFreeOfferHandoff,
} from '../apps/web/app/playground-free-offer.js';
import type { RecoveryContext } from '../apps/web/app/playground-recovery.js';
import { isPlaygroundDraft } from '../apps/web/app/playground-request.js';

const KLING_IMAGE_4_MODEL_ID = 'kling/kling-image-4.0';
const KLING_OFFICIAL_ROUTE_ID = 'kling-ap-southeast-1/kling-kling-image-4.0';

describe('Playground 402 insufficient_balance free-offer action', () => {
  it('parses a valid catalog freeOffer payload with remaining units or null count', () => {
    const withCount = parsePlaygroundFreeOffer(
      {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        routeId: KLING_OFFICIAL_ROUTE_ID,
        remainingFreeUnits: 2,
      },
      catalog,
    );
    expect(withCount).not.toBeNull();
    expect(withCount!.model.id).toBe(KLING_IMAGE_4_MODEL_ID);
    expect(withCount!.route.id).toBe(KLING_OFFICIAL_ROUTE_ID);
    expect(withCount!.operation).toBe('text-to-image');
    expect(withCount!.official).toBe(true);
    expect(withCount!.providerName).toBe('Kling AI');
    expect(withCount!.remainingFreeUnits).toBe(2);
    expect(withCount!.href).toBe(
      `/playground?model=${encodeURIComponent(KLING_IMAGE_4_MODEL_ID)}&operation=text-to-image&route=${encodeURIComponent(KLING_OFFICIAL_ROUTE_ID)}`,
    );

    const withUnknownCount = parsePlaygroundFreeOffer(
      {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        routeId: KLING_OFFICIAL_ROUTE_ID,
        remainingFreeUnits: null,
      },
      catalog,
    );
    expect(withUnknownCount?.remainingFreeUnits).toBeNull();
  });

  it('rejects malformed, zero-remaining, mismatched, or unknown freeOffer payloads', () => {
    expect(parsePlaygroundFreeOffer(null, catalog)).toBeNull();
    expect(parsePlaygroundFreeOffer(undefined, catalog)).toBeNull();
    expect(
      parsePlaygroundFreeOffer(
        {
          modelId: KLING_IMAGE_4_MODEL_ID,
          operation: 'text-to-image',
          routeId: KLING_OFFICIAL_ROUTE_ID,
          remainingFreeUnits: 0,
        },
        catalog,
      ),
    ).toBeNull();
    expect(
      parsePlaygroundFreeOffer(
        {
          modelId: KLING_IMAGE_4_MODEL_ID,
          operation: 'text-to-image',
          routeId: KLING_OFFICIAL_ROUTE_ID,
          remainingFreeUnits: '2',
        },
        catalog,
      ),
    ).toBeNull();
    expect(
      parsePlaygroundFreeOffer(
        {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: KLING_OFFICIAL_ROUTE_ID,
          remainingFreeUnits: 2,
        },
        catalog,
      ),
    ).toBeNull();
    expect(
      parsePlaygroundFreeOffer(
        {
          modelId: KLING_IMAGE_4_MODEL_ID,
          operation: 'text-to-video',
          routeId: KLING_OFFICIAL_ROUTE_ID,
          remainingFreeUnits: 2,
        },
        catalog,
      ),
    ).toBeNull();
    expect(
      parsePlaygroundFreeOffer(
        {
          modelId: KLING_IMAGE_4_MODEL_ID,
          operation: 'text-to-image',
          routeId: 'nonexistent/route',
          remainingFreeUnits: 2,
        },
        catalog,
      ),
    ).toBeNull();
  });

  it('formats context-aware CTA labels and confirmation notices', () => {
    const offer = parsePlaygroundFreeOffer(
      {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        routeId: KLING_OFFICIAL_ROUTE_ID,
        remainingFreeUnits: 2,
      },
      catalog,
    )!;

    expect(
      formatFreeOfferActionLabel(offer, {
        modelId: 'bytedance/seedance-2.5',
        operation: 'reference-to-video',
      }),
    ).toBe('Switch to free Kling Image 4.0 (2 left)');

    expect(
      formatFreeOfferActionLabel(offer, {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        routeId: 'fal-undisclosed/kling-kling-image-4.0',
      }),
    ).toBe('Use free official Kling AI route (2 left)');

    expect(
      formatFreeOfferActionLabel(offer, {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        routeId: KLING_OFFICIAL_ROUTE_ID,
      }),
    ).toBe('Switch to free Kling Image 4.0 settings (2 left)');

    expect(formatFreeOfferSwitchNotice(offer, true)).toContain(
      'Switched to Kling Image 4.0 (official Kling AI route) — 2 free generations left. Kept your prompt.',
    );

    const unknownCount = { ...offer, remainingFreeUnits: null };
    expect(formatFreeOfferActionLabel(unknownCount)).toBe('Switch to free Kling Image 4.0');
  });

  it('builds a clean single-unit managed draft pinned to the free route and preserves valid prompts', () => {
    const offer = parsePlaygroundFreeOffer(
      {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        routeId: KLING_OFFICIAL_ROUTE_ID,
        remainingFreeUnits: 2,
      },
      catalog,
    )!;

    const currentVideoDraft: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      input: {
        prompt: 'A quiet sunlit greenhouse with rain tapping on glass.',
        duration: 5,
      },
      billing: 'byok',
      maxCostMicros: 500_000,
      routing: {
        preference: 'speed',
        fallback: true,
        endpointRegions: ['us-east-1'],
      },
    };

    const switched = buildFreeOfferDraft(offer, currentVideoDraft, catalog);
    expect(switched.preservedPrompt).toBe(true);
    expect(switched.draft.modelId).toBe(KLING_IMAGE_4_MODEL_ID);
    expect(switched.draft.operation).toBe('text-to-image');
    expect(switched.draft.routeId).toBe(KLING_OFFICIAL_ROUTE_ID);
    expect(switched.draft.billing).toBe('managed');
    expect(switched.draft.maxCostMicros).toBeUndefined();
    expect(switched.draft.routing?.fallback).toBe(false);
    expect(switched.draft.routing?.endpointRegions).toBeUndefined();
    expect(switched.draft.input.prompt).toBe(
      'A quiet sunlit greenhouse with rain tapping on glass.',
    );
    expect(switched.draft.input.duration).toBeUndefined();

    // When the previous draft had no prompt, fall back cleanly to the seeded example prompt.
    const promptlessDraft: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      input: {},
      billing: 'managed',
    };
    const fallback = buildFreeOfferDraft(offer, promptlessDraft, catalog);
    expect(fallback.preservedPrompt).toBe(false);
    expect(typeof fallback.draft.input.prompt).toBe('string');
    expect((fallback.draft.input.prompt ?? '').trim().length).toBeGreaterThan(0);
  });

  it('retains a valid prompt for media-input offers while keeping source media omitted, and rejects overlong prompts', () => {
    for (const op of ['image-edit', 'image-to-video', 'reference-to-video'] as Operation[]) {
      const route = catalog.routes.find((entry) => {
        if (entry.status === 'retired' || !entry.operations.includes(op)) return false;
        const def = getGenerationDefinition(entry.modelId, op);
        return Boolean(def?.commonArguments.includes('prompt') && def.promptMaximum !== null);
      });
      expect(route).toBeDefined();
      const offer = parsePlaygroundFreeOffer(
        {
          modelId: route!.modelId,
          operation: op,
          routeId: route!.id,
          remainingFreeUnits: 2,
        },
        catalog,
      )!;
      const existingPrompt = 'Soft morning daylight across handmade stoneware.';
      const switched = buildFreeOfferDraft(
        offer,
        {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: existingPrompt },
          billing: 'managed',
        },
        catalog,
      );
      expect(switched.preservedPrompt).toBe(true);
      expect(switched.draft.input.prompt).toBe(existingPrompt);
      expect(switched.draft.input.references).toBeUndefined();
      expect(switched.draft.input.firstFrame).toBeUndefined();
      expect(switched.draft.input.sourceVideo).toBeUndefined();
      expect(switched.draft.billing).toBe('managed');
      expect(switched.draft.routeId).toBe(route!.id);

      // Overlong prompts that violate the target model's prompt limit are still rejected.
      const def = getGenerationDefinition(route!.modelId, op)!;
      const overlongPrompt = 'a'.repeat((def.promptMaximum ?? 4_000) + 50);
      const rejected = buildFreeOfferDraft(
        offer,
        {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: overlongPrompt },
          billing: 'managed',
        },
        catalog,
      );
      expect(rejected.preservedPrompt).toBe(false);
      expect(rejected.draft.input.prompt).not.toBe(overlongPrompt);
    }
  });

  it('renders clickable free-offer CTAs inside desktop error, mobile dock error, credit callout, and compare error', () => {
    const webAppDir = join(import.meta.dirname, '..', 'apps', 'web', 'app');
    const pricingTsx = readFileSync(join(webAppDir, 'playground-pricing.tsx'), 'utf8');
    const playgroundTsx = readFileSync(join(webAppDir, 'private-playground.tsx'), 'utf8');
    const compareTsx = readFileSync(
      join(webAppDir, 'playground', 'compare', 'private-comparison.tsx'),
      'utf8',
    );

    expect(pricingTsx).toContain('data-testid="playground-error-free-offer-cta"');
    expect(pricingTsx).toContain('data-testid="playground-mobile-error-free-offer-cta"');
    expect(pricingTsx).toContain('data-testid="playground-credit-free-offer-cta"');
    expect(playgroundTsx).toContain('parsePlaygroundFreeOffer(body.error?.freeOffer, catalog)');
    expect(playgroundTsx).toContain('consumeFreeOfferHandoff(');
    expect(playgroundTsx).toContain('playground_free_offer_clicked');
    expect(compareTsx).toContain('data-testid="comparison-error-free-offer-cta"');
    expect(compareTsx).toContain('writeFreeOfferHandoff(');
  });

  it('scopes free-offer draft handoff to workspace, identity, scopes, and route and consumes it once', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
    const offer = parsePlaygroundFreeOffer(
      {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        routeId: KLING_OFFICIAL_ROUTE_ID,
        remainingFreeUnits: 2,
      },
      catalog,
    )!;
    const { draft, preservedPrompt } = buildFreeOfferDraft(
      offer,
      {
        modelId: KLING_IMAGE_4_MODEL_ID,
        operation: 'text-to-image',
        input: { prompt: 'Studio ceramic vase.' },
      },
      catalog,
    );
    const notice = formatFreeOfferSwitchNotice(offer, preservedPrompt);
    const targetContext: RecoveryContext = {
      workspaceId: 'ws-a',
      recoveryScope: 'id-a',
      scopes: ['read', 'generate'],
      modelId: KLING_IMAGE_4_MODEL_ID,
      operation: 'text-to-image',
    };

    expect(writeFreeOfferHandoff(targetContext, { draft, notice }, storage, 1_000)).toBe(true);

    // Storage write failures (quota exceeded or null storage) report false so callers can block navigation.
    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    expect(writeFreeOfferHandoff(targetContext, { draft, notice }, throwingStorage, 1_000)).toBe(
      false,
    );
    expect(writeFreeOfferHandoff(targetContext, { draft, notice }, null, 1_000)).toBe(false);

    // Different workspace, identity, or scopes never read the handoff.
    expect(
      consumeFreeOfferHandoff(
        { ...targetContext, workspaceId: 'ws-b' },
        isPlaygroundDraft,
        KLING_OFFICIAL_ROUTE_ID,
        storage,
        2_000,
      ),
    ).toBeNull();
    expect(
      consumeFreeOfferHandoff(
        { ...targetContext, recoveryScope: 'id-b' },
        isPlaygroundDraft,
        KLING_OFFICIAL_ROUTE_ID,
        storage,
        2_000,
      ),
    ).toBeNull();
    expect(
      consumeFreeOfferHandoff(
        { ...targetContext, scopes: ['read'] },
        isPlaygroundDraft,
        KLING_OFFICIAL_ROUTE_ID,
        storage,
        2_000,
      ),
    ).toBeNull();

    // Unrelated route or missing route leaves the handoff untouched for the real target.
    expect(
      consumeFreeOfferHandoff(
        targetContext,
        isPlaygroundDraft,
        'fal-undisclosed/kling-kling-image-4.0',
        storage,
        2_000,
      ),
    ).toBeNull();
    expect(
      consumeFreeOfferHandoff(targetContext, isPlaygroundDraft, undefined, storage, 2_000),
    ).toBeNull();

    // Exact match consumes once and returns the clean managed draft.
    const consumed = consumeFreeOfferHandoff(
      targetContext,
      isPlaygroundDraft,
      KLING_OFFICIAL_ROUTE_ID,
      storage,
      2_000,
    );
    expect(consumed?.draft).toEqual(draft);
    expect(consumed?.draft.billing).toBe('managed');
    expect(consumed?.draft.routing?.fallback).toBe(false);
    expect(consumed?.notice).toBe(notice);
    expect(
      consumeFreeOfferHandoff(
        targetContext,
        isPlaygroundDraft,
        KLING_OFFICIAL_ROUTE_ID,
        storage,
        2_000,
      ),
    ).toBeNull();

    // Rejects expired entries and non-managed drafts.
    expect(writeFreeOfferHandoff(targetContext, { draft, notice }, storage, 1_000)).toBe(true);
    expect(
      consumeFreeOfferHandoff(
        targetContext,
        isPlaygroundDraft,
        KLING_OFFICIAL_ROUTE_ID,
        storage,
        1_000 + 6 * 60_000,
      ),
    ).toBeNull();

    writeFreeOfferHandoff(
      targetContext,
      { draft: { ...draft, billing: 'byok' }, notice },
      storage,
      1_000,
    );
    expect(
      consumeFreeOfferHandoff(
        targetContext,
        isPlaygroundDraft,
        KLING_OFFICIAL_ROUTE_ID,
        storage,
        2_000,
      ),
    ).toBeNull();
  });
});
