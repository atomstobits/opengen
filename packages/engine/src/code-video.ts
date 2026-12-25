import { createHash } from 'node:crypto';
import { codeVideoCharge } from '@media-router/catalog';
import {
  CODE_VIDEO_FPS,
  CODE_VIDEO_INPUT_TOKEN_LIMIT,
  CODE_VIDEO_MIN_RENDER_SECONDS,
  CODE_VIDEO_OUTPUT_TOKEN_LIMIT,
  codeVideoRenderLimitSeconds,
  codeVideoRunSchema,
  codeVideoSize,
  type CodeVideoRun,
  type CodeVideoRunRequest,
} from '@media-router/contracts/code-video';
import { OWN_SCRIPT_MODEL } from '@media-router/contracts';
import {
  SubmissionLeaseLost,
  adapterInputIssue,
  referenceTypeIssue,
  referenceUrls,
  type AdapterContext,
  type AdapterCostEvidence,
  type ProviderAdapter,
  type ProviderResult,
} from './adapters.js';
import { captureProviderResult, type CaptureProviderOutputs } from './adapter-output.js';
import { jobError, providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  configurationRejected,
  credentialsRejected,
  preflightRejected,
} from './failure-classification.js';
import { fetchGcpIdentityTokenHeader } from './media-runner.js';
import { pollProviderJsonWithResponse, providerJson, providerObject } from './provider-http.js';

const outputOrder = ['video', 'script', 'scene'] as const;
/** After this long, a run that the service does not know was never started. */
const LOST_START_MS = 10 * 60_000;

