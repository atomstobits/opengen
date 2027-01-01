'use client';

import {
  Component,
  lazy,
  memo,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { AgentIcon, McpIcon } from '../brand-icons';
import { connectActions, mcpAddress } from '../docs/clients/connect-actions';
import { useEarlyTyping } from '../early-typing';
import { trackClientEvent } from '../edition-analytics';
import { formatUsdPrice } from '../format-usd';
import { notifyBrowserSessionChanged } from '../gateway-access';
import { buildLoginHref, useHeaderSession } from '../header-session';
import { hasWorkspaceAuthority } from '../dashboard/activity-view';
import { writePlaygroundPrefill } from '../playground-prefill';
import { PostCopySignupBanner } from '../post-copy-signup-banner';
import { reverseVideoSharePath } from '../share-links';
import { CopyButton, Footer, Icon, SiteHeader } from '../ui';
import type { SkillShowcaseExample as Example } from '../edition-contract';
import {
  SKILLS_HUB_FAQS,
  DEFAULT_REVERSE_VIDEO_BRIEF,
  REVERSE_VIDEO_PRESETS,
  buildReverseVideoMcpPrompt,
  detectSourceUrlPlatform,
  type ReverseVideoBriefState as Draft,
} from './reverse-video-brief';
import { SocialVideoSources } from './social-video-sources';
import { ReverseVideoExamples } from './reverse-video-examples';
import { ReverseVideoInspector, type InspectedClipSummary } from './reverse-video-inspector';
import { saveRemix, takeRemix } from './remix-session';
import { agents, useAgentAccess, type State } from './agent-access';
import { composerPath, lengthLabel, validUrl, type SkillsPath } from './example-paths';
import {
  buildExampleEstimatePlan,
  fetchWorkflowBatchEstimate,
  type LiveWorkflowEstimate,
} from './example-estimate';
import s from './skills-home.module.css';

const loadSkillTools = () => import('./skill-tools').then((m) => ({ default: m.SkillTools }));
const preloadSkillTools = () => {
  void loadSkillTools().catch(() => {});
};
const Tools = lazy(loadSkillTools);
const loadInlineAuthModal = () =>
  import('../playground-inline-auth-modal').then((m) => ({
    default: m.PlaygroundInlineAuthModal,
  }));
const InlineAuthModal = lazy(loadInlineAuthModal);

class SkillsInlineAuthErrorBoundary extends Component<
  { loginHref: string; onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onError();
    window.location.assign(this.props.loginHref);
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const options = [
  ['url', 'Social or video link'],
  ['attachment', 'Chat attachment'],
  ['local', 'Local file'],
] as const;
const cleanDraft: Draft = {
  ...DEFAULT_REVERSE_VIDEO_BRIEF,
  sourceUrl: '',
  brief: '',
  budgetCap: 'ask',
  localFileHint: '',
};
const FREE_PREVIEW_MODEL_ID = 'kling/kling-image-4.0';
const FREE_PREVIEW_ROUTE_ID = 'kling-ap-southeast-1/kling-kling-image-4.0';
const FREE_PREVIEW_HREF = `/playground?model=${encodeURIComponent(FREE_PREVIEW_MODEL_ID)}&operation=text-to-image&route=${encodeURIComponent(FREE_PREVIEW_ROUTE_ID)}`;
const DEFAULT_FREE_PREVIEW_FRAME_PROMPT =
  'Cinematic hero keyframe of an artisan iced coffee pour under midnight neo-Tokyo neon reflections, 35mm film lighting, crisp editorial product photography';
type Placement =
  'hero' | 'handoff' | 'dock' | 'header' | 'inspect' | 'modal' | 'client_mark' | 'post_copy';

interface InlineAuthDialogState {
  readonly loginHref: string;
  readonly heading: string;
  readonly contextText: string;
  readonly footerText: string;
  readonly autoInspect?: boolean;
  readonly focusUpload?: boolean;
  readonly example?: Example;
  readonly clientSlug?: string;
  readonly resumeToken?: string;
}

function buildInlineAuthCopy(
  placement: Placement,
  options?: { example?: Example; clientTitle?: string; uploadIntent?: boolean },
): Pick<InlineAuthDialogState, 'heading' | 'contextText' | 'footerText'> {
  if (placement === 'inspect') {
    if (options?.uploadIntent) {
      return {
        heading: 'Sign in free to upload & inspect',
        contextText:
          'Upload a clip to preview exact shot cuts, timing & OpenGen cost · 10 clips free · No card',
        footerText:
          'Stays on Reverse Video — choose your video clip right here as soon as you sign in.',
      };
    }
    return {
      heading: 'Sign in free to inspect your clip',
      contextText:
        'Preview exact shot cuts, timing & OpenGen cost · 10 uploaded clips free · No card',
      footerText:
        'Stays on Reverse Video — clip inspection opens right here as soon as you sign in.',
    };
  }
  if (placement === 'client_mark' && options?.clientTitle) {
    return {
      heading: `Sign in to connect ${options.clientTitle}`,
      contextText: 'Free account · 1-click MCP setup & 2 free clip links · No card needed',
      footerText: `Stays on Reverse Video — your draft stays intact and ${options.clientTitle} setup opens right here.`,
    };
  }
  if (placement === 'post_copy') {
    return {
      heading: 'Prompt copied — connect OpenGen free',
      contextText:
        'Your agent needs OpenGen MCP connected before pasting this prompt · Free · No card',
      footerText: 'Stays on Reverse Video — connect your MCP agent right here after sign-in.',
    };
  }
  if (placement === 'modal' && options?.example) {
    return {
      heading: 'Sign in free to remix this example',
      contextText: `${options.example.title} · Inspect cuts & approve cost before generation · No card`,
      footerText:
        'Stays on Reverse Video — this example loads straight into your composer after sign-in.',
    };
  }
  return {
    heading: 'Sign in to connect your AI agent',
    contextText: 'Connect any MCP agent · 2 free links & 10 clip inspections · No card',
    footerText: 'Stays on Reverse Video — your brief and reference clip stay right here.',
  };
}
export interface OtherSkillLink {
  readonly slug: string;
  readonly title: string;
  readonly tagline: string;
}

const DEFAULT_OTHER_SKILLS: readonly OtherSkillLink[] = [
  {
    slug: 'blender-video',
    title: 'Blender Video',
    tagline:
      'Your agent writes a Blender script, checks it for free and renders the video on our GPUs.',
  },
];

const SkillsStaticLowerSections = memo(function SkillsStaticLowerSections({
  otherSkills,
}: {
  otherSkills: readonly OtherSkillLink[];
}) {
  return (
    <>
      <section className={s.read} aria-labelledby="more-skills">
        <h2 id="more-skills">More skills</h2>
        {otherSkills.map((skill) => (
          <a key={skill.slug} className={s.skillCard} href={`/skills/${skill.slug}`}>
            <h3>{skill.title}</h3>
            <p>{skill.tagline}</p>
            <Icon name="arrow" size={18} />
          </a>
        ))}
      </section>
      <section className={s.questions} id="faq">
        <div>
          <h2>Questions about OpenGen Skills</h2>
          <p>Want a single model run in the browser?</p>
          <a className={s.textLink} href="/playground">
            Open Model Playground →
          </a>
        </div>
        <div>
          {SKILLS_HUB_FAQS.map((item) => (
            <details key={item.question}>
              <summary>{item.question}</summary>
              <p>{item.answer}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
});

const MemoSiteHeader = memo(SiteHeader);
const MemoFooter = memo(Footer);

export function SkillsHome({
  examples,
  origin,
  pagePath,
  otherSkills = DEFAULT_OTHER_SKILLS,
}: {
  examples: readonly Example[];
  origin: string;
  pagePath: SkillsPath;
  otherSkills?: readonly OtherSkillLink[];
}) {
  const [choice, setChoice] = useState('');
  const [switching, setSwitching] = useState(false);
  const [actionsVisible, setActionsVisible] = useState(false);
  const handoffAction = useRef<HTMLDivElement>(null);
  const { status, recheck, canSignUp, selected } = useAgentAccess();
  const { session, checkingAuthority } = useHeaderSession();
  const activeAuthorityKey =
    session?.authenticated &&
    !checkingAuthority &&
    hasWorkspaceAuthority({
      workspaceId: session.workspaceId ?? null,
      recoveryScope: session.recoveryScope ?? null,
    })
      ? JSON.stringify([session.workspaceId ?? null, session.recoveryScope ?? null])
      : '';
  const client = choice || selected;
  const name = agents.find(([id]) => id === client)![1];
  const access = status(client);
  const visitor = access === 'guest';
  const signup = visitor && canSignUp && webEditionClient.edition === 'ee';
  const [inlineAuthUnavailable, setInlineAuthUnavailable] = useState(false);
  const [inlineAuthState, setInlineAuthState] = useState<InlineAuthDialogState | null>(null);
  const hasInlineAuthProviders = Boolean(
    session?.authProviders &&
    (session.authProviders.oidc || session.authProviders.github || session.authProviders.emailOtp),
  );
  const canUseInlineAuth = signup && hasInlineAuthProviders && !inlineAuthUnavailable;
  const [exampleId, setExampleId] = useState('');
  const [viewing, setViewing] = useState(false);
  const [draft, setDraft] = useState<Draft>(cleanDraft);
  const trimmedDraftUrl = draft.sourceMode === 'url' ? draft.sourceUrl.trim() : '';
  const matchedSampleExample = trimmedDraftUrl
    ? (examples.find((item) => item.source.postUrl === trimmedDraftUrl) ?? null)
    : null;
  const loadedExample = examples.find((item) => item.id === exampleId) ?? matchedSampleExample;
  const loaded = loadedExample?.title;
  const [loadedEstimate, setLoadedEstimate] = useState<LiveWorkflowEstimate | null>(null);
  const [loadedEstimatePending, setLoadedEstimatePending] = useState(false);
  const [inDraft, setInDraft] = useState(false);
  const [autoInspect, setAutoInspect] = useState(false);
  const [pendingPostAuthInspect, setPendingPostAuthInspect] = useState(false);
  const [focusUpload, setFocusUpload] = useState(false);
  const [pendingFocusUpload, setPendingFocusUpload] = useState(false);
  const [inspectedClip, setInspectedClip] = useState<InspectedClipSummary | null>(null);
  const activeInspectedClip =
    inspectedClip && activeAuthorityKey && inspectedClip.authorityKey === activeAuthorityKey
      ? inspectedClip
      : null;

  useEffect(() => {
    setInspectedClip((prev) =>
      prev && activeAuthorityKey && prev.authorityKey === activeAuthorityKey ? prev : null,
    );
  }, [activeAuthorityKey]);

  useEffect(() => {
    if (!pendingPostAuthInspect) return;
    if (session?.authenticated && !checkingAuthority) {
      setPendingPostAuthInspect(false);
      setAutoInspect(true);
    }
  }, [pendingPostAuthInspect, session?.authenticated, checkingAuthority]);

  useEffect(() => {
    if (!pendingFocusUpload) return;
    if (session?.authenticated && !checkingAuthority) {
      setPendingFocusUpload(false);
      setFocusUpload(true);
    }
  }, [pendingFocusUpload, session?.authenticated, checkingAuthority]);
  const [connectCopied, setConnectCopied] = useState(false);
  const [mobileShareState, setMobileShareState] = useState<'idle' | 'copied'>('idle');
  const connectTimer = useRef<number | undefined>(undefined);
  const shareTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const fields = editor.current?.querySelector('div[data-fields]');
    if (!fields || !('IntersectionObserver' in window)) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        const next = !!entry && entry.intersectionRatio > 0.48;
        startTransition(() => setInDraft(next));
      },
      { threshold: [0, 0.48, 1] },
    );
    obs.observe(fields);
    const action = handoffAction.current;
    const actions = new IntersectionObserver(([entry]) => {
      const next = Boolean(entry?.isIntersecting);
      startTransition(() => setActionsVisible(next));
    });
    if (action) actions.observe(action);
    return () => {
      obs.disconnect();
      actions.disconnect();
    };
  }, []);

  // Fetch live catalog cost preview when an example is loaded into the composer.
  useEffect(() => {
    if (!loadedExample) {
      setLoadedEstimate(null);
      setLoadedEstimatePending(false);
      return;
    }
    const controller = new AbortController();
    setLoadedEstimate(null);
    setLoadedEstimatePending(true);
    const plan = buildExampleEstimatePlan(loadedExample);
    fetchWorkflowBatchEstimate(plan, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setLoadedEstimate(res);
          setLoadedEstimatePending(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadedEstimatePending(false);
        }
      });
    return () => controller.abort();
  }, [loadedExample]);

  const [feedback, setFeedback] = useState<'idle' | 'success' | 'manual'>('idle');
  const [copiedPromptOnce, setCopiedPromptOnce] = useState(false);
  const [error, setError] = useState('');
  const [errorAttempt, setErrorAttempt] = useState(0);
  const [showText, setShowText] = useState(false);
  const [tools, setTools] = useState(false);

  const [hydrated, setHydrated] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const main = useRef<HTMLElement>(null);
  const quickSource = useRef<HTMLInputElement>(null);
  const [linkError, setLinkError] = useState(false);
  const [notice, setNotice] = useState('');
  const started = useRef(false);
  const initialized = useRef(false);
  const editor = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLInputElement>(null);
  const direction = useRef<HTMLTextAreaElement>(null);
  const payload = useRef<HTMLTextAreaElement>(null);
  const handoffCopyButton = useRef<HTMLButtonElement>(null);
  const turn = useRef(0);
  const activeConnect = useMemo(
    () => connectActions(origin).find((item) => item.id === client) ?? null,
    [client, origin],
  );
  const setupUrl = activeConnect?.guide
    ? '/docs/clients/' + activeConnect.guide
    : '/docs/clients/' + (client === 'grok' ? 'grok-bot' : client);

  const copyText = useMemo(
    () =>
      buildReverseVideoMcpPrompt(draft, origin, activeInspectedClip) +
      '\nFirst check that OpenGen is available in this conversation and confirm workspace access and permissions. If setup is needed, ask before making changes and use the guide for ' +
      (visitor || access === 'checking' ? 'your MCP client' : name) +
      ' at ' +
      origin +
      (visitor || access === 'checking' ? '/docs/clients' : setupUrl) +
      '.md. Do not request secrets.',
    [draft, origin, activeInspectedClip, visitor, access, name, setupUrl],
  );
  const mode = draft.workMode;
  const detected =
    draft.sourceMode === 'url' && validUrl(draft.sourceUrl)
      ? detectSourceUrlPlatform(draft.sourceUrl)
      : null;

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const url = new URL(location.href);
    const params = url.searchParams;
    const resume = params.get('resume');
    const example = examples.find((e) => e.id === params.get('example'));
    let saved = null;
    try {
      saved = takeRemix(sessionStorage, pagePath, resume);
    } catch {
      /* Storage can be disabled in an embedded browser. */
    }
    if (params.has('resume') || params.has('skill_flow') || params.has('skill_cta')) {
      for (const key of ['resume', 'skill_flow', 'skill_cta']) params.delete(key);
      // Preserve unrelated query parameters and Next's route state.
      history.replaceState(history.state, '', url);
    }
    if (saved?.client) setChoice(saved.client);
    if (saved?.focusUpload) setFocusUpload(true);
    // An edit made before hydration takes priority over stored or public examples.
    if (!source.current?.value && !direction.current?.value && !quickSource.current?.value) {
      if (saved) {
        const {
          autoInspect: wantsInspect,
          focusUpload: _wantsUpload,
          client: _restoredClient,
          ...restoredEdits
        } = saved;
        setDraft({ ...cleanDraft, ...restoredEdits });
        setExampleId(example?.id ?? '');
        if (wantsInspect) setAutoInspect(true);
        started.current = true;
        trackClientEvent('skills_draft_restored');
        requestAnimationFrame(() =>
          document
            .getElementById(!wantsInspect && url.hash === '#handoff' ? 'handoff' : 'composer')
            ?.scrollIntoView({ behavior: 'instant' }),
        );
      } else if (resume) {
        setNotice(
          'Your previous draft is unavailable in this tab. Choose a reference to continue.',
        );
        requestAnimationFrame(() => editor.current?.scrollIntoView({ behavior: 'instant' }));
      } else if (example) useExample(example, url.hash !== '#handoff');
    }
    setHydrated(true);
    return () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(connectTimer.current);
      window.clearTimeout(shareTimer.current);
      turn.current++;
    };
  }, []);

  useEarlyTyping(main, (text, field) => {
    if (field.name === 'reuseVisuals') return change({ reuseVisuals: !!text });
    if (field.name === 'reuseAudio') return change({ reuseAudio: !!text });
    change(field === direction.current ? { brief: text } : { sourceMode: 'url', sourceUrl: text });
  });

  const go = (toBrief = false) =>
    requestAnimationFrame(() => {
      const node = toBrief ? direction.current : (source.current ?? direction.current);
      if (!matchMedia('(pointer:coarse)').matches) node?.focus({ preventScroll: true });
      editor.current?.scrollIntoView({
        block: 'start',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    });

  function change(patch: Partial<Draft>) {
    setLinkError(false);
    setNotice('');
    if (
      !started.current &&
      (patch.sourceUrl || patch.localFileHint || patch.brief || patch.sourceMode === 'attachment')
    ) {
      started.current = true;
      trackClientEvent('skills_draft_started', {
        source_mode: patch.sourceMode ?? draft.sourceMode,
      });
    }
    turn.current++;
    setFeedback('idle');
    setError('');
    setErrorAttempt(0);
    const sourceChanged =
      (patch.sourceMode !== undefined && patch.sourceMode !== draft.sourceMode) ||
      (patch.sourceUrl !== undefined && patch.sourceUrl !== draft.sourceUrl) ||
      (patch.localFileHint !== undefined && patch.localFileHint !== draft.localFileHint);
    if (sourceChanged) {
      setExampleId('');
      setInspectedClip(null);
      patch = { ...patch, reuseVisuals: false, reuseAudio: false };
    }
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  function useExample(ex: Example, scroll = true) {
    trackClientEvent('skills_example_used');
    change({
      sourceMode: 'url',
      sourceUrl: ex.source.postUrl,
      workMode: ex.mode,
      brief: ex.workflow.brief,
      aspectRatio: 'match',
      renderPreference: 'auto',
    });
    setShowText(false);
    setViewing(false);
    setExampleId(ex.id);
    if (scroll) go(true);
  }

  async function copy() {
    if (!activeInspectedClip && draft.sourceMode === 'url' && !validUrl(draft.sourceUrl)) {
      setError(
        'Add a public HTTPS link to a video or social post, choose an example or attach a clip in your chat.',
      );
      setErrorAttempt((attempt) => attempt + 1);
      go();
      return;
    }
    if (!activeInspectedClip && draft.sourceMode === 'local' && !draft.localFileHint.trim()) {
      setError('Enter a path your coding agent can read.');
      setErrorAttempt((attempt) => attempt + 1);
      go();
      return;
    }
    const id = ++turn.current;
    try {
      await navigator.clipboard.writeText(copyText);
      if (id !== turn.current) return;
      window.clearTimeout(timer.current);
      setError('');
      setErrorAttempt(0);
      setFeedback('success');
      setCopiedPromptOnce(true);
      trackClientEvent('skills_prompt_copied', { access });
      timer.current = window.setTimeout(() => setFeedback('idle'), 3500);
    } catch {
      if (id !== turn.current) return;
      window.clearTimeout(timer.current);
      setShowText(true);
      setFeedback('manual');
      requestAnimationFrame(() => {
        payload.current?.focus();
        payload.current?.select();
      });
    }
  }

  async function copyConnectSnippet(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      window.clearTimeout(connectTimer.current);
      setConnectCopied(true);
      trackClientEvent('skills_client_guide_clicked', {
        client,
        access,
        placement: 'inline_copy',
      });
      connectTimer.current = window.setTimeout(() => setConnectCopied(false), 2200);
    } catch {
      window.open(setupUrl, '_blank', 'noreferrer');
    }
  }

  const heading: Record<State, string> = {
    guest: signup ? 'Connect your agent' : 'Get your prompt',
    setup: 'Connect your agent',
    authorized: 'Continue in ' + name,
    limited: 'Review agent access',
    checking: 'Checking agent access',
    unknown: 'Check your connection',
  };
  const intro: Record<State, string> = {
    guest: signup
      ? 'Connect your agent with a free account. Review the price before generation.'
      : 'Connect your agent and paste the prompt into a new chat.',
    setup: 'Choose an agent to connect in one click or copy its command.',
    authorized: 'Paste into a new ' + name + ' chat. Review the quote before generating.',
    limited: 'Review workspace and agent permissions before generating.',
    unknown: 'We couldn’t confirm access. Copy the prompt or check your agent setup.',
    checking: 'Your draft stays here while OpenGen checks this workspace.',
  };
  const primary =
    visitor || access === 'setup'
      ? 'Connect agent'
      : access === 'limited'
        ? 'Review access'
        : 'Agent instructions';
  const label =
    access === 'authorized'
      ? 'Copy prompt for ' + name
      : signup
        ? 'Copy prompt template'
        : 'Copy MCP prompt';

  function choose(slug: string) {
    setChoice(slug);
    setSwitching(false);
    setFeedback('idle');
    setConnectCopied(false);
    turn.current++;
  }

  const hasSource =
    Boolean(activeInspectedClip) ||
    draft.sourceMode === 'attachment' ||
    (draft.sourceMode === 'url' ? validUrl(draft.sourceUrl) : !!draft.localFileHint.trim());
  const returnPath = composerPath(exampleId, pagePath).replace(
    '#composer',
    hasSource ? '#handoff' : '#composer',
  );
  const loginHref = buildLoginHref({ returnTo: returnPath });
  const inspectLoginHref = buildLoginHref({ returnTo: composerPath(exampleId, pagePath) });

  function prepareAuthNavigation(
    placement: Placement,
    options?: {
      autoInspect?: boolean;
      focusUpload?: boolean;
      example?: Example;
      clientSlug?: string;
      clientTitle?: string;
    },
  ): { ok: false } | { ok: true; loginHref: string; hasEdits: boolean; resumeToken?: string } {
    const modalExample = options?.example;
    const targetDraft: Draft = modalExample
      ? {
          ...cleanDraft,
          sourceMode: 'url',
          sourceUrl: modalExample.source.postUrl,
          workMode: modalExample.mode,
          brief: modalExample.workflow.brief,
          aspectRatio: 'match',
          renderPreference: 'auto',
        }
      : draft;
    const baseReturn = modalExample
      ? composerPath(modalExample.id, pagePath).replace('#composer', '#handoff')
      : options?.clientSlug
        ? composerPath(exampleId, pagePath).replace('#composer', '#handoff')
        : placement === 'inspect'
          ? composerPath(exampleId, pagePath)
          : returnPath;
    const dest = new URL(baseReturn, location.origin);
    const hasEdits = Boolean(
      modalExample ||
      targetDraft.brief ||
      targetDraft.sourceUrl ||
      targetDraft.localFileHint ||
      targetDraft.sourceMode !== 'url' ||
      targetDraft.workMode !== 'remix' ||
      targetDraft.aspectRatio !== 'match' ||
      targetDraft.reuseVisuals ||
      targetDraft.reuseAudio,
    );
    let resumeToken: string | undefined;
    if (hasEdits || options?.autoInspect || options?.focusUpload || options?.clientSlug) {
      try {
        resumeToken = saveRemix(sessionStorage, pagePath, targetDraft, {
          autoInspect: options?.autoInspect,
          focusUpload: options?.focusUpload,
          client: options?.clientSlug,
        });
        dest.searchParams.set('resume', resumeToken);
      } catch {
        return { ok: false };
      }
    }
    if (webEditionClient.canTrackEvents?.() && typeof crypto.randomUUID === 'function') {
      const flow = crypto.randomUUID();
      dest.searchParams.set('skill_flow', flow);
      dest.searchParams.set('skill_cta', placement);
      trackClientEvent('skills_auth_clicked', {
        skill_flow: flow,
        skill_cta: placement,
        has_draft: hasEdits,
        inline_modal: canUseInlineAuth,
        ...(options?.clientSlug ? { client: options.clientSlug } : {}),
      });
    }
    return {
      ok: true,
      loginHref: buildLoginHref({ returnTo: dest.pathname + dest.search + dest.hash }),
      hasEdits,
      ...(resumeToken ? { resumeToken } : {}),
    };
  }

  function clearSavedResume(token: string | undefined) {
    if (!token) return;
    try {
      takeRemix(sessionStorage, pagePath, token);
    } catch {
      /* Storage unavailable */
    }
  }

  function beginLogin(
    event: React.MouseEvent<HTMLAnchorElement>,
    placement: Placement,
    options?: {
      autoInspect?: boolean;
      example?: Example;
      clientSlug?: string;
      clientTitle?: string;
    },
  ) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.defaultPrevented
    )
      return;
    const prepared = prepareAuthNavigation(placement, options);
    if (!prepared.ok) {
      // Keep the original editor alive if the browser blocks tab storage.
      setNotice('Return to this tab after signing in to keep your edits.');
      if (placement === 'client_mark') {
        event.preventDefault();
        window.open(
          buildLoginHref({
            returnTo: composerPath(exampleId, pagePath).replace('#composer', '#handoff'),
          }),
          '_blank',
          'noopener,noreferrer',
        );
        return;
      }
      event.currentTarget.target = '_blank';
      event.currentTarget.rel = 'noopener nofollow';
      return;
    }
    event.preventDefault();
    if (canUseInlineAuth) {
      if (options?.clientSlug) setChoice(options.clientSlug);
      setInlineAuthState({
        loginHref: prepared.loginHref,
        ...buildInlineAuthCopy(placement, options),
        autoInspect: options?.autoInspect,
        example: options?.example,
        clientSlug: options?.clientSlug,
        resumeToken: prepared.resumeToken,
      });
      return;
    }
    location.assign(prepared.loginHref);
  }

  function openGuestUploadInlineAuth() {
    if (!canUseInlineAuth) return;
    const prepared = prepareAuthNavigation('inspect', { focusUpload: true });
    if (!prepared.ok) {
      setNotice('Return to this tab after signing in to keep your edits.');
      window.open(inspectLoginHref, '_blank', 'noopener,noreferrer');
      return;
    }
    setInlineAuthState({
      loginHref: prepared.loginHref,
      ...buildInlineAuthCopy('inspect', { uploadIntent: true }),
      focusUpload: true,
      resumeToken: prepared.resumeToken,
    });
  }

  const nextAction = (
    placement: Exclude<Placement, 'header' | 'inspect' | 'modal' | 'client_mark' | 'post_copy'>,
    options?: { tabIndex?: number },
  ) =>
    signup ? (
      <a
        className={s.join}
        href={loginHref}
        rel="nofollow"
        tabIndex={options?.tabIndex}
        onClick={(e) => beginLogin(e, placement)}
      >
        <span>
          {placement === 'handoff' ? 'Sign up to connect' : 'Sign up to remix'}{' '}
          <Icon name="arrow" size={16} />
        </span>
        {placement === 'hero' ? (
          <small className={s.joinSub}>
            <span>Free</span>
            <span className={s.joinAgentPill} aria-hidden="true">
              <AgentIcon slug="claude" size={11} />
              <AgentIcon slug="chatgpt" size={11} />
              <AgentIcon slug="grok" size={11} />
              <span>…</span>
            </span>
            <span>No card</span>
          </small>
        ) : (
          <small>Free · No card</small>
        )}
      </a>
    ) : (
      <a href="#handoff" className={s.join} tabIndex={options?.tabIndex}>
        {primary}
        <Icon name="arrow" size={17} />
      </a>
    );

  function submitLink(e: React.FormEvent) {
    e.preventDefault();
    if (draft.sourceMode !== 'url' || !validUrl(draft.sourceUrl)) {
      setLinkError(true);
      trackClientEvent('skills_hero_link_error', { reason: 'invalid_https' });
      quickSource.current?.focus();
      return;
    }
    if (typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches) {
      quickSource.current?.blur();
    }
    trackClientEvent('skills_link_continued');
    go(true);
  }

  function handleMobilePlayground(
    placement:
      | 'mobile_bridge'
      | 'inspector_ready'
      | 'inspector_error'
      | 'post_copy_banner'
      | 'desktop_handoff' = 'mobile_bridge',
  ) {
    const promptText = draft.brief.trim() || DEFAULT_FREE_PREVIEW_FRAME_PROMPT;
    writePlaygroundPrefill({
      modelId: FREE_PREVIEW_MODEL_ID,
      operation: 'text-to-image',
      prompt: promptText,
      settings: { routeId: FREE_PREVIEW_ROUTE_ID },
      source: 'reverse-video-preview',
    });
    trackClientEvent('skills_mobile_playground_clicked', {
      access,
      has_draft: Boolean(draft.brief.trim()),
      has_inspected_clip: Boolean(activeInspectedClip),
      placement,
    });
    location.assign(FREE_PREVIEW_HREF);
  }

  async function handleMobileDesktopLink() {
    const cleanDesktopHref =
      origin + composerPath(exampleId, pagePath).replace('#composer', '#handoff');
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'OpenGen Reverse Video — Resume on desktop',
          url: cleanDesktopHref,
        });
        trackClientEvent('skills_mobile_resume_clicked', {
          method: 'share',
          has_example: Boolean(exampleId),
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(cleanDesktopHref);
      window.clearTimeout(shareTimer.current);
      setMobileShareState('copied');
      trackClientEvent('skills_mobile_resume_clicked', {
        method: 'copy',
        has_example: Boolean(exampleId),
      });
      shareTimer.current = window.setTimeout(() => setMobileShareState('idle'), 2800);
    } catch {
      /* Clipboard unavailable */
    }
  }

  const handleAutoInspectHandled = useCallback(() => setAutoInspect(false), []);
  const handleFocusUploadHandled = useCallback(() => setFocusUpload(false), []);

  // Keep refs to the latest handlers so memoized children (ReverseVideoExamples,
  // ReverseVideoInspector, SiteHeader) do not re-render on every composer keystroke.
  const useExampleRef = useRef(useExample);
  useExampleRef.current = useExample;
  const handleUseExample = useCallback((ex: Example) => useExampleRef.current(ex), []);
  const handleInspectorTryExample = useMemo(
    () =>
      examples[0]
        ? () => {
            trackClientEvent('skills_example_selected', {
              placement: 'inspector_error',
            });
            useExampleRef.current(examples[0]!, false);
          }
        : undefined,
    [examples],
  );
  const handleMobilePlaygroundRef = useRef(handleMobilePlayground);
  handleMobilePlaygroundRef.current = handleMobilePlayground;
  const handleInspectorTryFreePreview = useCallback(
    (placement: 'inspector_ready' | 'inspector_error') =>
      handleMobilePlaygroundRef.current(placement),
    [],
  );

  const beginLoginRef = useRef(beginLogin);
  beginLoginRef.current = beginLogin;
  const inspectBillingReturnTo = composerPath(loadedExample?.id ?? exampleId, pagePath);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const inspectBillingReturnToRef = useRef(inspectBillingReturnTo);
  inspectBillingReturnToRef.current = inspectBillingReturnTo;
  const handlePrepareCheckoutReturn = useCallback(() => {
    const baseReturn = inspectBillingReturnToRef.current;
    if (typeof window === 'undefined') return baseReturn;
    const dest = new URL(baseReturn, window.location.origin);
    try {
      dest.searchParams.set('resume', saveRemix(sessionStorage, pagePath, draftRef.current));
    } catch {
      return baseReturn;
    }
    return dest.pathname + dest.search + dest.hash;
  }, [pagePath]);

  const openGuestUploadInlineAuthRef = useRef(openGuestUploadInlineAuth);
  openGuestUploadInlineAuthRef.current = openGuestUploadInlineAuth;
  const handleGuestUploadClick = useMemo(
    () => (canUseInlineAuth ? () => openGuestUploadInlineAuthRef.current() : undefined),
    [canUseInlineAuth],
  );
  const handleInspectLogin = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) =>
      beginLoginRef.current(e, 'inspect', { autoInspect: true }),
    [],
  );
  const getModalSignupAction = useMemo(
    () =>
      signup
        ? (ex: Example) => ({
            href: buildLoginHref({
              returnTo: composerPath(ex.id, pagePath).replace('#composer', '#handoff'),
            }),
            onClick: (e: React.MouseEvent<HTMLAnchorElement>) =>
              beginLoginRef.current(e, 'modal', { example: ex }),
          })
        : undefined,
    [signup, pagePath],
  );
  const headerSkillAuth = useMemo(
    () =>
      signup
        ? {
            href: loginHref,
            onClick: (e: React.MouseEvent<HTMLAnchorElement>) => beginLoginRef.current(e, 'header'),
          }
        : undefined,
    [signup, loginHref],
  );

  const dockOpen = inDraft && !actionsVisible && !viewing;

  return (
    <>
      <MemoSiteHeader active="skills" skillLanding skillAuth={headerSkillAuth} />
      <main className={s.page} ref={main}>
        <section className={s.hero} aria-labelledby="headline">
          <div className={s.intro}>
            <div className={s.kicker}>
              <nav aria-label="Breadcrumb">
                <McpIcon size={18} />
                {pagePath === '/skills' ? (
                  <span aria-current="page">MCP Skills</span>
                ) : (
                  <a href="/skills">MCP Skills</a>
                )}
                <span aria-hidden="true">/</span>
                {pagePath === '/skills/reverse-video' ? (
                  <span aria-current="page">Reverse Video</span>
                ) : (
                  <a href="/skills/reverse-video" aria-label="Open Reverse Video MCP skill details">
                    Reverse Video
                  </a>
                )}
              </nav>
              <CopyButton
                disabled={!hydrated}
                className={s.shortLink}
                text={origin + reverseVideoSharePath}
                label="Copy short link"
                ariaLabel="Copy short link"
                copiedLabel="Link copied"
                manualCopyLabel="Short link to copy"
              />
            </div>
            <h1 id="headline">
              Remix a video with your <em>AI agent.</em>
            </h1>
            <p>
              Keep the cuts. Change the product, setting or style. Inspect shot cuts and exact cost
              for free, then approve the price before generation.
            </p>
          </div>
          <div className={s.heroActions}>
            <div className={s.quickEntry}>
              <form
                onSubmit={submitLink}
                noValidate
                className={s.linkBar + ' og-private-content ph-no-capture'}
              >
                <Icon name="link" size={18} />
                <input
                  type="url"
                  inputMode="url"
                  aria-label="Social post or video link for remix"
                  placeholder="Paste a social link"
                  autoComplete="off"
                  ref={quickSource}
                  data-early-typing
                  value={draft.sourceMode === 'url' ? draft.sourceUrl : ''}
                  aria-invalid={linkError}
                  aria-describedby={linkError ? 'quick-error' : 'quick-sources'}
                  onChange={(e) => change({ sourceMode: 'url', sourceUrl: e.target.value })}
                />
                <button type="submit" disabled={!hydrated}>
                  Next <Icon name="arrow" size={16} />
                </button>
              </form>
              <SocialVideoSources id="quick-sources" />
              {linkError && (
                <p id="quick-error" className={s.error} role="alert">
                  Use an HTTPS link to a public video or social post.
                </p>
              )}
            </div>
            {examples[0] ? (
              <button
                type="button"
                className={s.start}
                disabled={!hydrated}
                onClick={() => {
                  trackClientEvent('skills_example_selected', { placement: 'hero' });
                  useExample(examples[0]!);
                }}
              >
                <Icon name="play" size={16} />
                Try an example
              </button>
            ) : (
              <a className={s.start} href="#composer">
                More inputs
              </a>
            )}
            {nextAction('hero')}
          </div>
        </section>
        {examples.length > 0 && (
          <ReverseVideoExamples
            examples={examples}
            hub
            onUseBrief={handleUseExample}
            onViewerChange={setViewing}
            getSignupAction={getModalSignupAction}
          />
        )}
        <section className={s.composer} id="composer" ref={editor} aria-labelledby="composer-title">
          <div className={s.sectionTitle}>
            <h2 id="composer-title">Reverse Video</h2>
            <span>Free to inspect &amp; quote · You approve the price before generation</span>
          </div>
          {notice && <p role="status">{notice}</p>}
          <div className={s.work}>
            <div className={s.fields + ' og-private-content ph-no-capture'} data-fields>
              <div className={s.row}>
                <h3>
                  <b>1</b>Choose your reference
                </h3>
                {loaded ? (
                  <button
                    type="button"
                    className={s.textLink}
                    onClick={() => {
                      change(cleanDraft);
                      started.current = false;
                      setShowText(false);
                      go();
                    }}
                  >
                    Start fresh
                  </button>
                ) : examples.length > 0 ? (
                  <a className={s.textLink} href="#examples">
                    Examples ↑
                  </a>
                ) : null}
              </div>
              <div className={s.switch} role="group" aria-label="Video input" data-early-click>
                {options.map(([value, title]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={draft.sourceMode === value}
                    onClick={() => change({ sourceMode: value })}
                  >
                    {title}
                  </button>
                ))}
              </div>
              {draft.sourceMode === 'url' ? (
                <>
                  <input
                    type="url"
                    ref={source}
                    data-early-typing
                    aria-label="Source video URL or social post link"
                    autoComplete="off"
                    placeholder="Social post or video URL"
                    aria-describedby="reference-sources"
                    value={draft.sourceUrl}
                    onChange={(e) => change({ sourceUrl: e.target.value })}
                  />
                  <SocialVideoSources id="reference-sources" />
                  <p className={s.hint + ' ' + s.sourceHint} aria-live="polite">
                    {loadedExample ? (
                      <>
                        Example · {loadedExample.title} · {loadedExample.workflow.shotCount} shots ·{' '}
                        {lengthLabel(loadedExample)} ·{' '}
                        {loadedEstimate?.totalEstimatedMicros != null
                          ? `Sample ${formatUsdPrice(loadedEstimate.totalEstimatedMicros, true)}`
                          : loadedEstimatePending
                            ? 'Pricing…'
                            : 'Quote before run'}
                      </>
                    ) : (
                      (detected?.label ?? '\u00A0')
                    )}
                  </p>
                </>
              ) : draft.sourceMode === 'local' ? (
                <>
                  <input
                    ref={source}
                    type="text"
                    aria-label="Local file path"
                    autoComplete="off"
                    placeholder="./my-clip.mp4"
                    value={draft.localFileHint}
                    onChange={(e) => change({ localFileHint: e.target.value })}
                  />
                  <p className={s.hint}>Your local coding agent must be able to read this file.</p>
                </>
              ) : (
                <p className={s.attach}>
                  Attach your clip in your agent’s chat when you paste the prompt. Use a clip you
                  own or have permission to adapt.
                </p>
              )}
              <ReverseVideoInspector
                sourceMode={draft.sourceMode}
                sourceUrl={draft.sourceUrl}
                inspectUrlOverride={matchedSampleExample?.media.originalVideoUrl ?? null}
                billingReturnTo={inspectBillingReturnTo}
                onPrepareCheckoutReturn={handlePrepareCheckoutReturn}
                autoInspect={autoInspect}
                onAutoInspectHandled={handleAutoInspectHandled}
                focusUpload={focusUpload}
                onFocusUploadHandled={handleFocusUploadHandled}
                loginHref={inspectLoginHref}
                onSignInToInspect={handleInspectLogin}
                onGuestUploadClick={handleGuestUploadClick}
                onInspected={setInspectedClip}
                onTryExample={handleInspectorTryExample}
                onTryFreePreview={handleInspectorTryFreePreview}
              />
              {error && (
                <p role="alert" className={s.error} data-attempt={errorAttempt}>
                  {error}
                </p>
              )}
              <h3>
                <b>2</b>Describe the result
              </h3>
              <div className={s.switch} role="group" aria-label="Creative mode" data-early-click>
                {(['remix', 'replicate'] as const).map((v) => (
                  <button
                    type="button"
                    key={v}
                    aria-pressed={mode === v}
                    onClick={() => change({ workMode: v })}
                  >
                    {v === 'remix' ? 'Remix the style' : 'Match the original'}
                  </button>
                ))}
              </div>
              <textarea
                ref={direction}
                data-early-typing
                aria-label="Creative direction"
                value={draft.brief}
                rows={4}
                onChange={(e) => change({ brief: e.target.value })}
                placeholder={
                  mode === 'remix'
                    ? 'Keep the cuts, but turn this into a midnight coffee ad with neon reflections.'
                    : 'What details should your agent preserve?'
                }
              />
              <fieldset className={s.reuse}>
                <legend>
                  Generate new visuals and audio by default. To keep just one part, name it in your
                  brief.
                </legend>
                <label>
                  <input
                    type="checkbox"
                    name="reuseVisuals"
                    data-early-typing
                    autoComplete="off"
                    checked={!!draft.reuseVisuals}
                    onChange={(e) => change({ reuseVisuals: e.target.checked })}
                  />
                  Reuse all visuals
                </label>
                <label>
                  <input
                    type="checkbox"
                    name="reuseAudio"
                    data-early-typing
                    autoComplete="off"
                    checked={!!draft.reuseAudio}
                    onChange={(e) => change({ reuseAudio: e.target.checked })}
                  />
                  Reuse all audio
                </label>
              </fieldset>
              <div className={s.ideas} data-early-click="text">
                <span>Ideas</span>
                {REVERSE_VIDEO_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      change({
                        brief: p.state.brief ?? '',
                        workMode: p.state.workMode ?? 'remix',
                        aspectRatio: p.state.aspectRatio ?? 'match',
                      })
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={s.handoff} id="handoff" data-state={access}>
              <h3>
                <b>3</b>
                {heading[access]}
              </h3>
              <p className={s.handoffIntro}>{intro[access]}</p>
              <div className={s.handoffAction} ref={handoffAction}>
                {access === 'guest' ? (
                  <div className={s.guestPanel}>
                    <div>
                      <strong>{signup ? 'Works with' : 'Run with OpenGen MCP'}</strong>
                      <div className={s.clientMarks}>
                        {agents.map(([id, title]) => {
                          const guideSlug = id === 'grok' ? 'grok-bot' : id;
                          return (
                            <a
                              key={id}
                              href={'/docs/clients/' + guideSlug}
                              aria-label={
                                canUseInlineAuth ? `Connect ${title} free` : `${title} setup`
                              }
                              title={canUseInlineAuth ? `Sign in free to connect ${title}` : title}
                              onClick={(e) => {
                                if (canUseInlineAuth) {
                                  beginLogin(e, 'client_mark', {
                                    clientSlug: id,
                                    clientTitle: title,
                                  });
                                  return;
                                }
                                trackClientEvent('skills_client_guide_clicked', {
                                  client: id,
                                  access: 'guest',
                                  placement: 'client_mark',
                                });
                              }}
                            >
                              <AgentIcon slug={id} size={18} />
                            </a>
                          );
                        })}
                      </div>
                    </div>
                    {signup ? (
                      nextAction('handoff')
                    ) : (
                      <a
                        className={s.join}
                        href="/docs/clients"
                        onClick={() =>
                          trackClientEvent('skills_client_guide_clicked', {
                            client: 'all',
                            access: 'guest',
                            placement: 'handoff_cta',
                          })
                        }
                      >
                        Agent setup ↗
                      </a>
                    )}
                  </div>
                ) : access === 'checking' ? (
                  <div className={s.guestPanel} role="status">
                    Checking your workspace…
                  </div>
                ) : (
                  <div className={s.accessPanel}>
                    {(access !== 'authorized' || switching) && (
                      <>
                        <div className={s.clientLine}>
                          <span>Choose an agent</span>
                          <a
                            className={s.textLink}
                            href="/docs/clients"
                            onClick={() =>
                              trackClientEvent('skills_client_guide_clicked', {
                                client: 'all',
                                access,
                                placement: 'all_clients',
                              })
                            }
                          >
                            All clients ↗
                          </a>
                        </div>
                        <div
                          className={s.clients}
                          role="group"
                          aria-label="Choose an agent"
                          data-early-click
                        >
                          {agents.map(([slug, title]) => (
                            <button
                              type="button"
                              key={slug}
                              aria-pressed={client === slug}
                              aria-label={title}
                              title={title}
                              onClick={() => choose(slug)}
                            >
                              <AgentIcon slug={slug} size={21} />
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    {access === 'authorized' ? (
                      <div className={s.connection}>
                        <span className={s.authorized}>
                          <AgentIcon slug={client} size={21} /> {name} · Authorized{' '}
                          <Icon name="check" size={16} />
                        </span>
                        <button type="button" onClick={() => setSwitching((v) => !v)}>
                          {switching ? 'Done' : 'Change agent'}
                        </button>
                      </div>
                    ) : access === 'limited' ? (
                      <div className={s.connection}>
                        <a className={s.textLink} href="/app/apps" target="_blank" rel="noreferrer">
                          Review permissions ↗
                        </a>
                        <button type="button" onClick={recheck}>
                          Check again
                        </button>
                      </div>
                    ) : (
                      <div className={s.setupConnect}>
                        <div className={s.connectRow}>
                          {activeConnect?.link ? (
                            <a
                              className={s.connectPrimary}
                              href={activeConnect.link.href}
                              target="_blank"
                              rel="noreferrer"
                              onClick={() =>
                                trackClientEvent('skills_client_guide_clicked', {
                                  client,
                                  access,
                                  placement: 'inline_deeplink',
                                })
                              }
                            >
                              {activeConnect.link.label} ↗
                            </a>
                          ) : activeConnect?.copy ? (
                            <button
                              type="button"
                              className={s.connectPrimary}
                              onClick={() => void copyConnectSnippet(activeConnect.copy!.text)}
                            >
                              <Icon name={connectCopied ? 'check' : 'copy'} size={14} />
                              {connectCopied ? 'Copied command' : activeConnect.copy.label}
                            </button>
                          ) : (
                            <a
                              className={s.connectPrimary}
                              href={setupUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={() =>
                                trackClientEvent('skills_client_guide_clicked', {
                                  client,
                                  access,
                                  placement: 'inline_guide',
                                })
                              }
                            >
                              Connect {name} ↗
                            </a>
                          )}
                          {activeConnect?.link && (
                            <button
                              type="button"
                              className={s.connectSecondary}
                              onClick={() =>
                                void copyConnectSnippet(
                                  activeConnect.copy?.text ?? mcpAddress(origin),
                                )
                              }
                            >
                              {connectCopied ? 'Copied ✓' : 'Copy /mcp'}
                            </button>
                          )}
                        </div>
                        <div className={s.connectMeta}>
                          <a
                            href={setupUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() =>
                              trackClientEvent('skills_client_guide_clicked', {
                                client,
                                access,
                                placement: 'setup_guide',
                              })
                            }
                          >
                            {name} guide ↗
                          </a>
                          <button type="button" onClick={recheck}>
                            Check again
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <details
                className={s.options + ' og-private-content ph-no-capture'}
                open={showText}
                onToggle={(e) => setShowText(e.currentTarget.open)}
              >
                <summary>Preview MCP prompt</summary>
                <textarea
                  ref={payload}
                  className={s.prompt}
                  aria-label="Generated MCP prompt"
                  value={copyText}
                  readOnly
                  rows={9}
                />
              </details>
              <button
                ref={handoffCopyButton}
                type="button"
                disabled={!hydrated}
                className={signup ? s.copy + ' ' + s.secondaryCopy : s.copy}
                onClick={copy}
              >
                <Icon name={feedback === 'success' ? 'check' : 'copy'} size={17} />
                {feedback === 'success'
                  ? signup
                    ? 'Prompt copied · Sign in free next'
                    : 'Copied · Paste into your agent'
                  : label}
              </button>
              {error && (
                <div
                  className={s.handoffError}
                  role="status"
                  data-testid="handoff-copy-error"
                  data-attempt={errorAttempt}
                >
                  <p key={errorAttempt} className={s.error}>
                    {error}
                  </p>
                  <div className={s.handoffRecovery}>
                    <button
                      type="button"
                      onClick={() => {
                        change({ sourceMode: 'attachment' });
                        handoffCopyButton.current?.focus({ preventScroll: true });
                      }}
                    >
                      Attach clip in chat
                    </button>
                    {examples[0] && (
                      <button
                        type="button"
                        onClick={() => {
                          useExample(examples[0]!, false);
                          handoffCopyButton.current?.focus({ preventScroll: true });
                        }}
                      >
                        Try an example
                      </button>
                    )}
                  </div>
                </div>
              )}
              <PostCopySignupBanner
                surface="skills_prompt"
                visible={copiedPromptOnce}
                onDismiss={() => setCopiedPromptOnce(false)}
                signupHref={loginHref}
                onPrimaryClick={(e) => beginLogin(e, 'post_copy')}
                onSecondaryClick={(e) => {
                  if (
                    e.button !== 0 ||
                    e.metaKey ||
                    e.ctrlKey ||
                    e.altKey ||
                    e.shiftKey ||
                    e.defaultPrevented
                  ) {
                    return;
                  }
                  e.preventDefault();
                  handleMobilePlayground('post_copy_banner');
                }}
              />
              <span className="sr-only" role="status">
                {feedback === 'success'
                  ? signup
                    ? 'Prompt copied. Connect your free OpenGen account before pasting into your agent.'
                    : 'Prompt copied. Paste it into your agent.'
                  : ''}
              </span>
              {feedback === 'manual' && (
                <p className={s.error} role="status">
                  Copy is unavailable. Select the prompt and copy it manually.
                </p>
              )}
              <p className={s.approval}>
                With a free Google or GitHub account, inspect up to 2 social links and 10 uploaded
                clips (≤ 2 min) free. Trims, renders and generations need credit. Copying a prompt
                never starts a job.
              </p>
              {visitor && (
                <div className={s.desktopPreviewBridge}>
                  <span>Want an instant browser test first?</span>
                  <button
                    type="button"
                    disabled={!hydrated}
                    onClick={() => handleMobilePlayground('desktop_handoff')}
                  >
                    Try 2 free preview frames ($0) →
                  </button>
                </div>
              )}
            </div>
          </div>
          <aside className={s.mobileBridge} aria-label="Mobile quick actions">
            <div className={s.mobileBridgeCopy}>
              <strong>Browsing on mobile?</strong>
              <span>
                Test 2 free still preview frames in Playground (Kling Image 4 · $0), connect Claude
                via claude.ai (works on Claude Mobile &amp; Desktop) to render full video, or send
                this page to desktop for ChatGPT web, Cursor, or Codex.
              </span>
            </div>
            <div className={s.mobileBridgeActions}>
              <button
                type="button"
                className={s.mobilePrimary}
                disabled={!hydrated}
                onClick={() => handleMobilePlayground('mobile_bridge')}
              >
                <Icon name="spark" size={15} />
                Try 2 free preview frames
              </button>
              <button
                type="button"
                className={s.mobileSecondary}
                disabled={!hydrated}
                onClick={() => void handleMobileDesktopLink()}
              >
                <Icon name={mobileShareState === 'copied' ? 'check' : 'link'} size={15} />
                {mobileShareState === 'copied' ? 'Desktop link copied' : 'Send to desktop'}
              </button>
            </div>
          </aside>
        </section>
        <div
          className={s.dock}
          data-open={dockOpen ? 'true' : 'false'}
          aria-hidden={!dockOpen || undefined}
          role="group"
          aria-label="Brief actions"
        >
          <button
            type="button"
            className={signup ? s.copy + ' ' + s.secondaryCopy : s.copy}
            tabIndex={dockOpen ? undefined : -1}
            onClick={copy}
          >
            <Icon name={feedback === 'success' ? 'check' : 'copy'} size={16} />
            {feedback === 'success' ? 'Copied' : 'Copy prompt'}
          </button>
          {nextAction('dock', {
            tabIndex: dockOpen ? undefined : -1,
          })}
        </div>
        <section className={s.read} id="workflow">
          <h2>How Reverse Video works</h2>
          <div className={s.process}>
            {[
              [
                'Inspect the clip',
                'Inspect cuts, framing, contact sheet and duration right in your browser or through your MCP agent.',
              ],
              [
                'Review the quote',
                'Check the shot list, exact models and estimated cost. Approve a spending limit or revise the plan.',
              ],
              [
                'Render the video',
                'Your agent generates the approved shots, assembles an MP4 and can compare the result with the source.',
              ],
            ].map(([title, detail], i) => (
              <article key={title}>
                <span>0{i + 1}</span>
                <h3>{title}</h3>
                <p>{detail}</p>
              </article>
            ))}
          </div>
          <details
            className={s.tools}
            onToggle={(e) => {
              if (e.currentTarget.open) {
                setTools(true);
                trackClientEvent('skills_tools_pricing_expanded', { page_path: pagePath });
              }
            }}
          >
            <summary onPointerEnter={preloadSkillTools} onFocus={preloadSkillTools}>
              <Icon name="code" size={18} /> Explore MCP tools and sample pricing
            </summary>
            {tools && (
              <Suspense
                fallback={
                  <p className={s.toolsFallback} role="status">
                    Loading tools…
                  </p>
                }
              >
                <Tools state={draft} />
              </Suspense>
            )}
          </details>
          <div className={s.resources}>
            <a href="/skills/reverse-video/SKILL.md">SKILL.md ↗</a>
            <a href="/docs/media-processing">Media API ↗</a>
            <a href="/docs/mcp">MCP tools ↗</a>
            <a href="/docs/clients/cli">CLI setup ↗</a>
            <a href={pagePath + '.md'}>Page as Markdown ↗</a>
          </div>
        </section>
        <SkillsStaticLowerSections otherSkills={otherSkills} />
      </main>
      {canUseInlineAuth && inlineAuthState && (
        <SkillsInlineAuthErrorBoundary
          loginHref={inlineAuthState.loginHref}
          onError={() => {
            setInlineAuthState(null);
            setInlineAuthUnavailable(true);
          }}
        >
          <Suspense fallback={null}>
            <InlineAuthModal
              open={Boolean(inlineAuthState)}
              onClose={() => {
                clearSavedResume(inlineAuthState.resumeToken);
                setInlineAuthState(null);
              }}
              onAuthenticated={() => {
                const completed = inlineAuthState;
                clearSavedResume(completed?.resumeToken);
                setInlineAuthState(null);
                if (completed?.example) {
                  useExample(completed.example, false);
                }
                if (completed?.clientSlug) {
                  setChoice(completed.clientSlug);
                }
                if (completed?.autoInspect) {
                  setPendingPostAuthInspect(true);
                }
                if (completed?.focusUpload) {
                  setPendingFocusUpload(true);
                }
                notifyBrowserSessionChanged();
                recheck();
                requestAnimationFrame(() => {
                  document
                    .getElementById(
                      completed?.autoInspect || completed?.focusUpload ? 'composer' : 'handoff',
                    )
                    ?.scrollIntoView({
                      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                        ? 'instant'
                        : 'smooth',
                    });
                });
              }}
              loginHref={inlineAuthState.loginHref}
              authProviders={session?.authProviders}
              heading={inlineAuthState.heading}
              contextText={inlineAuthState.contextText}
              footerText={inlineAuthState.footerText}
              testId="skills-inline-auth-modal"
            />
          </Suspense>
        </SkillsInlineAuthErrorBoundary>
      )}
      <MemoFooter />
    </>
  );
}
