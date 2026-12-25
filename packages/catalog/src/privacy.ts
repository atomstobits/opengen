import type {
  Catalog,
  Deployment,
  PrivacyEvidence,
  PrivacyFact,
  PublicPrivacyControls,
  PublicPrivacyDisclosure,
  Route,
} from '@media-router/contracts';
import { catalog as defaultCatalog } from './data';

const PRIVACY_CHECKED_AT = '2026-12-01';

const unknownFact = <T>(): PrivacyFact<T> => ({ value: null, evidence: null });

const documentedFact = <T>(value: T, source: string, checkedAt: string): PrivacyFact<T> => ({
  value,
  evidence: {
    source,
    checkedAt,
    status: 'documented',
  },
});

const FAL_CONTROLS: PublicPrivacyControls = {
  payloadHistoryOptOut: documentedFact(
    true,
    'https://fal.ai/docs/documentation/model-apis/common-parameters',
    PRIVACY_CHECKED_AT,
  ),
  outputExpiryControl: documentedFact(
    true,
    'https://fal.ai/docs/documentation/model-apis/media-expiration',
    PRIVACY_CHECKED_AT,
  ),
  privateOutputAcl: documentedFact(
    true,
    'https://fal.ai/docs/documentation/model-apis/file-access-controls',
    PRIVACY_CHECKED_AT,
  ),
};

const ATLASCLOUD_PRIVACY_CHECKED_AT = '2026-12-16';
const ATLASCLOUD_CONTROLS: PublicPrivacyControls = {
  payloadHistoryOptOut: documentedFact(
    true,
    'https://www.atlascloud.ai/docs/data-retention',
    ATLASCLOUD_PRIVACY_CHECKED_AT,
  ),
  outputExpiryControl: documentedFact(
    true,
    'https://www.atlascloud.ai/docs/data-retention',
    ATLASCLOUD_PRIVACY_CHECKED_AT,
  ),
  privateOutputAcl: unknownFact<boolean>(),
};

function unknownControls(): PublicPrivacyControls {
  return {
    payloadHistoryOptOut: unknownFact<boolean>(),
    outputExpiryControl: unknownFact<boolean>(),
    privateOutputAcl: unknownFact<boolean>(),
  };
}

function disclosureNotes(deployment: Deployment): string[] {
  const notes: string[] = [];
  if (deployment.endpointRegion !== 'undisclosed' || deployment.scope !== 'undisclosed') {
    notes.push(
      'Disclosed endpoint region and inference scope do not establish per-request processing or storage residency.',
    );
  }
  if (deployment.providerId === 'fal') {
    notes.push(
      'fal documents optional per-request X-Fal-Store-IO: 0 (payload history opt-out) and X-Fal-Object-Lifecycle-Preference (CDN expiry and output ACL). Neither header disables deployment logs or establishes Zero Data Retention (ZDR) or regional residency.',
    );
  } else if (deployment.providerId === 'openai') {
    notes.push(
      'Standard OpenAI API retention and enterprise ZDR eligibility depend on endpoint and organization terms; public route metadata leaves retention, logs, residency, and ZDR as null.',
    );
  } else if (deployment.providerId === 'replicate') {
    notes.push(
      'Replicate documents automated API prediction cleanup after one hour, which does not by itself establish comprehensive retention, zero logs, residency, or ZDR; those fields remain null.',
    );
  } else if (deployment.providerId === 'elevenlabs') {
    notes.push(
      'ElevenLabs documents enterprise Zero Retention Mode (enable_logging=false) and regional data residency on enterprise contracts; public route metadata does not establish residency, retention, logs, or ZDR and leaves those fields null.',
    );
  } else if (deployment.providerId === 'atlascloud') {
    notes.push(
      'Atlas Cloud documents optional per-request X-AtlasCloud-Request-Retention-Hours (0–336h, 0 deletes request records after settlement) and X-AtlasCloud-Object-Expiration-Hours (1–336h) headers, primarily US-hosted infrastructure, and forwarding to upstream model providers. Neither header disables all operational logs or establishes Zero Data Retention (ZDR) or storage residency; unestablished fields remain null.',
    );
  } else if (deployment.providerId === 'meta') {
    notes.push(
      'Meta Model API operates in Standard mode (API content is not used to train Meta models), while Muse Video 2 is excluded from Zero Data Retention (ZDR) and retains inputs and finished videos for 30 days for download; processing/storage residency, deployment logs, comprehensive retention, and ZDR remain null.',
    );
  } else if (deployment.providerId === 'opengen') {
    notes.push(
      'OpenGen renders in its own Google Cloud project in Iowa, United States, and deletes the working files there after about a day. When you choose a Claude or GPT model, Anthropic or OpenAI receives the prompt, the images, the script and four stills. Anthropic keeps them for 30 days. The remaining fields are not established and stay null.',
    );
  } else {
    notes.push(
      'Processing/storage residency, payload history, deployment logs, comprehensive retention, and Zero Data Retention (ZDR) are unestablished at the public catalog level and remain null.',
    );
  }
  return notes;
}

