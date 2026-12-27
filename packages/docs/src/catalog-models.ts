import {
  catalog as defaultCatalog,
  expectedRateUnitsForModality,
  listRoutePricing,
  seriesHref,
} from '@media-router/catalog';
import {
  displayedPrices,
  lowestPrice,
  lowestPriceTier,
} from '@media-router/catalog/displayed-price';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { lifecycleLabel } from '@media-router/contracts';
import type { Catalog, Model, Operation, Rate, Route, RoutePricing } from '@media-router/contracts';
import { stripTrailingSlashes } from './parser';
import type { DocPage, SupportedOperationModel } from './schema';

/** What a "from" price stands for. Shown wherever the Markdown pages print one. */
export const PRICE_NOTE =
  'A price marked `≈` is an estimate. For images and video it is for a short prompt and one image, or a 5-second clip. A size or quality in brackets is the one the price is for. Other ones can cost more or less.';

const priceFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

function formatRateUnitShort(unit: Rate['unit']): string {
  if (unit === 'image') return 'image';
  if (unit === 'megapixel') return 'MP';
  if (unit === 'character-1k') return '1k chars';
  if (unit === 'model') return 'model';
  if (unit === 'session-second') return 'session sec';
  return 'sec';
}

function formatLowestPrice(usdMicros: number, unit: Rate['unit'], approximate: boolean): string {
  const formatted = priceFormatter.format(usdMicros / 1_000_000);
  return `${approximate ? '≈' : ''}$${formatted} / ${formatRateUnitShort(unit)}`;
}

function resolveLowestPriceLabel(
  model: Model,
  routes: readonly Route[],
  operation: Operation,
): string {
  const prices = displayedPrices(model, withExpectedCosts(routes), operation);
  // Never compare raw micro-USD across incompatible billing units.
  const unit = expectedRateUnitsForModality(model.modality).find((allowed) =>
    prices.some((price) => price.unit === allowed),
  );
  const comparable = prices.filter((price) => price.unit === unit);
  const lowest = lowestPrice(comparable);
  if (!lowest) return 'Unknown';
  const tier = lowestPriceTier(lowest, comparable);
  // An estimate over a cent is not exact to the micro-dollar, so show four decimals.
  const usdMicros =
    lowest.approximate && lowest.usdMicros >= 10_000
      ? Math.ceil(lowest.usdMicros / 100) * 100
      : lowest.usdMicros;
  return formatLowestPrice(usdMicros, lowest.unit, lowest.approximate) + (tier ? ` (${tier})` : '');
}

function buildSeriesPath(modelId: string, operation: Operation): string {
  const path = seriesHref(modelId);
  if (!path) return '/models';
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}operation=${operation}#variant-${modelId.replaceAll('/', '-')}`;
}

