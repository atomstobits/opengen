import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import type { ReactElement } from 'react';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { setupLine } from '../apps/web/app/agent-setup-prompt';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import {
  connectActions,
  connectCommand,
  type CommandClient,
} from '../apps/web/app/docs/clients/connect-actions';
import { readPress } from '../apps/web/app/docs/clients/connect-event';

const ORIGIN = 'https://opengen.dev';
const load = createRequire(import.meta.url);
const text = (html: string) =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&')
    .replaceAll('&gt;', '>')
    .replace(/\s+/g, ' ');

type Bundle = {
  Guide: (props: { params: Promise<{ client: string }> }) => Promise<ReactElement>;
  Hub: () => ReactElement;
  webEdition: { features: { billing: boolean } };
  renderToStaticMarkup: (element: ReactElement) => string;
  createElement: (type: unknown) => ReactElement;
};
let directory: string;
let bundle: Bundle;

beforeAll(async () => {
  // Vitest cannot import these .tsx pages, so bundle them first.
  directory = await mkdtemp(join(dirname(dirname(load.resolve('react/package.json'))), '.guides-'));
  const outfile = join(directory, 'guides.cjs');
  await build({
    stdin: {
      contents: `export { default as Guide } from './apps/web/app/docs/clients/[client]/page';
        export { default as Hub } from './apps/web/app/docs/clients/page';
        export { webEdition } from '@opengen/web-edition';
        export { renderToStaticMarkup } from 'react-dom/server';
        export { createElement } from 'react';`,
      resolveDir: resolve(import.meta.dirname, '..'),
      loader: 'tsx',
    },
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime', 'next/*'],
    plugins: [
      {
        // Node hands an ES module the whole next/image export. Next itself takes the component.
        name: 'next-image',
        setup({ onResolve, onLoad }) {
          onResolve({ filter: /^next\/image$/ }, ({ namespace }) =>
            namespace === 'next-image'
              ? undefined
              : { path: 'next/image', namespace: 'next-image' },
          );
          onLoad({ filter: /.*/, namespace: 'next-image' }, () => ({
            contents: `module.exports = require('next/image').default`,
          }));
        },
      },
    ],
    // Class names come out as they are written, so a test can find a part of the page.
    loader: { '.css': 'local-css' },
  });
  bundle = load(outfile) as Bundle;
}, 60_000);
afterAll(() => rm(directory, { recursive: true, force: true }));

beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', ORIGIN));
afterEach(() => vi.unstubAllEnvs());

async function page(slug: string | null, hosted: boolean): Promise<string> {
  const { Guide, Hub, webEdition, renderToStaticMarkup, createElement } = bundle;
  webEdition.features = { ...webEdition.features, billing: hosted };
  return renderToStaticMarkup(
    slug ? await Guide({ params: Promise.resolve({ client: slug }) }) : createElement(Hub),
  );
}

/** The part of a page someone sees first. It ends before the steps. */
const firstScreen = (html: string) => {
  const [, rest] = html.split('data-testid="guide-first-screen"');
  return rest!.split('data-testid="guide-steps"')[0]!;
};
const tag = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map(([match]) => match);
const slugs = agentClients.map(({ slug }) => slug);
const makers = agentClients.filter((client) => !client.publicDiscoveryOnly);
const FREE = '2 free images for new accounts opened with Google or GitHub. No card, no API key.';
const PICTURE = 'kling-image-4-coffee-pour.webp';

