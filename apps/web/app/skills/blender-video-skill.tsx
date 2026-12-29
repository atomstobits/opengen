'use client';

import { useRef, useState } from 'react';
import {
  CODE_VIDEO_MAX_SECONDS,
  blenderVideoPrompt,
  codeVideoRatios,
} from '@media-router/contracts/skills';
import { AgentIcon, McpIcon } from '../brand-icons';
import { codeVideoExamples } from '../code-video-examples';
import { connectActions } from '../docs/clients/connect-actions';
import { useEarlyTyping } from '../early-typing';
import { AppLink, CopyButton, Footer, Icon, SiteHeader } from '../ui';
import { agents } from './agent-access';
import type { McpSkillCatalogCard } from './skill-catalog-ui';
import s from './skills-home.module.css';
import own from './blender-video-skill.module.css';

const lengths = [5, 10, 15, CODE_VIDEO_MAX_SECONDS];
const ideas = [
  [
    'Logo reveal',
    'The word NORTHWIND in brushed steel letters. They rise one after the other, then the camera moves in slowly.',
  ],
  [
    'Animated chart',
    'A 3D bar chart titled "Sign-ups 2026": Jan 120, Feb 210, Mar 340, Apr 480, May 640. The bars grow one by one and show their numbers.',
  ],
  [
    'Product turn',
    'A matte black water bottle with a copper cap turns once on a light grey stage, in soft studio light.',
  ],
] as const;
const sample = codeVideoExamples['opengen/blender-render:code-to-video']!.result!;

