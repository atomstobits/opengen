import {
  JobWaitError,
  JobWaitTimeoutError,
  OpenGenAPIError,
  SubmissionUncertainError,
} from '@media-router/sdk';
import type { Job } from '@media-router/contracts';

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
export function recoveryCommand(args: string[], baseUrl?: string) {
  return {
    command: `${baseUrl ? `OPENGEN_API_URL=${quote(baseUrl)} ` : ''}opengen ${args.map(quote).join(' ')}`,
    executable: 'opengen',
    args,
    ...(baseUrl ? { environment: { OPENGEN_API_URL: baseUrl, MEDIA_ROUTER_URL: baseUrl } } : {}),
  };
}
export function jobRecovery(job: Job, baseUrl?: string) {
  return {
    jobId: job.id,
    generation: job.status,
    acceptance:
      job.upstreamId || ['running', 'succeeded'].includes(job.status)
        ? 'accepted'
        : job.status === 'queued'
          ? 'pending'
          : 'unknown',
    delivery: job.deliveryStatus ?? 'unverified',
    billing: {
      state:
        job.settledMicros != null ? 'settled' : job.reservedMicros > 0 ? 'reserved' : 'pending',
      reservedMicros: job.reservedMicros ?? null,
      settledMicros: job.settledMicros ?? null,
    },
    resume: recoveryCommand(['job', 'resume', job.id, '--timeout-ms', '900000'], baseUrl),
    nextAction:
      job.status === 'submission-unknown'
        ? 'Ask the installation operator to reconcile upstream acceptance. Resume only reads the same job; never regenerate to recover delivery or an uncertain submission.'
        : 'Resume only reads this existing job and refreshes available output URLs. It never submits or cancels generation.',
  };
}
export function serializeCommandError(error: unknown, options: { baseUrl?: string } = {}) {
  const detail =
    error instanceof JobWaitError || error instanceof SubmissionUncertainError
      ? error.cause
      : error;
  const api = detail instanceof OpenGenAPIError ? detail : undefined;
  const known = error instanceof JobWaitTimeoutError || error instanceof JobWaitError;
  const uncertain = error instanceof SubmissionUncertainError;
  const isComparisonUncertain =
    uncertain &&
    (error.operation === 'comparisons.create' ||
      error.recoveryOperation === 'comparisons.lookup' ||
      error.recoveryPath === '/v1/comparisons/lookup');
  const isMediaTaskUncertain =
    uncertain &&
    ([
      'media.inspect',
      'media.prepareClip',
      'media.render',
      'media.diff',
      'media.checkScript',
    ].includes(error.operation ?? '') ||
      error.recoveryOperation === 'media.lookupTask' ||
      error.recoveryOperation === 'media.getTask' ||
      error.recoveryPath.startsWith('/v1/media/tasks'));
  const isWorldSessionUncertain =
    uncertain &&
    (error.operation === 'worldSessions.create' ||
      error.recoveryOperation === 'worldSessions.lookup' ||
      error.recoveryPath === '/v1/world-sessions/lookup');
  const code = uncertain
    ? 'submission_unknown'
    : error instanceof JobWaitTimeoutError
      ? 'wait_timeout'
      : error instanceof JobWaitError
        ? error.interrupted
          ? 'wait_interrupted'
          : 'job_read_failed'
        : (api?.code ?? 'command_failed');
  return {
    error: {
      code,
      message:
        uncertain || known || api || error instanceof TypeError || error instanceof Error
          ? (error as Error).message
          : 'OpenGen command failed.',
      ...(api ? { status: api.status, serverCode: api.code, issues: api.issues } : {}),
      retryable: !uncertain && known,
      paidResubmissionAllowed: false,
      ...(known
        ? {
            jobId: error.jobId,
            ...(error.lastJob
              ? { state: jobRecovery(error.lastJob, options.baseUrl) }
              : { acceptance: 'unknown', delivery: 'unknown', billing: { state: 'unknown' } }),
            resume: recoveryCommand(
              ['job', 'resume', error.jobId, '--timeout-ms', '900000'],
              options.baseUrl,
            ),
          }
        : {}),
      ...(uncertain
        ? {
            jobId: error.jobId ?? null,
            status: error.status ?? null,
            idempotencyKey: error.idempotencyKey,
            ...(error.operation ? { operation: error.operation } : {}),
            recoveryOperation: error.recoveryOperation,
            recoveryPath: error.recoveryPath,
            acceptance: 'unknown',
            delivery: 'unknown',
            billing: { state: 'unknown' },
            resume: recoveryCommand(
              isComparisonUncertain
                ? ['comparison', 'recover', '--idempotency-key', error.idempotencyKey]
                : isMediaTaskUncertain
                  ? error.jobId
                    ? ['media', 'task', error.jobId]
                    : ['media', 'recover', '--idempotency-key', error.idempotencyKey]
                  : isWorldSessionUncertain
                    ? ['world', 'recover', '--idempotency-key', error.idempotencyKey]
                    : error.jobId
                      ? ['job', 'resume', error.jobId, '--timeout-ms', '900000']
                      : ['job', 'recover', '--idempotency-key', error.idempotencyKey],
              options.baseUrl,
            ),
            nextAction: isComparisonUncertain
              ? 'Retain the exact original input and key. This command performs read-only comparison lookup (GET /v1/comparisons/lookup). A missing lookup is not proof of rejection; repeat lookup later or ask the operator to reconcile. Never switch keys or automatically submit again.'
              : isMediaTaskUncertain
                ? `Retain the exact original input and key. This command performs read-only media task recovery (${error.jobId ? `GET /v1/media/tasks/${error.jobId}` : 'GET /v1/media/tasks/lookup'}). A missing lookup is not proof of rejection; repeat lookup later before starting a new key.`
                : isWorldSessionUncertain
                  ? 'Retain the exact original input and key. This command performs read-only world session lookup (GET /v1/world-sessions/lookup). A missing lookup is not proof of rejection; repeat lookup later or ask the operator to reconcile. Never switch keys or automatically submit again.'
                  : 'Keep the exact original input and key. This command only looks the job up. If it finds no job, run the same generate command again with the same input and key: one key never makes two jobs. Never use a new key to recover.',
          }
        : {}),
    },
  };
}
