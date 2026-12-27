import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog, getSeriesForModel } from '@media-router/catalog';
import type { Catalog, Operation } from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import {
  DOC_TOPICS,
  buildStaticSearchEntries,
  getSupportedModelsForOperation,
  parseFrontmatter,
  parseMarkdownDocument,
  renderDocPageMarkdown,
  renderDocsLlmsIndex,
  renderLlmsFull,
  renderSupportedModelsMarkdown,
  searchDocPages,
  slugifyHeading,
} from '@media-router/docs';
import nextConfig from '../apps/web/next.config';
import { buildDocs, collectAndValidateDocs } from '../scripts/build-docs.mjs';

const require = createRequire(import.meta.url);
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp') as {
  pathToRegexp: (path: string) => RegExp;
};

const SAMPLE_DOC = `---
slug: quickstart
path: /docs/quickstart
section: getting-started
order: 1
title: Quickstart Guide for REST and MCP | OpenGen
h1: Quickstart
description: Start calling OpenGen image, video, and audio models over raw HTTP or MCP with cost estimation and safe idempotent retries.
summary: >
  Send your first authenticated request to {{ORIGIN}}/v1/generations
  after inspecting schemas and estimating cost.
agentPrompt: |
  Read {{ORIGIN}}/docs/quickstart.md and call find_models first.
  Confirm maxCostMicros and pass a stable Idempotency-Key.
keywords: [quickstart, rest, "mcp, readonly", 'curl']
schemaType: HowTo
reviewedAt: 2026-12-02
mcpTopic: quickstart
---

OpenGen exposes a single canonical generation schema across providers.

## \`POST /v1/generations\`

Use raw HTTP or MCP without any third-party SDK:

\`\`\`bash tab="cURL"
curl -X POST {{ORIGIN}}/v1/generations \\
  -H "Authorization: Bearer $OPENGEN_API_KEY"
\`\`\`

\`\`\`ts tab="TypeScript"
await fetch('{{ORIGIN}}/v1/generations', { method: 'POST' });
\`\`\`

\`\`\`python tab="Python"
import httpx
httpx.post("{{ORIGIN}}/v1/generations")
\`\`\`

\`\`\`json title="response.json"
{ "status": "queued" }
\`\`\`

### Overview

> [!WARNING]
> Never blind-retry after a timeout without checking \`GET /v1/generations/lookup\`.

> Plain blockquote callout stays safe.

| Endpoint | Scope | Notes |
| --- | --- | --- |
| \`GET /v1/models\` | None | Supports \`image | video\` filter & escaped \\| pipe |
| \`POST /v1/generations\` | \`generate\` | Requires \`Idempotency-Key\` |

### Overview

- First item
  with continuation
- Second item

1. Step one
2. Step two
`;

const SAMPLE_GUIDE = `---
slug: image-to-video
path: /docs/guides/image-to-video
section: guides
order: 6
title: Image to Video API Guide | OpenGen
h1: Image to Video
description: Animate a private workspace image into video using OpenGen canonical firstFrame input, cost estimation, and regional routing.
summary: Upload a private image via {{ORIGIN}}/v1/assets and animate it with canonical image-to-video routes.
agentPrompt: |
  Inspect {{ORIGIN}}/v1/models?operation=image-to-video, upload input.firstFrame via POST /v1/assets, and estimate cost before generating.
keywords:
  - image-to-video
  - firstFrame
  - video
schemaType: HowTo
supportedOperation: image-to-video
reviewedAt: 2026-12-02
mcpTopic: generation
---

## Upload the starting frame

Upload your image to \`POST {{ORIGIN}}/v1/assets\` and pass \`input.firstFrame\`.
`;

