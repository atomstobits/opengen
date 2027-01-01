'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { Operation } from '@media-router/contracts';
import { webEditionClient } from '@opengen/web-edition/client';
import { copySetup, useAgentSetup } from '../agent-setup';
import { publicSetupPrompt } from '../agent-setup-prompt';
import { AgentIcon } from '../brand-icons';
import { trackClientEvent } from '../edition-analytics';
import type { PublicSignup, WebPromotionBannerSummary } from '../edition-contract';
import { buildLoginHref, useHeaderSession } from '../header-session';
import { playgroundHref } from '../links';
import { PostCopySignupBanner } from '../post-copy-signup-banner';
import { usePublicOrigin } from '../public-origin';
import {
  generationSignupLabel,
  hasGenerationOffer,
  noCardNote,
  signupLabel,
  usePublicSignup,
} from '../signup-offer';
import { Icon } from '../ui';
import styles from './docs-conversion-bridge.module.css';

const FEATURED_AGENTS = ['claude', 'chatgpt', 'claude-code', 'codex', 'cursor', 'muse'] as const;
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export type DocsConversionSurface = 'top_strip' | 'floating_bar';

export interface DocsConversionPrimaryCta {
  readonly label: string;
  readonly sublabel: string;
  readonly href: string;
  readonly ctaKey: string;
  readonly offer: WebPromotionBannerSummary | null;
}

export interface DocsConversionSecondaryLink {
  readonly label: string;
  readonly href: string;
  readonly ctaKey: string;
  readonly accent?: boolean;
  readonly action?: 'open_setup';
}

export interface DocsConversionModel {
  readonly primary: DocsConversionPrimaryCta;
  readonly secondary: readonly DocsConversionSecondaryLink[];
}

export function isDocsNoFollowHref(href: string): boolean {
  return href.startsWith('/auth/login') || href.startsWith('/playground?');
}

export function buildDocsPlaygroundHref(operation?: Operation, modelId?: string): string {
  if (!modelId) return '/playground';
  return playgroundHref(modelId, undefined, operation);
}

export function buildDocsConversionLinks({
  operation,
  playgroundModelId,
  hasInlineCompare = false,
  hasConnectBridge = false,
  signedIn,
  oidcDisabled,
  edition,
  initialSignup,
  promotionOffer,
}: {
  operation?: Operation;
  playgroundModelId?: string;
  hasInlineCompare?: boolean;
  hasConnectBridge?: boolean;
  signedIn: boolean;
  oidcDisabled: boolean;
  edition: 'oss' | 'ee';
  initialSignup?: PublicSignup;
  promotionOffer?: WebPromotionBannerSummary | null;
}): DocsConversionModel {
  const playgroundHrefValue = buildDocsPlaygroundHref(operation, playgroundModelId);
  const signupHref = initialSignup?.href ?? buildLoginHref({ returnTo: '/playground' });
  const keysHref =
    signedIn || oidcDisabled ? '/app/keys' : buildLoginHref({ returnTo: '/app/keys' });
  const offer = hasGenerationOffer(promotionOffer) ? promotionOffer : null;

  let primary: DocsConversionPrimaryCta;
  if (signedIn) {
    primary = {
      label: 'Try in Playground',
      sublabel: 'Use your workspace',
      href: playgroundHrefValue,
      ctaKey: 'open_playground',
      offer: null,
    };
  } else if (oidcDisabled) {
    primary = {
      label: 'Open workspace keys',
      sublabel: 'Self-hosted API access',
      href: '/app/keys',
      ctaKey: 'manage_keys',
      offer: null,
    };
  } else if (edition === 'ee') {
    primary = {
      label: offer ? generationSignupLabel : signupLabel,
      sublabel: noCardNote,
      href: offer?.ctaHref ?? signupHref,
      ctaKey: 'sign_up',
      offer,
    };
  } else {
    primary = {
      label: 'Get free API key',
      sublabel: 'No subscription',
      href: keysHref,
      ctaKey: 'sign_in',
      offer: null,
    };
  }

  const secondary: DocsConversionSecondaryLink[] = [
    signedIn
      ? {
          label: 'Workspace API keys →',
          href: '/app/keys',
          ctaKey: 'manage_keys',
          accent: true,
        }
      : {
          label: 'Try free in Playground →',
          href: playgroundHrefValue,
          ctaKey: 'open_playground',
          accent: true,
        },
    {
      label: hasInlineCompare ? 'Compare live prices ↓' : 'Compare live prices',
      href: hasInlineCompare ? '#compare' : '/docs/pricing-and-analytics#compare',
      ctaKey: 'compare_prices',
    },
    {
      label: 'MCP setup',
      href: '/docs/clients',
      ctaKey: 'mcp_setup',
      action: 'open_setup',
    },
  ];

  if (hasConnectBridge) {
    secondary.push({
      label: 'OAuth & API keys ↓',
      href: '#connect-mcp',
      ctaKey: 'jump_connect_bridge',
    });
  } else if (!signedIn && !oidcDisabled && edition === 'ee') {
    secondary.push({
      label: 'Get API key',
      href: keysHref,
      ctaKey: 'get_api_key',
    });
  }

  return { primary, secondary };
}

