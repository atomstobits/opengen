'use client';

import { useMemo, useState } from 'react';
import { catalog as defaultCatalog } from '@media-router/catalog/data';
import { selectModelRoutes } from '@media-router/catalog/route-order';
import type { Catalog, Operation } from '@media-router/contracts';
import { Playground, type PlaygroundDraftTransfer } from './private-playground';

export function PlaygroundApp({
  catalog = defaultCatalog,
  initialModelId,
  initialRouteId,
  initialOperation,
  initialRegion,
  gatewayOrigin,
}: {
  catalog?: Catalog;
  initialModelId?: string;
  initialRouteId?: string;
  initialOperation?: Operation;
  initialRegion?: string;
  gatewayOrigin: string;
}) {
  const defaultModel =
    catalog.models.find((model) => model.id === initialModelId) ??
    catalog.models.find((model) => model.id === 'openai/gpt-image-2') ??
    catalog.models[0]!;
  const [selection, setSelection] = useState({
    modelId: defaultModel.id,
    routeId: initialRouteId,
    operation: initialOperation,
    region: initialRegion,
  });
  const [transfer, setTransfer] = useState<PlaygroundDraftTransfer>();
  const model = catalog.models.find((value) => value.id === selection.modelId)!;
  const routes = useMemo(
    () => selectModelRoutes(model.id, catalog).filter((route) => route.status !== 'retired'),
    [catalog, model.id],
  );
  return (
    <section
      className="standalone-playground"
      data-media={model.modality}
      aria-label="Generation workspace"
    >
      <Playground
        key={model.id}
        catalog={catalog}
        model={model}
        routes={routes}
        initialRouteId={selection.routeId}
        initialOperation={selection.operation}
        initialRegion={selection.region}
        transferredDraft={transfer}
        onDraftTransferConsumed={() => setTransfer(undefined)}
        onSelectModel={(modelId) => {
          setSelection({
            modelId,
            routeId: undefined,
            operation: undefined,
            region: undefined,
          });
          setTransfer(undefined);
        }}
        onModelDraft={(value) => {
          setTransfer(value);
          setSelection({
            modelId: value.draft.modelId,
            operation: value.draft.operation,
            routeId: value.draft.routeId,
            region: undefined,
          });
        }}
        gatewayOrigin={gatewayOrigin}
      />
    </section>
  );
}
