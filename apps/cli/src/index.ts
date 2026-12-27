#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  OpenGen,
  OpenGenAPIError,
  JobWaitError,
  SubmissionUncertainError,
  type JobHistoryQuery,
  type RegisteredOperation,
  type SubmitOptions,
} from '@media-router/sdk';
import {
  type CheckScriptRequest,
  type Job,
  type OwnedAssetMediaPrefix,
  type OwnedAssetState,
  type WorldSessionCreateRequest,
  catalogSearchFiltersSchema,
  operationTargets,
  pricingQuerySchema,
  canonicalModelId,
  resolveCatalogRoute,
  worldSessionCreateRequestSchema,
  worldSessionListQuerySchema,
} from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import {
  beginDeviceLogin,
  cannotOpenBrowser,
  deviceLogin,
  DeviceLoginUnavailableError,
  resumeDeviceLogin,
} from './device-login.js';
import { browserLogin, keysForScripts, openBrowser, savedLogin, logout } from './login.js';
import { runBindingCommand } from './bindings-command.js';
import { jobRecovery, serializeCommandError } from './recovery.js';
export { serializeCommandError } from './recovery.js';

export const DEFAULT_GATEWAY_URL = 'https://opengen.dev';

export function resolveGatewayUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.OPENGEN_API_URL?.trim() || env.MEDIA_ROUTER_URL?.trim() || DEFAULT_GATEWAY_URL;
}

export function resolveGatewayToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.OPENGEN_API_KEY || env.OPENGEN_TOKEN || env.MEDIA_ROUTER_TOKEN || undefined;
}

export const help = `OpenGen — discover → inspect → upload → submit → resume

Commands:
  login [--timeout-ms 300000]
  login --device (approve on your phone or another computer; chosen by itself over SSH and without a display)
  login --no-wait (print the link and code as JSON and exit), then login --resume (wait for the approval)
      Over SSH or without a display, login does the same as login --no-wait if there is no terminal.
      login and login --resume exit with 1 while nobody has approved.
  status | doctor (read-only, also the default command)
  logout
  bind preview --client <cursor|claude-code> --config <private.json> --url <gateway-origin>
  bind apply --client <cursor|claude-code> --config <private.json> --url <gateway-origin> --preview-id <previewId>
  bind status --url <gateway-origin>
  catalog search [query] [--modality image|video|audio|3d|world] [--provider ID] [--region REGION]
      [--family ID] [--operation OPERATION] [--input-role ROLE] [--collection SLUG]
  catalog get <model-or-route-id>
  collections [slug]
  routes [--model ID] [--operation OPERATION]
  pricing [--model ID] [--route ID] [--provider ID] [--region REGION]
      [--modality image|video|audio|3d|world] [--operation OPERATION]
  pricing estimate --input <request.json|->
  generate --input <request.json|-> --idempotency-key <persisted-key> [--wait <0-25>]
  world start --input <request.json|-> --idempotency-key <persisted-key> [--open]
  world get <id>
  world recover --idempotency-key <persisted-key> (read-only lookup)
  world list [--status <status>] [--model ID] [--provider ID] [--project NAME] [--limit 1-100] [--cursor <cursor>]
  world end <id>
  upload <file> [--media-type image/png|image/jpeg|image/webp|video/mp4|application/pdf|model/gltf-binary|...]
  assets list [--state ready|...] [--media-type-prefix image/|video/|audio/|application/pdf|model/gltf-binary] [--limit 1-100] [--cursor <cursor>]
  call <registered-operation-id> [--input <private.json|->] [--idempotency-key <persisted-key>]
  job recover --idempotency-key <persisted-key> (read-only lookup)
  comparison recover --idempotency-key <persisted-key> (read-only lookup)
  media check-script --script <scene.py> [--duration <1-30>] [--resolution 480p|720p|1080p]
      [--aspect-ratio 16:9|9:16|1:1|4:3|3:4] (free try of a Blender script before its render)
  media recover --idempotency-key <persisted-key> (read-only lookup)
  media task <id> [--wait-ms <0-25000>]
  job get <id>
  job wait <id> [--timeout-ms 900000] [--poll-interval-ms 2000]
  job resume <id> [--timeout-ms 900000] [--poll-interval-ms 2000]
  job cancel <id>
  job purge-outputs <id>
  balance

OPENGEN_API_URL selects the gateway (default ${DEFAULT_GATEWAY_URL}; MEDIA_ROUTER_URL alias supported).
OPENGEN_API_KEY explicitly overrides browser login (MEDIA_ROUTER_TOKEN / OPENGEN_TOKEN aliases supported). No token or provider-key argv option exists.
For scripts and CI, ${keysForScripts(DEFAULT_GATEWAY_URL)}. Then no sign-in is needed.
Run login to select a paying workspace in your browser; status validates access without refreshing or changing credentials.
Use a private input file or stdin for account/connection payloads. Catalog listing is not live verification.
Persist the original input/key before generation and the returned job ID before waiting.
Timeout/interrupt only stops the client wait. It does not cancel or replace provider work.
Native requests use {modelId, operation, input: {common and model-specific arguments}, ...routing}.
Inline JSON is accepted for generate; private files avoid shell history.
`;

