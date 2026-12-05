import {
  catalog as defaultCatalog,
  expectedRateUnitsForModality,
  getSeriesForModel,
  listRoutePricing,
  seriesHref,
} from '@media-router/catalog';
import type { Catalog, Model, Operation, Rate, RoutePricing } from '@media-router/contracts';
import { stripTrailingSlashes } from './parser';
import type { DocPage, SupportedOperationModel } from './schema';

const priceFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

function formatRateUnitShort(unit: Rate['unit']): string {
  if (unit === 'image') return 'image';
  if (unit === 'megapixel') return 'MP';
  if (unit === 'character-1k') return '1k chars';
  return 'sec';
}

function formatLowestPrice(usdMicros: number, unit: Rate['unit'], approximate: boolean): string {
  const formatted = priceFormatter.format(usdMicros / 1_000_000);
  return `${approximate ? '≈' : ''}$${formatted} / ${formatRateUnitShort(unit)}`;
}

function resolveLowestPriceLabel(model: Model, entries: readonly RoutePricing[]): string {
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  const candidates: Array<{ usdMicros: number; unit: Rate['unit']; approximate: boolean }> = [];

  for (const entry of entries) {
    for (const rate of entry.rates) {
      if (
        Number.isSafeInteger(rate.usdMicros) &&
        rate.usdMicros > 0 &&
        allowedUnits.includes(rate.unit)
      ) {
        candidates.push({
          usdMicros: rate.usdMicros,
          unit: rate.unit,
          approximate: false,
        });
      }
    }
    for (const rate of entry.publishedPricing?.outputRates ?? []) {
      if (
        Number.isSafeInteger(rate.usdMicros) &&
        rate.usdMicros > 0 &&
        allowedUnits.includes(rate.unit)
      ) {
        candidates.push({
          usdMicros: rate.usdMicros,
          unit: rate.unit,
          approximate: Boolean(rate.approximate),
        });
      }
    }
  }

  if (candidates.length === 0) return 'Unknown';

  // Never compare raw micro-USD across incompatible billing units.
  const units = new Set(candidates.map((candidate) => candidate.unit));
  const selectedUnit =
    units.size === 1
      ? candidates[0]!.unit
      : (allowedUnits.find((unit) => units.has(unit)) ?? candidates[0]!.unit);

  let best: { usdMicros: number; unit: Rate['unit']; approximate: boolean } | null = null;
  for (const candidate of candidates) {
    if (candidate.unit !== selectedUnit) continue;
    if (
      !best ||
      candidate.usdMicros < best.usdMicros ||
      (candidate.usdMicros === best.usdMicros && !candidate.approximate && best.approximate)
    ) {
      best = candidate;
    }
  }

  return best ? formatLowestPrice(best.usdMicros, best.unit, best.approximate) : 'Unknown';
}

function buildSeriesPath(modelId: string): string {
  const series = getSeriesForModel(modelId);
  if (series) {
    return `/${series.id}#variant-${modelId.replaceAll('/', '-')}`;
  }
  return seriesHref(modelId) ?? '/models';
}

function buildApiDetailPath(modelId: string, operation: Operation): string {
  const encodedModel = modelId
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/v1/models/${encodedModel}?operation=${encodeURIComponent(operation)}`;
}

export function getSupportedModelsForOperation(
  operation: Operation,
  sourceCatalog: Catalog = defaultCatalog,
): SupportedOperationModel[] {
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
  const rows: Array<{ item: SupportedOperationModel; hasLiveVerified: boolean }> = [];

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
        seriesPath: buildSeriesPath(model.id),
        apiDetailPath: buildApiDetailPath(model.id, operation),
        routeCount: entries.length,
        lowestPriceLabel: resolveLowestPriceLabel(model, entries),
        openWeights: model.openness === 'open-weights',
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
    `Live catalog variants supporting \`${operation}\` (single-source tariffs from \`@media-router/catalog\`; unknown prices stay \`Unknown\`, never \`$0\`).`,
    '',
    '| Model | Exact ID | Creator | Routes | Lowest published rate | Weights | Inspect schema |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const model of models) {
    const seriesUrl = `${base}${model.seriesPath}`;
    const weightsLabel = model.openWeights ? 'Open weights' : 'Closed';
    lines.push(
      `| [${escapeTableCell(model.name)}](${seriesUrl}) | \`${escapeTableCell(model.modelId)}\` | ${escapeTableCell(model.creator)} | ${model.routeCount} | ${escapeTableCell(model.lowestPriceLabel)} | ${weightsLabel} | \`GET ${escapeTableCell(model.apiDetailPath)}\` |`,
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
