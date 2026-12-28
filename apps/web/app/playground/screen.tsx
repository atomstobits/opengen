import type { ReactNode } from 'react';
import {
  canonicalModelId,
  isRetired,
  routeRetirementNotice,
  type Model,
  type Operation,
  type RouteRetirement,
} from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import { resolvePriceSample } from '../home-price-data';
import { playgroundHref } from '../links';
import { notFound, permanentRedirect } from 'next/navigation';
import { selectModelRoutes } from '@media-router/catalog/route-order';
import { catalog, getModel, resolveRoute, seriesHref } from '@media-router/catalog';
import { LifecycleNotice } from '../audio-capabilities';
import styles from '../audio-capabilities.module.css';
import { collectExamples, getEditionGalleryExamples } from '../example-library';
import { replacementLinks } from '../model-replacements';
import { PlaygroundApp } from '../playground-app';
import { Footer, SiteHeader } from '../ui';
import { siteOrigin } from '../seo';

const DEFAULT_PLAYGROUND_MODEL_ID = 'openai/gpt-image-2.5-flare';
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
  const route = resolvedRoute?.route;
  if (routeQuery !== undefined && !route) notFound();
  const modelId = typeof modelQuery === 'string' ? canonicalModelId(modelQuery) : route?.modelId;
  const model = modelId === undefined ? undefined : getModel(modelId);
  if (modelId !== undefined && !model) notFound();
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
  // Saved links to a model or route that has closed say what to use instead.
  if (model && isRetired(model)) return <RetiredModel model={model} />;
  const matching = (
    route
      ? [route]
      : catalog.routes.filter((item) => item.modelId === (modelId ?? DEFAULT_PLAYGROUND_MODEL_ID))
  ).filter(
    (item) =>
      (effectiveOperation === undefined || item.operations.includes(effectiveOperation)) &&
      (region === undefined ||
        catalog.deployments.some(
          (deployment) =>
            deployment.id === item.deploymentId && deployment.endpointRegion === region,
        )),
  );
  if (!matching.some((item) => item.status !== 'retired')) {
    const retirement = matching.find((item) => item.retirement)?.retirement;
    if (model && retirement) return <ClosedRoute model={model} retirement={retirement} />;
    if (route || effectiveOperation !== undefined || regionQuery !== undefined) notFound();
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
  const extraExampleKeys = extraExamples
    ? [...new Set(extraExamples.map((item) => `${item.modelId}:${item.operation}`))]
    : undefined;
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
          key={[
            initialModelId,
            initialOperation ?? '',
            route?.id ?? '',
            route ? '' : (region ?? ''),
            example?.id ?? '',
            sample ? `${sample.modelId}:${sample.operation}` : '',
            rawWorldSessionId ?? '',
          ].join('|')}
          extraExamples={extraExamples?.filter((item) => item.operation === initialTask)}
          extraExampleKeys={extraExampleKeys}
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

function ClosedPage({
  title,
  model,
  children,
}: {
  title: string;
  model: Model;
  children: ReactNode;
}) {
  return (
    <>
      <SiteHeader active="playground" />
      <main className="playground-page page-width">
        <div className={styles.closed}>
          <h1>{title}</h1>
          {children}
          <p>
            <a href="/playground">Open the Playground</a>
            {' · '}
            <a href={seriesHref(model.id)}>About {model.name}</a>
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}

function RetiredModel({ model }: { model: Model }) {
  return (
    <ClosedPage title={`${model.name} is retired`} model={model}>
      <LifecycleNotice model={model} replacements={replacementLinks(model, 'playground')} />
    </ClosedPage>
  );
}

function ClosedRoute({ model, retirement }: { model: Model; retirement: RouteRetirement }) {
  const open = catalog.routes.some((r) => r.modelId === model.id && r.status !== 'retired');
  return (
    <ClosedPage title={`This ${model.name} route is closed`} model={model}>
      <div className={styles.notice} role="note">
        {routeRetirementNotice(retirement)}
        {open && (
          <>
            {' '}
            <a href={playgroundHref(model.id)}>Open {model.name} with another provider</a>
          </>
        )}
      </div>
    </ClosedPage>
  );
}