interface CommandOptions {
  client?: OpenGen;
  env?: NodeJS.ProcessEnv;
  request?: typeof fetch;
  profilePath?: string;
  /** Returns false if no browser opened. Without this, the tool finds out whether one can open. */
  openBrowser?: (url: string) => void | boolean | Promise<void | boolean>;
  onLoginUrl?: (url: string) => void;
  /** Text for the person while a command runs. It is not part of the result. */
  onNotice?: (text: string) => void;
  /** Whether a person reads the terminal while a command runs. */
  interactive?: boolean;
  now?: () => number;
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  uploadFetch?: typeof fetch;
  stdin?: AsyncIterable<Uint8Array>;
}
const mediaTypes = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.mp4', 'video/mp4'],
  ['.mov', 'video/quicktime'],
  ['.webm', 'video/webm'],
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
  ['.ogg', 'audio/ogg'],
  ['.flac', 'audio/flac'],
  ['.m4a', 'audio/mp4'],
  ['.pdf', 'application/pdf'],
  ['.glb', 'model/gltf-binary'],
]);
const uploadLimit = 100 * 1024 * 1024;
async function readBounded(stream: AsyncIterable<Uint8Array>, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > limit) throw new Error('Input exceeds the permitted size.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, size);
}
/** An agent's own limit for one command is often two minutes. Return before that and let it ask again. */
const unattendedWaitMs = 110_000;
async function login(
  flags: { device?: boolean; 'no-wait'?: boolean; resume?: boolean; 'timeout-ms'?: string },
  options: CommandOptions & { baseUrl: string; env: NodeJS.ProcessEnv },
) {
  const interactive = options.interactive ?? Boolean(process.stdin.isTTY);
  const timeoutMs = flags['timeout-ms'] === undefined ? undefined : Number(flags['timeout-ms']);
  const { baseUrl, profilePath, request, signal, onNotice, now, sleep } = options;
  const device = { baseUrl, profilePath, request, signal, onNotice, now, sleep };
  const chosen = flags.device || flags['no-wait'] || flags.resume;
  const otherDevice = !options.openBrowser && cannotOpenBrowser(options.env);
  if (
    (chosen || otherDevice) &&
    timeoutMs !== undefined &&
    !(timeoutMs >= 1 && timeoutMs <= 900_000)
  )
    throw new Error('Login timeout must be between 1 and 900000 milliseconds.');
  if (flags.resume)
    return resumeDeviceLogin({
      ...device,
      timeoutMs: flags['no-wait'] ? 0 : (timeoutMs ?? (interactive ? undefined : unattendedWaitMs)),
    });
  if (flags['no-wait']) return beginDeviceLogin(device);
  if (flags.device) return deviceLogin({ ...device, timeoutMs });
  if (otherDevice)
    try {
      return interactive
        ? await deviceLogin({ ...device, timeoutMs })
        : await beginDeviceLogin(device);
    } catch (error) {
      if (!(error instanceof DeviceLoginUnavailableError)) throw error;
      onNotice?.(
        `This OpenGen server cannot sign in from another device yet, so the link must be opened on this machine. For scripts, ${error.keys}.`,
      );
    }
  const { openBrowser, onLoginUrl } = options;
  return browserLogin({
    baseUrl,
    profilePath,
    request,
    signal,
    onNotice,
    openBrowser,
    onLoginUrl,
    timeoutMs,
  });
}
/**
 * A script that runs `opengen login && …` must stop while nobody has approved. `login --no-wait` is
 * asked only to start a sign-in, so it succeeds once the link and the code are there.
 */
