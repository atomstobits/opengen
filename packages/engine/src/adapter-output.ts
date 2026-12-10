import type { OutputAsset } from '@media-router/contracts';
import { SubmissionUnknown, type AdapterContext, type ProviderResult } from './adapters.js';
import type { DeliverySource } from './delivery.js';
import type { StoreProviderOutput, StoredProviderOutput } from './openai.js';

/** Private checkpoint: persist every descriptor/inline byte before downloads or output PUTs. */
export type CaptureProviderOutputs = (
  context: AdapterContext & { upstreamId?: string },
  sources: DeliverySource[],
) => Promise<OutputAsset[]>;

/** A delivery outage cannot turn a known successful render into permission to render again. */
export async function captureProviderResult(
  capture: CaptureProviderOutputs,
  context: AdapterContext & { upstreamId?: string },
  sources: DeliverySource[],
  billedCostMicros: number | null = null,
  supplierCostMicros?: number | null,
): Promise<ProviderResult & { status: 'succeeded' }> {
  const supplier = supplierCostMicros !== undefined ? { supplierCostMicros } : {};
  try {
    return {
      status: 'succeeded',
      billedCostMicros,
      ...supplier,
      outputs: await capture(context, sources),
    };
  } catch {
    return {
      status: 'succeeded',
      billedCostMicros,
      ...supplier,
      outputs: [],
      error: context.upstreamId
        ? 'The provider completed this generation but output delivery is unavailable. Recover the same job; do not submit another generation.'
        : 'The provider generated inline image data but delivery could not be confirmed. Bytes lost before durable staging may be unrecoverable. No render was retried.',
    };
  }
}

/** Shared inline-output checkpointing for synchronous byte-returning adapters (e.g. audio synthesis). */
export async function persistInlineOutput(
  options: { captureOutputs?: CaptureProviderOutputs; storeOutput?: StoreProviderOutput },
  context: AdapterContext,
  bytes: Uint8Array,
  mediaType: StoredProviderOutput['mediaType'],
  billedCostMicros: number | null = null,
  supplierCostMicros?: number | null,
): Promise<ProviderResult & { status: 'succeeded' }> {
  const sources: DeliverySource[] = [{ kind: 'inline', bytes, mediaType }];
  if (options.captureOutputs) {
    return captureProviderResult(
      options.captureOutputs,
      context,
      sources,
      billedCostMicros,
      supplierCostMicros,
    );
  }
  if (!options.storeOutput) {
    throw new SubmissionUnknown(
      'The provider generated inline media data but private output storage is unavailable. No render was retried.',
    );
  }
  try {
    const stored = await options.storeOutput({ jobId: context.jobId, bytes, mediaType });
    const parsed = new URL(stored.url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid stored URL');
    const supplier = supplierCostMicros !== undefined ? { supplierCostMicros } : {};
    return {
      status: 'succeeded',
      billedCostMicros,
      ...supplier,
      outputs: [{ ...stored, mediaType, fidelity: 'unverified' }],
    };
  } catch {
    throw new SubmissionUnknown(
      'The provider generated inline media data but storage failed. No render was retried.',
    );
  }
}
