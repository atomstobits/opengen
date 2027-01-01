import type { Job } from '@media-router/contracts';

export interface FreeGenerationUpgradeBridgeInput {
  readonly job: Pick<Job, 'status' | 'settledMicros' | 'input'> | null | undefined;
  readonly billingEnabled: boolean;
  readonly availableMicros: number | null | undefined;
  readonly remainingFreeUnits?: number | null;
  readonly billingHref?: string;
}

export interface FreeGenerationUpgradeBridgeState {
  readonly visible: boolean;
  readonly badge: string;
  readonly headline: string;
  readonly detail: string;
  readonly primaryLabel: string;
  readonly primaryHref: string;
  readonly secondaryLabel: string;
  readonly secondaryHref: string;
}

/**
 * Resolves the post-generation conversion bridge shown right after a free starter generation
 * succeeds (`settledMicros === 0`, `billing === 'managed'`) while workspace paid credit is `$0`.
 * Guides free-trial winners directly into prepaid credit for flagship video and image models.
 */
export function buildFreeGenerationUpgradeBridge(
  input: FreeGenerationUpgradeBridgeInput,
): FreeGenerationUpgradeBridgeState {
  const hidden: FreeGenerationUpgradeBridgeState = {
    visible: false,
    badge: '',
    headline: '',
    detail: '',
    primaryLabel: '',
    primaryHref: '',
    secondaryLabel: '',
    secondaryHref: '',
  };
  if (
    !input.billingEnabled ||
    !input.billingHref ||
    !input.job ||
    input.job.status !== 'succeeded' ||
    input.job.input.billing !== 'managed' ||
    input.job.settledMicros !== 0
  ) {
    return hidden;
  }
  if (typeof input.availableMicros !== 'number' || input.availableMicros > 0) {
    return hidden;
  }

  const hasKnownRemaining =
    typeof input.remainingFreeUnits === 'number' && Number.isFinite(input.remainingFreeUnits);
  const remaining = hasKnownRemaining ? Math.max(0, Math.trunc(input.remainingFreeUnits!)) : null;
  const badge =
    remaining === null
      ? 'Free starter'
      : remaining > 0
        ? `Free starter · ${remaining} free ${remaining === 1 ? 'generation' : 'generations'} left`
        : 'Free starter complete';

  return {
    visible: true,
    badge,
    headline:
      remaining === 0
        ? 'Your free starter images are complete — unlock flagship video & image editing'
        : 'Your free generation succeeded — unlock flagship video & image models',
    detail:
      'Run Seedance 2.6, Kling 4.0, Nano Banana 3, and GPT Image 2.5 Flare with prepaid credit — 0% direct markup, no monthly subscription.',
    primaryLabel: 'Add prepaid credit',
    primaryHref: input.billingHref,
    secondaryLabel: 'Compare models',
    secondaryHref: '/models',
  };
}
