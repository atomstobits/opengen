'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import type { WebPromotionBannerSummary } from './edition-contract';
import { notifyBrowserSessionChanged } from './gateway-access';
import { useLegalPresentation } from './legal/presentation';
import { GoogleMark } from './google-mark';
import {
  isSafeInternalAuthPath,
  parseInlineAuthBootstrapResponse,
  parseInlineAuthStepResponse,
  type InlineAuthBootstrap,
  type PlaygroundSignInAuthProviders,
  type PlaygroundSignInSource,
} from './playground-signin-state';
import styles from './playground-inline-auth-modal.module.css';

function GitHubMark({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55 0-.27-.01-1.15-.02-2.08-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.8 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.69 5.4-5.26 5.68.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

export type BootstrapInlineAuthResult =
  | { readonly kind: 'ready'; readonly data: InlineAuthBootstrap }
  | { readonly kind: 'redirect'; readonly redirectTo: string }
  | { readonly kind: 'fallback' };

export async function bootstrapPlaygroundInlineAuth(
  loginHref: string,
  signal?: AbortSignal,
): Promise<BootstrapInlineAuthResult> {
  const safeHref = isSafeInternalAuthPath(loginHref);
  if (!safeHref) return { kind: 'fallback' };
  try {
    const response = await fetch(safeHref, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      ...(signal ? { signal } : {}),
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !/^application\/json\b/i.test(contentType)) {
      return { kind: 'fallback' };
    }
    const body = (await response.json()) as Record<string, unknown>;
    const parsed = parseInlineAuthBootstrapResponse(body);
    if (parsed) return { kind: 'ready', data: parsed };
    const redirectTo = isSafeInternalAuthPath(
      typeof body?.redirectTo === 'string' ? body.redirectTo : null,
    );
    if (redirectTo) return { kind: 'redirect', redirectTo };
    return { kind: 'fallback' };
  } catch {
    return { kind: 'fallback' };
  }
}

async function readJsonError(response: Response): Promise<{ code?: string; message?: string }> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(contentType)) return {};
  try {
    const body = (await response.json()) as {
      error?: { code?: unknown; message?: unknown };
      actionToken?: unknown;
    };
    return {
      ...(typeof body?.error?.code === 'string' ? { code: body.error.code } : {}),
      ...(typeof body?.error?.message === 'string' ? { message: body.error.message } : {}),
    };
  } catch {
    return {};
  }
}

