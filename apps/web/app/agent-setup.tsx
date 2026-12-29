'use client';

import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AgentIcon, McpIcon } from './brand-icons';
import { publicSetupPrompt } from './agent-setup-prompt';
import { usePublicOrigin } from './public-origin';

const loadInstructions = () => import('./agent-setup-dialog');

const Instructions = lazy(() =>
  loadInstructions().catch(() => ({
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

type Launch = {
  opener: HTMLElement | null;
  copyBlocked: boolean;
  defaultMode?: 'price' | 'workspace';
};

export function useAgentSetup() {
  const [launch, setLaunch] = useState<Launch | null>(null);
  function open(
    opener: HTMLElement | null,
    copyBlocked = false,
    defaultMode?: 'price' | 'workspace',
  ) {
    setLaunch({ opener, copyBlocked, defaultMode });
  }
  const dialog =
    launch &&
    createPortal(<SetupDialog launch={launch} close={() => setLaunch(null)} />, document.body);
  return { open, dialog };
}

function SetupDialog({ launch, close }: { launch: Launch; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Open before the instructions' focus effect, even when the lazy chunk is cached.
  useLayoutEffect(() => {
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
        <Suspense
          fallback={
            <div className="agent-dialog-loading">
              <p role="status">Loading instructions…</p>
            </div>
          }
        >
          <Instructions copyBlocked={launch.copyBlocked} defaultMode={launch.defaultMode} />
        </Suspense>
      </div>
    </dialog>
  );
}

type OpenSetup = (opener: HTMLElement, copyBlocked: boolean) => void;
type HomeCopyOrigin = 'hero' | 'floating';
const CopyContext = createContext<{
  copied: boolean;
  postCopyOrigin: HomeCopyOrigin | null;
  dismissPostCopy: () => void;
  copy: (opener: HTMLButtonElement, openSetup: OpenSetup, source?: HomeCopyOrigin) => Promise<void>;
} | null>(null);

export function useHomeAgentCopyState() {
  const ctx = useContext(CopyContext);
  return {
    postCopyVisible: ctx?.postCopyOrigin === 'hero',
    postCopyOrigin: ctx?.postCopyOrigin ?? null,
    dismissPostCopy: ctx?.dismissPostCopy ?? (() => {}),
  };
}

// The floating bar mounts only after scrolling. Keep the timer and announcement
// on the page, so both buttons reflect the same clipboard write.
export function HomeAgentCopy({ children }: { children: ReactNode }) {
  const origin = usePublicOrigin();
  const [copied, setCopied] = useState(false);
  const [postCopyOrigin, setPostCopyOrigin] = useState<HomeCopyOrigin | null>(null);
  const copiedRef = useRef(false);
  const revision = useRef(0);
  const reset = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      revision.current++;
      copiedRef.current = false;
      window.clearTimeout(reset.current);
    },
    [],
  );

  async function copy(
    opener: HTMLButtonElement,
    openSetup: OpenSetup,
    source: HomeCopyOrigin = 'hero',
  ) {
    // A repeat tap while the "Prompt copied" confirmation is already visible
    // signals the visitor wants interactive setup steps rather than a silent no-op.
    if (copiedRef.current) {
      revision.current++;
      window.clearTimeout(reset.current);
      copiedRef.current = false;
      setCopied(false);
      if (
        opener.isConnected &&
        !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
      ) {
        openSetup(opener, false);
      }
      return;
    }
    const id = ++revision.current;
    const ok = await copySetup(publicSetupPrompt(origin));
    if (id !== revision.current) return;
    window.clearTimeout(reset.current);
    copiedRef.current = ok;
    setCopied(ok);
    if (ok) {
      void loadInstructions().catch(() => {});
      setPostCopyOrigin(source);
      reset.current = window.setTimeout(() => {
        copiedRef.current = false;
        setCopied(false);
      }, 3000);
    } else if (
      opener.isConnected &&
      !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
    ) {
      openSetup(opener, true);
    }
  }

  return (
    <CopyContext.Provider
      value={{
        copied,
        postCopyOrigin,
        dismissPostCopy: () => setPostCopyOrigin(null),
        copy,
      }}
    >
      {children}
      <span className="sr-only" role="status" aria-atomic="true">
        {copied ? 'Prompt copied. Paste it into your agent.' : ''}
      </span>
    </CopyContext.Provider>
  );
}

const featured = ['claude', 'chatgpt', 'claude-code', 'codex', 'cursor', 'muse'];

export function ConnectAgentButton({
  onConnect,
  source = 'hero',
}: {
  onConnect: OpenSetup;
  source?: HomeCopyOrigin;
}) {
  const feedback = useContext(CopyContext);
  // Clipboard writes require a live user gesture. A pre-hydration tap cannot be replayed later.
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => setReady(true), []);
  if (!feedback) throw new Error('ConnectAgentButton requires HomeAgentCopy');
  return (
    <button
      type="button"
      className="button button-outline home-connect"
      disabled={!ready}
      data-copied={feedback.copied || undefined}
      aria-label="Connect agent"
      aria-description="Copy setup prompt for Claude (Mobile & Desktop), ChatGPT web, and MCP clients"
      title="Copy setup prompt for Claude (Mobile & Desktop), ChatGPT web, and MCP clients"
      onClick={(event) => void feedback.copy(event.currentTarget, onConnect, source)}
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
      <span className="home-agent-label" aria-hidden="true">
        <span>
          Connect agent<small>Claude · ChatGPT</small>
        </span>
        {feedback.copied && (
          <span className="home-copy-result">
            <strong>
              <svg width="1.12em" height="1.12em" viewBox="0 0 18 18" fill="none">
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
                <span className="home-copy-prefix">Prompt </span>copied
              </span>
            </strong>
            <small>Paste into your agent</small>
          </span>
        )}
      </span>
    </button>
  );
}
