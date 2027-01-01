'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { webEditionClient } from '@opengen/web-edition/client';
import { resolveAccountDisplay, UserAvatar } from './account-identity';
import { formatUsdPrice } from './format-usd';
import { DiscountBadge } from './discount-badge';
import {
  usePublicSignup,
  signupLabel,
  generationSignupLabel,
  noCardNote,
  hasGenerationOffer,
  SignupNote,
} from './signup-offer';
import { discountColor, discountLabel, heroDiscountLabel } from './price-discount';
import { RouteTryMenu } from './route-try-menu';
import { ProviderIcon, McpIcon, ModelIcon } from './brand-icons';
import { ConnectAgentButton, useAgentSetup, useHomeAgentCopyState } from './agent-setup';
import { PostCopySignupBanner } from './post-copy-signup-banner';
import { publicSetupPrompt } from './agent-setup-prompt';
import { usePublicOrigin } from './public-origin';
import {
  buildLoginHref,
  formatRemainingUsd,
  notifyBillingFocusTopUp,
  playgroundLocationEvent,
  safeReturnToPath,
  useHeaderSession,
} from './header-session';
import { useLegalPresentation } from './legal/presentation';
import {
  applyWebPromotionDiscountMicros,
  type HeroComparisonItem,
  type HeroModelPricing,
  type WebRoutePromotionPreview,
  type WebRoutePromotionTarget,
} from './edition-contract';
import { buildProviderRouteRows } from './provider-order';
import {
  formatDisclosedRegion,
  hasPlaceholderRegion,
  isDisclosedRegion,
  regionNames,
} from './route-identity';
import {
  computeRoutePriceComparisons,
  displayedRateSaving,
  type RateSaving,
  formatComparisonScope,
  formatRateUnitShort,
  formatRouteUnitPrice,
  isDisplayedRateCheapest,
  resolveDisplayedRouteRate,
  type CheapestRouteHighlight,
} from './route-pricing-comparison';
export { regionNames };
import {
  describeRouteFeatures,
  operationLabel,
  withAudioOperationEvidence,
  operationLabels,
  routeClosesAt,
  routeFeatureDiscriminator,
  routePublishedPricingForOperation,
  routeResolutionsForOperation,
  routeRetirementNotice,
  sortOperations,
  variantHasFeatureDistinctions,
} from '@media-router/contracts/route-helpers';
import type {
  Catalog,
  Deployment,
  Model,
  Operation,
  OutputAsset,
  Route,
  RouteMetrics,
} from '@media-router/contracts';

const operationNames = operationLabels;
const scopeNames: Record<Exclude<Deployment['scope'], 'undisclosed'>, string> = {
  global: 'Global',
  international: 'International',
  'mainland-china': 'Mainland China',
  regional: 'Regional',
};
const usd = (micros: number) => formatUsdPrice(micros);
const regionName = (deployment: Deployment) => formatDisclosedRegion(deployment.endpointRegion);

/**
 * Client-side Next.js Link that also handles same-pathname hash transitions
 * (e.g. /app#start -> /app#activity, or /app#activity -> /app) by updating the
 * URL and notifying hashchange listeners without a full browser reload.
 */
export function AppLink({ href, onClick, ...props }: ComponentProps<typeof Link>) {
  const target = typeof href === 'string' ? href : '';
  const hashIndex = target.indexOf('#');
  return (
    <Link
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          typeof window === 'undefined' ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0 ||
          (props.target && props.target !== '_self')
        )
          return;
        if (hashIndex !== -1) {
          const targetPath = target.slice(0, hashIndex) || window.location.pathname;
          if (targetPath === window.location.pathname) {
            event.preventDefault();
            const nextHash = target.slice(hashIndex);
            if (window.location.hash !== nextHash) {
              window.location.hash = nextHash;
            } else {
              window.dispatchEvent(new HashChangeEvent('hashchange'));
            }
          }
          return;
        }
        if (target === window.location.pathname) {
          if (window.location.hash) {
            event.preventDefault();
            window.history.pushState(null, '', target);
          } else if (!window.location.search && window.scrollY > 0) {
            event.preventDefault();
            const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            window.scrollTo({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' });
          }
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        }
      }}
      {...props}
    />
  );
}

