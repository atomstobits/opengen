'use client';

import { useEffect, useRef, useState } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { AgentIcon } from './brand-icons';
import { useHeaderSession } from './header-session';
import { usePublicOrigin } from './public-origin';
import { copySetup } from './agent-setup';
import {
  buildWorkspaceDialogCta,
  clientGuide,
  initialChoice,
  setupClients,
  setupInstruction,
  supportsWorkspace,
  type SetupChoice,
  type SetupMode,
} from './agent-setup-content';
import { PostCopySignupBanner } from './post-copy-signup-banner';
import { generationSignupLabel, signupLabel, SignupNote, usePublicSignup } from './signup-offer';
import styles from './agent-setup-dialog.module.css';

const steps = ['prompt', 'manual', 'verify', 'api'] as const;
const copyError = 'Copy unavailable. Select and copy the text below.';

export default function AgentSetupInstructions({
  copyBlocked,
  defaultMode,
}: {
  copyBlocked: boolean;
  defaultMode?: SetupMode;
}) {
  const origin = usePublicOrigin();
  const { session, checked, checkingAuthority } = useHeaderSession();
  const sessionUnresolved = !checked || checkingAuthority;
  const signedIn = Boolean(session?.authenticated && !checkingAuthority);
  const oidcDisabled = Boolean(session && !session.oidcEnabled);
  const initialSignup = usePublicSignup();
  const liveBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const promotionOffer = promotionsPending ? (initialSignup?.offer ?? null) : liveBanner;
  const workspaceCta = buildWorkspaceDialogCta({
    signedIn,
    oidcDisabled,
    initialSignup,
    promotionOffer,
    labels: { signup: signupLabel, generationSignup: generationSignupLabel },
  });
  const [choice, setChoice] = useState<SetupChoice>(() => ({
    ...initialChoice,
    ...(defaultMode ? { mode: defaultMode } : {}),
  }));
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [message, setMessage] = useState(
    copyBlocked ? copyError : 'Choose a path, then copy the instructions below.',
  );
  const [canShare, setCanShare] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const revision = useRef(0);
  const { mode, step, client } = choice;
  const workspace = mode === 'workspace';
  const cli = client === 'cli';
  const api = step === 'api';
  const { title, text, next, action } = setupInstruction(origin, choice);
  const stepNames = {
    prompt: 'Prompt',
    manual:
      client === 'muse-web' || (cli && !workspace)
        ? 'No install'
        : cli
          ? 'Set up CLI'
          : 'Set up MCP',
    verify: 'Verify',
    api: 'API',
  };
  const guide = api
    ? workspace
      ? '/app/keys'
      : '/docs/pricing-and-analytics'
    : clientGuide(client);
  const clientName = setupClients.find((c) => c.slug === client)?.name;
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);

  function selectForCopy() {
    field.current?.focus();
    field.current?.select();
  }

  useEffect(() => {
    setCanShare(typeof navigator.share === 'function');
    if (copyBlocked) selectForCopy();
  }, [copyBlocked]);

  function choose(patch: Partial<SetupChoice>) {
    const updated = { ...choice, ...patch };
    if (updated.client === client && updated.mode === mode && updated.step === step) return;
    revision.current++;
    const restricted =
      updated.mode === 'workspace' && updated.step !== 'api' && !supportsWorkspace(updated.client);
    if (restricted) updated.mode = 'price';
    setChoice(updated);
    setMessage(
      restricted
        ? 'Workspace MCP is unverified for this client. Showing its public path.'
        : 'Instructions updated. Copy again to use this selection.',
    );
  }

  async function copy() {
    const id = ++revision.current;
    const ok = await copySetup(text);
    if (id !== revision.current) return;
    if (!ok) {
      setMessage(copyError);
      selectForCopy();
      return;
    }
    setCopiedPrompt(true);
    setMessage(
      action
        ? 'Copied. Review before use.'
        : step === 'verify'
          ? 'Check copied. Paste it into a fresh session.'
          : 'Prompt copied. Paste it into your agent.',
    );
  }

  async function share() {
    const id = ++revision.current;
    try {
      await navigator.share({ title: 'OpenGen setup', text });
      if (revision.current === id) setMessage('Shared setup instructions.');
    } catch (error) {
      if (revision.current === id && !(error instanceof Error && error.name === 'AbortError'))
        setMessage('Sharing unavailable. Use Copy instead.');
    }
  }

  function showPrices() {
    field.current?.closest('dialog')?.close();
    document.getElementById('compare')?.scrollIntoView();
  }

  return (
    <>
      <div role="status" className={styles.status}>
        {message}
      </div>
      <div className={styles.modes} role="group" aria-label="Access">
        <button type="button" aria-pressed={!workspace} onClick={() => choose({ mode: 'price' })}>
          Compare prices<small>Public · No sign-in</small>
        </button>
        <button
          type="button"
          aria-pressed={workspace}
          onClick={() => choose({ mode: 'workspace' })}
        >
          Connect workspace
          <small>1-click OAuth · Claude (Mobile &amp; Desktop) · ChatGPT web</small>
        </button>
      </div>
      {!api && (
        <label className={styles.client}>
          Agent
          <span>
            {client !== 'auto' && (
              <AgentIcon slug={client === 'muse-web' ? 'muse' : client} size={18} />
            )}
            <select
              aria-label="Choose your agent"
              value={client}
              onChange={(e) => choose({ client: e.target.value })}
            >
              {setupClients.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.name}
                </option>
              ))}
            </select>
          </span>
        </label>
      )}
      <div role="group" aria-label="Instructions" className={styles.steps}>
        {steps.map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={step === key}
            onClick={() => choose({ step: key })}
          >
            {stepNames[key]}
          </button>
        ))}
      </div>
      <div className={styles.preview}>
        <div>
          <label htmlFor="agent-setup-text">{title}</label>
          <button type="button" onClick={() => void copy()}>
            {action ?? (step === 'verify' ? 'Copy check' : 'Copy prompt')}
          </button>
        </div>
        <textarea
          id="agent-setup-text"
          ref={field}
          key={text}
          readOnly
          spellCheck={false}
          value={text}
          rows={Math.min(8, Math.max(2, text.split('\n').length, Math.ceil(text.length / 58)))}
          data-code={!!action}
        />
      </div>
      <p className={styles.hint}>{next}</p>
      {loopback && (
        <p className={styles.hint}>Local gateway. A hosted agent needs a public HTTPS address.</p>
      )}
      {!workspace && (
        <PostCopySignupBanner
          surface="agent_dialog"
          compact
          visible={copiedPrompt}
          onDismiss={() => setCopiedPrompt(false)}
        />
      )}
      {workspace && !sessionUnresolved && (
        <div className={styles.ctaBar} data-testid="agent-setup-workspace-cta">
          <div className={styles.ctaButtons}>
            <a
              className={styles.ctaPrimary}
              href={workspaceCta.primary.href}
              rel={workspaceCta.primary.nofollow ? 'nofollow' : undefined}
            >
              {workspaceCta.primary.label} →
            </a>
            <a
              className={styles.ctaSecondary}
              href={workspaceCta.secondary.href}
              rel={workspaceCta.secondary.nofollow ? 'nofollow' : undefined}
            >
              {workspaceCta.secondary.label}
            </a>
          </div>
          {workspaceCta.showSignupNote && <SignupNote offer={workspaceCta.offer} />}
        </div>
      )}
      <details key={client + mode + step} className={styles.help}>
        <summary>Having trouble connecting?</summary>
        {api || cli || client === 'muse-web' ? (
          <>
            <p>
              For a public check, run the estimate in a terminal with internet access. Use the exact
              variant, operation and supported inputs. Missing prices are unknown.
            </p>
            <p>
              For workspace access, confirm the intended gateway and account. Keep secrets out of
              chat. A public API response verifies pricing only.
            </p>
          </>
        ) : (
          <>
            <p>
              <strong>Missing tools or an old tool list?</strong> In ChatGPT, open Plugins → OpenGen
              → Settings → Refresh tools. Otherwise reload MCP in your client. Open a new
              conversation and use Verify.
            </p>
            <p>
              <strong>Unexpected login or HTTP 401?</strong>{' '}
              {workspace
                ? 'Use /mcp, complete browser consent and confirm the intended workspace.'
                : 'Use /mcp/readonly without credentials. Try the API if your client requires login.'}
            </p>
            <p>
              Check that OpenGen is enabled in this conversation. To undo a configuration change,
              remove only the entry you added.
            </p>
          </>
        )}
      </details>
      <div className={styles.footer}>
        <a href={guide}>
          {api
            ? workspace
              ? 'Manage API keys'
              : 'API guide'
            : client === 'auto'
              ? 'All client guides'
              : clientName + ' guide'}{' '}
          ↗
        </a>
        {canShare && !api && (
          <button type="button" onClick={() => void share()}>
            Share setup ↗
          </button>
        )}
        {!workspace && <a href="/playground">Try in Playground →</a>}
        {!workspace && client !== 'instinct' && (
          <a
            href="/#compare"
            onClick={(e) => {
              if (
                document.getElementById('compare') &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.shiftKey &&
                !e.altKey
              ) {
                e.preventDefault();
                showPrices();
              }
            }}
          >
            See sample prices ↓
          </a>
        )}
      </div>
    </>
  );
}
