import type { Job, OutputAsset } from '@media-router/contracts';

export function usableLink(output: OutputAsset, nowMs: number = Date.now()): boolean {
  try {
    const url = new URL(output.url);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !!output.expiresAt &&
      Date.parse(output.expiresAt) > nowMs
    );
  } catch {
    return false;
  }
}

export function canRefreshJobMedia(job: Job | null | undefined): boolean {
  return Boolean(
    job &&
    !job.outputsPurgedAt &&
    job.status === 'succeeded' &&
    (job.deliveryStatus === 'available' || job.deliveryStatus === 'partial') &&
    job.outputs.length > 0,
  );
}

export function jobHasExpiredOutputs(
  job: Job | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!job?.outputs.length) return false;
  return job.outputs.some((output) => !usableLink(output, nowMs));
}

export function jobHasExpiringOutputs(
  job: Job | null | undefined,
  bufferMs: number = 60_000,
  nowMs: number = Date.now(),
): boolean {
  if (!job?.outputs.length) return false;
  return job.outputs.some((output) => !usableLink(output, nowMs + bufferMs));
}
