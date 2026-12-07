'use client';

import { useEffect, useRef, useState } from 'react';
import { getModelRoutes } from '@media-router/catalog';
import type {
  Catalog,
  GenerateInput,
  GenerationArguments,
  Job,
  Operation,
  OutputAsset,
  Route,
} from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import { eligibleReuseRoutes, initialPlaygroundRequest } from './playground-request';
import { formatRouteLabel, routeIdentity } from './route-identity';
import styles from './private-playground.module.css';

type Destination = {
  operation: Operation;
  field: 'firstFrame' | 'lastFrame' | 'sourceVideo' | 'mask' | 'references' | 'targetAudio';
  label: string;
  type: 'image' | 'video' | 'audio';
};

export type QuickChainAction = {
  id: 'edit-image' | 'animate-video' | 'upscale' | 'remove-bg' | 'extend-video' | 'edit-video';
  label: string;
  operation: Operation;
  field: 'firstFrame' | 'sourceVideo' | 'references';
  mediaType: 'image' | 'video';
  targetModelId: string;
};

export function reuseDestinations(
  modelId: string,
  routes: Route[],
  mediaType: string,
): Destination[] {
  const type = mediaType.startsWith('image/')
    ? 'image'
    : mediaType.startsWith('video/')
      ? 'video'
      : mediaType.startsWith('audio/')
        ? 'audio'
        : undefined;
  if (!type) return [];
  return [...new Set(routes.flatMap((route) => route.operations))].flatMap((operation) => {
    const definition = getGenerationDefinition(modelId, operation);
    if (!definition) return [];
    const fields = new Set([...definition.commonArguments, ...definition.modelSpecificArguments]);
    const destinations: Destination[] = [];
    if (type === 'image') {
      if (fields.has('firstFrame') && definition.capabilities.frames.first)
        destinations.push({
          operation,
          field: 'firstFrame',
          label: `${operation} · first frame`,
          type,
        });
      if (fields.has('lastFrame') && definition.capabilities.frames.last)
        destinations.push({
          operation,
          field: 'lastFrame',
          label: `${operation} · last frame`,
          type,
        });
      if (fields.has('mask'))
        destinations.push({ operation, field: 'mask', label: `${operation} · mask`, type });
    }
    if (type === 'video' && fields.has('sourceVideo'))
      destinations.push({
        operation,
        field: 'sourceVideo',
        label: `${operation} · source video`,
        type,
      });
    if (type === 'audio' && fields.has('targetAudio'))
      destinations.push({
        operation,
        field: 'targetAudio',
        label: `${operation} · target audio`,
        type,
      });
    if (fields.has('references') && definition.capabilities.references.types.includes(type))
      destinations.push({
        operation,
        field: 'references',
        label: `${operation} · ${type} reference`,
        type,
      });
    return destinations;
  });
}

function findQuickChainModel(
  catalog: Catalog,
  preferredModelId: string,
  operation: Operation,
  requiredField: 'firstFrame' | 'sourceVideo' | 'references',
  mediaType: 'image' | 'video',
  explicitDefaultModelId?: string,
): string | null {
  const supports = (modelId: string) => {
    const activeRoutes = getModelRoutes(modelId, catalog).filter(
      (route) => route.status !== 'retired' && route.operations.includes(operation),
    );
    if (!activeRoutes.length) return false;
    const def = getGenerationDefinition(modelId, operation);
    if (!def) return false;
    const fields = new Set([...def.commonArguments, ...def.modelSpecificArguments]);
    if (!fields.has(requiredField)) return false;
    if (requiredField === 'firstFrame') return def.capabilities.frames.first;
    if (requiredField === 'references')
      return def.capabilities.references.types.includes(mediaType);
    return true;
  };
  if (supports(preferredModelId)) return preferredModelId;
  if (explicitDefaultModelId && supports(explicitDefaultModelId)) return explicitDefaultModelId;
  return catalog.models.find((m) => supports(m.id))?.id ?? null;
}