export function Icon({
  name,
  size = 18,
}: {
  name:
    | 'arrow'
    | 'copy'
    | 'check'
    | 'search'
    | 'chevron'
    | 'globe'
    | 'close'
    | 'play'
    | 'code'
    | 'external'
    | 'grid'
    | 'activity'
    | 'users'
    | 'key'
    | 'link'
    | 'wallet'
    | 'plus'
    | 'logout'
    | 'spark'
    | 'menu'
    | 'bell'
    | 'shield'
    | 'user'
    | 'layers'
    | 'plug'
    | 'box'
    | 'clock';
  size?: number;
}) {
  const paths: Record<typeof name, React.ReactNode> = {
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    arrow: (
      <>
        <path d="M4 12h16M14 6l6 6-6 6" />
      </>
    ),
    copy: (
      <>
        <rect x="8" y="8" width="12" height="12" rx="2" />
        <path d="M16 8V4H4v12h4" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 5 5" />
      </>
    ),
    chevron: <path d="m9 5 7 7-7 7" />,
    globe: (
      <>
        <circle cx="12" cy="12" r="9" />
        <ellipse cx="12" cy="12" rx="4" ry="9" />
        <path d="M3 12h18" />
      </>
    ),
    close: <path d="m5 5 14 14M19 5 5 19" />,
    play: <path d="m8 5 11 7-11 7V5Z" />,
    code: (
      <>
        <path d="m8 6-6 6 6 6M16 6l6 6-6 6M14 3l-4 18" />
      </>
    ),
    external: (
      <>
        <path d="M14 3h7v7M21 3l-11 11M10 4H4v16h16v-6" />
      </>
    ),
    grid: <path d="M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z" />,
    activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
    users: (
      <path d="M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M16 4.1a4 4 0 0 1 0 7.8M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z" />
    ),
    key: (
      <path d="M14.5 3a6.5 6.5 0 0 0-5.9 9.2L3 18v3h3l2-2v-2h2l2-2a6.5 6.5 0 1 0 2.5-12Zm1.5 6h.01" />
    ),
    link: (
      <path d="M10 14l4-4m-7 7-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m4 6a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1" />
    ),
    wallet: <path d="M20 8V6H5a2 2 0 0 0 0 4h16v10H5a2 2 0 0 1-2-2V8m18 6h-5v3h5" />,
    plus: <path d="M12 5v14M5 12h14" />,
    logout: <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />,
    spark: <path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9" />,
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
    bell: <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />,
    shield: <path d="M12 3 4 7v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V7l-8-4Z" />,
    user: <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />,
    layers: (
      <>
        <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
        <path d="m3 12 9 4.5 9-4.5" />
        <path d="m3 16.5 9 4.5 9-4.5" />
      </>
    ),
    plug: (
      <>
        <path d="M12 22v-5" />
        <path d="M9 8V2" />
        <path d="M15 8V2" />
        <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
      </>
    ),
    box: (
      <>
        <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" />
        <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export function CopyButton({
  text,
  label = 'Copy',
  ariaLabel,
  className,
  onCopied,
  onCopyStart,
  prefix,
  copiedLabel = 'Copied',
  copiedExternal = false,
  manualCopyLabel,
  disabled,
}: {
  text: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
  onCopied?: () => void;
  onCopyStart?: () => void;
  prefix?: React.ReactNode;
  copiedLabel?: string;
  copiedExternal?: boolean;
  manualCopyLabel?: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const resetTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(resetTimerRef.current), []);
  const isCopied = copied || copiedExternal;
  // An input drops line breaks, which would turn two commands into one.
  const ManualField = text.includes('\n') ? 'textarea' : 'input';
  async function copy() {
    onCopyStart?.();
    try {
      await navigator.clipboard.writeText(text);
      window.clearTimeout(resetTimerRef.current);
      setCopied(true);
      setFailed(false);
      onCopied?.();
      resetTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.clearTimeout(resetTimerRef.current);
      setCopied(false);
      setFailed(true);
    }
  }
  return (
    <>
      <button
        type="button"
        className={className ? `copy-button ${className}` : 'copy-button'}
        aria-label={
          ariaLabel ? (isCopied ? copiedLabel : failed ? 'Select text' : ariaLabel) : undefined
        }
        onClick={copy}
        disabled={disabled}
        title={failed ? 'Select and copy the text manually' : (ariaLabel ?? label)}
      >
        {prefix}
        <Icon name={isCopied ? 'check' : 'copy'} size={15} />
        <span className="copy-button-label" data-idle-label={label} data-copied-label={copiedLabel}>
          <span aria-live="polite">{isCopied ? copiedLabel : failed ? 'Select text' : label}</span>
        </span>
      </button>
      {failed && manualCopyLabel && (
        <ManualField
          aria-label={manualCopyLabel}
          readOnly
          autoFocus
          value={text}
          onFocus={(event) => event.currentTarget.select()}
          onClick={(event) => event.currentTarget.select()}
        />
      )}
    </>
  );
}

export interface HeaderBalanceDisplay {
  readonly text: string;
  readonly tone:
    | 'header-balance-funded'
    | 'header-balance-promo'
    | 'header-balance-zero'
    | 'header-balance-pending'
    | 'header-balance-unknown';
  readonly icon: 'wallet' | 'spark';
  readonly actionIcon: 'plus' | 'arrow';
  readonly title: string;
  readonly ariaLabel: string;
  readonly creditText: string;
  readonly creditTone:
    | 'header-balance-funded'
    | 'header-balance-zero'
    | 'header-balance-pending'
    | 'header-balance-unknown';
  readonly freeRemainingUnits: number;
}

export function resolveSafeHeaderPromoHref(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /[\\\t\n\r]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function resolveHeaderBalanceDisplay(options: {
  balance: { availableMicros: number; reservedMicros: number } | null;
  balanceStatus: 'idle' | 'loading' | 'ready' | 'unavailable';
  freeRemainingUnits?: number;
  promotionsPending?: boolean;
  freeOfferHref?: string | null;
  freeOfferHeadline?: string | null;
}): HeaderBalanceDisplay {
  const { balance, balanceStatus, promotionsPending = false } = options;
  const freeRemainingUnits =
    typeof options.freeRemainingUnits === 'number' &&
    Number.isFinite(options.freeRemainingUnits) &&
    options.freeRemainingUnits > 0
      ? Math.trunc(options.freeRemainingUnits)
      : 0;
  const freeUnitsLabel = `${freeRemainingUnits} free ${freeRemainingUnits === 1 ? 'generation' : 'generations'}`;
  const freeOfferHref =
    freeRemainingUnits > 0 ? resolveSafeHeaderPromoHref(options.freeOfferHref) : null;
  const freeOfferHeadline =
    freeRemainingUnits > 0 && typeof options.freeOfferHeadline === 'string'
      ? options.freeOfferHeadline.trim()
      : '';

  if (balanceStatus === 'ready' && balance) {
    const creditText = formatRemainingUsd(balance.availableMicros);
    const reservedNote =
      balance.reservedMicros > 0
        ? ` · Reserved for jobs: ${formatRemainingUsd(balance.reservedMicros)}`
        : '';
    if (balance.availableMicros === 0 && freeRemainingUnits > 0) {
      const promoLead = freeOfferHeadline || `${freeUnitsLabel} ready`;
      return {
        text: `${freeRemainingUnits} free`,
        tone: 'header-balance-promo',
        icon: 'spark',
        actionIcon: freeOfferHref ? 'arrow' : 'plus',
        title: freeOfferHref
          ? `${promoLead} · Paid credit: ${creditText}${reservedNote}. Open Playground to use your free generations.`
          : `${freeUnitsLabel} ready · Paid credit: ${creditText}${reservedNote}. Open billing to view offers or add credit.`,
        ariaLabel: freeOfferHref
          ? `${freeUnitsLabel} remaining${freeOfferHeadline ? ` (${freeOfferHeadline})` : ''}, paid credit ${creditText}. Open Playground to generate free`
          : `${freeUnitsLabel} remaining, paid credit ${creditText}. Open billing`,
        creditText,
        creditTone: 'header-balance-unknown',
        freeRemainingUnits,
      };
    }
    if (balance.availableMicros === 0 && promotionsPending) {
      return {
        text: creditText,
        tone: 'header-balance-pending',
        icon: 'wallet',
        actionIcon: 'plus',
        title: `Remaining credit: ${creditText}${reservedNote}. Checking active offers.`,
        ariaLabel: `Remaining credit ${creditText}. Open billing`,
        creditText,
        creditTone: 'header-balance-pending',
        freeRemainingUnits: 0,
      };
    }
    const creditTone =
      balance.availableMicros === 0 ? 'header-balance-zero' : 'header-balance-funded';
    return {
      text: creditText,
      tone: creditTone,
      icon: 'wallet',
      actionIcon: 'plus',
      title: `Remaining credit: ${creditText}${reservedNote}${freeRemainingUnits > 0 ? ` · ${freeUnitsLabel} ready` : ''}. Open billing to add credit.`,
      ariaLabel: `Remaining credit ${creditText}${freeRemainingUnits > 0 ? `, ${freeUnitsLabel} remaining` : ''}. Open billing`,
      creditText,
      creditTone,
      freeRemainingUnits,
    };
  }
  if (balanceStatus === 'loading') {
    return {
      text: '…',
      tone: 'header-balance-pending',
      icon: 'wallet',
      actionIcon: 'plus',
      title: 'Checking remaining credit',
      ariaLabel: 'Checking remaining credit. Open billing',
      creditText: '…',
      creditTone: 'header-balance-pending',
      freeRemainingUnits,
    };
  }
  return {
    text: '—',
    tone: 'header-balance-unknown',
    icon: 'wallet',
    actionIcon: 'plus',
    title: 'Remaining credit unavailable with current permissions. Open billing.',
    ariaLabel: 'Remaining credit unavailable. Open billing',
    creditText: '—',
    creditTone: 'header-balance-unknown',
    freeRemainingUnits,
  };
}

function HeaderBalanceLink({
  href,
  balance,
  balanceStatus,
  onClick,
  freeRemainingUnits,
  promotionsPending,
  freeOfferHref,
  freeOfferHeadline,
  nativeNavigation = false,
}: {
  href: string;
  balance: { availableMicros: number; reservedMicros: number } | null;
  balanceStatus: 'idle' | 'loading' | 'ready' | 'unavailable';
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  freeRemainingUnits?: number;
  promotionsPending?: boolean;
  freeOfferHref?: string | null;
  freeOfferHeadline?: string | null;
  nativeNavigation?: boolean;
}) {
  const display = resolveHeaderBalanceDisplay({
    balance,
    balanceStatus,
    freeRemainingUnits,
    promotionsPending,
    freeOfferHref,
    freeOfferHeadline,
  });
  const content = (
    <>
      <span className="header-balance-readout">
        <span className="header-balance-icon" aria-hidden="true">
          <Icon name={display.icon} size={14} />
        </span>
        <span className="header-balance-amount">{display.text}</span>
      </span>
      <span className="header-balance-add" aria-hidden="true">
        <Icon name={display.actionIcon} size={12} />
      </span>
    </>
  );
  if (nativeNavigation) {
    return (
      <a
        href={href}
        className={`header-action header-balance ${display.tone}`}
        data-testid="header-balance"
        title={display.title}
        aria-label={display.ariaLabel}
        onClick={onClick}
      >
        {content}
      </a>
    );
  }
  return (
    <AppLink
      href={href}
      className={`header-action header-balance ${display.tone}`}
      data-testid="header-balance"
      title={display.title}
      aria-label={display.ariaLabel}
      onClick={onClick}
    >
      {content}
    </AppLink>
  );
}

function HeaderZeroBalanceLink({
  href,
  balance,
  onClick,
  onNavigate,
  onPlayground = false,
}: {
  href: string;
  balance: { availableMicros: number; reservedMicros: number };
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  onNavigate: () => void;
  onPlayground?: boolean;
}) {
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const freeRemainingUnits =
    promotionBanner &&
    !promotionBanner.requiresSignUp &&
    typeof promotionBanner.freeRemainingUnits === 'number' &&
    promotionBanner.freeRemainingUnits > 0
      ? promotionBanner.freeRemainingUnits
      : 0;
  const freeOfferHref =
    freeRemainingUnits > 0 ? resolveSafeHeaderPromoHref(promotionBanner?.ctaHref) : null;
  const freeOfferHeadline = freeRemainingUnits > 0 ? promotionBanner?.headline : null;
  const nativePlaygroundSwitch = Boolean(
    freeOfferHref && onPlayground && freeOfferHref.startsWith('/playground'),
  );
  return (
    <HeaderBalanceLink
      href={freeOfferHref ?? href}
      balance={balance}
      balanceStatus="ready"
      onClick={freeOfferHref ? onNavigate : onClick}
      freeRemainingUnits={freeRemainingUnits}
      promotionsPending={promotionsPending}
      freeOfferHref={freeOfferHref}
      freeOfferHeadline={freeOfferHeadline}
      nativeNavigation={nativePlaygroundSwitch}
    />
  );
}

function HeaderAccountMenuFreeRow({
  onNavigate,
  onPlayground = false,
}: {
  onNavigate: () => void;
  onPlayground?: boolean;
}) {
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const freeRemainingUnits =
    promotionBanner &&
    !promotionBanner.requiresSignUp &&
    typeof promotionBanner.freeRemainingUnits === 'number' &&
    promotionBanner.freeRemainingUnits > 0
      ? Math.trunc(promotionBanner.freeRemainingUnits)
      : 0;
  if (freeRemainingUnits <= 0) return null;
  const freeOfferHref = resolveSafeHeaderPromoHref(promotionBanner?.ctaHref);
  const freeOfferTitle =
    promotionBanner?.headline ?? `${freeRemainingUnits} free generations ready`;
  const nativePlaygroundSwitch = Boolean(
    freeOfferHref && onPlayground && freeOfferHref.startsWith('/playground'),
  );
  return (
    <div className="header-menu-row">
      <span>Free generations</span>
      {freeOfferHref ? (
        nativePlaygroundSwitch ? (
          <a
            href={freeOfferHref}
            role="menuitem"
            className="header-menu-free-link"
            title={freeOfferTitle}
            onClick={onNavigate}
          >
            <strong>{freeRemainingUnits} left →</strong>
          </a>
        ) : (
          <AppLink
            href={freeOfferHref}
            role="menuitem"
            className="header-menu-free-link"
            title={freeOfferTitle}
            onClick={onNavigate}
          >
            <strong>{freeRemainingUnits} left →</strong>
          </AppLink>
        )
      ) : (
        <strong className="header-balance-promo">{freeRemainingUnits} left</strong>
      )}
    </div>
  );
}

export function SiteHeader({
  docsSearch,
  active,
  overlay = false,
  skillLanding = false,
  skillAuth,
}: {
  docsSearch?: React.ReactNode;
  active?:
    | 'catalog'
    | 'examples'
    | 'providers'
    | 'companies'
    | 'playground'
    | 'skills'
    | 'docs'
    | 'dashboard'
    | 'pricing';
  overlay?: boolean;
  skillLanding?: boolean;
  skillAuth?: {
    href: string;
    onClick: React.MouseEventHandler<HTMLAnchorElement>;
  };
}) {
  const showBilling = webEditionClient.features.billing;
  const showPricing = webEditionClient.features.pricingPage;
  const showFeedback = webEditionClient.features.feedback;
  const setup = useAgentSetup();
  const [accountOpen, setAccountOpen] = useState(false);
  const [billingHref, setBillingHref] = useState('/billing');
  const accountRef = useRef<HTMLDivElement | null>(null);
  const accountTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const menuFocusRef = useRef<'first' | 'last' | null>(null);
  const lastAccountIdentityRef = useRef<string | null>(null);
  const mobileNavRef = useRef<HTMLDetailsElement | null>(null);
  const pathname = usePathname();
  const onPlayground = pathname === '/playground' || Boolean(pathname?.startsWith('/playground/'));
  const headerSession = useHeaderSession();
  const session = headerSession?.session ?? null;
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const signedIn = Boolean(session?.authenticated && !checkingAuthority);
  const accountIdentity = signedIn
    ? `${session?.workspaceId ?? ''}:${session?.recoveryScope ?? ''}`
    : null;
  const balance = headerSession?.balance ?? null;
  const balanceStatus = headerSession?.balanceStatus ?? 'idle';
  const oidcDisabled = Boolean(session && !session.oidcEnabled);
  const remixAuth = oidcDisabled ? undefined : skillAuth;
  const signInHref = oidcDisabled
    ? '/app'
    : (remixAuth?.href ?? buildLoginHref({ currentLocation: pathname ?? '/' }));
  const getApiKeyHref = oidcDisabled ? '/app/keys' : buildLoginHref({ returnTo: '/app/keys' });
  const accountDisplay = resolveAccountDisplay(session);
  const workspaceLabel = accountDisplay.headerLabel;
  const workspaceMonogram = accountDisplay.monogram;

  const balanceDisplay = resolveHeaderBalanceDisplay({
    balance,
    balanceStatus,
  });
  const zeroBalanceReady = Boolean(
    signedIn &&
    showBilling &&
    balanceStatus === 'ready' &&
    balance &&
    balance.availableMicros === 0,
  );

  const handleBillingLinkClick = (event: MouseEvent<HTMLAnchorElement>) => {
    setAccountOpen(false);
    closeMobileNav();
    if (pathname === '/billing' && billingHref.startsWith('/billing')) {
      event.preventDefault();
      notifyBillingFocusTopUp();
      const topUpInput = document.getElementById('personal-top-up-amount');
      if (topUpInput instanceof HTMLElement) {
        topUpInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        topUpInput.focus();
      }
    }
  };

  const closeMobileNav = () => {
    if (mobileNavRef.current) mobileNavRef.current.open = false;
  };

  const openSetup = (opener: HTMLElement | null, copyBlocked = false) => {
    setAccountOpen(false);
    closeMobileNav();
    setup.open(opener, copyBlocked);
  };

  useEffect(() => {
    const LAST_PLAYGROUND_KEY = 'opengen.last_playground_href.v1';
    const syncBillingHref = () => {
      const currentPathname = window.location.pathname;
      const isPlayground =
        currentPathname === '/playground' || currentPathname.startsWith('/playground/');
      if (isPlayground) {
        const currentLocation = `${currentPathname}${window.location.search}`;
        const returnTo = safeReturnToPath(currentLocation) ?? '/playground';
        try {
          window.sessionStorage.setItem(LAST_PLAYGROUND_KEY, returnTo);
        } catch {
          // Ignore storage restrictions.
        }
        setBillingHref(`/billing?topup=1&returnTo=${encodeURIComponent(returnTo)}`);
        return;
      }
      const isSkills = currentPathname === '/skills' || currentPathname.startsWith('/skills/');
      if (isSkills) {
        const currentLocation = `${currentPathname}${window.location.search}`;
        const returnTo = safeReturnToPath(currentLocation) ?? currentPathname;
        setBillingHref(`/billing?returnTo=${encodeURIComponent(returnTo)}`);
        return;
      }
      setBillingHref('/billing');
    };
    syncBillingHref();
    window.addEventListener('popstate', syncBillingHref);
    window.addEventListener(playgroundLocationEvent, syncBillingHref);
    return () => {
      window.removeEventListener('popstate', syncBillingHref);
      window.removeEventListener(playgroundLocationEvent, syncBillingHref);
    };
  }, [pathname, accountOpen]);

  useEffect(() => {
    if (!signedIn && !checkingAuthority) {
      lastAccountIdentityRef.current = null;
      setAccountOpen(false);
      return;
    }
    if (accountIdentity) {
      if (lastAccountIdentityRef.current && lastAccountIdentityRef.current !== accountIdentity) {
        setAccountOpen(false);
      }
      lastAccountIdentityRef.current = accountIdentity;
    }
  }, [signedIn, checkingAuthority, accountIdentity]);

  useEffect(() => {
    if (!accountOpen || !signedIn) return;
    const getItems = () =>
      Array.from(
        accountMenuRef.current?.querySelectorAll<HTMLElement>(
          '[role="menuitem"]:not([disabled])',
        ) ?? [],
      );
    if (menuFocusRef.current) {
      const items = getItems();
      const target = menuFocusRef.current === 'last' ? items[items.length - 1] : items[0];
      menuFocusRef.current = null;
      target?.focus();
    }
    const onPointerDown = (event: PointerEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node))
        setAccountOpen(false);
    };
    const onVisibilityChange = () => {
      if (document.hidden) setAccountOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setAccountOpen(false);
        accountTriggerRef.current?.focus();
        return;
      }
      if (event.key === 'Tab') {
        setAccountOpen(false);
        return;
      }
      const items = getItems();
      if (items.length === 0) return;
      const activeIndex = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        items[(activeIndex + 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        items[activeIndex <= 0 ? items.length - 1 : activeIndex - 1]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [accountOpen, signedIn]);

  const TopPromotionBanner = webEditionClient.TopPromotionBanner;
  const headerElement = (
    <header className={`site-header ${overlay ? 'site-header-overlay' : ''}`}>
      <div className="header-inner">
        <AppLink href="/" className="brand" prefetch={false}>
          <img src="/brand/opengen-wordmark-on-dark.svg" width="142" height="34" alt="OpenGen" />
        </AppLink>
        <nav aria-label="Main navigation">
          <div className="header-links">
            <AppLink
              className={
                active === 'catalog' || active === 'providers' || active === 'companies'
                  ? 'nav-active'
                  : ''
              }
              href="/models"
              prefetch={active === 'playground' || skillLanding ? false : undefined}
            >
              Models
            </AppLink>
            <AppLink
              className={active === 'examples' ? 'nav-examples nav-active' : 'nav-examples'}
              href="/examples"
              prefetch={active === 'playground' || skillLanding ? false : undefined}
            >
              Examples
            </AppLink>
            {overlay && (
              <a className="home-price-link" href="#compare">
                Pricing
              </a>
            )}
            <AppLink
              className={active === 'playground' ? 'nav-playground nav-active' : 'nav-playground'}
              prefetch={false}
              href="/playground"
            >
              Playground
            </AppLink>
            <AppLink
              className={active === 'skills' ? 'nav-skills nav-active' : 'nav-skills'}
              href="/skills"
              prefetch={active === 'playground' || skillLanding ? false : undefined}
            >
              Skills
            </AppLink>
            <AppLink
              className={active === 'docs' ? 'nav-docs nav-active' : 'nav-docs'}
              href="/docs"
              prefetch={active === 'playground' || skillLanding ? false : undefined}
            >
              Docs
            </AppLink>
          </div>
          {docsSearch}
          <div className="header-actions">
            {(!overlay || signedIn) && (
              <button
                type="button"
                className={`header-action header-connect ${signedIn ? 'header-connect-compact' : ''}`}
                data-early-click="open"
                aria-haspopup="dialog"
                aria-label={overlay || docsSearch ? 'Connect agent' : 'Connect an agent'}
                title={overlay || docsSearch ? 'Connect agent' : 'Connect an agent'}
                onClick={(event) => openSetup(event.currentTarget)}
              >
                <span className="header-connect-icon" aria-hidden="true">
                  {overlay || docsSearch ? <McpIcon /> : <Icon name="spark" size={14} />}
                </span>
                <span className="header-connect-full">
                  {overlay || docsSearch ? 'Connect agent' : 'Connect an agent'}
                </span>
                <span className="header-connect-short" aria-hidden="true">
                  Agent
                </span>
              </button>
            )}
            {signedIn ? (
              <>
                {showBilling &&
                  (zeroBalanceReady && balance ? (
                    <HeaderZeroBalanceLink
                      href={billingHref}
                      balance={balance}
                      onClick={handleBillingLinkClick}
                      onPlayground={onPlayground}
                      onNavigate={() => {
                        setAccountOpen(false);
                        closeMobileNav();
                      }}
                    />
                  ) : (
                    <HeaderBalanceLink
                      href={billingHref}
                      balance={balance}
                      balanceStatus={balanceStatus}
                      onClick={handleBillingLinkClick}
                    />
                  ))}
                <div className="header-account" ref={accountRef}>
                  <button
                    ref={accountTriggerRef}
                    type="button"
                    className="header-action header-account-trigger og-private-content ph-no-capture"
                    aria-haspopup="menu"
                    aria-expanded={accountOpen}
                    aria-label={`Account menu for ${workspaceLabel}`}
                    onClick={(event) => {
                      closeMobileNav();
                      if (!accountOpen) {
                        if (event.detail === 0) menuFocusRef.current = 'first';
                        headerSession.refreshBalance();
                      }
                      setAccountOpen((open) => !open);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        closeMobileNav();
                        if (!accountOpen) {
                          headerSession.refreshBalance();
                          menuFocusRef.current = event.key === 'ArrowUp' ? 'last' : 'first';
                          setAccountOpen(true);
                        }
                      }
                    }}
                  >
                    <UserAvatar
                      avatarUrl={accountDisplay.avatarUrl}
                      monogram={workspaceMonogram}
                      size={24}
                      className="header-account-mark"
                    />
                    <span className="header-account-name og-private-text">{workspaceLabel}</span>
                    <span className="header-account-chevron" aria-hidden="true">
                      <Icon name="chevron" size={11} />
                    </span>
                  </button>
                  {accountOpen && (
                    <div
                      ref={accountMenuRef}
                      className="header-account-menu"
                      role="menu"
                      aria-label="Workspace account"
                    >
                      <div className="header-menu-section header-menu-identity og-private-content ph-no-capture">
                        <div className="header-menu-kicker">
                          <span className="eyebrow">{accountDisplay.menuKicker}</span>
                          {session?.role && (
                            <span className="header-role-pill">{session.role}</span>
                          )}
                        </div>
                        <div className="header-menu-identity-row">
                          <UserAvatar
                            avatarUrl={accountDisplay.avatarUrl}
                            monogram={workspaceMonogram}
                            size={30}
                            className="header-menu-avatar"
                          />
                          <div className="header-menu-identity-text">
                            <strong className="header-menu-workspace og-private-text">
                              {accountDisplay.menuPrimary}
                            </strong>
                            {accountDisplay.menuSecondary && (
                              <span className="header-menu-sub og-private-text">
                                {accountDisplay.menuSecondary}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="header-menu-section header-menu-balance">
                        {zeroBalanceReady && (
                          <HeaderAccountMenuFreeRow
                            onPlayground={onPlayground}
                            onNavigate={() => {
                              setAccountOpen(false);
                              closeMobileNav();
                            }}
                          />
                        )}
                        <div className="header-menu-row">
                          <span>Remaining credit</span>
                          <strong className={balanceDisplay.creditTone}>
                            {balanceDisplay.creditText}
                          </strong>
                        </div>
                        {balance && balance.reservedMicros > 0 && (
                          <div className="header-menu-row header-menu-row-sub">
                            <span>Reserved for jobs</span>
                            <span>{formatRemainingUsd(balance.reservedMicros)}</span>
                          </div>
                        )}
                        {showBilling && (
                          <AppLink
                            className="button button-dark button-sm header-menu-topup"
                            href={billingHref}
                            role="menuitem"
                            onClick={handleBillingLinkClick}
                          >
                            <Icon name="plus" size={13} />
                            <span>Add credit</span>
                          </AppLink>
                        )}
                      </div>
                      <div className="header-menu-section header-menu-links">
                        <AppLink href="/app" role="menuitem" onClick={() => setAccountOpen(false)}>
                          <Icon name="grid" size={14} />
                          <span>Dashboard</span>
                        </AppLink>
                        <AppLink
                          href="/app/activity"
                          role="menuitem"
                          onClick={() => setAccountOpen(false)}
                        >
                          <Icon name="activity" size={14} />
                          <span>Activity</span>
                        </AppLink>
                        <AppLink
                          href="/app/keys"
                          role="menuitem"
                          onClick={() => setAccountOpen(false)}
                        >
                          <Icon name="key" size={14} />
                          <span>API keys</span>
                        </AppLink>
                        <AppLink
                          href="/app/providers"
                          role="menuitem"
                          onClick={() => setAccountOpen(false)}
                        >
                          <Icon name="plug" size={14} />
                          <span>Provider keys</span>
                        </AppLink>
                        <AppLink
                          href="/app/apps"
                          role="menuitem"
                          onClick={() => setAccountOpen(false)}
                        >
                          <Icon name="link" size={14} />
                          <span>Agents &amp; AI Tools</span>
                        </AppLink>
                        <AppLink
                          href="/app/workspaces"
                          role="menuitem"
                          onClick={() => setAccountOpen(false)}
                        >
                          <Icon name="layers" size={14} />
                          <span>Workspaces</span>
                        </AppLink>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => openSetup(accountTriggerRef.current)}
                        >
                          <Icon name="spark" size={14} />
                          <span>Agent setup</span>
                        </button>
                      </div>
                      <div className="header-menu-section header-menu-footer">
                        {headerSession?.signOutError && (
                          <p className="header-menu-error" role="alert">
                            {headerSession.signOutError}
                          </p>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          className="header-menu-signout"
                          disabled={headerSession?.signingOut}
                          onClick={async () => {
                            const ok = await headerSession?.signOut();
                            if (ok) setAccountOpen(false);
                          }}
                        >
                          <Icon name="logout" size={14} />
                          <span>{headerSession?.signingOut ? 'Signing out…' : 'Sign out'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : checkingAuthority ? (
              <span
                className="header-action header-checking"
                role="status"
                aria-live="polite"
                data-testid="header-checking"
              >
                Checking…
              </span>
            ) : (
              <div className="header-auth-capsule" data-testid="header-auth-capsule">
                <a
                  className="header-auth-signup"
                  href={remixAuth?.href ?? getApiKeyHref}
                  onClick={remixAuth?.onClick}
                  aria-label={remixAuth ? 'Sign up to remix' : 'Get free API key — Sign up'}
                  rel={
                    remixAuth || getApiKeyHref.startsWith('/auth/login') ? 'nofollow' : undefined
                  }
                >
                  {!remixAuth && (
                    <span className="header-auth-perk" aria-hidden="true">
                      <Icon name="key" size={12} />
                      <span className="header-auth-perk-full">Get free API key</span>
                      <span className="header-auth-perk-short">Free API key</span>
                    </span>
                  )}
                  <span className="header-auth-signup-pill">Sign up</span>
                </a>
                <span className="header-auth-divider" aria-hidden="true" />
                <a
                  className="header-auth-signin"
                  onClick={remixAuth?.onClick}
                  href={signInHref}
                  rel={signInHref.startsWith('/auth/login') ? 'nofollow' : undefined}
                >
                  Sign in
                </a>
              </div>
            )}
            <details className="mobile-nav" ref={mobileNavRef}>
              <summary aria-label="Navigation menu">
                <span className="mobile-nav-label">More</span>
                <span className="mobile-nav-chevron" aria-hidden="true">
                  <Icon name="chevron" size={11} />
                </span>
                <span className="mobile-nav-burger" aria-hidden="true">
                  <Icon name="menu" size={15} />
                </span>
              </summary>
              <div>
                <AppLink href="/models" onClick={closeMobileNav}>
                  Models
                </AppLink>
                <AppLink href="/examples" onClick={closeMobileNav}>
                  Examples
                </AppLink>
                <AppLink href="/playground" onClick={closeMobileNav}>
                  Playground
                </AppLink>
                <AppLink href="/skills" onClick={closeMobileNav}>
                  MCP Skills
                </AppLink>
                {overlay && (
                  <a href="#compare" onClick={closeMobileNav}>
                    Compare prices
                  </a>
                )}
                {showPricing && (
                  <AppLink href="/pricing" onClick={closeMobileNav}>
                    Pricing
                  </AppLink>
                )}
                {signedIn && (
                  <AppLink href="/app" onClick={closeMobileNav}>
                    Dashboard
                  </AppLink>
                )}
                {showBilling && (
                  <AppLink href={billingHref} onClick={closeMobileNav}>
                    Credit &amp; billing
                  </AppLink>
                )}
                <AppLink href="/docs" onClick={closeMobileNav}>
                  Documentation
                </AppLink>
                <AppLink href="/docs/clients" onClick={closeMobileNav}>
                  Agent clients
                </AppLink>
                {showFeedback && (
                  <AppLink href="/feedback" onClick={closeMobileNav}>
                    Private feedback
                  </AppLink>
                )}
                {!signedIn && !checkingAuthority && (
                  <>
                    <a
                      href={getApiKeyHref}
                      rel={getApiKeyHref.startsWith('/auth/login') ? 'nofollow' : undefined}
                      onClick={closeMobileNav}
                    >
                      Get free API key
                    </a>
                    <a
                      href={signInHref}
                      rel={signInHref.startsWith('/auth/login') ? 'nofollow' : undefined}
                      onClick={(event) => {
                        closeMobileNav();
                        remixAuth?.onClick(event);
                      }}
                    >
                      Sign in
                    </a>
                  </>
                )}
                <button
                  type="button"
                  data-early-click="open"
                  onClick={() => openSetup(mobileNavRef.current?.querySelector('summary') ?? null)}
                >
                  {overlay || docsSearch ? 'Connect agent' : 'Connect an agent'}
                </button>
              </div>
            </details>
          </div>
        </nav>
      </div>
    </header>
  );

  return (
    <>
      {overlay ? (
        TopPromotionBanner ? (
          <div className="site-header-overlay-shell">
            {headerElement}
            <TopPromotionBanner overlay />
          </div>
        ) : (
          headerElement
        )
      ) : (
        <>
          {TopPromotionBanner && !skillLanding && <TopPromotionBanner />}
          {headerElement}
        </>
      )}
      {overlay && !signedIn && !checkingAuthority && (
        <HomeActionBar oidcDisabled={oidcDisabled} onConnect={openSetup} />
      )}
      {setup.dialog}
    </>
  );
}

export const heroAgentGuides = [
  { slug: 'claude-code', name: 'Claude Code' },
  { slug: 'codex', name: 'Codex' },
  { slug: 'muse', name: 'Muse' },
  { slug: 'instinct', name: 'Instinct' },
  { slug: 'grok-bot', name: 'Grok Bot' },
  { slug: 'chatgpt', name: 'ChatGPT' },
  { slug: 'claude', name: 'Claude' },
  { slug: 'cursor', name: 'Cursor' },
  { slug: 'openclaw', name: 'OpenClaw' },
  { slug: 'hermes', name: 'Hermes Agent' },
  { slug: 'opencode', name: 'OpenCode' },
  { slug: 'pi', name: 'pi' },
] as const;

function HeroModelBadge({ model, side }: { model: HeroModelPricing; side: 'left' | 'right' }) {
  return (
    <a
      className={`hero-model-badge is-${side}`}
      href={model.seriesHref}
      title={model.priceNote}
      data-testid={`hero-badge-${side}`}
    >
      <ModelIcon modelId={model.modelId} size={15} />
      <span className="hero-badge-name">{model.modelName}</span>
      {(model.resolution || model.priceLabel) && (
        <>
          <span className="hero-badge-sep" aria-hidden="true" />
          <span className="hero-price-group">
            {model.resolution && <span className="hero-price-res">{model.resolution}</span>}
            {model.priceLabel && (
              <span className="hero-price-figures">
                <span className="hero-price-current">{model.priceLabel}</span>
                {model.comparePriceLabel && (
                  <span className="hero-price-compare">{model.comparePriceLabel}</span>
                )}
                {model.discountLabel && (
                  <span
                    className="hero-price-discount"
                    style={{ color: discountColor(model.discountLabel) }}
                  >
                    {heroDiscountLabel(model.discountLabel)}
                  </span>
                )}
              </span>
            )}
          </span>
        </>
      )}
    </a>
  );
}

function HeroComparisonModalFallback({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        closeRef.current?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="modal-backdrop hero-comparison-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-busy="true"
        aria-labelledby="hero-comparison-loading-title"
        className="hero-comparison-modal"
        data-testid="hero-comparison-modal-loading"
      >
        <div className="hero-modal-head">
          <div className="hero-modal-title-group">
            <h2 id="hero-comparison-loading-title">Loading comparison</h2>
          </div>
          <div className="hero-modal-head-actions">
            <button
              ref={closeRef}
              type="button"
              className="hero-modal-chip-btn"
              onClick={onClose}
              aria-label="Close comparison"
            >
              Close <Icon name="close" size={14} />
            </button>
          </div>
        </div>
        <div className="hero-modal-loading" role="status" aria-live="polite">
          Loading side-by-side comparison…
        </div>
      </section>
    </div>,
    document.body,
  );
}

function HomeSignup({
  oidcDisabled,
  compact = false,
}: {
  oidcDisabled: boolean;
  compact?: boolean;
}) {
  const initialSignup = usePublicSignup();
  const signupHref = initialSignup?.href ?? buildLoginHref({ returnTo: '/playground' });
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const pending = webEditionClient.usePromotionsPending?.() ?? false;
  // Only the initial lookup may use the anonymous snapshot. An explicit
  // negative result must win, including when the offer has just ended.
  const candidate = pending ? initialSignup?.offer : promotionBanner;
  const offer = hasGenerationOffer(candidate) ? candidate : null;
  if (webEditionClient.edition !== 'ee' || oidcDisabled) {
    const href = oidcDisabled ? '/app/keys' : buildLoginHref({ returnTo: '/app/keys' });
    return (
      <a
        className="button button-dark hero-primary-cta"
        href={href}
        rel={href.startsWith('/auth/login') ? 'nofollow' : undefined}
      >
        Get free API key <Icon name="arrow" size={16} />
      </a>
    );
  }
  return (
    <div className="generation-signup">
      <a
        className="button button-dark hero-primary-cta"
        href={offer?.ctaHref ?? signupHref}
        rel="nofollow"
      >
        {offer ? generationSignupLabel : signupLabel}
        {compact && <small>{noCardNote}</small>} <Icon name="arrow" size={16} />
      </a>
      {!compact && <SignupNote offer={offer} />}
    </div>
  );
}

function HomeActionBar({
  oidcDisabled,
  onConnect,
}: {
  oidcDisabled: boolean;
  onConnect: (opener: HTMLElement, copyBlocked: boolean) => void;
}) {
  const [pastHero, setPastHero] = useState(false);
  useEffect(() => {
    const hero = document.getElementById('home-hero');
    if (!hero || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) setPastHero(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);

  if (!pastHero) return null;
  return (
    <div className="home-action-bar" role="group" aria-label="Get started">
      <ConnectAgentButton onConnect={onConnect} source="floating" />
      <HomeSignup oidcDisabled={oidcDisabled} compact />
    </div>
  );
}

export function HomeHero({
  heroVideoUrl,
  heroPosterUrl,
  comparisons = [],
}: {
  heroVideoUrl?: string;
  heroPosterUrl?: string;
  comparisons?: HeroComparisonItem[];
}) {
  const publicOrigin = usePublicOrigin();
  const headerSession = useHeaderSession();
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const signedIn = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const showSignupIngress = !signedIn && !checkingAuthority;
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const setupPrompt = publicSetupPrompt(publicOrigin);
  const setup = useAgentSetup();
  const homeCopy = useHomeAgentCopyState();
  const [sequenceIndex, setSequenceIndex] = useState(0);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const HeroMedia = webEditionClient.HeroMedia;
  const HeroSplitMedia = webEditionClient.HeroSplitMedia;
  const HeroComparisonModal = webEditionClient.HeroComparisonModal;
  const hasComparisons = comparisons.length > 0 && Boolean(HeroSplitMedia && HeroComparisonModal);
  const activeClip = hasComparisons ? comparisons[sequenceIndex % comparisons.length] : undefined;
  const nextClip =
    hasComparisons && comparisons.length > 1
      ? comparisons[(sequenceIndex + 1) % comparisons.length]
      : undefined;

  const setProgressBar = useCallback((percent: number) => {
    const fill = progressFillRef.current;
    if (!fill) return;
    const clamped = Math.max(0, Math.min(100, percent));
    fill.style.transform = `scaleX(${(clamped / 100).toFixed(4)})`;
  }, []);

  const advanceClip = useCallback(() => {
    if (comparisons.length <= 1) return;
    setProgressBar(0);
    setSequenceIndex((prev) => (prev + 1) % comparisons.length);
  }, [comparisons.length, setProgressBar]);

  return (
    <section
      id="home-hero"
      className={`hero${hasComparisons ? ' hero-has-comparisons' : ''}`}
      aria-labelledby="home-title"
    >
      <div className="hero-copy">
        <h1 id="home-title">
          <span className="hero-hl hero-hl--price">Cheapest</span> image, video, audio, 3D &amp;
          world <br />
          MCP &amp; API. <span className="hero-hl hero-hl--payg">Pay as you go.</span>
        </h1>
        <p>
          One API &amp; MCP for Seedance, Kling, GPT Image, Nano Banana and more — works on Claude
          (Mobile &amp; Desktop) &amp; ChatGPT web.{' '}
          <span>0% direct markup, free to start, no subscription.</span>
        </p>
        {showSignupIngress && (
          <>
            <div className="hero-cta-row">
              <ConnectAgentButton onConnect={setup.open} />
              <HomeSignup oidcDisabled={oidcDisabled} />
            </div>
            <PostCopySignupBanner
              surface="home_hero"
              compact
              visible={homeCopy.postCopyVisible}
              onDismiss={homeCopy.dismissPostCopy}
              className="hero-post-copy"
            />
          </>
        )}
        <div className="hero-setup-links">
          <a href="#compare">
            Compare prices <span aria-hidden="true">↓</span>
          </a>
          <a
            href="/docs/mcp"
            aria-haspopup="dialog"
            onClick={(event) => {
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.button !== 0
              )
                return;
              event.preventDefault();
              setup.open(event.currentTarget);
            }}
          >
            MCP setup
          </a>
          <a href="/docs/quickstart">API docs</a>
        </div>
        {setup.dialog}
      </div>

      {activeClip && HeroSplitMedia ? (
        <div className="hero-reel">
          <HeroSplitMedia
            clip={activeClip}
            nextClip={nextClip}
            paused={modalOpen || !!setup.dialog}
            loopSingle={comparisons.length === 1}
            onEnded={advanceClip}
            onProgress={setProgressBar}
          />
          <button
            className="hero-reel-trigger"
            data-early-click="open"
            type="button"
            aria-haspopup="dialog"
            aria-label="View the shared prompt and full comparison"
            onClick={() => setModalOpen(true)}
          />
          <HeroModelBadge model={activeClip.left} side="left" />
          <HeroModelBadge model={activeClip.right} side="right" />
        </div>
      ) : HeroMedia ? (
        <HeroMedia videoUrl={heroVideoUrl} posterUrl={heroPosterUrl} />
      ) : (
        <div className="hero-media" aria-hidden="true">
          <Image src="/hero-poster.png" alt="" fill priority sizes="100vw" quality={85} />
          <div className="hero-scrim" />
        </div>
      )}

      {activeClip ? (
        <div className="hero-prompt-dock" data-testid="hero-prompt-dock" data-early-click="open">
          <div className="hero-prompt-capsule">
            <button
              type="button"
              className="hero-prompt-trigger"
              onClick={() => setModalOpen(true)}
              aria-label={`${activeClip.shortPrompt} — inspect shared input and comparison videos`}
            >
              <img
                className="hero-prompt-thumb"
                src={activeClip.media.inputThumbWebp}
                alt=""
                width={34}
                height={34}
                loading="lazy"
                decoding="async"
              />
              <span className="hero-prompt-line">{activeClip.shortPrompt}</span>
            </button>
            <button
              type="button"
              className="hero-prompt-generate"
              onClick={() => setModalOpen(true)}
            >
              Generate
            </button>
            <div className="hero-prompt-progress" aria-hidden="true">
              <div ref={progressFillRef} className="hero-prompt-progress-fill" />
            </div>
          </div>
        </div>
      ) : (
        <a className="hero-explore" href="/models">
          Explore models <span aria-hidden="true">↗</span>
        </a>
      )}

      {modalOpen && activeClip && HeroComparisonModal && (
        <Suspense fallback={<HeroComparisonModalFallback onClose={() => setModalOpen(false)} />}>
          <HeroComparisonModal
            clip={activeClip}
            agentPrompt={setupPrompt}
            agentGuides={heroAgentGuides}
            onClose={() => setModalOpen(false)}
          />
        </Suspense>
      )}
    </section>
  );
}

export type LatencyPercentile = 'p50' | 'p75' | 'p90' | 'p95' | 'p99';
const percentiles: LatencyPercentile[] = ['p50', 'p75', 'p90', 'p95', 'p99'];

export function hasCompletionSamples(observation?: RouteMetrics): boolean {
  return (
    !!observation &&
    observation.sampleCount > 0 &&
    percentiles.some((percentile) => observation[`${percentile}CompletionMs`] != null)
  );
}

export function useRouteMetrics(enabled = true): RouteMetrics[] {
  const [metrics, setMetrics] = useState<RouteMetrics[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch('/api/metrics', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (response.ok) {
          const body = await response.json();
          if (Array.isArray(body.data)) setMetrics(body.data);
        }
      })
      .catch(() => {
        /* Unavailable measurements remain unknown. */
      });
    return () => controller.abort();
  }, [enabled]);
  return metrics;
}

export function PercentileControl({
  value,
  onChange,
}: {
  value: LatencyPercentile;
  onChange: (value: LatencyPercentile) => void;
}) {
  return (
    <div className="latency-control">
      <span>Attempt completion</span>
      <div className="percentile-options" role="group" aria-label="Latency percentile">
        {percentiles.map((percentile) => (
          <button
            key={percentile}
            aria-pressed={value === percentile}
            onClick={() => onChange(percentile)}
          >
            {percentile.toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  );
}

function ProviderTariff({
  route,
  selectedOperation,
}: {
  route: Route;
  selectedOperation?: Operation;
}) {
  const published = routePublishedPricingForOperation(route, selectedOperation);
  if (!published) return null;
  const source = published.source;
  const conditions = Array.from(
    new Set([...(published.conditions ?? []), ...(source.note ? [source.note] : [])]),
  );
  const checked = `Checked ${source.checkedAt}`;
  const hoverDetails = [published.summary, ...conditions, checked].filter(Boolean).join('\n');
  return (
    <details className="price-details tariff-only">
      <summary title={hoverDetails}>
        <span className="tariff-summary">{published.summary}</span>
      </summary>
      <div className="price-detail-body">
        <p className="published-tariff">{published.summary}</p>
        <p>
          {route.operations.includes('code-to-video')
            ? 'You pay for what the job uses. The estimate shows a usual price first.'
            : 'Published tariff · exact request cost unqualified'}
        </p>
        {conditions.length > 0 && (
          <ul>
            {conditions.map((condition) => (
              <li key={condition}>{condition}</li>
            ))}
          </ul>
        )}
        <p>{checked}</p>
        <a href={source.url} target="_blank" rel="noreferrer">
          Price source ↗
        </a>
      </div>
    </details>
  );
}

function ProviderPrice({
  route,
  resolution,
  modality,
  selectedOperation,
  cheapestHighlight,
  savings,
  promotionPreview,
}: {
  route: Route;
  resolution: string;
  modality: Model['modality'];
  selectedOperation?: Operation;
  cheapestHighlight?: CheapestRouteHighlight;
  savings?: RateSaving[];
  promotionPreview?: WebRoutePromotionPreview | null;
}) {
  const effectiveOperation =
    selectedOperation ?? (route.operations.length === 1 ? route.operations[0] : undefined);
  const published = routePublishedPricingForOperation(route, effectiveOperation);
  const resolved = resolveDisplayedRouteRate(route, resolution, modality, selectedOperation);
  const isCheapest = isDisplayedRateCheapest(cheapestHighlight, resolved, selectedOperation);
  const rate = resolved?.rate;
  const qualifiedRate = resolved?.qualified;
  const source = resolved?.source ?? published?.source ?? route.pricingSource;
  const samePriceOperations =
    !selectedOperation && resolved && rate?.operation && route.operations.length > 1
      ? sortOperations(route.operations).filter((operation) => {
          const opResolved = resolveDisplayedRouteRate(route, resolution, modality, operation);
          return (
            opResolved !== null &&
            opResolved.rate.unit === rate.unit &&
            opResolved.rate.resolution.toLowerCase() === rate.resolution.toLowerCase() &&
            opResolved.rate.usdMicros === rate.usdMicros &&
            (opResolved.quality ?? '') === (resolved.quality ?? '') &&
            opResolved.qualified === resolved.qualified
          );
        })
      : [];
  const operationScopeNote =
    !selectedOperation && rate?.operation && route.operations.length > 1
      ? `Applies to: ${(samePriceOperations.length ? samePriceOperations : [rate.operation]).map(operationLabel).join(', ')}. Other operations may have different or unqualified pricing.`
      : null;
  const promoted =
    promotionPreview &&
    (promotionPreview.coversFullCost ||
      (Number.isFinite(promotionPreview.discountBps) &&
        Math.trunc(promotionPreview.discountBps) > 0));
  // A promotion already has its own badge. Never stack it with list-rate savings.
  const saving = promoted
    ? undefined
    : displayedRateSaving(
        savings,
        resolved,
        selectedOperation
          ? [selectedOperation]
          : samePriceOperations.length
            ? samePriceOperations
            : rate?.operation
              ? [rate.operation]
              : route.operations,
      );
  const savingNote =
    saving && rate
      ? discountLabel(saving.percent) +
        ' the highest published rate for ' +
        operationLabel(saving.operation).toLowerCase() +
        (saving.resolved.quality ? ' at ' + saving.resolved.quality + ' quality' : '') +
        ' (' +
        saving.highestLabels.join(', ') +
        ' · ' +
        formatRouteUnitPrice(saving.highestMicros, rate.unit, saving.highestApproximate) +
        ').'
      : null;
  const conditions = Array.from(
    new Set([
      ...(savingNote ? [savingNote] : []),
      ...(rate
        ? rate.resolution
          ? [`Resolution: ${rate.resolution}`]
          : []
        : [
            selectedOperation
              ? `No per-output price for ${operationLabel(selectedOperation)} at this resolution.`
              : 'No per-output price for this selection.',
          ]),
      ...(operationScopeNote ? [operationScopeNote] : []),
      ...(rate?.note ? [rate.note] : []),
      ...(published?.conditions ?? []),
      ...(source.note && !rate?.note ? [source.note] : []),
    ]),
  );
  const checked = `Checked ${source.checkedAt}`;
  const hoverDetails = [published?.summary, ...conditions, checked].filter(Boolean).join('\n');
  const unitLabel = rate
    ? formatRateUnitShort(rate.unit)
    : modality === 'image'
      ? 'image'
      : modality === '3d'
        ? 'model'
        : modality === 'world'
          ? 'session sec'
          : 'sec';
  return (
    <details className="price-details" data-cheapest={isCheapest ? 'true' : undefined}>
      <summary
        title={hoverDetails}
        aria-label={rate ? undefined : `${resolution} price unavailable`.trim()}
      >
        {resolution && <span className="price-resolution">{resolution}</span>}
        <span className="price-amount">
          <span className="price-number">
            {rate ? (
              promoted ? (
                <>
                  <s className="price-list-strike">
                    {resolved?.approximate && '≈'}
                    {usd(rate.usdMicros)}
                  </s>
                  <strong className="price-promo-effective">
                    {promotionPreview.coversFullCost
                      ? '$0.00'
                      : `${resolved?.approximate ? '≈' : ''}${usd(
                          applyWebPromotionDiscountMicros(rate.usdMicros, promotionPreview),
                        )}`}
                  </strong>
                  <small>/ {unitLabel}</small>
                </>
              ) : (
                <>
                  <strong>
                    {resolved?.approximate && '≈'}
                    {usd(rate.usdMicros)}
                  </strong>
                  <small>/ {unitLabel}</small>
                </>
              )
            ) : (
              <span className="unknown-price">—</span>
            )}
          </span>
          {saving && <DiscountBadge percent={saving.percent} upTo={saving.upTo} />}
        </span>
      </summary>
      <div className="price-detail-body">
        {published && <p className="published-tariff">{published.summary}</p>}
        {published && !qualifiedRate && <p>Published tariff · exact request cost unqualified</p>}
        <ul>
          {conditions.map((condition) => (
            <li key={condition}>{condition}</li>
          ))}
        </ul>
        <p>{checked}</p>
        <a href={source.url} target="_blank" rel="noreferrer">
          Price source ↗
        </a>
      </div>
    </details>
  );
}

function CheapestBadge({
  highlight,
  tooltipId,
  open,
  pinned,
  placement,
  selectedOperation,
  onOpen,
  onClose,
  onUnpin,
  onToggle,
}: {
  highlight: CheapestRouteHighlight;
  tooltipId: string;
  open: boolean;
  pinned: boolean;
  placement: 'up' | 'down';
  selectedOperation?: Operation;
  onOpen: () => void;
  onClose: () => void;
  onUnpin: () => void;
  onToggle: () => void;
}) {
  return (
    <div
      className="cheapest-badge-wrap"
      onMouseEnter={onOpen}
      onMouseLeave={(event) => {
        if (open && !pinned && !event.currentTarget.matches(':focus-within')) onClose();
      }}
      onFocus={onOpen}
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) {
          if (event.currentTarget.matches(':hover')) onUnpin();
          else onClose();
        }
      }}
    >
      <button
        type="button"
        className="cheapest-trigger"
        aria-describedby={tooltipId}
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="cheapest-tag">
          Cheapest<span className="cheapest-list-qualifier"> list rate</span>
        </span>
        <span className="sr-only"> · {highlight.savingsLabel}</span>
        <span aria-hidden="true">ⓘ</span>
      </button>
      <div
        className="cheapest-tooltip"
        id={tooltipId}
        role="tooltip"
        data-open={open}
        data-placement={placement}
      >
        <p className="cheapest-tooltip-title">
          {highlight.isTied
            ? `Tied cheapest across ${highlight.comparisons[0]!.tiedCheapestCount} routes`
            : 'Cheapest vs highest priced route'}
        </p>
        <ul className="cheapest-tooltip-list">
          {highlight.comparisons.map((entry) => {
            const scope = formatComparisonScope(entry, selectedOperation);
            const cheapestPrice = formatRouteUnitPrice(
              entry.cheapestMicros,
              entry.unit,
              entry.cheapestApproximate,
            );
            const highestPrice = formatRouteUnitPrice(
              entry.mostExpensiveMicros,
              entry.unit,
              entry.mostExpensiveApproximate,
            );
            const highestName = entry.mostExpensiveLabels.join(', ');
            return (
              <li key={`${entry.resolution}-${entry.quality ?? ''}-${entry.operations.join(',')}`}>
                <span className="cheapest-tooltip-scope">
                  {scope} ·{' '}
                  <strong style={{ color: discountColor(entry.percentOff) }}>
                    {discountLabel(entry.percentOff)}
                  </strong>
                </span>
                <span className="cheapest-tooltip-compare">
                  {cheapestPrice} vs {highestName} ({highestPrice})
                </span>
              </li>
            );
          })}
        </ul>
        <p className="cheapest-tooltip-note">
          {highlight.usesPublishedEstimates
            ? 'Compares estimates at matching resolution and feature; actual charges vary.'
            : 'Compares published list rates at matching resolution and feature; excludes additional input charges.'}
        </p>
      </div>
    </div>
  );
}

function RouteFeatureBadges({
  route,
  selectedOperation,
  dedicated,
}: {
  route: Route;
  selectedOperation?: Operation;
  dedicated: boolean;
}) {
  const descriptor = describeRouteFeatures(route);
  return (
    <div className="route-features" aria-label="Supported features">
      {descriptor.operations.map((operation) => {
        const isActive = selectedOperation === operation;
        return (
          <span
            key={operation}
            className={`route-feature-pill${dedicated ? ' is-dedicated' : ''}${isActive ? ' is-active' : ''}`}
            data-operation={operation}
          >
            {operationLabel(operation)}
          </span>
        );
      })}
      {descriptor.featureLabel && (
        <span className="route-feature-pill is-subfeature" data-feature-id={route.feature?.id}>
          {descriptor.featureLabel}
        </span>
      )}
    </div>
  );
}

export function ProviderTable({
  model,
  routes,
  catalog,
  onTry,
  tryHref,
  metrics,
  percentile,
  feature,
  order = 'official',
}: {
  feature?: Operation | 'all';
  order?: 'official' | 'name' | 'latency';
  model: Model;
  routes: Route[];
  catalog: Catalog;
  onTry?: (routeId: string, operation?: Operation) => void;
  tryHref?: (routeId: string, operation?: Operation) => string;
  metrics?: RouteMetrics[];
  percentile?: LatencyPercentile;
}) {
  const providerTooltipPrefix = useId();
  const cheapestTooltipPrefix = useId();
  const [activeProviderTooltip, setActiveProviderTooltip] = useState<string | null>(null);
  const [activeCheapestTooltip, setActiveCheapestTooltip] = useState<{
    id: string;
    pinned: boolean;
  } | null>(null);
  const [openTryMenuRouteId, setOpenTryMenuRouteId] = useState<string | null>(null);
  const [localFeature, setSelectedFeature] = useState<Operation | 'all'>('all');
  const selectedFeature = feature ?? localFeature;
  useEffect(() => {
    if (!activeProviderTooltip && !activeCheapestTooltip) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActiveProviderTooltip(null);
        setActiveCheapestTooltip(null);
      }
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [activeProviderTooltip, activeCheapestTooltip]);
  const [localPercentile, setLocalPercentile] = useState<LatencyPercentile>('p50');
  const matchRoutePromotion = webEditionClient.useRoutePromotionMatcher?.();
  const RoutePromotionBadge = webEditionClient.RoutePromotionBadge;
  const localMetrics = useRouteMetrics(metrics === undefined);
  const observations = metrics ?? localMetrics;
  const selectedPercentile = percentile ?? localPercentile;
  const deployments = new Map(catalog.deployments.map((item) => [item.id, item]));
  const availableOperations = sortOperations(routes.flatMap((route) => route.operations));
  const activeOperation =
    selectedFeature !== 'all' && availableOperations.includes(selectedFeature)
      ? selectedFeature
      : undefined;
  const hasFeatureDistinctions = variantHasFeatureDistinctions(routes);
  const deploymentTotals = new Map<string, number>();
  for (const route of routes)
    deploymentTotals.set(route.deploymentId, (deploymentTotals.get(route.deploymentId) ?? 0) + 1);
  const hasSplitDeployment = [...deploymentTotals.values()].some((count) => count > 1);
  const visibleRoutes = activeOperation
    ? routes.filter((route) => route.operations.includes(activeOperation))
    : routes;
  const hasDisclosedRegions = visibleRoutes.some((route) =>
    isDisclosedRegion(deployments.get(route.deploymentId)?.endpointRegion),
  );
  const groupedRows = buildProviderRouteRows(visibleRoutes, deployments, model.authorProviderIds);
  const { highlights: cheapestHighlights, discounts } = computeRoutePriceComparisons(
    visibleRoutes,
    model,
    catalog,
    activeOperation,
  );
  const sampledRoutes = new Map(
    observations.filter((item) => item.sampleCount > 0).map((item) => [item.routeId, item]),
  );
  if (order !== 'official') {
    // Sort whole deployments so sibling operations remain contiguous.
    const names = new Map(catalog.providers.map((p) => [p.id, p.name]));
    const rank = new Map<string, number>();
    for (const r of visibleRoutes) {
      const value = sampledRoutes.get(r.id)?.[`${selectedPercentile}CompletionMs`];
      if (value != null)
        rank.set(r.deploymentId, Math.min(rank.get(r.deploymentId) ?? Infinity, value));
    }
    const name = (id: string) => names.get(deployments.get(id)?.providerId ?? '') ?? id;
    groupedRows.sort(({ route: a }, { route: b }) =>
      order === 'name'
        ? name(a.deploymentId).localeCompare(name(b.deploymentId), 'en')
        : (rank.get(a.deploymentId) ?? Infinity) - (rank.get(b.deploymentId) ?? Infinity),
    );
  }
  const showCompletion = visibleRoutes.some((route) =>
    hasCompletionSamples(sampledRoutes.get(route.id)),
  );
  const showSuccessRate = visibleRoutes.some(
    (route) => sampledRoutes.get(route.id)?.technicalSuccessRate != null,
  );
  const metricColumnCount = Number(showCompletion) + Number(showSuccessRate);
  useEffect(() => {
    setOpenTryMenuRouteId(null);
  }, [metricColumnCount]);
  return (
    <div className="providers-view">
      {feature === undefined && (
        <div className="table-topline">
          <div className="table-topline-summary">
            <p>
              {hasSplitDeployment
                ? 'Every regional deployment and feature-specific route is listed separately; split routes are grouped by deployment.'
                : 'Every regional deployment is its own route.'}
            </p>
            {availableOperations.length > 1 && (
              <div className="feature-filter" role="group" aria-label="Filter routes by feature">
                <button
                  type="button"
                  aria-pressed={activeOperation === undefined}
                  onClick={() => {
                    setSelectedFeature('all');
                    setActiveCheapestTooltip(null);
                    setOpenTryMenuRouteId(null);
                  }}
                >
                  All ({routes.length})
                </button>
                {availableOperations.map((operation) => (
                  <button
                    key={operation}
                    type="button"
                    aria-pressed={activeOperation === operation}
                    onClick={() => {
                      setSelectedFeature(operation);
                      setActiveCheapestTooltip(null);
                      setOpenTryMenuRouteId(null);
                    }}
                  >
                    {operationLabel(operation)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {percentile === undefined && showCompletion && (
            <div className="table-controls">
              <PercentileControl value={localPercentile} onChange={setLocalPercentile} />
            </div>
          )}
        </div>
      )}
      <div className="route-table-wrap" data-metric-cols={metricColumnCount}>
        <table className="route-table">
          <thead>
            <tr>
              <th scope="col">
                {hasFeatureDistinctions
                  ? 'Provider / feature route'
                  : hasDisclosedRegions
                    ? 'Provider / endpoint region'
                    : 'Provider'}
              </th>
              <th scope="col">Published price</th>
              {showCompletion && <th scope="col">Attempt completion</th>}
              {showSuccessRate && <th scope="col">Success rate</th>}
              <th scope="col" className="route-actions-th">
                <span className="sr-only">Try route</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {groupedRows.map((row, rowIndex) => {
              const { route, deploymentGroupSize, isGroupStart, isGroupContinuation, isGroupEnd } =
                row;
              const deployment = deployments.get(route.deploymentId);
              const provider = catalog.providers.find((p) => p.id === deployment?.providerId);
              if (!deployment || !provider) return null;
              const observation = sampledRoutes.get(route.id);
              const duration = observation?.[`${selectedPercentile}CompletionMs`];
              const success = observation?.technicalSuccessRate;
              const cheapest = cheapestHighlights.get(route.id);
              const cheapestTooltipId = `${cheapestTooltipPrefix}-${route.id}`;
              const cheapestPlacement =
                rowIndex === groupedRows.length - 1 && groupedRows.length > 1 ? 'up' : 'down';
              const discriminator = routeFeatureDiscriminator(route, routes, activeOperation);
              const handoffOperation =
                activeOperation ??
                (route.operations.length === 1 ? route.operations[0] : undefined);
              const actionFeature = activeOperation
                ? (route.feature?.label ?? operationLabel(activeOperation))
                : discriminator;
              const disclosedRegion = regionName(deployment);
              const routeMenuLabel = [provider.name, disclosedRegion, actionFeature]
                .filter(Boolean)
                .join(' · ');
              const tryActionLabel = ['Try', provider.name, disclosedRegion, actionFeature, 'route']
                .filter(Boolean)
                .join(' ');
              const copyOperation = handoffOperation ?? route.operations[0];
              const endpointKnown = disclosedRegion !== null;
              const scope =
                deployment.scope === 'undisclosed' ? null : scopeNames[deployment.scope];
              const evidence = withAudioOperationEvidence(route, activeOperation);
              const verification = evidence.liveVerification;
              const verified = verification
                ? `Verified on ${verification.checkedAt} for ${(verification.operations ?? [verification.operation]).map((operation) => operationNames[operation].toLowerCase()).join(' and ')}${verification.resolution ? ` at ${verification.resolution}` : ''}${verification.duration === undefined ? '' : ` and ${verification.duration}s`}.`
                : evidence.status === 'documented'
                  ? 'Documented by the provider.'
                  : null;
              // When the whole model ends, the notice above the table says it for every route.
              const removal = route.retirement?.scope === 'route' ? route.retirement : undefined;
              const providerTooltip =
                [verified, removal && routeRetirementNotice(removal)].filter(Boolean).join(' ') ||
                null;
              const closing = removal && (
                <span className="provider-model-name">Closes {routeClosesAt(removal)}</span>
              );
              const providerTooltipId = `${providerTooltipPrefix}-${route.id}`;
              const opResolutions = routeResolutionsForOperation(route, activeOperation);
              const resolutions = opResolutions.length ? opResolutions : [''];
              const hasResolutionRate = resolutions.some(
                (resolution) =>
                  resolveDisplayedRouteRate(route, resolution, model.modality, activeOperation) !=
                  null,
              );
              const isGrouped = deploymentGroupSize > 1;
              const groupState = !isGrouped
                ? 'single'
                : isGroupStart
                  ? 'start'
                  : isGroupEnd
                    ? 'end'
                    : 'middle';
              const showFeatureBadges =
                isGrouped || hasFeatureDistinctions || Boolean(route.feature);
              const isDedicatedRoute =
                isGrouped ||
                (deploymentTotals.get(route.deploymentId) ?? 1) > 1 ||
                (availableOperations.length > 1 && route.operations.length === 1);
              return (
                <tr
                  key={route.id}
                  data-route-id={route.id}
                  data-deployment-id={route.deploymentId}
                  data-route-group={groupState}
                  data-cheapest-route={cheapest ? 'true' : undefined}
                  className={isGrouped ? `route-group-row route-group-${groupState}` : undefined}
                >
                  <td>
                    {!isGroupContinuation && (
                      <div
                        className="provider-region"
                        onMouseEnter={
                          providerTooltip
                            ? () => setActiveProviderTooltip(providerTooltipId)
                            : undefined
                        }
                        onMouseLeave={(event) => {
                          if (
                            activeProviderTooltip === providerTooltipId &&
                            !event.currentTarget.matches(':focus-within')
                          )
                            setActiveProviderTooltip(null);
                        }}
                        onFocus={
                          providerTooltip
                            ? () => setActiveProviderTooltip(providerTooltipId)
                            : undefined
                        }
                        onBlur={(event) => {
                          if (
                            activeProviderTooltip === providerTooltipId &&
                            !event.currentTarget.contains(event.relatedTarget) &&
                            !event.currentTarget.matches(':hover')
                          )
                            setActiveProviderTooltip(null);
                        }}
                      >
                        <div className="provider-name">
                          <span className="provider-initial" aria-hidden="true">
                            <ProviderIcon
                              providerId={provider.id}
                              fallback={provider.name.slice(0, 1)}
                              size={15}
                            />
                          </span>
                          <a
                            href={provider.website}
                            target="_blank"
                            rel="noreferrer"
                            aria-describedby={providerTooltip ? providerTooltipId : undefined}
                          >
                            <strong>{provider.name}</strong>
                          </a>
                          {model.authorProviderIds.includes(provider.id) && (
                            <span
                              className="official-tag"
                              title={`Operated by ${model.creator}, the author of this exact variant`}
                            >
                              Official
                            </span>
                          )}
                          {isGrouped && (
                            <span className="route-group-count">
                              {deploymentGroupSize} feature routes
                            </span>
                          )}
                          {!isGrouped && evidence.status !== 'documented' && (
                            <span className="route-state">
                              <i />
                              {evidence.status === 'live-verified' ? 'Verified' : 'Retired'}
                            </span>
                          )}
                        </div>
                        {!isGrouped &&
                          route.providerModelName &&
                          route.providerModelName !== model.name && (
                            <span className="provider-model-name">
                              Listed as {route.providerModelName}
                            </span>
                          )}
                        {!isGrouped && closing}
                        {(endpointKnown || scope) && (
                          <div className="region-line">
                            {endpointKnown && (
                              <span
                                className="endpoint-region"
                                data-region={deployment.endpointRegion}
                              >
                                <Icon name="globe" size={12} />
                                {deployment.endpointRegion === 'global'
                                  ? 'Global endpoint'
                                  : `Endpoint: ${disclosedRegion}`}
                              </span>
                            )}
                            {scope && <span className="scope-tag">Inference scope: {scope}</span>}
                          </div>
                        )}
                        {providerTooltip && (
                          <span
                            className="provider-tooltip"
                            id={providerTooltipId}
                            role="tooltip"
                            data-open={activeProviderTooltip === providerTooltipId}
                          >
                            {providerTooltip}
                          </span>
                        )}
                      </div>
                    )}
                    {isGrouped ? (
                      <div
                        className={`route-branch${isGroupContinuation ? ' is-continuation' : ' is-start'}`}
                      >
                        <div className="route-branch-header">
                          {isGroupContinuation && (
                            <span className="sr-only">{provider.name} — </span>
                          )}
                          <RouteFeatureBadges
                            route={route}
                            selectedOperation={activeOperation}
                            dedicated={isDedicatedRoute}
                          />
                          {evidence.status !== 'documented' && (
                            <span className="route-state">
                              <i />
                              {evidence.status === 'live-verified' ? 'Verified' : 'Retired'}
                            </span>
                          )}
                        </div>
                        {route.providerModelName && route.providerModelName !== model.name && (
                          <span className="provider-model-name">
                            Listed as {route.providerModelName}
                          </span>
                        )}
                        {closing}
                        {route.feature?.summary && (
                          <span className="route-feature-summary">{route.feature.summary}</span>
                        )}
                        {hasPlaceholderRegion(route.id) ? (
                          <CopyButton
                            text={route.id}
                            label="Copy route ID"
                            manualCopyLabel="Route ID"
                          />
                        ) : (
                          <code className="route-id" title={route.id}>
                            {route.id}
                          </code>
                        )}
                      </div>
                    ) : (
                      <>
                        {showFeatureBadges && (
                          <RouteFeatureBadges
                            route={route}
                            selectedOperation={activeOperation}
                            dedicated={isDedicatedRoute}
                          />
                        )}
                        {route.feature?.summary && (
                          <span className="route-feature-summary">{route.feature.summary}</span>
                        )}
                        {hasPlaceholderRegion(route.id) ? (
                          <CopyButton
                            text={route.id}
                            label="Copy route ID"
                            manualCopyLabel="Route ID"
                          />
                        ) : (
                          <code className="route-id" title={route.id}>
                            {route.id}
                          </code>
                        )}
                      </>
                    )}
                  </td>
                  <td className="price-cell">
                    {(() => {
                      const promoTarget: WebRoutePromotionTarget = {
                        routeId: route.id,
                        modelId: model.id,
                        deploymentId: deployment.id,
                        providerId: provider.id,
                        modality: model.modality,
                        operation: activeOperation ?? route.operations[0],
                        official: model.authorProviderIds.includes(provider.id),
                      };
                      const routePromo = matchRoutePromotion?.(promoTarget) ?? null;
                      return (
                        <>
                          {RoutePromotionBadge && <RoutePromotionBadge target={promoTarget} />}
                          {cheapest && (
                            <CheapestBadge
                              highlight={cheapest}
                              tooltipId={cheapestTooltipId}
                              open={activeCheapestTooltip?.id === cheapestTooltipId}
                              pinned={
                                activeCheapestTooltip?.id === cheapestTooltipId &&
                                activeCheapestTooltip.pinned
                              }
                              placement={cheapestPlacement}
                              selectedOperation={activeOperation}
                              onOpen={() =>
                                setActiveCheapestTooltip((current) =>
                                  current?.id === cheapestTooltipId
                                    ? current
                                    : { id: cheapestTooltipId, pinned: false },
                                )
                              }
                              onClose={() => setActiveCheapestTooltip(null)}
                              onUnpin={() =>
                                setActiveCheapestTooltip((current) =>
                                  current?.id === cheapestTooltipId
                                    ? { id: cheapestTooltipId, pinned: false }
                                    : current,
                                )
                              }
                              onToggle={() =>
                                setActiveCheapestTooltip((current) =>
                                  current?.id === cheapestTooltipId && current.pinned
                                    ? null
                                    : { id: cheapestTooltipId, pinned: true },
                                )
                              }
                            />
                          )}
                          {!hasResolutionRate &&
                          routePublishedPricingForOperation(route, activeOperation) ? (
                            <ProviderTariff route={route} selectedOperation={activeOperation} />
                          ) : (
                            resolutions.map((resolution) => (
                              <ProviderPrice
                                key={resolution}
                                route={route}
                                resolution={resolution}
                                modality={model.modality}
                                selectedOperation={activeOperation}
                                cheapestHighlight={cheapest}
                                savings={discounts.get(route.id)}
                                promotionPreview={routePromo}
                              />
                            ))
                          )}
                        </>
                      );
                    })()}
                  </td>
                  {showCompletion && (
                    <td className="metric-cell" data-metric-label="Attempt completion">
                      {observation && duration != null && (
                        <>
                          <span>
                            {(duration / 1000).toLocaleString('en-US', {
                              maximumFractionDigits: 2,
                            })}
                            s
                          </span>
                          <small>
                            {selectedPercentile.toUpperCase()} · {observation.sampleCount} samples
                          </small>
                        </>
                      )}
                    </td>
                  )}
                  {showSuccessRate && (
                    <td className="metric-cell" data-metric-label="Success rate">
                      {observation && success != null && (
                        <>
                          <span>{(success * 100).toFixed(2)}%</span>
                          <small>
                            {observation.unclassifiedFailures
                              ? `${observation.unclassifiedFailures} unclassified failures`
                              : `${observation.sampleCount} samples`}
                          </small>
                        </>
                      )}
                    </td>
                  )}
                  <td className="route-actions-td">
                    <div className="route-actions-cell">
                      <RouteTryMenu
                        routeLabel={routeMenuLabel}
                        triggerAriaLabel={tryActionLabel}
                        modelId={model.id}
                        operation={copyOperation}
                        routeId={route.id}
                        region={disclosedRegion}
                        playgroundHref={tryHref ? tryHref(route.id, handoffOperation) : undefined}
                        onPlayground={
                          tryHref ? undefined : () => onTry?.(route.id, handoffOperation)
                        }
                        open={openTryMenuRouteId === route.id}
                        onOpenChange={(nextOpen) =>
                          setOpenTryMenuRouteId((current) =>
                            nextOpen ? route.id : current === route.id ? null : current,
                          )
                        }
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
            {!groupedRows.length && (
              <tr>
                <td colSpan={3 + Number(showCompletion) + Number(showSuccessRate)}>
                  <div className="table-empty">
                    {activeOperation
                      ? `No documented serving route supports ${operationLabel(activeOperation)} for this variant.`
                      : 'No documented serving provider is listed for this variant yet.'}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-bottomline">
        <span>
          List rates exclude extra input charges and promotions; ≈ marks an estimate for a standard
          request.
        </span>
        <a href={model.source.url} target="_blank" rel="noreferrer">
          Creator documentation ↗
        </a>
      </div>
      <div className="residency-note">
        <Icon name="globe" size={16} />
        <p>
          <strong>An endpoint region is not a residency guarantee.</strong> Global inference may
          process requests elsewhere. Success rate measures generation outcomes, not provider
          uptime.
        </p>
      </div>
    </div>
  );
}

export function OutputCredentials({ asset }: { asset: OutputAsset }) {
  const verification = asset.c2pa;
  const labels = {
    trusted: 'Trusted signer',
    valid: 'Valid signature · signer trust not established',
    invalid: 'Invalid content credentials',
    absent: 'No content credentials found',
    unknown: 'Verification result unknown',
    unavailable: 'Verification unavailable',
  };
  return (
    <div className={`output-credentials ${verification?.status ?? 'unknown'}`}>
      <span>
        Content credentials: {verification ? labels[verification.status] : 'Not verified'}
      </span>
      {(verification || asset.sha256) && (
        <details>
          <summary>View provenance</summary>
          <dl>
            {verification && (
              <>
                <div>
                  <dt>Checked</dt>
                  <dd>{new Date(verification.checkedAt).toLocaleString()}</dd>
                </div>
                {verification.signer && (
                  <div>
                    <dt>Signer</dt>
                    <dd>{verification.signer}</dd>
                  </div>
                )}
                {verification.validationCodes.length > 0 && (
                  <div>
                    <dt>Validation codes</dt>
                    <dd>{verification.validationCodes.join(', ')}</dd>
                  </div>
                )}
              </>
            )}
            <div>
              <dt>SHA-256</dt>
              <dd>
                <code>{asset.sha256 ?? verification?.sha256}</code>
              </dd>
            </div>
            {asset.byteLength !== undefined && (
              <div>
                <dt>File size</dt>
                <dd>{asset.byteLength.toLocaleString()} bytes</dd>
              </div>
            )}
          </dl>
        </details>
      )}
    </div>
  );
}

export function Footer() {
  const legal = useLegalPresentation();
  const { pricingPage, billing, feedback, hostedLegal } = webEditionClient.features;
  const FooterAnalyticsControl = webEditionClient.AnalyticsFooterControl;
  const extraFooterLinks = webEditionClient.extraFooterLinks ?? [];
  const footerLinksFor = (section: 'product' | 'developers' | 'company') =>
    extraFooterLinks
      .filter((item) => item.section === section)
      .map((item) => (
        <a key={item.href} href={item.href}>
          {item.label}
        </a>
      ));
  return (
    <footer className="site-footer page-width">
      <div className="footer-grid">
        <div className="footer-brand">
          <AppLink className="brand" href="/">
            <img src="/brand/opengen-wordmark-on-dark.svg" width="142" height="34" alt="OpenGen" />
          </AppLink>
          <p>Open-source image, video, audio, 3D &amp; world generation gateway.</p>
          <span className="footer-license">Apache 2.0</span>
        </div>
        <div className="footer-col">
          <span className="footer-col-title">Product</span>
          <AppLink href="/models">Models</AppLink>
          <AppLink href="/examples">Examples</AppLink>
          <AppLink href="/playground">Playground</AppLink>
          <AppLink href="/skills">MCP Skills</AppLink>
          <AppLink href="/playground/compare">Compare</AppLink>
          {pricingPage && <AppLink href="/pricing">Pricing</AppLink>}
          <AppLink href="/providers">Providers</AppLink>
          {footerLinksFor('product')}
        </div>
        <div className="footer-col">
          <span className="footer-col-title">Developers</span>
          <AppLink href="/docs">Documentation</AppLink>
          <AppLink href="/docs/api">API explorer</AppLink>
          <AppLink href="/docs/versioning">Versioning &amp; deprecation</AppLink>
          <a href="/docs/llms.txt">docs/llms.txt</a>
          <a href="/llms.txt">llms.txt</a>
          <a href="/skill.md">skill.md</a>
          <AppLink href="/docs/guides/self-hosting">Self-host</AppLink>
          {footerLinksFor('developers')}
        </div>
        <div className="footer-col">
          <span className="footer-col-title">Setup guides</span>
          <AppLink href="/docs/clients/claude">Claude</AppLink>
          <AppLink href="/docs/clients/claude-code">Claude Code</AppLink>
          <AppLink href="/docs/clients/chatgpt">ChatGPT</AppLink>
          <AppLink href="/docs/clients/cursor">Cursor</AppLink>
          <AppLink href="/docs/clients/codex">Codex</AppLink>
          <AppLink href="/docs/clients">All assistants</AppLink>
        </div>
        <div className="footer-col">
          <span className="footer-col-title">Workspace</span>
          <AppLink href="/app">Dashboard</AppLink>
          <AppLink href="/app/keys">API keys</AppLink>
          {billing && <AppLink href="/billing">Credit &amp; billing</AppLink>}
          <AppLink href="/app/providers">Provider keys</AppLink>
          {feedback && <AppLink href="/feedback">Private feedback</AppLink>}
        </div>
        <div className="footer-col">
          <span className="footer-col-title">Company &amp; Legal</span>
          <AppLink href="/about">About</AppLink>
          <AppLink href="/contact">Contact</AppLink>
          {footerLinksFor('company')}
          {hostedLegal && (
            <>
              {legal.mode === 'published' ? (
                <>
                  <AppLink href="/terms">Terms of Service</AppLink>
                  <AppLink href="/privacy">Privacy Notice</AppLink>
                </>
              ) : legal.mode === 'staged' ? (
                <>
                  <AppLink href="/terms">Terms (scheduled)</AppLink>
                  <AppLink href="/privacy">Privacy Notice (scheduled)</AppLink>
                </>
              ) : (
                <>
                  <AppLink href="/terms">Terms draft</AppLink>
                  <AppLink href="/privacy">Privacy draft</AppLink>
                </>
              )}
              <AppLink href="/data-processing">Data Processing</AppLink>
              <AppLink href="/subprocessors">Subprocessors</AppLink>
            </>
          )}
          {FooterAnalyticsControl && <FooterAnalyticsControl />}
        </div>
      </div>
    </footer>
  );
}
