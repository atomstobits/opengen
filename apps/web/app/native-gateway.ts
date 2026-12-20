import { pricingQuerySchema } from '@media-router/contracts';
import {
  catalog,
  CatalogError,
  estimateGenerationPricing,
  estimateGenerationPricingBatch,
  generationProfiles,
  catalogSearchQuerySchema,
  resolveCatalogSearchTerm,
  modelProviders,
  modelSeries,
  getCollectionDetail,
  getModelDetail,
  getModelRoutes,
  listCollections,
  listRoutePricing,
  searchCatalog,
  withRoutePrivacyDisclosure,
} from '@media-router/catalog';
import { forward } from './proxy';
import {
  GenerationValidationError,
  generationSchema,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
} from '@media-router/contracts/generation';

import { nativeRoute, pathSegments } from './registered-http';
export { nativeRoute } from './registered-http';

const publicJson = (value: unknown, method: string, status = 200) =>
  new Response(method === 'HEAD' ? null : JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=0, s-maxage=60',
    },
  });
function hasSessionCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === 'og_session' && part.slice(eq + 1).trim().length > 0) {
      return true;
    }
  }
  return false;
}
export function localCatalog(request: Request): Response | undefined {
  const url = new URL(request.url),
    method = request.method;
  if (!['GET', 'HEAD'].includes(method)) return undefined;
  const input = pathSegments(url.pathname);
  if (!input) return undefined;
  if (url.pathname === '/v1/catalog')
    return publicJson(
      {
        ...catalog,
        models: catalog.models.map((model) => ({
          ...model,
          generationProfiles: generationProfiles(model.id),
        })),
        routes: catalog.routes.map((route) => withRoutePrivacyDisclosure(route, catalog)),
        modelProviders,
        companies: modelProviders,
        series: modelSeries,
      },
      method,
    );
  if (url.pathname === '/v1/collections')
    return publicJson({ data: listCollections(catalog) }, method);
  if (input[1] === 'collections' && input.length === 3) {
    const entry = getCollectionDetail(input[2]!, catalog);
    return entry
      ? publicJson(
          {
            ...entry,
            models: entry.models.map((model) => ({
              ...model,
              generationProfiles: generationProfiles(model.id),
            })),
          },
          method,
        )
      : publicJson(
          { error: { code: 'collection_not_found', message: 'Collection not found.' } },
          method,
          404,
        );
  }
  if (url.pathname === '/v1/models') {
    if ([...url.searchParams.keys()].length === 0) {
      return publicJson({ data: catalog.models }, method);
    }
    const parsed = catalogSearchQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (
      !parsed.success ||
      [...url.searchParams.keys()].some((key) => url.searchParams.getAll(key).length !== 1)
    ) {
      const firstIssue = !parsed.success ? parsed.error.issues[0] : undefined;
      const customMessage =
        firstIssue?.code === 'custom' && typeof firstIssue.message === 'string'
          ? firstIssue.message
          : undefined;
      return publicJson(
        {
          error: {
            code: 'invalid_input',
            message: customMessage ?? 'Request parameters do not match the documented schema.',
          },
        },
        method,
        400,
      );
    }
    const { q: _q, query: _query, expand, ...filters } = parsed.data;
    const searchTerm = resolveCatalogSearchTerm(parsed.data);
    const hasFilters =
      Boolean(searchTerm) || Object.values(filters).some((value) => value !== undefined);
    const matching = hasFilters ? searchCatalog(searchTerm, filters) : catalog.models;
    return publicJson(
      {
        data:
          expand === 'schemas'
            ? matching.map((model) => ({
                ...model,
                generationProfiles: generationProfiles(model.id),
              }))
            : matching,
      },
      method,
    );
  }
  if (input[1] === 'models' && input.length === 4) {
    const keys = [...url.searchParams.keys()];
    const operationParam = url.searchParams.get('operation');
    const parsedOperation =
      operationParam === null ? null : generationSchema.shape.operation.safeParse(operationParam);
    if (
      keys.some((key) => key !== 'operation') ||
      keys.some((key) => url.searchParams.getAll(key).length !== 1) ||
      (parsedOperation !== null && !parsedOperation.success)
    )
      return publicJson(
        {
          error: {
            code: 'invalid_input',
            message: 'Request parameters do not match the documented schema.',
          },
        },
        method,
        400,
      );
    const id = `${input[2]!}/${input[3]!}`;
    const operation = parsedOperation?.success ? parsedOperation.data : undefined;
    const detail = getModelDetail(id, operation, catalog);
    if (!detail)
      return publicJson(
        { error: { code: 'not_found', message: `Model "${id}" was not found.` } },
        method,
        404,
      );
    if (operation && !detail.model.generationProfiles.length)
      return publicJson(
        {
          error: {
            code: 'generation_schema_not_found',
            message: 'No schema is registered for this exact model and operation.',
          },
        },
        method,
        404,
      );
    return publicJson(detail, method);
  }
  if (url.pathname === '/v1/models/schema') {
    const model = generationSchema.shape.modelId.safeParse(url.searchParams.get('modelId'));
    const operation = generationSchema.shape.operation.safeParse(url.searchParams.get('operation'));
    if (
      !model.success ||
      !operation.success ||
      [...url.searchParams.keys()].some((key) => key !== 'modelId' && key !== 'operation') ||
      url.searchParams.getAll('modelId').length !== 1 ||
      url.searchParams.getAll('operation').length !== 1
    )
      return publicJson(
        {
          error: {
            code: 'invalid_input',
            message:
              'Query parameters "modelId" and "operation" are required (example: /v1/models/schema?modelId=openai/gpt-image-2&operation=text-to-image).',
          },
        },
        method,
        400,
      );
    const definition = getGenerationDefinition(model.data, operation.data);
    const inputSchema = getGenerationSchema(model.data, operation.data);
    return definition && inputSchema
      ? publicJson(
          generationProfiles(model.data).find((profile) => profile.operation === operation.data),
          method,
        )
      : publicJson(
          {
            error: {
              code: 'generation_schema_not_found',
              message: 'No schema is registered for this exact model and operation.',
            },
          },
          method,
          404,
        );
  }
  if (url.pathname === '/v1/routes') {
    const keys = [...url.searchParams.keys()];
    const modelParam = url.searchParams.get('modelId');
    const operationParam = url.searchParams.get('operation');
    const parsedOperation =
      operationParam === null ? null : generationSchema.shape.operation.safeParse(operationParam);
    if (
      keys.some((key) => key !== 'modelId' && key !== 'operation') ||
      keys.some((key) => url.searchParams.getAll(key).length !== 1) ||
      (modelParam !== null && (!modelParam.length || modelParam.length > 160)) ||
      (parsedOperation !== null && !parsedOperation.success)
    )
      return publicJson(
        {
          error: {
            code: 'invalid_input',
            message: 'Request parameters do not match the documented schema.',
          },
        },
        method,
        400,
      );
    const operation = parsedOperation?.success ? parsedOperation.data : undefined;
    const routes = modelParam ? getModelRoutes(modelParam) : catalog.routes;
    const filtered = operation
      ? routes.filter((route) => route.operations.includes(operation))
      : routes;
    return publicJson(
      {
        data: filtered.map((route) => withRoutePrivacyDisclosure(route, catalog)),
      },
      method,
    );
  }
  if (url.pathname === '/v1/pricing') {
    const parsed = pricingQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (
      !parsed.success ||
      [...url.searchParams.keys()].some((key) => url.searchParams.getAll(key).length !== 1)
    )
      return publicJson(
        {
          error: {
            code: 'invalid_input',
            message: 'Request parameters do not match the documented schema.',
          },
        },
        method,
        400,
      );
    return publicJson({ data: listRoutePricing(parsed.data, catalog) }, method);
  }
  return undefined;
}
export async function nativeGateway(request: Request): Promise<Response> {
  const url = new URL(request.url),
    route = nativeRoute(url.pathname);
  if (!route)
    return Response.json(
      { error: { code: 'not_found', message: 'Unknown registered API path.' } },
      { status: 404 },
    );
  const methods = [...route.methods, ...(route.methods.includes('GET') ? ['HEAD'] : [])];
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: { Allow: methods.join(', ') } });
  if (!methods.includes(request.method as (typeof route.methods)[number]))
    return Response.json(
      {
        error: {
          code: 'method_not_allowed',
          message: 'This method is not registered for this path.',
        },
      },
      { status: 405, headers: { Allow: methods.join(', ') } },
    );
  if (!process.env.MEDIA_ROUTER_API_URL) {
    if (
      request.method === 'POST' &&
      (url.pathname === '/v1/pricing/estimate' || url.pathname === '/v1/pricing/estimate/batch')
    ) {
      if (request.headers.has('authorization') || hasSessionCookie(request.headers.get('cookie'))) {
        return Response.json(
          {
            error: {
              code: 'gateway_unavailable',
              message: 'Authenticated pricing estimates require a configured OpenGen API backend.',
            },
          },
          { status: 503, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      try {
        const parsedBody = await request.json();
        if (url.pathname === '/v1/pricing/estimate/batch') {
          if (
            !parsedBody ||
            typeof parsedBody !== 'object' ||
            Array.isArray(parsedBody) ||
            !Array.isArray((parsedBody as { requests?: unknown }).requests) ||
            Object.keys(parsedBody as Record<string, unknown>).some((key) => key !== 'requests')
          ) {
            return publicJson(
              {
                error: {
                  code: 'invalid_input',
                  message: 'Batch estimate body must be { "requests": [...] } with 1–20 items.',
                },
              },
              'POST',
              400,
            );
          }
          return publicJson(
            estimateGenerationPricingBatch(
              (parsedBody as { requests: Parameters<typeof estimateGenerationPricingBatch>[0] })
                .requests,
              { executableRouteIds: [] },
            ),
            'POST',
          );
        }
        const input = parseGenerationRequest(parsedBody);
        return publicJson(estimateGenerationPricing(input, { executableRouteIds: [] }), 'POST');
      } catch (error) {
        if (error instanceof GenerationValidationError) {
          return publicJson(
            { error: { code: error.code, message: error.message, issues: error.issues } },
            'POST',
            400,
          );
        }
        if (error instanceof CatalogError) {
          return publicJson({ error: { code: error.code, message: error.message } }, 'POST', 400);
        }
        return publicJson(
          {
            error: {
              code: 'invalid_input',
              message: 'Request body must be valid JSON matching the generation schema.',
            },
          },
          'POST',
          400,
        );
      }
    }
    const local = localCatalog(request);
    if (local) return local;
  }
  return forward(request, route.path + url.search);
}