export function resultExitCode(args: string[], result: unknown): 0 | 1 {
  const { connected, status } = Object(result) as { connected?: unknown; status?: unknown };
  if (connected !== false) return 0;
  const unfinished = status === 'approval_required' && !args.includes('--no-wait');
  return unfinished || status === 'waiting' ? 1 : 0;
}
async function jsonInput(
  path: string | undefined,
  inline: string | undefined,
  stdin: AsyncIterable<Uint8Array>,
): Promise<unknown> {
  let text: string;
  if (path)
    text = (
      await readBounded(path === '-' ? stdin : createReadStream(resolve(path)), 1_000_000)
    ).toString();
  else if (inline) text = inline;
  else return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Input must contain valid JSON. The private input was not printed.');
  }
}

export async function runCommand(args: string[], options: CommandOptions = {}): Promise<unknown> {
  if (args[0] === 'bind') return runBindingCommand(args.slice(1));
  const { values, positionals } = (() => {
    try {
      return parseArgs({
        args,
        allowPositionals: true,
        options: {
          help: { type: 'boolean' },
          model: { type: 'string' },
          route: { type: 'string' },
          modality: { type: 'string' },
          provider: { type: 'string' },
          region: { type: 'string' },
          family: { type: 'string' },
          operation: { type: 'string' },
          'input-role': { type: 'string' },
          collection: { type: 'string' },
          input: { type: 'string' },
          script: { type: 'string' },
          duration: { type: 'string' },
          resolution: { type: 'string' },
          'aspect-ratio': { type: 'string' },
          'idempotency-key': { type: 'string' },
          'media-type': { type: 'string' },
          'media-type-prefix': { type: 'string' },
          state: { type: 'string' },
          status: { type: 'string' },
          project: { type: 'string' },
          open: { type: 'boolean' },
          limit: { type: 'string' },
          cursor: { type: 'string' },
          'timeout-ms': { type: 'string' },
          device: { type: 'boolean' },
          'no-wait': { type: 'boolean' },
          resume: { type: 'boolean' },
          'poll-interval-ms': { type: 'string' },
          wait: { type: 'string' },
          'wait-ms': { type: 'string' },
        },
      });
    } catch {
      throw new Error('Invalid arguments. Run opengen --help; private arguments were not printed.');
    }
  })();
  if (values.help) return help;
  const [command = 'doctor', action, id] = positionals;
  const { signal } = options;
  const env = options.env ?? process.env;
  const baseUrl = resolveGatewayUrl(env);
  const environmentToken = resolveGatewayToken(env);
  const loginOptions = { baseUrl, profilePath: options.profilePath, request: options.request };
  if (command === 'login') return login(values, { ...options, baseUrl, env });
  if (command === 'logout')
    return {
      ...(await logout({ profilePath: options.profilePath, request: options.request })),
      environmentTokenConfigured: Boolean(environmentToken),
    };
  if (command === 'collections') {
    const publicClient =
      options.client ?? new OpenGen({ baseUrl, fetch: options.request, clientId: 'opengen-cli' });
    return action
      ? publicClient.collection(action, { signal })
      : publicClient.collections({ signal });
  }
  if (command === 'pricing' && action !== 'estimate') {
    const publicClient =
      options.client ?? new OpenGen({ baseUrl, fetch: options.request, clientId: 'opengen-cli' });
    return publicClient.pricing(
      pricingQuerySchema.parse({
        modelId: values.model,
        routeId: values.route,
        providerId: values.provider,
        endpointRegion: values.region,
        modality: values.modality,
        operation: values.operation,
      }),
      { signal },
    );
  }
  if (command === 'routes') {
    const publicClient =
      options.client ?? new OpenGen({ baseUrl, fetch: options.request, clientId: 'opengen-cli' });
    return publicClient.routes(
      {
        ...(values.model ? { modelId: values.model } : {}),
        ...(values.operation
          ? {
              operation: catalogSearchFiltersSchema.shape.operation
                .unwrap()
                .parse(values.operation),
            }
          : {}),
      },
      { signal },
    );
  }
  const diagnosis = command === 'doctor' || command === 'status';
  let profile;
  try {
    profile =
      environmentToken || (!diagnosis && options.client)
        ? undefined
        : await savedLogin({ ...loginOptions, refresh: !diagnosis });
  } catch (error) {
    if (!diagnosis) throw error;
    const nextBlocker = {
      code: 'credential_unusable',
      message:
        'The saved private profile could not be used. Repair its permissions or sign in again; credentials were not printed or modified.',
      nextCommand: 'opengen login',
    };
    return {
      connected: false,
      authenticated: false,
      authorized: false,
      credentialPresent: true,
      authentication: 'browser',
      baseUrl,
      nextBlocker,
      nextCommand: nextBlocker.nextCommand,
    };
  }
  // Saved access tokens remain inside the transport; commands only return safe summaries.
  const client =
    options.client ??
    new OpenGen({
      baseUrl,
      apiKey: environmentToken ?? profile?.accessToken,
      fetch: options.request,
      clientId: 'opengen-cli',
    });
  if (diagnosis) {
    const summary = {
      baseUrl,
      credentialPresent: Boolean(environmentToken || profile),
      authentication: environmentToken ? 'environment' : profile ? 'browser' : 'none',
    };
    try {
      const report = await client.doctor({ signal });
      if (
        report.authenticated !== true ||
        !report.payingWorkspace?.id ||
        !Array.isArray(report.scopes)
      )
        throw new Error('The gateway did not return a supported diagnosis response.');
      return { ...summary, ...report, connected: true, workspaceId: report.payingWorkspace.id };
    } catch (error) {
      const api = error instanceof OpenGenAPIError ? error : undefined;
      const scopeDenied = api?.status === 403 && api.code === 'insufficient_scope';
      const code =
        api?.status === 401
          ? summary.credentialPresent
            ? 'credential_rejected'
            : 'credential_missing'
          : scopeDenied
            ? 'insufficient_scope'
            : (api?.code ?? 'gateway_unavailable');
      const message =
        api?.status === 401
          ? summary.credentialPresent
            ? 'The gateway rejected this credential. Sign in again or replace the environment token.'
            : `No credential is configured. Sign in to choose the paying workspace and grant scoped access. If this machine has no browser, run opengen login --device. For scripts, ${keysForScripts(new URL(baseUrl).origin)}.`
          : scopeDenied
            ? 'The gateway denied diagnosis for this credential. Read scope is required.'
            : 'The gateway could not validate access. Check the selected origin and deployment; configured credentials do not establish authentication.';
      const nextCommand =
        api?.status === 401 || scopeDenied || !summary.credentialPresent
          ? 'opengen login'
          : 'opengen status';
      const nextBlocker = { code, message, nextCommand };
      return {
        ...summary,
        connected: scopeDenied,
        authenticated: scopeDenied,
        authorized: false,
        verification: { status: api?.status ?? null, code },
        account: null,
        payingWorkspace: null,
        scopes: null,
        balance: null,
        executableRoutes: null,
        nextBlocker,
        nextCommand,
      };
    }
  }
  const withRecovery = <T>(value: T): T | (T & { recovery: ReturnType<typeof jobRecovery> }) =>
    value && typeof value === 'object' && 'id' in value && 'status' in value
      ? { ...value, recovery: jobRecovery(value as unknown as Job, baseUrl) }
      : value;
  /** A Blender script is a file of its own, so it does not have to be packed into JSON by hand. */
  const withScript = async (payload: unknown): Promise<unknown> => {
    if (values.script === undefined) return payload;
    const request = Object(payload) as { input?: object };
    const script = (
      await readBounded(createReadStream(resolve(values.script)), 1_000_000)
    ).toString();
    return { ...request, input: { ...request.input, script } };
  };
  const input = () =>
    jsonInput(
      values.input,
      command === 'generate' ? action : undefined,
      options.stdin ?? process.stdin,
    );
  if (command === 'catalog' && action === 'search')
    return client.search(
      positionals.slice(2).join(' '),
      { signal },
      catalogSearchFiltersSchema.parse({
        modality: values.modality,
        providerId: values.provider,
        region: values.region,
        familyId: values.family,
        operation: values.operation,
        inputRole: values['input-role'],
        collection: values.collection,
      }),
    );
  if (command === 'catalog' && action === 'get') {
    if (!id) throw new Error('Supply a catalog identifier.');
    const catalog = await client.catalog({ signal });
    const result =
      catalog.models.find((entry) => entry.id === canonicalModelId(id)) ??
      resolveCatalogRoute(catalog, id)?.route ??
      catalog.series.find((entry) => entry.id === id) ??
      catalog.deployments.find((entry) => entry.id === id);
    if (!result) throw new Error('Catalog entry not found.');
    return result;
  }
  if (command === 'pricing' && action === 'estimate') {
    const payload = parseGenerationRequest(
      await withScript(await jsonInput(values.input, id, options.stdin ?? process.stdin)),
    );
    return client.estimatePricing(payload, { signal });
  }
  if (command === 'generate') {
    if (!values['idempotency-key'])
      throw new Error(
        'Supply --idempotency-key. Persist it with the original input before submission.',
      );
    let preferWaitSeconds: number | undefined;
    if (values.wait !== undefined) {
      if (!/^\d{1,2}$/.test(values.wait))
        throw new Error('--wait must be an integer between 0 and 25 seconds.');
      const parsedWait = Number.parseInt(values.wait, 10);
      if (parsedWait < 0 || parsedWait > 25)
        throw new Error('--wait must be an integer between 0 and 25 seconds.');
      preferWaitSeconds = parsedWait;
    }
    return withRecovery(
      await client.submit(parseGenerationRequest(await withScript(await input())), {
        idempotencyKey: values['idempotency-key'],
        ...(preferWaitSeconds !== undefined ? { preferWaitSeconds } : {}),
        signal,
      }),
    );
  }
  if (command === 'call') {
    if (!action || !Object.hasOwn(operationTargets, action))
      throw new Error(
        'Unknown registered operation. Inspect /openapi.json; arbitrary URL targets are not accepted.',
      );
    if (positionals.length > 2)
      throw new Error(
        'Read registered-operation input from --input <private.json|->, not inline argv.',
      );
    const requestOptions = { signal, idempotencyKey: values['idempotency-key'] } as SubmitOptions;
    let payload = await input();
    if (action === 'media.generate') payload = parseGenerationRequest(payload);
    if (action === 'worldSessions.create') {
      const { heartbeatTimeoutSeconds, ...envelope } =
        worldSessionCreateRequestSchema.parse(payload);
      const validated = parseGenerationRequest({ ...envelope, operation: 'world-session' });
      payload = {
        ...validated,
        ...(heartbeatTimeoutSeconds !== undefined ? { heartbeatTimeoutSeconds } : {}),
      };
    }
    if (action === 'jobs.list') {
      return client.listJobsPage(payload as JobHistoryQuery, { signal });
    }
    const { data, meta } = await client.callWithMeta(
      action as RegisteredOperation,
      payload as never,
      requestOptions,
    );
    if (
      meta.nextCursor !== null &&
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      !('nextCursor' in data)
    ) {
      return { ...(data as Record<string, unknown>), nextCursor: meta.nextCursor };
    }
    return action === 'media.generate' ? withRecovery(data) : data;
  }
  if (command === 'upload') {
    if (!action)
      throw new Error(
        'Supply a supported private image, video, audio, PDF document, or .glb 3D model file.',
      );
    const file = resolve(action);
    const mediaType = values['media-type'] ?? mediaTypes.get(extname(file).toLowerCase());
    if (!mediaType || ![...mediaTypes.values(), 'audio/webm'].includes(mediaType))
      throw new Error(
        'Upload a supported PNG/JPEG/WebP image, MP4/WebM video, MPEG/WAV/Ogg/FLAC/MP4/WebM audio, PDF document, or glTF binary (.glb / model/gltf-binary); use --media-type for an exact supported container.',
      );
    const metadata = await stat(file);
    if (!metadata.isFile() || metadata.size < 1 || metadata.size > uploadLimit)
      throw new Error('Upload must be a regular nonempty file of at most 100 MiB.');
    const bytes = await readBounded(createReadStream(file), uploadLimit);
    signal?.throwIfAborted();
    const prepared = await client.prepareUpload(mediaType, bytes.byteLength, { signal });
    try {
      const response = await (options.uploadFetch ?? fetch)(prepared.uploadUrl, {
        method: 'PUT',
        headers: prepared.headers,
        body: new Uint8Array(bytes),
        signal,
        redirect: 'error',
      });
      if (!response.ok) throw new Error('Object storage rejected the upload.');
      const complete = await client.call('assets.complete', { key: prepared.key }, { signal });
      if (
        complete.state !== 'ready' ||
        complete.assetKey !== prepared.key ||
        complete.deletionPending ||
        complete.mediaType !== mediaType ||
        (complete.expiresAt !== null &&
          (!Number.isFinite(Date.parse(complete.expiresAt)) ||
            Date.parse(complete.expiresAt) <= Date.now()))
      )
        throw new Error(
          'Upload is not a ready, retained owned input. Inspect the same asset before generation.',
        );
      return {
        asset: { assetKey: prepared.key },
        mediaType: complete.mediaType,
        byteLength: bytes.byteLength,
      };
    } catch {
      try {
        await client.call('assets.delete', { key: prepared.key });
      } catch {
        /* Best-effort removal; never start generation or repeat the upload. */
      }
      throw new Error(
        'Upload did not complete. No generation was submitted; storage credentials and response details were not printed.',
      );
    }
  }
  if (command === 'assets' && action === 'list') {
    let limit: number | undefined;
    if (values.limit !== undefined) {
      if (!/^[1-9]\d{0,2}$/.test(values.limit))
        throw new Error('--limit must be an integer between 1 and 100.');
      limit = Number.parseInt(values.limit, 10);
      if (limit < 1 || limit > 100)
        throw new Error('--limit must be an integer between 1 and 100.');
    }
    if (values.state !== undefined && !values.state.length)
      throw new Error('--state must be a nonempty asset state.');
    if (values['media-type-prefix'] !== undefined && !values['media-type-prefix'].length)
      throw new Error(
        '--media-type-prefix must be one of image/, video/, audio/, application/pdf, or model/gltf-binary.',
      );
    if (values.cursor !== undefined && !values.cursor.length)
      throw new Error('--cursor must be a nonempty pagination cursor.');
    return client.listAssets(
      {
        ...(values.state !== undefined ? { state: values.state as OwnedAssetState } : {}),
        ...(values['media-type-prefix'] !== undefined
          ? { mediaTypePrefix: values['media-type-prefix'] as OwnedAssetMediaPrefix }
          : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(values.cursor !== undefined ? { cursor: values.cursor } : {}),
      },
      { signal },
    );
  }
  if (command === 'world') {
    if (action === 'start') {
      if (!values['idempotency-key'])
        throw new Error(
          'Supply --idempotency-key. Persist it with the original input before starting a world session.',
        );
      const raw = await jsonInput(values.input, id, options.stdin ?? process.stdin);
      const { heartbeatTimeoutSeconds, ...envelope } = worldSessionCreateRequestSchema.parse(raw);
      const validated = parseGenerationRequest({ ...envelope, operation: 'world-session' });
      const createPayload: WorldSessionCreateRequest = {
        modelId: validated.modelId,
        operation: 'world-session',
        input: validated.input,
        ...(validated.billing !== undefined ? { billing: validated.billing } : {}),
        ...(validated.feeAcceptance !== undefined
          ? { feeAcceptance: validated.feeAcceptance }
          : {}),
        ...(validated.routing !== undefined ? { routing: validated.routing } : {}),
        ...(validated.routeId !== undefined ? { routeId: validated.routeId } : {}),
        ...(validated.maxCostMicros !== undefined
          ? { maxCostMicros: validated.maxCostMicros }
          : {}),
        ...(heartbeatTimeoutSeconds !== undefined ? { heartbeatTimeoutSeconds } : {}),
        ...(validated.metadata !== undefined ? { metadata: validated.metadata } : {}),
      };
      const session = await client.worldSessions.create(createPayload, {
        idempotencyKey: values['idempotency-key'],
        signal,
      });
      if (values.open && session.playgroundUrl) {
        try {
          const parsed =
            session.playgroundUrl.startsWith('/') && !session.playgroundUrl.startsWith('//')
              ? new URL(session.playgroundUrl, baseUrl)
              : new URL(session.playgroundUrl);
          if (
            (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
            !parsed.username &&
            !parsed.password
          ) {
            await (options.openBrowser ?? openBrowser)(parsed.href);
          }
        } catch {
          // Never throw after a paid session has already been created.
        }
      }
      return session;
    }
    if (action === 'recover') {
      if (!values['idempotency-key'])
        throw new Error('Supply the original persisted --idempotency-key for read-only lookup.');
      try {
        return await client.worldSessions.lookup(values['idempotency-key'], { signal });
      } catch (error) {
        throw new SubmissionUncertainError(
          values['idempotency-key'],
          error instanceof OpenGenAPIError ? error.status : undefined,
          error,
          undefined,
          {
            operation: 'worldSessions.create',
            recoveryOperation: 'worldSessions.lookup',
            recoveryPath: '/v1/world-sessions/lookup',
          },
        );
      }
    }
    if (action === 'list') {
      let limit: number | undefined;
      if (values.limit !== undefined) {
        if (!/^[1-9]\d{0,2}$/.test(values.limit))
          throw new Error('--limit must be an integer between 1 and 100.');
        limit = Number.parseInt(values.limit, 10);
        if (limit < 1 || limit > 100)
          throw new Error('--limit must be an integer between 1 and 100.');
      }
      const query = worldSessionListQuerySchema.parse({
        ...(values.status !== undefined ? { status: values.status } : {}),
        ...(values.model !== undefined ? { modelId: values.model } : {}),
        ...(values.provider !== undefined ? { providerId: values.provider } : {}),
        ...(values.project !== undefined ? { project: values.project } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(values.cursor !== undefined ? { cursor: values.cursor } : {}),
      });
      return client.worldSessions.list(query, { signal });
    }
    if (action === 'get') {
      if (!id) throw new Error('Supply the existing world session ID.');
      return client.worldSessions.get(id, { signal });
    }
    if (action === 'end') {
      if (!id) throw new Error('Supply the existing world session ID.');
      return client.worldSessions.end(id, { signal });
    }
    throw new Error('Unknown world command. Use start, get, recover, list, or end.');
  }
  if (command === 'comparison') {
    if (action === 'recover') {
      if (!values['idempotency-key'])
        throw new Error('Supply the original persisted --idempotency-key for read-only lookup.');
      try {
        return await client.lookupComparison(values['idempotency-key'], { signal });
      } catch (error) {
        throw new SubmissionUncertainError(
          values['idempotency-key'],
          error instanceof OpenGenAPIError ? error.status : undefined,
          error,
          undefined,
          {
            operation: 'comparisons.create',
            recoveryOperation: 'comparisons.lookup',
            recoveryPath: '/v1/comparisons/lookup',
          },
        );
      }
    }
  }
  if (command === 'media') {
    if (action === 'check-script') {
      if (values.script === undefined)
        throw new Error('Supply the Blender script: --script <scene.py>.');
      if (values.duration !== undefined && !/^\d{1,2}$/.test(values.duration))
        throw new Error('--duration must be whole seconds from 1 to 30.');
      const {
        input: { script },
      } = (await withScript({})) as { input: { script: string } };
      const idempotencyKey = values['idempotency-key'] ?? randomUUID();
      let task = await client.call(
        'media.checkScript',
        {
          script,
          ...(values.duration !== undefined ? { duration: Number(values.duration) } : {}),
          ...(values.resolution !== undefined
            ? { resolution: values.resolution as CheckScriptRequest['resolution'] }
            : {}),
          ...(values['aspect-ratio'] !== undefined
            ? { aspectRatio: values['aspect-ratio'] as CheckScriptRequest['aspectRatio'] }
            : {}),
        },
        // Nothing is charged, so a lost answer costs no more than another check.
        { idempotencyKey, signal },
      );
      // Later than this, no worker is running. The task can still be read with `media task <id>`.
      const deadline = Date.now() + 15 * 60_000;
      try {
        while ((task.status === 'queued' || task.status === 'running') && Date.now() < deadline)
          task = await client.call('media.getTask', { id: task.id, waitMs: 25_000 }, { signal });
      } catch (error) {
        // The check goes on without this command, so its ID has to reach the user.
        throw new SubmissionUncertainError(
          idempotencyKey,
          error instanceof OpenGenAPIError ? error.status : undefined,
          error,
          task.id,
          { operation: 'media.checkScript' },
        );
      }
      return task;
    }
    if (action === 'recover') {
      if (!values['idempotency-key'])
        throw new Error('Supply the original persisted --idempotency-key for read-only lookup.');
      try {
        return await client.lookupMediaTask(values['idempotency-key'], { signal });
      } catch (error) {
        throw new SubmissionUncertainError(
          values['idempotency-key'],
          error instanceof OpenGenAPIError ? error.status : undefined,
          error,
          undefined,
          {
            operation: 'media.inspect',
            recoveryOperation: 'media.lookupTask',
            recoveryPath: '/v1/media/tasks/lookup',
          },
        );
      }
    }
    if (action === 'task') {
      if (!id) throw new Error('Supply the existing media task ID.');
      const waitMsRaw = values['wait-ms'];
      let waitMs: number | undefined;
      if (waitMsRaw !== undefined) {
        if (!/^\d+$/.test(waitMsRaw) || Number(waitMsRaw) > 25_000) {
          throw new Error('--wait-ms must be an integer between 0 and 25000.');
        }
        waitMs = Number(waitMsRaw);
      }
      return client.call(
        'media.getTask',
        { id, ...(waitMs !== undefined ? { waitMs } : {}) },
        { signal },
      );
    }
  }
  if (command === 'job') {
    if (action === 'recover') {
      if (!values['idempotency-key'])
        throw new Error('Supply the original persisted --idempotency-key for read-only lookup.');
      try {
        return withRecovery(await client.lookupJob(values['idempotency-key'], { signal }));
      } catch (error) {
        throw new SubmissionUncertainError(
          values['idempotency-key'],
          error instanceof OpenGenAPIError ? error.status : undefined,
          error,
        );
      }
    }
    if (!id) throw new Error('Supply the existing job ID.');
    if (action === 'get') {
      try {
        return withRecovery(await client.job(id, { signal }));
      } catch (error) {
        throw new JobWaitError(id, undefined, Boolean(signal?.aborted), error);
      }
    }
    if (action === 'cancel') return withRecovery(await client.cancel(id, { signal }));
    if (action === 'purge-outputs') {
      if (positionals.length > 3) throw new Error('Usage: opengen job purge-outputs <id>');
      return client.purgeJobOutputs(id, { signal });
    }
    if (action === 'wait' || action === 'resume')
      return withRecovery(
        await client.wait(id, {
          signal,
          ...(values['timeout-ms'] ? { timeoutMs: Number(values['timeout-ms']) } : {}),
          ...(values['poll-interval-ms']
            ? { pollIntervalMs: Number(values['poll-interval-ms']) }
            : {}),
        }),
      );
  }
  if (command === 'balance') return client.balance({ signal });
  throw new Error('Unknown command. Run opengen --help.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const controller = new AbortController();
  const stop = () =>
    controller.abort(
      new Error('Client interrupted. Existing provider work was not cancelled or replaced.'),
    );
  process.once('SIGINT', stop);
  const args = process.argv.slice(2);
  try {
    const result = await runCommand(args, {
      onLoginUrl: (url) => console.error(`Complete OpenGen sign-in in your browser: ${url}`),
      onNotice: (text) => console.error(text),
      signal: controller.signal,
    });
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
    process.exitCode = resultExitCode(args, result);
  } catch (error) {
    console.error(
      JSON.stringify(
        serializeCommandError(error, {
          baseUrl: resolveGatewayUrl(process.env),
        }),
        null,
        2,
      ),
    );
    process.exitCode = controller.signal.aborted ? 130 : 1;
  } finally {
    process.removeListener('SIGINT', stop);
  }
}