function buildApiDetailPath(modelId: string, operation: Operation): string {
  const encodedModel = modelId
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/v1/models/${encodedModel}?operation=${encodeURIComponent(operation)}`;
}

/** `lifecycleLabel` is set when the maker is withdrawing the model. */
type SupportedModel = SupportedOperationModel & { lifecycleLabel?: string };

export function getSupportedModelsForOperation(
  operation: Operation,
  sourceCatalog: Catalog = defaultCatalog,
): SupportedModel[] {
  const routeEntries = listRoutePricing({ operation }, sourceCatalog).filter(
    (entry) => entry.status !== 'retired',
  );
  const byModel = new Map<string, RoutePricing[]>();
  for (const entry of routeEntries) {
    const list = byModel.get(entry.modelId);
    if (list) list.push(entry);
    else byModel.set(entry.modelId, [entry]);
  }

  const modelsById = new Map(sourceCatalog.models.map((model) => [model.id, model]));
  const routesById = new Map(sourceCatalog.routes.map((route) => [route.id, route]));
  const rows: Array<{ item: SupportedModel; hasLiveVerified: boolean }> = [];

  for (const [modelId, entries] of byModel) {
    const model = modelsById.get(modelId);
    if (!model) continue;
    rows.push({
      hasLiveVerified: entries.some((entry) => entry.status === 'live-verified'),
      item: {
        modelId: model.id,
        name: model.name,
        creator: model.creator,
        modality: model.modality,
        seriesPath: buildSeriesPath(model.id, operation),
        apiDetailPath: buildApiDetailPath(model.id, operation),
        routeCount: entries.length,
        lowestPriceLabel: resolveLowestPriceLabel(
          model,
          entries.flatMap(({ routeId }) => routesById.get(routeId) ?? []),
          operation,
        ),
        openWeights: model.openness === 'open-weights',
        ...(model.lifecycle ? { lifecycleLabel: lifecycleLabel(model.lifecycle) } : {}),
      },
    });
  }

  rows.sort(
    (a, b) =>
      Number(b.hasLiveVerified) - Number(a.hasLiveVerified) ||
      b.item.routeCount - a.item.routeCount ||
      a.item.modelId.localeCompare(b.item.modelId),
  );

  return rows.map((row) => row.item);
}

function escapeTableCell(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function cleanOrigin(origin: string): string {
  return stripTrailingSlashes(origin);
}

export function renderSupportedModelsMarkdown(
  operation: Operation,
  origin: string,
  sourceCatalog: Catalog = defaultCatalog,
): string {
  const base = cleanOrigin(origin);
  const models = getSupportedModelsForOperation(operation, sourceCatalog);
  if (models.length === 0) {
    return `## Supported Models\n\nNo catalog variants currently advertise \`${operation}\`.`;
  }

  const lines = [
    '## Supported Models',
    '',
    `Live catalog variants supporting \`${operation}\` (prices from \`@media-router/catalog\`; unknown prices stay \`Unknown\`, never \`$0\`). ${PRICE_NOTE}`,
    '',
    '| Model | Exact ID | Creator | Routes | Lowest price | Weights | Inspect schema |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const model of models) {
    const seriesUrl = `${base}${model.seriesPath}`;
    const weightsLabel = model.openWeights ? 'Open weights' : 'Closed';
    const ending = model.lifecycleLabel ? ` (${model.lifecycleLabel})` : '';
    lines.push(
      `| [${escapeTableCell(model.name)}](${seriesUrl})${ending} | \`${escapeTableCell(model.modelId)}\` | ${escapeTableCell(model.creator)} | ${model.routeCount} | ${escapeTableCell(model.lowestPriceLabel)} | ${weightsLabel} | \`GET ${escapeTableCell(model.apiDetailPath)}\` |`,
    );
  }

  return lines.join('\n');
}

function fenceTextBlock(content: string, language = 'text'): string {
  const fence = content.includes('```') ? '````' : '```';
  return `${fence}${language}\n${content}\n${fence}`;
}

export function renderDocPageMarkdown(
  page: DocPage,
  origin: string,
  sourceCatalog: Catalog = defaultCatalog,
): string {
  const base = cleanOrigin(origin);
  const resolveOrigin = (value: string) => value.replaceAll('{{ORIGIN}}', base);

  const summary = resolveOrigin(page.frontmatter.summary).replace(/\n+/g, ' ').trim();
  const agentPrompt = resolveOrigin(page.frontmatter.agentPrompt).trim();
  const body = resolveOrigin(page.bodyMarkdown).trim();

  const sections = [
    `# ${page.frontmatter.h1}`,
    '',
    `> ${summary}`,
    '',
    '## Agent Prompt',
    '',
    fenceTextBlock(agentPrompt, 'text'),
  ];

  if (body) {
    sections.push('', body);
  }

  if (page.frontmatter.supportedOperation) {
    sections.push(
      '',
      renderSupportedModelsMarkdown(page.frontmatter.supportedOperation, base, sourceCatalog),
    );
  }

  return `${sections.join('\n')}\n`;
}