/**
 * Returns the reviewed public supplier privacy disclosure for one catalog route.
 * Every unestablished residency, payload-history, deployment-log, comprehensive retention,
 * or Zero Data Retention (ZDR) fact stays `null` with `evidence: null`.
 * Never claims ZDR from `X-Fal-Store-IO: 0` or CDN expiry headers.
 */
export function getRoutePrivacyDisclosure(
  route: Pick<Route, 'deploymentId'>,
  sourceCatalog: Pick<Catalog, 'deployments'> = defaultCatalog,
): PublicPrivacyDisclosure {
  const deployment = sourceCatalog.deployments.find((item) => item.id === route.deploymentId);
  if (!deployment) {
    return {
      providerId: 'unknown',
      deploymentId: route.deploymentId,
      endpointRegion: unknownFact(),
      inferenceScope: unknownFact(),
      processingRegions: unknownFact(),
      storageRegions: unknownFact(),
      payloadHistory: unknownFact(),
      deploymentLogs: unknownFact(),
      maxDataRetentionSeconds: unknownFact(),
      zeroDataRetention: unknownFact(),
      controls: unknownControls(),
      notes: [
        'Deployment metadata was not found; all privacy, residency, retention, and ZDR facts remain null.',
      ],
    };
  }

  const endpointRegion =
    deployment.endpointRegion !== 'undisclosed'
      ? documentedFact(
          deployment.endpointRegion,
          deployment.source.url,
          deployment.source.checkedAt,
        )
      : unknownFact<string>();
  const inferenceScope =
    deployment.scope !== 'undisclosed'
      ? documentedFact(deployment.scope, deployment.source.url, deployment.source.checkedAt)
      : unknownFact<string>();
  const processingRegions =
    deployment.processingRegions && deployment.processingRegions.length > 0
      ? documentedFact(
          [...deployment.processingRegions],
          deployment.source.url,
          deployment.source.checkedAt,
        )
      : unknownFact<string[]>();
  const storageRegions =
    deployment.storageRegions && deployment.storageRegions.length > 0
      ? documentedFact(
          [...deployment.storageRegions],
          deployment.source.url,
          deployment.source.checkedAt,
        )
      : unknownFact<string[]>();

  const cloneControls = (source: PublicPrivacyControls): PublicPrivacyControls => ({
    payloadHistoryOptOut: {
      value: source.payloadHistoryOptOut.value,
      evidence: source.payloadHistoryOptOut.evidence
        ? { ...source.payloadHistoryOptOut.evidence }
        : null,
    },
    outputExpiryControl: {
      value: source.outputExpiryControl.value,
      evidence: source.outputExpiryControl.evidence
        ? { ...source.outputExpiryControl.evidence }
        : null,
    },
    privateOutputAcl: {
      value: source.privateOutputAcl.value,
      evidence: source.privateOutputAcl.evidence ? { ...source.privateOutputAcl.evidence } : null,
    },
  });
  const controls: PublicPrivacyControls =
    deployment.providerId === 'fal'
      ? cloneControls(FAL_CONTROLS)
      : deployment.providerId === 'atlascloud'
        ? cloneControls(ATLASCLOUD_CONTROLS)
        : unknownControls();

  return {
    providerId: deployment.providerId,
    deploymentId: deployment.id,
    endpointRegion,
    inferenceScope,
    processingRegions,
    storageRegions,
    payloadHistory: unknownFact<'disabled' | 'enabled'>(),
    deploymentLogs: unknownFact<'disabled' | 'enabled'>(),
    maxDataRetentionSeconds: unknownFact<number>(),
    zeroDataRetention: unknownFact<boolean>(),
    controls,
    notes: disclosureNotes(deployment),
  };
}