interface DocsConversionContextValue {
  copied: boolean;
  postCopySurface: DocsConversionSurface | null;
  dismissPostCopy: () => void;
  copyPrompt: (
    opener: HTMLButtonElement,
    variant: string,
    surface: DocsConversionSurface,
    signedIn: boolean,
  ) => Promise<void>;
  openSetup: (opener: HTMLElement | null, copyBlocked?: boolean) => void;
}

const DocsConversionContext = createContext<DocsConversionContextValue | null>(null);

export function DocsConversionProvider({ children }: { children: ReactNode }) {
  const origin = usePublicOrigin();
  const setup = useAgentSetup();
  const [copied, setCopied] = useState(false);
  const [postCopySurface, setPostCopySurface] = useState<DocsConversionSurface | null>(null);
  const revision = useRef(0);
  const resetTimer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      revision.current++;
      window.clearTimeout(resetTimer.current);
    },
    [],
  );

  async function copyPrompt(
    opener: HTMLButtonElement,
    variant: string,
    surface: DocsConversionSurface,
    signedIn: boolean,
  ) {
    const id = ++revision.current;
    const ok = await copySetup(publicSetupPrompt(origin));
    if (id !== revision.current) return;
    window.clearTimeout(resetTimer.current);
    setCopied(ok);
    if (ok) {
      setPostCopySurface(surface);
      trackClientEvent('docs_bridge_copy_clicked', {
        variant,
        tab: 'connect_agent',
        copy_kind: 'setup_prompt',
        surface,
        signed_in: signedIn,
      });
      resetTimer.current = window.setTimeout(() => setCopied(false), 3000);
    } else if (
      opener.isConnected &&
      !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
    ) {
      setup.open(opener, true);
    }
  }

  return (
    <DocsConversionContext.Provider
      value={{
        copied,
        postCopySurface,
        dismissPostCopy: () => setPostCopySurface(null),
        copyPrompt,
        openSetup: setup.open,
      }}
    >
      {children}
      <span className="sr-only" role="status" aria-atomic="true">
        {copied ? 'Prompt copied. Paste it into your agent.' : ''}
      </span>
      {setup.dialog}
    </DocsConversionContext.Provider>
  );
}

function DocsConnectAgentButton({
  variant,
  surface,
  signedIn,
  compact = false,
  onLocalCopied,
}: {
  variant: string;
  surface: DocsConversionSurface;
  signedIn: boolean;
  compact?: boolean;
  onLocalCopied?: () => void;
}) {
  const ctx = useContext(DocsConversionContext);
  const origin = usePublicOrigin();
  const fallbackSetup = useAgentSetup();
  // Clipboard writes require a live user gesture. A pre-hydration tap cannot be replayed later.
  const [ready, setReady] = useState(false);
  useIsomorphicLayoutEffect(() => setReady(true), []);
  const [localCopied, setLocalCopied] = useState(false);
  const localTimer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(localTimer.current);
    },
    [],
  );

  const copied = ctx ? ctx.copied : localCopied;

  async function handleClick(opener: HTMLButtonElement) {
    if (ctx) {
      await ctx.copyPrompt(opener, variant, surface, signedIn);
      return;
    }
    const ok = await copySetup(publicSetupPrompt(origin));
    window.clearTimeout(localTimer.current);
    setLocalCopied(ok);
    if (ok) {
      onLocalCopied?.();
      trackClientEvent('docs_bridge_copy_clicked', {
        variant,
        tab: 'connect_agent',
        copy_kind: 'setup_prompt',
        surface,
        signed_in: signedIn,
      });
      localTimer.current = window.setTimeout(() => setLocalCopied(false), 3000);
    } else if (
      opener.isConnected &&
      !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
    ) {
      fallbackSetup.open(opener, true);
    }
  }

  return (
    <>
      <button
        type="button"
        className={compact ? `${styles.connectBtn} ${styles.connectCompact}` : styles.connectBtn}
        disabled={!ready}
        data-copied={copied || undefined}
        data-testid={compact ? 'docs-floating-connect-agent' : 'docs-strip-connect-agent'}
        aria-label="Connect agent"
        aria-description="Copy setup prompt"
        title="Copy setup prompt"
        onClick={(event) => void handleClick(event.currentTarget)}
      >
        <span className={styles.agentIcons} aria-hidden="true">
          {FEATURED_AGENTS.map((slug) => (
            <AgentIcon key={slug} slug={slug} size={compact ? 16 : 17} />
          ))}
          <svg width="13" height="13" viewBox="0 0 14 14" fill="currentColor">
            <circle cx="2" cy="7" r="1.5" />
            <circle cx="7" cy="7" r="1.5" />
            <circle cx="12" cy="7" r="1.5" />
          </svg>
        </span>
        <span className={styles.connectLabel} aria-hidden="true">
          <span className={styles.idleLabel}>
            <strong>Connect agent</strong>
            <small>Claude (Mobile &amp; Desktop) · ChatGPT web</small>
          </span>
          {copied && (
            <span className={styles.copyResult}>
              <strong>
                <svg width="15" height="15" viewBox="0 0 18 18" fill="none">
                  <circle cx="9" cy="9" r="9" fill="currentColor" />
                  <path
                    d="m5 9 2.7 2.7L13 6.3"
                    stroke="var(--canvas)"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>
                  <span className={styles.copyPrefix}>Prompt </span>copied
                </span>
              </strong>
              <small>Paste into your agent</small>
            </span>
          )}
        </span>
      </button>
      {!ctx && fallbackSetup.dialog}
    </>
  );
}