export function PlaygroundInlineAuthModal({
  open,
  onClose,
  onAuthenticated,
  onPrepareRedirect,
  loginHref,
  modelName,
  operationLabel,
  hasDraft,
  modelHasFreeOffer,
  authProviders,
  signupOffer,
  offerModelName,
  heading,
  contextText,
  offerHeadlineOverride,
  footerText,
  testId = 'playground-inline-auth-modal',
}: {
  open: boolean;
  onClose: () => void;
  onAuthenticated: () => void;
  onPrepareRedirect?: (source: PlaygroundSignInSource) => void;
  loginHref: string;
  modelName?: string;
  operationLabel?: string;
  hasDraft?: boolean;
  modelHasFreeOffer?: boolean;
  authProviders?: PlaygroundSignInAuthProviders;
  signupOffer?: WebPromotionBannerSummary | null;
  offerModelName?: string | null;
  heading?: string;
  contextText?: string | null;
  offerHeadlineOverride?: string | null;
  footerText?: string;
  testId?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutside = useRef(false);
  const titleId = useId();
  const emailInputId = useId();
  const otpInputId = useId();
  const legal = useLegalPresentation();

  const [bootstrap, setBootstrap] = useState<InlineAuthBootstrap | null>(null);
  const [fallbackOnly, setFallbackOnly] = useState(false);
  const [loadingBootstrap, setLoadingBootstrap] = useState(false);
  const [step, setStep] = useState<'providers' | 'verify'>('providers');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [verifyState, setVerifyState] = useState<{
    maskedEmail: string;
    displayEmail: string;
    senderEmail: string | null;
    verifyActionToken: string;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<
    'google' | 'github' | 'send' | 'verify' | 'resend' | null
  >(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [webviewLinkCopied, setWebviewLinkCopied] = useState(false);

  const loadBootstrap = useCallback(
    async (signal?: AbortSignal): Promise<BootstrapInlineAuthResult> => {
      setLoadingBootstrap(true);
      try {
        const result = await bootstrapPlaygroundInlineAuth(loginHref, signal);
        if (signal?.aborted) return result;
        if (result.kind === 'ready') {
          setBootstrap(result.data);
          setFallbackOnly(false);
        } else if (result.kind === 'redirect') {
          window.location.assign(result.redirectTo);
        } else {
          setBootstrap(null);
          setFallbackOnly(true);
        }
        return result;
      } finally {
        if (!signal?.aborted) setLoadingBootstrap(false);
      }
    },
    [loginHref],
  );

  useEffect(() => {
    const onPageShow = () => {
      setBusyAction(null);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (open) {
      const previouslyFocused =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!node.open) node.showModal();
      setStep('providers');
      setOtpCode('');
      setVerifyState(null);
      setErrorMessage('');
      setStatusMessage('');
      setBusyAction(null);
      setWebviewLinkCopied(false);
      const controller = new AbortController();
      void loadBootstrap(controller.signal);
      return () => {
        controller.abort();
        if (node.open) node.close();
        if (previouslyFocused?.isConnected && document.activeElement !== previouslyFocused) {
          previouslyFocused.focus();
        }
      };
    } else if (node.open) {
      node.close();
    }
  }, [open, loadBootstrap]);

  if (!open) return null;

  const effectiveProviders = bootstrap?.providers ?? authProviders;
  const showOidc = Boolean(effectiveProviders?.oidc);
  const oidcLabel = effectiveProviders?.oidcLabel?.trim() || 'SSO';
  const isGoogleOidc = /google/i.test(oidcLabel);
  const showGitHub = Boolean(effectiveProviders?.github);
  const showEmailOtp = Boolean(effectiveProviders?.emailOtp);

  const startOAuth = async (provider: 'google' | 'github') => {
    if (busyAction) return;
    setBusyAction(provider);
    setErrorMessage('');
    const source: PlaygroundSignInSource =
      provider === 'google' ? 'playground_modal_google' : 'playground_modal_github';
    onPrepareRedirect?.(source);
    let active = bootstrap;
    if (!active && !fallbackOnly) {
      const refreshed = await loadBootstrap();
      if (refreshed.kind === 'ready') active = refreshed.data;
      else if (refreshed.kind === 'redirect') return;
    }
    const targetHref =
      provider === 'google' ? (active?.googleHref ?? loginHref) : (active?.githubHref ?? loginHref);
    window.location.assign(targetHref);
  };

  const handleSendEmailCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyAction) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMessage('Enter your email address to receive a sign-in code.');
      return;
    }
    setBusyAction('send');
    setErrorMessage('');
    setStatusMessage('');
    try {
      let active = bootstrap;
      if (!active && !fallbackOnly) {
        const refreshed = await loadBootstrap();
        if (refreshed.kind === 'ready') active = refreshed.data;
        else if (refreshed.kind === 'redirect') return;
      }
      if (!active) {
        onPrepareRedirect?.('playground_modal_email_fallback');
        window.location.assign(loginHref);
        return;
      }
      const sendOnce = async (token: string) =>
        fetch('/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
            Accept: 'application/json',
          },
          credentials: 'same-origin',
          body: new URLSearchParams({
            action: 'email_otp_send',
            actionToken: token,
            email: trimmedEmail,
          }).toString(),
        });

      let response = await sendOnce(active.actionToken);
      if (response.status === 401) {
        const refreshed = await loadBootstrap();
        if (refreshed.kind === 'ready') {
          active = refreshed.data;
          response = await sendOnce(active.actionToken);
        } else if (refreshed.kind === 'redirect') {
          return;
        }
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (!/^application\/json\b/i.test(contentType)) {
        onPrepareRedirect?.('playground_modal_email_fallback');
        window.location.assign(loginHref);
        return;
      }
      if (!response.ok) {
        const err = await readJsonError(response);
        setErrorMessage(
          err.message || 'We could not send a sign-in code. Try again or use another method.',
        );
        return;
      }
      const stepResult = parseInlineAuthStepResponse(await response.json());
      if (stepResult?.step === 'verify') {
        setVerifyState({
          maskedEmail: stepResult.maskedEmail,
          displayEmail: stepResult.displayEmail,
          senderEmail: stepResult.senderEmail,
          verifyActionToken: stepResult.verifyActionToken,
        });
        setOtpCode('');
        setStep('verify');
        return;
      }
      if (stepResult?.step === 'authenticated') {
        onAuthenticated();
        notifyBrowserSessionChanged('playground-inline-auth');
        onClose();
        return;
      }
      if (stepResult?.step === 'redirect') {
        window.location.assign(stepResult.redirectTo);
        return;
      }
      onPrepareRedirect?.('playground_modal_email_fallback');
      window.location.assign(loginHref);
    } catch {
      setErrorMessage('Could not reach OpenGen sign-in. Check your connection and try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyAction || !verifyState) return;
    const trimmedCode = otpCode.trim();
    if (!trimmedCode) {
      setErrorMessage('Enter the 6-digit sign-in code from your email.');
      return;
    }
    setBusyAction('verify');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const response = await fetch('/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: new URLSearchParams({
          action: 'email_otp_verify',
          actionToken: verifyState.verifyActionToken,
          code: trimmedCode,
        }).toString(),
      });
      const contentType = response.headers.get('content-type') ?? '';
      if (!/^application\/json\b/i.test(contentType)) {
        onPrepareRedirect?.('playground_modal_verify_fallback');
        window.location.assign(loginHref);
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: { code?: string; message?: string };
          verifyActionToken?: string;
        };
        if (typeof body.verifyActionToken === 'string' && body.verifyActionToken) {
          setVerifyState((prev) =>
            prev ? { ...prev, verifyActionToken: body.verifyActionToken! } : prev,
          );
        }
        setErrorMessage(
          body.error?.message || 'That sign-in code is incorrect or expired. Try again.',
        );
        if (
          body.error?.code === 'login_intent_invalid' ||
          body.error?.code === 'otp_locked' ||
          body.error?.code === 'otp_expired'
        ) {
          setStep('providers');
          setVerifyState(null);
          void loadBootstrap();
        }
        return;
      }
      const stepResult = parseInlineAuthStepResponse(await response.json());
      if (stepResult?.step === 'authenticated') {
        onAuthenticated();
        notifyBrowserSessionChanged('playground-inline-auth');
        onClose();
        return;
      }
      if (stepResult?.step === 'redirect') {
        window.location.assign(stepResult.redirectTo);
        return;
      }
      notifyBrowserSessionChanged('playground-inline-auth');
      onAuthenticated();
      onClose();
    } catch {
      setErrorMessage('Could not verify your code right now. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResendCode = async () => {
    if (busyAction || !verifyState) return;
    setBusyAction('resend');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const response = await fetch('/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: new URLSearchParams({
          action: 'email_otp_resend',
          actionToken: verifyState.verifyActionToken,
        }).toString(),
      });
      const contentType = response.headers.get('content-type') ?? '';
      if (!/^application\/json\b/i.test(contentType)) {
        setErrorMessage('Could not resend code inline. Try requesting a fresh code.');
        return;
      }
      if (!response.ok) {
        const err = await readJsonError(response);
        setErrorMessage(err.message || 'Please wait a moment before requesting another code.');
        return;
      }
      const stepResult = parseInlineAuthStepResponse(await response.json());
      if (stepResult?.step === 'verify') {
        setVerifyState({
          maskedEmail: stepResult.maskedEmail,
          displayEmail: stepResult.displayEmail,
          senderEmail: stepResult.senderEmail,
          verifyActionToken: stepResult.verifyActionToken,
        });
        setStatusMessage(`Sent a fresh sign-in code to ${stepResult.maskedEmail}.`);
      }
    } catch {
      setErrorMessage('Could not resend the code right now. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const isOutsideDialog = (clientX: number, clientY: number) => {
    const rect = dialogRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return false;
    return (
      clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom
    );
  };

  const offerHeadline =
    offerHeadlineOverride !== undefined
      ? offerHeadlineOverride
      : signupOffer
        ? modelHasFreeOffer
          ? signupOffer.headline
          : `Includes ${signupOffer.freeQuotaLimit ?? 2} free ${offerModelName ?? 'starter'} runs + pay-as-you-go ${modelName ?? 'OpenGen'}`
        : null;

  const resolvedContextText =
    contextText !== undefined
      ? contextText
      : modelName && operationLabel
        ? `${hasDraft ? 'Draft saved' : 'Ready in Playground'} · ${modelName} · ${operationLabel}`
        : null;
  const resolvedHeading = heading ?? 'Sign up free to generate';
  const resolvedFooterText =
    footerText ?? 'Stays in Playground — your prompt stays ready after sign-in.';

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        pointerDownOutside.current =
          event.target === dialogRef.current && isOutsideDialog(event.clientX, event.clientY);
      }}
      onClick={(event) => {
        const startedOutside = pointerDownOutside.current;
        pointerDownOutside.current = false;
        if (
          startedOutside &&
          event.target === dialogRef.current &&
          isOutsideDialog(event.clientX, event.clientY)
        ) {
          onClose();
        }
      }}
    >
      <div className={styles.head}>
        <div className={styles.headTitle}>
          <span className={styles.mark} aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path
                d="M5 9V5h4M19 15v4h-4"
                stroke="#faf8f2"
                strokeWidth="2.4"
                strokeLinecap="square"
              />
              <rect x="9.5" y="9.5" width="5" height="5" fill="#d81757" />
            </svg>
          </span>
          <h2 id={titleId}>{step === 'verify' ? 'Check your email' : resolvedHeading}</h2>
        </div>
        <button
          type="button"
          className={styles.closeBtn}
          aria-label="Close sign-in dialog"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <div className={styles.body}>
        {resolvedContextText && (
          <span className={styles.contextPill} data-testid="playground-modal-draft-context">
            <span className={styles.contextDot} aria-hidden="true" />
            <span>{resolvedContextText}</span>
          </span>
        )}

        {step === 'providers' && offerHeadline && signupOffer && (
          <div className={styles.offerCard} data-testid="playground-modal-offer-card">
            <span className={styles.offerTag}>NEW USER OFFER</span>
            <strong>{offerHeadline}</strong>
            <p>{signupOffer.detail}</p>
          </div>
        )}

        {step === 'providers' && bootstrap?.embeddedWebview && (
          <aside className={styles.webviewBanner} role="note">
            <strong>
              {bootstrap.embeddedWebview.kind === 'android-webview'
                ? 'Google sign-in is blocked inside this app browser'
                : 'Opened inside an in-app browser'}
            </strong>
            <p>
              Use an email code below for instant in-studio sign-in, or open the sign-in link in
              Chrome or Safari for 1-tap Google sign-in.
            </p>
            <div className={styles.webviewActions}>
              <a
                className={styles.webviewActionBtn}
                href={bootstrap.embeddedWebview.openUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                onClick={() => onPrepareRedirect?.('playground_modal_fallback')}
              >
                Open sign-in link ↗
              </a>
              <button
                type="button"
                className={styles.webviewCopyBtn}
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(bootstrap.embeddedWebview!.openUrl)
                    .then(() => setWebviewLinkCopied(true))
                    .catch(() => {});
                }}
              >
                {webviewLinkCopied ? 'Link copied' : 'Copy sign-in link'}
              </button>
            </div>
          </aside>
        )}

        {errorMessage && (
          <p className={styles.alert} role="alert" data-testid="playground-modal-error">
            {errorMessage}
          </p>
        )}
        {statusMessage && (
          <p className={styles.statusNotice} role="status">
            {statusMessage}
          </p>
        )}

        {step === 'verify' && verifyState ? (
          <div className={styles.verifyStack} data-testid="playground-modal-otp-verify">
            <p className={styles.verifyCopy}>
              We sent a 6-digit single-use sign-in code to{' '}
              <strong>{verifyState.displayEmail}</strong>. It expires in 10 minutes.
            </p>
            {verifyState.senderEmail && (
              <p className={styles.verifyHint}>
                Don&apos;t see it? Check Spam, Junk, or Promotions for an email from{' '}
                <strong>OpenGen</strong> (<code>{verifyState.senderEmail}</code>).
              </p>
            )}
            <form onSubmit={handleVerifyOtp} className={styles.verifyStack}>
              <label className="sr-only" htmlFor={otpInputId}>
                6-digit sign-in code
              </label>
              <input
                id={otpInputId}
                className={styles.otpInput}
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                required
                autoFocus
                placeholder="000000"
                value={otpCode}
                onChange={(event) => setOtpCode(event.target.value)}
              />
              <button
                type="submit"
                className={styles.verifySubmitBtn}
                disabled={busyAction !== null}
                data-testid="playground-modal-otp-submit"
              >
                {busyAction === 'verify' ? 'Verifying…' : 'Verify and sign in'}
              </button>
            </form>
            <div className={styles.verifyActions}>
              <button
                type="button"
                className={styles.linkBtn}
                disabled={busyAction !== null}
                onClick={handleResendCode}
                data-testid="playground-modal-otp-resend"
              >
                {busyAction === 'resend' ? 'Sending…' : 'Resend code'}
              </button>
              <button
                type="button"
                className={styles.linkBtn}
                disabled={busyAction !== null}
                onClick={() => {
                  setStep('providers');
                  setVerifyState(null);
                  setErrorMessage('');
                  setStatusMessage('');
                  void loadBootstrap();
                }}
              >
                Use a different email
              </button>
            </div>
          </div>
        ) : (
          <>
            {(showOidc || showGitHub) && (
              <div className={styles.providers}>
                {showOidc && (
                  <button
                    type="button"
                    className={styles.oauthBtn}
                    disabled={busyAction !== null}
                    onClick={() => void startOAuth('google')}
                    data-testid="playground-modal-google-btn"
                  >
                    {isGoogleOidc && <GoogleMark size={17} />}
                    <span>
                      {busyAction === 'google'
                        ? `Opening ${oidcLabel}…`
                        : `Continue with ${oidcLabel}`}
                    </span>
                  </button>
                )}
                {showGitHub && (
                  <button
                    type="button"
                    className={`${styles.oauthBtn} ${styles.secondary}`}
                    disabled={busyAction !== null}
                    onClick={() => void startOAuth('github')}
                    data-testid="playground-modal-github-btn"
                  >
                    <GitHubMark size={17} />
                    <span>
                      {busyAction === 'github' ? 'Opening GitHub…' : 'Continue with GitHub'}
                    </span>
                  </button>
                )}
              </div>
            )}

            {showEmailOtp && (showOidc || showGitHub) && (
              <div className={styles.divider}>or continue with email</div>
            )}

            {showEmailOtp && (
              <form
                className={styles.emailForm}
                onSubmit={handleSendEmailCode}
                data-testid="playground-modal-email-form"
              >
                <label className="sr-only" htmlFor={emailInputId}>
                  Email address
                </label>
                <input
                  id={emailInputId}
                  className={styles.emailInput}
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  required
                  maxLength={254}
                  placeholder="you@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <button
                  type="submit"
                  className={styles.emailSubmitBtn}
                  disabled={
                    busyAction !== null || (loadingBootstrap && !bootstrap && !fallbackOnly)
                  }
                  data-testid="playground-modal-email-submit"
                >
                  {busyAction === 'send' ? 'Sending…' : 'Send code'}
                </button>
              </form>
            )}

            {!showOidc && !showGitHub && !showEmailOtp && (
              <a
                className={styles.oauthBtn}
                href={loginHref}
                rel="nofollow"
                onClick={() => onPrepareRedirect?.('playground_modal_fallback')}
              >
                Continue to sign in
              </a>
            )}
          </>
        )}

        <p className={styles.foot}>
          {resolvedFooterText}
          {webEditionClient.features.hostedLegal && (
            <>
              <br />
              By continuing you agree to the{' '}
              <a href="/terms">{legal.mode === 'draft' ? 'Terms draft' : 'Terms'}</a> and{' '}
              <a href="/privacy">{legal.mode === 'draft' ? 'Privacy draft' : 'Privacy Notice'}</a>.
            </>
          )}
        </p>
      </div>
    </dialog>
  );
}
