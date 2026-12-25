'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { AgentIcon, McpIcon } from '../brand-icons';
import { trackClientEvent } from '../edition-analytics';
import { saveRemix, takeRemix } from './remix-session';
import { buildLoginHref } from '../header-session';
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
} from './skill-catalog-ui';
import { SocialVideoSources } from './social-video-sources';
import { ReverseVideoExamples } from './reverse-video-examples';
import { agents, useAgentAccess, type State } from './agent-access';
import { composerPath, validUrl, type SkillsPath } from './example-paths';
import s from './skills-home.module.css';

const Tools = lazy(() => import('./skill-tools').then((m) => ({ default: m.SkillTools })));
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
type Placement = 'hero' | 'handoff' | 'dock' | 'header';
export function SkillsHome({
  examples,
  origin,
  pagePath,
}: {
  examples: readonly Example[];
  origin: string;
  pagePath: SkillsPath;
}) {
  const [choice, setChoice] = useState('');
  const [switching, setSwitching] = useState(false);
  const [actionsVisible, setActionsVisible] = useState(false);
  const handoffAction = useRef<HTMLDivElement>(null);
  const { status, recheck, canSignUp, selected } = useAgentAccess();
  const client = choice || selected;
  const name = agents.find(([id]) => id === client)![1];
  const access = status(client);
  const visitor = access === 'guest';
  const signup = visitor && canSignUp && webEditionClient.edition === 'ee';
  const [exampleId, setExampleId] = useState('');
  const [viewing, setViewing] = useState(false);
  const [draft, setDraft] = useState<Draft>(cleanDraft);
  const loaded = examples.find((item) => item.id === exampleId)?.title;
  const [inDraft, setInDraft] = useState(false);
  useEffect(() => {
    const fields = editor.current?.querySelector('div[data-fields]');
    if (!fields || !('IntersectionObserver' in window)) return;
    const obs = new IntersectionObserver(
      ([entry]) => setInDraft(!!entry && entry.intersectionRatio > 0.48),
      { threshold: [0, 0.48, 1] },
    );
    obs.observe(fields);
    const action = handoffAction.current;
    const actions = new IntersectionObserver(([entry]) =>
      setActionsVisible(Boolean(entry?.isIntersecting)),
    );
    if (action) actions.observe(action);
    return () => {
      obs.disconnect();
      actions.disconnect();
    };
  }, []);
  const [feedback, setFeedback] = useState<'idle' | 'success' | 'manual'>('idle');
  const [error, setError] = useState('');
  const [showText, setShowText] = useState(false);
  const [tools, setTools] = useState(false);

  const [hydrated, setHydrated] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const quickSource = useRef<HTMLInputElement>(null);
  const [linkError, setLinkError] = useState(false);
  const [notice, setNotice] = useState('');
  const started = useRef(false);
  const initialized = useRef(false);
  const editor = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLInputElement>(null);
  const direction = useRef<HTMLTextAreaElement>(null);
  const payload = useRef<HTMLTextAreaElement>(null);
  const turn = useRef(0);
  const setupUrl = '/docs/clients/' + client;
  const copyText =
    buildReverseVideoMcpPrompt(draft, origin) +
    '\nFirst check that OpenGen is available in this conversation and confirm workspace access and permissions. If setup is needed, ask before making changes and use the guide for ' +
    (visitor || access === 'checking' ? 'your MCP client' : name) +
    ' at ' +
    origin +
    (visitor || access === 'checking' ? '/docs/clients' : setupUrl) +
    '.md. Do not request secrets.';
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
    // An edit made before hydration takes priority over stored or public examples.
    if (!source.current?.value && !direction.current?.value && !quickSource.current?.value) {
      if (saved) {
        setDraft({ ...cleanDraft, ...saved });
        setExampleId(example?.id ?? '');
        started.current = true;
        trackClientEvent('skills_draft_restored');
        requestAnimationFrame(() =>
          document
            .getElementById(url.hash === '#handoff' ? 'handoff' : 'composer')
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
      turn.current++;
    };
  }, []);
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
    if (patch.sourceMode || patch.sourceUrl !== undefined || patch.localFileHint !== undefined) {
      setExampleId('');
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
    if (draft.sourceMode === 'url' && !validUrl(draft.sourceUrl)) {
      setError(
        'Add a public HTTPS link to a video or social post, choose an example or attach a clip in your chat.',
      );
      go();
      return;
    }
    if (draft.sourceMode === 'local' && !draft.localFileHint.trim()) {
      setError('Enter a path your coding agent can read.');
      go();
      return;
    }
    const id = ++turn.current;
    try {
      await navigator.clipboard.writeText(copyText);
      if (id !== turn.current) return;
      window.clearTimeout(timer.current);
      setFeedback('success');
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
    setup: 'Choose an agent and follow its guide to grant workspace access.',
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
        ? 'Copy free prompt'
        : 'Copy MCP prompt';
  function choose(slug: string) {
    setChoice(slug);
    setSwitching(false);
    setFeedback('idle');
    turn.current++;
  }
  const hasSource =
    draft.sourceMode === 'attachment' ||
    (draft.sourceMode === 'url' ? validUrl(draft.sourceUrl) : !!draft.localFileHint.trim());
  const returnPath = composerPath(exampleId, pagePath).replace(
    '#composer',
    hasSource ? '#handoff' : '#composer',
  );
  const loginHref = buildLoginHref({ returnTo: returnPath });
  function beginLogin(event: React.MouseEvent<HTMLAnchorElement>, placement: Placement) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.defaultPrevented
    )
      return;
    const dest = new URL(returnPath, location.origin);
    const hasEdits = !!(
      draft.brief ||
      draft.sourceUrl ||
      draft.localFileHint ||
      draft.sourceMode !== 'url' ||
      draft.workMode !== 'remix' ||
      draft.aspectRatio !== 'match' ||
      draft.reuseVisuals ||
      draft.reuseAudio
    );
    if (hasEdits) {
      try {
        dest.searchParams.set('resume', saveRemix(sessionStorage, pagePath, draft));
      } catch {
        // Keep the original editor alive if the browser blocks tab storage.
        event.currentTarget.target = '_blank';
        event.currentTarget.rel = 'noopener nofollow';
        setNotice('Return to this tab after signing in to keep your edits.');
        return;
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
      });
    }
    event.preventDefault();
    location.assign(buildLoginHref({ returnTo: dest.pathname + dest.search + dest.hash }));
  }
  const nextAction = (placement: Exclude<Placement, 'header'>) =>
    signup ? (
      <a
        className={s.join}
        href={loginHref}
        rel="nofollow"
        onClick={(e) => beginLogin(e, placement)}
      >
        <span>
          {placement === 'handoff' ? 'Sign up to connect' : 'Sign up to remix'}{' '}
          <Icon name="arrow" size={16} />
        </span>
        <small>No card needed</small>
      </a>
    ) : (
      <a href="#handoff" className={s.join}>
        {primary}
        <Icon name="arrow" size={17} />
      </a>
    );
  function submitLink(e: React.FormEvent) {
    e.preventDefault();
    if (draft.sourceMode !== 'url' || !validUrl(draft.sourceUrl)) {
      setLinkError(true);
      quickSource.current?.focus();
      return;
    }
    trackClientEvent('skills_link_continued');
    go(true);
  }
  return (
    <>
      <SiteHeader
        active="skills"
        skillLanding
        skillAuth={
          signup ? { href: loginHref, onClick: (e) => beginLogin(e, 'header') } : undefined
        }
      />
      <main className={s.page}>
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
              Keep the cuts. Change the product, setting or style. Get a free prompt and approve the
              price before generation.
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
            onUseBrief={useExample}
            onViewerChange={setViewing}
          />
        )}
        <section className={s.composer} id="composer" ref={editor} aria-labelledby="composer-title">
          <div className={s.sectionTitle}>
            <h2 id="composer-title">Reverse Video</h2>
            <span>Free to prepare · You approve the price before generation</span>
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
              <div className={s.switch} role="group" aria-label="Video input">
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
                    aria-label="Source video URL or social post link"
                    autoComplete="off"
                    placeholder="Social post or video URL"
                    aria-describedby="reference-sources"
                    value={draft.sourceUrl}
                    onChange={(e) => change({ sourceUrl: e.target.value })}
                  />
                  <SocialVideoSources id="reference-sources" />
                  {(loaded || detected) && (
                    <p className={s.hint}>{loaded ? 'Example · ' + loaded : detected?.label}</p>
                  )}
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
              {error && (
                <p role="alert" className={s.error}>
                  {error}
                </p>
              )}
              <h3>
                <b>2</b>Describe the result
              </h3>
              <div className={s.switch} role="group" aria-label="Creative mode">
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
                    checked={!!draft.reuseVisuals}
                    onChange={(e) => change({ reuseVisuals: e.target.checked })}
                  />
                  Reuse all visuals
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!draft.reuseAudio}
                    onChange={(e) => change({ reuseAudio: e.target.checked })}
                  />
                  Reuse all audio
                </label>
              </fieldset>
              <div className={s.ideas}>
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
                        {agents.map(([id, title]) => (
                          <a
                            key={id}
                            href={'/docs/clients/' + id}
                            aria-label={title + ' setup'}
                            title={title}
                          >
                            <AgentIcon slug={id} size={18} />
                          </a>
                        ))}
                      </div>
                    </div>
                    {signup ? (
                      nextAction('handoff')
                    ) : (
                      <a className={s.join} href="/docs/clients">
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
                          <a className={s.textLink} href="/docs/clients">
                            All clients ↗
                          </a>
                        </div>
                        <div className={s.clients} role="group" aria-label="Choose an agent">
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
                    <div className={s.connection}>
                      {access === 'authorized' ? (
                        <>
                          <span className={s.authorized}>
                            <AgentIcon slug={client} size={21} /> {name} · Authorized{' '}
                            <Icon name="check" size={16} />
                          </span>
                          <button type="button" onClick={() => setSwitching((v) => !v)}>
                            {switching ? 'Done' : 'Change agent'}
                          </button>
                        </>
                      ) : (
                        <>
                          <a
                            className={s.textLink}
                            href={access === 'limited' ? '/app/apps' : setupUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {access === 'limited' ? 'Review permissions' : 'Connect ' + name} ↗
                          </a>
                          <button type="button" onClick={recheck}>
                            Check again
                          </button>
                        </>
                      )}
                    </div>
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
                type="button"
                disabled={!hydrated}
                className={signup ? s.copy + ' ' + s.secondaryCopy : s.copy}
                onClick={copy}
              >
                <Icon name={feedback === 'success' ? 'check' : 'copy'} size={17} />
                {feedback === 'success' ? 'Copied · Paste into your agent' : label}
              </button>
              <span className="sr-only" role="status">
                {feedback === 'success' ? 'Prompt copied. Paste it into your agent.' : ''}
              </span>
              {feedback === 'manual' && (
                <p className={s.error} role="status">
                  Copy is unavailable. Select the prompt and copy it manually.
                </p>
              )}
              <p className={s.approval}>
                Your agent can inspect 10 clips for free: upload files of up to 2 minutes each.
                Social links, trims and renders need credit. Copying a prompt never starts a job.
              </p>
            </div>
          </div>
        </section>
        {inDraft && !actionsVisible && !viewing && (
          <div className={s.dock} role="group" aria-label="Brief actions">
            <button
              type="button"
              className={signup ? s.copy + ' ' + s.secondaryCopy : s.copy}
              onClick={copy}
            >
              <Icon name={feedback === 'success' ? 'check' : 'copy'} size={16} />
              {feedback === 'success' ? 'Copied' : 'Copy prompt'}
            </button>
            {nextAction('dock')}
          </div>
        )}
        <section className={s.read} id="workflow">
          <h2>How Reverse Video works</h2>
          <div className={s.process}>
            {[
              [
                'Inspect the clip',
                'Your agent uses OpenGen to identify cuts, framing and duration in a video you have permission to use.',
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
              if (e.currentTarget.open) setTools(true);
            }}
          >
            <summary>
              <Icon name="code" size={18} /> Explore MCP tools and sample pricing
            </summary>
            {tools && (
              <Suspense fallback={<p role="status">Loading tools…</p>}>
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
      </main>
      <Footer />
    </>
  );
}
