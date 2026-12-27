import { catalog, getModel, getModelRoutes } from '@media-router/catalog';
import { canonicalModelId, type Operation } from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import { buildModelConnectGuide } from '@media-router/docs';
import { sliceCatalogForModels } from '../../catalog-slice';

const VALID_OPERATIONS = new Set<string>(generationOperations);

const PUBLIC_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
};

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
};

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const rawModelId = searchParams.get('modelId')?.trim() ?? '';
  if (!rawModelId) {
    return Response.json(
      { error: 'Missing required modelId query parameter.' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const canonical = canonicalModelId(rawModelId);
  const model = getModel(canonical);
  if (!model) {
    return Response.json(
      { error: `Unknown model "${rawModelId}".` },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const rawOperation = searchParams.get('operation')?.trim() ?? '';
  let operation: Operation | undefined;
  if (rawOperation) {
    if (!VALID_OPERATIONS.has(rawOperation)) {
      return Response.json(
        { error: `Unknown operation "${rawOperation}".` },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    operation = rawOperation as Operation;
  }

  const routes = getModelRoutes(model.id, catalog);
  const modelCatalog = sliceCatalogForModels(catalog, [model], routes);

  try {
    const guide = buildModelConnectGuide({
      modelId: model.id,
      ...(operation ? { operation } : {}),
      origin: '{{ORIGIN}}',
      catalog: modelCatalog,
    });
    if (operation && guide.operation !== operation) {
      return Response.json(
        { error: `Model "${model.id}" does not support operation "${operation}".` },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    return Response.json({ data: guide }, { status: 200, headers: PUBLIC_CACHE_HEADERS });
  } catch {
    return Response.json(
      { error: `Unable to build connect guide for "${model.id}".` },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
}
