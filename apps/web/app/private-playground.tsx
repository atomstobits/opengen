'use client';

import dynamic from 'next/dynamic';
import {
  Component,
  startTransition,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { trackClientEvent } from './edition-analytics';
import { getModelRoutes, groupRoutesByProvider, seriesHref } from '@media-router/catalog';
import {
  operationLabels,
  OWN_SCRIPT_MODEL,
  resolveCatalogRoute,
  sortOperations,
  type Catalog,
  type GenerateInput,
  type Job,
  type Model,
  type Operation,
  type OutputAsset,
  type Route,
} from '@media-router/contracts';
import {
  collectGenerationAssets,
  getGenerationDefinition,
  routeSupportsWatermark,
} from '@media-router/contracts/generation';
import {
  GatewayAccess,
  readCachedBrowserSession,
  safeReturnToPath,
  type BrowserSession,
} from './gateway-access';
import { usePublicSignup } from './signup-offer';
import {
  buildPlaygroundSignedOutBanner,
  resolveFreeOfferPlaygroundTarget,
  selectionMatchesFreeOfferTarget,
  type PlaygroundSignInSource,
} from './playground-signin-state';
import { PlaygroundSignInBanner } from './playground-signin-banner';
import {
  buildLoginHref,
  formatRemainingUsd,
  notifyHeaderBalanceChanged,
  notifyPlaygroundLocationChanged,
  useHeaderSession,
} from './header-session';
import { PlaygroundAuthority } from './playground-authority';
import {
  canRefreshJobMedia,
  jobHasExpiredOutputs,
  jobHasExpiringOutputs,
  usableLink,
} from './playground-result-helpers';
import { buildExtractedFrameDraft, normalizePayMode } from './playground-reuse';
import { CanonicalControls, writtenFields } from './playground-controls';
import { useEarlyTyping } from './early-typing';
import { getAssetOperationShortcuts } from './playground-fields';
import { getPlaygroundExample, playgroundExamples, PlaygroundExample } from './playground-example';
import { PlaygroundPricing, routeIdentity, usd } from './playground-pricing';
import {
  buildFreeOfferDraft,
  consumeFreeOfferHandoff,
  formatFreeOfferActionLabel,
  formatFreeOfferSwitchNotice,
  parsePlaygroundFreeOffer,
  writeFreeOfferHandoff,
  type ResolvedPlaygroundFreeOffer,
} from './playground-free-offer';
import { buildFreeGenerationUpgradeBridge } from './playground-free-upgrade';
import { PlaygroundModelSelector } from './playground-selectors';
import { PlaygroundOperationSelector } from './playground-operations';
import {
  ExampleGallery,
  ExampleGallerySkeleton,
  PlaygroundExampleDialog,
  PromptDialog,
  useOperationExamplesState,
} from './playground-gallery';
import { ExampleRow } from './example-row';
import { isNarrowScreen, mobilePane } from './mobile-pane';
import {
  collectExamples,
  matchingExamples,
  promptIdeas,
  type GalleryExample,
} from './example-library-core';
import {
  buildWorldPricingDraft,
  canStartWorldSession,
  isUnclaimedWorldSession,
  type WorldSessionControlSnapshot,
  type WorldSessionPlayerHandle,
} from './world-session-helpers';
import { McpIcon } from './brand-icons';

const PlaygroundInlineAuthModal = dynamic(
  () => import('./playground-inline-auth-modal').then((mod) => mod.PlaygroundInlineAuthModal),
  { ssr: false },
);

class PlaygroundInlineAuthErrorBoundary extends Component<
  { loginHref: string; onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
    if (typeof window !== 'undefined') {
      window.location.assign(this.props.loginHref);
    }
  }
  override render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}
const PlaygroundCodeTabs = dynamic(
  () => import('./playground-code-tabs').then((mod) => mod.PlaygroundCodeTabs),
  {
    ssr: false,
    loading: () => (
      <div className={styles.resultPending} role="status" data-testid="playground-api-loading">
        <p className="detail-note">Loading MCP &amp; API snippets…</p>
      </div>
    ),
  },
);
const PlaygroundHistory = dynamic(
  () => import('./playground-history').then((mod) => mod.PlaygroundHistory),
  {
    ssr: false,
    loading: () => (
      <div className={styles.resultPending} role="status" data-testid="playground-history-loading">
        <p className="detail-note">Loading history…</p>
      </div>
    ),
  },
);
const PlaygroundResult = dynamic(
  () => import('./playground-result').then((mod) => mod.PlaygroundResult),
  {
    ssr: false,
    loading: () => (
      <div className={styles.resultPending} role="status" data-testid="playground-result-loading">
        <p className="detail-note">Loading result workspace…</p>
      </div>
    ),
  },
);
const WorldSessionPlayer = dynamic(
  () => import('./world-session-player').then((mod) => mod.WorldSessionPlayer),
  {
    ssr: false,
    loading: () => (
      <p className="detail-note" role="status" data-testid="world-player-loading">
        Loading interactive world player…
      </p>
    ),
  },
);
import studio from './playground-studio.module.css';
import type { UploadedReference } from './reference-upload';
import { formatDisclosedRegion, formatRouteLabel, isDisclosedRegion } from './route-identity';
import type { AssetPreviewMap } from './structured-inputs';
import { pageError, signInExpiredMessage, useSignInExpired } from './sign-in-expired';
import { CopyButton, Icon, useRouteMetrics } from './ui';
import { playgroundHref } from './links';
import { takeGuideText } from './guide-transfer';
import {
  clearPlaygroundPrefill,
  type PlaygroundPromptPrefill,
  consumePlaygroundPrefill,
  prefillInput,
} from './playground-prefill';
import {
  clearConflictingRoutingFilters,
  initialPlaygroundRequest,
  isPlaygroundDraft,
  resolveOperationRouteSwitch,
  siblingRouteRoutingConflict,
  validatePlaygroundRequest,
} from './playground-request';
import {
  recoveryContext,
  recoveryKey,
  readRecovery,
  writeRecovery,
  readDraftBackup,
  writeDraftBackup,
  clearDraftBackup,
  retireLegacyPlaygroundStorage,
  requestFingerprint,
  equivalentRequestFingerprints,
  prepareSubmission,
  recordSubmissionJob,
  recordSubmissionRejection,
  findSubmission,
  findSubmissionForJob,
  readSubmissionReceipts,
  matchSubmissionReceipt,
  type RecoveryContext,
} from './playground-recovery';
import styles from './private-playground.module.css';

// The price summary can grow with route details, account offers and errors.
// Reserve its actual height when the browser scrolls a focused field into view.
function observePricingHeight(footer: HTMLDivElement | null) {
  const editor = footer?.parentElement;
  if (!footer || !editor || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    editor.style.setProperty('--playground-pricing-height', footer.offsetHeight + 'px');
  });
  observer.observe(footer);
  return () => observer.disconnect();
}

const names = operationLabels;
const singleRegion = (request: GenerateInput) =>
  request.routing?.endpointRegions?.length === 1 ? request.routing.endpointRegions[0] : undefined;

export function buildReusedOutputPreview(
  matchedOutput: OutputAsset | undefined,
  assetKey: string | undefined,
  nowMs: number = Date.now(),
): AssetPreviewMap | undefined {
  if (!matchedOutput || !assetKey || !usableLink(matchedOutput, nowMs)) return undefined;
  return {
    [assetKey]: {
      previewUrl: matchedOutput.url,
      mediaType: matchedOutput.mediaType,
    },
  };
}

export function shouldReuseInFlightRefresh(
  entry: { jobId: string; epoch: number; boundary: string } | null | undefined,
  target: { jobId: string; epoch: number; boundary: string },
): boolean {
  return Boolean(
    entry &&
    entry.jobId === target.jobId &&
    entry.epoch === target.epoch &&
    entry.boundary === target.boundary,
  );
}

type WrittenText = Partial<Record<(typeof writtenFields)[number], string>>;

/** The free text in a draft that differs from the text in `other`. */
function writtenText(draft: GenerateInput, other: GenerateInput): WrittenText {
  return Object.fromEntries(
    writtenFields
      .filter((name) => draft.input[name]?.trim() && draft.input[name] !== other.input[name])
      .map((name) => [name, draft.input[name]]),
  );
}

type EnteredValues = Pick<GenerateInput, 'maxCostMicros'> & {
  /** A setting without a value goes back to the provider's default. */
  input: { [Name in keyof GenerateInput['input']]: GenerateInput['input'][Name] | undefined };
  /** The provider route and the region, after a choice of either. */
  selection?: { routeId: string | undefined; region: string | undefined };
  preference?: NonNullable<GenerateInput['routing']>['preference'];
  fallback?: boolean;
};

/** The free text, settings and spending cap that somebody entered since the page opened. */
function enteredValues(draft: GenerateInput, opened: GenerateInput): EnteredValues {
  const entered: EnteredValues = {
    input: writtenText(draft, opened),
    ...(draft.maxCostMicros === undefined ? {} : { maxCostMicros: draft.maxCostMicros }),
  };
  // Another operation starts with other settings.
  if (draft.operation !== opened.operation) return entered;
  const written: readonly string[] = writtenFields;
  const settings = Object.keys({ ...opened.input, ...draft.input }) as (keyof typeof draft.input)[];
  entered.input = {
    ...Object.fromEntries(
      settings
        .filter(
          (name) =>
            !written.includes(name) &&
            JSON.stringify(draft.input[name]) !== JSON.stringify(opened.input[name]),
        )
        .map((name) => [name, draft.input[name]]),
    ),
    ...entered.input,
  };
  const region = singleRegion(draft);
  if (draft.routeId !== opened.routeId || region !== singleRegion(opened))
    entered.selection = { routeId: draft.routeId, region };
  if (draft.routing?.preference !== opened.routing?.preference)
    entered.preference = draft.routing?.preference;
  if (draft.routing?.fallback !== opened.routing?.fallback)
    entered.fallback = draft.routing?.fallback;
  return entered;
}

function withEntered(
  draft: GenerateInput,
  { input: settings, selection, preference, fallback, ...cap }: EnteredValues,
): GenerateInput {
  const input = { ...draft.input, ...settings };
  if (settings.size) {
    delete input.resolution;
    delete input.aspectRatio;
  } else if (settings.resolution || settings.aspectRatio) delete input.size;
  const next = {
    ...draft,
    ...cap,
    input: Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
  };
  if (preference) next.routing = { ...next.routing, preference };
  // A provider route that was chosen, now or in the draft, never gives way to another provider.
  if (fallback !== undefined && !(selection ?? next).routeId)
    next.routing = { ...next.routing, fallback };
  if (!selection) return next;
  // Other limits of the draft stay, for example on where a provider may process the request.
  const { routeId: _route, routing, ...rest } = next;
  const { endpointRegions: _regions, ...limits } = routing ?? {};
  const { routeId, region } = selection;
  return {
    ...rest,
    ...(routeId ? { routeId } : {}),
    routing: {
      ...limits,
      ...(routeId ? { fallback: false } : {}),
      ...(region ? { endpointRegions: [region] } : {}),
    },
  };
}

const SIGNIN_HANDOFF_KEY = 'opengen.playground.v1:signin-handoff';
const SIGNIN_HANDOFF_TTL_MS = 30 * 60 * 1000;

const starterPromptsByOperation: Record<Operation, readonly { label: string; prompt: string }[]> = {
  'text-to-image': [
    {
      label: 'Ceramic studio',
      prompt:
        'Hand-thrown matte stoneware teapot on a travertine plinth in soft morning window light, crisp shadows, editorial studio photography.',
    },
    {
      label: 'Sunlit courtyard',
      prompt:
        'Minimalist concrete courtyard with a still reflecting pool and olive tree shadows across warm plaster walls, medium-format architectural photography.',
    },
    {
      label: 'Botanical print',
      prompt:
        'Risograph art print of coastal pine branches and tide lines in deep emerald, warm cream and viva magenta ink on textured cotton paper.',
    },
  ],
  'image-edit': [
    {
      label: 'Golden hour relight',
      prompt:
        'Relight the scene in warm late-afternoon golden hour sun with long soft shadows while keeping the subject and composition unchanged.',
    },
    {
      label: 'Sandstone backdrop',
      prompt:
        'Replace the background with a clean matte sandstone studio sweep and balanced softbox rim lighting while preserving the subject.',
    },
    {
      label: 'Winter snowfall',
      prompt:
        'Transform the weather into a crisp twilight winter evening with gentle falling snow and cool ambient light.',
    },
  ],
  'image-upscale': [
    {
      label: 'Sharp editorial detail',
      prompt:
        'Crisp high-resolution photography detail, clean natural textures, subtle film grain, faithful to the original subject.',
    },
    {
      label: 'Architectural texture',
      prompt:
        'Restore crisp fine stone, glass and foliage textures at high resolution without altering lighting or composition.',
    },
  ],
  'background-remove': [],
  'voice-cloning': [
    { label: 'Narration', prompt: 'The city settles as the last train leaves the station.' },
  ],
  'voice-design': [
    {
      label: 'Storyteller',
      prompt: 'The morning fog rolled in, softening every edge of the city.',
    },
  ],
  'image-to-audio': [
    {
      label: 'Scene ambience',
      prompt: '[Recreate the sounds suggested by this scene, with no dialogue.]',
    },
  ],
  'text-to-dialogue': [
    { label: 'Two speakers', prompt: 'George: What time is the train?\nSarah: It leaves at dawn.' },
  ],
  'audio-separation': [
    { label: 'Voice and music', prompt: 'Separate the speaking voice, music and sound effects.' },
  ],
  'video-dubbing': [
    { label: 'Quiet reading', prompt: '[Quiet, measured delivery] The city is waking up.' },
  ],
  'video-translation': [],
  'text-to-audio': [
    {
      label: 'Music',
      prompt:
        '[Instrumental music only. A soft piano pulse grows into a bright string ensemble, then fades to silence. No vocals.]',
    },
    {
      label: 'Sound effects',
      prompt:
        '[A bicycle bell rings twice, followed by tires rolling over gravel. No speech or music.]',
    },
    {
      label: 'Ambience',
      prompt:
        '[Light rain patters on a cafe window. Cups clink softly inside. No speech or music.]',
    },
    {
      label: 'Dialogue',
      prompt:
        '[Wind in the trees. A woman whispers] “Did you hear that?” [A man answers quietly] “Just the wind.”',
    },
  ],
  'text-to-speech': [
    {
      label: 'Product briefing',
      prompt:
        'Welcome to OpenGen. Compare exact model variants, published provider tariffs, and regional endpoints through one consistent API.',
    },
    {
      label: 'Calm narration',
      prompt:
        'Morning light moves slowly across the quiet courtyard while distant footsteps echo along the stone colonnade.',
    },
  ],
  'text-to-video': [
    {
      label: 'Coastal road glide',
      prompt:
        'Slow cinematic tracking shot along a misty coastal cliff road at sunrise as ocean waves break below and warm light clears the fog.',
    },
    {
      label: 'Espresso macro',
      prompt:
        'Close-up macro shot of rich espresso pouring into a warm ceramic cup in soft morning cafe light with delicate steam rising.',
    },
    {
      label: 'Lantern alley rain',
      prompt:
        'Steady handheld dolly through a quiet lantern-lit stone alley after rain with warm reflections shimmering across wet cobblestones.',
    },
  ],
  'image-to-video': [
    {
      label: 'Gentle camera push',
      prompt:
        'Slowly dolly forward into the frame while foliage and fabric stir in a light breeze, preserving the subject and lighting.',
    },
    {
      label: 'Subtle parallax pan',
      prompt:
        'Smooth horizontal parallax pan across the scene with natural depth movement and steady ambient light.',
    },
    {
      label: 'Atmospheric motion',
      prompt:
        'Keep the camera steady while soft clouds drift, light shifts gently across surfaces and subtle natural motion brings the image alive.',
    },
  ],
  'reference-to-video': [
    {
      label: 'Consistent walk-through',
      prompt:
        'Follow the reference subject walking calmly through a sunlit architectural gallery in a single continuous medium tracking shot.',
    },
    {
      label: 'Editorial orbit',
      prompt:
        'Slow 180-degree studio camera orbit around the referenced subject under soft directional key light with crisp shallow depth of field.',
    },
    {
      label: 'Rainy window beat',
      prompt:
        'Quiet close-up of the referenced subject beside a rain-streaked glass window at dusk as warm city lights drift out of focus behind them.',
    },
  ],
  'video-edit': [
    {
      label: 'Blue-hour grade',
      prompt:
        'Shift the lighting smoothly into crisp blue-hour twilight with warm glowing windows while keeping all camera and subject motion intact.',
    },
    {
      label: 'Light rainfall',
      prompt:
        'Add gentle falling rain and damp reflective surfaces across the scene while preserving the original framing and camera path.',
    },
    {
      label: 'Warm film stock',
      prompt:
        'Re-grade the clip with subtle warm 35mm daylight film tones and soft highlight roll-off while preserving original motion.',
    },
  ],
  'code-to-video': [
    {
      label: 'Logo reveal',
      prompt:
        'A brushed copper hexagon turns slowly on a dark reflective floor while the camera moves closer. The word ORBIT rises behind it in thin white letters. Soft light from the left.',
    },
    {
      label: 'Animated chart',
      prompt:
        'A clean 3D bar chart on a light grey floor. Four bars grow one after the other to 12, 19, 27 and 41, each with its number above it. The camera glides from left to right.',
    },
  ],
  'video-extend': [
    {
      label: 'Continue camera glide',
      prompt:
        'Continue the existing camera glide smoothly into the surrounding space with consistent lighting, pace and natural motion.',
    },
    {
      label: 'Settle on wide frame',
      prompt:
        'Ease the camera back gradually to reveal the wider environment while ambient movement continues naturally.',
    },
    {
      label: 'Soft light shift',
      prompt:
        'Extend the scene seamlessly as sunlight warms across the frame and background details continue moving naturally.',
    },
  ],
  'text-to-3d': [
    {
      label: 'Ceramic mug',
      prompt:
        'Hand-crafted matte blue stoneware ceramic mug with a gently curved handle, clean studio game asset topology.',
    },
    {
      label: 'Brass lantern',
      prompt:
        'Vintage weathered brass camp lantern with clear glass panes and detailed handle, clean PBR product mesh.',
    },
    {
      label: 'Stylized robot',
      prompt:
        'Compact friendly utility robot character standing in neutral rest pose, smooth enamel panels and dark matte joints.',
    },
  ],
  'image-to-3d': [
    {
      label: 'Clean studio asset',
      prompt:
        'Faithful 3D reconstruction of the reference views with crisp silhouettes and balanced PBR materials.',
    },
  ],
  '3d-retexture': [
    {
      label: 'Brushed bronze',
      prompt:
        'Weathered brushed bronze metal surface with subtle patina and realistic PBR roughness maps.',
    },
    {
      label: 'Glazed porcelain',
      prompt:
        'Warm cream glazed porcelain with fine cobalt botanical linework and glossy specular finish.',
    },
  ],
  '3d-rig': [],
  'world-session': [
    {
      label: 'Coastal village',
      prompt:
        'Open Mediterranean coastal village with cobblestone alleys, sunlit limestone steps, gentle ocean breeze, and warm afternoon light.',
    },
    {
      label: 'Emerald conservatory',
      prompt:
        'Grand glass botanical conservatory filled with ferns, stone walkways, misted skylights, and dappled morning sunbeams.',
    },
    {
      label: 'Alpine train station',
      prompt:
        'Quiet snow-dusted timber alpine station overlooking a pine valley at twilight with warm lantern glow.',
    },
  ],
};

const isSensitiveMediaUrl = (value: string) => {
  try {
    const url = new URL(value);
    return (
      !!(url.search || url.hash || url.username || url.password) || url.pathname.startsWith('/api/')
    );
  } catch {
    return true;
  }
};