function DocsPrimaryCta({
  primary,
  variant,
  surface,
  signedIn,
  compact = false,
}: {
  primary: DocsConversionPrimaryCta;
  variant: string;
  surface: DocsConversionSurface;
  signedIn: boolean;
  compact?: boolean;
}) {
  const detailsId = useId();
  const hasDetailsPopover = !compact && Boolean(primary.offer);
  const rel = isDocsNoFollowHref(primary.href) ? 'nofollow' : undefined;

  return (
    <div
      className={
        compact
          ? `${styles.primaryWrap} ${styles.primaryWrapCompact}`
          : hasDetailsPopover
            ? `${styles.primaryWrap} ${styles.primaryWrapOffer}`
            : styles.primaryWrap
      }
    >
      <a
        className={compact ? `${styles.primaryBtn} ${styles.primaryCompact}` : styles.primaryBtn}
        href={primary.href}
        rel={rel}
        data-testid={compact ? 'docs-floating-primary-cta' : 'docs-strip-primary-cta'}
        onClick={() =>
          trackClientEvent('docs_bridge_cta_clicked', {
            variant,
            cta: primary.ctaKey,
            surface,
            signed_in: signedIn,
          })
        }
      >
        <span className={styles.primaryText}>
          <strong>{primary.label}</strong>
          {!hasDetailsPopover && <small>{primary.sublabel}</small>}
        </span>
        <span className={styles.primaryArrow} aria-hidden="true">
          <Icon name="arrow" size={16} />
        </span>
      </a>
      {hasDetailsPopover && primary.offer && (
        <span className={styles.offerNote}>
          <button
            type="button"
            popoverTarget={detailsId}
            aria-label={`${primary.sublabel} · Offer details`}
          >
            {primary.sublabel}
            <svg
              aria-hidden="true"
              width="13"
              height="13"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <circle cx="10" cy="10" r="8" />
              <path d="M10 9v5m0-8v.25" />
            </svg>
          </button>
          <span id={detailsId} popover="auto" className={styles.offerDetails}>
            <strong>{primary.offer.headline}</strong>
            {primary.offer.detail}
          </span>
        </span>
      )}
    </div>
  );
}

