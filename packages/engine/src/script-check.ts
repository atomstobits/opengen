import { createHash } from 'node:crypto';
import type { CheckScriptRequest, CheckScriptResult } from '@media-router/contracts';
import {
  CODE_VIDEO_FPS,
  codeVideoRenderLimitSeconds,
  codeVideoRunSchema,
  codeVideoSize,
  type CodeVideoRun,
  type CodeVideoRunRequest,
} from '@media-router/contracts/code-video';
import {
  codeVideoAccount,
  codeVideoServiceUrl,
  connectCodeVideoService,
} from './code-video-service.js';
import {
  MediaRunnerError,
  type MediaRunner,
  type MediaRunnerArtifact,
  type MediaRunnerExecutionRequest,
  type MediaRunnerExecutionResult,
} from './media-runner.js';
import { collectOutputBytes } from './output.js';
import { providerJson, providerObject } from './provider-http.js';

/** A check takes two to three minutes, mostly for starting a machine. Longer than this, it is lost. */
const GIVE_UP_MS = 8 * 60_000;
const POLL_MS = 2_000;
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

/** What to change, for whoever wrote the script. Blender's own message says what went wrong. */
const ADVICE: Readonly<Record<string, string>> = {
  script_error:
    'Fix the line that the detail names. The script runs in Blender 5.2 without a window, so operators that need an open editor fail: change the data directly instead.',
  no_camera:
    'Add a camera, point it at the scene and set it: bpy.context.scene.camera = camera_object.',
  empty_scene:
    'Add at least one mesh, curve, text or volume that is visible in renders. The scene starts empty.',
  render_error:
    'The scene was built, but could not be drawn. Check materials, node links and modifiers that were added last.',
  timeout:
    'Build the scene with less work: fewer objects and particles, lower subdivision, no long simulation.',
  too_slow:
    'Make each frame cheaper: fewer light bounces through glass, no volumes, less geometry.',
  out_of_memory: 'Use far less geometry and smaller textures.',
  bad_output: 'Remove print calls from loops, and do not write files.',
};
/** The usual cause: a font at the path it has on the writer's own computer. */
const MISSING_FILE_ADVICE =
  'The machine has no files but its fonts. Load one by its full path, such as /usr/share/fonts/opentype/inter/Inter-Bold.otf or /usr/share/fonts/truetype/noto/NotoSans-Bold.ttf, and build everything else in the script.';

const failed = (message: string) =>
  new MediaRunnerError('script_check_failed', `${message} Try again.`, 502, true);

/**
 * Tries a customer's Blender script on the render service: a quick run on an ordinary processor that
 * ends with pictures and notes instead of a video. It costs the customer nothing.
 */
