'use client';

import type { MouseEvent } from 'react';
import type { PlaygroundSignedOutBannerPresentation } from './playground-signin-state';
import { GoogleMark } from './google-mark';
import { Icon } from './ui';
import styles from './playground-signin-banner.module.css';

export { GoogleMark };

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function PlaygroundSignInBanner({
  banner,
  loginHref,
  googleBusy = false,
  onContinueWithGoogle,
  onOpenInlineAuth,
  onNavigate,
}: {
  banner: PlaygroundSignedOutBannerPresentation;
  loginHref: string;
  googleBusy?: boolean;
  onContinueWithGoogle?: () => void;
  onOpenInlineAuth?: () => void;
  onNavigate?: () => void;
}) {
  const isGoogleOidc = Boolean(banner.googleLabel && /google/i.test(banner.googleLabel));

  const handleOpenModalClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onNavigate?.();
    if (onOpenInlineAuth && isPlainLeftClick(event)) {
      event.preventDefault();
      onOpenInlineAuth();
    }
  };

  return (
    <aside
      className={styles.banner}
      role="region"
      aria-label="Free starter offer"
      data-testid="playground-signin-banner"
      data-variant={banner.variant}
    >
      <div className={styles.left}>
        <span className={styles.pill}>
          <Icon name="spark" size={13} />
          <span>{banner.eyebrow}</span>
        </span>
        <div className={styles.copy}>
          <strong>{banner.headline}</strong>
          <span>{banner.detail}</span>
        </div>
        <div className={styles.mobileCopy}>
          <strong>
            <em>{banner.mobileHeadlineLead}</em>
            {banner.mobileHeadlineTail ? ` ${banner.mobileHeadlineTail}` : null}
          </strong>
          <span>{banner.mobileDetail}</span>
        </div>
      </div>

      <div className={styles.actions}>
        {banner.tryFreeHref && banner.tryFreeLabel && (
          <a
            className={styles.tryFreeBtn}
            href={banner.tryFreeHref}
            data-testid="playground-banner-try-free-cta"
          >
            <span>{banner.tryFreeLabel}</span>
            <Icon name="arrow" size={13} />
          </a>
        )}
        {banner.googleLabel && onContinueWithGoogle ? (
          <button
            type="button"
            className={styles.googleBtn}
            disabled={googleBusy}
            onClick={onContinueWithGoogle}
            data-testid="playground-banner-google-cta"
          >
            {isGoogleOidc && <GoogleMark size={16} />}
            <span>{googleBusy ? 'Opening sign-in…' : banner.googleLabel}</span>
          </button>
        ) : (
          <a
            className={styles.googleBtn}
            href={loginHref}
            rel="nofollow"
            onClick={handleOpenModalClick}
            data-testid="playground-banner-signup-cta"
          >
            <span>Sign up free</span>
          </a>
        )}
        {banner.variant === 'free-model' && banner.secondaryAuthLabel && (
          <a
            className={styles.ghostBtn}
            href={loginHref}
            rel="nofollow"
            onClick={handleOpenModalClick}
            data-testid="playground-banner-modal-cta"
          >
            {banner.secondaryAuthLabel}
          </a>
        )}
      </div>

      {banner.tryFreeHref && banner.mobileTryFreeLabel ? (
        <a
          className={styles.mobileActionBtn}
          href={banner.tryFreeHref}
          data-testid="playground-mobile-banner-try-free-cta"
        >
          <span>{banner.mobileTryFreeLabel}</span>
          <Icon name="arrow" size={12} />
        </a>
      ) : (
        <a
          className={styles.mobileActionBtn}
          href={loginHref}
          rel="nofollow"
          onClick={handleOpenModalClick}
          data-testid="playground-mobile-banner-signup-cta"
        >
          <span>Sign up</span>
          <Icon name="arrow" size={12} />
        </a>
      )}
    </aside>
  );
}
