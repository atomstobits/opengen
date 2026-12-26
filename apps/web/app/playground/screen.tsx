import { canonicalModelId, type Operation } from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import { resolvePriceSample } from '../home-price-data';
import { playgroundHref } from '../links';
import { notFound, permanentRedirect } from 'next/navigation';
import { selectModelRoutes } from '@media-router/catalog/route-order';
import { catalog, resolveRoute } from '@media-router/catalog';
import { collectExamples, getEditionGalleryExamples } from '../example-library';
import { PlaygroundApp } from '../playground-app';
import { Footer, SiteHeader } from '../ui';
import { siteOrigin } from '../seo';

const DEFAULT_PLAYGROUND_MODEL_ID = 'openai/gpt-image-2';
const DEFAULT_WORLD_MODEL_ID = 'google/genie-4';
const WORLD_SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Record<string, string | string[] | undefined>;
export async function PlaygroundScreen({ query }: { query: SearchParams }) {
  const {
    model: modelQuery,
    operation: operationQuery,
    region: regionQuery,
    route: routeQuery,
    sample: sampleQuery,
    example: exampleQuery,
    worldSessionId: worldSessionIdQuery,
    worldSession: worldSessionLegacyQuery,
  } = query;
  if (
    [
      modelQuery,
      operationQuery,
      regionQuery,
      routeQuery,
      sampleQuery,
      exampleQuery,
      worldSessionIdQuery,
      worldSessionLegacyQuery,
    ].some(Array.isArray)
  )
    notFound();
  const rawWorldSessionId =
    typeof worldSessionIdQuery === 'string'
      ? worldSessionIdQuery
      : typeof worldSessionLegacyQuery === 'string'
        ? worldSessionLegacyQuery
        : undefined;
  if (rawWorldSessionId !== undefined && !WORLD_SESSION_ID_RE.test(rawWorldSessionId)) notFound();
  const resolvedRoute = typeof routeQuery === 'string' ? resolveRoute(routeQuery) : undefined;
  const route =
    resolvedRoute && resolvedRoute.route.status !== 'retired' ? resolvedRoute.route : undefined;
  if (routeQuery !== undefined && !route) notFound();
  const modelId = typeof modelQuery === 'string' ? canonicalModelId(modelQuery) : route?.modelId;
  if (modelId !== undefined && !catalog.models.some((model) => model.id === modelId)) notFound();
  if (route && route.modelId !== modelId) notFound();
  const operation = operationQuery as Operation | undefined;
  if (operation && !generationOperations.includes(operation)) notFound();
  if (
    resolvedRoute?.alias?.operation &&
    operation !== undefined &&
    operation !== resolvedRoute.alias.operation
  )
    notFound();
  const effectiveOperation = operation ?? resolvedRoute?.alias?.operation;
  const region = typeof regionQuery === 'string' ? regionQuery : undefined;
  const routes = route
    ? [route]
    : catalog.routes.filter(
        (item) =>
          item.modelId === (modelId ?? DEFAULT_PLAYGROUND_MODEL_ID) && item.status !== 'retired',
      );
  if (effectiveOperation !== undefined || regionQuery !== undefined) {
    if (
      !routes.some(
        (item) =>
          (effectiveOperation === undefined || item.operations.includes(effectiveOperation)) &&
          (region === undefined ||
            catalog.deployments.some(
              (deployment) =>
                deployment.id === item.deploymentId && deployment.endpointRegion === region,
            )),
      )
    )
      notFound();
  }
  const fresh = !modelId && !route && !operation && !region && !rawWorldSessionId;
  const initialModelId = fresh
    ? 'kling/kling-image-4.0'
    : (modelId ?? (rawWorldSessionId ? DEFAULT_WORLD_MODEL_ID : DEFAULT_PLAYGROUND_MODEL_ID));
  const initialOperation = effectiveOperation ?? (rawWorldSessionId ? 'world-session' : undefined);
  const initialTask =
    initialOperation ??
    route?.operations[0] ??
    (fresh
      ? 'text-to-image'
      : selectModelRoutes(initialModelId, catalog).find((r) => r.status !== 'retired')
          ?.operations[0]);
  const extraExamples = await getEditionGalleryExamples();
  const example =
    typeof exampleQuery === 'string' && !sampleQuery
      ? collectExamples(catalog, extraExamples).find(
          (item) =>
            item.id === exampleQuery &&
            item.modelId === modelId &&
            item.operation === effectiveOperation,
        )
      : undefined;
  if (exampleQuery !== undefined && !example) notFound();
  const sample =
    typeof sampleQuery === 'string' && modelId && route && effectiveOperation
      ? resolvePriceSample(modelId, effectiveOperation, route.id, sampleQuery)
      : undefined;
  if (sampleQuery !== undefined && !sample) notFound();
  if (
    (typeof modelQuery === 'string' && modelQuery !== modelId) ||
    (typeof routeQuery === 'string' && route && routeQuery !== route.id)
  )
    permanentRedirect(
      playgroundHref(modelId, route?.id, effectiveOperation, region) +
        (typeof sampleQuery === 'string' ? '&sample=' + encodeURIComponent(sampleQuery) : '') +
        (example ? '&example=' + encodeURIComponent(example.id) : ''),
    );
  return (
    <>
      <SiteHeader active="playground" />
      <main className="playground-page page-width">
        <PlaygroundApp
          extraExamples={extraExamples?.filter((item) => item.operation === initialTask)}
          initialExampleId={example?.id}
          initialSample={
            example?.prompt || example?.script
              ? {
                  modelId: example.modelId,
                  operation: example.operation,
                  prompt: example.prompt ?? '',
                  ...(example.prompt ? {} : { script: example.script }),
                }
              : sample
          }
          startWithExample={fresh}
          initialModelId={initialModelId}
          initialRouteId={route?.id}
          initialOperation={initialOperation}
          initialRegion={route ? undefined : region}
          initialWorldSessionId={rawWorldSessionId}
          gatewayOrigin={siteOrigin()}
        />
      </main>
      <Footer />
    </>
  );
}