describe('the first screen of a setup guide', () => {
  it.each(slugs)('sells the result and has one main button: %s', async (slug) => {
    const client = agentClients.find((item) => item.slug === slug)!;
    const html = await page(slug, true);
    const first = firstScreen(html);
    const words = text(first);

    expect(tag(html, /<h1\b/g)).toHaveLength(1);
    const h1 = text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(first)![1]!).trim();
    if (client.publicDiscoveryOnly) {
      // Only public lookups work here, so the page must not promise a picture.
      expect(h1).toBe('Compare image and video models in Instinct');
    } else {
      const place = { cli: 'from your terminal', muse: 'in Muse Code' }[slug];
      expect(h1).toBe(`Make images and video ${place ?? `in ${client.name}`}`);
      expect(words).toMatch(/tells? you the price before you pay|shows the price before you pay/);
    }

    expect(tag(first, /data-main-action/g)).toHaveLength(1);
    expect(words).toContain(FREE);
    // The offer sits right under the button, before anything else to press.
    const button = first.indexOf('data-main-action');
    const offer = first.indexOf('data-testid="guide-free"');
    expect(offer).toBeGreaterThan(button);

    const [picture] = tag(first, /<img[^>]*kling-image-4-coffee-pour[^>]*>/g);
    expect(picture).toBeDefined();
    expect(picture).toMatch(/alt="[^"]{20,}"/);
    expect(picture).not.toContain('loading="lazy"');
    expect(words).toContain('Example');
    expect(words).toContain('Kling Image 4.0 · free for new Google or GitHub accounts');

    // Moved down the page or folded away.
    for (const late of [
      /Team and Enterprise|only admins and owners/,
      /VERIFIED|VERIFICATION PENDING|LIVE /,
      /Open your workspace|Create in browser/,
      /Endpoint format/,
      /HOSTED ASSISTANT|LOCAL AGENT/i,
    ])
      expect(words, String(late)).not.toMatch(late);
  });

  it('does the same on the page that lists every app', async () => {
    const html = await page(null, true);
    const first = firstScreen(html);
    expect(tag(html, /<h1\b/g)).toHaveLength(1);
    expect(text(first)).toContain('Make images and video in the assistant you already use');
    expect(text(first)).toContain(FREE);
    expect(first).toContain(PICTURE);
    expect(tag(first, /data-main-action/g)).toHaveLength(2);
    const [claude, chatgpt] = ['Add to Claude', 'Connect ChatGPT'].map((label) =>
      first.indexOf(label),
    );
    expect(claude).toBeGreaterThan(-1);
    expect(chatgpt).toBeGreaterThan(claude!);
    // The long evidence is there, at the end and closed.
    expect(html).toMatch(/<details[^>]*id="support-matrix"/);
    expect(html).not.toMatch(/<details[^>]*id="support-matrix"[^>]*open/);
    expect(html.indexOf('id="support-matrix"')).toBeGreaterThan(html.indexOf('More apps'));
  });

  // OpenAI: custom MCP servers cannot be connected on a phone.
  it('says that ChatGPT needs a computer, and puts Claude first', async () => {
    for (const hosted of [true, false]) {
      const hub = firstScreen(await page(null, hosted));
      expect(hub.indexOf('Add to Claude')).toBeLessThan(hub.indexOf('Connect ChatGPT'));
      const button = /<a[^>]*href="https:\/\/chatgpt\.com\/plugins"[\s\S]*?<\/a>/;
      expect(text(button.exec(hub)![0])).toContain('Needs a computer');
      expect(text(hub)).toContain('ChatGPT needs a computer and a few more clicks.');

      const html = await page('chatgpt', hosted);
      expect(text(button.exec(firstScreen(html))![0])).toContain('Needs a computer');
      expect(firstScreen(html)).toContain('data-testid="guide-on-phone"');
      expect(text(html)).toContain('In ChatGPT on the web, open your plugins');
      // Claude works on a phone, so its guide sends nobody away.
      expect(await page('claude', hosted)).not.toContain('data-testid="guide-on-phone"');
    }
  });

  it('shows no offer on a self-hosted copy', async () => {
    for (const slug of [...slugs, null]) {
      const html = await page(slug, false);
      const label = slug ?? 'hub';
      expect(text(html), label).not.toMatch(/2 free|free for new|Google or GitHub|No card/i);
      expect(firstScreen(html), label).toContain(PICTURE);
      expect(firstScreen(html), label).toContain('data-main-action');
    }
  });
});

describe('the main button', () => {
  it('adds or connects in one press where the app has a link', async () => {
    const claude = firstScreen(await page('claude', true));
    const add = connectActions(ORIGIN).find(({ id }) => id === 'claude')!.link!.href;
    expect(claude).toContain(`href="${add.replaceAll('&', '&amp;')}"`);
    expect(text(claude)).toContain('Add to Claude');
    expect(text(claude)).toContain('Copy address');
    const chatgpt = firstScreen(await page('chatgpt', true));
    expect(chatgpt).toContain('href="https://chatgpt.com/plugins"');
    // ChatGPT cannot be filled in from a link, so the button says what it does with the clipboard.
    expect(text(chatgpt)).toContain('Copies our address');
    expect(firstScreen(await page('cursor', true))).toContain('href="cursor://');
  });

  it.each(['claude-code', 'codex', 'muse', 'openclaw', 'hermes', 'opencode', 'pi'])(
    'copies one line for %s, with the commands under it',
    async (slug) => {
      const first = firstScreen(await page(slug, true));
      const words = text(first);
      const name = slug === 'muse' ? 'Muse Code' : agentClients.find((c) => c.slug === slug)!.name;
      expect(words).toContain('Copy setup prompt');
      expect(words).toContain(setupLine(ORIGIN, true));
      expect(words).toContain(`Paste this into ${name}, then approve the sign-in.`);
      expect(words).toContain('Or run it yourself');
      for (const line of connectCommand(slug as CommandClient, ORIGIN).split('\n'))
        expect(words).toContain(line);
      // A phone has no terminal, so it gets the app that works there.
      expect(first).toContain('data-testid="guide-on-phone"');
      expect(words).toMatch(/On your phone\? Add OpenGen to Claude instead/);
    },
  );

  it('keeps the commands as the main thing in the CLI guide', async () => {
    const words = text(firstScreen(await page('cli', true)));
    expect(words).toContain('Copy commands');
    expect(words).toContain('opengen login');
    expect(words).not.toContain('Copy setup prompt');
  });
});

