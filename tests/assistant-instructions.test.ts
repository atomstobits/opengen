import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { agentEntry, skillBySlug, skillCatalog } from '@media-router/contracts';
import { DOC_PAGES } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import { buildApp } from '../apps/server/src/app';
import {
  setupClients,
  setupInstruction,
  type SetupMode,
  type SetupStep,
} from '../apps/web/app/agent-setup-content';
import { firstImage, publicSetupPrompt } from '../apps/web/app/agent-setup-prompt';
import { resolveMarkdownRoute } from '../apps/web/app/agentic-markdown';
import {
  agentClients,
  agentSetupPrompt,
  universalAgentSetupPrompt,
} from '../apps/web/app/docs/clients/clients';
import { clientExample, firstPrompt } from '../apps/web/app/docs/clients/first-image';
import { GET as llms } from '../apps/web/app/llms.txt/route';
import { GET as setupGuide } from '../apps/web/app/setup.md/route';
import sitemap from '../apps/web/app/sitemap';
import {
  balanceBeforePrice,
  forbidsTheSameKey,
  makesAnyImageFromWords,
  submitsWithoutAsking,
  trustsAnyZeroCap,
} from './helpers/price-first';

const ORIGIN = 'https://opengen.dev';
const load = createRequire(import.meta.url);
// Vitest cannot import these two .tsx modules, so bundle them first.
const bundle = await mkdtemp(
  join(dirname(dirname(load.resolve('react/package.json'))), '.prompts-'),
);
await build({
  stdin: {
    contents: `export * from './apps/web/app/agent-copy-button';
      export { composeClientAgentPrompt } from './apps/web/app/docs/docs-connect-bridge';`,
    resolveDir: resolve(import.meta.dirname, '..'),
    loader: 'tsx',
  },
  outfile: join(bundle, 'prompts.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/link', 'next/navigation'],
  loader: { '.css': 'empty' },
});
const { buildGeneralAgentPrompt, buildModelAgentPrompt, composeClientAgentPrompt } = load(
  join(bundle, 'prompts.cjs'),
) as typeof import('../apps/web/app/agent-copy-button') &
  Pick<typeof import('../apps/web/app/docs/docs-connect-bridge'), 'composeClientAgentPrompt'>;

const edition = webEdition as { features: typeof webEdition.features };
const { features } = edition;
type Sources = Record<string, string>;

/** Hosted copies have billing and free images. Self-hosted ones have neither. */
function host(hosted: boolean) {
  edition.features = { ...features, billing: hosted };
}

afterEach(() => {
  edition.features = features;
  vi.unstubAllEnvs();
});
afterAll(() => rm(bundle, { recursive: true, force: true }));

const problems = (sources: Sources, find: (text: string) => unknown[]) =>
  Object.entries(sources).flatMap(([name, text]) =>
    find(text).map((found) => `${name}: ${String(found)}`),
  );
const keepsTheRules = (sources: Sources) => {
  for (const rule of [
    balanceBeforePrice,
    trustsAnyZeroCap,
    makesAnyImageFromWords,
    forbidsTheSameKey,
  ])
    expect(problems(sources, rule), rule.name).toEqual([]);
  expect(problems(sources, (text) => (submitsWithoutAsking(text) ? ['never asks'] : []))).toEqual(
    [],
  );
};

/** Every `## Agent Prompt` that a public page offers. A new page is covered without a change here. */
async function pagePrompts(): Promise<Sources> {
  const prompts: Sources = {};
  for (const { url } of await sitemap()) {
    const { pathname } = new URL(url);
    const markdown = resolveMarkdownRoute(pathname)?.render() ?? '';
    const prompt = /## Agent Prompt\n\n```text\n([\s\S]+?)\n```/.exec(markdown)?.[1];
    if (prompt) prompts[pathname] = prompt;
  }
  return prompts;
}

