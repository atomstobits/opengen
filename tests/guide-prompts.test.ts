import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { webEdition } from '@opengen/web-edition';
import { agentClients, findAgentClient } from '../apps/web/app/docs/clients/clients';
import { connectActions } from '../apps/web/app/docs/clients/connect-actions';
import {
  examplePrice,
  examplePrompt,
  guideExamples,
  shellQuote,
  tryActions,
} from '../apps/web/app/docs/clients/guide-examples';
import { setupLine } from '../apps/web/app/agent-setup-prompt';
import { submitsWithoutAsking } from './helpers/price-first';

const origins = ['https://opengen.dev', 'https://gateway.example:8443'];
const edition = webEdition as { features: typeof webEdition.features };
const original = edition.features;
const host = (billing: boolean) => {
  edition.features = { ...original, billing };
};
afterEach(() => {
  edition.features = original;
});

const guide = (slug: string) => findAgentClient(slug)!;
const makers = agentClients.filter((client) => !client.publicDiscoveryOnly);

describe('examples to try', () => {
  it('shows four to six real results, the free picture first', () => {
    host(true);
    const examples = guideExamples();
    expect(examples.length).toBeGreaterThanOrEqual(4);
    expect(examples.length).toBeLessThanOrEqual(6);
    expect(new Set(examples.map(({ modelId }) => modelId)).size).toBe(examples.length);
    expect(examples[0]).toMatchObject({ modelId: 'kling/kling-image-4.0', kind: 'image' });
    expect(examples.some(({ kind }) => kind === 'video')).toBe(true);
    for (const { src, poster, kind, title, model, prompt } of examples) {
      for (const file of [src, poster])
        if (file)
          expect(existsSync(new URL(`../apps/web/public${file}`, import.meta.url)), file).toBe(
            true,
          );
      // A video needs a still, for the time before it is seen and for reduced motion.
      expect(Boolean(poster), title).toBe(kind === 'video');
      expect(model, title).not.toContain('/');
      expect(prompt.length, title).toBeGreaterThan(20);
    }
  });

  it('names a price from the catalog, and calls only the free picture free', () => {
    host(true);
    const [first, ...paid] = guideExamples();
    expect(examplePrice(first!)).toBe('Free for new Google or GitHub accounts');
    for (const example of paid)
      expect(examplePrice(example), example.title).toMatch(/^From \$\d+\.\d{2,}$/);
    host(false);
    for (const example of guideExamples())
      expect(examplePrice(example), example.title).toMatch(/^From \$\d+\.\d{2,}$/);
  });

  it.each(origins)('asks for the price first and says how to connect (%s)', (origin) => {
    for (const hosted of [true, false]) {
      host(hosted);
      for (const client of makers) {
        for (const [index, example] of guideExamples().entries()) {
          const text = examplePrompt(example, client, origin);
          expect(text, client.name).toMatch(/^Use OpenGen to make this (picture|video) with /);
          expect(text, client.name).toContain(example.prompt);
          expect(text, client.name).toContain(example.model);
          // Free means free or nothing. Everything else waits for a yes.
          expect(text, client.name).toContain(
            hosted && index === 0
              ? 'Only make it if it costs $0, with managed billing and maxCostMicros 0. If it costs anything, tell me the price and stop.'
              : 'Tell me the price first and wait for my yes.',
          );
          expect(text, client.name).toMatch(
            /If OpenGen isn’t connected, ask me to connect it first: \S+$/,
          );
          expect(text, client.name).not.toContain('\n');
          expect(submitsWithoutAsking(text), client.name).toBe(false);
          if (origin !== 'https://opengen.dev') expect(text).not.toContain('https://opengen.dev');
        }
      }
    }
  });

  it.each(origins)('opens Claude and ChatGPT with the whole text (%s)', (origin) => {
    host(true);
    const add = connectActions(origin).find(({ name }) => name === 'Claude')!.link!.href;
    for (const [slug, start, connect] of [
      ['claude', 'https://claude.ai/new?q=', add],
      ['chatgpt', 'https://chatgpt.com/?q=', `${origin}/docs/clients/chatgpt`],
    ] as const) {
      for (const example of guideExamples()) {
        const { open, copy } = tryActions(example, guide(slug), origin);
        expect(open!.href.startsWith(start), slug).toBe(true);
        // Nothing may leak out of the text into the address itself.
        const url = new URL(open!.href);
        expect([...url.searchParams.keys()], slug).toEqual(['q']);
        expect(url.hash, slug).toBe('');
        expect(url.searchParams.get('q'), slug).toBe(examplePrompt(example, guide(slug), origin));
        expect(url.searchParams.get('q')!.endsWith(` ${connect}`), slug).toBe(true);
        expect(open!.label).toBe(`Try in ${guide(slug).name}`);
        expect(copy).toEqual({ label: 'Copy prompt', text: url.searchParams.get('q') });
      }
    }
  });

  it('only copies in every other app, and gives terminals a command', () => {
    host(true);
    const [example] = guideExamples();
    for (const client of makers) {
      if (['claude', 'chatgpt'].includes(client.slug)) continue;
      const actions = tryActions(example!, client, origins[0]!);
      expect(actions.open, client.name).toBeUndefined();
      if (client.slug !== 'cli') expect(actions.copy!.label, client.name).toBe('Copy prompt');
      expect(Boolean(actions.command), client.name).toBe(
        ['claude-code', 'codex', 'cli'].includes(client.slug),
      );
    }
    expect(tryActions(example!, guide('claude-code'), origins[0]!).command!.text).toMatch(
      /^claude '/,
    );
    expect(tryActions(example!, guide('codex'), origins[0]!).command!.text).toMatch(/^codex '/);
  });

  it('gives the CLI a price check that can run as it is and makes nothing', () => {
    host(true);
    for (const example of guideExamples()) {
      const { command, copy } = tryActions(example, guide('cli'), origins[0]!);
      expect(copy).toBeUndefined();
      const [, body] = /<<'EOF'\n([\s\S]+?)\nEOF$/.exec(command!.text)!;
      expect(parseGenerationRequest(JSON.parse(body!)).modelId).toBe(example.modelId);
      expect(command!.text).toMatch(/^opengen pricing estimate --input - /);
      expect(command!.text).not.toContain('opengen generate');
    }
  });
});

describe('text pasted in a shell', () => {
  const texts = [
    "it's",
    `quotes " and ' and \` and $HOME $(id) !! \\ * ~ ; & |`,
    "''",
    '',
    '“SOLSTICE III”',
  ];
  it.each(texts)('stays one plain word: %s', (text) => {
    const said = execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(text)}`]).toString();
    expect(said).toBe(text);
  });

  it('keeps every example whole', () => {
    host(true);
    for (const slug of ['claude-code', 'codex'])
      for (const example of guideExamples()) {
        const { text } = tryActions(example, guide(slug), origins[0]!).command!;
        const said = execFileSync('/bin/sh', [
          '-c',
          text.replace(/^(claude|codex) /, 'printf %s '),
        ]).toString();
        expect(said).toBe(examplePrompt(example, guide(slug), origins[0]!));
      }
  });

  it('gives a terminal assistant one short line for the whole setup', () => {
    expect(setupLine('https://opengen.dev', true)).toBe(
      'Read https://opengen.dev/setup.md and set up OpenGen, then make my first image.',
    );
    // Without the free offer a first image costs money, so the line asks for its price only.
    expect(setupLine(origins[1]!, false)).toBe(
      `Read ${origins[1]}/setup.md and set up OpenGen, then show me the price of a first image.`,
    );
  });
});
