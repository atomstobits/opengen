'use client';

import type { MouseEvent } from 'react';
import type { PlaygroundSignedOutBannerPresentation } from './playground-signin-state';
import { Icon } from './ui';
import styles from './playground-signin-banner.module.css';

export function GoogleMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v2.98h3.88c2.27-2.09 3.54-5.17 3.54-8.8z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-2.98c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.07C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.31c-.24-.72-.38-1.49-.38-2.31s.14-1.59.38-2.31V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.07z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.07c.95-2.85 3.6-4.94 6.72-4.94z"
      />
    </svg>
  );
}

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
