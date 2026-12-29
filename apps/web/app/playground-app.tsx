'use client';

import { startTransition, useCallback, useMemo, useState } from 'react';
import { catalog as defaultCatalog } from '@media-router/catalog/data';
import { selectModelRoutes } from '@media-router/catalog/route-order';
import type { Catalog, Operation } from '@media-router/contracts';
import type { PlaygroundPromptPrefill } from './playground-prefill';
import type { GalleryExample } from './example-library-core';
import { Playground, type PlaygroundDraftTransfer } from './private-playground';

export function PlaygroundApp({
  catalog = defaultCatalog,
  initialModelId,
  initialSample,
  initialExampleId,
  extraExamples,
  extraExampleKeys,
  startWithExample,
  initialRouteId,
  initialOperation,
  initialRegion,
  initialWorldSessionId,
  gatewayOrigin,
}: {
  catalog?: Catalog;
  initialModelId?: string;
  initialExampleId?: string;
  extraExamples?: readonly GalleryExample[];
  extraExampleKeys?: readonly string[];
  initialSample?: PlaygroundPromptPrefill;
  startWithExample?: boolean;
  initialRouteId?: string;
  initialOperation?: Operation;
  initialRegion?: string;
  initialWorldSessionId?: string;
  gatewayOrigin: string;
}) {
  const defaultModel =
    catalog.models.find((model) => model.id === initialModelId) ??
    catalog.models.find((model) => model.id === 'openai/gpt-image-2.5-flare') ??
    catalog.models[0]!;
  const [selection, setSelection] = useState({
    modelId: defaultModel.id,
    startWithExample: Boolean(startWithExample),
    sample: initialSample,
    routeId: initialRouteId,
    operation: initialOperation,
    region: initialRegion,
    worldSessionId: initialWorldSessionId,
  });
  const [transfer, setTransfer] = useState<PlaygroundDraftTransfer>();
  const model = catalog.models.find((value) => value.id === selection.modelId)!;
  const routes = useMemo(
    () => selectModelRoutes(model.id, catalog).filter((route) => route.status !== 'retired'),
    [catalog, model.id],
  );
  const handleDraftTransferConsumed = useCallback(() => setTransfer(undefined), []);
  const handleSelectModel = useCallback((modelId: string) => {
    startTransition(() => {
      setSelection({
        startWithExample: false,
        sample: undefined,
        modelId,
        routeId: undefined,
        operation: undefined,
        region: undefined,
        worldSessionId: undefined,
      });
      setTransfer(undefined);
    });
  }, []);
  const handleModelDraft = useCallback((value: PlaygroundDraftTransfer) => {
    startTransition(() => {
      setTransfer(value);
      setSelection({
        startWithExample: false,
        sample: undefined,
        modelId: value.draft.modelId,
        operation: value.draft.operation,
        routeId: value.draft.routeId,
        region: undefined,
        worldSessionId: undefined,
      });
    });
  }, []);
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
        startWithExample={selection.startWithExample}
        routes={routes}
        initialRouteId={selection.routeId}
        initialSample={selection.sample}
        extraExamples={extraExamples}
        extraExampleKeys={extraExampleKeys}
        initialExampleId={selection.modelId === defaultModel.id ? initialExampleId : undefined}
        initialOperation={selection.operation}
        initialRegion={selection.region}
        initialWorldSessionId={selection.worldSessionId}
        transferredDraft={transfer}
        onDraftTransferConsumed={handleDraftTransferConsumed}
        onSelectModel={handleSelectModel}
        onModelDraft={handleModelDraft}
        gatewayOrigin={gatewayOrigin}
      />
    </section>
  );
}