export function quickChainActionsForOutput(
  outputMediaType: string,
  sourceModelId: string,
  catalog: Catalog,
): QuickChainAction[] {
  const actions: QuickChainAction[] = [];
  if (outputMediaType.startsWith('image/')) {
    const editModel = findQuickChainModel(
      catalog,
      sourceModelId,
      'image-edit',
      'references',
      'image',
    );
    if (editModel) {
      actions.push({
        id: 'edit-image',
        label: 'Edit image',
        operation: 'image-edit',
        field: 'references',
        mediaType: 'image',
        targetModelId: editModel,
      });
    }
    const videoModel = findQuickChainModel(
      catalog,
      sourceModelId,
      'image-to-video',
      'firstFrame',
      'image',
      'bytedance/seedance-2.5',
    );
    if (videoModel) {
      actions.push({
        id: 'animate-video',
        label: 'Animate to video',
        operation: 'image-to-video',
        field: 'firstFrame',
        mediaType: 'image',
        targetModelId: videoModel,
      });
    }
    const upscaleModel = findQuickChainModel(
      catalog,
      sourceModelId,
      'image-upscale',
      'references',
      'image',
      'clarity/clarity-upscaler',
    );
    if (upscaleModel) {
      actions.push({
        id: 'upscale',
        label: 'Upscale',
        operation: 'image-upscale',
        field: 'references',
        mediaType: 'image',
        targetModelId: upscaleModel,
      });
    }
    const removeBgModel = findQuickChainModel(
      catalog,
      sourceModelId,
      'background-remove',
      'references',
      'image',
      'bria/remove-background',
    );
    if (removeBgModel) {
      actions.push({
        id: 'remove-bg',
        label: 'Remove background',
        operation: 'background-remove',
        field: 'references',
        mediaType: 'image',
        targetModelId: removeBgModel,
      });
    }
  } else if (outputMediaType.startsWith('video/')) {
    const extendModel = findQuickChainModel(
      catalog,
      sourceModelId,
      'video-extend',
      'sourceVideo',
      'video',
      'bytedance/seedance-2.5',
    );
    if (extendModel) {
      actions.push({
        id: 'extend-video',
        label: 'Extend video',
        operation: 'video-extend',
        field: 'sourceVideo',
        mediaType: 'video',
        targetModelId: extendModel,
      });
    }
    const editVideoModel = findQuickChainModel(
      catalog,
      sourceModelId,
      'video-edit',
      'sourceVideo',
      'video',
      'bytedance/seedance-2.5',
    );
    if (editVideoModel) {
      actions.push({
        id: 'edit-video',
        label: 'Edit video',
        operation: 'video-edit',
        field: 'sourceVideo',
        mediaType: 'video',
        targetModelId: editVideoModel,
      });
    }
  }
  return actions;
}

