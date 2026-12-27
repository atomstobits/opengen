import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import { modelLifecycles } from '@media-router/contracts';

const root = resolve(import.meta.dirname, '..');

/** Where people and agents copy a model ID from. */
const sources = [
  'README.md',
  'apps/cli/README.md',
  'apps/cli/packaging/README.template.md',
  'apps/server/src',
  'apps/web/app/agentic-markdown.ts',
  'apps/web/app/docs',
  'apps/web/app/playground-app.tsx',
  'apps/web/app/playground/screen.tsx',
  'apps/web/app/setup.md',
  'apps/web/app/skills',
  'docs/AGENT-DISCOVERY.md',
  'docs/WEBHOOKS.md',
  'docs/agent',
  'examples',
  'packages/contracts/src/catalog-discovery.ts',
  'packages/docs/content',
];

/** Lines that may name a model on its way out. Nothing on them asks the reader to use it. */
const allowed: { file: RegExp; line: RegExp; reason: string }[] = [
  {
    file: /README\.md$/,
    line: /^- \*\*(Video|Image|Audio & Speech|3D|World) \(\d+ series\):\*\*/,
    reason: 'generated list of every model',
  },
  { file: /content\/guides\/.+\.md$/, line: /^\| \[/, reason: 'price table of every model' },
  {
    file: /docs\/clients\/clients\.ts$/,
    line: /bounded (live )?openai\/gpt-image-2 /,
    reason: 'dated record of a test run',
  },
  {
    file: /docs\/clients\/page\.tsx$/,
    line: /\(each <code>openai\/gpt-image-2<\/code>, 1K low quality,$/,
    reason: 'dated record of a test run',
  },
  {
    file: /content\/docs\/mcp\.md$/,
    line: /^- \*\*Live generation verified\*\* .+reviewed `20\d\d-\d\d-\d\d`/,
    reason: 'dated record of a test run',
  },
  {
    file: /skills\/example-paths\.ts$/,
    line: /^ {2}\['[^']+', '[^']+'\],$/,
    reason: 'names for examples that were made with the model',
  },
  { file: /\.md$/, line: /shuts? down|shutdown/i, reason: 'tells the reader about the shutdown' },
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const leaving = [
  // The part after the slash also finds `catalog search "gpt-image-2"` and split URL parts.
  ...Object.keys(modelLifecycles).map((id) => id.split('/')[1]!),
  ...catalog.routes
    .filter((route) => route.retirement || modelLifecycles[route.modelId])
    .map((route) => route.id),
];
const names = new RegExp(`(?<![\\w.-])(?:${leaving.map(escape).join('|')})(?![\\w-]|\\.\\d)`);

const files = sources.flatMap((source) => {
  const path = join(root, source);
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(md|mjs|tsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
});

describe('examples', () => {
  it('finds a model or route that is on its way out, and not its successors', () => {
    for (const text of ['openai/gpt-image-2', 'openai%2Fgpt-image-2', '"gpt-image-2"'])
      expect(names.test(text.replaceAll('%2F', '/')), text).toBe(true);
    expect(names.test('openai-undisclosed/openai-gpt-image-2')).toBe(true);
    expect(names.test('/openai/gpt-image-2.md')).toBe(true);
    for (const text of ['openai/gpt-image-2.5-flare', 'google/nano-banana-2-lite'])
      expect(names.test(text), text).toBe(false);
  });

  it('name no model or route that is shutting down', () => {
    const found = files.flatMap((path) => {
      const file = relative(root, path);
      return readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          names.test(line.replaceAll('%2F', '/')) &&
          !allowed.some((entry) => entry.file.test(file) && entry.line.test(line))
            ? [`${file}:${i + 1} ${line.trim().slice(0, 160)}`]
            : [],
        );
    });
    expect(found).toEqual([]);
  });
});
