import { z } from './zod-browser';
import type {
  DeploymentScope,
  GenerationPlan,
  Model,
  Operation,
  Rate,
  Route,
  RouteFeature,
  RoutePublishedPricing,
  Source,
} from './index';

export const pricingQuerySchema = z
  .object({
    modelId: z.string().min(1).max(160).optional(),
    routeId: z.string().min(1).max(200).optional(),
    providerId: z.string().min(1).max(160).optional(),
    endpointRegion: z.string().min(1).max(160).optional(),
    modality: z.enum(['image', 'video', 'audio']).optional(),
    operation: z
      .enum([
        'text-to-image',
        'image-edit',
        'image-upscale',
        'background-remove',
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
        'text-to-speech',
      ])
      .optional(),
  })
  .strict();

export type PricingQuery = z.infer<typeof pricingQuerySchema>;

export interface RoutePricingOperationOverride {
  resolutions?: string[];
  durations?: number[];
  pricingSource?: Source;
  publishedPricing?: RoutePublishedPricing;
}

export interface RoutePricing {
  routeId: string;
  modelId: string;
  modelName: string;
  modality: Model['modality'];
  deploymentId: string;
  providerId: string;
  providerName: string;
  official: boolean;
  endpointRegion: string;
  processingScope: DeploymentScope;
  processingRegions: string[] | null;
  status: Route['status'];
  liveVerification?: Route['liveVerification'];
  feature?: RouteFeature;
  operations: Operation[];
  resolutions: string[];
  durations: number[];
  currency: 'USD';
  /** Qualified fixed list rates in integer micro-USD, identical to Route.rates (narrowed when filtered by operation). */
  rates: Rate[];
  /**
   * Informational published provider tariff selected via `routePublishedPricingForOperation()`.
   * When filtered by `operation`, `listRoutePricing()` removes `outputRates` tagged for other
   * operations and may return the tariff summary/source without `outputRates`, so a non-null
   * `publishedPricing` does not guarantee a numeric rate for the selected operation.
   */
  publishedPricing: RoutePublishedPricing | null;
  /** Primary pricing evidence source, identical to routePricingSourceForOperation. */
  pricingSource: Source;
  /** Per-operation pricing overrides when no single operation lens is selected. */
  operationPricing?: Partial<Record<Operation, RoutePricingOperationOverride>>;
}

export interface PricingListResponse {
  data: RoutePricing[];
}

export interface WorkspaceEstimateEligibility {
  billingMode: 'managed' | 'byok';
  policyAllowed: boolean;
  /** True/false when managed billing has a known reservation; null for BYOK or unpriced requests. */
  sufficientBalance: boolean | null;
  hasActiveBillingHold: boolean;
  executableCandidateCount: number;
  blockers: string[];
}

/**
 * Stateless, side-effect-free dry-run cost estimate backed strictly by @media-router/catalog.
 * Creates no reservation, hold, quoteId, or approval state, and omits internal reservation ceilings.
 */
export interface PricingEstimateResponse extends Omit<
  GenerationPlan,
  'reservationMicros' | 'candidateReservationMicros'
> {
  /** Lowest valid non-null candidate estimate in micro-USD (even if routes are unconfigured locally). */
  lowestEstimatedCostMicros: number | null;
  /**
   * Suggested maxCostMicros ceiling for managed POST /v1/generations (covers conservative
   * token/variable-input headroom and fallback chains when an executable route is selected;
   * null for BYOK or unpriced requests).
   */
  recommendedMaxCostMicros: number | null;
  /** Present only for authenticated estimates when the engine database is configured. */
  workspaceEligibility?: WorkspaceEstimateEligibility;
}