export function createScriptChecker(
  env: Readonly<Record<string, string | undefined>>,
  options: {
    fetch?: typeof fetch;
    now?: () => number;
    pause?: (ms: number, signal: AbortSignal) => Promise<void>;
  } = {},
): MediaRunner | undefined {
  if (!codeVideoServiceUrl(env)) return undefined;
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const pause = options.pause ?? sleep;

  const connect = () =>
    connectCodeVideoService(env, request).catch(() => {
      throw failed('The render service could not be reached.');
    });

  /** The run has the ID of the task and starts once, so asking again after a lost answer is safe. */
  async function start(task: MediaRunnerExecutionRequest, signal: AbortSignal): Promise<void> {
    const input = task.input as CheckScriptRequest;
    const seconds = input.duration ?? 5;
    const body = JSON.stringify({
      id: task.taskId,
      account: codeVideoAccount(task.workspaceId ?? task.taskId),
      model: null,
      script: input.script,
      check: true,
      images: [],
      video: { ...videoSize(input), fps: CODE_VIDEO_FPS, seconds },
      limits: {
        inputTokens: 0,
        outputTokens: 0,
        renderSeconds: codeVideoRenderLimitSeconds(seconds),
      },
    } satisfies CodeVideoRunRequest);
    for (let attempt = 1; ; attempt += 1) {
      const { base, headers } = await connect();
      const response = await request(`${base}/v1/runs`, {
        method: 'POST',
        redirect: 'error',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      }).catch(() => null);
      signal.throwIfAborted();
      if (response?.ok) {
        await response.body?.cancel().catch(() => {});
        return;
      }
      if (response && [400, 429].includes(response.status)) {
        const answer = await providerJson(response).catch(() => providerObject(null));
        const { message } = providerObject(answer.error);
        if (typeof message === 'string') {
          // As long as the message of a finished run may be. An assistant reads all of it.
          const reason = message.slice(0, 4000);
          throw response.status === 429
            ? new MediaRunnerError('script_check_limit', reason, 429, false)
            : new MediaRunnerError('invalid_script', reason, 400, false);
        }
      }
      if (attempt === 3 || (response && response.status < 500 && response.status !== 408))
        throw failed('The render service did not take the script.');
      await pause(attempt * POLL_MS, signal);
      signal.throwIfAborted();
    }
  }

  async function finish(id: string, signal: AbortSignal): Promise<CodeVideoRun> {
    const deadline = now() + GIVE_UP_MS;
    while (now() < deadline) {
      const { base, headers } = await connect();
      const response = await request(`${base}/v1/runs/${id}`, {
        headers,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      }).catch(() => null);
      signal.throwIfAborted();
      // Anything but a clear answer is a short outage: the check goes on without us.
      if (response?.ok) {
        const run = codeVideoRunSchema.safeParse(await providerJson(response).catch(() => null));
        if (run.success && run.data.status !== 'running') return run.data;
      } else await response?.body?.cancel().catch(() => {});
      await pause(POLL_MS, signal);
      signal.throwIfAborted();
    }
    const { base, headers } = await connect();
    await request(`${base}/v1/runs/${id}/cancel`, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    }).catch(() => {});
    throw new MediaRunnerError(
      'script_check_timeout',
      'The check did not finish in time. Try again.',
      504,
      true,
    );
  }

  async function picture(
    file: CodeVideoRun['outputs'][number],
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    if (file.bytes > MAX_PICTURE_BYTES) throw failed('A picture of the check is too large.');
    const response = await request(file.url, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    }).catch(() => null);
    signal.throwIfAborted();
    // Not one byte more than the service said, so a wrong answer cannot fill the memory.
    const bytes = response?.ok
      ? await collectOutputBytes(
          response.body as unknown as AsyncIterable<Uint8Array>,
          file.bytes,
        ).catch(() => null)
      : null;
    signal.throwIfAborted();
    if (
      bytes?.byteLength !== file.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== file.sha256
    )
      throw failed('A picture of the check arrived damaged.');
    return bytes;
  }

  return {
    async execute(task, signal): Promise<MediaRunnerExecutionResult> {
      const started = now();
      const input = task.input as CheckScriptRequest;
      const seconds = input.duration ?? 5;
      await start(task, signal);
      const run = await finish(task.taskId, signal);
      if (run.status !== 'succeeded' && run.fault !== 'script')
        throw failed('The machine that checks scripts broke. This is not a problem of the script.');

      const result: CheckScriptResult = {
        passed: run.status === 'succeeded',
        video: {
          ...videoSize(input),
          fps: CODE_VIDEO_FPS,
          durationSeconds: seconds,
          frames: seconds * CODE_VIDEO_FPS,
        },
        problem: null,
        notes: run.look?.notes ?? [],
        contactSheetAssetIndex: null,
        pictures: [],
      };
      const artifacts: MediaRunnerArtifact[] = [];
      if (!result.passed) {
        const { code = 'script_error', message = '', detail = '' } = run.error ?? {};
        result.problem = {
          code,
          message: message || 'The script did not make a scene.',
          detail,
          advice: /No such file or directory/i.test(message)
            ? MISSING_FILE_ADVICE
            : (ADVICE[code] ?? ADVICE.script_error!),
        };
      } else {
        const sheet = run.outputs.find(({ kind }) => kind === 'sheet');
        const stills = run.outputs.filter(({ kind }) => kind === 'still');
        const frames = [
          ...(run.look?.stillFrames ?? []).map((frame) => ({ frame })),
          ...(run.look?.motionFrames ?? []).map((frame) => ({ frame, movement: true as const })),
        ];
        if (!stills.length || stills.length !== frames.length)
          throw failed('The check returned no pictures.');
        const files = sheet ? [sheet, ...stills] : stills;
        const bytes = await Promise.all(files.map((file) => picture(file, signal)));
        if (sheet) result.contactSheetAssetIndex = 0;
        files.forEach((file, assetIndex) => {
          const shown = frames[assetIndex - (sheet ? 1 : 0)];
          artifacts.push({
            kind: file === sheet ? 'contact-sheet' : 'image',
            label: shown && file !== sheet ? `frame-${shown.frame}` : 'contact-sheet',
            mediaType: file.mediaType,
            bytes: bytes[assetIndex]!,
          });
          if (shown && file !== sheet)
            result.pictures.push({
              frame: shown.frame,
              timeSeconds: Math.round((100 * (shown.frame - 1)) / CODE_VIDEO_FPS) / 100,
              assetIndex,
              ...('movement' in shown ? { movement: true } : {}),
            });
        });
      }
      return { result, artifacts, telemetry: { wallMs: now() - started, mode: 'check-script' } };
    },
  };
}

const videoSize = (input: CheckScriptRequest) =>
  codeVideoSize(input.resolution ?? '1080p', input.aspectRatio ?? '16:9');

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const wake = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', wake);
      done();
    };
    const timer = setTimeout(wake, ms);
    signal.addEventListener('abort', wake);
    if (signal.aborted) wake();
  });