function sanitizeSignedOutDraft(draft: GenerateInput): GenerateInput | null {
  const payMode = normalizePayMode(draft.billing);
  const withoutPrivateJob: GenerateInput = {
    modelId: draft.modelId,
    operation: draft.operation,
    input: draft.input,
    ...(draft.routeId !== undefined ? { routeId: draft.routeId } : {}),
    ...(draft.routing !== undefined ? { routing: draft.routing } : {}),
    ...(payMode !== undefined ? { billing: payMode } : {}),
    ...(draft.maxCostMicros !== undefined ? { maxCostMicros: draft.maxCostMicros } : {}),
  };
  if (!isPlaygroundDraft(withoutPrivateJob)) return null;
  if (
    collectGenerationAssets(withoutPrivateJob.input).some(
      ({ asset }) => !!asset.assetKey || (!!asset.url && isSensitiveMediaUrl(asset.url)),
    )
  ) {
    return null;
  }
  const hasContent =
    Boolean(withoutPrivateJob.input.prompt?.trim()) ||
    Boolean(withoutPrivateJob.input.script?.trim()) ||
    collectGenerationAssets(withoutPrivateJob.input).length > 0;
  return hasContent ? withoutPrivateJob : null;
}

const isSignInLink = (target: EventTarget) =>
  target instanceof Element &&
  Boolean(target.closest('a[href]')?.getAttribute('href')?.startsWith('/auth/login'));

function clearSignInHandoff() {
  try {
    sessionStorage.removeItem(SIGNIN_HANDOFF_KEY);
  } catch {
    /* Storage is optional. */
  }
}

/**
 * The person and workspace a signed-in draft belongs to. Unlike recoveryScope, it outlives a sign-in.
 * Only a person can switch workspaces. A workspace key carries the membership of whoever made it, so
 * nothing here tells two keys apart, and a draft written with one has no owner.
 */
const draftOwner = (session: BrowserSession): string | null =>
  session.authenticated && session.canSwitchWorkspace && session.workspaceId && session.membershipId
    ? JSON.stringify([session.workspaceId, session.membershipId])
    : null;

/** Keeps a draft for after sign-in. One written while signed in opens only for its owner. */
function writeSignInHandoff(draft: GenerateInput, owner?: string) {
  try {
    const kept = owner ? draft : sanitizeSignedOutDraft(draft);
    if (!kept) {
      sessionStorage.removeItem(SIGNIN_HANDOFF_KEY);
      return;
    }
    sessionStorage.setItem(
      SIGNIN_HANDOFF_KEY,
      JSON.stringify({ version: 1, savedAt: Date.now(), draft: kept, ...(owner && { owner }) }),
    );
  } catch {
    /* Storage is optional for signed-out handoff. */
  }
}

function consumeSignInHandoff(
  modelId: string,
  operation: Operation,
  currentOwner: string | null,
): GenerateInput | null {
  try {
    const raw = sessionStorage.getItem(SIGNIN_HANDOFF_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(SIGNIN_HANDOFF_KEY);
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (parsed as { version?: unknown }).version !== 1 ||
      typeof (parsed as { savedAt?: unknown }).savedAt !== 'number'
    ) {
      return null;
    }
    const age = Date.now() - (parsed as { savedAt: number }).savedAt;
    if (age < 0 || age > SIGNIN_HANDOFF_TTL_MS) return null;
    const candidate = (parsed as { draft?: unknown }).draft;
    if (!isPlaygroundDraft(candidate)) return null;
    if (candidate.modelId !== modelId || candidate.operation !== operation) return null;
    const owner = (parsed as { owner?: unknown }).owner;
    if (owner !== undefined) return owner === currentOwner ? candidate : null;
    return sanitizeSignedOutDraft(candidate);
  } catch {
    clearSignInHandoff();
    return null;
  }
}
const message = (body: any) =>
  typeof body.error === 'string'
    ? body.error
    : (body.error?.message ?? body.message ?? 'The gateway could not complete this request.');
export type ReuseLineage = {
  assetKey: string;
  sourceJobId: string;
  outputIndex: number;
  expiresAt: string | null;
};
export type PlaygroundDraftTransfer = {
  draft: GenerateInput;
  lineage: ReuseLineage[];
  boundary: string;
  assetPreviews?: AssetPreviewMap;
  notice?: string;
  focusPrompt?: boolean;
};
const isLineage = (value: unknown): value is ReuseLineage[] =>
  Array.isArray(value) &&
  value.every(
    (entry) =>
      entry &&
      typeof entry.assetKey === 'string' &&
      typeof entry.sourceJobId === 'string' &&
      Number.isInteger(entry.outputIndex) &&
      (entry.expiresAt === null || typeof entry.expiresAt === 'string'),
  );
const isJobReceipt = (value: unknown): value is { id: string; fingerprint: string } =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as any).id === 'string' &&
  (value as any).id.length <= 160 &&
  typeof (value as any).fingerprint === 'string';
type ResultReceipt = { id: string; modelId: string; operation: Operation };
const isResultReceipt = (value: unknown): value is ResultReceipt =>
  !!value &&
  typeof value === 'object' &&
  'id' in value &&
  typeof value.id === 'string' &&
  value.id.length <= 160 &&
  'modelId' in value &&
  typeof value.modelId === 'string' &&
  'operation' in value &&
  typeof value.operation === 'string' &&
  Object.hasOwn(names, value.operation);
const isTerminal = (job: Job) => ['succeeded', 'failed', 'cancelled'].includes(job.status);
const admissionRejections = new Set([
  '401:unauthorized',
  '402:insufficient_balance',
  '402:budget_exceeded',
  '409:billing_hold',
  '422:no_executable_route',
]);
const authorityHeaders = (context: RecoveryContext) => ({
  'x-opengen-workspace': context.workspaceId,
  'x-opengen-recovery-scope': context.recoveryScope,
});

function checkJob(
  body: any,
  context: RecoveryContext,
  expected: Omit<ResultReceipt, 'id'> & { id?: string },
) {
  const job = (body.data ?? body) as Job;
  if (
    !job.id ||
    (expected.id && job.id !== expected.id) ||
    job.workspaceId !== context.workspaceId ||
    job.input?.modelId !== expected.modelId ||
    job.input.operation !== expected.operation
  )
    throw new Error('The returned job does not belong to this workspace and request.');
  return job;
}

