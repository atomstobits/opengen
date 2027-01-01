'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { trackClientEvent } from './edition-analytics';
import { buildLoginHref, useHeaderSession } from './header-session';
import { buildPostCopySignupState, type PostCopySignupSurface } from './post-copy-signup';
import { generationSignupLabel, signupLabel, usePublicSignup } from './signup-offer';
import styles from './post-copy-signup-banner.module.css';

export function PostCopySignupBanner({
  surface,
  visible,
  onDismiss,
  returnTo,
  signupHref,
  onPrimaryClick,
  onSecondaryClick,
  compact = false,
  className,
}: {
  surface: PostCopySignupSurface;
  visible: boolean;
  onDismiss?: () => void;
  returnTo?: string;
  signupHref?: string;
  onPrimaryClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  onSecondaryClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  compact?: boolean;
  className?: string;
}) {
  const headerSession = useHeaderSession();
  const initialSignup = usePublicSignup();
  const liveBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const authenticated = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const promotionOffer = promotionsPending ? (initialSignup?.offer ?? null) : liveBanner;

  const state = buildPostCopySignupState({
    edition: webEditionClient.edition,
    authenticated,
    checkingAuthority,
    oidcDisabled,
    surface,
    apiKeyHref: buildLoginHref({ returnTo: '/app/keys' }),
    defaultSignupHref: buildLoginHref({ returnTo: returnTo ?? '/playground' }),
    explicitSignupHref: signupHref ?? (returnTo ? buildLoginHref({ returnTo }) : undefined),
    initialSignup,
    promotionOffer,
    labels: {
      signup: signupLabel,
      generationSignup: generationSignupLabel,
      apiKey: 'Get free API key',
    },
  });

  const shownTrackedRef = useRef(false);
  const shouldRender = visible && state.visible;

  useEffect(() => {
    if (!shouldRender) {
      shownTrackedRef.current = false;
      return;
    }
    if (shownTrackedRef.current) return;
    shownTrackedRef.current = true;
    trackClientEvent('post_copy_signup_shown', {
      surface,
      has_offer: Boolean(state.offer),
    });
  }, [shouldRender, surface, state.offer]);

  if (!shouldRender) return null;

  const rootClass = [styles.banner, compact ? styles.compact : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <aside
      className={rootClass}
      data-testid="post-copy-signup-banner"
      data-surface={surface}
      aria-label="Next step after copying"
    >
      <div className={styles.copy}>
        <strong className={styles.headline}>{state.headline}</strong>
        <p className={styles.detail}>{state.detail}</p>
      </div>
      <div className={styles.actions}>
        <a
          className={styles.primary}
          href={state.href}
          rel={state.nofollow ? 'nofollow' : undefined}
          onClick={(event) => {
            trackClientEvent('post_copy_signup_clicked', {
              surface,
              cta: 'primary',
              has_offer: Boolean(state.offer),
            });
            onPrimaryClick?.(event);
          }}
        >
          {state.ctaLabel} →
        </a>
        {state.secondaryLabel && state.secondaryHref && !compact && (
          <a
            className={styles.secondary}
            href={state.secondaryHref}
            rel={state.secondaryNofollow ? 'nofollow' : undefined}
            onClick={(event) => {
              trackClientEvent('post_copy_signup_clicked', {
                surface,
                cta: 'secondary',
                has_offer: Boolean(state.offer),
              });
              onSecondaryClick?.(event);
            }}
          >
            {state.secondaryLabel}
          </a>
        )}
        {onDismiss && (
          <button
            type="button"
            className={styles.dismiss}
            aria-label="Dismiss next step"
            onClick={onDismiss}
          >
            ×
          </button>
        )}
      </div>
    </aside>
  );
}