/** Projects a catalog route with its reviewed public privacy disclosure attached. */
export function withRoutePrivacyDisclosure(
  route: Route,
  sourceCatalog: Pick<Catalog, 'deployments'> = defaultCatalog,
): Route & { privacyDisclosure: PublicPrivacyDisclosure } {
  return {
    ...route,
    privacyDisclosure: getRoutePrivacyDisclosure(route, sourceCatalog),
  };
}

function isValidEvidence(evidence: PrivacyEvidence | null): boolean {
  if (!evidence) return false;
  try {
    const parsed = new URL(evidence.source);
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      /^\d{4}-\d{2}-\d{2}$/.test(evidence.checkedAt) &&
      Number.isFinite(Date.parse(evidence.checkedAt)) &&
      (evidence.status === 'documented' || evidence.status === 'live-verified')
    );
  } catch {
    return false;
  }
}

function checkFact(
  fact: PrivacyFact<unknown>,
  field: string,
  routeId: string,
  errors: string[],
): void {
  if (fact.value === null) {
    if (fact.evidence !== null) {
      errors.push(`Null privacy fact ${field} must have null evidence on ${routeId}`);
    }
    return;
  }
  if (!isValidEvidence(fact.evidence)) {
    errors.push(`Non-null privacy fact ${field} requires dated HTTPS evidence on ${routeId}`);
  }
}

export function validatePrivacyDisclosures(
  sourceCatalog: Pick<Catalog, 'deployments' | 'routes'> = defaultCatalog,
): string[] {
  const errors: string[] = [];
  const deploymentsById = new Map(
    sourceCatalog.deployments.map((deployment) => [deployment.id, deployment]),
  );
  for (const route of sourceCatalog.routes) {
    const deployment = deploymentsById.get(route.deploymentId);
    if (!deployment) continue;
    const disclosure = getRoutePrivacyDisclosure(route, sourceCatalog);
    if (disclosure.providerId !== deployment.providerId) {
      errors.push(`Privacy disclosure provider mismatch on ${route.id}`);
    }
    if (disclosure.deploymentId !== deployment.id) {
      errors.push(`Privacy disclosure deployment mismatch on ${route.id}`);
    }
    if (!disclosure.notes.length || disclosure.notes.some((note) => !note.trim())) {
      errors.push(`Privacy disclosure missing notes on ${route.id}`);
    }
    checkFact(disclosure.endpointRegion, 'endpointRegion', route.id, errors);
    checkFact(disclosure.inferenceScope, 'inferenceScope', route.id, errors);
    checkFact(disclosure.processingRegions, 'processingRegions', route.id, errors);
    checkFact(disclosure.storageRegions, 'storageRegions', route.id, errors);
    checkFact(disclosure.payloadHistory, 'payloadHistory', route.id, errors);
    checkFact(disclosure.deploymentLogs, 'deploymentLogs', route.id, errors);
    checkFact(disclosure.maxDataRetentionSeconds, 'maxDataRetentionSeconds', route.id, errors);
    checkFact(disclosure.zeroDataRetention, 'zeroDataRetention', route.id, errors);
    checkFact(
      disclosure.controls.payloadHistoryOptOut,
      'controls.payloadHistoryOptOut',
      route.id,
      errors,
    );
    checkFact(
      disclosure.controls.outputExpiryControl,
      'controls.outputExpiryControl',
      route.id,
      errors,
    );
    checkFact(disclosure.controls.privateOutputAcl, 'controls.privateOutputAcl', route.id, errors);
    if (deployment.providerId === 'fal' && disclosure.zeroDataRetention.value !== null) {
      errors.push(`fal route ${route.id} must never claim ZDR from platform headers`);
    }
    if (deployment.providerId === 'atlascloud' && disclosure.zeroDataRetention.value !== null) {
      errors.push(`Atlas Cloud route ${route.id} must never claim ZDR from retention headers`);
    }
  }
  return errors;
}