describe('the page around it', () => {
  const nav = (html: string) => /<nav[^>]*aria-label="Assistants"[\s\S]*?<\/nav>/.exec(html)![0];

  it('swaps the docs menus for a row of assistants', async () => {
    for (const [slug, current] of [
      ['claude', 'Claude'],
      ['chatgpt', 'ChatGPT'],
      ['claude-code', 'Claude Code'],
      ['codex', 'Codex'],
      ['cursor', 'Cursor'],
      ['hermes', 'Hermes Agent'],
      [null, 'All apps'],
    ] as const) {
      const html = await page(slug, true);
      const links = tag(nav(html), /<a\b[\s\S]*?<\/a>/g);
      const names = links.map((link) => text(link).trim());
      for (const name of ['Claude', 'ChatGPT', 'Claude Code', 'Codex', 'Cursor', 'All apps'])
        expect(names).toContain(name);
      const marked = links.filter((link) => link.includes('aria-current="page"'));
      expect(marked.map((link) => text(link).trim())).toEqual([current]);
      expect(html).not.toMatch(/aria-label="(?:Documentation navigation|On this page|Breadcrumb)"/);
    }
  });

  it.each(slugs)('goes from steps to examples, answers, help and evidence: %s', async (slug) => {
    const html = await page(slug, true);
    const client = agentClients.find((item) => item.slug === slug)!;
    const order = [
      'guide-steps',
      ...(client.publicDiscoveryOnly ? [] : ['guide-examples']),
      'guide-answers',
      ...(client.publicDiscoveryOnly ? [] : ['guide-help']),
      'guide-evidence',
      'guide-docs',
      'agent-prompt-box',
    ].map((id) => [id, html.indexOf(`data-testid="${id}"`)] as const);
    for (const [id, at] of order) expect(at, id).toBeGreaterThan(-1);
    expect(order.map(([, at]) => at)).toEqual(order.map(([, at]) => at).toSorted((a, b) => a - b));

    const steps = html.split('data-testid="guide-steps"')[1]!.split('</ol>')[0]!;
    const titles = tag(steps, /<h3[\s\S]*?<\/h3>/g).map((step) => text(step).trim());
    expect(titles).toHaveLength(3);
    if (!client.publicDiscoveryOnly)
      expect(titles[2]).toBe(slug === 'cli' ? 'Make a picture' : 'Ask for a picture');
    for (const title of titles) expect(title.length, title).toBeLessThanOrEqual(48);
  });

  const lastStep = (html: string) =>
    text(html.split('data-testid="guide-steps"')[1]!.split('</ol>')[0]!.split('<li>').at(-1)!);

  it.each(['claude', 'cursor', 'grok-bot', 'claude-code', 'codex', 'hermes'])(
    'says in the last step when it asks first: %s',
    async (slug) => {
      const terminal = !['claude', 'cursor', 'grok-bot'].includes(slug);
      const hosted = lastStep(await page(slug, true));
      // The free picture comes without a question, so the step may not promise one.
      expect(hosted).toMatch(/A free picture is made at once|makes the first one if it’s free/);
      expect(hosted).toMatch(/costs money.* waits for your yes/);
      // No offer runs here, so everything waits, and the pasted line does not ask for more.
      const own = await page(slug, false);
      expect(lastStep(own)).not.toMatch(/free/i);
      expect(lastStep(own)).toMatch(/price.* waits for your yes/);
      if (terminal) expect(text(own)).toContain(setupLine(ORIGIN, false));
      expect(text(own)).not.toContain('make my first image');
    },
  );

  it('keeps every fact of the old page, folded or further down', async () => {
    for (const client of makers) {
      for (const hosted of [true, false]) {
        const words = text(await page(client.slug, hosted));
        const label = `${client.slug} hosted ${hosted}`;
        for (const fact of [
          client.caution,
          client.verification?.detailEvidence ?? 'None recorded. Not verified end to end.',
          client.approach,
          client.source.label,
          `${ORIGIN}/mcp`,
          '/mcp/readonly',
          'provider keys',
          'Denying access',
          'Signing out of the website',
          'opengen logout',
          'opengen doctor',
          ...client.steps,
        ])
          expect(words, label).toContain(fact.replace(/\s+/g, ' '));
        expect(words, label).not.toContain('Endpoint format');
      }
    }
    for (const [slug, limit] of [
      ['claude', 'A free Claude plan holds one custom connector.'],
      ['chatgpt', 'On Business, only admins and owners can add one.'],
      ['cursor', 'opengen bind preview --client cursor'],
      ['claude-code', 'opengen bind preview --client claude-code'],
    ] as const)
      expect(text(await page(slug, true)), slug).toContain(limit);
  });

  it('shows the settings that the steps by hand talk about', async () => {
    const words = text(await page('cursor', true));
    expect(words).toContain('"url": "https://opengen.dev/mcp"');
    const cli = text(await page('cli', true));
    // Its own commands come before the prompt for an assistant.
    expect(cli.indexOf('test -s first-image.key')).toBeGreaterThan(-1);
    expect(cli.indexOf('test -s first-image.key')).toBeLessThan(
      cli.indexOf('Or paste this into an assistant'),
    );
  });

  it('answers the terminal guide in words that fit a terminal', async () => {
    const words = text(await page('cli', true));
    expect(words).toMatch(/Run opengen logout ?\. You can also revoke it/);
    expect(words).toContain('An assistant can.');
    expect(words).not.toMatch(/your terminal plan|OpenGen from terminal/);
  });

  it('folds the test records in one closed block', async () => {
    for (const { slug } of agentClients) {
      const html = await page(slug, true);
      const [, block] = html.split('data-testid="guide-evidence"');
      expect(html).toMatch(/<details[^>]*data-testid="guide-evidence"(?![^>]*\bopen\b)/);
      expect(text(block!.split('</details>')[0]!)).toMatch(/VERIFIED|VERIFICATION PENDING|LIVE/);
    }
  });

  it('opens other sites in a new tab and app links in the app', async () => {
    for (const slug of [...slugs, null]) {
      const html = await page(slug, true);
      for (const link of tag(html, /<a\b[^>]*data-press[^>]*>/g)) {
        const href = /href="([^"]*)"/.exec(link)![1]!;
        if (href.startsWith('https:')) {
          expect(link).toContain('target="_blank"');
          expect(link).toMatch(/rel="noopener[^"]*"/);
        } else expect(link).not.toContain('target=');
      }
    }
  });

  it('shows a command on a card unless the button above does the same', async () => {
    const html = await page(null, true);
    const card = (id: string) =>
      text(new RegExp(`<(article|details)[^>]* id="${id}"[\\s\\S]*?</\\1>`).exec(html)![0]);
    // The Hermes button is for its desktop app. The command is for the terminal.
    expect(card('hermes')).toContain('Add to Hermes Desktop');
    expect(card('hermes')).toContain(connectCommand('hermes', ORIGIN));
    expect(card('codex')).toContain(connectCommand('codex', ORIGIN));
    expect(card('vscode')).toContain('Copy address');
    expect(card('vscode')).not.toContain(`${ORIGIN}/mcp`);
  });

  it('counts every button with fixed words only', async () => {
    for (const slug of [...slugs, null]) {
      const html = await page(slug, true);
      const values = [...html.matchAll(/data-press="([^"]*)"/g)].map(([, value]) => value!);
      expect(values.length, slug ?? 'hub').toBeGreaterThan(0);
      for (const value of values) {
        const press = readPress(value);
        expect(press, value).not.toBeNull();
        if (slug) expect(press!.place).not.toBe('hub');
      }
      if (!slug) continue;
      const main = readPress(/data-press="([^"]*)"/.exec(firstScreen(html))![1])!;
      expect(main).toMatchObject({ assistant: slug, place: 'first_screen' });
    }
  });

  it('loads no example before it is near', async () => {
    const html = await page('claude', true);
    const examples = html
      .split('data-testid="guide-examples"')[1]!
      .split('data-testid="guide-answers"')[0]!;
    expect(examples).not.toMatch(/<video|\.mp4/);
    for (const image of tag(examples, /<img\b[^>]*>/g)) expect(image).toContain('loading="lazy"');
  });
});