export function BlenderVideoSkill({
  skill,
  origin,
}: {
  skill: McpSkillCatalogCard;
  origin: string;
}) {
  const [brief, setBrief] = useState('');
  const wish = useRef<HTMLTextAreaElement>(null);
  useEarlyTyping(wish, setBrief);
  const [duration, setDuration] = useState(5);
  const [aspectRatio, setAspectRatio] = useState<(typeof codeVideoRatios)[number]>('16:9');
  const [client, setClient] = useState<(typeof agents)[number][0]>('claude');
  const prompt = blenderVideoPrompt({ brief, duration, aspectRatio, resolution: '1080p' }, origin);
  const connect = connectActions(origin).find((item) => item.id === client)!;
  const name = agents.find(([id]) => id === client)![1];

  return (
    <>
      <SiteHeader active="skills" />
      <main className={s.page}>
        <section className={s.hero} aria-labelledby="headline">
          <div className={s.intro}>
            <div className={s.kicker}>
              <nav aria-label="Breadcrumb">
                <McpIcon size={18} />
                <AppLink href="/skills">MCP Skills</AppLink>
                <span aria-hidden="true">/</span>
                <span aria-current="page">{skill.title}</span>
              </nav>
            </div>
            <h1 id="headline">
              Make a Blender video with your <em>AI agent.</em>
            </h1>
            <p>
              Claude, ChatGPT or Codex writes the script. OpenGen checks it for free, shows your
              agent pictures of the result and renders the video on a GPU. You don’t need Blender.
            </p>
            <div className={own.start}>
              <a className={s.start} href="#composer">
                Describe your video
              </a>
              <a className={s.textLink} href={skill.skillDocPath}>
                Read the skill ↗
              </a>
            </div>
          </div>
          <figure className={own.sample}>
            <video
              src={sample.src}
              poster={sample.thumbnail}
              aria-label={sample.description}
              controls
              muted
              loop
              playsInline
              preload="none"
            />
            <figcaption>
              Made from a script of about 50 lines. 5 seconds in 1080p for $0.08 of GPU time.
            </figcaption>
          </figure>
        </section>

        <section className={s.composer} id="composer" aria-labelledby="composer-title">
          <div className={s.sectionTitle}>
            <h2 id="composer-title">Start with a wish</h2>
            <span>Checks are free · You approve the price before the render</span>
          </div>
          <div className={s.work}>
            <div className={s.fields + ' og-private-content ph-no-capture'}>
              <h3 className={own.first}>
                <b>1</b>
                <label htmlFor="blender-brief">What should the video show?</label>
              </h3>
              <textarea
                ref={wish}
                data-early-typing
                id="blender-brief"
                className={own.brief}
                rows={5}
                value={brief}
                placeholder="What you see, what moves, and the exact words and numbers"
                onChange={(event) => setBrief(event.target.value)}
              />
              <div className={s.ideas} data-early-click="text">
                <span>Try</span>
                {ideas.map(([title, text]) => (
                  <button key={title} type="button" onClick={() => setBrief(text)}>
                    {title}
                  </button>
                ))}
              </div>
              <p className={own.label} id="blender-length">
                Length
              </p>
              <div
                className={s.switch}
                role="group"
                aria-labelledby="blender-length"
                data-early-click
              >
                {lengths.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={duration === value}
                    onClick={() => setDuration(value)}
                  >
                    {value} s
                  </button>
                ))}
              </div>
              <p className={own.label} id="blender-shape">
                Shape
              </p>
              <div
                className={s.switch}
                role="group"
                aria-labelledby="blender-shape"
                data-early-click
              >
                {codeVideoRatios.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={aspectRatio === value}
                    onClick={() => setAspectRatio(value)}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
            <div className={s.handoff} id="handoff">
              <h3>
                <b>2</b>Give it to your agent
              </h3>
              <div className={own.connect}>
                <div className={s.clientLine}>
                  <span>Connect OpenGen once</span>
                  <AppLink className={s.textLink} href="/docs/clients">
                    All agents →
                  </AppLink>
                </div>
                <div
                  className={s.clients}
                  role="group"
                  aria-label="Choose an agent"
                  data-early-click
                >
                  {agents.map(([slug, title]) => (
                    <button
                      key={slug}
                      type="button"
                      aria-pressed={client === slug}
                      aria-label={title}
                      title={title}
                      onClick={() => setClient(slug)}
                    >
                      <AgentIcon slug={slug} size={21} />
                    </button>
                  ))}
                </div>
                <div className={s.setupConnect}>
                  <div className={s.connectRow}>
                    {connect.link && (
                      <a
                        className={s.connectPrimary}
                        href={connect.link.href}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {connect.link.label} ↗
                      </a>
                    )}
                    {connect.copy && (
                      <CopyButton
                        key={client}
                        className={connect.link ? s.connectSecondary : s.connectPrimary}
                        text={connect.copy.text}
                        label={connect.copy.label}
                        manualCopyLabel="Setup to copy"
                      />
                    )}
                  </div>
                  <div className={s.connectMeta}>
                    <AppLink href={`/docs/clients/${client}`}>{name} setup guide</AppLink>
                  </div>
                </div>
              </div>
              <textarea
                className={s.prompt + ' og-private-content ph-no-capture'}
                aria-label="Prompt for your agent"
                readOnly
                rows={14}
                value={prompt}
              />
              <CopyButton
                className={s.copy}
                text={prompt}
                label="Copy prompt"
                manualCopyLabel="Prompt to copy"
              />
              <p className={own.note}>
                No agent? <AppLink href="/anthropic/claude-opus-5.6">Claude Opus 5.6</AppLink> and
                GPT Astra on OpenGen can write the script too.
              </p>
            </div>
          </div>
        </section>

        <section className={s.read} id="workflow">
          <h2>How it works</h2>
          <ol className={own.steps}>
            {skill.steps!.map((step) => (
              <li key={step.title}>
                <h3>{step.title}</h3>
                <p>{step.detail}</p>
                <span>{step.billing}</span>
              </li>
            ))}
          </ol>
          <div className={s.resources}>
            <a href={skill.skillDocPath}>SKILL.md ↗</a>
            <AppLink href="/docs/guides/code-to-video">Code to video guide</AppLink>
            <AppLink href="/docs/guides/code-to-video#check-your-script-for-free">
              Script check API
            </AppLink>
            <AppLink href="/opengen/blender-render">Blender Render price</AppLink>
            <a href={`/skills/${skill.slug}.md`}>Page as Markdown ↗</a>
          </div>
        </section>

        <section className={s.questions} id="faq">
          <div>
            <h2>Questions</h2>
            <p>Do you have a video you want to rebuild or restyle?</p>
            <AppLink className={s.textLink} href="/skills/reverse-video">
              Open Reverse Video <Icon name="arrow" size={14} />
            </AppLink>
          </div>
          <div>
            {skill.faqs.map((item) => (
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