async function getJob(context: RecoveryContext, expected: ResultReceipt, signal?: AbortSignal) {
  const response = await fetch(`/api/generations/${encodeURIComponent(expected.id)}`, {
    cache: 'no-store',
    headers: authorityHeaders(context),
    signal,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(pageError(response, message(body)));
  return checkJob(body, context, expected);
}

function resultReceipt(job: Job): ResultReceipt {
  return { id: job.id, modelId: job.input.modelId, operation: job.input.operation };
}

export function Playground({
  model,
  routes: rawRoutes,
  catalog,
  initialRouteId,
  initialOperation,
  initialRegion,
  initialWorldSessionId,
  initialSample,
  initialExampleId,
  extraExamples,
  extraExampleKeys,
  startWithExample,
  gatewayOrigin,
  transferredDraft,
  onSelectModel,
  onModelDraft,
  onDraftTransferConsumed,
}: {
  model: Model;
  routes: Route[];
  catalog: Catalog;
  initialRouteId?: string;
  initialOperation?: Operation;
  initialRegion?: string;
  initialExampleId?: string;
  extraExamples?: readonly GalleryExample[];
  extraExampleKeys?: readonly string[];
  initialWorldSessionId?: string;
  initialSample?: PlaygroundPromptPrefill;
  startWithExample?: boolean;
  gatewayOrigin: string;
  transferredDraft?: PlaygroundDraftTransfer;
  onSelectModel?: (modelId: string) => void;
  onModelDraft?: (transfer: PlaygroundDraftTransfer) => void;
  onDraftTransferConsumed?: () => void;
}) {
  const routes = useMemo(
    () =>
      groupRoutesByProvider(
        rawRoutes,
        new Map(catalog.deployments.map((item) => [item.id, item])),
        model.authorProviderIds,
      ),
    [catalog.deployments, model.authorProviderIds, rawRoutes],
  );
  const initial = () => {
    const welcomeRoute = startWithExample
      ? routes.find(
          (r) =>
            r.id === 'kling-ap-southeast-1/kling-kling-image-4.0' &&
            r.operations.includes('text-to-image'),
        )
      : undefined;
    const request = initialPlaygroundRequest(
      model,
      routes,
      initialRouteId ?? welcomeRoute?.id,
      initialOperation,
      initialRegion,
    );
    // Seed a public, text-only example on a fresh visit OR when returning to the launch
    // promo model (Kling Image 4.0) with no explicit user draft so post-OAuth redirects
    // never wipe the prompt to an empty disabled state.
    const isPromoWelcomeModel =
      model.id === 'kling/kling-image-4.0' && request.operation === 'text-to-image';
    const sample = playgroundExamples[`${model.id}:${request.operation}`];
    if (
      (startWithExample || isPromoWelcomeModel) &&
      request.operation === 'text-to-image' &&
      sample?.result &&
      sample.input.prompt
    ) {
      return { ...request, input: { ...sample.input } };
    }
    return request;
  };
  // Consume the server-validated URL sample once, after session resolution.
  // It takes precedence over stale tab storage, including in a newly opened tab.
  const urlSample = useRef(initialSample);
  function takeSample(current: GenerateInput, linkedRouteId: string | undefined) {
    const sample = urlSample.current;
    urlSample.current = undefined;
    if (
      sample?.modelId === current.modelId &&
      sample.operation === current.operation &&
      (!sample.settings || sample.settings.routeId === linkedRouteId)
    ) {
      clearSignInHandoff();
      if (sample.settings && window.location.hash.startsWith('#guide-')) {
        const { pathname, search, hash } = window.location;
        let prompt;
        try {
          prompt = takeGuideText(pathname + search + hash, session, window.sessionStorage);
        } catch {
          // Storage may be blocked after leaving the guide.
        }
        clearPlaygroundPrefill();
        if (!prompt)
          setError('Your edited prompt could not be restored. Enter it again before generating.');
        return { ...sample, prompt: prompt ?? '' };
      }
      clearPlaygroundPrefill();
      return sample;
    }
  }
  const selectionEdited = useRef(false);
  const [draft, setDraft] = useState<GenerateInput>(initial);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [authorityPending, setAuthorityPending] = useState(false);
  const [session, setSession] = useState<BrowserSession>(
    () => readCachedBrowserSession() ?? { authenticated: false },
  );
  const [sessionResolved, setSessionResolved] = useState(() => Boolean(readCachedBrowserSession()));
  // The draft as the page opened, until the first account is known. What somebody enters before
  // that belongs to this account. It never reaches a later one.
  const openedDraft = useRef(sessionResolved ? null : draft);
  const early = useRef<{
    /** The provider that the link named, also when somebody has chosen another one since. */
    linkedRouteId: string | undefined;
    entered: EnteredValues;
  } | null>(null);
  const [replacedText, setReplacedText] = useState<{
    revision: number;
    operation: Operation;
    text: WrittenText;
  } | null>(null);
  // Only this immutable public seed can survive the first cold session resolution.
  // Later authority changes always start from defaults before scoped recovery.
  const seededDefaultPrompt =
    startWithExample ||
    (model.id === 'kling/kling-image-4.0' && draft.operation === 'text-to-image');
  const welcomeDraft = useRef(seededDefaultPrompt && !sessionResolved ? draft : null);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [chosenPane, setMobilePane] = useState<'input' | 'result' | 'history'>('input');
  const [byokConnections, setByokConnections] = useState<{
    boundary: string;
    loaded: boolean;
    ids: string[];
  }>({ boundary: '', loaded: false, ids: [] });
  const [insufficientBalance, setInsufficientBalance] = useState(false);
  const [insufficientBalanceOffer, setInsufficientBalanceOffer] =
    useState<ResolvedPlaygroundFreeOffer | null>(null);
  const [quickTopUpBusy, setQuickTopUpBusy] = useState(false);
  const [quickTopUpError, setQuickTopUpError] = useState('');
  const quickTopUpBusyRef = useRef(false);
  const [inlineAuthOpen, setInlineAuthOpen] = useState(false);
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const googleAuthBusyRef = useRef(false);
  const publicSignup = usePublicSignup();
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const headerSession = useHeaderSession();
  const wasAuthenticated = useRef(Boolean(session.authenticated));
  const lastOwner = useRef(draftOwner(session));
  /** The draft on screen when the sign-in ran out. The page hides it until its owner is back. */
  const expiredDraft = useRef<{ draft: GenerateInput; owner: string } | null>(null);
  const signedOutEdited = useRef(false);
  const workspaceTabBaseId = useId();
  const [workspaceTab, setWorkspaceTab] = useState<'playground' | 'api'>('playground');
  const [billingOpen, setBillingOpen] = useState(false);
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [json, setJson] = useState('');
  const [jsonDirty, setJsonDirty] = useState(false);
  const [controlsValid, setControlsValid] = useState(true);
  const controlsValidNow = useRef(true);
  controlsValidNow.current = controlsValid;
  const [controlsRevision, setControlsRevision] = useState(0);
  const regionOf = (route?: Route) =>
    catalog.deployments.find((deployment) => deployment.id === route?.deploymentId)?.endpointRegion;
  const [job, setJob] = useState<Job | null>(null);
  const [refreshingJob, setRefreshingJob] = useState(false);
  const [resultError, setResultError] = useState('');
  const refreshInFlightRef = useRef<{
    jobId: string;
    epoch: number;
    boundary: string;
    promise: Promise<Job | null>;
  } | null>(null);
  const autoRefreshFailedJobRef = useRef<string | null>(null);
  const jobRef = useRef<Job | null>(job);
  jobRef.current = job;
  const [resultView, setResultView] = useState<'preview' | 'json'>('preview');
  const [resultTab, setResultTab] = useState<'output' | 'history'>('output');
  const [assetPreviews, setAssetPreviews] = useState<AssetPreviewMap>({});
  const assetPreviewsRef = useRef<AssetPreviewMap>(assetPreviews);
  assetPreviewsRef.current = assetPreviews;
  const transferredPreviewsRef = useRef(false);
  const routeMetrics = useRouteMetrics();
  const handleRememberFile = useCallback((file: UploadedReference) => {
    if (!file.previewUrl) return;
    setAssetPreviews((current) => ({
      ...current,
      [file.key]: {
        previewUrl: file.previewUrl!,
        mediaType: file.mediaType ?? 'application/octet-stream',
      },
    }));
  }, []);
  useEffect(() => {
    return () => {
      if (transferredPreviewsRef.current || typeof URL === 'undefined' || !URL.revokeObjectURL) {
        return;
      }
      for (const entry of Object.values(assetPreviewsRef.current)) {
        if (entry.previewUrl.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(entry.previewUrl);
          } catch {
            /* Ignore invalid blob cleanup. */
          }
        }
      }
    };
  }, []);
  const [newAttempt, setNewAttempt] = useState<{
    jobId: string;
    fingerprint: string;
    sourceFingerprint: string;
  } | null>(null);
  const resultEpoch = useRef(0);
  const advanceResultEpoch = useCallback(() => {
    const nextEpoch = ++resultEpoch.current;
    refreshInFlightRef.current = null;
    setRefreshingJob(false);
    return nextEpoch;
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingSiblingConflict, setPendingSiblingConflict] = useState<{
    routeId: string;
    label: string;
    operation: Operation;
  } | null>(null);
  const [lineage, setLineage] = useState<ReuseLineage[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [storageReady, setStorageReady] = useState(true);
  const context = recoveryContext(session, model.id, draft.operation);
  const contextKey = context ? recoveryKey(context, 'draft') : null;
  const resultKey = context ? recoveryKey(context, 'last-result') : null;
  const boundary = JSON.stringify([
    session.authenticated,
    session.workspaceId,
    session.recoveryScope,
    [...(session.scopes ?? [])].sort(),
  ]);
  const { validRequest, validationError, fingerprint } = useMemo(() => {
    let valid: GenerateInput | undefined;
    let err = '';
    try {
      valid = validatePlaygroundRequest(draft, catalog, model.id);
    } catch (cause) {
      err = cause instanceof Error ? cause.message : 'Check the canonical request.';
    }
    return {
      validRequest: valid,
      validationError: err,
      fingerprint: requestFingerprint(valid ?? draft),
    };
  }, [draft, catalog, model.id]);
  // Render-time guard prevents a response landing between a session change and effect cleanup.
  const currentJobId = job?.id ?? null;
  const live = useRef({ boundary, fingerprint, jobId: currentJobId, version: 0 });
  if (live.current.boundary !== boundary || live.current.fingerprint !== fingerprint) {
    live.current = {
      boundary,
      fingerprint,
      jobId: currentJobId,
      version: live.current.version + 1,
    };
  } else if (live.current.jobId !== currentJobId) {
    live.current.jobId = currentJobId;
  }
  const explicitOperation = useRef<{ boundary: string; request: GenerateInput } | null>(null);
  const pendingRouteSwitch = useRef<{
    operation: Operation;
    routeId?: string;
    label?: string;
    notice: string;
  } | null>(null);
  const authChange = useCallback((_authenticated: boolean) => {}, []);
  const {
    expired: signInExpired,
    observe: observeSignIn,
    dismiss: dismissSignInExpired,
  } = useSignInExpired();
  const sessionChange = useCallback(
    (next: BrowserSession) => {
      const ranOut = observeSignIn(next);
      if (next.checkingAuthority) {
        expiredDraft.current = null;
        live.current.version++;
        advanceResultEpoch();
        setAuthorityPending(true);
        setByokConnections({ boundary: '', loaded: false, ids: [] });
        setInsufficientBalance(false);
        setInsufficientBalanceOffer(null);
        setJob(null);
        setBusy(false);
        return;
      }
      setAuthorityPending(false);
      const owner = lastOwner.current;
      if (wasAuthenticated.current && !next.authenticated) {
        clearSignInHandoff();
        clearPlaygroundPrefill();
        signedOutEdited.current = false;
        expiredDraft.current = ranOut && owner ? { draft: draftRef.current, owner } : null;
      } else if (next.authenticated) {
        signedOutEdited.current = false;
        expiredDraft.current = null;
      }
      wasAuthenticated.current = next.authenticated;
      lastOwner.current = draftOwner(next);
      const seed = welcomeDraft.current;
      welcomeDraft.current = null;
      const opened = openedDraft.current;
      const current = draftRef.current;
      const entered = opened ? enteredValues(current, opened) : { input: {} };
      early.current = opened && { linkedRouteId: opened.routeId, entered };
      if (!next.unavailable) openedDraft.current = null;
      setSessionResolved(true);
      const nextBoundary = JSON.stringify([
        next.authenticated,
        next.workspaceId,
        next.recoveryScope,
        [...(next.scopes ?? [])].sort(),
      ]);
      if (nextBoundary !== live.current.boundary) {
        live.current.version++;
        advanceResultEpoch();
        // Somebody may be typing while the page finds the account, so the form stays in place then.
        if (!opened) setControlsRevision((revision) => revision + 1);
        const seedStays =
          next.authenticated &&
          seed?.operation === current.operation &&
          seed.input.prompt === current.input.prompt;
        const fresh = withEntered(
          seedStays
            ? seed
            : initialPlaygroundRequest(
                model,
                routes,
                current.routeId,
                current.operation,
                singleRegion(current),
              ),
          entered,
        );
        draftRef.current = fresh;
        setDraft(fresh);
        pendingRouteSwitch.current = null;
        setJob(null);
        setMobilePane('input');
        setJson('');
        setJsonDirty(false);
        setError('');
        setNotice('');
        setResultError('');
        setNewAttempt(null);
        setByokConnections({ boundary: '', loaded: false, ids: [] });
        setInsufficientBalance(false);
        setInsufficientBalanceOffer(null);
        setReplacedText(null);
      }
      setSession(next);
    },
    [advanceResultEpoch, model, observeSignIn, routes],
  );

  const hasSessionByokList = Array.isArray(session.byokDeploymentIds);
  const canReadConnections = Boolean(
    !hasSessionByokList &&
    !authorityPending &&
    session.authenticated &&
    context?.scopes.includes('connections:write'),
  );
  useEffect(() => {
    if (!canReadConnections || !context) {
      setByokConnections({ boundary: '', loaded: false, ids: [] });
      return;
    }
    const controller = new AbortController();
    const expectedBoundary = boundary;
    void fetch('/api/connections', {
      cache: 'no-store',
      signal: controller.signal,
      headers: authorityHeaders(context),
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = await response.json();
        const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
        return list
          .map((item: { deployment_id?: unknown; deploymentId?: unknown }) =>
            typeof item?.deployment_id === 'string'
              ? item.deployment_id
              : typeof item?.deploymentId === 'string'
                ? item.deploymentId
                : '',
          )
          .filter(Boolean);
      })
      .then((ids) => {
        if (!controller.signal.aborted && live.current.boundary === expectedBoundary) {
          setByokConnections(
            ids
              ? { boundary: expectedBoundary, loaded: true, ids }
              : { boundary: expectedBoundary, loaded: false, ids: [] },
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && live.current.boundary === expectedBoundary) {
          setByokConnections({ boundary: expectedBoundary, loaded: false, ids: [] });
        }
      });
    return () => controller.abort();
  }, [canReadConnections, boundary, context?.workspaceId, context?.recoveryScope]);

  const draftStartedTracked = useRef(false);

  function update(next: GenerateInput, restoreOperationDraft = false) {
    setHasInteracted(true);
    if (!draftStartedTracked.current) {
      draftStartedTracked.current = true;
      trackClientEvent('playground_draft_started', {
        model_id: next.modelId,
        operation: next.operation,
        signed_in: session.authenticated,
      });
    }
    if (!session.authenticated && !authorityPending) signedOutEdited.current = true;
    if (
      next.operation !== draft.operation ||
      next.routeId !== draft.routeId ||
      singleRegion(next) !== singleRegion(draft)
    )
      selectionEdited.current = true;
    if (next.operation !== draft.operation && !restoreOperationDraft)
      explicitOperation.current = { boundary, request: next };
    pendingRouteSwitch.current = null;
    setPendingSiblingConflict(null);
    live.current.version++;
    setBusy(false);
    draftRef.current = next;
    setDraft(next);
    setError('');
    dismissSignInExpired();
    setNotice('');
    setInsufficientBalance(false);
    setInsufficientBalanceOffer(null);
  }
  function setCap(usd: string) {
    const { maxCostMicros: _, ...rest } = draftRef.current;
    update(usd ? { ...rest, maxCostMicros: Math.round(Number(usd) * 1_000_000) } : rest);
  }
  /** Keeps what somebody entered while the draft was loading, and offers the text it replaces. */
  function keepEntered(loaded: GenerateInput, entered: EnteredValues): GenerateInput {
    const kept = withEntered(loaded, entered);
    const replaced = writtenText(loaded, kept);
    if (Object.keys(replaced).length > 0)
      setReplacedText({
        revision: controlsRevision,
        operation: loaded.operation,
        text: replaced,
      });
    return kept;
  }
  function buildRequest() {
    if (jsonDirty) throw new Error('Apply or discard your JSON edits before continuing.');
    if (!controlsValid)
      throw new Error('Apply or discard the structured field edits before continuing.');
    return validatePlaygroundRequest(draft, catalog, model.id);
  }

  function buildExportRequest() {
    const request = buildRequest();
    if (
      !context?.scopes.includes('read') &&
      (request.previousJobId ||
        collectGenerationAssets(request.input).some(
          ({ asset }) => !!asset.assetKey || (!!asset.url && isSensitiveMediaUrl(asset.url)),
        ))
    ) {
      throw new Error(
        'Sign in with workspace read access to copy a request with private references.',
      );
    }
    return request;
  }

  useEffect(() => {
    // Model-only keys cannot be attributed to an authorized identity. Never import them.
    try {
      retireLegacyPlaygroundStorage(sessionStorage);
      retireLegacyPlaygroundStorage(localStorage);
    } catch {
      /* Storage is optional until submission. */
    }
  }, []);

  useEffect(() => {
    const activeDraft = draftRef.current;
    const first = context && early.current;
    if (first) early.current = null;
    const linkedRouteId = first ? first.linkedRouteId : activeDraft.routeId;
    setError('');
    setJsonDirty(false);
    if (!first) setControlsValid(true);
    setLoadedKey(null);
    const explicit =
      explicitOperation.current?.boundary === boundary &&
      explicitOperation.current.request.operation === activeDraft.operation
        ? explicitOperation.current.request
        : null;
    explicitOperation.current = null;
    let next: GenerateInput | null = explicit;
    let restoredNotice = '';
    if (context && !explicit) {
      try {
        const freeOfferHandoff = consumeFreeOfferHandoff(
          context,
          isPlaygroundDraft,
          initialRouteId,
          sessionStorage,
        );
        if (freeOfferHandoff) {
          next = freeOfferHandoff.draft;
          restoredNotice = freeOfferHandoff.notice;
          writeRecovery(sessionStorage, context, 'lineage', []);
        } else {
          const sample = takeSample(activeDraft, linkedRouteId);
          const handoff = sample
            ? null
            : consumeSignInHandoff(model.id, activeDraft.operation, draftOwner(session));
          const prefill =
            sample ??
            (!handoff
              ? consumePlaygroundPrefill(model.id, activeDraft.operation, undefined, linkedRouteId)
              : null);
          // A gallery link edits only the prompt. Restore the scoped draft before
          // applying it, then resolve any explicit route or region below. Complete
          // presets still start from defaults, as do unrelated or missing drafts.
          let backupDraft: GenerateInput | null = null;
          if (!handoff && !prefill?.settings) {
            try {
              backupDraft = readDraftBackup(localStorage, context, isPlaygroundDraft);
            } catch {
              // Optional backup; never blocks recovery when localStorage is restricted.
            }
          }
          const recovered =
            !handoff && !prefill?.settings
              ? (readRecovery(sessionStorage, context, 'draft', isPlaygroundDraft) ?? backupDraft)
              : null;
          const matching =
            recovered?.modelId === model.id && recovered.operation === activeDraft.operation
              ? recovered
              : null;
          const base = matching ?? activeDraft;
          const rawSaved =
            handoff ??
            (prefill ? { ...base, input: { ...base.input, ...prefillInput(prefill) } } : matching);
          if (
            rawSaved &&
            rawSaved.modelId === model.id &&
            rawSaved.operation === activeDraft.operation
          ) {
            let saved = rawSaved;
            if (rawSaved.routeId) {
              const resolvedSaved = resolveCatalogRoute(catalog, rawSaved.routeId);
              if (resolvedSaved?.alias) {
                if (
                  resolvedSaved.alias.operation &&
                  resolvedSaved.alias.operation !== rawSaved.operation
                ) {
                  const { routeId: _invalidAliasRoute, ...withoutRoute } = rawSaved;
                  saved = withoutRoute;
                } else {
                  saved = { ...rawSaved, routeId: resolvedSaved.route.id };
                }
              }
            }
            next = saved;
            const selectedRoutes = routes.filter(
              (route) =>
                route.operations.includes(saved.operation) &&
                (!initialRouteId || route.id === initialRouteId) &&
                (!initialRegion || regionOf(route) === initialRegion),
            );
            const savedFiltersConflict = !selectedRoutes.some((route) => {
              const deployment = catalog.deployments.find((item) => item.id === route.deploymentId);
              return (
                deployment &&
                (!saved.routing?.providerIds ||
                  saved.routing.providerIds.includes(deployment.providerId)) &&
                (!saved.routing?.deploymentIds ||
                  saved.routing.deploymentIds.includes(deployment.id)) &&
                (!saved.routing?.endpointRegions ||
                  saved.routing.endpointRegions.includes(deployment.endpointRegion))
              );
            });
            const selectionChanged = initialRouteId
              ? saved.routeId !== initialRouteId || savedFiltersConflict
              : initialRegion &&
                (saved.routeId || singleRegion(saved) !== initialRegion || savedFiltersConflict);
            if (!selectionEdited.current && selectionChanged) {
              const { routeId: _savedRouteId, ...rest } = saved;
              const {
                endpointRegions: _savedRegions,
                providerIds: _savedProviders,
                deploymentIds: _savedDeployments,
                ...routing
              } = saved.routing ?? {};
              next = {
                ...rest,
                ...(initialRouteId ? { routeId: initialRouteId } : {}),
                routing: {
                  ...routing,
                  fallback: false,
                  ...(initialRegion ? { endpointRegions: [initialRegion] } : {}),
                },
              };
            }
            restoredNotice = handoff
              ? 'Your Playground draft was restored after sign-in. Review settings before generating.'
              : prefill?.source === 'reverse-video-preview'
                ? '2 free preview frames ready on Kling Image 4 (Official Kling AI) — select Generate free below to test a still keyframe at $0. Full video generation uses credit or an MCP agent.'
                : prefill
                  ? `Your ${prefill.script ? 'script' : 'prompt'} was loaded into the draft. Review settings before generating.`
                  : 'Your private draft was restored for this identity, workspace and operation. Nothing has been submitted.';
          }
        }
      } catch {
        setStorageReady(false);
      }
    }
    setPendingSiblingConflict(null);
    const switched =
      pendingRouteSwitch.current?.operation === activeDraft.operation
        ? pendingRouteSwitch.current
        : null;
    pendingRouteSwitch.current = null;
    if (switched) {
      // Never relax an explicit cap when restoring a different operation's draft.
      const restored = next ?? activeDraft;
      const baseDraft =
        activeDraft.maxCostMicros === undefined
          ? restored
          : {
              ...restored,
              maxCostMicros: Math.min(
                activeDraft.maxCostMicros,
                restored.maxCostMicros ?? activeDraft.maxCostMicros,
              ),
            };
      const switchedRoute = switched.routeId
        ? routes.find((entry) => entry.id === switched.routeId)
        : undefined;
      if (
        switchedRoute &&
        siblingRouteRoutingConflict(model, switchedRoute, catalog.deployments, baseDraft)
      ) {
        const switchedLabel =
          switched.label ?? routeIdentity(catalog, switchedRoute, switched.operation, routes).label;
        next = baseDraft;
        setPendingSiblingConflict({
          routeId: switchedRoute.id,
          label: switchedLabel,
          operation: switched.operation,
        });
        setNotice(
          `Your saved ${names[switched.operation]} draft restricts routing in a way that excludes ${switchedLabel}. Choose whether to switch to ${switchedLabel} or keep your saved routing filters.`,
        );
      } else {
        const { routeId: _restoredRouteId, ...withoutRoute } = baseDraft;
        next = {
          ...withoutRoute,
          ...(switched.routeId ? { routeId: switched.routeId } : {}),
          routing: { ...withoutRoute.routing, fallback: false },
        };
        setNotice(
          switched.notice
            ? restoredNotice
              ? `${switched.notice} ${restoredNotice}`
              : switched.notice
            : restoredNotice,
        );
      }
    } else if (!explicit) {
      setNotice(restoredNotice);
    }
    setLineage(context ? (readRecovery(sessionStorage, context, 'lineage', isLineage) ?? []) : []);
    if (next) {
      if (first) next = keepEntered(next, first.entered);
      draftRef.current = next;
      setDraft(next);
      setJson(JSON.stringify(next, null, 2));
    } else {
      setJson(JSON.stringify(activeDraft, null, 2));
    }
    setLoadedKey(contextKey);
    // Scope/operation changes intentionally reload one namespace. Input edits do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundary, contextKey]);

  const mountedRef = useRef(true);
  const lastPersistedContextKeyRef = useRef<string | null>(null);
  const pendingDraftPersistRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    flush: () => void;
    cancel: () => void;
  } | null>(null);
  const pendingHandoffPersistRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    flush: () => void;
    cancel: () => void;
  } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const flushAll = () => {
      pendingDraftPersistRef.current?.flush();
      pendingHandoffPersistRef.current?.flush();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushAll();
    };
    window.addEventListener('pagehide', flushAll);
    window.addEventListener('beforeunload', flushAll);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', flushAll);
      window.removeEventListener('beforeunload', flushAll);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushAll();
    };
  }, []);

  // Flush any pending draft write for the previous scope/operation before switching namespaces.
  useEffect(() => {
    return () => {
      pendingDraftPersistRef.current?.flush();
      lastPersistedContextKeyRef.current = null;
    };
  }, [boundary, contextKey]);

  useEffect(() => {
    if (!context || loadedKey !== contextKey) return;
    const persistNow = () => {
      try {
        const ok = writeRecovery(sessionStorage, context, 'draft', draft);
        if (mountedRef.current) setStorageReady(ok);
      } catch {
        if (mountedRef.current) setStorageReady(false);
      }
      try {
        if (draft.input.prompt?.trim() || draft.input.script?.trim()) {
          writeDraftBackup(localStorage, context, draft);
        } else {
          clearDraftBackup(localStorage, context);
        }
      } catch {
        // Optional localStorage backup; never blocks generation when restricted.
      }
    };
    pendingDraftPersistRef.current?.cancel();
    // Write once synchronously right after a namespace finishes loading so reloads and tests
    // immediately observe the loaded draft, then debounce subsequent keystroke edits.
    if (lastPersistedContextKeyRef.current !== contextKey) {
      lastPersistedContextKeyRef.current = contextKey;
      persistNow();
      return;
    }
    let active = true;
    const entry = {
      timer: null as ReturnType<typeof setTimeout> | null,
      cancel() {
        active = false;
        if (entry.timer !== null) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        if (pendingDraftPersistRef.current === entry) {
          pendingDraftPersistRef.current = null;
        }
      },
      flush() {
        if (!active) return;
        entry.cancel();
        persistNow();
      },
    };
    entry.timer = setTimeout(() => entry.flush(), 200);
    pendingDraftPersistRef.current = entry;
  }, [draft, contextKey, loadedKey]);

  useEffect(() => {
    if (!sessionResolved || session.authenticated || authorityPending) return;
    const current = draftRef.current;
    const first = early.current;
    early.current = null;
    if (current.modelId !== model.id) return;
    const linkedRouteId = first ? first.linkedRouteId : current.routeId;
    const prefill =
      takeSample(current, linkedRouteId) ??
      consumePlaygroundPrefill(model.id, current.operation, undefined, linkedRouteId);
    if (!prefill) return;
    let updated: GenerateInput = {
      ...current,
      input: { ...current.input, ...prefillInput(prefill) },
    };
    if (first) updated = keepEntered(updated, first.entered);
    signedOutEdited.current = true;
    draftRef.current = updated;
    setDraft(updated);
    setJson(JSON.stringify(updated, null, 2));
    setNotice(
      prefill.source === 'reverse-video-preview'
        ? 'Preview frame prompt loaded for Kling Image 4 (Official Kling AI). Sign up free with Google or GitHub for 2 free preview frames at $0.'
        : `${prefill.script ? 'Script' : 'Prompt'} loaded into the draft. Sign in to generate.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionResolved, session.authenticated, authorityPending, model.id, draft.operation]);

  useEffect(() => {
    if (!sessionResolved || session.authenticated || authorityPending || !signedOutEdited.current) {
      pendingHandoffPersistRef.current?.cancel();
      return;
    }
    pendingHandoffPersistRef.current?.cancel();
    let active = true;
    const entry = {
      timer: null as ReturnType<typeof setTimeout> | null,
      cancel() {
        active = false;
        if (entry.timer !== null) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        if (pendingHandoffPersistRef.current === entry) {
          pendingHandoffPersistRef.current = null;
        }
      },
      flush() {
        if (!active) return;
        entry.cancel();
        writeSignInHandoff(draft);
      },
    };
    entry.timer = setTimeout(() => entry.flush(), 200);
    pendingHandoffPersistRef.current = entry;
  }, [draft, sessionResolved, session.authenticated, authorityPending]);

  useEffect(() => {
    if (authorityPending || !context || !context.scopes.includes('read')) return;
    const prior = readRecovery(sessionStorage, context, 'last-result', isResultReceipt);
    const legacy = !prior && readRecovery(sessionStorage, context, 'job', isJobReceipt);
    const saved =
      prior ??
      (legacy ? { id: legacy.id, modelId: context.modelId, operation: context.operation } : null);
    if (!saved) return;
    const abort = new AbortController();
    const epoch = resultEpoch.current;
    void getJob(context, saved, abort.signal)
      .then((next) => {
        if (
          !abort.signal.aborted &&
          boundary === live.current.boundary &&
          epoch === resultEpoch.current
        )
          setJob(next);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [resultKey, authorityPending]);

  async function refreshJob(current: Job): Promise<Job | null> {
    if (!context?.scopes.includes('read')) return null;
    const epoch = resultEpoch.current;
    const next = await getJob(context, resultReceipt(current));
    if (boundary !== live.current.boundary || epoch !== resultEpoch.current) return null;
    setJob((previous) =>
      previous?.id === next.id && Date.parse(previous.updatedAt) <= Date.parse(next.updatedAt)
        ? next
        : previous,
    );
    return next;
  }

  const runJobRefresh = async (
    targetJob: Job,
    options?: { silent?: boolean },
  ): Promise<Job | null> => {
    if (!context?.scopes.includes('read')) return null;
    const expectedBoundary = boundary;
    const epoch = resultEpoch.current;
    if (!options?.silent) {
      setResultError('');
      autoRefreshFailedJobRef.current = null;
    }
    let entry = refreshInFlightRef.current;
    if (
      !entry ||
      !shouldReuseInFlightRefresh(entry, {
        jobId: targetJob.id,
        epoch,
        boundary: expectedBoundary,
      })
    ) {
      setRefreshingJob(true);
      const rawPromise = refreshJob(targetJob);
      entry = { jobId: targetJob.id, epoch, boundary: expectedBoundary, promise: rawPromise };
      refreshInFlightRef.current = entry;
      const currentEntry = entry;
      void rawPromise
        .catch(() => {})
        .finally(() => {
          if (refreshInFlightRef.current === currentEntry) {
            refreshInFlightRef.current = null;
            if (expectedBoundary === live.current.boundary && epoch === resultEpoch.current) {
              setRefreshingJob(false);
            }
          }
        });
    }
    try {
      const next = await entry.promise;
      if (next) autoRefreshFailedJobRef.current = null;
      return next;
    } catch (cause) {
      if (options?.silent) {
        autoRefreshFailedJobRef.current = targetJob.id;
      } else if (expectedBoundary === live.current.boundary && epoch === resultEpoch.current) {
        setResultError(cause instanceof Error ? cause.message : 'Could not refresh job.');
      }
      return null;
    }
  };

  const runJobRefreshRef = useRef(runJobRefresh);
  runJobRefreshRef.current = runJobRefresh;

  useEffect(() => {
    autoRefreshFailedJobRef.current = null;
    if (
      !job ||
      !shouldReuseInFlightRefresh(refreshInFlightRef.current, {
        jobId: job.id,
        epoch: resultEpoch.current,
        boundary,
      })
    ) {
      setRefreshingJob(false);
    }
  }, [job?.id, boundary]);

  useEffect(() => {
    if (authorityPending || !context?.scopes.includes('read')) return;
    const maybeRefreshExpiredMedia = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const currentJob = jobRef.current;
      if (
        !currentJob ||
        !canRefreshJobMedia(currentJob) ||
        !jobHasExpiringOutputs(currentJob) ||
        autoRefreshFailedJobRef.current === currentJob.id
      ) {
        return;
      }
      void runJobRefreshRef.current(currentJob, { silent: true });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') maybeRefreshExpiredMedia();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', maybeRefreshExpiredMedia);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', maybeRefreshExpiredMedia);
    };
  }, [authorityPending, boundary]);

  useEffect(() => {
    if (
      authorityPending ||
      !context?.scopes.includes('read') ||
      !job ||
      ['failed', 'cancelled', 'submission-unknown'].includes(job.status) ||
      (job.status === 'succeeded' &&
        ['available', 'expired', 'failed', 'unverified'].includes(
          job.deliveryStatus ?? 'unverified',
        ))
    )
      return;
    const timer = setInterval(() => {
      void refreshJob(job).catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [job?.id, job?.status, job?.deliveryStatus, resultKey, authorityPending]);

  const [promptFocusNonce, setPromptFocusNonce] = useState(0);

  useEffect(() => {
    if (promptFocusNonce === 0) return;
    const field = document.querySelector<HTMLTextAreaElement>(
      '#playground-input-form textarea[name="prompt"]',
    );
    if (field) {
      field.focus({ preventScroll: true });
      field.scrollIntoView({ block: 'nearest' });
      return;
    }
    const input = document.getElementById('playground-input');
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'start' });
  }, [promptFocusNonce]);

  const [inputReveal, setInputReveal] = useState<{ focus: boolean }>();
  useEffect(() => {
    // After the commit: a form that is still hidden behind the result can't get focus or scroll.
    if (!inputReveal) return;
    const input = document.getElementById('playground-input');
    if (inputReveal.focus) input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'start' });
  }, [inputReveal]);

  const [resultFocusNonce, setResultFocusNonce] = useState(0);
  useEffect(() => {
    // Wide screens show the result beside the form, so nothing has to move there.
    if (resultFocusNonce === 0 || !isNarrowScreen()) return;
    const result = document.getElementById('playground-result');
    result?.focus({ preventScroll: true });
    result?.scrollIntoView({ block: 'start' });
  }, [resultFocusNonce]);

  useEffect(() => {
    if (!transferredDraft || authorityPending || !context) return;
    onDraftTransferConsumed?.();
    if (transferredDraft.boundary !== boundary || transferredDraft.draft.modelId !== model.id)
      return;
    const next = transferredDraft.draft;
    const target = recoveryContext(session, model.id, next.operation);
    if (target) writeRecovery(sessionStorage, target, 'lineage', transferredDraft.lineage);
    setLineage(transferredDraft.lineage);
    if (transferredDraft.assetPreviews) {
      setAssetPreviews((current) => ({ ...current, ...transferredDraft.assetPreviews }));
    }
    setMode('form');
    setJson(JSON.stringify(next, null, 2));
    setJsonDirty(false);
    setControlsRevision((revision) => revision + 1);
    setControlsValid(true);
    update(next);
    setNotice(
      transferredDraft.notice ??
        'Private output attached to this draft. Review settings before generating.',
    );
    if (transferredDraft.focusPrompt) {
      setMobilePane('input');
      setPromptFocusNonce((nonce) => nonce + 1);
    } else if (isNarrowScreen()) {
      setInputReveal({ focus: true });
    }
  }, [transferredDraft, resultKey, authorityPending]);

  const [receiptJournalRevision, setReceiptJournalRevision] = useState(0);
  const bumpReceiptJournalRevision = () => {
    if (mountedRef.current) setReceiptJournalRevision((rev) => rev + 1);
  };
  const { submissionReceipts, hasResultSubmission } = useMemo(() => {
    let receipts: ReturnType<typeof readSubmissionReceipts> = [];
    let hasResult = false;
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (context && loadedKey === contextKey) {
          receipts = readSubmissionReceipts(sessionStorage, context);
        }
        if (job) {
          const resultContext = recoveryContext(session, job.input.modelId, job.input.operation);
          if (resultContext)
            hasResult = !!findSubmissionForJob(sessionStorage, resultContext, job.id);
        }
      }
    } catch {
      // Generation still checks that its key survives a private storage write.
    }
    return { submissionReceipts: receipts, hasResultSubmission: hasResult };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey, loadedKey, job?.id, busy, receiptJournalRevision]);
  const savedSubmission = useMemo(() => {
    if (!submissionReceipts.length) return undefined;
    return matchSubmissionReceipt(
      submissionReceipts,
      equivalentRequestFingerprints(validRequest ?? draft, catalog),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submissionReceipts, fingerprint, catalog]);
  const pendingAttempt =
    newAttempt?.fingerprint === fingerprint &&
    (!savedSubmission || newAttempt.jobId === savedSubmission.jobId)
      ? newAttempt
      : null;
  const canRecoverSubmission =
    !authorityPending &&
    !!context?.scopes.includes('read') &&
    !!validRequest &&
    !jsonDirty &&
    controlsValid &&
    !!savedSubmission &&
    !savedSubmission.rejected &&
    !pendingAttempt;
  const submissionLabel = canRecoverSubmission
    ? 'Recover same request'
    : pendingAttempt || (savedSubmission?.rejected && savedSubmission.attemptAfter)
      ? 'Generate new attempt'
      : 'Generate';

  useEffect(() => {
    if (newAttempt && (newAttempt.fingerprint !== fingerprint || jsonDirty || !controlsValid))
      setNewAttempt(null);
  }, [fingerprint, jsonDirty, controlsValid, newAttempt]);

  async function submitGeneration() {
    pendingDraftPersistRef.current?.flush();
    let data: GenerateInput;
    try {
      data = buildRequest();
    } catch (cause) {
      setError((cause as Error).message);
      return;
    }
    if (!canRecoverSubmission && !canGenerate) return;
    const snapshot = { ...live.current };
    const requestHash = requestFingerprint(data);
    setBusy(true);
    setError('');
    setReplacedText(null);
    setInsufficientBalance(false);
    setInsufficientBalanceOffer(null);
    let submissionSent = false;
    try {
      if (!context) return;
      const checked = await fetch('/api/session', { cache: 'no-store' });
      if (!checked.ok)
        throw new Error('Your session could not be verified. Reconnect to continue.');
      const sessionBody = await checked.json();
      const fresh = (sessionBody.data ?? sessionBody) as BrowserSession;
      const freshContext = recoveryContext(fresh, model.id, data.operation);
      if (!freshContext || recoveryKey(freshContext, 'draft') !== contextKey) {
        sessionChange(fresh);
        return;
      }
      if (snapshot.version !== live.current.version) return;
      const epoch = advanceResultEpoch();
      const requestFingerprints = equivalentRequestFingerprints(data, catalog);
      const existing = findSubmission(sessionStorage, context, requestFingerprints);
      const recover = !!existing && !existing.rejected && !pendingAttempt;
      if (!recover && (!canGenerate || canRecoverSubmission)) return;
      if (
        pendingAttempt &&
        findSubmission(sessionStorage, context, pendingAttempt.sourceFingerprint)?.jobId !==
          pendingAttempt.jobId
      )
        throw new Error('Recover the latest submission before starting another attempt.');
      const receipt = recover
        ? existing
        : prepareSubmission(
            sessionStorage,
            context,
            data,
            undefined,
            existing ? pendingAttempt?.jobId : undefined,
            catalog,
          );
      if (!recover) bumpReceiptJournalRevision();
      const path = recover
        ? receipt.jobId
          ? `/api/generations/${encodeURIComponent(receipt.jobId)}`
          : '/api/generations/lookup'
        : '/api/generations';
      submissionSent = !recover;
      const response = await fetch(path, {
        cache: 'no-store',
        method: recover ? 'GET' : 'POST',
        headers: {
          ...authorityHeaders(context),
          ...(!recover ? { 'content-type': 'application/json' } : {}),
          ...(!receipt.jobId ? { 'idempotency-key': receipt.key } : {}),
        },
        ...(!recover ? { body: requestHash } : {}),
      });
      const body = await response.json();
      if (!response.ok) {
        const rejectionKey = `${response.status}:${body.error?.code}`;
        if (!recover && rejectionKey === '402:insufficient_balance') {
          if (snapshot.version === live.current.version) {
            setInsufficientBalance(true);
            setInsufficientBalanceOffer(parsePlaygroundFreeOffer(body.error?.freeOffer, catalog));
          }
          notifyHeaderBalanceChanged();
        }
        if (
          !recover &&
          admissionRejections.has(rejectionKey) &&
          recordSubmissionRejection(sessionStorage, context, receipt)
        ) {
          bumpReceiptJournalRevision();
          submissionSent = false;
          if (snapshot.version === live.current.version) {
            setNewAttempt(null);
          }
          throw new Error(
            pageError(response, `${message(body)} Review settings and try generating again.`),
          );
        }
        throw new Error(pageError(response, message(body)));
      }
      if (!recover) notifyHeaderBalanceChanged();
      const next = checkJob(body, context, {
        id: receipt.jobId,
        modelId: data.modelId,
        operation: data.operation,
      });
      const saved = recordSubmissionJob(sessionStorage, context, receipt, next.id);
      bumpReceiptJournalRevision();
      writeRecovery(sessionStorage, context, 'job', { id: next.id, fingerprint: requestHash });
      if (snapshot.boundary === live.current.boundary && epoch === resultEpoch.current) {
        writeRecovery(sessionStorage, context, 'last-result', resultReceipt(next));
        setJob(next);
        setResultView('preview');
        setResultTab('output');
        setResultError(
          saved ? '' : 'Tab storage could not save the receipt. Keep this job ID to recover it.',
        );
        if (snapshot.version === live.current.version) {
          setNewAttempt(null);
          setNotice(recover ? 'Recovered the existing request.' : '');
          // A half-typed size changes no request yet, but its visitor is still at the form.
          if (controlsValidNow.current || !controlsValid) {
            setMobilePane('result');
            setResultFocusNonce((nonce) => nonce + 1);
          }
        }
      }
    } catch (cause) {
      if (snapshot.version === live.current.version)
        setError(
          `${cause instanceof Error ? cause.message : 'Request failed.'}${submissionSent ? ' Your submission key is saved. Use Recover same request to look up its status.' : ''}`,
        );
    } finally {
      if (snapshot.version === live.current.version) setBusy(false);
    }
  }
  useEffect(() => {
    setBusy(false);
  }, [boundary, fingerprint]);

  function applyResultDraft(
    next: GenerateInput,
    nextLineage: ReuseLineage[],
    note: string,
    extraPreviews?: AssetPreviewMap,
  ) {
    const mergedPreviews = extraPreviews ? { ...assetPreviews, ...extraPreviews } : assetPreviews;
    if (extraPreviews) {
      setAssetPreviews(mergedPreviews);
    }
    if (next.modelId !== model.id) {
      transferredPreviewsRef.current = true;
      onModelDraft?.({
        draft: next,
        lineage: nextLineage,
        boundary,
        ...(Object.keys(mergedPreviews).length ? { assetPreviews: mergedPreviews } : {}),
      });
      return;
    }
    const target = recoveryContext(session, model.id, next.operation);
    if (target) writeRecovery(sessionStorage, target, 'lineage', nextLineage);
    setLineage(nextLineage);
    setMode('form');
    setJsonDirty(false);
    setControlsRevision((revision) => revision + 1);
    setControlsValid(true);
    setNewAttempt(null);
    update(next);
    setNotice(note);
    setInputReveal({ focus: true });
  }

  function copyResultSettings(current: Job, startNew: boolean) {
    setResultError('');
    try {
      const next = validatePlaygroundRequest(current.input, catalog, current.input.modelId);
      const target = recoveryContext(session, next.modelId, next.operation);
      if (!target) throw new Error('Reconnect your authorized workspace to restore settings.');
      const nextFingerprint = requestFingerprint(next);
      let attempt: typeof newAttempt = null;
      if (startNew) {
        // Admission freezes external references and narrows routing. The returned snapshot can
        // differ from the original browser body, whose submission still guards the new attempt.
        const source = findSubmissionForJob(sessionStorage, target, current.id);
        const matchingDraft = findSubmission(
          sessionStorage,
          target,
          equivalentRequestFingerprints(next, catalog),
        );
        if (
          !isTerminal(current) ||
          !source ||
          findSubmission(sessionStorage, target, source.fingerprint)?.jobId !== current.id ||
          (matchingDraft && matchingDraft.jobId !== current.id)
        )
          throw new Error(
            'Recover the latest completed submission before preparing another attempt.',
          );
        attempt = {
          jobId: current.id,
          fingerprint: nextFingerprint,
          sourceFingerprint: source.fingerprint,
        };
      }
      const matchingLineage = readRecovery(sessionStorage, target, 'lineage', isLineage) ?? [];
      applyResultDraft(
        next,
        matchingLineage,
        startNew
          ? 'New attempt prepared. Review settings before approving another charge.'
          : 'Job settings copied to this draft. Review settings before generating.',
      );
      if (attempt) setNewAttempt(attempt);
    } catch (cause) {
      setResultError((cause as Error).message);
    }
  }

  function applyJson() {
    try {
      const next = validatePlaygroundRequest(JSON.parse(json), catalog, model.id);
      update(next);
      setJson(JSON.stringify(next, null, 2));
      setJsonDirty(false);
      setControlsValid(true);
      setNotice('Settings applied. Nothing has been submitted.');
    } catch (cause) {
      setError(
        `JSON was not applied. ${cause instanceof Error ? cause.message : 'Check its syntax.'} Your previous form is preserved.`,
      );
    }
  }
  const operationRoutes = routes.filter((route) => route.operations.includes(draft.operation));
  const regions = [
    ...new Set(operationRoutes.map(regionOf).filter((region): region is string => !!region)),
  ];
  const disclosedRegions = regions
    .filter(isDisclosedRegion)
    .sort((left, right) =>
      (formatDisclosedRegion(left) ?? left).localeCompare(formatDisclosedRegion(right) ?? right),
    );
  const pinnedRegion = draft.routeId
    ? regionOf(routes.find((route) => route.id === draft.routeId))
    : undefined;
  const requestedRegion = singleRegion(draft);
  const selectedRegion =
    requestedRegion && regions.includes(requestedRegion) ? requestedRegion : undefined;
  const selectionHref = playgroundHref(model.id, draft.routeId, draft.operation, selectedRegion);
  const loginHref = buildLoginHref({ returnTo: selectionHref });
  const hasSignedOutDraft = Boolean(sanitizeSignedOutDraft(draft));
  const keepDraftForSignIn = () => {
    pendingHandoffPersistRef.current?.cancel();
    if (authorityPending) return;
    const owner = draftOwner(session);
    const expired = expiredDraft.current;
    if (session.authenticated) {
      if (owner) writeSignInHandoff(draft, owner);
    } else if (expired && !(signedOutEdited.current && hasSignedOutDraft))
      writeSignInHandoff(expired.draft, expired.owner);
    else if (signedOutEdited.current || hasSignedOutDraft) writeSignInHandoff(draft);
  };
  const trackSignInClick = (source: PlaygroundSignInSource) => {
    trackClientEvent('playground_signin_clicked', {
      model_id: model.id,
      operation: draft.operation,
      has_draft: hasSignedOutDraft,
      source,
    });
  };
  useEffect(() => {
    // Let the sample consumer validate the one-time guide fragment against the
    // resolved workspace before normalizing the URL to the public selection.
    if (!sessionResolved || authorityPending || loadedKey !== contextKey) return;
    if (window.location.pathname + window.location.search !== selectionHref) {
      window.history.replaceState(null, '', selectionHref);
      notifyPlaygroundLocationChanged();
    }
  }, [selectionHref, sessionResolved, authorityPending, loadedKey, contextKey]);
  const byokIds = hasSessionByokList
    ? session.byokDeploymentIds!
    : byokConnections.boundary === boundary
      ? byokConnections.ids
      : [];
  const byokKnown =
    hasSessionByokList || (byokConnections.loaded && byokConnections.boundary === boundary);
  const pinnedRoute = draft.routeId
    ? routes.find((route) => route.id === draft.routeId)
    : undefined;
  const hasByokForModel = byokIds.some((deploymentId) =>
    routes.some((route) => route.deploymentId === deploymentId),
  );
  const hasByokForSelection = pinnedRoute
    ? byokIds.includes(pinnedRoute.deploymentId)
    : hasByokForModel;
  const missingByokConnection = byokKnown && draft.billing === 'byok' && !hasByokForSelection;
  const canGenerateWithoutByokInventory = Boolean(
    !authorityPending &&
    session.authenticated &&
    context?.scopes.includes('generate') &&
    !byokKnown,
  );
  const showBillingSelector =
    hasByokForModel || canGenerateWithoutByokInventory || draft.billing === 'byok';
  const showCap = !draft.routeId || draft.maxCostMicros !== undefined;

  const verifiedAvailableMicros =
    !authorityPending &&
    !headerSession.checkingAuthority &&
    context?.scopes.includes('read') &&
    headerSession.session?.authenticated &&
    headerSession.session.workspaceId === context.workspaceId &&
    headerSession.session.recoveryScope === context.recoveryScope &&
    headerSession.balanceStatus === 'ready' &&
    headerSession.balance
      ? headerSession.balance.availableMicros
      : null;
  function applyFreeOffer(offer: ResolvedPlaygroundFreeOffer) {
    if (jsonDirty) {
      setError('Apply or discard your JSON edits before switching to the free offer.');
      return;
    }
    if (!controlsValid) {
      setError('Apply or discard the structured field edits before switching to the free offer.');
      return;
    }
    const { draft: next, preservedPrompt } = buildFreeOfferDraft(offer, draftRef.current, catalog);
    const switchNotice = formatFreeOfferSwitchNotice(offer, preservedPrompt);
    trackClientEvent('playground_free_offer_clicked', {
      from_model_id: model.id,
      from_operation: draftRef.current.operation,
      to_model_id: offer.model.id,
      to_operation: offer.operation,
      to_route_id: offer.route.id,
      remaining_free_units: offer.remainingFreeUnits,
      preserved_prompt: preservedPrompt,
    });
    if (offer.model.id !== model.id) {
      onModelDraft?.({
        draft: next,
        lineage: [],
        boundary,
        notice: switchNotice,
        focusPrompt: true,
      });
      return;
    }
    const target = recoveryContext(session, model.id, next.operation);
    if (target) writeRecovery(sessionStorage, target, 'lineage', []);
    setLineage([]);
    setMode('form');
    setJson(JSON.stringify(next, null, 2));
    setJsonDirty(false);
    setControlsRevision((revision) => revision + 1);
    setControlsValid(true);
    setNewAttempt(null);
    update(next);
    setNotice(switchNotice);
    setMobilePane('input');
    setPromptFocusNonce((nonce) => nonce + 1);
  }

  const freeOfferAction = insufficientBalanceOffer
    ? {
        label: formatFreeOfferActionLabel(insufficientBalanceOffer, {
          modelId: model.id,
          operation: draft.operation,
          routeId: draft.routeId,
        }),
        modelName: insufficientBalanceOffer.model.name,
        remainingFreeUnits: insufficientBalanceOffer.remainingFreeUnits,
        href: insufficientBalanceOffer.href,
        ...(onModelDraft || insufficientBalanceOffer.model.id === model.id
          ? { onApply: () => applyFreeOffer(insufficientBalanceOffer) }
          : {}),
      }
    : undefined;

  const billingReturnTo = safeReturnToPath(selectionHref) ?? '/playground';
  const billingHref = webEditionClient.features.billing
    ? `/billing?topup=1&returnTo=${encodeURIComponent(billingReturnTo)}`
    : undefined;
  const quickTopUpClient = webEditionClient.features.billing
    ? webEditionClient.quickTopUp
    : undefined;
  const contextAuthorityRef = useRef<{ workspaceId?: string; recoveryScope?: string }>({});
  contextAuthorityRef.current = {
    workspaceId: context?.workspaceId,
    recoveryScope: context?.recoveryScope,
  };
  useEffect(() => {
    setQuickTopUpError('');
  }, [boundary, contextKey]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPageShow = () => {
      quickTopUpBusyRef.current = false;
      setQuickTopUpBusy(false);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);
  const startQuickTopUp = async () => {
    if (
      !quickTopUpClient ||
      !context?.workspaceId ||
      !context.recoveryScope ||
      quickTopUpBusyRef.current
    ) {
      return;
    }
    const targetWorkspaceId = context.workspaceId;
    const targetRecoveryScope = context.recoveryScope;
    const isSameWorkspace = () =>
      contextAuthorityRef.current.workspaceId === targetWorkspaceId &&
      contextAuthorityRef.current.recoveryScope === targetRecoveryScope;
    const minCents = quickTopUpClient.minAmountCents;
    quickTopUpBusyRef.current = true;
    setQuickTopUpBusy(true);
    setQuickTopUpError('');
    keepDraftForSignIn();
    trackClientEvent('playground_quick_topup_clicked', {
      model_id: model.id,
      operation: draft.operation,
      amount_cents: minCents,
      source: insufficientBalance ? 'insufficient_balance' : 'zero_balance',
    });
    let redirected = false;
    try {
      const result = await quickTopUpClient.startCheckout({
        workspaceId: targetWorkspaceId,
        recoveryScope: targetRecoveryScope,
        amountCents: minCents,
        returnTo: billingReturnTo,
        isCurrentWorkspace: isSameWorkspace,
      });
      if (result.redirected) {
        redirected = true;
        return;
      }
      if (!isSameWorkspace()) return;
      if (result.refreshedBalance) {
        setInsufficientBalance(false);
        setInsufficientBalanceOffer(null);
        setError('');
        setNotice(result.message ?? 'Your workspace credit was refreshed.');
        notifyHeaderBalanceChanged();
        return;
      }
      if (!result.ok) {
        setQuickTopUpError(
          result.message ??
            'Could not open Stripe Checkout directly. Use Choose other amount to open Billing.',
        );
      }
    } catch (cause) {
      if (!isSameWorkspace()) return;
      setQuickTopUpError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'Could not open Stripe Checkout directly. Use Choose other amount to open Billing.',
      );
    } finally {
      if (!redirected) {
        quickTopUpBusyRef.current = false;
        setQuickTopUpBusy(false);
      }
    }
  };
  const quickTopUpAction =
    quickTopUpClient && billingHref && context?.workspaceId && context.recoveryScope
      ? {
          label:
            quickTopUpClient.minAmountCents % 100 === 0
              ? `Pay $${quickTopUpClient.minAmountCents / 100}`
              : `Pay $${(quickTopUpClient.minAmountCents / 100).toFixed(2)}`,
          busyLabel: 'Opening Stripe…',
          busy: quickTopUpBusy,
          ...(quickTopUpError ? { error: quickTopUpError } : {}),
          onPay: () => {
            void startQuickTopUp();
          },
        }
      : undefined;
  const onChooseOtherAmount = billingHref
    ? () => {
        keepDraftForSignIn();
        trackClientEvent('playground_choose_amount_clicked', {
          model_id: model.id,
          operation: draft.operation,
          source: insufficientBalance ? 'insufficient_balance' : 'zero_balance',
        });
      }
    : undefined;
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const effectivePromotionBanner = promotionsPending
    ? (publicSignup?.offer ?? null)
    : promotionBanner;
  const activeOfferTarget = useMemo(
    () => resolveFreeOfferPlaygroundTarget(effectivePromotionBanner, catalog),
    [effectivePromotionBanner, catalog],
  );
  const remainingFreeUnits =
    promotionBanner &&
    !promotionBanner.requiresSignUp &&
    typeof promotionBanner.freeRemainingUnits === 'number'
      ? promotionBanner.freeRemainingUnits
      : undefined;
  const freeUpgrade = buildFreeGenerationUpgradeBridge({
    job,
    billingEnabled: webEditionClient.features.billing,
    availableMicros: verifiedAvailableMicros,
    remainingFreeUnits,
    billingHref,
  });
  const creditNotice = insufficientBalance
    ? ({
        kind: 'insufficient-balance',
        billingHref,
        ...(quickTopUpAction ? { quickTopUp: quickTopUpAction } : {}),
        ...(onChooseOtherAmount ? { onChooseOtherAmount } : {}),
      } as const)
    : verifiedAvailableMicros === 0 && draft.billing !== 'byok'
      ? ({
          kind: 'zero-balance',
          billingHref,
          showByokOption: showBillingSelector,
          ...(quickTopUpAction ? { quickTopUp: quickTopUpAction } : {}),
          ...(onChooseOtherAmount ? { onChooseOtherAmount } : {}),
        } as const)
      : undefined;
  useEffect(() => {
    if (session.authenticated) setInlineAuthOpen(false);
  }, [session.authenticated]);
  useEffect(() => {
    const onPageShow = () => {
      googleAuthBusyRef.current = false;
      setGoogleAuthBusy(false);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);
  const oidcAssumedBeforeSession =
    !sessionResolved && (webEditionClient.edition === 'ee' || Boolean(publicSignup));
  const effectiveOidcEnabled = sessionResolved
    ? Boolean(session.oidcEnabled)
    : oidcAssumedBeforeSession;
  const effectiveAuthProviders = sessionResolved
    ? session.authProviders
    : oidcAssumedBeforeSession
      ? { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true }
      : undefined;
  const canUseInlineAuth = Boolean(
    effectiveAuthProviders &&
    (effectiveAuthProviders.oidc ||
      effectiveAuthProviders.github ||
      effectiveAuthProviders.emailOtp),
  );
  const handleDirectGoogleAuth = async (source: PlaygroundSignInSource) => {
    if (googleAuthBusyRef.current) return;
    googleAuthBusyRef.current = true;
    setGoogleAuthBusy(true);
    keepDraftForSignIn();
    trackSignInClick(source);
    try {
      const { bootstrapPlaygroundInlineAuth } = await import('./playground-inline-auth-modal');
      const result = await bootstrapPlaygroundInlineAuth(loginHref);
      if (result.kind === 'ready' && result.data.googleHref) {
        window.location.assign(result.data.googleHref);
        return;
      }
      if (result.kind === 'redirect') {
        window.location.assign(result.redirectTo);
        return;
      }
      window.location.assign(loginHref);
    } catch {
      window.location.assign(loginHref);
    } finally {
      googleAuthBusyRef.current = false;
      setGoogleAuthBusy(false);
    }
  };
  const signInNotice =
    !authorityPending && !session.authenticated && effectiveOidcEnabled
      ? {
          loginHref,
          billingEnabled: webEditionClient.features.billing,
          hasDraft: hasSignedOutDraft,
          authProviders: effectiveAuthProviders,
          onNavigate: () => {
            keepDraftForSignIn();
            trackSignInClick('playground_cta');
          },
          ...(canUseInlineAuth
            ? {
                onOpenInlineAuth: () => {
                  setInlineAuthOpen(true);
                },
              }
            : {}),
          ...(canUseInlineAuth && effectiveAuthProviders?.oidc
            ? {
                onContinueWithGoogle: () => {
                  void handleDirectGoogleAuth('playground_google_direct');
                },
                googleBusy: googleAuthBusy,
              }
            : {}),
        }
      : undefined;
  const selectionMatchesFreeOffer = selectionMatchesFreeOfferTarget(activeOfferTarget, {
    modelId: model.id,
    operation: draft.operation,
    ...(draft.routeId ? { routeId: draft.routeId } : {}),
    direct: draft.billing === 'byok',
  });
  const signedOutBanner = useMemo(
    () =>
      signInNotice && workspaceTab === 'playground'
        ? buildPlaygroundSignedOutBanner({
            modelId: model.id,
            modelName: model.name,
            operation: draft.operation,
            ...(draft.routeId ? { routeId: draft.routeId } : {}),
            direct: draft.billing === 'byok',
            billingEnabled: webEditionClient.features.billing,
            modelHasFreeOffer: selectionMatchesFreeOffer,
            promotionBanner: effectivePromotionBanner,
            authProviders: effectiveAuthProviders,
            catalog,
          })
        : null,
    [
      signInNotice,
      workspaceTab,
      model.id,
      model.name,
      draft.operation,
      draft.routeId,
      draft.billing,
      selectionMatchesFreeOffer,
      effectivePromotionBanner,
      effectiveAuthProviders,
      catalog,
    ],
  );
  const ownScript = draft.modelId === OWN_SCRIPT_MODEL;
  const starterPrompts = ownScript ? [] : (starterPromptsByOperation[draft.operation] ?? []);
  const emptyScript =
    ownScript && !draft.input.script?.trim() && /input\.script/.test(validationError);
  const emptyPrompt = !draft.input.prompt?.trim() && /prompt/i.test(validationError);
  const ready = !validationError && !jsonDirty && controlsValid;
  const canGenerate =
    !authorityPending &&
    ready &&
    !missingByokConnection &&
    !!context?.scopes.includes('generate') &&
    loadedKey === contextKey &&
    storageReady;
  let readiness =
    'Review the estimated cost below and select Generate to submit this billable request.';
  let mobileStatus = 'Ready to generate';
  if (error) {
    readiness = error;
    mobileStatus = 'Request needs attention · See details';
  } else if (busy) {
    readiness = 'Submitting your request…';
    mobileStatus = readiness;
  } else if (canRecoverSubmission) {
    readiness = 'Look up the existing submission with its saved request ID.';
    mobileStatus = 'Existing submission · Recover status';
  } else if (signInNotice && !jsonDirty && controlsValid) {
    readiness = hasSignedOutDraft
      ? 'Your draft is saved. Sign up or sign in to generate privately.'
      : 'Sign up or sign in to generate privately in your workspace.';
    mobileStatus = hasSignedOutDraft
      ? 'Draft saved · Sign up or sign in'
      : webEditionClient.features.billing
        ? 'Pay as you go · Cheapest routes'
        : '0% markup on official routes';
  } else if (!ready) {
    const emptyPromptOnly = !jsonDirty && controlsValid && emptyPrompt;
    const emptyScriptOnly = !jsonDirty && controlsValid && emptyScript;
    readiness = jsonDirty
      ? 'Apply or discard your JSON edits.'
      : !controlsValid
        ? 'Apply or discard your advanced field edits.'
        : emptyPromptOnly
          ? 'Enter a prompt or tap an idea above to generate.'
          : emptyScriptOnly
            ? 'Enter a Blender script, or use the one from the example.'
            : validationError;
    mobileStatus = jsonDirty
      ? 'Apply your JSON edits'
      : emptyPromptOnly
        ? 'Enter a prompt or tap an idea above'
        : emptyScriptOnly
          ? 'Enter a Blender script'
          : 'Input needs attention';
  } else if (!session.authenticated) {
    readiness = session.unavailable
      ? 'Workspace sign-in is unavailable. Retry workspace access.'
      : 'Sign in to your workspace before generating.';
    mobileStatus = session.unavailable ? 'Workspace access unavailable' : 'Sign in to generate';
  } else if (!context?.scopes.includes('generate')) {
    readiness = 'Connect an authorized workspace identity with generation access.';
    mobileStatus = 'Generation access required';
  } else if (missingByokConnection) {
    readiness = pinnedRoute
      ? 'No saved provider connection matches the selected route. Add a connection, choose a connected route, or switch Pay with to OpenGen workspace credit.'
      : 'No saved provider connection matches this model. Add a provider connection or switch Pay with to OpenGen workspace credit.';
    mobileStatus = 'Provider connection unavailable · Check billing';
  } else if (!storageReady) {
    readiness = 'Enable tab storage to recover interrupted submissions.';
    mobileStatus = 'Tab storage required';
  }

  const preferenceLabels: Record<'cost' | 'speed' | 'reliability', string> = {
    cost: 'Lowest price',
    speed: 'Fastest',
    reliability: 'Most reliable',
  };
  const activePreference = draft.routing?.preference ?? 'cost';

  const hasCustomRouting =
    draft.billing === 'byok' ||
    draft.maxCostMicros !== undefined ||
    Boolean(draft.routing?.fallback) ||
    Boolean(draft.previousJobId);
  useEffect(() => {
    if (hasCustomRouting) setBillingOpen(true);
  }, [hasCustomRouting]);

  const routingSummary = [
    ...(showBillingSelector
      ? [draft.billing === 'byok' ? 'Provider account' : 'Workspace credit']
      : []),
    draft.routeId ? 'Pinned route' : `Smart · ${preferenceLabels[activePreference]}`,
    ...(draft.maxCostMicros !== undefined ? [`Cap ${usd(draft.maxCostMicros)}`] : []),
    ...(draft.routing?.fallback ? ['Fallback'] : []),
  ].join(' · ');

  function selectRegion(region: string) {
    const { routeId: _, ...rest } = draftRef.current;
    const { endpointRegions: __, ...routing } = rest.routing ?? {};
    update({
      ...rest,
      routing: { ...routing, ...(region ? { endpointRegions: [region] } : {}) },
    });
  }
  function selectPreference(preference: string) {
    const current = draftRef.current;
    update({
      ...current,
      routing: {
        ...current.routing,
        preference: preference as 'cost' | 'speed' | 'reliability',
      },
    });
  }
  function selectProvider(routeId?: string) {
    const current = draftRef.current;
    const { routeId: _, ...rest } = current;
    const route = operationRoutes.find((candidate) => candidate.id === routeId);
    const clearWatermark =
      route &&
      current.input.watermark !== undefined &&
      !routeSupportsWatermark(route, current.operation);
    const input = { ...current.input };
    if (clearWatermark) delete input.watermark;
    update({
      ...rest,
      input,
      ...(routeId ? { routeId } : {}),
      routing: { ...current.routing, fallback: false },
    });
    if (clearWatermark)
      setNotice('Watermark setting cleared. This provider controls watermarking on this route.');
  }
  function selectFallback(fallback: boolean) {
    const current = draftRef.current;
    if (current.routeId) return;
    update({ ...current, routing: { ...current.routing, fallback } });
  }
  const inputForm = useRef<HTMLDivElement>(null);
  // The other fields in the form belong to components that have taken them over by now.
  useEarlyTyping(inputForm, (value, { name }) => {
    if (name === 'cap') return setCap(value);
    if (name === 'fallback') return selectFallback(!!value);
    if (name === 'region') return selectRegion(value);
    if (name === 'preference') return selectPreference(value);
    if (name !== 'provider') return;
    // The server lists every provider, also those outside a region that was chosen just before.
    const region = singleRegion(draftRef.current);
    const route = operationRoutes.find(({ id }) => id === value);
    if (region && route && regionOf(route) !== region) selectRegion('');
    selectProvider(value === 'auto' ? undefined : value);
  });

  const [blockedOperationChange, setBlockedOperationChange] = useState(false);
  useEffect(() => {
    if (!jsonDirty && controlsValid) setBlockedOperationChange(false);
  }, [jsonDirty, controlsValid]);
  const handleOperationChangeRef = useRef<(operation: Operation) => void>(() => {});
  handleOperationChangeRef.current = (operation: Operation) => {
    // Both the operation picker and asset shortcuts replace the current editor.
    if (jsonDirty || !controlsValid) {
      setBlockedOperationChange(true);
      return;
    }
    const { routeId, ...rest } = draft;
    const { endpointRegions, ...routing } = rest.routing ?? {};
    const available = routes.filter((route) => route.operations.includes(operation));
    const resolution = resolveOperationRouteSwitch(routes, routeId, operation);
    let switchNotice = '';
    const targetRoute =
      resolution.switchedRoute ??
      (resolution.routeId ? routes.find((entry) => entry.id === resolution.routeId) : undefined);
    const targetLabel = targetRoute
      ? routeIdentity(catalog, targetRoute, operation, routes).label
      : undefined;
    if (resolution.outcome === 'switched-sibling' && targetLabel) {
      switchNotice = `Switched pinned route to ${targetLabel} on the same deployment for ${names[operation]}. Review pricing before generating.`;
    } else if (resolution.outcome === 'ambiguous-sibling') {
      switchNotice = `Multiple routes on this deployment support ${names[operation]}. Pinned route reset to Smart routing — choose the specific feature route before generating.`;
    } else if (resolution.outcome === 'cleared-unsupported') {
      switchNotice = `The previously pinned route does not support ${names[operation]}. Pinned route reset to Smart routing.`;
    }
    const nextRouting = {
      ...routing,
      ...(endpointRegions &&
      available.some((route) => endpointRegions.includes(regionOf(route) ?? ''))
        ? { endpointRegions }
        : {}),
    };
    const fresh = initialPlaygroundRequest(model, routes, resolution.routeId, operation);
    const acceptsPrompt = getGenerationDefinition(model.id, operation)?.commonArguments.includes(
      'prompt',
    );
    const { previousJobId: _previousJob, ...base } = rest;
    const nextDraftBase: GenerateInput = {
      ...base,
      input: {
        ...fresh.input,
        ...(acceptsPrompt && draft.input.prompt ? { prompt: draft.input.prompt } : {}),
      },
      operation,
      routing: nextRouting,
    };
    const hasRoutingConflict = Boolean(
      targetRoute &&
      siblingRouteRoutingConflict(model, targetRoute, catalog.deployments, nextDraftBase),
    );
    const willPinRoute = Boolean(!hasRoutingConflict && resolution.routeId);
    startTransition(() => {
      update(
        {
          ...nextDraftBase,
          ...(willPinRoute ? { routeId: resolution.routeId } : {}),
          routing: {
            ...nextRouting,
            ...(willPinRoute ? { fallback: false } : {}),
          },
        },
        true,
      );
      if (resolution.outcome !== 'none') {
        pendingRouteSwitch.current = {
          operation,
          routeId: resolution.routeId,
          ...(targetLabel ? { label: targetLabel } : {}),
          notice: switchNotice,
        };
        if (hasRoutingConflict && targetRoute && targetLabel) {
          setPendingSiblingConflict({
            routeId: targetRoute.id,
            label: targetLabel,
            operation,
          });
          setNotice(
            `Your current routing filters exclude ${targetLabel} for ${names[operation]}. Choose whether to switch to ${targetLabel} or keep your routing filters.`,
          );
        } else if (switchNotice) {
          setNotice(switchNotice);
        }
      }
    });
  };
  const handleOperationChange = useCallback(
    (operation: Operation) => handleOperationChangeRef.current(operation),
    [],
  );

  const resetDraft = () => {
    pendingDraftPersistRef.current?.cancel();
    const fresh = initialPlaygroundRequest(
      model,
      routes,
      draft.routeId,
      draft.operation,
      selectedRegion,
    );
    if (context) {
      try {
        clearDraftBackup(localStorage, context);
      } catch {
        // Optional backup cleanup; Reset continues.
      }
    }
    setLineage([]);
    setMode('form');
    setJson(JSON.stringify(fresh, null, 2));
    setJsonDirty(false);
    setControlsRevision((revision) => revision + 1);
    setControlsValid(true);
    setNewAttempt(null);
    update(fresh);
    setNotice('Inputs reset to model defaults.');
    // On narrow screens Reset stands at the end of the form, far below this notice.
    if (isNarrowScreen()) setInputReveal({ focus: true });
  };

  const canReadWorkspace = !authorityPending && !!context?.scopes.includes('read');
  const showResult = canReadWorkspace && !!job;
  const modelOperations = useMemo(
    () => sortOperations(routes.flatMap((route) => route.operations)),
    [routes],
  );
  const assetShortcuts = getAssetOperationShortcuts(model.id, draft.operation, modelOperations);
  const modelStarterExample = useMemo(
    () => getPlaygroundExample(model.id, draft.operation),
    [model.id, draft.operation],
  );
  const beforePreviewUrl = useMemo(() => {
    const pickImageAsset = (inputArgs?: GenerateInput['input']) =>
      inputArgs?.references?.find((entry) => entry.type === 'image')?.asset ??
      inputArgs?.firstFrame ??
      inputArgs?.mask;
    const resolveAsset = (candidate?: { assetKey?: string; url?: string }) => {
      if (!candidate) return undefined;
      if (candidate.assetKey) return assetPreviews[candidate.assetKey]?.previewUrl;
      return candidate.url;
    };
    const sameAssetRef = (
      left?: { assetKey?: string; url?: string },
      right?: { assetKey?: string; url?: string },
    ) => {
      if (!left || !right) return false;
      if (left.assetKey && right.assetKey) return left.assetKey === right.assetKey;
      if (left.url && right.url) return left.url === right.url;
      return false;
    };
    if (!job) return undefined;
    const jobAsset = pickImageAsset(job.input.input);
    const fromJob = resolveAsset(jobAsset);
    if (fromJob) return fromJob;
    if (job.input.modelId === draft.modelId && job.input.operation === draft.operation) {
      const draftAsset = pickImageAsset(draft.input);
      if (sameAssetRef(jobAsset, draftAsset)) {
        return resolveAsset(draftAsset);
      }
    }
    return undefined;
  }, [assetPreviews, draft.input, draft.modelId, draft.operation, job]);

  const starterPromptFromExample =
    typeof modelStarterExample?.input.prompt === 'string' &&
    modelStarterExample.input.prompt.trim().length > 0 &&
    !starterPrompts.some((chip) => chip.prompt === modelStarterExample.input.prompt)
      ? modelStarterExample.input.prompt
      : null;

  const { examples: activeExamples, pending: examplesPending } = useOperationExamplesState(
    extraExamples,
    draft.operation,
  );
  const gallery = useMemo(
    () => collectExamples(catalog, activeExamples),
    [catalog, activeExamples],
  );
  const examples = useMemo(
    () => matchingExamples(gallery, model.id, draft.operation),
    [gallery, model.id, draft.operation],
  );
  const [exampleId, setExampleId] = useState(initialExampleId);
  const exactExample = examples.find((item) => item.id === exampleId) ?? examples[0];
  const pendingExactExample = Boolean(
    examplesPending &&
    !exactExample &&
    extraExampleKeys?.includes(`${model.id}:${draft.operation}`),
  );
  const [previewId, setPreviewId] = useState<string>();
  const [ideasOpen, setIdeasOpen] = useState(false);
  const isWorldSession = draft.operation === 'world-session' || Boolean(initialWorldSessionId);
  const worldPlayerRef = useRef<WorldSessionPlayerHandle | null>(null);
  const [worldPlayerReady, setWorldPlayerReady] = useState(false);
  const [worldState, setWorldState] = useState<WorldSessionControlSnapshot | null>(null);
  useEffect(() => {
    if (!isWorldSession) {
      setWorldState(null);
      setWorldPlayerReady(false);
    }
  }, [isWorldSession, model.id, initialWorldSessionId]);
  const showHistory = canReadWorkspace && resultTab === 'history';
  const side = Boolean(
    isWorldSession || showResult || showHistory || exactExample || pendingExactExample,
  );
  const narrow = mobilePane({
    chosen: chosenPane,
    hasOutput: isWorldSession || showResult,
    hasHistory: showHistory,
  });

  const worldEffectiveModel = isWorldSession && worldState ? worldState.effectiveModel : model;
  const worldEffectiveRoutes =
    isWorldSession && worldState ? [...worldState.effectiveRoutes] : routes;
  const worldPricingDraft = useMemo(
    () =>
      isWorldSession && worldState?.session
        ? buildWorldPricingDraft({
            draft,
            effectiveModel: worldEffectiveModel,
            effectiveRoutes: worldEffectiveRoutes,
            session: worldState.session,
          })
        : draft,
    [isWorldSession, worldState?.session, draft, worldEffectiveModel, worldEffectiveRoutes],
  );
  const worldPhase = worldState?.phase ?? (initialWorldSessionId ? 'loading-session' : 'idle');
  const worldBusy =
    worldPhase === 'loading-session' ||
    worldPhase === 'creating' ||
    worldPhase === 'signaling' ||
    worldPhase === 'stopping';
  const worldIsLive = worldPhase === 'live';
  const worldUnclaimedCreating = isUnclaimedWorldSession(worldState?.session);
  const worldDefinition = isWorldSession
    ? getGenerationDefinition(worldEffectiveModel.id, 'world-session')
    : undefined;
  const worldFallbackGate = isWorldSession
    ? canStartWorldSession({
        phase: worldPhase,
        authenticated: session.authenticated,
        canGenerate: Boolean(context?.scopes.includes('generate')),
        existingSession: worldUnclaimedCreating ? (worldState?.session ?? null) : null,
        promptRequired: Boolean(worldDefinition?.promptRequired),
        prompt: draft.input.prompt,
      })
    : { allowed: false, reason: null };
  const worldPlayerLoading = Boolean(isWorldSession && (!worldPlayerReady || !worldState));
  const worldCanStart = Boolean(
    isWorldSession &&
    worldPlayerReady &&
    worldState &&
    !authorityPending &&
    !jsonDirty &&
    controlsValid &&
    !missingByokConnection &&
    loadedKey === contextKey &&
    worldState.canStart,
  );
  const worldSubmissionLabel = worldIsLive
    ? 'Session live'
    : worldPlayerLoading && !signInNotice
      ? 'Loading player…'
      : worldUnclaimedCreating
        ? 'Connect & Start World Session'
        : 'Start World Session';
  const worldBusyLabel =
    worldPhase === 'loading-session'
      ? 'Loading session…'
      : worldPhase === 'creating'
        ? 'Reserving hold…'
        : worldPhase === 'signaling'
          ? 'Connecting WebRTC…'
          : worldPhase === 'stopping'
            ? 'Stopping session…'
            : 'Starting…';
  const worldDurationSec =
    worldState?.preStartQuote.effectiveDurationSeconds ??
    draft.input.maxDurationSeconds ??
    worldDefinition?.capabilities.session?.defaultMaxDurationSeconds ??
    60;
  const worldMinBillableSec =
    worldState?.preStartQuote.minBillableSeconds ??
    worldDefinition?.capabilities.session?.minBillableSeconds ??
    1;
  const worldHoldCaption = worldUnclaimedCreating
    ? `Active hold · up to ${worldState?.session?.maxDurationSeconds ?? worldDurationSec}s`
    : `Max hold · up to ${worldDurationSec}s (min ${worldMinBillableSec}s)`;
  const worldError = worldState?.error || error || (signInExpired ? signInExpiredMessage : '');
  const worldReadiness = signInNotice
    ? readiness
    : worldError
      ? worldError
      : worldIsLive
        ? 'World session is live — use Stop Session in the right pane to end and settle.'
        : worldBusy
          ? worldBusyLabel
          : worldPlayerLoading
            ? 'Loading interactive world player…'
            : worldUnclaimedCreating
              ? 'Unclaimed session loaded — click Connect & Start World Session when ready.'
              : !worldCanStart
                ? (worldState?.startReason ?? worldFallbackGate.reason ?? readiness)
                : 'Sessions never auto-start. Review the maximum hold below and click Start World Session when ready.';
  const worldMobileStatus = signInNotice
    ? mobileStatus
    : worldError
      ? 'Session needs attention · See details'
      : worldIsLive
        ? 'Session live'
        : worldBusy
          ? worldBusyLabel
          : worldPlayerLoading
            ? 'Loading world player…'
            : worldUnclaimedCreating
              ? 'Ready to connect'
              : !worldCanStart
                ? 'Input or access required'
                : 'Ready to start session';
  const triggerWorldStart = () => {
    if (!worldPlayerRef.current) return;
    setHasInteracted(true);
    setResultTab('output');
    setMobilePane('result');
    setResultFocusNonce((nonce) => nonce + 1);
    void worldPlayerRef.current.startSession();
  };

  const handleWorkspaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.shiftKey ||
      !(event.metaKey || event.ctrlKey) ||
      event.key !== 'Enter' ||
      workspaceTab !== 'playground' ||
      mode === 'json' ||
      (isWorldSession ? worldBusy : busy) ||
      (event.target instanceof Element && event.target.closest('a[href], dialog'))
    ) {
      return;
    }
    if (signInNotice) {
      event.preventDefault();
      trackClientEvent('playground_signin_clicked', {
        model_id: model.id,
        operation: draft.operation,
        source: 'playground_shortcut',
      });
      keepDraftForSignIn();
      trackSignInClick('playground_shortcut');
      if (signInNotice.onOpenInlineAuth) {
        signInNotice.onOpenInlineAuth();
      } else {
        window.location.assign(signInNotice.loginHref);
      }
      return;
    }
    if (isWorldSession) {
      if (worldCanStart && !worldBusy && !worldIsLive) {
        event.preventDefault();
        triggerWorldStart();
      }
      return;
    }
    if (canGenerate || canRecoverSubmission) {
      event.preventDefault();
      void submitGeneration();
    }
  };
  const ideas = useMemo(
    () => promptIdeas(catalog, gallery, model.id, draft.operation),
    [catalog, gallery, model.id, draft.operation],
  );
  const pendingExampleRow = Boolean(
    examplesPending &&
    !examples.length &&
    !ideas.length &&
    extraExampleKeys?.some((key) => key.endsWith(`:${draft.operation}`)),
  );
  const previewIdea = ideas.find((item) => item.example.id === previewId);
  const preview = previewIdea?.example ?? examples.find((item) => item.id === previewId);
  const openPreview = useCallback((item: GalleryExample) => setPreviewId(item.id), []);
  const openIdeas = useCallback(() => setIdeasOpen(true), []);
  const suspendPreview = Boolean(preview || ideasOpen);
  const allowPrompt =
    !authorityPending &&
    !jsonDirty &&
    controlsValid &&
    !busy &&
    mode === 'form' &&
    !draft.input.draftJobId;
  const [undo, setUndo] = useState<{
    boundary: string;
    applied: GenerateInput;
    previous: GenerateInput;
    full: boolean;
  } | null>(null);
  const canUndo = undo?.boundary === boundary && draft === undo.applied;
  function undoExample() {
    if (!canUndo || !allowPrompt) return;
    update(undo.previous);
    if (undo.full) setControlsRevision((revision) => revision + 1);
    setUndo(null);
  }
  const applyPromptRef = useRef<(text: string, name?: 'prompt' | 'script') => void>(() => {});
  applyPromptRef.current = (text: string, name: 'prompt' | 'script' = 'prompt') => {
    if (!allowPrompt || text === draft.input[name]) return;
    const applied = { ...draft, input: { ...draft.input, [name]: text } };
    setUndo({ boundary, applied, previous: draft, full: false });
    update(applied);
    setMobilePane('input');
    const field = document.querySelector<HTMLTextAreaElement>(
      `#playground-input-form textarea[name="${name}"]`,
    );
    // Wait for modal dialogs to release focus before returning to the editor.
    requestAnimationFrame(() => {
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'nearest' });
    });
  };
  const applyPrompt = useCallback(
    (text: string, name: 'prompt' | 'script' = 'prompt') => applyPromptRef.current(text, name),
    [],
  );
  useEffect(() => {
    setUndo(null);
    setIdeasOpen(false);
    setPreviewId(undefined);
  }, [boundary, draft.operation]);
  const keptTextNote = replacedText?.revision === controlsRevision &&
    replacedText.operation === draft.operation && (
      <div className={studio.undo + ' ' + studio.kept} role="status">
        Kept what you typed while the page loaded.
        <button
          type="button"
          disabled={!allowPrompt}
          onClick={() => {
            update(withEntered(draft, { input: replacedText.text }));
            setReplacedText(null);
          }}
        >
          Restore earlier text
        </button>
      </div>
    );
  const starterFooter =
    canUndo ||
    ideas.length > 0 ||
    starterPrompts.length > 0 ||
    starterPromptFromExample ||
    assetShortcuts.length > 0 ? (
      <div className={styles.promptFooterStack}>
        {canUndo && !undo.full && (
          <div className={studio.undo}>
            {undo.applied.input.prompt === undo.previous.input.prompt ? 'Script' : 'Prompt'} applied{' '}
            <button type="button" disabled={!allowPrompt} onClick={undoExample}>
              Undo
            </button>
          </div>
        )}
        {ideas.length > 0 && allowPrompt && (
          <button
            type="button"
            className={studio.ideaButton}
            data-early-click="open"
            onClick={() => setIdeasOpen(true)}
          >
            <Icon name="spark" size={14} /> Prompt ideas
          </button>
        )}
        {(starterPrompts.length > 0 || (!exactExample && starterPromptFromExample)) && (
          <div
            className={styles.starterBar}
            role="group"
            aria-label="Starter prompts"
            data-early-click="text"
          >
            <span className={styles.starterLabel}>Try:</span>
            <div className={styles.starterChips}>
              {!exactExample && starterPromptFromExample && (
                <button
                  type="button"
                  className={styles.starterChip}
                  aria-pressed={draft.input.prompt === starterPromptFromExample}
                  onClick={() => {
                    update({
                      ...draft,
                      input: { ...draft.input, prompt: starterPromptFromExample },
                    });
                  }}
                >
                  Try starter prompt
                </button>
              )}
              {starterPrompts.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className={styles.starterChip}
                  aria-pressed={draft.input.prompt === chip.prompt}
                  onClick={() => {
                    update({ ...draft, input: { ...draft.input, prompt: chip.prompt } });
                  }}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {assetShortcuts.length > 0 && (
          <div
            className={styles.assetShortcutBar}
            role="group"
            aria-label="Add assets"
            data-early-click
          >
            <span className={styles.starterLabel}>Add assets:</span>
            <div className={styles.starterChips}>
              {assetShortcuts.map((shortcut) => (
                <button
                  key={shortcut.operation}
                  type="button"
                  className={styles.assetShortcutChip}
                  onClick={() => handleOperationChange(shortcut.operation)}
                >
                  + {shortcut.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    ) : undefined;

  const formTools = (
    <div className={styles.paneControls}>
      <div className={styles.modeToggle} aria-label="Input mode" data-early-click>
        {(['form', 'json'] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={mode === value ? 'ph-no-deadclick' : undefined}
            aria-pressed={mode === value}
            disabled={value === 'json' && !controlsValid}
            onClick={() => {
              if (value === 'json' && !jsonDirty)
                setJson(JSON.stringify(validRequest ?? draft, null, 2));
              setMode(value);
              // On narrow screens these buttons stand below an editor that changes its height.
              if (value !== mode && isNarrowScreen())
                requestAnimationFrame(() => {
                  // Not the text field itself: that would open the on-screen keyboard.
                  const form = document.getElementById('playground-input-form');
                  form?.focus({ preventScroll: true });
                  form?.scrollIntoView();
                });
            }}
          >
            {value === 'form' ? 'Form' : 'JSON'}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={styles.resetBtn}
        onClick={resetDraft}
        title="Reset inputs to model defaults"
      >
        Reset
      </button>
    </div>
  );

  const selectors = (
    <div className={studio.selectors} id="playground-input" tabIndex={-1}>
      {onSelectModel ? (
        <PlaygroundModelSelector
          catalog={catalog}
          selectedModel={model}
          onSelectModel={onSelectModel}
        />
      ) : (
        <span className={styles.modelNameStatic}>{model.name}</span>
      )}
      <PlaygroundOperationSelector
        model={model}
        catalog={catalog}
        routes={routes}
        routeId={draft.routeId}
        operations={modelOperations}
        value={draft.operation}
        onChange={handleOperationChange}
      />
      {blockedOperationChange && (jsonDirty || !controlsValid) && (
        <p className={styles.incompatibility} role="alert">
          {jsonDirty
            ? 'Apply or discard your JSON edits before switching operations.'
            : 'Apply or discard the structured field edits before switching operations.'}
        </p>
      )}
    </div>
  );
  const signedInFreeOffer = useMemo(
    () =>
      activeOfferTarget?.modelId &&
      activeOfferTarget.routeId &&
      typeof remainingFreeUnits === 'number' &&
      remainingFreeUnits > 0
        ? parsePlaygroundFreeOffer(
            {
              modelId: activeOfferTarget.modelId,
              operation: activeOfferTarget.operation ?? 'text-to-image',
              routeId: activeOfferTarget.routeId,
              remainingFreeUnits,
            },
            catalog,
          )
        : null,
    [
      activeOfferTarget?.modelId,
      activeOfferTarget?.operation,
      activeOfferTarget?.routeId,
      remainingFreeUnits,
      catalog,
    ],
  );
  const showSignedInContextBar = Boolean(
    !authorityPending &&
    session.authenticated &&
    workspaceTab === 'playground' &&
    (webEditionClient.edition === 'ee' ||
      (publicSignup?.offer?.freeQuotaLimit ?? 0) > 0 ||
      (effectivePromotionBanner?.freeQuotaLimit ?? 0) > 0),
  );
  const hasTopContextBar = Boolean((signedOutBanner && signInNotice) || showSignedInContextBar);
  const signedInBarStatus = useMemo(() => {
    if (!showSignedInContextBar) return null;
    if (typeof remainingFreeUnits === 'number' && remainingFreeUnits > 0) {
      const offerName = activeOfferTarget?.modelName ?? 'Kling Image 4.0';
      const runNoun = remainingFreeUnits === 1 ? 'run' : 'runs';
      return {
        headline: `${remainingFreeUnits} free ${offerName} ${runNoun} left`,
        detail: selectionMatchesFreeOffer
          ? 'Ready to generate at $0 — no card needed'
          : `Switch to ${offerName} for $0 or run ${model.name} with credit`,
        actionKind:
          !selectionMatchesFreeOffer && (signedInFreeOffer || activeOfferTarget?.href)
            ? ('try-free' as const)
            : verifiedAvailableMicros === 0 && billingHref
              ? ('billing' as const)
              : ('history' as const),
      };
    }
    if (verifiedAvailableMicros === 0) {
      return {
        headline: `$0.00 credit · Pay as you go for ${model.name}`,
        detail: '0% model markup · No subscription · 24h unused refund',
        actionKind: quickTopUpAction
          ? ('quick-topup' as const)
          : billingHref
            ? ('billing' as const)
            : ('history' as const),
      };
    }
    if (typeof verifiedAvailableMicros === 'number' && verifiedAvailableMicros > 0) {
      return {
        headline: `Balance ${formatRemainingUsd(verifiedAvailableMicros)} · ${model.name} ready`,
        detail: '0% model markup · Pay only for completed generations',
        actionKind: 'history' as const,
      };
    }
    return {
      headline: `Workspace ready · ${model.name}`,
      detail: '0% model markup · Pay as you go',
      actionKind: billingHref ? ('billing' as const) : ('history' as const),
    };
  }, [
    showSignedInContextBar,
    remainingFreeUnits,
    signedInFreeOffer,
    activeOfferTarget?.modelName,
    activeOfferTarget?.href,
    selectionMatchesFreeOffer,
    model.name,
    verifiedAvailableMicros,
    quickTopUpAction,
    billingHref,
  ]);
  return (
    <div
      className={styles.workspaceShell}
      onClickCapture={(event) => {
        // Any alert on this page can hold a "Sign in again." link.
        if (isSignInLink(event.target)) keepDraftForSignIn();
      }}
    >
      {authorityPending && (
        <p className={styles.authorityStatus} role="status">
          Checking your authorized workspace…
        </p>
      )}
      <div
        className={styles.workspace}
        data-has-signin-banner={hasTopContextBar ? 'true' : undefined}
        style={authorityPending ? { visibility: 'hidden' } : undefined}
        onKeyDown={handleWorkspaceKeyDown}
      >
        {signInNotice && inlineAuthOpen && (
          <PlaygroundInlineAuthErrorBoundary
            loginHref={signInNotice.loginHref}
            onError={() => setInlineAuthOpen(false)}
          >
            <PlaygroundInlineAuthModal
              open={inlineAuthOpen}
              onClose={() => setInlineAuthOpen(false)}
              onAuthenticated={() => {
                keepDraftForSignIn();
                setInlineAuthOpen(false);
              }}
              onPrepareRedirect={(source) => {
                keepDraftForSignIn();
                trackSignInClick(source);
              }}
              loginHref={signInNotice.loginHref}
              modelName={model.name}
              operationLabel={operationLabels[draft.operation] ?? draft.operation}
              hasDraft={hasSignedOutDraft}
              modelHasFreeOffer={selectionMatchesFreeOffer}
              authProviders={effectiveAuthProviders}
              signupOffer={
                effectivePromotionBanner?.requiresSignUp &&
                (effectivePromotionBanner.freeQuotaLimit ?? 0) > 0
                  ? effectivePromotionBanner
                  : null
              }
              offerModelName={
                signedOutBanner?.offerModelName ?? activeOfferTarget?.modelName ?? null
              }
            />
          </PlaygroundInlineAuthErrorBoundary>
        )}
        {ideasOpen && (
          <PromptDialog items={ideas} close={() => setIdeasOpen(false)} preview={openPreview} />
        )}
        {preview && (
          <PlaygroundExampleDialog
            example={preview}
            examples={previewIdea ? [] : examples}
            model={previewIdea?.model ?? model}
            preview={openPreview}
            close={() => setPreviewId(undefined)}
            disabled={!allowPrompt}
            apply={(text, field) => {
              setPreviewId(undefined);
              setIdeasOpen(false);
              if (!previewIdea) setExampleId(preview.id);
              applyPrompt(text, field);
            }}
          />
        )}
        <div className={studio.toolbar}>
          <h1>
            Playground<span className={styles.srOnly}> · {model.name}</span>
          </h1>
          <div className={studio.tools}>
            <CopyButton
              text={`${gatewayOrigin}${selectionHref}`}
              label="Copy link"
              className={styles.copyLinkBtn}
            />
            <a href={seriesHref(model.id)}>
              Model details <Icon name="external" size={14} />
            </a>
            {canReadWorkspace && (
              <button
                type="button"
                className={studio.historyButton}
                title="History"
                onClick={() => {
                  setWorkspaceTab('playground');
                  setResultTab('history');
                  setMobilePane('history');
                  requestAnimationFrame(() =>
                    document
                      .getElementById('playground-result')
                      ?.scrollIntoView({ block: 'nearest' }),
                  );
                }}
              >
                <Icon name="clock" size={16} />
                <span>History</span>
              </button>
            )}
          </div>
          <div className={styles.workspaceTabs}>
            <div
              className={styles.workspaceTabsGroup}
              role="tablist"
              aria-label="Playground view"
              data-early-click
            >
              {(
                [
                  { id: 'playground', label: 'Playground' },
                  { id: 'api', label: 'MCP & API' },
                ] as const
              ).map((tab, index, all) => (
                <button
                  key={tab.id}
                  id={`${workspaceTabBaseId}-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  className={workspaceTab === tab.id ? 'ph-no-deadclick' : undefined}
                  aria-selected={workspaceTab === tab.id}
                  aria-controls={`${workspaceTabBaseId}-panel-${tab.id}`}
                  tabIndex={workspaceTab === tab.id ? 0 : -1}
                  onClick={() => setWorkspaceTab(tab.id)}
                  onKeyDown={(event) => {
                    let nextIndex: number | null = null;
                    if (event.key === 'ArrowRight') nextIndex = (index + 1) % all.length;
                    else if (event.key === 'ArrowLeft')
                      nextIndex = (index - 1 + all.length) % all.length;
                    else if (event.key === 'Home') nextIndex = 0;
                    else if (event.key === 'End') nextIndex = all.length - 1;
                    if (nextIndex === null) return;
                    event.preventDefault();
                    const next = all[nextIndex]!;
                    setWorkspaceTab(next.id);
                    document.getElementById(`${workspaceTabBaseId}-tab-${next.id}`)?.focus();
                  }}
                >
                  {tab.id === 'api' && <McpIcon size={16} />}
                  {tab.label}
                </button>
              ))}
            </div>
            <a href="/playground/compare">Compare</a>
          </div>
        </div>

        {signedOutBanner && signInNotice && (
          <PlaygroundSignInBanner
            banner={signedOutBanner}
            loginHref={signInNotice.loginHref}
            googleBusy={googleAuthBusy}
            onContinueWithGoogle={
              canUseInlineAuth && effectiveAuthProviders?.oidc
                ? () => {
                    void handleDirectGoogleAuth('playground_banner_google');
                  }
                : undefined
            }
            onOpenInlineAuth={signInNotice.onOpenInlineAuth}
            onNavigate={() => {
              keepDraftForSignIn();
              trackSignInClick('playground_banner_cta');
            }}
          />
        )}
        {signedInBarStatus && (
          <aside
            className={studio.signedInBar}
            data-testid="playground-signedin-bar"
            data-mobile-tabs={narrow.tabs && !isWorldSession ? 'true' : undefined}
            aria-label="Workspace credit status"
          >
            <div className={studio.signedInCopy}>
              <strong>{signedInBarStatus.headline}</strong>
              <span>{signedInBarStatus.detail}</span>
            </div>
            <div className={studio.signedInActions}>
              {signedInBarStatus.actionKind === 'try-free' &&
              signedInFreeOffer &&
              (onModelDraft || signedInFreeOffer.model.id === model.id) ? (
                <button
                  type="button"
                  className={studio.signedInSecondary}
                  onClick={() => applyFreeOffer(signedInFreeOffer)}
                >
                  <span>Try free</span>
                  <Icon name="arrow" size={12} />
                </button>
              ) : signedInBarStatus.actionKind === 'try-free' &&
                (signedInFreeOffer?.href ?? activeOfferTarget?.href) ? (
                <a
                  className={studio.signedInSecondary}
                  href={signedInFreeOffer?.href ?? activeOfferTarget!.href}
                  onClick={() => {
                    if (!signedInFreeOffer) return;
                    const targetContext = recoveryContext(
                      session,
                      signedInFreeOffer.model.id,
                      signedInFreeOffer.operation,
                    );
                    if (!targetContext) return;
                    const { draft: nextDraft, preservedPrompt } = buildFreeOfferDraft(
                      signedInFreeOffer,
                      draftRef.current,
                      catalog,
                    );
                    writeFreeOfferHandoff(targetContext, {
                      draft: nextDraft,
                      notice: formatFreeOfferSwitchNotice(signedInFreeOffer, preservedPrompt),
                    });
                  }}
                >
                  <span>Try free</span>
                  <Icon name="arrow" size={12} />
                </a>
              ) : signedInBarStatus.actionKind === 'quick-topup' && quickTopUpAction ? (
                <button
                  type="button"
                  className={studio.signedInPrimary}
                  disabled={quickTopUpAction.busy}
                  onClick={quickTopUpAction.onPay}
                >
                  {quickTopUpAction.busy ? quickTopUpAction.busyLabel : quickTopUpAction.label}
                </button>
              ) : signedInBarStatus.actionKind === 'billing' && billingHref ? (
                <a
                  className={studio.signedInPrimary}
                  href={billingHref}
                  onClick={onChooseOtherAmount}
                >
                  <span>Add credit</span>
                  <Icon name="arrow" size={12} />
                </a>
              ) : canReadWorkspace ? (
                <button
                  type="button"
                  className={studio.signedInSecondary}
                  onClick={() => {
                    setWorkspaceTab('playground');
                    setResultTab('history');
                    setMobilePane('history');
                    requestAnimationFrame(() =>
                      document
                        .getElementById('playground-result')
                        ?.scrollIntoView({ block: 'nearest' }),
                    );
                  }}
                >
                  <span>History</span>
                </button>
              ) : null}
            </div>
          </aside>
        )}

        {workspaceTab === 'api' && (
          <div
            id={`${workspaceTabBaseId}-panel-api`}
            role="tabpanel"
            aria-labelledby={`${workspaceTabBaseId}-tab-api`}
            className={styles.apiPanel}
          >
            {selectors}
            <PlaygroundCodeTabs
              gatewayOrigin={gatewayOrigin}
              buildRequest={buildExportRequest}
              onBackToPlayground={() => setWorkspaceTab('playground')}
            />
          </div>
        )}
        {workspaceTab === 'playground' && narrow.tabs && (
          <div className={studio.mobilePaneTabs} role="group" aria-label="Studio pane">
            <button
              type="button"
              className={narrow.pane === 'input' ? 'ph-no-deadclick' : undefined}
              aria-pressed={narrow.pane === 'input'}
              onClick={() => {
                setMobilePane('input');
                // The browser would hold the page at the result that stood here.
                if (narrow.pane !== 'input' && window.scrollY > 0) setInputReveal({ focus: false });
              }}
            >
              Input
            </button>
            {(isWorldSession || showResult) && (
              <button
                type="button"
                className={narrow.pane === 'result' ? 'ph-no-deadclick' : undefined}
                aria-pressed={narrow.pane === 'result'}
                onClick={() => {
                  setResultTab('output');
                  setMobilePane('result');
                }}
              >
                {isWorldSession ? 'World' : 'Result'}
                {(job || (isWorldSession && worldIsLive)) && (
                  <span
                    className={studio.mobileStatusDot}
                    data-status={isWorldSession && worldIsLive ? 'running' : job?.status}
                    aria-hidden="true"
                  />
                )}
              </button>
            )}
            {canReadWorkspace && (
              <button
                type="button"
                className={narrow.pane === 'history' ? 'ph-no-deadclick' : undefined}
                aria-pressed={narrow.pane === 'history'}
                onClick={() => {
                  setResultTab('history');
                  setMobilePane('history');
                }}
              >
                History
              </button>
            )}
          </div>
        )}
        <div
          id={`${workspaceTabBaseId}-panel-playground`}
          role="tabpanel"
          aria-labelledby={`${workspaceTabBaseId}-tab-playground`}
          className={`playground-view ${studio.layout} ${side ? '' : studio.solo}`}
          data-mobile-pane={narrow.pane}
          hidden={workspaceTab !== 'playground'}
        >
          <div className={studio.editor}>
            {workspaceTab === 'playground' && selectors}
            <ExampleRow
              model={model}
              examples={examples}
              ideas={ideas}
              pending={pendingExampleRow}
              preview={openPreview}
              seeAll={openIdeas}
            />
            <div
              ref={inputForm}
              className="playground-form"
              id="playground-input-form"
              tabIndex={-1}
            >
              <h2 className={styles.srOnly}>Input</h2>
              <div className={studio.formTools}>{formTools}</div>

              {lineage
                .filter((parent) =>
                  collectGenerationAssets(draft.input).some(
                    ({ asset }) => asset.assetKey === parent.assetKey,
                  ),
                )
                .map((parent) => (
                  <p className={styles.lineage} key={parent.assetKey}>
                    Attached output {parent.outputIndex + 1} from job {parent.sourceJobId}
                    {parent.expiresAt ? ` · expires ${parent.expiresAt}` : ''}
                  </p>
                ))}
              {notice && (
                <div className={studio.noticeBar} role="status">
                  <p className="recovery-notice">{notice}</p>
                  <button
                    type="button"
                    className={studio.noticeDismiss}
                    aria-label="Dismiss notice"
                    onClick={() => setNotice('')}
                  >
                    ×
                  </button>
                </div>
              )}
              {pendingSiblingConflict && pendingSiblingConflict.operation === draft.operation && (
                <div
                  className={styles.conflictActions}
                  role="group"
                  aria-label="Resolve routing conflict"
                >
                  <button
                    type="button"
                    onClick={() => {
                      const target = routes.find(
                        (entry) => entry.id === pendingSiblingConflict.routeId,
                      );
                      if (!target) {
                        setPendingSiblingConflict(null);
                        return;
                      }
                      update({
                        ...draft,
                        routeId: target.id,
                        routing: {
                          ...clearConflictingRoutingFilters(
                            model,
                            target,
                            catalog.deployments,
                            draft.routing,
                          ),
                          fallback: false,
                        },
                      });
                      setNotice(
                        `Switched pinned route to ${pendingSiblingConflict.label} and cleared conflicting routing filters. Review pricing before generating.`,
                      );
                    }}
                  >
                    Use {pendingSiblingConflict.label} (clear conflicting filters)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingSiblingConflict(null);
                      setNotice(
                        'Kept your saved routing filters. Review pricing before generating.',
                      );
                    }}
                  >
                    Keep saved routing filters
                  </button>
                </div>
              )}

              {mode === 'json' ? (
                <div className={styles.jsonEditor}>
                  <label>
                    Canonical request JSON
                    <textarea
                      value={json}
                      spellCheck={false}
                      onChange={(event) => {
                        setJson(event.target.value);
                        setJsonDirty(true);
                        live.current.version++;
                        setBusy(false);
                      }}
                    />
                  </label>
                  <p className="detail-note">
                    Apply validates atomically without submitting. Invalid JSON leaves the form
                    unchanged.
                  </p>
                  <div className="playground-actions">
                    <button type="button" className="button button-outline" onClick={applyJson}>
                      Apply JSON
                    </button>
                    <button
                      type="button"
                      className="button button-outline"
                      onClick={() => {
                        setJson(JSON.stringify(validRequest ?? draft, null, 2));
                        setJsonDirty(false);
                        setError('');
                      }}
                    >
                      Discard JSON edits
                    </button>
                  </div>
                </div>
              ) : (
                <div className={styles.formStack}>
                  <PlaygroundAuthority
                    value={
                      context
                        ? {
                            'x-opengen-workspace': context.workspaceId,
                            'x-opengen-recovery-scope': context.recoveryScope,
                          }
                        : {}
                    }
                  >
                    <CanonicalControls
                      key={`${draft.operation}:${controlsRevision}`}
                      modelId={model.id}
                      operation={draft.operation}
                      route={routes.find((route) => route.id === draft.routeId)}
                      routes={routes}
                      value={draft.input}
                      authenticated={!authorityPending && !!context?.scopes.includes('generate')}
                      assetPreviews={assetPreviews}
                      onRememberFile={handleRememberFile}
                      promptFooter={
                        <>
                          {keptTextNote}
                          {starterFooter}
                        </>
                      }
                      onChange={(input) => {
                        if (boundary !== live.current.boundary) return;
                        update({ ...draft, input });
                      }}
                      onValidityChange={setControlsValid}
                    />
                  </PlaygroundAuthority>

                  <details
                    className={styles.secondaryOptions}
                    open={billingOpen}
                    onToggle={(event) => setBillingOpen(event.currentTarget.open)}
                  >
                    <summary>
                      <span>{showBillingSelector ? 'Routing & billing' : 'Routing & limits'}</span>
                      <span className={styles.summaryPill}>{routingSummary}</span>
                    </summary>
                    <div className={styles.secondaryBody}>
                      {!draft.routeId && activePreference !== 'cost' && (
                        <p className="fallback-note">
                          {activePreference === 'speed'
                            ? 'Fastest selects the quickest measured route (requires ≥5 completed runs for this exact configuration).'
                            : 'Most reliable selects the highest measured success rate (requires ≥10 classified outcomes for this exact configuration).'}
                        </p>
                      )}
                      {/* One place for both fields, so that the cap keeps its focus and a half-typed
                          number when “Pay with” joins it. */}
                      {(showBillingSelector || showCap) && (
                        <div className={showBillingSelector && showCap ? 'field-grid' : undefined}>
                          {showBillingSelector && (
                            <label>
                              Pay with
                              <select
                                value={draft.billing ?? 'managed'}
                                onChange={(event) =>
                                  update({
                                    ...draft,
                                    billing: event.target.value === 'byok' ? 'byok' : 'managed',
                                  })
                                }
                              >
                                <option value="managed">OpenGen workspace credit</option>
                                <option value="byok">My provider account</option>
                              </select>
                            </label>
                          )}
                          {showCap && (
                            <label>
                              Maximum spend, USD
                              <input
                                name="cap"
                                type="number"
                                data-early-typing
                                autoComplete="off"
                                min="0.000001"
                                step="0.01"
                                placeholder="No cap"
                                value={
                                  draft.maxCostMicros === undefined
                                    ? ''
                                    : draft.maxCostMicros / 1_000_000
                                }
                                onChange={(event) => setCap(event.target.value)}
                              />
                            </label>
                          )}
                        </div>
                      )}
                      {showCap && (
                        <p className="fallback-note">
                          {draft.routeId
                            ? 'Your spending cap applies to this pinned route.'
                            : 'Optional ceiling for smart routing and fallback. Workspace and key caps still apply.'}
                        </p>
                      )}
                      {missingByokConnection ? (
                        <p className={styles.incompatibility} role="alert">
                          {pinnedRoute
                            ? 'No saved provider connection matches the selected route. Add a connection in '
                            : 'No saved provider connection is configured for this model. Add a connection in '}
                          <a href="/app/providers">Provider keys (BYOK)</a>
                          {pinnedRoute
                            ? ', choose a connected route, or switch Pay with to OpenGen workspace credit.'
                            : ' or switch Pay with to OpenGen workspace credit.'}
                        </p>
                      ) : (
                        draft.billing === 'byok' && (
                          <p className="byok-notice">
                            Your provider bills your saved connection directly. Unknown-priced
                            routes cannot enforce an OpenGen spending ceiling.
                            {draft.maxCostMicros !== undefined
                              ? ' Clear Maximum spend explicitly only if you accept that exposure.'
                              : ''}
                          </p>
                        )
                      )}
                      <label className="fallback-setting">
                        <input
                          name="fallback"
                          type="checkbox"
                          data-early-typing
                          autoComplete="off"
                          checked={draft.routing?.fallback ?? false}
                          disabled={!!draft.routeId}
                          onChange={(event) => selectFallback(event.target.checked)}
                        />
                        <span>
                          Try another eligible provider after a confirmed, unbilled rejection
                        </span>
                      </label>
                      <p className="fallback-note">
                        {draft.routeId
                          ? 'Pinned to exact regional route.'
                          : 'Same exact variant and region rules. Timeouts never start a second paid attempt.'}
                      </p>
                      {draft.previousJobId && (
                        <div className={styles.continuationRow}>
                          <span>
                            Continuation from job <code>{draft.previousJobId}</code>
                          </span>
                          <button
                            type="button"
                            className={styles.resetBtn}
                            onClick={() => {
                              const { previousJobId: _, ...rest } = draft;
                              update(rest);
                            }}
                          >
                            Clear
                          </button>
                        </div>
                      )}
                    </div>
                  </details>

                  <PlaygroundExample
                    modelId={model.id}
                    operation={draft.operation}
                    disabled={!allowPrompt}
                    onLoad={(input) => {
                      if (!allowPrompt) return;
                      const { previousJobId: _, ...fresh } = draft;
                      const applied = { ...fresh, input };
                      setUndo({ boundary, applied, previous: draft, full: true });
                      update(applied);
                      setControlsRevision((revision) => revision + 1);
                    }}
                    onTryStarterPrompt={applyPrompt}
                  />
                  {canUndo && undo.full && (
                    <div className={studio.undo} role="status">
                      Example inputs applied{' '}
                      <button type="button" disabled={!allowPrompt} onClick={undoExample}>
                        Undo
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className={`${styles.routeControls} ph-no-deadclick`}>
                {disclosedRegions.length > 0 && (
                  <label className={styles.inlineSelect}>
                    <span>Region</span>
                    <select
                      name="region"
                      data-early-typing
                      autoComplete="off"
                      aria-label="Endpoint region"
                      value={
                        draft.routeId
                          ? isDisclosedRegion(pinnedRegion)
                            ? pinnedRegion
                            : ''
                          : isDisclosedRegion(selectedRegion)
                            ? selectedRegion
                            : ''
                      }
                      onChange={(event) => selectRegion(event.target.value)}
                    >
                      <option value="">Any region</option>
                      {disclosedRegions.map((region) => (
                        <option key={region} value={region}>
                          {formatDisclosedRegion(region) ?? region}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className={styles.inlineSelect}>
                  <span>Route</span>
                  <select
                    name="provider"
                    data-early-typing
                    autoComplete="off"
                    aria-label="Provider route"
                    value={draft.routeId ?? 'auto'}
                    onChange={(event) =>
                      selectProvider(event.target.value === 'auto' ? undefined : event.target.value)
                    }
                  >
                    <option value="auto">Smart routing</option>
                    {operationRoutes
                      .filter(
                        (route) =>
                          !selectedRegion ||
                          regionOf(route) === selectedRegion ||
                          route.id === draft.routeId,
                      )
                      .map((route) => {
                        const identity = routeIdentity(catalog, route, draft.operation);
                        return (
                          <option key={route.id} value={route.id}>
                            {formatRouteLabel(identity)}
                          </option>
                        );
                      })}
                  </select>
                </label>
                {!draft.routeId && operationRoutes.length > 1 && (
                  <label className={styles.inlineSelect}>
                    <span>Optimize</span>
                    <select
                      name="preference"
                      data-early-typing
                      autoComplete="off"
                      aria-label="Smart routing priority"
                      value={activePreference}
                      onChange={(event) => selectPreference(event.target.value)}
                    >
                      <option value="cost">Lowest price</option>
                      <option value="speed">Fastest</option>
                      <option value="reliability">Most reliable</option>
                    </select>
                  </label>
                )}
              </div>

              {validationError && (hasInteracted || !(emptyPrompt || emptyScript)) && (
                <p className={styles.incompatibility}>Review settings: {validationError}</p>
              )}
              {!controlsValid && (
                <p className={styles.incompatibility}>
                  Apply or discard the structured field edits before generating.
                </p>
              )}
              {jsonDirty && mode === 'form' && (
                <p className={styles.incompatibility}>
                  You have unapplied JSON edits. Return to JSON to apply or discard them.
                </p>
              )}
              {session.authenticated && !context && (
                <p className="detail-note">
                  This session has no authorized recovery identity. Reconnect after the installation
                  enables scoped browser recovery.
                </p>
              )}
              {!storageReady && (
                <p className="error-notice">
                  Tab storage is unavailable. Enable it before submitting so an interrupted request
                  can recover safely.
                </p>
              )}
              <div className={studio.formToolsEnd}>{formTools}</div>
            </div>

            <div className={styles.stickyFooter} ref={observePricingHeight}>
              <PlaygroundPricing
                catalog={catalog}
                model={worldEffectiveModel}
                routes={worldEffectiveRoutes}
                draft={worldPricingDraft}
                job={!isWorldSession && session.authenticated ? job : null}
                workspaceId={context?.workspaceId}
                readiness={isWorldSession ? worldReadiness : readiness}
                mobileStatus={isWorldSession ? worldMobileStatus : mobileStatus}
                busy={isWorldSession ? worldBusy : busy}
                canGenerate={isWorldSession ? worldCanStart : canGenerate || canRecoverSubmission}
                submissionLabel={isWorldSession ? worldSubmissionLabel : submissionLabel}
                busyLabel={isWorldSession ? worldBusyLabel : undefined}
                primaryActionTestId={isWorldSession ? 'start-world-session-btn' : undefined}
                holdCaption={isWorldSession ? worldHoldCaption : undefined}
                worldSessionHoldMicros={
                  isWorldSession && worldUnclaimedCreating
                    ? (worldState?.session?.reservedMicros ?? null)
                    : undefined
                }
                resultJumpLabel={isWorldSession ? 'World' : undefined}
                error={
                  isWorldSession ? worldError : error || (signInExpired ? signInExpiredMessage : '')
                }
                freeOfferAction={isWorldSession ? undefined : freeOfferAction}
                creditNotice={creditNotice}
                signInNotice={signInNotice}
                metrics={routeMetrics}
                onSelectProvider={selectProvider}
                showResult={isWorldSession || showResult || showHistory}
                onGenerate={() => {
                  if (isWorldSession) {
                    triggerWorldStart();
                    return;
                  }
                  setHasInteracted(true);
                  void submitGeneration();
                }}
              />
            </div>
          </div>

          {side && (
            <div className={studio.side} id="playground-result" tabIndex={-1}>
              {isWorldSession ? (
                <div className="job-panel">
                  <div className={styles.paneHeader}>
                    <h2>{showHistory ? 'History' : 'World Session'}</h2>
                    {canReadWorkspace ? (
                      <div className={styles.modeToggle} role="group" aria-label="World pane view">
                        <button
                          type="button"
                          aria-pressed={!showHistory}
                          className={!showHistory ? 'ph-no-deadclick' : undefined}
                          onClick={() => setResultTab('output')}
                        >
                          Live session
                        </button>
                        <button
                          type="button"
                          aria-pressed={showHistory}
                          className={showHistory ? 'ph-no-deadclick' : undefined}
                          onClick={() => setResultTab('history')}
                        >
                          History
                        </button>
                      </div>
                    ) : (
                      <span className={styles.privateBadge}>Private</span>
                    )}
                  </div>
                  <div className={styles.resultBody}>
                    <div hidden={showHistory}>
                      <WorldSessionPlayer
                        handleRef={worldPlayerRef}
                        onHandleReady={setWorldPlayerReady}
                        catalog={catalog}
                        model={model}
                        routes={routes}
                        draft={draft}
                        authenticated={session.authenticated}
                        canGenerate={Boolean(context?.scopes.includes('generate'))}
                        authorityHeaders={context ? authorityHeaders(context) : {}}
                        initialWorldSessionId={initialWorldSessionId}
                        embedded
                        example={exactExample}
                        suspendPreview={suspendPreview}
                        onExpandExample={exactExample ? () => openPreview(exactExample) : undefined}
                        onControlStateChange={setWorldState}
                      />
                    </div>
                    {showHistory && canReadWorkspace && context && (
                      <PlaygroundHistory
                        catalog={catalog}
                        activeModelId={model.id}
                        activeOperation={draft.operation}
                        expectedHeaders={authorityHeaders(context)}
                        onReuseJob={(selectedJob) => {
                          if (selectedJob.input.modelId !== model.id && !onModelDraft) {
                            setResultError(
                              'Cross-model reuse is unavailable in this single-model playground view.',
                            );
                            return;
                          }
                          setWorkspaceTab('playground');
                          setMobilePane('input');
                          copyResultSettings(selectedJob, false);
                        }}
                      />
                    )}
                  </div>
                </div>
              ) : exactExample && !showResult && !showHistory ? (
                <ExampleGallery
                  key={model.id + draft.operation}
                  example={exactExample}
                  examples={examples}
                  preview={openPreview}
                  suspended={suspendPreview}
                  model={model}
                  items={ideas}
                  disabled={!allowPrompt}
                  apply={applyPrompt}
                />
              ) : pendingExactExample && !showResult && !showHistory ? (
                <ExampleGallerySkeleton model={model} />
              ) : (
                <div className="job-panel">
                  <div className={styles.paneHeader}>
                    <h2>Result</h2>
                    {showResult && resultTab === 'output' ? (
                      <div className={styles.modeToggle} role="group" aria-label="Result view">
                        <button
                          type="button"
                          aria-pressed={resultView === 'preview'}
                          className={resultView === 'preview' ? 'ph-no-deadclick' : undefined}
                          onClick={() => {
                            if (resultView !== 'preview') setResultView('preview');
                            if (job && canRefreshJobMedia(job) && jobHasExpiredOutputs(job)) {
                              void runJobRefresh(job);
                            }
                          }}
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          aria-pressed={resultView === 'json'}
                          className={resultView === 'json' ? 'ph-no-deadclick' : undefined}
                          onClick={() => setResultView('json')}
                        >
                          Response JSON
                        </button>
                      </div>
                    ) : (
                      <span className={styles.privateBadge}>Private</span>
                    )}
                  </div>
                  <div className={styles.resultBody}>
                    {canReadWorkspace && context && (
                      <PlaygroundResult
                        key={job?.id ?? 'empty'}
                        job={job}
                        draft={draft}
                        catalog={catalog}
                        view={resultView}
                        suspendVideo={suspendPreview}
                        resultTab={resultTab}
                        onResultTabChange={setResultTab}
                        activeModelId={model.id}
                        activeOperation={draft.operation}
                        beforePreviewUrl={beforePreviewUrl}
                        freeUpgrade={freeUpgrade}
                        resultKey={
                          context.scopes.includes('generate') ? (resultKey ?? undefined) : undefined
                        }
                        expectedHeaders={authorityHeaders(context)}
                        allowModelTransfer={!!onModelDraft}
                        onReuse={(next, outputIndex, lineageNote, asset) => {
                          if (
                            boundary !== live.current.boundary ||
                            fingerprint !== live.current.fingerprint ||
                            !job ||
                            job.id !== live.current.jobId
                          )
                            return;
                          const parent = { ...asset, sourceJobId: job.id, outputIndex };
                          const nextLineage = [
                            ...lineage.filter((entry) => entry.assetKey !== asset.assetKey),
                            parent,
                          ];
                          const matchedOutput =
                            job.outputs.find((item) => item.outputIndex === outputIndex) ??
                            job.outputs[outputIndex];
                          const extraPreview = buildReusedOutputPreview(
                            matchedOutput,
                            asset.assetKey,
                          );
                          setWorkspaceTab('playground');
                          setResultTab('output');
                          setMobilePane('input');
                          applyResultDraft(
                            next,
                            nextLineage,
                            `${lineageNote} Settings restored; review before generating.`,
                            extraPreview,
                          );
                          if (
                            !extraPreview &&
                            matchedOutput &&
                            asset.assetKey &&
                            canRefreshJobMedia(job) &&
                            next.modelId === model.id
                          ) {
                            const targetAssetKey = asset.assetKey;
                            const expectedBoundary = boundary;
                            void runJobRefresh(job, { silent: true }).then((refreshed) => {
                              if (!refreshed || expectedBoundary !== live.current.boundary) return;
                              const refreshedOutput =
                                refreshed.outputs.find(
                                  (item) => item.outputIndex === outputIndex,
                                ) ?? refreshed.outputs[outputIndex];
                              const refreshedPreview = buildReusedOutputPreview(
                                refreshedOutput,
                                targetAssetKey,
                              );
                              if (refreshedPreview) {
                                setAssetPreviews((current) => ({
                                  ...current,
                                  ...refreshedPreview,
                                }));
                              }
                            });
                          }
                        }}
                        onChainAction={(nextRequest, lineageNote, asset) => {
                          if (
                            boundary !== live.current.boundary ||
                            fingerprint !== live.current.fingerprint ||
                            (job?.id ?? null) !== live.current.jobId
                          )
                            return;
                          const slotMatch = /output (\d+)/.exec(lineageNote);
                          const outputIndex = slotMatch ? Math.max(0, Number(slotMatch[1]) - 1) : 0;
                          const matchedOutput =
                            job?.outputs.find((item) => item.outputIndex === outputIndex) ??
                            job?.outputs[outputIndex] ??
                            job?.outputs[0];
                          const nextLineage =
                            asset.assetKey && job
                              ? [
                                  ...lineage.filter((entry) => entry.assetKey !== asset.assetKey),
                                  {
                                    assetKey: asset.assetKey,
                                    sourceJobId: job.id,
                                    outputIndex,
                                    expiresAt: asset.expiresAt,
                                  },
                                ]
                              : lineage;
                          const extraPreview = buildReusedOutputPreview(
                            matchedOutput,
                            asset.assetKey,
                          );
                          setWorkspaceTab('playground');
                          setResultTab('output');
                          setMobilePane('input');
                          applyResultDraft(
                            nextRequest,
                            nextLineage,
                            `${lineageNote} Settings prepared; review before generating.`,
                            extraPreview,
                          );
                          if (
                            !extraPreview &&
                            matchedOutput &&
                            asset.assetKey &&
                            job &&
                            canRefreshJobMedia(job) &&
                            nextRequest.modelId === model.id
                          ) {
                            const targetAssetKey = asset.assetKey;
                            const expectedBoundary = boundary;
                            void runJobRefresh(job, { silent: true }).then((refreshed) => {
                              if (!refreshed || expectedBoundary !== live.current.boundary) return;
                              const refreshedOutput =
                                refreshed.outputs.find(
                                  (item) => item.outputIndex === outputIndex,
                                ) ??
                                refreshed.outputs[outputIndex] ??
                                refreshed.outputs[0];
                              const refreshedPreview = buildReusedOutputPreview(
                                refreshedOutput,
                                targetAssetKey,
                              );
                              if (refreshedPreview) {
                                setAssetPreviews((current) => ({
                                  ...current,
                                  ...refreshedPreview,
                                }));
                              }
                            });
                          }
                        }}
                        onDraftFinalize={(finalRequest) => {
                          if (
                            boundary !== live.current.boundary ||
                            (job?.id ?? null) !== live.current.jobId
                          )
                            return;
                          setWorkspaceTab('playground');
                          setResultTab('output');
                          setMobilePane('input');
                          applyResultDraft(
                            finalRequest,
                            lineage,
                            'Seedance 2.5 1080p finalization prepared. Review settings before generating.',
                          );
                        }}
                        onExtractLastFrame={(extracted) => {
                          if (
                            boundary !== live.current.boundary ||
                            extracted.sourceJobId !== live.current.jobId
                          )
                            return;
                          const extraPreview: AssetPreviewMap | undefined = extracted.previewUrl
                            ? {
                                [extracted.assetKey]: {
                                  previewUrl: extracted.previewUrl,
                                  mediaType: 'image/png',
                                },
                              }
                            : undefined;
                          if (fingerprint !== live.current.fingerprint) {
                            if (extraPreview) {
                              setAssetPreviews((current) => ({ ...current, ...extraPreview }));
                            }
                            setNotice(
                              `Last frame saved to workspace assets (${extracted.assetKey}), while your edited draft was kept intact.`,
                            );
                            return;
                          }
                          const nextRequest = buildExtractedFrameDraft({
                            catalog,
                            draft,
                            currentModelId: model.id,
                            extractedAssetKey: extracted.assetKey,
                          });
                          if (!nextRequest) return;
                          const nextLineage: ReuseLineage[] = [
                            ...lineage.filter((entry) => entry.assetKey !== extracted.assetKey),
                            {
                              assetKey: extracted.assetKey,
                              sourceJobId: extracted.sourceJobId,
                              outputIndex: extracted.outputIndex,
                              expiresAt: extracted.expiresAt,
                            },
                          ];
                          setWorkspaceTab('playground');
                          setResultTab('output');
                          setMobilePane('input');
                          applyResultDraft(
                            nextRequest,
                            nextLineage,
                            `Last frame extracted from output ${extracted.outputIndex + 1} to First frame. Review settings before generating.`,
                            extraPreview,
                          );
                        }}
                        onSelectHistoryJob={(selectedJob) => {
                          advanceResultEpoch();
                          setResultError('');
                          setJob(selectedJob);
                          setResultView('preview');
                          setResultTab('output');
                          setMobilePane('result');
                          if (
                            canRefreshJobMedia(selectedJob) &&
                            jobHasExpiringOutputs(selectedJob)
                          ) {
                            void runJobRefresh(selectedJob, { silent: true });
                          }
                        }}
                        onReuseHistoryJob={(selectedJob) => {
                          if (selectedJob.input.modelId !== model.id && !onModelDraft) {
                            setResultError(
                              'Cross-model reuse is unavailable in this single-model playground view.',
                            );
                            return;
                          }
                          setWorkspaceTab('playground');
                          setMobilePane('input');
                          copyResultSettings(selectedJob, false);
                        }}
                        refreshing={refreshingJob}
                        onRefresh={
                          job
                            ? () => {
                                void runJobRefresh(job);
                              }
                            : undefined
                        }
                        onCopySettings={
                          job && (job.input.modelId === model.id || onModelDraft)
                            ? () => {
                                setWorkspaceTab('playground');
                                setMobilePane('input');
                                copyResultSettings(job, false);
                              }
                            : undefined
                        }
                        onSwitchRoute={
                          job &&
                          job.input.modelId === model.id &&
                          context.scopes.includes('generate')
                            ? (targetRouteId) => {
                                setResultError('');
                                try {
                                  const validated = validatePlaygroundRequest(
                                    job.input,
                                    catalog,
                                    job.input.modelId,
                                  );
                                  const {
                                    providerIds: _providers,
                                    endpointRegions: _regions,
                                    ...otherRouting
                                  } = validated.routing ?? {};
                                  const nextDraft: GenerateInput = {
                                    ...validated,
                                    routeId: targetRouteId,
                                    ...(Object.keys(otherRouting).length > 0
                                      ? { routing: otherRouting }
                                      : { routing: undefined }),
                                  };
                                  const target = recoveryContext(
                                    session,
                                    nextDraft.modelId,
                                    nextDraft.operation,
                                  );
                                  const matchingLineage = target
                                    ? (readRecovery(sessionStorage, target, 'lineage', isLineage) ??
                                      [])
                                    : lineage;
                                  const resolved = resolveCatalogRoute(
                                    catalog,
                                    targetRouteId,
                                  )?.route;
                                  const routeName = resolved
                                    ? formatRouteLabel(
                                        routeIdentity(catalog, resolved, nextDraft.operation),
                                      )
                                    : targetRouteId;
                                  setWorkspaceTab('playground');
                                  setMobilePane('input');
                                  applyResultDraft(
                                    nextDraft,
                                    matchingLineage,
                                    `Switched route to ${routeName}. Review the updated price and submit when ready.`,
                                  );
                                } catch (cause) {
                                  setResultError((cause as Error).message);
                                }
                              }
                            : undefined
                        }
                        onNewAttempt={
                          job &&
                          isTerminal(job) &&
                          hasResultSubmission &&
                          job.input.modelId === model.id &&
                          context.scopes.includes('generate')
                            ? () => {
                                setWorkspaceTab('playground');
                                setMobilePane('input');
                                copyResultSettings(job, true);
                              }
                            : undefined
                        }
                        onCancel={
                          job && job.status === 'queued' && context.scopes.includes('generate')
                            ? async () => {
                                const epoch = resultEpoch.current;
                                setResultError('');
                                try {
                                  const response = await fetch(
                                    `/api/generations/${encodeURIComponent(job.id)}/cancel`,
                                    {
                                      method: 'POST',
                                      headers: authorityHeaders(context),
                                    },
                                  );
                                  const body = await response.json();
                                  if (
                                    epoch !== resultEpoch.current ||
                                    boundary !== live.current.boundary
                                  )
                                    return;
                                  if (!response.ok)
                                    throw new Error(pageError(response, message(body)));
                                  const cancelled = checkJob(body, context, resultReceipt(job));
                                  setJob((current) =>
                                    current?.id === job.id ? cancelled : current,
                                  );
                                } catch (cause) {
                                  if (
                                    epoch === resultEpoch.current &&
                                    boundary === live.current.boundary
                                  )
                                    setResultError((cause as Error).message);
                                }
                              }
                            : undefined
                        }
                        error={resultError}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div
          id="playground-account"
          tabIndex={-1}
          onClickCapture={(event) => {
            if (!session.authenticated) keepDraftForSignIn();
            if (isSignInLink(event.target)) trackSignInClick('playground_gate');
          }}
        >
          <GatewayAccess
            compact
            onChange={authChange}
            onSession={sessionChange}
            loginUrl={loginHref}
          />
        </div>
      </div>
    </div>
  );
}