const isWriter = (context: Pick<AdapterContext, 'route'>) =>
  context.route.modelId !== OWN_SCRIPT_MODEL;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function serviceUrl(raw: string | undefined): string | null {
  try {
    const url = new URL(raw?.trim() ?? '');
    const local = ['127.0.0.1', 'localhost'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * What a finished run costs. Everything a video took is charged, repairs and repeated renders
 * included. Without a video, tokens are charged, and GPU time only when the customer wrote the
 * script or stopped the run. A fault of ours costs nothing.
 */
export function codeVideoRunCharge(modelId: string, run: CodeVideoRun) {
  const { renderSeconds, ...tokens } = run.usage;
  const paysGpu =
    run.status === 'succeeded' || run.status === 'cancelled' || modelId === OWN_SCRIPT_MODEL;
  if (run.status === 'failed' && run.fault !== 'script') return codeVideoCharge(modelId, none);
  return codeVideoCharge(modelId, {
    ...tokens,
    gpuSeconds:
      paysGpu && renderSeconds > 0 ? Math.max(CODE_VIDEO_MIN_RENDER_SECONDS, renderSeconds) : 0,
  });
}
const none = {
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  gpuSeconds: 0,
};

function costOf(
  context: AdapterContext & { upstreamId: string },
  run: CodeVideoRun,
): Pick<ProviderResult, 'billedCostMicros' | 'costEvidence' | 'verifiedZeroBill'> {
  const { lines, micros } = codeVideoRunCharge(context.route.modelId, run);
  if (!micros) return { billedCostMicros: 0, verifiedZeroBill: true };
  const scope = context.costEvidenceScope;
  const costEvidence: AdapterCostEvidence | undefined = scope && {
    workspaceId: scope.workspaceId,
    jobId: scope.jobId,
    routeId: scope.routeId,
    credentialIdentity: scope.credentialIdentity,
    evidence: {
      attemptId: scope.attemptId,
      providerId: scope.providerId,
      deploymentId: scope.deploymentId,
      upstreamReference: scope.upstreamReference,
      reference: `code-video:${context.upstreamId}`,
      basis: 'qualified-actual-usage',
      complete: true,
      currency: 'USD',
      tariffId: context.route.id,
      tariffVersion: 'tokens-and-gpu-seconds',
      qualifiedAccountReference: scope.credentialIdentity,
      lines,
    },
  };
  return { billedCostMicros: micros, ...(costEvidence ? { costEvidence } : {}) };
}

/** Sends code-to-video jobs to the render service described in `@media-router/contracts/code-video`. */
export function createCodeVideoAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    captureOutputs?: CaptureProviderOutputs;
    now?: () => number;
    pause?: (ms: number) => Promise<void>;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const pause = options.pause ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    if (context.input.billing === 'byok')
      return 'Code to video runs on OpenGen credit. Use billing "managed".';
    return (
      adapterInputIssue(context, fields(context)) ?? referenceTypeIssue(context.input, ['image'])
    );
  }
  const fields = (context: Omit<AdapterContext, 'jobId'>) =>
    isWriter(context)
      ? (['prompt', 'script', 'references', 'duration', 'resolution', 'aspectRatio'] as const)
      : (['script', 'duration', 'resolution', 'aspectRatio'] as const);

  async function service(): Promise<{ base: string; headers: Record<string, string> }> {
    const base = serviceUrl(env.OPENGEN_CODE_VIDEO_URL);
    if (!base) throw credentialsRejected('Configure OPENGEN_CODE_VIDEO_URL for code to video.');
    const token = env.OPENGEN_CODE_VIDEO_TOKEN?.trim();
    if (token) return { base, headers: { Authorization: `Bearer ${token}` } };
    if (base.startsWith('http://')) return { base, headers: {} };
    // On Google Cloud, the service lets in only this server's own identity.
    const header = await fetchGcpIdentityTokenHeader(
      new URL(base).origin,
      AbortSignal.timeout(10_000),
      request,
    ).catch(() => undefined);
    if (!header) throw credentialsRejected('No identity is available for the render service.');
    return { base, headers: { Authorization: header } };
  }

  function runRequest(context: AdapterContext, id: string): CodeVideoRunRequest {
    const { input, route } = context;
    const args = input.input;
    const seconds = typeof args.duration === 'number' ? args.duration : 5;
    return {
      id,
      account: digest(`opengen:${context.workspaceId ?? context.jobId}`).slice(0, 32),
      model: isWriter(context)
        ? {
            provider: route.modelId.startsWith('anthropic/') ? 'anthropic' : 'openai',
            id: route.upstreamModelId,
          }
        : null,
      ...(args.prompt ? { prompt: args.prompt } : {}),
      ...(args.script ? { script: args.script } : {}),
      images: referenceUrls(input, 'image').map((url) => ({ url })),
      video: {
        ...codeVideoSize(args.resolution ?? '1080p', args.aspectRatio ?? '16:9'),
        fps: CODE_VIDEO_FPS,
        seconds,
      },
      limits: {
        inputTokens: CODE_VIDEO_INPUT_TOKEN_LIMIT,
        outputTokens: CODE_VIDEO_OUTPUT_TOKEN_LIMIT,
        renderSeconds: codeVideoRenderLimitSeconds(seconds),
      },
    };
  }

  return {
    id: 'opengen',
    supportedOperations: ['code-to-video'],
    inputFields: fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'opengen' &&
      deployment.id === 'opengen-render' &&
      serviceUrl(env.OPENGEN_CODE_VIDEO_URL) !== null,

    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const { base, headers } = await service();
      const id = `${context.jobId}-${context.attempt ?? 1}`;
      const body = JSON.stringify(runRequest(context, id));
      // The ID belongs to this attempt and the service starts an ID once, so asking again is safe.
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        // Another worker may have taken over this attempt: then nothing more is sent.
        try {
          await context.renewSubmissionLease?.({ timeoutMs: 10_000 });
        } catch (error) {
          if (error instanceof SubmissionLeaseLost) throw error;
          if (attempt > 1) break;
          throw configurationRejected('Could not confirm the job before starting its render.');
        }
        try {
          const response = await request(`${base}/v1/runs`, {
            method: 'POST',
            redirect: 'error',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body,
            signal: AbortSignal.timeout(30_000),
          });
          if (response.ok) {
            await response.body?.cancel().catch(() => {});
            return { upstreamId: id };
          }
          const answer = await providerJson(response).catch(() => providerObject(null));
          const error = providerObject(answer.error);
          if ([400, 409, 429].includes(response.status) && typeof error.message === 'string')
            return {
              immediateResult: {
                status: 'failed',
                failureCategory: 'invalid',
                structuredError: jobError('invalid_input', { message: error.message }),
                error: error.message,
                billedCostMicros: 0,
                verifiedZeroBill: true,
              },
            };
          if (response.status >= 400 && response.status < 500 && response.status !== 408)
            throw credentialsRejected(`The render service refused the call (${response.status}).`);
        } catch (error) {
          if ((error as Error).name === 'SubmissionRejected') throw error;
        }
        if (attempt < 3) await pause(attempt * 2_000);
      }
      // The answer was lost, but the ID is known: polling tells whether the run was started.
      return { upstreamId: id };
    },

    async poll(context) {
      const { base, headers } = await service();
      const answer = await pollProviderJsonWithResponse(
        request,
        `${base}/v1/runs/${encodeURIComponent(context.upstreamId)}`,
        headers,
      );
      if (!answer.ok) {
        const started = Date.parse(context.attemptStartedAt ?? '');
        if (
          answer.status === 404 &&
          providerObject(answer.body.error).code === 'not_found' &&
          context.pollPurpose !== 'refresh'
        ) {
          if (!Number.isFinite(started) || now() - started < LOST_START_MS)
            return { status: 'running', progress: providerProgress({ providerPhase: 'queued' }) };
          return {
            status: 'failed',
            failureCategory: 'technical',
            structuredError: providerFailureError('technical'),
            error: 'The render service never received this job. Nothing was charged.',
            billedCostMicros: 0,
            verifiedZeroBill: true,
          };
        }
        throw new Error(`The render service did not answer (HTTP ${answer.status}).`);
      }
      const run = codeVideoRunSchema.parse(answer.body);
      if (run.status === 'running')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: run.stage === 'waiting' ? 'queued' : 'processing',
            // Only the render has a known length; a guess for the steps before it would jump back.
            percent: run.frames?.total
              ? Math.floor((100 * run.frames.done) / run.frames.total)
              : null,
          }),
        };
      const cost = costOf(context, run);
      // An error here would tell the customer that the outcome is unknown.
      if (run.status === 'cancelled') return { status: 'cancelled', ...cost };
      if (run.status === 'failed') {
        if (run.fault !== 'script')
          return {
            status: 'failed',
            failureCategory: 'technical',
            structuredError: providerFailureError('technical'),
            error: run.error?.message ?? 'The render service failed. Nothing was charged.',
            ...cost,
          };
        const refused = run.error?.code === 'model_refused';
        // Blender names the line of the script at the end of its report.
        const reason = [run.error?.message, run.error?.detail.trim().slice(-500)]
          .filter(Boolean)
          .join('\n');
        return {
          status: 'failed',
          failureCategory: refused ? 'policy' : 'invalid',
          structuredError: refused
            ? providerFailureError('policy')
            : jobError('invalid_input', { message: reason }),
          error: reason || 'The script did not produce a video.',
          ...cost,
        };
      }
      const files = outputOrder.flatMap(
        (kind) => run.outputs.find((output) => output.kind === kind) ?? [],
      );
      if (files[0]?.kind !== 'video') throw new Error('The finished run has no video.');
      if (!options.captureOutputs)
        return {
          status: 'succeeded',
          outputs: files.map(({ url, mediaType }) => ({ url, mediaType, fidelity: 'unverified' })),
          ...cost,
        };
      const result = await captureProviderResult(
        options.captureOutputs,
        context,
        files.map(({ url, mediaType }) => ({ kind: 'url', url, mediaType, refreshable: true })),
        cost.billedCostMicros,
      );
      return { ...result, ...cost };
    },

    async cancel(context) {
      const { base, headers } = await service();
      const response = await request(
        `${base}/v1/runs/${encodeURIComponent(context.upstreamId)}/cancel`,
        { method: 'POST', redirect: 'error', headers, signal: AbortSignal.timeout(20_000) },
      );
      if (!response.ok) throw new Error(`The render service did not answer (${response.status}).`);
      const run = codeVideoRunSchema.parse(await providerJson(response));
      return {
        status: run.status === 'running' ? 'requested' : 'already_terminal',
        nonBillableConfirmed: false,
      };
    },
  };
}
