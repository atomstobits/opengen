/**
 * Public, reviewed supplier privacy disclosure types.
 * Shares the exact evidence/unknown-is-null model from `@media-router/engine` (`supplier-privacy.ts`):
 * - Endpoint location is never substituted for processing or storage residency.
 * - Optional control headers (such as `X-Fal-Store-IO: 0`) never establish Zero Data Retention (ZDR).
 * - Every unknown residency, payload-history, deployment-log, retention, or ZDR fact stays `null`.
 */
export interface PrivacyEvidence {
  source: string;
  checkedAt: string;
  status: 'documented' | 'live-verified';
}

export interface PrivacyFact<T> {
  value: T | null;
  evidence: PrivacyEvidence | null;
}

export interface PublicPrivacyControls {
  /** Documented optional payload-history opt-out control (never establishes ZDR). */
  payloadHistoryOptOut: PrivacyFact<boolean>;
  /** Documented optional CDN/output expiry control (never establishes comprehensive retention). */
  outputExpiryControl: PrivacyFact<boolean>;
  /** Documented optional private output ACL control. */
  privateOutputAcl: PrivacyFact<boolean>;
}

export interface PublicPrivacyDisclosure {
  providerId: string;
  deploymentId: string;
  endpointRegion: PrivacyFact<string>;
  inferenceScope: PrivacyFact<string>;
  processingRegions: PrivacyFact<string[]>;
  storageRegions: PrivacyFact<string[]>;
  payloadHistory: PrivacyFact<'disabled' | 'enabled'>;
  deploymentLogs: PrivacyFact<'disabled' | 'enabled'>;
  /** Comprehensive supplier data retention commitment in seconds; null when undisclosed or unverified. */
  maxDataRetentionSeconds: PrivacyFact<number>;
  /** True only with reviewed public default ZDR terms; never inferred from opt-out headers. */
  zeroDataRetention: PrivacyFact<boolean>;
  controls: PublicPrivacyControls;
  notes: string[];
}
