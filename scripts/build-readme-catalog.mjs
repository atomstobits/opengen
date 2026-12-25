import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const CANONICAL_ORIGIN = 'https://opengen.dev';

export const SUPPORTED_MODELS_START = '<!-- BEGIN:SUPPORTED_MODELS -->';
export const SUPPORTED_MODELS_END = '<!-- END:SUPPORTED_MODELS -->';
export const CONNECT_START = '<!-- BEGIN:CONNECT -->';
export const CONNECT_END = '<!-- END:CONNECT -->';
export const README_TARGETS = ['README.md', 'apps/cli/README.md'];

const MODALITY_GROUPS = [
  { modality: 'video', label: 'Video' },
  { modality: 'image', label: 'Image' },
  { modality: 'audio', label: 'Audio & Speech' },
  { modality: '3d', label: '3D' },
  { modality: 'world', label: 'Interactive Worlds' },
];

export async function loadLiveCatalog(rootDir = defaultRoot) {
  const result = await build({
    stdin: {
      contents: `
        export { catalog } from './packages/catalog/src/data.ts';
        export { modelSeries } from './packages/catalog/src/series-meta.ts';
        export { connectActions } from './apps/web/app/docs/clients/connect-actions.ts';
      `,
      resolveDir: rootDir,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  });

  const mod = { exports: {} };
  const requireFromRoot = createRequire(resolve(rootDir, 'package.json'));
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    requireFromRoot,
    mod,
    mod.exports,
  );
  return mod.exports;
}

export function renderSupportedModelsMarkdown(
  seriesList,
  catalogModels,
  origin = CANONICAL_ORIGIN,
) {
  const baseOrigin = origin.replace(/\/$/, '');
  const modelById = new Map(catalogModels.map((model) => [model.id, model]));
  const buckets = new Map(MODALITY_GROUPS.map(({ modality }) => [modality, []]));

  for (const series of seriesList) {
    const firstModel = series.modelIds.map((id) => modelById.get(id)).find(Boolean);
    if (!firstModel || !buckets.has(firstModel.modality)) {
      throw new Error(`Unable to determine catalog modality for series "${series.id}".`);
    }
    buckets.get(firstModel.modality).push(series);
  }

  const lines = MODALITY_GROUPS.map(({ modality, label }) => {
    const items = buckets.get(modality) ?? [];
    const links = items.map((series) => `[${series.name}](${baseOrigin}/${series.id})`).join(' · ');
    return `- **${label} (${items.length} series):** ${links}`;
  });

  return [SUPPORTED_MODELS_START, '', ...lines, '', SUPPORTED_MODELS_END].join('\n');
}

/**
 * How to add OpenGen to each assistant, from the same list the connect page uses. GitHub removes
 * links that open an app directly, so those assistants are named and sent to the connect page.
 */
export function renderConnectMarkdown(actions) {
  const oneClick = actions.filter(
    (action) => action.link?.adds && action.link.href.startsWith('https://'),
  );
  const commands = actions.filter(
    (action) => action.place === 'terminal' && action.name !== 'OpenGen CLI',
  );
  // Instinct has no documented way to connect yet.
  const onThePage = actions.filter(
    (action) => action.place === 'app' && !oneClick.includes(action) && action.name !== 'Instinct',
  );
  return [
    CONNECT_START,
    '',
    oneClick.map(({ link }) => `**[${link.label}](${link.href})**`).join(' · '),
    '',
    `[Buttons and steps](${CANONICAL_ORIGIN}/docs/clients) for ${onThePage.map(({ name }) => name).join(', ')} and any other app that takes an MCP address.`,
    '',
    'In a terminal:',
    '',
    '```sh',
    commands.map(({ name, copy }) => `# ${name}\n${copy.text}`).join('\n\n'),
    '```',
    '',
    CONNECT_END,
  ].join('\n');
}

export function replaceSupportedModelsBlock(source, renderedBlock, fileLabel = 'README.md') {
  return replaceBlock(
    source,
    renderedBlock,
    fileLabel,
    SUPPORTED_MODELS_START,
    SUPPORTED_MODELS_END,
  );
}

function replaceBlock(source, renderedBlock, fileLabel, start, end) {
  const normalized = source.replace(/\r\n?/g, '\n');
  const startIdx = normalized.indexOf(start);
  const endIdx = normalized.indexOf(end);

  if (startIdx === -1 || endIdx === -1) {
    throw new Error(`${fileLabel}: missing ${start} / ${end} markers.`);
  }
  if (endIdx < startIdx) {
    throw new Error(`${fileLabel}: ${end} appears before ${start}.`);
  }
  if (normalized.indexOf(start, startIdx + start.length) !== -1) {
    throw new Error(`${fileLabel}: duplicate ${start} marker.`);
  }
  if (normalized.indexOf(end, endIdx + end.length) !== -1) {
    throw new Error(`${fileLabel}: duplicate ${end} marker.`);
  }

  return normalized.slice(0, startIdx) + renderedBlock + normalized.slice(endIdx + end.length);
}

export async function syncReadmeCatalog({
  rootDir = defaultRoot,
  check = false,
  targets = README_TARGETS,
} = {}) {
  const { catalog, modelSeries, connectActions } = await loadLiveCatalog(rootDir);
  const renderedBlock = renderSupportedModelsMarkdown(modelSeries, catalog.models);
  const connectBlock = renderConnectMarkdown(connectActions(CANONICAL_ORIGIN));
  const stale = [];
  const updated = [];

  for (const relativeTarget of targets) {
    const targetPath = resolve(rootDir, relativeTarget);
    const actual = (await readFile(targetPath, 'utf8')).replace(/\r\n?/g, '\n');
    let expected = replaceSupportedModelsBlock(actual, renderedBlock, relativeTarget);
    if (relativeTarget === 'README.md' || expected.includes(CONNECT_START))
      expected = replaceBlock(expected, connectBlock, relativeTarget, CONNECT_START, CONNECT_END);
    if (actual !== expected) {
      if (check) {
        stale.push(relativeTarget);
      } else {
        await writeFile(targetPath, expected, 'utf8');
        updated.push(relativeTarget);
      }
    }
  }

  if (check && stale.length > 0) {
    throw new Error(
      `Supported model links are stale in: ${stale.join(', ')} (or its connect commands are). Run "node scripts/build-readme-catalog.mjs" to update.`,
    );
  }

  return {
    checked: [...targets],
    updated,
    seriesCount: modelSeries.length,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.some((arg) => arg !== '--check')) {
      throw new Error('Use node scripts/build-readme-catalog.mjs [--check].');
    }
    const check = args.includes('--check');
    const result = await syncReadmeCatalog({ check });
    if (check) {
      console.log(
        `README supported model links are current (${result.seriesCount} live series across ${result.checked.join(', ')}).`,
      );
    } else if (result.updated.length > 0) {
      console.log(
        `Synced ${result.seriesCount} live series links into: ${result.updated.join(', ')}.`,
      );
    } else {
      console.log(
        `README supported model links already current (${result.seriesCount} live series).`,
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
