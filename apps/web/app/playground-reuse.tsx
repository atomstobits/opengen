'use client';

import { useEffect, useRef, useState } from 'react';
import { getModelRoutes } from '@media-router/catalog';
import {
  resolveCatalogRoute,
  type Catalog,
  type GenerateInput,
  type GenerationArguments,
  type Job,
  type Operation,
  type OutputAsset,
  type Route,
} from '@media-router/contracts';
import {
  generationRequestDefaults,
  getGenerationDefinition,
  getGenerationSchema,
  validateGenerationInput,
} from '@media-router/contracts/generation';
import { eligibleReuseRoutes, initialPlaygroundRequest } from './playground-request';
import { formatRouteLabel, isDisclosedRegion, routeIdentity } from './route-identity';
import { pageError, RequestError } from './sign-in-expired';
import styles from './private-playground.module.css';

type Destination = {
  operation: Operation;
  field:
    | 'firstFrame'
    | 'lastFrame'
    | 'sourceVideo'
    | 'sourceMesh'
    | 'mask'
    | 'references'
    | 'targetAudio';
  label: string;
  type: 'image' | 'video' | 'audio' | 'mesh';
};

export type QuickChainAction = {
  id:
    | 'edit-image'
    | 'animate-video'
    | 'image-to-3d'
    | 'upscale'
    | 'remove-bg'
    | 'extend-video'
    | 'edit-video'
    | 'retexture-3d'
    | 'rig-3d';
  label: string;
  operation: Operation;
  field: 'firstFrame' | 'sourceVideo' | 'sourceMesh' | 'references';
  mediaType: 'image' | 'video' | 'mesh';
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
        : mediaType === 'model/gltf-binary'
          ? 'mesh'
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
    if (type === 'mesh' && fields.has('sourceMesh'))
      destinations.push({
        operation,
        field: 'sourceMesh',
        label: `${operation} · source .glb mesh`,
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
  requiredField: 'firstFrame' | 'sourceVideo' | 'sourceMesh' | 'references',
  mediaType: 'image' | 'video' | 'mesh',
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
    const imageTo3dModel = findQuickChainModel(
      catalog,
      sourceModelId,
      'image-to-3d',
      'references',
      'image',
      'tripo/tripo-h3.5',
    );
    if (imageTo3dModel) {
      actions.push({
        id: 'image-to-3d',
        label: 'Convert to 3D',
        operation: 'image-to-3d',
        field: 'references',
        mediaType: 'image',
        targetModelId: imageTo3dModel,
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
  } else if (outputMediaType === 'model/gltf-binary') {
    const retextureModel = findQuickChainModel(
      catalog,
      sourceModelId,
      '3d-retexture',
      'sourceMesh',
      'mesh',
      'meshy/meshy-7-retexture',
    );
    if (retextureModel) {
      actions.push({
        id: 'retexture-3d',
        label: 'Retexture 3D',
        operation: '3d-retexture',
        field: 'sourceMesh',
        mediaType: 'mesh',
        targetModelId: retextureModel,
      });
    }
    const rigModel = findQuickChainModel(
      catalog,
      sourceModelId,
      '3d-rig',
      'sourceMesh',
      'mesh',
      'meshy/meshy-rigging',
    );
    if (rigModel) {
      actions.push({
        id: 'rig-3d',
        label: 'Auto-rig 3D',
        operation: '3d-rig',
        field: 'sourceMesh',
        mediaType: 'mesh',
        targetModelId: rigModel,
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
  expectedMediaPrefix: 'image/' | 'video/' | 'audio/' | 'model/gltf-binary';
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
      pageError(
        response,
        typeof body?.error === 'string'
          ? body.error
          : (body?.error?.message ?? 'This output is unavailable for owned input reuse.'),
      ),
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

export const normalizePayMode = (mode: GenerateInput['billing']): GenerateInput['billing'] =>
  mode === 'byok' ? 'byok' : mode === 'managed' ? 'managed' : undefined;

export function describeRoutingRestrictions(routing?: GenerateInput['routing']): string {
  if (!routing) return 'routing filters';
  const parts: string[] = [];
  if (routing.modelIds?.length) parts.push(`models (${routing.modelIds.join(', ')})`);
  if (routing.providerIds?.length) parts.push(`providers (${routing.providerIds.join(', ')})`);
  if (routing.deploymentIds?.length)
    parts.push(`deployments (${routing.deploymentIds.join(', ')})`);
  for (const [label, values] of [
    ['endpoint regions', routing.endpointRegions],
    ['processing regions', routing.processingRegions],
    ['processing scopes', routing.processingScopes],
  ] as const) {
    const visible = values?.filter(isDisclosedRegion);
    if (visible?.length) parts.push(`${label} (${visible.join(', ')})`);
  }
  if (routing.authorOnly) parts.push('official providers only');
  if (routing.fidelity === 'native') parts.push('native fidelity only');
  return parts.length ? parts.join(', ') : 'routing filters';
}

const CROSS_OPERATION_RESET_KEYS = new Set<string>([
  'firstFrame',
  'lastFrame',
  'sourceVideo',
  'sourceMesh',
  'references',
  'mask',
  'targetAudio',
  'keyframes',
  'shots',
  'draft',
  'draftJobId',
]);

function normalizeInputForDestinationOperation({
  modelId,
  operation,
  sourceInput,
  sameOperation,
  attach,
}: {
  modelId: string;
  operation: Operation;
  sourceInput: GenerationArguments;
  sameOperation: boolean;
  attach: (input: GenerationArguments) => void;
}): GenerationArguments {
  const definition = getGenerationDefinition(modelId, operation);
  if (!definition) {
    const fallback: GenerationArguments = { ...sourceInput };
    attach(fallback);
    return fallback;
  }

  const allowed = new Set<string>([
    ...definition.commonArguments,
    ...definition.modelSpecificArguments,
  ]);
  const schema = getGenerationSchema(modelId, operation);
  const schemaProps =
    schema && typeof schema === 'object' && 'properties' in schema && schema.properties
      ? (schema.properties as Record<string, { enum?: unknown[] }>)
      : {};

  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(sourceInput)) {
    if (value === undefined || !allowed.has(key)) continue;
    if (!sameOperation && CROSS_OPERATION_RESET_KEYS.has(key)) continue;

    if (key === 'resolution') {
      if (!definition.capabilities.resolutions.includes(String(value))) continue;
    } else if (key === 'aspectRatio') {
      if (
        (!sameOperation && definition.defaults.aspectRatio === 'source') ||
        ((operation === 'text-to-image' || operation === 'text-to-video') && value === 'source') ||
        !definition.capabilities.aspectRatios.includes(String(value))
      ) {
        continue;
      }
    } else if (key === 'duration') {
      const durCaps = definition.capabilities.duration;
      if (!durCaps) continue;
      if (value === 'auto') {
        if (!durCaps.auto) continue;
      } else if (
        typeof value !== 'number' ||
        value < durCaps.minimum ||
        value > durCaps.maximum ||
        (durCaps.integer && !Number.isInteger(value))
      ) {
        continue;
      }
    } else if (key === 'audio') {
      if (
        definition.capabilities.audio === 'unsupported' ||
        definition.capabilities.audio === 'unverified' ||
        (value === false && definition.capabilities.audio === 'always-on')
      ) {
        continue;
      }
    } else if (key === 'quality') {
      if (
        definition.capabilities.quality &&
        !definition.capabilities.quality.includes(String(value))
      ) {
        continue;
      }
    } else if (key === 'count') {
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > definition.capabilities.countMaximum
      ) {
        continue;
      }
    } else {
      const enumValues = schemaProps[key]?.enum;
      if (Array.isArray(enumValues) && !enumValues.includes(value)) continue;
    }

    filtered[key] = structuredClone(value);
  }

  const next: GenerationArguments = {
    ...generationRequestDefaults(definition),
    ...(filtered as GenerationArguments),
  };

  if (next.size !== undefined) {
    delete next.resolution;
    delete next.aspectRatio;
  }

  if (operation === 'background-remove') {
    delete next.prompt;
  }

  attach(next);

  // Reconcile model- and operation-specific cross-field constraints (e.g. Omni 1.2 video-extend
  // 10s duration ceiling, xAI reference-to-video 720p cap, or xAI video-edit resolution omission).
  const protectedFields = new Set([
    'prompt',
    'references',
    'firstFrame',
    'lastFrame',
    'sourceVideo',
    'mask',
    'targetAudio',
  ]);
  for (let pass = 0; pass < 2; pass += 1) {
    const issues = validateGenerationInput({ modelId, operation, input: next });
    const record = next as Record<string, unknown>;
    const defaultsRecord = definition.defaults as Record<string, unknown>;
    let mutated = false;
    for (const entry of issues) {
      if (!entry.field.startsWith('input.')) continue;
      const key = entry.field.slice('input.'.length).split('.')[0]!;
      if (protectedFields.has(key) || !(key in record)) continue;
      const defaultVal = defaultsRecord[key];
      if (defaultVal !== undefined && record[key] !== defaultVal) {
        record[key] = structuredClone(defaultVal);
      } else {
        delete record[key];
      }
      if (key === 'size') {
        if (defaultsRecord.resolution !== undefined) {
          record.resolution = structuredClone(defaultsRecord.resolution);
        }
        if (defaultsRecord.aspectRatio !== undefined) {
          record.aspectRatio = structuredClone(defaultsRecord.aspectRatio);
        }
      }
      mutated = true;
    }
    if (!mutated) break;
  }

  return next;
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
  if (!candidates.length) return null;
  const routePool = candidates;
  const sameModel = model.id === draft.modelId;
  const sameOperation = sameModel && draft.operation === action.operation;
  const base = sameModel
    ? draft
    : initialPlaygroundRequest(model, routePool, undefined, action.operation);
  const { maxCostMicros: _baseMaxCost, routeId: _previousRoute, ...cleanBase } = base;
  const attachMedia = (targetInput: GenerationArguments) => {
    if (action.field === 'references') {
      delete targetInput.firstFrame;
      delete targetInput.lastFrame;
      delete targetInput.sourceVideo;
      targetInput.references = [{ type: action.mediaType, asset: { assetKey } }];
    } else if (action.field === 'firstFrame') {
      delete targetInput.references;
      delete targetInput.sourceVideo;
      delete targetInput.mask;
      targetInput.firstFrame = { assetKey };
    } else if (action.field === 'sourceVideo') {
      delete targetInput.firstFrame;
      delete targetInput.lastFrame;
      delete targetInput.references;
      delete targetInput.mask;
      targetInput.sourceVideo = { assetKey };
    } else if (action.field === 'sourceMesh') {
      delete targetInput.firstFrame;
      delete targetInput.lastFrame;
      delete targetInput.sourceVideo;
      delete targetInput.references;
      delete targetInput.mask;
      targetInput.sourceMesh = { assetKey };
    }
  };
  let baseInput: GenerationArguments;
  if (sameModel) {
    baseInput = normalizeInputForDestinationOperation({
      modelId: model.id,
      operation: action.operation,
      sourceInput: draft.input,
      sameOperation,
      attach: attachMedia,
    });
  } else {
    baseInput = { ...base.input };
    const destDef = getGenerationDefinition(model.id, action.operation);
    const supportsPrompt = destDef
      ? destDef.commonArguments.includes('prompt') ||
        destDef.modelSpecificArguments.includes('prompt')
      : true;
    if (
      !supportsPrompt ||
      action.operation === 'background-remove' ||
      action.operation === '3d-rig'
    ) {
      delete baseInput.prompt;
    } else if (draft.input.prompt !== undefined) {
      baseInput.prompt = draft.input.prompt;
    }
    attachMedia(baseInput);
  }
  const pinnedRoute =
    sameOperation && draft.routeId && routePool.some((route) => route.id === draft.routeId)
      ? draft.routeId
      : undefined;
  const payMode = normalizePayMode(draft.billing) ?? normalizePayMode(cleanBase.billing);
  const next: GenerateInput = {
    ...cleanBase,
    modelId: model.id,
    operation: action.operation,
    input: baseInput,
    ...(pinnedRoute ? { routeId: pinnedRoute } : {}),
    ...(payMode ? { billing: payMode } : {}),
    ...(!pinnedRoute && draft.maxCostMicros !== undefined
      ? { maxCostMicros: draft.maxCostMicros }
      : {}),
    routing: { ...(draft.routing ?? cleanBase.routing), fallback: false },
  };
  if (!sameOperation) delete next.previousJobId;
  return next;
}

export function buildExtractedFrameDraft({
  catalog,
  draft,
  currentModelId,
  extractedAssetKey,
}: {
  catalog: Catalog;
  draft: GenerateInput;
  currentModelId: string;
  extractedAssetKey: string;
}): GenerateInput | null {
  const currentRoutes = getModelRoutes(currentModelId, catalog).filter(
    (route) => route.status !== 'retired',
  );
  const currentSupportsI2v = currentRoutes.some((route) =>
    route.operations.includes('image-to-video'),
  );
  const targetModelId = currentSupportsI2v
    ? currentModelId
    : (catalog.models.find(
        (entry) =>
          entry.id === 'bytedance/seedance-2.5' ||
          getModelRoutes(entry.id, catalog).some(
            (route) => route.status !== 'retired' && route.operations.includes('image-to-video'),
          ),
      )?.id ?? currentModelId);
  const targetModel = catalog.models.find((entry) => entry.id === targetModelId);
  if (!targetModel) return null;
  const targetRoutes = getModelRoutes(targetModel.id, catalog).filter(
    (route) => route.status !== 'retired' && route.operations.includes('image-to-video'),
  );
  const sameModel = targetModel.id === draft.modelId;
  const sameOperation = sameModel && draft.operation === 'image-to-video';
  const base = sameModel
    ? draft
    : initialPlaygroundRequest(targetModel, targetRoutes, undefined, 'image-to-video');
  const attachFirstFrame = (targetInput: GenerationArguments) => {
    delete targetInput.sourceVideo;
    delete targetInput.references;
    delete targetInput.mask;
    delete targetInput.lastFrame;
    delete targetInput.draftJobId;
    targetInput.firstFrame = { assetKey: extractedAssetKey };
  };
  let nextInput: GenerationArguments;
  if (sameModel) {
    nextInput = normalizeInputForDestinationOperation({
      modelId: targetModel.id,
      operation: 'image-to-video',
      sourceInput: draft.input,
      sameOperation,
      attach: attachFirstFrame,
    });
  } else {
    nextInput = { ...base.input };
    if (draft.input.prompt !== undefined) {
      nextInput.prompt = draft.input.prompt;
    }
    attachFirstFrame(nextInput);
  }
  const { routeId: _oldRoute, maxCostMicros: _oldCap, ...cleanBase } = base;
  const pinnedRoute =
    sameOperation && draft.routeId && targetRoutes.some((route) => route.id === draft.routeId)
      ? draft.routeId
      : undefined;
  const payMode = normalizePayMode(draft.billing) ?? normalizePayMode(cleanBase.billing);
  const nextRequest: GenerateInput = {
    ...cleanBase,
    modelId: targetModel.id,
    operation: 'image-to-video',
    input: nextInput,
    ...(pinnedRoute ? { routeId: pinnedRoute } : {}),
    ...(payMode ? { billing: payMode } : {}),
    ...(!pinnedRoute && draft.maxCostMicros !== undefined
      ? { maxCostMicros: draft.maxCostMicros }
      : {}),
    routing: { ...(draft.routing ?? cleanBase.routing), fallback: false },
  };
  if (!sameOperation) delete nextRequest.previousJobId;
  return nextRequest;
}

const KLING45_DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function isSeedanceDraftFinalizable(
  job: Job,
  catalog?: Catalog,
  nowMs: number = Date.now(),
): boolean {
  if (job.status !== 'succeeded' || job.input.input.draftJobId) {
    return false;
  }
  const isSeedance =
    job.input.modelId === 'bytedance/seedance-2.5' && job.input.input.draft === true;
  const isKling45 =
    job.input.modelId === 'kling/kling-4.5-preview' &&
    (job.input.input.draft === true || job.input.input.resolution?.toLowerCase() === '480p');
  if (!isSeedance && !isKling45) {
    return false;
  }
  if (job.draftFinalizable === false || (isKling45 && job.draftFinalizable !== true)) {
    return false;
  }
  if (isKling45) {
    const completedRaw = job.updatedAt || job.createdAt;
    const completedMs = completedRaw ? Date.parse(completedRaw) : NaN;
    if (Number.isFinite(completedMs) && nowMs - completedMs > KLING45_DRAFT_TTL_MS) {
      return false;
    }
  }
  if (catalog) {
    const resolved = resolveCatalogRoute(catalog, job.routeId);
    if (resolved) {
      if (isKling45) {
        return (
          resolved.route.adapter === 'kling' ||
          resolved.route.adapter === 'fal' ||
          resolved.route.adapter === 'pika' ||
          resolved.route.adapter === 'runway'
        );
      }
      return (
        resolved.route.adapter === 'fal' ||
        resolved.route.adapter === 'pika' ||
        resolved.route.adapter === 'runway' ||
        (resolved.route.adapter === 'atlascloud' && resolved.route.deploymentId !== 'atlascloud-us')
      );
    }
  }
  return (
    (isKling45 && (job.deploymentId.startsWith('kling-') || job.routeId.startsWith('kling-'))) ||
    job.deploymentId.startsWith('fal-') ||
    job.routeId.startsWith('fal-') ||
    job.routeId.startsWith('fal/') ||
    job.deploymentId.startsWith('pika-') ||
    job.routeId.startsWith('pika-') ||
    job.deploymentId.startsWith('runway-') ||
    job.routeId.startsWith('runway-') ||
    (job.deploymentId.startsWith('atlascloud-') && job.deploymentId !== 'atlascloud-us') ||
    (job.routeId.startsWith('atlascloud-') && !job.routeId.startsWith('atlascloud-us/'))
  );
}

export function buildSeedanceDraftFinalizationRequest(
  job: Job,
  catalog?: Catalog,
  nowMs: number = Date.now(),
): GenerateInput | null {
  if (!isSeedanceDraftFinalizable(job, catalog, nowMs)) return null;
  const operation = job.input.operation;
  const isKling45 = job.input.modelId === 'kling/kling-4.5-preview';
  // Draft finalization inherits prompt (for Kling 4.5 Preview), duration, aspectRatio, audio,
  // seed, bitrateMode, and source media from the persisted draft ID; Seedance 2.5 keeps
  // resolution ("1080p") and optional codec, while Kling 4.5 Preview keeps resolution ("1080p")
  // and optional watermark on Kling AI / Pika routes.
  const resolved = catalog ? resolveCatalogRoute(catalog, job.routeId)?.route : undefined;
  const keepKlingWatermark =
    isKling45 &&
    job.input.input.watermark !== undefined &&
    (resolved
      ? resolved.adapter === 'kling' || resolved.adapter === 'pika'
      : job.deploymentId.startsWith('kling-') ||
        job.routeId.startsWith('kling-') ||
        job.deploymentId.startsWith('pika-') ||
        job.routeId.startsWith('pika-'));
  const input: GenerationArguments = {
    ...(!isKling45 && job.input.input.prompt !== undefined
      ? { prompt: job.input.input.prompt }
      : {}),
    draftJobId: job.id,
    resolution: '1080p',
    ...(!isKling45 && job.input.input.codec ? { codec: job.input.input.codec } : {}),
    ...(keepKlingWatermark ? { watermark: job.input.input.watermark } : {}),
  };
  const { maxCostMicros: _ignoredCap, billing: rawBilling, ...restRequest } = job.input;
  const payMode = normalizePayMode(rawBilling);
  return {
    ...restRequest,
    ...(payMode ? { billing: payMode } : {}),
    modelId: job.input.modelId,
    operation,
    input,
    routeId: job.routeId,
    routing: {
      ...job.input.routing,
      fallback: false,
    },
  };
}

export const isDraftFinalizable = isSeedanceDraftFinalizable;
export const buildDraftFinalizationRequest = buildSeedanceDraftFinalizationRequest;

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
        expectedMediaPrefix: target.type === 'mesh' ? 'model/gltf-binary' : `${target.type}/`,
        recoveryNamespace,
        expectedHeaders,
      });
      if (!active.current) return;
      const { routeId: previousRoute, ...base } = sameModel
        ? draft
        : initialPlaygroundRequest(model, candidates, routeId || undefined, target.operation);
      const sameOperation = sameModel && draft.operation === target.operation;
      const ref = { assetKey: asset.assetKey };
      const attachTarget = (targetInput: GenerationArguments) => {
        if (target.field === 'references') {
          targetInput.references = [...references, { type: target.type, asset: ref }];
        } else {
          targetInput[target.field] = ref;
        }
      };
      // Preserve compatible settings in the same model; a different model starts from its own defaults.
      const input: GenerationArguments =
        sameModel && !sameOperation
          ? normalizeInputForDestinationOperation({
              modelId: model.id,
              operation: target.operation,
              sourceInput: draft.input,
              sameOperation: false,
              attach: attachTarget,
            })
          : (() => {
              const copy: GenerationArguments = {
                ...base.input,
                ...(!sameModel && draft.input.prompt !== undefined
                  ? { prompt: draft.input.prompt }
                  : {}),
              };
              attachTarget(copy);
              return copy;
            })();
      const nextRouteId = sameOperation && previousRoute ? previousRoute : routeId || undefined;
      const { maxCostMicros: _baseMaxCost, billing: _baseBilling, ...cleanBase } = base;
      const payMode = normalizePayMode(draft.billing);
      const next: GenerateInput = {
        ...cleanBase,
        // Attaching another input cannot silently replace an existing execution pin.
        ...(nextRouteId ? { routeId: nextRouteId } : {}),
        operation: target.operation,
        input,
        ...(payMode !== undefined ? { billing: payMode } : {}),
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
          <RequestError text={error} />
        </p>
      )}
    </>
  );
}