export async function registerJobOutputAsOwnedAsset({
  sourceJobId,
  outputIndex,
  expectedMediaPrefix,
  recoveryNamespace,
  expectedHeaders,
  fetchFn = fetch,
}: {
  sourceJobId: string;
  outputIndex: number;
  expectedMediaPrefix: 'image/' | 'video/' | 'audio/';
  recoveryNamespace: string;
  expectedHeaders: Record<string, string>;
  fetchFn?: typeof fetch;
}): Promise<{ assetKey: string; expiresAt: string | null; mediaType: string }> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([recoveryNamespace, sourceJobId, outputIndex])),
  );
  const key = `browser-reuse-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  const response = await fetchFn('/api/assets', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key, ...expectedHeaders },
    body: JSON.stringify({ source: 'job_output', sourceJobId, outputIndex }),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(
      typeof body?.error === 'string'
        ? body.error
        : (body?.error?.message ?? 'This output is unavailable for owned input reuse.'),
    );
  }
  const asset = body.data ?? body;
  if (
    asset.state !== 'ready' ||
    typeof asset.assetKey !== 'string' ||
    !asset.assetKey ||
    asset.assetKey.length > 300 ||
    typeof asset.mediaType !== 'string' ||
    !asset.mediaType.startsWith(expectedMediaPrefix) ||
    asset.deletionPending !== false ||
    (asset.expiresAt !== null &&
      (typeof asset.expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(asset.expiresAt)) ||
        Date.parse(asset.expiresAt) <= Date.now()))
  ) {
    throw new Error(
      `Owned input is ${asset.state ?? 'unverified'}. It cannot be used until ready and unexpired.`,
    );
  }
  return {
    assetKey: asset.assetKey,
    expiresAt: asset.expiresAt ?? null,
    mediaType: asset.mediaType,
  };
}

export function buildQuickChainDraft({
  catalog,
  draft,
  action,
  assetKey,
}: {
  catalog: Catalog;
  draft: GenerateInput;
  action: QuickChainAction;
  assetKey: string;
}): GenerateInput | null {
  const model = catalog.models.find((entry) => entry.id === action.targetModelId);
  if (!model) return null;
  const routes = getModelRoutes(model.id, catalog).filter((route) => route.status !== 'retired');
  const candidates = eligibleReuseRoutes(
    model,
    routes,
    catalog.deployments,
    draft,
    action.operation,
  );
  const routePool = candidates.length
    ? candidates
    : routes.filter((route) => route.operations.includes(action.operation));
  const sameModel = model.id === draft.modelId;
  const sameOperation = sameModel && draft.operation === action.operation;
  const base = sameModel
    ? draft
    : initialPlaygroundRequest(model, routePool, undefined, action.operation);
  const { maxCostMicros: _baseMaxCost, routeId: _previousRoute, ...cleanBase } = base;
  const baseInput = sameModel
    ? { ...getGenerationDefinition(model.id, action.operation)?.defaults, ...draft.input }
    : { ...base.input };
  if (action.operation === 'background-remove') {
    delete baseInput.prompt;
  } else if (!sameModel && draft.input.prompt !== undefined) {
    baseInput.prompt = draft.input.prompt;
  }
  // Clean mutually exclusive media fields when transitioning across operation categories.
  if (action.field === 'references') {
    delete baseInput.firstFrame;
    delete baseInput.lastFrame;
    delete baseInput.sourceVideo;
    baseInput.references = [{ type: action.mediaType, asset: { assetKey } }];
  } else if (action.field === 'firstFrame') {
    delete baseInput.references;
    delete baseInput.sourceVideo;
    delete baseInput.mask;
    baseInput.firstFrame = { assetKey };
  } else if (action.field === 'sourceVideo') {
    delete baseInput.firstFrame;
    delete baseInput.lastFrame;
    delete baseInput.references;
    delete baseInput.mask;
    baseInput.sourceVideo = { assetKey };
  }
  const pinnedRoute =
    sameOperation && draft.routeId && routePool.some((route) => route.id === draft.routeId)
      ? draft.routeId
      : undefined;
  const next: GenerateInput = {
    ...cleanBase,
    modelId: model.id,
    operation: action.operation,
    input: baseInput,
    ...(pinnedRoute ? { routeId: pinnedRoute } : {}),
    billing: draft.billing ?? cleanBase.billing,
    ...(!pinnedRoute && draft.maxCostMicros !== undefined
      ? { maxCostMicros: draft.maxCostMicros }
      : {}),
    routing: { ...(draft.routing ?? cleanBase.routing), fallback: false },
  };
  if (!sameOperation) delete next.previousJobId;
  return next;
}

export function isSeedanceDraftFinalizable(job: Job): boolean {
  return (
    job.input.modelId === 'bytedance/seedance-2.5' &&
    job.input.input.draft === true &&
    job.status === 'succeeded'
  );
}

export function buildSeedanceDraftFinalizationRequest(job: Job): GenerateInput | null {
  if (!isSeedanceDraftFinalizable(job)) return null;
  const { draft: _draftFlag, ...restInput } = job.input.input;
  const operation = job.input.operation;
  const input: GenerationArguments = {
    ...restInput,
    draftJobId: job.id,
    resolution: '1080p',
    ...(job.input.input.codec ? { codec: job.input.input.codec } : {}),
  };
  if (operation === 'image-to-video') {
    delete input.references;
    delete input.sourceVideo;
    if (job.input.input.firstFrame) input.firstFrame = job.input.input.firstFrame;
    if (job.input.input.lastFrame) input.lastFrame = job.input.input.lastFrame;
  } else if (operation === 'reference-to-video') {
    delete input.firstFrame;
    delete input.lastFrame;
    delete input.sourceVideo;
    if (job.input.input.references) input.references = job.input.input.references;
  } else if (operation === 'text-to-video') {
    delete input.firstFrame;
    delete input.lastFrame;
    delete input.references;
    delete input.sourceVideo;
  }
  const { maxCostMicros: _ignoredCap, ...restRequest } = job.input;
  return {
    ...restRequest,
    modelId: 'bytedance/seedance-2.5',
    operation,
    input,
    routeId: job.routeId,
    routing: {
      ...job.input.routing,
      fallback: false,
    },
  };
}

/** Output URLs and storage keys never enter this registration request or canonical inputs. */
export function OutputReuse({
  sourceJobId,
  outputIndex,
  output,
  draft,
  catalog,
  recoveryNamespace,
  expectedHeaders,
  allowModelTransfer,
  onApply,
}: {
  sourceJobId: string;
  outputIndex: number;
  output: OutputAsset;
  draft: GenerateInput;
  catalog: Catalog;
  recoveryNamespace: string;
  expectedHeaders: Record<string, string>;
  allowModelTransfer: boolean;
  onApply: (
    request: GenerateInput,
    lineage: string,
    asset: { assetKey: string; expiresAt: string | null },
  ) => void;
}) {
  const options = catalog.models
    .filter((model) => allowModelTransfer || model.id === draft.modelId)
    .map((model) => {
      const routes = getModelRoutes(model.id, catalog).filter(
        (route) => route.status !== 'retired',
      );
      return { model, routes, destinations: reuseDestinations(model.id, routes, output.mediaType) };
    })
    .filter(({ destinations }) => destinations.length);
  const [modelId, setModelId] = useState(
    options.find(({ model }) => model.id === draft.modelId)?.model.id ?? options[0]?.model.id,
  );
  const selected = options.find(({ model }) => model.id === modelId);
  if (!selected)
    return (
      <p className={styles.scope}>
        No compatible Playground input role is available for this output type.
      </p>
    );

  return (
    <div className={styles.reuse}>
      {options.length > 1 && (
        <label>
          Destination model
          <select value={modelId} onChange={(event) => setModelId(event.target.value)}>
            {options.map(({ model }) => (
              <option key={model.id} value={model.id}>
                {model.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <ReuseAction
        key={selected.model.id}
        sourceJobId={sourceJobId}
        outputIndex={outputIndex}
        output={output}
        draft={draft}
        catalog={catalog}
        {...selected}
        recoveryNamespace={recoveryNamespace}
        expectedHeaders={expectedHeaders}
        onApply={onApply}
      />
    </div>
  );
}

function ReuseAction({
  sourceJobId,
  outputIndex,
  draft,
  catalog,
  model,
  routes,
  destinations,
  recoveryNamespace,
  expectedHeaders,
  onApply,
}: {
  sourceJobId: string;
  outputIndex: number;
  output: OutputAsset;
  draft: GenerateInput;
  catalog: Catalog;
  model: Catalog['models'][number];
  routes: Route[];
  destinations: Destination[];
  recoveryNamespace: string;
  expectedHeaders: Record<string, string>;
  onApply: (
    request: GenerateInput,
    lineage: string,
    asset: { assetKey: string; expiresAt: string | null },
  ) => void;
}) {
  const [selected, setSelected] = useState(0);
  const [selectedRoute, setSelectedRoute] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const target = destinations[selected]!;
  const sameModel = model.id === draft.modelId;
  const candidates = eligibleReuseRoutes(
    model,
    routes,
    catalog.deployments,
    draft,
    target.operation,
  );
  const routeId =
    (selectedRoute && candidates.some((route) => route.id === selectedRoute)
      ? selectedRoute
      : sameModel && candidates.some((route) => route.id === draft.routeId)
        ? draft.routeId
        : '') ?? '';
  const definition = getGenerationDefinition(model.id, target.operation)!;
  const caps = definition.capabilities.references;
  const references = sameModel ? (draft.input.references ?? []) : [];
  const full =
    target.field === 'references' &&
    (references.length >= (caps.totalMaximum ?? 50) ||
      references.filter((reference) => reference.type === target.type).length >=
        (caps.maximum[target.type] ?? 50));
  async function reuse() {
    if (full || !candidates.length) return;
    setBusy(true);
    setError('');
    try {
      const asset = await registerJobOutputAsOwnedAsset({
        sourceJobId,
        outputIndex,
        expectedMediaPrefix: `${target.type}/`,
        recoveryNamespace,
        expectedHeaders,
      });
      if (!active.current) return;
      const { routeId: previousRoute, ...base } = sameModel
        ? draft
        : initialPlaygroundRequest(model, candidates, routeId || undefined, target.operation);
      const sameOperation = sameModel && draft.operation === target.operation;
      // Preserve explicit settings in the same model; a different model starts from its own defaults.
      const input: GenerationArguments = {
        ...base.input,
        ...(!sameModel && draft.input.prompt !== undefined ? { prompt: draft.input.prompt } : {}),
      };
      const ref = { assetKey: asset.assetKey };
      if (target.field === 'references')
        input.references = [...references, { type: target.type, asset: ref }];
      else input[target.field] = ref;
      const nextRouteId = sameOperation && previousRoute ? previousRoute : routeId || undefined;
      const { maxCostMicros: _baseMaxCost, ...cleanBase } = base;
      const next: GenerateInput = {
        ...cleanBase,
        // Attaching another input cannot silently replace an existing execution pin.
        ...(nextRouteId ? { routeId: nextRouteId } : {}),
        operation: target.operation,
        input,
        billing: draft.billing,
        ...(!nextRouteId && draft.maxCostMicros !== undefined
          ? { maxCostMicros: draft.maxCostMicros }
          : {}),
        routing: { ...(draft.routing ?? base.routing), fallback: false },
      };
      if (!sameOperation) delete next.previousJobId;
      onApply(
        next,
        `Private parent job ${sourceJobId}, output ${outputIndex + 1}. Owned input ${asset.assetKey}${asset.expiresAt ? ` expires ${asset.expiresAt}` : ''}.`,
        { assetKey: asset.assetKey, expiresAt: asset.expiresAt },
      );
    } catch (cause) {
      if (active.current) setError((cause as Error).message);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <>
      <label>
        Reuse output as
        <select
          value={selected}
          disabled={busy}
          onChange={(event) => {
            setSelected(Number(event.target.value));
            setSelectedRoute(undefined);
          }}
        >
          {destinations.map((destination, index) => (
            <option value={index} key={`${destination.operation}:${destination.field}`}>
              {destination.label}
            </option>
          ))}
        </select>
      </label>
      {(!sameModel || target.operation !== draft.operation) && (
        <label>
          Destination provider route
          <select
            value={routeId}
            disabled={busy}
            onChange={(event) => setSelectedRoute(event.target.value)}
          >
            <option value="">Cheapest eligible route</option>
            {candidates.map((route) => (
              <option key={route.id} value={route.id}>
                {formatRouteLabel(routeIdentity(catalog, route, target.operation, candidates))}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        className="button button-outline"
        disabled={busy || full || !candidates.length}
        onClick={() => void reuse()}
      >
        {busy ? 'Registering owned input…' : 'Use output as input'}
      </button>
      <p className={styles.scope}>
        {!candidates.length
          ? 'No destination route satisfies the draft’s routing and fidelity requirements. Review its routing settings before reusing this output.'
          : full
            ? 'Remove a reference from the draft before adding this output.'
            : sameModel
              ? 'Attaches a private input to the draft. Review retained settings before generating.'
              : 'Starts a draft with the destination inputs, current prompt and retained routing requirements. Review settings before generating.'}
      </p>
      {error && (
        <p className="error-notice" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
