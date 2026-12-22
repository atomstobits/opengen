'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { AgentIcon, McpIcon } from '../brand-icons';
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
import { ReverseVideoExamples } from './reverse-video-examples';
import { agents, useAgentAccess, type State } from './agent-access';
import { composerPath, validUrl, type SkillsPath } from './example-paths';
import s from './skills-home.module.css';

const Tools = lazy(() => import('./skill-tools').then((m) => ({ default: m.SkillTools })));
const options = [
  ['url', 'Video link'],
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
function Signup({ exampleId, pagePath }: { exampleId?: string; pagePath: SkillsPath }) {
  return (
    <a
      className={s.join}
      href={buildLoginHref({ returnTo: composerPath(exampleId, pagePath) })}
      target="_blank"
      rel="noopener nofollow"
    >
      <span>
        Sign up free <Icon name="arrow" size={17} />
      </span>
      <small>No card needed</small>
    </a>
  );
}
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
    const params = new URLSearchParams(location.search);
    const example = examples.find((e) => e.id === params.get('example'));
    // Never replace an edit made before the page finished hydrating.
    if (example && !source.current?.value && !direction.current?.value)
      useExample(example, location.hash !== '#handoff');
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
      setError('Add a public HTTPS link, choose an example or attach a clip in your chat.');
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
    guest: 'Get your prompt',
    setup: 'Connect your agent',
    authorized: 'Continue in ' + name,
    limited: 'Review agent access',
    checking: 'Checking agent access',
    unknown: 'Check your connection',
  };
  const intro: Record<State, string> = {
    guest: signup
      ? 'Copy the prompt for free. Sign up to connect your agent and run it.'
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
  const label = access === 'authorized' ? 'Copy prompt for ' + name : 'Copy MCP prompt';
  function choose(slug: string) {
    setChoice(slug);
    setSwitching(false);
    setFeedback('idle');
    turn.current++;
  }
  const nextAction = signup ? (
    <Signup exampleId={exampleId} pagePath={pagePath} />
  ) : (
    <a href="#handoff" className={s.join}>
      {primary}
      <Icon name="arrow" size={17} />
    </a>
  );
  return (
    <>
      <SiteHeader active="skills" skillLanding />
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
              Keep the cuts and camera moves. Change the product, setting or style. Review the shot
              list and price before your agent generates anything.
            </p>
          </div>
          <div className={s.heroActions}>
            <a
              className={s.start}
              href="#composer"
              onClick={(e) => {
                e.preventDefault();
                go();
              }}
            >
              Use my video <span aria-hidden="true">↓</span>
            </a>
            {nextAction}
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
                    aria-label="Source video URL"
                    autoComplete="off"
                    placeholder="Paste a video link"
                    value={draft.sourceUrl}
                    onChange={(e) => change({ sourceUrl: e.target.value })}
                  />
                  <p className={s.hint}>
                    {loaded
                      ? 'Example · ' + loaded
                      : (detected?.label ??
                        'TikTok, Instagram, YouTube, X, LinkedIn or a public MP4/MOV link.')}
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
                      <strong>Run with OpenGen MCP</strong>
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
                      <Signup exampleId={exampleId} pagePath={pagePath} />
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
              <button type="button" disabled={!hydrated} className={s.copy} onClick={copy}>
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
                Video processing requires workspace credit. Copying a prompt never starts a job.
              </p>
            </div>
          </div>
        </section>
        {inDraft && !actionsVisible && !viewing && (
          <div className={s.dock} role="group" aria-label="Brief actions">
            <button type="button" className={s.copy} onClick={copy}>
              <Icon name={feedback === 'success' ? 'check' : 'copy'} size={16} />
              {feedback === 'success' ? 'Copied' : 'Copy prompt'}
            </button>
            {nextAction}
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