const SAMPLE_FAQ = `---
slug: faq
path: /docs/faq
section: reference
order: 4
title: Frequently Asked Questions | OpenGen
h1: Frequently Asked Questions
description: Answers to common OpenGen questions covering workspace privacy, billing holds, timeouts, regional routing, and webhooks.
summary: Direct answers about privacy, billing holds, submission-unknown recovery, and regional routing.
agentPrompt: |
  Consult {{ORIGIN}}/docs/faq.md before retrying uncertain jobs or assuming refund behavior.
keywords: [faq, privacy, billing, recovery]
schemaType: FAQPage
reviewedAt: 2026-12-02
mcpTopic: recovery
---

## Are user generations private?

Yes. Every generation belongs strictly to its owning workspace with **no public gallery** and no visibility toggle.

## What does \`submission-unknown\` mean?

It means the upstream request timed out before confirmation.

- Never submit a blind retry with a new \`Idempotency-Key\`.
- Reconcile via \`GET /v1/generations/lookup\`.
`;

describe('@media-router/docs engine', () => {
  it('declares zero external runtime dependencies in packages/docs/package.json', async () => {
    const pkg = JSON.parse(
      await readFile(resolve(process.cwd(), 'packages/docs/package.json'), 'utf8'),
    ) as { name: string; dependencies?: Record<string, string> };
    expect(pkg.name).toBe('@media-router/docs');
    const deps = Object.keys(pkg.dependencies ?? {});
    expect(deps.every((dep) => dep.startsWith('@media-router/'))).toBe(true);
    expect(deps.sort()).toEqual(['@media-router/catalog', '@media-router/contracts']);
  });

  it('parses YAML frontmatter including inline arrays, block arrays, and | / > multiline strings', () => {
    const { frontmatter } = parseFrontmatter(SAMPLE_DOC);
    expect(frontmatter.slug).toBe('quickstart');
    expect(frontmatter.path).toBe('/docs/quickstart');
    expect(frontmatter.section).toBe('getting-started');
    expect(frontmatter.order).toBe(1);
    expect(frontmatter.summary).toBe(
      'Send your first authenticated request to {{ORIGIN}}/v1/generations after inspecting schemas and estimating cost.',
    );
    expect(frontmatter.agentPrompt).toBe(
      'Read {{ORIGIN}}/docs/quickstart.md and call find_models first.\nConfirm maxCostMicros and pass a stable Idempotency-Key.',
    );
    expect(frontmatter.keywords).toEqual(['quickstart', 'rest', 'mcp, readonly', 'curl']);
    expect(frontmatter.schemaType).toBe('HowTo');
    expect(frontmatter.reviewedAt).toBe('2026-12-02');
    expect(frontmatter.mcpTopic).toBe('quickstart');
    expect(frontmatter.supportedOperation).toBeUndefined();

    const guideParsed = parseFrontmatter(SAMPLE_GUIDE);
    expect(guideParsed.frontmatter.keywords).toEqual(['image-to-video', 'firstFrame', 'video']);
    expect(guideParsed.frontmatter.supportedOperation).toBe('image-to-video');
  });

  it('rejects malformed frontmatter values cleanly', () => {
    expect(() => parseFrontmatter('no frontmatter here')).toThrow(/frontmatter/i);
    expect(() =>
      parseFrontmatter(SAMPLE_DOC.replace('reviewedAt: 2026-12-02', 'reviewedAt: 2026-02-31')),
    ).toThrow(/reviewedAt/);
    expect(() =>
      parseFrontmatter(SAMPLE_DOC.replace('section: getting-started', 'section: blog')),
    ).toThrow(/section/);
    expect(() =>
      parseFrontmatter(
        SAMPLE_GUIDE.replace(
          'supportedOperation: image-to-video',
          'supportedOperation: invalid-op',
        ),
      ),
    ).toThrow(/supportedOperation/);
  });

  it('shows a clip of the site on a line of its own, and keeps any other picture as text', () => {
    const blocksOf = (body: string) =>
      parseMarkdownDocument(SAMPLE_DOC.replace(/(\n---\n)[\s\S]*$/, `$1\n${body}\n`)).blocks;

    expect(
      blocksOf('Before.\n![A cube turns](/playground-examples/cube-1.mp4 "Made in **9** minutes")'),
    ).toEqual([
      { type: 'paragraph', text: 'Before.' },
      {
        type: 'video',
        src: '/playground-examples/cube-1.mp4',
        poster: '/playground-examples/cube-1.webp',
        alt: 'A cube turns',
        caption: 'Made in **9** minutes',
      },
    ]);
    // Prettier writes the caption in single quotes.
    expect(
      blocksOf("![A cube turns](/playground-examples/cube-1.mp4 'Made here')")[0],
    ).toMatchObject({ caption: 'Made here' });
    expect(blocksOf('![A cube turns](/playground-examples/cube-1.mp4)')[0]).not.toHaveProperty(
      'caption',
    );
    for (const other of [
      '![x](https://example.com/x.mp4)',
      '![x](//example.com/x.mp4)',
      '![x](/x.png)',
      'See ![x](/x.mp4)',
      '![x](/x.mp4 "One") ![y](/y.mp4 "Two")',
    ])
      expect(blocksOf(other)).toEqual([{ type: 'paragraph', text: other }]);
  });

  it('groups consecutive tab="..." fences, parses GFM tables, callouts, lists, and deduplicates heading IDs', () => {
    const page = parseMarkdownDocument(SAMPLE_DOC);

    expect(page.headings).toEqual([
      { id: 'post-v1-generations', level: 2, text: 'POST /v1/generations' },
      { id: 'overview', level: 3, text: 'Overview' },
      { id: 'overview-2', level: 3, text: 'Overview' },
    ]);

    const firstHeadingBlock = page.blocks.find((block) => block.type === 'heading');
    expect(firstHeadingBlock).toEqual({
      type: 'heading',
      id: 'post-v1-generations',
      level: 2,
      text: '`POST /v1/generations`',
    });

    const codeTabs = page.blocks.find((block) => block.type === 'code-tabs');
    expect(codeTabs).toEqual({
      type: 'code-tabs',
      tabs: [
        {
          label: 'cURL',
          language: 'bash',
          code: 'curl -X POST {{ORIGIN}}/v1/generations \\\n  -H "Authorization: Bearer $OPENGEN_API_KEY"',
        },
        {
          label: 'TypeScript',
          language: 'ts',
          code: "await fetch('{{ORIGIN}}/v1/generations', { method: 'POST' });",
        },
        {
          label: 'Python',
          language: 'python',
          code: 'import httpx\nhttpx.post("{{ORIGIN}}/v1/generations")',
        },
      ],
    });

    const plainCode = page.blocks.find((block) => block.type === 'code');
    expect(plainCode).toEqual({
      type: 'code',
      language: 'json',
      title: 'response.json',
      code: '{ "status": "queued" }',
    });

    const callouts = page.blocks.filter((block) => block.type === 'callout');
    expect(callouts).toEqual([
      {
        type: 'callout',
        kind: 'warning',
        title: 'Warning',
        text: 'Never blind-retry after a timeout without checking `GET /v1/generations/lookup`.',
      },
      {
        type: 'callout',
        kind: 'note',
        text: 'Plain blockquote callout stays safe.',
      },
    ]);

    const table = page.blocks.find((block) => block.type === 'table');
    expect(table).toEqual({
      type: 'table',
      headers: ['Endpoint', 'Scope', 'Notes'],
      rows: [
        ['`GET /v1/models`', 'None', 'Supports `image | video` filter & escaped | pipe'],
        ['`POST /v1/generations`', '`generate`', 'Requires `Idempotency-Key`'],
      ],
    });

    const lists = page.blocks.filter((block) => block.type === 'list');
    expect(lists).toEqual([
      { type: 'list', ordered: false, items: ['First item with continuation', 'Second item'] },
      { type: 'list', ordered: true, items: ['Step one', 'Step two'] },
    ]);

    expect(page.faqItems).toEqual([]);
  });

  it('extracts FAQ items only when schemaType is FAQPage and preserves snake_case and globs', () => {
    const faq = parseMarkdownDocument(SAMPLE_FAQ);
    expect(faq.faqItems).toEqual([
      {
        question: 'Are user generations private?',
        answer:
          'Yes. Every generation belongs strictly to its owning workspace with no public gallery and no visibility toggle.',
      },
      {
        question: 'What does submission-unknown mean?',
        answer:
          'It means the upstream request timed out before confirmation. Never submit a blind retry with a new Idempotency-Key. Reconcile via GET /v1/generations/lookup.',
      },
    ]);

    const codeHeavyFaq = parseMarkdownDocument(`---
slug: faq-code
path: /docs/faq-code
section: reference
order: 5
title: Code Heavy FAQ Regression Test Page | OpenGen
h1: Code Heavy FAQ
description: Regression test ensuring snake_case identifiers, globs, and inline code survive FAQPage extraction and heading slugification.
summary: Verifies inline code and snake_case preservation across headings and FAQ answers.
agentPrompt: Use find_models, get_model, estimate_cost, and search_docs before calling generate.
keywords: [faq, snake_case, mcp]
schemaType: FAQPage
reviewedAt: 2026-12-02
mcpTopic: mcp-cli
---

## Job \`structuredError\` taxonomy and \`OPENGEN_WEBHOOK_SIGNING_KEYS_JSON\`

Use \`purge_job_outputs\`, \`find_models\`, \`get_model\`, \`estimate_cost\`, and \`search_docs\`, plus \`resources/*\` and \`prompts/*\`, along with unquoted snake_case_id, _italic_, __bold__, and [\`POST /v1/assets\`](/docs/assets).
`);

    expect(codeHeavyFaq.headings).toEqual([
      {
        id: 'job-structurederror-taxonomy-and-opengen-webhook-signing-keys-json',
        level: 2,
        text: 'Job structuredError taxonomy and OPENGEN_WEBHOOK_SIGNING_KEYS_JSON',
      },
    ]);
    expect(codeHeavyFaq.blocks[0]).toEqual({
      type: 'heading',
      id: 'job-structurederror-taxonomy-and-opengen-webhook-signing-keys-json',
      level: 2,
      text: 'Job `structuredError` taxonomy and `OPENGEN_WEBHOOK_SIGNING_KEYS_JSON`',
    });
    expect(slugifyHeading('`OPENGEN_WEBHOOK_SIGNING_KEYS_JSON`')).toBe(
      'opengen-webhook-signing-keys-json',
    );
    expect(codeHeavyFaq.faqItems).toEqual([
      {
        question: 'Job structuredError taxonomy and OPENGEN_WEBHOOK_SIGNING_KEYS_JSON',
        answer:
          'Use purge_job_outputs, find_models, get_model, estimate_cost, and search_docs, plus resources/* and prompts/*, along with unquoted snake_case_id, italic, bold, and POST /v1/assets.',
      },
    ]);
  });

  it('configures Vary: Accept + RSC headers on negotiated HTML routes while excluding API/private/static paths', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const varyRules = rules.filter((rule) =>
      rule.headers.some(
        (header) =>
          header.key.toLowerCase() === 'vary' &&
          header.value.includes('Accept') &&
          header.value.includes('rsc'),
      ),
    );
    expect(varyRules.length).toBeGreaterThanOrEqual(9);
    const compiled = varyRules.map((rule) => pathToRegexp(rule.source));
    const matchesAny = (pathname: string) => compiled.some((re) => re.test(pathname));

    for (const negotiatedPath of [
      '/',
      '/docs',
      '/docs/quickstart',
      '/docs/api',
      '/docs/clients',
      '/docs/clients/claude-code',
      '/docs/guides/image-to-video',
      '/about',
      '/contact',
      '/openai',
      '/openai/gpt-image-2',
      '/bytedance/seedance-2.5',
      '/alibaba/wan-3.0',
    ]) {
      expect(matchesAny(negotiatedPath), `expected Vary rule to match ${negotiatedPath}`).toBe(
        true,
      );
    }

    for (const excludedPath of [
      '/docs/llms.txt',
      '/docs/quickstart.md',
      '/docs/guides/image-to-video.md',
      '/docs/clients/claude-code.md',
      '/openai/gpt-image-2.md',
      '/v1/models',
      '/v1/pricing',
      '/api/catalog',
      '/mcp',
      '/mcp/readonly',
      '/oauth/authorize',
      '/auth/login',
      '/media/v1.token.png',
      '/webhooks/stripe',
      '/.well-known/webhook-jwks.json',
      '/_next/static/chunk.js',
      '/app',
      '/app/providers',
      '/dashboard',
      '/billing',
      '/playground',
      '/llms.txt',
      '/llms-full.txt',
      '/skill.md',
      '/openapi.json',
    ]) {
      expect(matchesAny(excludedPath), `expected Vary rule NOT to match ${excludedPath}`).toBe(
        false,
      );
    }
  });

  it('keeps raw HTML tags untouched as plain text (zero HTML interpretation / XSS safety)', () => {
    const xssDoc = `${SAMPLE_DOC}

## <script>alert(1)</script>

<img src=x onerror=alert(1)> and <script>document.cookie</script>

> [!TIP]
> <svg onload=alert(1)> stays literal text.

| Field | Payload |
| --- | --- |
| raw | <iframe src="javascript:alert(1)"></iframe> |
`;
    const parsed = parseMarkdownDocument(xssDoc);
    const para = parsed.blocks.find(
      (block) => block.type === 'paragraph' && block.text.includes('<img src=x onerror=alert(1)>'),
    );
    expect(para).toBeDefined();
    expect(para?.type === 'paragraph' ? para.text : '').toBe(
      '<img src=x onerror=alert(1)> and <script>document.cookie</script>',
    );

    const tip = parsed.blocks.find((block) => block.type === 'callout' && block.kind === 'tip');
    expect(tip?.type === 'callout' ? tip.text : '').toBe(
      '<svg onload=alert(1)> stays literal text.',
    );

    const xssTable = parsed.blocks.find(
      (block) => block.type === 'table' && block.headers[0] === 'Field',
    );
    expect(xssTable?.type === 'table' ? xssTable.rows[0]?.[1] : '').toBe(
      '<iframe src="javascript:alert(1)"></iframe>',
    );
    expect(slugifyHeading('`POST /v1/assets` & Options')).toBe('post-v1-assets-options');
  });

  it('returns live sorted catalog models for all 24 operations with valid links and honest pricing', () => {
    expect(generationOperations).toHaveLength(24);
    expect(getSupportedModelsForOperation('text-to-audio').map((model) => model.modelId)).toEqual([
      'bytedance/seed-audio-1.5',
    ]);

    for (const operation of generationOperations) {
      const models = getSupportedModelsForOperation(operation);
      expect(models.length, `expected live models for ${operation}`).toBeGreaterThan(0);

      for (const item of models) {
        const series = getSeriesForModel(item.modelId);
        expect(series, `expected series for ${item.modelId}`).toBeDefined();
        const expectedBase =
          series!.modelIds.length === 1
            ? `/${series!.id}?operation=${operation}`
            : `/${series!.id}?variant=${encodeURIComponent(item.modelId)}&operation=${operation}`;
        expect(item.seriesPath).toBe(
          `${expectedBase}#variant-${item.modelId.replaceAll('/', '-')}`,
        );
        expect(item.apiDetailPath).toBe(
          `/v1/models/${item.modelId}?operation=${encodeURIComponent(operation)}`,
        );
        expect(item.routeCount).toBeGreaterThan(0);
        expect(typeof item.openWeights).toBe('boolean');
        expect(item.lowestPriceLabel).not.toMatch(/^(?:\$0(?:\.0+)?|0|free)$/i);
        expect(item.lowestPriceLabel === 'Unknown' || item.lowestPriceLabel.includes('$')).toBe(
          true,
        );
      }
    }

    expect(getSupportedModelsForOperation('image-upscale').map((m) => m.modelId)).toContain(
      'clarity/clarity-upscaler',
    );
    expect(getSupportedModelsForOperation('background-remove').map((m) => m.modelId)).toContain(
      'bria/remove-background',
    );
    expect(getSupportedModelsForOperation('text-to-speech').map((m) => m.modelId)).toEqual(
      expect.arrayContaining(['elevenlabs/eleven-v4', 'minimax/speech-02-hd']),
    );
    expect(getSupportedModelsForOperation('text-to-3d').map((m) => m.modelId)).toEqual(
      expect.arrayContaining(['tripo/tripo-h3.5', 'meshy/meshy-7.5']),
    );
    expect(getSupportedModelsForOperation('image-to-3d').map((m) => m.modelId)).toEqual(
      expect.arrayContaining(['tripo/tripo-h3.5', 'meshy/meshy-7.5']),
    );
    expect(getSupportedModelsForOperation('3d-retexture').map((m) => m.modelId)).toContain(
      'meshy/meshy-7-retexture',
    );
    expect(getSupportedModelsForOperation('3d-rig').map((m) => m.modelId)).toEqual(
      expect.arrayContaining(['meshy/meshy-rigging', 'hyper3d/rigging']),
    );
    expect(getSupportedModelsForOperation('world-session').map((m) => m.modelId)).toEqual(
      expect.arrayContaining(['google/genie-4', 'alibaba/abot-world-0']),
    );
  });

  it('reports Unknown (never $0 or free) when a catalog route has no positive published rate', () => {
    const baseModel = catalog.models.find((model) => model.id === 'openai/gpt-image-2.6-flare')!;
    const baseRoute = catalog.routes.find((route) => route.modelId === baseModel.id)!;
    const baseDeployment = catalog.deployments.find((dep) => dep.id === baseRoute.deploymentId)!;
    const baseProvider = catalog.providers.find((prov) => prov.id === baseDeployment.providerId)!;

    const unpricedCatalog: Catalog = {
      providers: [baseProvider],
      deployments: [baseDeployment],
      models: [baseModel],
      routes: [
        {
          ...baseRoute,
          rates: [],
          publishedPricing: {
            summary: 'Contact sales for enterprise tier pricing.',
            source: baseRoute.pricingSource,
            conditions: ['No numeric per-output rate published.'],
          },
          operationCapabilities: undefined,
        },
      ],
    };

    const models = getSupportedModelsForOperation('text-to-image', unpricedCatalog);
    expect(models).toHaveLength(1);
    expect(models[0]?.lowestPriceLabel).toBe('Unknown');
  });

  it('renders page Markdown with ## Agent Prompt, resolved origin, and live ## Supported Models', () => {
    const docPage = parseMarkdownDocument(SAMPLE_DOC);
    const guidePage = parseMarkdownDocument(SAMPLE_GUIDE);
    const origin = 'https://gateway.example.test/';

    const renderedDoc = renderDocPageMarkdown(docPage, origin);
    expect(renderedDoc).toContain('# Quickstart');
    expect(renderedDoc).toContain(
      '> Send your first authenticated request to https://gateway.example.test/v1/generations after inspecting schemas and estimating cost.',
    );
    expect(renderedDoc).toContain('## Agent Prompt');
    expect(renderedDoc).toContain(
      'Read https://gateway.example.test/docs/quickstart.md and call find_models first.',
    );
    expect(renderedDoc).not.toContain('{{ORIGIN}}');
    expect(renderedDoc).not.toContain('## Supported Models');

    const renderedGuide = renderDocPageMarkdown(guidePage, origin);
    expect(renderedGuide).toContain('# Image to Video');
    expect(renderedGuide).toContain('## Agent Prompt');
    expect(renderedGuide).toContain('## Supported Models');
    expect(renderedGuide).toContain(
      'https://gateway.example.test/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5&operation=image-to-video#variant-',
    );
    expect(renderedGuide).toContain('?operation=image-to-video');
    expect(renderedGuide).not.toContain('{{ORIGIN}}');

    const modelsTable = renderSupportedModelsMarkdown('text-to-speech', origin);
    expect(modelsTable).toContain('## Supported Models');
    expect(modelsTable).toContain('`minimax/speech-02-hd`');
    expect(modelsTable).toContain(
      'https://gateway.example.test/minimax/speech-02-hd?operation=text-to-speech#variant-',
    );

    const llmsIndex = renderDocsLlmsIndex(origin, [docPage, guidePage]);
    expect(llmsIndex).toContain('https://gateway.example.test/docs/quickstart.md');
    expect(llmsIndex).toContain('https://gateway.example.test/docs/guides/image-to-video.md');

    const llmsFull = renderLlmsFull(origin, [docPage, guidePage]);
    expect(llmsFull).toContain('# OpenGen Full Documentation');
    expect(llmsFull).toContain('## Agent Prompt');
    expect(llmsFull).toContain('## Supported Models');
  });

  it('scores and filters searchDocPages deterministically and builds static search entries', () => {
    const pages = [
      parseMarkdownDocument(SAMPLE_DOC),
      parseMarkdownDocument(SAMPLE_GUIDE),
      parseMarkdownDocument(SAMPLE_FAQ),
    ];

    const hit = searchDocPages({
      query: 'image-to-video firstFrame',
      publicOrigin: 'https://opengen.dev/',
      pages,
    });
    expect(hit.totalMatches).toBeGreaterThanOrEqual(1);
    expect(hit.docs[0]).toMatchObject({
      id: 'image-to-video',
      topic: 'generation',
      title: 'Image to Video',
      url: 'https://opengen.dev/docs/guides/image-to-video',
    });
    expect(hit.docs[0]?.agentPrompt).toContain(
      'https://opengen.dev/v1/models?operation=image-to-video',
    );
    expect(hit.docs[0]?.content).toContain('## Supported Models');

    const topicOnly = searchDocPages({
      query: '',
      topic: 'recovery',
      publicOrigin: 'https://opengen.dev',
      pages,
    });
    expect(topicOnly.topic).toBe('recovery');
    expect(topicOnly.docs.map((doc) => doc.id)).toEqual(['faq']);

    expect(DOC_TOPICS).toContain('mcp-cli');
    expect(DOC_TOPICS).toHaveLength(10);

    const staticEntries = buildStaticSearchEntries('https://opengen.dev');
    const modelEntries = staticEntries.filter((entry) => entry.kind === 'model');
    expect(modelEntries).toHaveLength(catalog.models.length);
    expect(staticEntries.some((entry) => entry.path === '/docs/api')).toBe(true);
    expect(staticEntries.some((entry) => entry.path === '/docs/clients')).toBe(true);
  });

  it('validates content, retired paths, migration notes, links, and 23-operation coverage in scripts/build-docs.mjs', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'opengen-docs-build-'));
    try {
      // Copy minimal metadata sources so build-docs reads real repo contracts/catalog
      await mkdir(join(tempRoot, 'packages/contracts/src'), { recursive: true });
      await mkdir(join(tempRoot, 'packages/catalog/src'), { recursive: true });
      await mkdir(join(tempRoot, 'packages/docs/src'), { recursive: true });
      await writeFile(
        join(tempRoot, 'packages/contracts/src/route-features.ts'),
        await readFile(resolve(process.cwd(), 'packages/contracts/src/route-features.ts'), 'utf8'),
      );
      await writeFile(
        join(tempRoot, 'packages/catalog/src/series-meta.ts'),
        await readFile(resolve(process.cwd(), 'packages/catalog/src/series-meta.ts'), 'utf8'),
      );
      await writeFile(
        join(tempRoot, 'packages/catalog/src/series.ts'),
        await readFile(resolve(process.cwd(), 'packages/catalog/src/series.ts'), 'utf8'),
      );

      // Empty content is allowed by default, rejected under --require-content
      const emptyCheck = await collectAndValidateDocs({ rootDir: tempRoot, requireContent: false });
      expect(emptyCheck.errors).toEqual([]);
      const requiredEmpty = await collectAndValidateDocs({
        rootDir: tempRoot,
        requireContent: true,
      });
      expect(requiredEmpty.errors.length).toBeGreaterThan(0);

      // Populate a valid doc + all 23 operation guides
      await mkdir(join(tempRoot, 'packages/docs/content/docs'), { recursive: true });
      await mkdir(join(tempRoot, 'packages/docs/content/guides'), { recursive: true });

      const makeGuide = (op: Operation, order: number) => `---
slug: ${op}
path: /docs/guides/${op}
section: guides
order: ${order}
title: ${op} Canonical Guide for OpenGen | OpenGen
h1: ${op} Guide
description: Complete canonical guide for running ${op} workloads on OpenGen with private asset uploads, cost estimation, and regional routing.
summary: Run ${op} on OpenGen via {{ORIGIN}}/v1/generations after inspecting models and estimating cost.
agentPrompt: |
  Call GET {{ORIGIN}}/v1/models?operation=${op} and estimate cost before submitting a ${op} request.
keywords: [${op}, guide]
schemaType: HowTo
supportedOperation: ${op}
reviewedAt: 2026-12-02
mcpTopic: generation
---

See [Quickstart](/docs/quickstart) and [GPT Image 2](/openai/gpt-image-2).
`;

      await writeFile(
        join(tempRoot, 'packages/docs/content/docs/quickstart.md'),
        `${SAMPLE_DOC}

## Migration from legacy endpoints

Legacy \`/v1/companies\` and \`/v1/quotes\` endpoints were removed; use \`/v1/models\` and \`/v1/pricing/estimate\`.
`,
      );
      for (const [idx, op] of generationOperations.entries()) {
        await writeFile(
          join(tempRoot, `packages/docs/content/guides/${op}.md`),
          makeGuide(op, idx + 1),
        );
      }

      const built = await buildDocs({ rootDir: tempRoot, check: false, requireContent: true });
      expect(built.count).toBe(generationOperations.length + 1);
      await expect(
        buildDocs({ rootDir: tempRoot, check: true, requireContent: true }),
      ).resolves.toMatchObject({ count: generationOperations.length + 1 });

      // Stale generated.ts fails --check
      await writeFile(join(tempRoot, 'packages/docs/src/generated.ts'), '// stale\n');
      await expect(
        buildDocs({ rootDir: tempRoot, check: true, requireContent: true }),
      ).rejects.toThrow(/stale/i);

      // Missing one of the 23 operations fails validation
      await rm(join(tempRoot, 'packages/docs/content/guides/text-to-speech.md'));
      const missingOp = await collectAndValidateDocs({ rootDir: tempRoot, requireContent: true });
      expect(
        missingOp.errors.some((e) => e.includes('Missing operation guide for "text-to-speech"')),
      ).toBe(true);

      // Retired path outside migration note, broken link, unclosed fence all caught
      await writeFile(
        join(tempRoot, 'packages/docs/content/docs/bad.md'),
        `---
slug: bad
path: /docs/bad
section: concepts
order: 99
title: Too short
h1: Bad Doc
description: Too short description.
summary: Bad doc summary.
agentPrompt: Check bad doc.
keywords: [bad]
schemaType: TechArticle
reviewedAt: 2026-12-02
mcpTopic: models
supportedOperation: []
---

Call \`POST /v1/assets/upload\` or open [broken](/docs/missing-page) or [old](/agents/claude-code).

\`\`\`bash
echo "unclosed fence
`,
      );

      const badResult = await collectAndValidateDocs({ rootDir: tempRoot, requireContent: true });
      expect(badResult.errors.some((e) => e.includes('title length'))).toBe(true);
      expect(badResult.errors.some((e) => e.includes('description length'))).toBe(true);
      expect(badResult.errors.some((e) => e.includes('supportedOperation'))).toBe(true);
      expect(badResult.errors.some((e) => e.includes('/v1/assets/upload'))).toBe(true);
      expect(badResult.errors.some((e) => e.includes('/docs/missing-page'))).toBe(true);
      expect(badResult.errors.some((e) => e.includes('/agents/claude-code'))).toBe(true);
      expect(badResult.errors.some((e) => e.includes('unclosed code fence'))).toBe(true);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});
