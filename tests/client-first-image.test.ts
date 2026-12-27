import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { webEdition } from '@opengen/web-edition';
import { firstImage, freeImages } from '../apps/web/app/agent-setup-prompt';
import {
  renderClientDetailMarkdown,
  renderClientsIndexMarkdown,
} from '../apps/web/app/agentic-markdown';
import {
  buildClientAgentPrompt,
  renderClientPageMarkdown,
  renderClientsHubMarkdown,
} from '../apps/web/app/docs/clients/client-markdown';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import {
  clientExample,
  firstPrompt,
  freeImageNote,
} from '../apps/web/app/docs/clients/first-image';
import { submitsWithoutAsking } from './helpers/price-first';

const ORIGIN = 'https://opengen.dev';
const edition = webEdition as { features: typeof webEdition.features };
const original = edition.features;
const connected = agentClients.filter((client) => !client.publicDiscoveryOnly);
const mcpGuides = connected.filter(({ slug }) => slug !== 'cli');
const cli = agentClients.find(({ slug }) => slug === 'cli')!;

function host(billing: boolean) {
  edition.features = { ...original, billing };
}

afterEach(() => {
  edition.features = original;
});

/** The text a person or assistant copies out of a page's Markdown. */
const agentPrompt = (markdown: string) =>
  /## Agent Prompt\n\n```text\n([\s\S]+?)\n```/.exec(markdown)?.[1];

describe('assistant setup pages', () => {
  it('say first that you make images, video and audio', () => {
    for (const { name, summary, publicDiscoveryOnly } of agentClients) {
      const [first] = summary.split('. ');
      if (publicDiscoveryOnly) {
        // Only public lookups are documented here, so it must not promise more.
        expect(summary, name).not.toMatch(/\bmake\b/i);
        continue;
      }
      expect(first, name).toMatch(/^Make images, video and audio from /);
      expect(first, name).toContain(name === 'CLI & API' ? 'terminal' : name);
      // It doubles as the search description, next to a short second sentence.
      expect(summary.length, name).toBeLessThanOrEqual(125);
    }
  });

  it.each([true, false])(
    'use one setup prompt per assistant that ends at an image (hosted %s)',
    (hosted) => {
      host(hosted);
      for (const client of agentClients) {
        const prompt = buildClientAgentPrompt(client).replaceAll('{{ORIGIN}}', ORIGIN);
        for (const markdown of [
          renderClientDetailMarkdown(client, ORIGIN),
          renderClientPageMarkdown(client, ORIGIN),
        ]) {
          expect(agentPrompt(markdown), client.name).toBe(prompt);
          expect(markdown, client.name).not.toContain('Stop before generation');
          expect(markdown, client.name).not.toContain('$0 managed credit');
        }
        if (client.publicDiscoveryOnly) continue;
        expect(prompt, client.name).toContain(firstPrompt(client, ORIGIN));
        expect(prompt, client.name).toMatch(/Ask before|ask before/);
        // The hosted copy may go ahead at $0, because the zero cap refuses everything else.
        if (hosted) expect(prompt, client.name).toContain('You have my approval at $0 only');
        else expect(prompt, client.name).toContain('wait for my approval');
        // Calls that only added a question or a step before the picture.
        expect(prompt, client.name).not.toMatch(/which workspace is connected|catalog discovery/);
      }
    },
  );

  it('start with the free image on the hosted site, and cannot spend anything', () => {
    host(true);
    for (const client of mcpGuides) {
      const prompt = firstPrompt(client, ORIGIN);
      expect(prompt, client.name).toContain(firstImage.modelId);
      expect(prompt, client.name).toMatch(/maxCostMicros"?:? ?0/);
      expect(prompt, client.name).toContain('call generate once');
      expect(prompt, client.name).toContain(`“${firstImage.input.prompt}”`);
      expect(prompt, client.name).toContain('waitMs 25000');
      expect(prompt, client.name).toContain('the cap refuses anything that costs money');
      expect(prompt, client.name).toContain('If it is refused, tell me the price and stop.');
      expect(submitsWithoutAsking(prompt), client.name).toBe(false);
      expect(prompt, client.name).not.toContain('gpt-image-2');
    }

    const note = freeImageNote()!;
    expect(note).toContain(freeImages);
    expect(freeImages).toContain('New accounts opened with Google or GitHub');
    expect(freeImages).toContain('2 free Kling Image 4.0 generations');
    expect(freeImages).toContain('emailed code get none');
    expect(freeImages).toContain('official route');
    expect(freeImages).toContain('Check that the estimate is $0');
    const resolved = note.replaceAll('](/', `](${ORIGIN}/`);
    expect(resolved).toContain(`(${ORIGIN}/billing)`);
    for (const markdown of [
      renderClientsIndexMarkdown(ORIGIN),
      renderClientsHubMarkdown(ORIGIN),
      ...connected.flatMap((client) => [
        renderClientDetailMarkdown(client, ORIGIN),
        renderClientPageMarkdown(client, ORIGIN),
      ]),
    ]) {
      expect(markdown).toContain(resolved);
    }
  });

  it('start the CLI guide with the free image too, and cannot spend anything', () => {
    host(true);
    const { code } = clientExample(cli, ORIGIN)!;
    const request = JSON.parse(/<<'EOF' > request\.json\n([\s\S]+?)\nEOF/.exec(code)![1]!);
    expect(request).toEqual(firstImage);
    expect(parseGenerationRequest(request)).toMatchObject({ maxCostMicros: 0 });
    expect(code).toContain('opengen generate --input request.json --wait 25 --idempotency-key');
    expect(code).toContain('opengen pricing estimate --input request.json');
    // Running the block twice must not use up the second free image.
    expect(code).toContain('test -s first-image.key || uuidgen > first-image.key');
    expect(submitsWithoutAsking(code)).toBe(false);
    expect(firstPrompt(cli, ORIGIN)).toContain(JSON.stringify(firstImage));
    expect(renderClientDetailMarkdown(cli, ORIGIN)).toContain(code);
    expect(renderClientPageMarkdown(cli, ORIGIN)).toContain(code);
  });

  it('promise no free image on a self-hosted copy', () => {
    host(false);
    expect(freeImageNote()).toBeNull();
    expect(firstPrompt(cli, ORIGIN)).toContain('openai/gpt-image-2.5-flare');
    for (const client of agentClients) {
      expect(clientExample(client, ORIGIN)).toEqual(client.secondarySnippet?.(ORIGIN));
      for (const markdown of [
        firstPrompt(client, ORIGIN),
        renderClientDetailMarkdown(client, ORIGIN),
        renderClientPageMarkdown(client, ORIGIN),
      ]) {
        expect(markdown, client.name).not.toMatch(/kling-image|2 free|Google or GitHub get/i);
      }
    }
  });

  it.each(['gateway-access.tsx', 'onboarding/journey.tsx'])(
    'name the free images right after "$0 credit" in %s',
    (file) => {
      const source = readFileSync(new URL(`../apps/web/app/${file}`, import.meta.url), 'utf8');
      expect(source).toMatch(/\$0 (managed )?credit\. \$?\{freeImages\}/);
      expect(source.split('{freeImages}')).toHaveLength(2);
    },
  );
});