function DocsFloatingBar({
  variant,
  primary,
  signedIn,
  stripRef,
  hasConnectBridge,
  localPostCopy,
  onLocalCopied,
  onDismissLocalPostCopy,
}: {
  variant: string;
  primary: DocsConversionPrimaryCta;
  signedIn: boolean;
  stripRef: React.RefObject<HTMLElement | null>;
  hasConnectBridge: boolean;
  localPostCopy: boolean;
  onLocalCopied: () => void;
  onDismissLocalPostCopy: () => void;
}) {
  const ctx = useContext(DocsConversionContext);
  const [pastStrip, setPastStrip] = useState(false);
  const [bridgeVisible, setBridgeVisible] = useState(false);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || typeof IntersectionObserver === 'undefined') return;
    const stripObserver = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) setPastStrip(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    stripObserver.observe(strip);

    let bridgeObserver: IntersectionObserver | null = null;
    if (hasConnectBridge) {
      const bridgeEl = document.querySelector('[data-testid="docs-connect-bridge"]');
      if (bridgeEl) {
        bridgeObserver = new IntersectionObserver((entries) => {
          const entry = entries.at(-1);
          if (entry) setBridgeVisible(entry.isIntersecting);
        });
        bridgeObserver.observe(bridgeEl);
      }
    }

    return () => {
      stripObserver.disconnect();
      bridgeObserver?.disconnect();
    };
  }, [hasConnectBridge, stripRef]);

  const showFloatingBar = pastStrip && !bridgeVisible;
  const showFloatingPostCopy = ctx ? ctx.postCopySurface !== null : localPostCopy;

  if (!showFloatingBar && !showFloatingPostCopy) return null;

  return (
    <>
      {showFloatingPostCopy && (
        <div
          className={styles.floatingPostCopy}
          data-above-bar={showFloatingBar ? 'true' : 'false'}
        >
          <PostCopySignupBanner
            surface="docs_strip"
            compact
            visible
            onDismiss={ctx ? ctx.dismissPostCopy : onDismissLocalPostCopy}
          />
        </div>
      )}
      {showFloatingBar && (
        <div
          className={styles.floatingBar}
          data-docs-floating-bar="true"
          data-testid="docs-floating-bar"
          role="group"
          aria-label="Get started with OpenGen"
        >
          <DocsConnectAgentButton
            variant={variant}
            surface="floating_bar"
            signedIn={signedIn}
            compact
            onLocalCopied={onLocalCopied}
          />
          <DocsPrimaryCta
            primary={primary}
            variant={variant}
            surface="floating_bar"
            signedIn={signedIn}
            compact
          />
        </div>
      )}
    </>
  );
}

export function DocsConversionStrip({
  variant,
  operation,
  playgroundModelId,
  hasInlineCompare = false,
  hasConnectBridge = false,
}: {
  variant: string;
  operation?: Operation;
  playgroundModelId?: string;
  hasInlineCompare?: boolean;
  hasConnectBridge?: boolean;
}) {
  const stripRef = useRef<HTMLElement | null>(null);
  const ctx = useContext(DocsConversionContext);
  const fallbackSetup = useAgentSetup();
  const [localPostCopy, setLocalPostCopy] = useState(false);
  const { session, checkingAuthority } = useHeaderSession();
  const signedIn = Boolean(session?.authenticated && !checkingAuthority);
  const oidcDisabled = Boolean(session && !session.oidcEnabled);

  const initialSignup = usePublicSignup();
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const pending = webEditionClient.usePromotionsPending?.() ?? false;
  const promotionOffer = pending ? (initialSignup?.offer ?? null) : promotionBanner;

  const model = buildDocsConversionLinks({
    operation,
    playgroundModelId,
    hasInlineCompare,
    hasConnectBridge,
    signedIn,
    oidcDisabled,
    edition: webEditionClient.edition,
    initialSignup,
    promotionOffer,
  });

  function handleSecondaryClick(
    event: MouseEvent<HTMLAnchorElement>,
    link: DocsConversionSecondaryLink,
  ) {
    trackClientEvent('docs_bridge_cta_clicked', {
      variant,
      cta: link.ctaKey,
      surface: 'top_strip',
      signed_in: signedIn,
    });
    if (link.action !== 'open_setup') return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    if (ctx) {
      ctx.openSetup(event.currentTarget);
    } else {
      fallbackSetup.open(event.currentTarget);
    }
  }

  return (
    <>
      <section
        ref={stripRef}
        id="docs-conversion-strip"
        className={styles.strip}
        data-testid="docs-conversion-strip"
        aria-label="Quick start with OpenGen"
      >
        <div className={styles.ctaRow}>
          <DocsConnectAgentButton
            variant={variant}
            surface="top_strip"
            signedIn={signedIn}
            onLocalCopied={() => setLocalPostCopy(true)}
          />
          <DocsPrimaryCta
            primary={model.primary}
            variant={variant}
            surface="top_strip"
            signedIn={signedIn}
          />
        </div>
        <div className={styles.utilityRow}>
          {model.secondary.map((link) => (
            <a
              key={link.ctaKey}
              href={link.href}
              rel={isDocsNoFollowHref(link.href) ? 'nofollow' : undefined}
              aria-haspopup={link.action === 'open_setup' ? 'dialog' : undefined}
              className={
                link.accent ? `${styles.utilityLink} ${styles.utilityAccent}` : styles.utilityLink
              }
              onClick={(event) => handleSecondaryClick(event, link)}
            >
              {link.label}
            </a>
          ))}
        </div>
      </section>
      {!signedIn && !checkingAuthority && (
        <DocsFloatingBar
          variant={variant}
          primary={model.primary}
          signedIn={signedIn}
          stripRef={stripRef}
          hasConnectBridge={hasConnectBridge}
          localPostCopy={localPostCopy}
          onLocalCopied={() => setLocalPostCopy(true)}
          onDismissLocalPostCopy={() => setLocalPostCopy(false)}
        />
      )}
      {!ctx && fallbackSetup.dialog}
    </>
  );
}
