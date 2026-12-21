'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AgentIcon, McpIcon } from './brand-icons';
import { publicSetupPrompt } from './agent-setup-prompt';
import { usePublicOrigin } from './public-origin';

const Instructions = lazy(() =>
  import('./agent-setup-dialog').catch(() => ({
    default: () => (
      <p>
        Setup could not load. <a href="/docs/clients">Open the client guides</a>
      </p>
    ),
  })),
);

export async function copySetup(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

type Launch = { opener: HTMLElement | null; copied?: Promise<boolean> };

export function useAgentSetup() {
  const origin = usePublicOrigin();
  const [launch, setLaunch] = useState<Launch | null>(null);
  // Start clipboard access during the click, before loading the instructions chunk.
  function open(opener: HTMLElement | null, copy = false) {
    setLaunch({ opener, copied: copy ? copySetup(publicSetupPrompt(origin)) : undefined });
  }
  const dialog =
    launch &&
    createPortal(<SetupDialog launch={launch} close={() => setLaunch(null)} />, document.body);
  return { open, dialog };
}

function SetupDialog({ launch, close }: { launch: Launch; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
      if (launch.opener?.isConnected) launch.opener.focus({ preventScroll: true });
    };
  }, [launch]);
  return (
    <dialog
      ref={ref}
      className="agent-dialog"
      aria-labelledby="agent-setup-title"
      onClose={(e) => {
        if (!e.currentTarget.open) close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="agent-dialog-inner">
        <header>
          <h2 id="agent-setup-title">
            <McpIcon size={24} />
            Connect agent
          </h2>
          <button type="button" aria-label="Close setup" onClick={close}>
            ×
          </button>
        </header>
        <Suspense fallback={<p role="status">Loading instructions…</p>}>
          <Instructions initialCopy={launch.copied} />
        </Suspense>
      </div>
    </dialog>
  );
}

const featured = ['claude-code', 'codex', 'muse', 'chatgpt', 'cursor', 'grok-bot'];

export function ConnectAgentButton({
  onConnect,
}: {
  onConnect: (opener: HTMLElement, copy: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="button button-outline home-connect"
      aria-haspopup="dialog"
      aria-label="Connect agent"
      title="Copy setup prompt and open instructions"
      onClick={(event) => onConnect(event.currentTarget, true)}
    >
      <span className="home-agent-icons" aria-hidden="true">
        {featured.map((slug) => (
          <AgentIcon key={slug} slug={slug} size={18} />
        ))}
        <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
          <circle cx="2" cy="7" r="1.5" />
          <circle cx="7" cy="7" r="1.5" />
          <circle cx="12" cy="7" r="1.5" />
        </svg>
      </span>
      <span>
        Connect agent<small>Copy setup prompt</small>
      </span>
    </button>
  );
}