/** Everything a client guide or setup panel gives a person to paste, or asks them to do. */
function setupTexts(): Sources {
  const page = DOC_PAGES.find(({ frontmatter }) => frontmatter.path === '/docs/quickstart')!;
  const texts: Sources = {
    'home page': publicSetupPrompt(ORIGIN),
    'all clients': universalAgentSetupPrompt(ORIGIN),
    'copy button': buildGeneralAgentPrompt(ORIGIN),
    'copy button for a model': buildModelAgentPrompt({
      origin: ORIGIN,
      modelId: firstImage.modelId,
      operation: firstImage.operation,
    }),
  };
  for (const client of agentClients) {
    texts[`${client.slug} setup`] = agentSetupPrompt(client, ORIGIN);
    texts[`${client.slug} first prompt`] = firstPrompt(client, ORIGIN);
    texts[`${client.slug} steps`] = client.steps.join('\n');
    texts[`${client.slug} example`] = clientExample(client, ORIGIN)?.code ?? '';
    for (const signIn of [true, false])
      texts[`${client.slug} on a docs page, sign-in ${signIn}`] = composeClientAgentPrompt(
        client.slug,
        ORIGIN,
        page.frontmatter.agentPrompt,
        signIn,
      );
  }
  for (const { slug } of setupClients)
    for (const mode of ['price', 'workspace'] satisfies SetupMode[])
      for (const step of ['prompt', 'manual', 'verify', 'api'] satisfies SetupStep[]) {
        const { text, next } = setupInstruction(ORIGIN, { client: slug, mode, step });
        texts[`setup panel ${slug} ${mode} ${step}`] = `${text}\n${next}`;
      }
  return texts;
}

describe('the price-first check', () => {
  it.each([
    'Check workspace balance with balance.\nRun estimate_cost.',
    'Inspect the model, check balance and estimate_cost, and show me the route.',
    'Call `balance` and run MCP `estimate_cost` in batch mode.',
    'Always call get_model, estimate_cost, and balance before generate.',
    'Connect with OAuth, then check my workspace balance.',
    'Call balance and analytics before estimate_cost.',
    'Use `balance`, `analytics` and `job_get`, then run estimate_cost.',
    'Check balance only if the price is above $0. Then run estimate_cost.',
    'Run POST https://opengen.dev/v1/pricing/estimate and check GET https://opengen.dev/v1/balance.',
  ])('rejects: %s', (text) => {
    expect(balanceBeforePrice(text)).not.toEqual([]);
  });

  it.each([
    'Run estimate_cost. Check balance only if the price is above $0.',
    'Call balance only to confirm the workspace.',
    'Read tools: get_model, `balance`, `analytics`, `job_get`. Then run estimate_cost.',
  ])('accepts: %s', (text) => {
    expect(balanceBeforePrice(text)).toEqual([]);
  });

  it('wants a yes before a generation', () => {
    expect(submitsWithoutAsking('Run estimate_cost, then call generate(waitMs=20000).')).toBe(true);
    expect(submitsWithoutAsking('Confirm the price with me, then call generate.')).toBe(false);
    // Confirming something else is not an approval to spend.
    for (const text of [
      'Confirm the connected workspace. Then call generate.',
      'Confirm the connected workspace, then call generate.',
    ])
      expect(submitsWithoutAsking(text), text).toBe(true);
  });

  it('accepts a yes ahead of time only for a request that cannot cost anything', () => {
    const free =
      'Then call generate once with managed billing and maxCostMicros 0. You have my approval at $0 only.';
    expect(submitsWithoutAsking(free)).toBe(false);
    for (const text of [
      'You have my approval, so call generate once.',
      'Now call generate once with managed maxCostMicros 50000. You have my approval at $0 only.',
      'Now call generate once with managed maxCostMicros 0. You have my approval for the rest too.',
      'Now call generate once, managed. You have my approval at $0 only.',
      // The cap does not limit what the person's own provider charges.
      'Now call generate once with maxCostMicros 0. You have my approval at $0 only.',
    ])
      expect(submitsWithoutAsking(text), text).toBe(true);
  });

  it('trusts a cap of 0 only with managed billing', () => {
    for (const text of [
      'Unless maxCostMicros is 0, confirm the price.',
      'A cap of 0 cannot spend credit.',
      'If it is $0, submit it with maxCostMicros 0.',
      'Send {"modelId": "a/b", "input": {"prompt": "x"}, "maxCostMicros": 0} first.',
      'Send {"billing": "byok", "input": {"prompt": "x"}, "maxCostMicros": 0} first.',
    ])
      expect(trustsAnyZeroCap(text), text).not.toEqual([]);
    for (const text of [
      'Unless billing is managed and maxCostMicros is 0, confirm the price.',
      'Send {"billing": "managed", "input": {"prompt": "x"}, "maxCostMicros": 0} first.',
      'Run estimate_cost with maxCostMicros 0.',
    ])
      expect(trustsAnyZeroCap(text), text).toEqual([]);
  });

  it('keeps the free image for new images, and the same key for a lost request', () => {
    expect(
      makesAnyImageFromWords('If the user asked for an image and named no model, go.'),
    ).toEqual([expect.any(String)]);
    for (const text of [
      'Never submit again to resume or recover a job.',
      'Persist a key, and never call generate a second time to recover it.',
      'Use job_get. Never call generate twice.',
    ])
      expect(forbidsTheSameKey(text), text).toHaveLength(1);
    expect(forbidsTheSameKey('Never send it again with a new key.')).toEqual([]);
  });
});

describe('what OpenGen tells assistants', () => {
  it('keeps the same rules on every docs page', () => {
    const pages = Object.fromEntries(
      DOC_PAGES.map(({ frontmatter, bodyMarkdown }) => [frontmatter.path, bodyMarkdown]),
    );
    for (const rule of [trustsAnyZeroCap, makesAnyImageFromWords, forbidsTheSameKey])
      expect(problems(pages, rule), rule.name).toEqual([]);
    // Each gateway sets its own smallest top-up; docs should not hardcode a numeric minTopUpUsd field value.
    expect(problems(pages, (text) => text.match(/minTopUpUsd`? \(`?\d+/g) ?? [])).toEqual([]);
  });

  it('puts the price before the balance in every page prompt', async () => {
    const prompts = await pagePrompts();
    for (const { frontmatter } of DOC_PAGES) expect(prompts).toHaveProperty([frontmatter.path]);
    expect(prompts).toHaveProperty(['/']);
    expect(prompts).toHaveProperty(['/openai/gpt-image-2']);
    keepsTheRules(prompts);
  });

  it.each([true, false])('puts it first while connecting an assistant (hosted %s)', (hosted) => {
    host(hosted);
    keepsTheRules(setupTexts());
  });

  it.each([true, false])(
    'puts it first in llms.txt, setup.md and skills (hosted %s)',
    async (h) => {
      host(h);
      keepsTheRules({
        'llms.txt': await llms().text(),
        'setup.md': await setupGuide().text(),
        ...Object.fromEntries(
          skillCatalog.map(({ slug }) => [`skill ${slug}`, skillBySlug(slug, ORIGIN)!]),
        ),
      });
    },
  );

  it('starts "First 60 seconds" with the check that can cost nothing', () => {
    const [, options] = agentEntry(ORIGIN).split('## First 60 seconds');
    const [first, second] = options!.split(/\n(?=\d\. )/).slice(1);
    expect(first).toContain('`estimate_cost`');
    expect(first).toContain('`recommendedMaxCostMicros` `0`');
    // Only the hosted site gives free images, so a self-hosted copy must not promise them.
    expect(first).toMatch(/On hosted \[opengen\.dev\][^.]*\.dev\), 2 free Kling Image 4\.0/);
    expect(first).toMatch(/self-hosted[^.]*no free/i);
    expect(first).not.toContain('gpt-image-2');
    expect(second).toContain('openai/gpt-image-2.5-flare');
  });

  it('sends a first image straight to generate with a cap that cannot spend', () => {
    const [, options] = agentEntry(ORIGIN).split('## First 60 seconds');
    const [before, first] = options!.split(/\n(?=\d\. )/);
    const request = JSON.parse(/`(\{"modelId"[^`]+\})`/.exec(first!)![1]!);
    // Gateways that are not updated yet refuse a longer wait than 25 seconds.
    expect(request).toMatchObject({
      modelId: 'kling/kling-image-4.0',
      operation: 'text-to-image',
      billing: 'managed',
      maxCostMicros: 0,
      waitMs: 25_000,
    });
    expect(first!.indexOf('`generate`')).toBeLessThan(first!.indexOf('`estimate_cost`'));
    expect(first).toContain('`budget_exceeded`');
    // Anything that is not free still needs a price and a yes.
    expect(first).toMatch(/tell the user the price and wait for a yes/);
    // A question about a price starts nothing, and an edit is another request.
    expect(first).toMatch(/if the user asked to generate it, submit it once/);
    expect(first).toMatch(/An edit, or anything that starts from the user.s own image, needs/);
    // Nothing is made until the job has succeeded.
    expect(first).toMatch(/Once the job has succeeded, say which model and route made the image/);
    expect(first).toMatch(/If it is still running or has failed, say that instead/);
    expect(before).toMatch(/readiness check only when/);
    expect(agentEntry(ORIGIN)).not.toMatch(/\$10(?!\d)/);
  });

  it('writes a paragraph that llms.txt and the skill share only once', async () => {
    const long = (text: string) => text.split('\n').filter((line) => line.length > 80);
    // SKILL.md is the source. The build copies this part of it into every llms.txt, which names the
    // address it is served from. CI sets another one.
    vi.stubEnv('OPENGEN_PUBLIC_URL', ORIGIN);
    const source = long(agentEntry(ORIGIN));
    const skill = long(skillBySlug('opengen', ORIGIN)!);
    const shared = long(await llms().text()).filter((line) => skill.includes(line));
    expect(shared).toEqual(source);
  });

  describe('over MCP', () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    beforeAll(async () => {
      app = await buildApp({ publicUrl: ORIGIN, env: { NODE_ENV: 'test' } });
    });
    afterAll(() => app.close());

    async function rpc(url: string, method: string, params: object = {}) {
      const response = await app.inject({
        url,
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      });
      expect(response.statusCode, `${url} ${method}`).toBe(200);
      return response.json().result;
    }

    it.each(['/mcp', '/mcp/readonly'])(
      'puts it first in %s instructions and tools',
      async (url) => {
        const { instructions } = await rpc(url, 'initialize', {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0' },
        });
        const { tools } = await rpc(url, 'tools/list');
        keepsTheRules({ instructions });
        const descriptions = tools.map((tool: { name: string; description: string }) => [
          tool.name,
          // The balance tool starts by saying what it reads. That names the tool, not a step.
          tool.name === 'balance' ? tool.description.replace(/^[^.]*\./, '') : tool.description,
        ]);
        for (const rule of [
          balanceBeforePrice,
          trustsAnyZeroCap,
          makesAnyImageFromWords,
          forbidsTheSameKey,
        ])
          expect(problems(Object.fromEntries(descriptions), rule), rule.name).toEqual([]);
      },
    );

    it('puts it first in every MCP prompt', async () => {
      const { prompts } = await rpc('/mcp', 'prompts/list');
      const texts: Sources = {};
      for (const { name, arguments: fields = [] } of prompts as Array<{
        name: string;
        arguments?: Array<{ name: string; required?: boolean }>;
      }>) {
        // An optional argument can change the wording, so read each prompt with and without them.
        for (const wanted of [fields.filter((field) => field.required), fields]) {
          const args = Object.fromEntries(
            wanted.map((field) => [
              field.name,
              {
                mode: 'remix',
                reuseVisuals: 'yes',
                reuseAudio: 'yes',
                aspectRatio: '9:16',
                resolution: '720p',
              }[field.name] ?? 'example',
            ]),
          );
          const { messages } = await rpc('/mcp', 'prompts/get', { name, arguments: args });
          texts[`${name} (${Object.keys(args).join(', ')})`] = messages[0].content.text;
        }
      }
      expect(prompts.length).toBeGreaterThan(0);
      keepsTheRules(texts);
    });

    it('serves the same first steps from the API', async () => {
      const { body } = await app.inject('/llms.txt');
      keepsTheRules({ 'API llms.txt': body });
    });
  });
});
