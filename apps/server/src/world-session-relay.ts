import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { maxTextTokens } from '@media-router/catalog';
import type { WorldSessionSteeringBudget } from '@media-router/contracts';
import {
  createPublicPinnedWebSocket,
  GOOGLE_GENIE_API_REVISION,
  WebSocketHandshakeError,
  type ManagedGoogleRelayClaim,
  type ManagedRelayOutcome,
  type PublicWebSocketConnector,
} from '@media-router/engine';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const RELAY_PATH_PATTERN =
  /^\/v1\/world-sessions\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/relay$/i;
export const WORLD_SESSION_RELAY_SUBPROTOCOL = 'opengen-relay-v1';
export const WORLD_SESSION_RELAY_TICKET_PREFIX = 'opengen-ticket.';
const RELAY_TICKET_PATTERN = /^[a-f0-9]{64}$/i;
const MAX_CLIENT_MESSAGE_BYTES = 4_096;
const MAX_CONTROL_PAYLOAD_BYTES = 125;
const MAX_CLIENT_BUFFER_DROP_VIDEO_BYTES = 2 * 1024 * 1024;
const MAX_CLIENT_BUFFER_CLOSE_BYTES = 8 * 1024 * 1024;
const TERMINAL_EVENT_GRACE_MS = 5_000;
const CONNECT_TIMEOUT_MS = 20_000;
const STATUS_POLL_MS = 1_000;
/** A client that does not close its side is dropped after this long. */
const CLIENT_CLOSE_GRACE_MS = 2_000;
/** Cloud platforms commonly kill a process ten seconds after asking it to stop. */
const SHUTDOWN_GRACE_MS = 8_000;
const SAFE_ERROR_CODE_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
const TERMINAL_GOOGLE_SERVER_EVENTS = new Set([
  'interaction.completed',
  'interaction.cancelled',
  'interaction.canceled',
]);

const ALLOWED_USER_ACTION_KINDS = new Set(['key_down', 'key_up', 'key_click']);
const ALLOWED_USER_ACTION_INPUTS = new Set([
  'key_w',
  'key_a',
  'key_s',
  'key_d',
  'arrow_up',
  'arrow_down',
  'arrow_left',
  'arrow_right',
]);

export interface ManagedGenieRelayState {
  usedSteeringInputTokens: number;
  userActionCount: number;
}

export type ManagedGenieRelayEvaluation =
  | {
      ok: true;
      kind: 'forward' | 'terminate';
      payload: string;
      remainingSteeringInputTokens?: number;
    }
  | {
      ok: false;
      code: string;
      message: string;
      remainingSteeringInputTokens?: number;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

/**
 * Extracts session ID and single-use relay ticket from the WebSocket upgrade request.
 * Tickets are passed via Sec-WebSocket-Protocol (`opengen-relay-v1, opengen-ticket.<hex>`)
 * so credentials never appear in URL query strings, HTTP access logs, or referrers.
 */
export function parseRelayUpgradeRequest(
  rawUrl: string | undefined,
  protocolHeader: string | string[] | undefined,
): { sessionId: string; relayToken: string } | null {
  if (!rawUrl) return null;
  let pathname: string;
  try {
    pathname = new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    return null;
  }
  const match = RELAY_PATH_PATTERN.exec(pathname);
  if (!match) return null;
  const sessionId = match[1]!;

  const headerValue = Array.isArray(protocolHeader) ? protocolHeader.join(',') : protocolHeader;
  if (!headerValue) return null;
  const tokens = headerValue
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!tokens.includes(WORLD_SESSION_RELAY_SUBPROTOCOL)) return null;
  const ticketTokens = tokens.filter((part) => part.startsWith(WORLD_SESSION_RELAY_TICKET_PREFIX));
  if (ticketTokens.length !== 1) return null;
  const relayToken = ticketTokens[0]!.slice(WORLD_SESSION_RELAY_TICKET_PREFIX.length);
  if (!RELAY_TICKET_PATTERN.test(relayToken)) return null;
  return { sessionId, relayToken };
}

/**
 * Validates and meters one client-to-upstream Genie 4 JSON event against the exact
 * server-enforced steering & user-action ceilings used by `googleGenie4BoundedQuote`.
 */
export function evaluateManagedGenieClientEvent(
  rawText: string,
  state: ManagedGenieRelayState,
  budget: WorldSessionSteeringBudget,
): ManagedGenieRelayEvaluation {
  if (Buffer.byteLength(rawText, 'utf8') > MAX_CLIENT_MESSAGE_BYTES) {
    return {
      ok: false,
      code: 'relay_message_too_large',
      message: `Client event exceeds the ${MAX_CLIENT_MESSAGE_BYTES}-byte managed relay limit.`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      code: 'invalid_relay_json',
      message: 'Client relay frames must contain valid JSON objects.',
    };
  }
  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      code: 'invalid_relay_event',
      message: 'Client relay frames must contain a JSON object with event_type.',
    };
  }
  const eventType = parsed.event_type;
  if (eventType === 'user_action') {
    const keys = Object.keys(parsed);
    if (keys.some((k) => k !== 'event_type' && k !== 'action' && k !== 'input')) {
      return {
        ok: false,
        code: 'invalid_user_action',
        message: 'user_action events may only include event_type, action, and input.',
      };
    }
    const action = parsed.action;
    const input = parsed.input;
    if (
      typeof action !== 'string' ||
      !ALLOWED_USER_ACTION_KINDS.has(action) ||
      typeof input !== 'string' ||
      !ALLOWED_USER_ACTION_INPUTS.has(input)
    ) {
      return {
        ok: false,
        code: 'invalid_user_action',
        message: 'Unsupported user_action action or key input.',
      };
    }
    if (state.userActionCount + 1 > budget.maxUserActionEvents) {
      return {
        ok: false,
        code: 'user_action_budget_exceeded',
        message: `Session reached its managed limit of ${budget.maxUserActionEvents} keyboard/camera actions.`,
      };
    }
    state.userActionCount += 1;
    return {
      ok: true,
      kind: 'forward',
      payload: JSON.stringify({ event_type: 'user_action', action, input }),
    };
  }

  if (eventType === 'input') {
    const keys = Object.keys(parsed);
    if (keys.some((k) => k !== 'event_type' && k !== 'content')) {
      return {
        ok: false,
        code: 'invalid_steering_event',
        message: 'Steering input events may only include event_type and text content.',
      };
    }
    const content = parsed.content;
    if (!Array.isArray(content) || content.length !== 1 || !isPlainObject(content[0])) {
      return {
        ok: false,
        code: 'invalid_steering_event',
        message: 'Managed steering input must provide exactly one text content item.',
      };
    }
    const part = content[0];
    const partKeys = Object.keys(part);
    if (
      partKeys.some((k) => k !== 'type' && k !== 'text') ||
      part.type !== 'text' ||
      typeof part.text !== 'string'
    ) {
      return {
        ok: false,
        code: 'invalid_steering_event',
        message: 'Managed steering input supports text content only (no images or binary parts).',
      };
    }
    const trimmed = part.text.trim();
    if (!trimmed) {
      return {
        ok: false,
        code: 'invalid_steering_event',
        message: 'Steering prompt text must be non-empty.',
      };
    }
    const byteLength = Buffer.byteLength(trimmed, 'utf8');
    if (byteLength > budget.maxSteeringMessageBytes) {
      return {
        ok: false,
        code: 'steering_message_too_long',
        message: `Steering prompt exceeds the ${budget.maxSteeringMessageBytes}-byte single-message ceiling.`,
        remainingSteeringInputTokens: Math.max(
          0,
          budget.maxSteeringInputTokens - state.usedSteeringInputTokens,
        ),
      };
    }
    // Use the exact conservative UTF-8 byte-fallback token ceiling used by googleGenie4BoundedQuote.
    const tokenCost = maxTextTokens(trimmed);
    if (state.usedSteeringInputTokens + tokenCost > budget.maxSteeringInputTokens) {
      return {
        ok: false,
        code: 'steering_budget_exceeded',
        message: `Steering prompt exceeds the remaining managed steering token budget (${Math.max(0, budget.maxSteeringInputTokens - state.usedSteeringInputTokens)}/${budget.maxSteeringInputTokens} tokens remaining).`,
        remainingSteeringInputTokens: Math.max(
          0,
          budget.maxSteeringInputTokens - state.usedSteeringInputTokens,
        ),
      };
    }
    state.usedSteeringInputTokens += tokenCost;
    return {
      ok: true,
      kind: 'forward',
      payload: JSON.stringify({
        event_type: 'input',
        content: [{ type: 'text', text: trimmed }],
      }),
      remainingSteeringInputTokens: budget.maxSteeringInputTokens - state.usedSteeringInputTokens,
    };
  }

  if (eventType === 'interaction.complete' || eventType === 'interaction.cancel') {
    if (Object.keys(parsed).length !== 1) {
      return {
        ok: false,
        code: 'invalid_relay_event',
        message: 'Lifecycle termination events may not include extra properties.',
      };
    }
    return {
      ok: true,
      kind: 'terminate',
      payload: JSON.stringify({ event_type: eventType }),
    };
  }

  return {
    ok: false,
    code: 'unsupported_relay_event',
    message:
      eventType === 'world_setup'
        ? 'world_setup is sent automatically by OpenGen and cannot be sent by managed relay clients.'
        : 'Unsupported client event_type for managed Genie 4 relay.',
  };
}

function encodeServerFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.byteLength;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = length;
  } else if (length <= 0xffff) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendServerText(socket: Duplex, text: string): void {
  if (socket.destroyed || !socket.writable) return;
  socket.write(encodeServerFrame(0x1, Buffer.from(text, 'utf8')));
}

function sendServerClose(socket: Duplex, code = 1000, reason = ''): void {
  if (socket.destroyed || !socket.writable) return;
  const reasonBuf = Buffer.from(reason, 'utf8').subarray(0, 120);
  const payload = Buffer.allocUnsafe(2 + reasonBuf.byteLength);
  payload.writeUInt16BE(code, 0);
  reasonBuf.copy(payload, 2);
  socket.write(encodeServerFrame(0x8, payload));
}

function writeHttpRejection(socket: Duplex, status: number, text: string): void {
  if (!socket.destroyed && socket.writable) {
    socket.end(
      `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n`,
    );
  } else {
    socket.destroy();
  }
}

interface ParsedClientCallbacks {
  onText: (text: string) => void;
  onPing: (payload: Buffer) => void;
  onClose: (code: number) => void;
  onProtocolError: (code: number, reason: string) => void;
}

function createClientFrameParser(callbacks: ParsedClientCallbacks) {
  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let fragmentedOpcode: number | null = null;
  let fragmentedChunks: Buffer[] = [];
  let fragmentedBytes = 0;

  return (chunk: Buffer) => {
    buffer = buffer.byteLength ? Buffer.concat([buffer, chunk]) : chunk;
    while (buffer.byteLength >= 2) {
      const b0 = buffer[0]!;
      const b1 = buffer[1]!;
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let length = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0 || !masked) {
        callbacks.onProtocolError(1002, 'Invalid WebSocket frame framing.');
        return;
      }
      const isControl = opcode >= 0x8;
      if (isControl && (!fin || length > MAX_CONTROL_PAYLOAD_BYTES)) {
        callbacks.onProtocolError(1002, 'Invalid WebSocket control frame.');
        return;
      }
      if (length === 126) {
        if (buffer.byteLength < offset + 2) return;
        length = buffer.readUInt16BE(offset);
        offset += 2;
      } else if (length === 127) {
        if (buffer.byteLength < offset + 8) return;
        const bigLen = buffer.readBigUInt64BE(offset);
        offset += 8;
        if (bigLen > BigInt(MAX_CLIENT_MESSAGE_BYTES)) {
          callbacks.onProtocolError(1009, 'Client message exceeds relay frame limit.');
          return;
        }
        length = Number(bigLen);
      }

      if (!isControl && length > MAX_CLIENT_MESSAGE_BYTES) {
        callbacks.onProtocolError(1009, 'Client message exceeds relay frame limit.');
        return;
      }

      if (buffer.byteLength < offset + 4 + length) return;
      const maskKey = buffer.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.allocUnsafe(length);
      for (let i = 0; i < length; i += 1) {
        payload[i] = buffer[offset + i]! ^ maskKey[i & 3]!;
      }
      buffer = buffer.subarray(offset + length);

      if (opcode === 0x8) {
        const code = payload.byteLength >= 2 ? payload.readUInt16BE(0) : 1000;
        callbacks.onClose(code);
        return;
      }
      if (opcode === 0x9) {
        callbacks.onPing(payload);
        continue;
      }
      if (opcode === 0xa) {
        continue;
      }
      if (opcode === 0x2) {
        callbacks.onProtocolError(1003, 'Binary frames are unsupported on the Genie 4 relay.');
        return;
      }
      if (opcode !== 0x0 && opcode !== 0x1) {
        callbacks.onProtocolError(1002, 'Unsupported WebSocket opcode.');
        return;
      }
      if (opcode === 0x0) {
        if (fragmentedOpcode === null) {
          callbacks.onProtocolError(1002, 'Unexpected continuation frame.');
          return;
        }
        fragmentedBytes += payload.byteLength;
        if (fragmentedBytes > MAX_CLIENT_MESSAGE_BYTES) {
          callbacks.onProtocolError(1009, 'Fragmented message exceeds relay limit.');
          return;
        }
        fragmentedChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(fragmentedChunks, fragmentedBytes);
          fragmentedOpcode = null;
          fragmentedChunks = [];
          fragmentedBytes = 0;
          try {
            callbacks.onText(utf8Decoder.decode(full));
          } catch {
            callbacks.onProtocolError(1007, 'Invalid UTF-8 text payload.');
            return;
          }
        }
        continue;
      }
      if (fragmentedOpcode !== null) {
        callbacks.onProtocolError(1002, 'Expected continuation frame.');
        return;
      }
      if (!fin) {
        fragmentedOpcode = opcode;
        fragmentedChunks = [payload];
        fragmentedBytes = payload.byteLength;
        continue;
      }
      try {
        callbacks.onText(utf8Decoder.decode(payload));
      } catch {
        callbacks.onProtocolError(1007, 'Invalid UTF-8 text payload.');
        return;
      }
    }
  };
}

export interface ClassifiedGoogleUpstreamFrame {
  terminal: boolean;
  terminalEventType?: string;
  terminalEvent?: Record<string, unknown>;
  dropEligibleVideoOnly: boolean;
}

/**
 * Classifies one upstream Google Live Interactions JSON frame (either a single ServerEvent
 * object or a batched `{ events: [...] }` ServerEventBatch) for backpressure and terminal
 * lifecycle handling without ever dropping audio, error, or terminal frames.
 */
export function classifyGoogleUpstreamFrame(rawText: string): ClassifiedGoogleUpstreamFrame {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { terminal: false, dropEligibleVideoOnly: false };
  }
  if (!isPlainObject(parsed)) {
    return { terminal: false, dropEligibleVideoOnly: false };
  }
  const events: Record<string, unknown>[] = Array.isArray(parsed.events)
    ? parsed.events.filter(isPlainObject)
    : [parsed];
  if (events.length === 0) {
    return { terminal: false, dropEligibleVideoOnly: false };
  }
  let allVideoDeltas = true;
  for (const event of events) {
    const eventType = typeof event.event_type === 'string' ? event.event_type : '';
    if (TERMINAL_GOOGLE_SERVER_EVENTS.has(eventType)) {
      return {
        terminal: true,
        terminalEventType: eventType,
        terminalEvent: event,
        dropEligibleVideoOnly: false,
      };
    }
    const delta = isPlainObject(event.delta) ? event.delta : null;
    if (eventType !== 'step.delta' || delta?.type !== 'video') {
      allVideoDeltas = false;
    }
  }
  return { terminal: false, dropEligibleVideoOnly: allVideoDeltas };
}

function sanitizeUpstreamPath(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<invalid-url>';
  }
}

function extractSafeUpstreamErrorCode(body: Record<string, unknown>): string | undefined {
  const nestedError = isPlainObject(body.error) ? body.error : null;
  const candidates = [nestedError?.status, nestedError?.code, body.status, body.code];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return String(candidate);
    }
    if (typeof candidate === 'string' && SAFE_ERROR_CODE_PATTERN.test(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function extractSafeErrorMetadata(error: unknown): { errorName: string; errorCode?: string } {
  const errorName =
    error instanceof Error && SAFE_ERROR_CODE_PATTERN.test(error.name)
      ? error.name
      : 'UnknownError';
  const rawCode =
    error && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
  const errorCode =
    typeof rawCode === 'string' && SAFE_ERROR_CODE_PATTERN.test(rawCode)
      ? rawCode
      : typeof rawCode === 'number' && Number.isFinite(rawCode)
        ? String(rawCode)
        : undefined;
  return { errorName, ...(errorCode ? { errorCode } : {}) };
}

function decodeUpstreamMessageText(
  msg: { type: 'text'; data: string } | { type: 'binary'; data: Buffer },
): string | null {
  if (msg.type === 'text') return msg.data;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(msg.data);
  } catch {
    return null;
  }
}

export interface ManagedWorldSessionRelayBackend {
  claimManagedGoogleRelay?(
    sessionId: string,
    relayToken: string,
  ): Promise<ManagedGoogleRelayClaim | null>;
  endWorldSession?(workspaceId: string, id: string, relay?: ManagedRelayOutcome): Promise<unknown>;
  getWorldSession?(workspaceId: string, id: string): Promise<{ status: string } | null>;
}

export function attachManagedWorldSessionRelay(
  app: FastifyInstance,
  options: {
    engine?: ManagedWorldSessionRelayBackend;
    connectUpstream?: PublicWebSocketConnector;
    /** How long to wait for the provider's terminal event once a session stops. */
    terminalEventGraceMs?: number;
    connectTimeoutMs?: number;
  },
): void {
  const clientSockets = new Set<Duplex>();
  const stopRunningRelay = new Set<() => void>();
  const openRelays = new Set<Promise<void>>();
  const connectUpstream = options.connectUpstream ?? createPublicPinnedWebSocket();

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    clientSockets.add(socket);
    socket.once('close', () => clientSockets.delete(socket));
    // Node removes its own listeners before an upgrade: a reset would end the process, and a client
    // that hangs up would leave the socket half open. 'close' follows both.
    socket.on('error', () => {});
    socket.once('end', () => socket.destroy());

    const rawUrl = req.url ?? '';
    let pathname = '';
    try {
      pathname = new URL(rawUrl, 'http://localhost').pathname;
    } catch {
      // Answered like any other unknown path.
    }
    if (!RELAY_PATH_PATTERN.test(pathname)) {
      writeHttpRejection(socket, 404, 'Not Found');
      return;
    }

    const relay = (async () => {
      const upgradeHeader = String(req.headers.upgrade ?? '').toLowerCase();
      const wsVersion = String(req.headers['sec-websocket-version'] ?? '');
      const wsKey =
        typeof req.headers['sec-websocket-key'] === 'string'
          ? req.headers['sec-websocket-key'].trim()
          : '';
      if (upgradeHeader !== 'websocket' || wsVersion !== '13' || !wsKey) {
        writeHttpRejection(socket, 400, 'Bad Request');
        return;
      }
      const parsed = parseRelayUpgradeRequest(rawUrl, req.headers['sec-websocket-protocol']);
      if (!parsed) {
        writeHttpRejection(socket, 401, 'Unauthorized');
        return;
      }
      if (!options.engine?.claimManagedGoogleRelay) {
        writeHttpRejection(socket, 503, 'Service Unavailable');
        return;
      }

      const claimedAt = new Date();
      let claim: ManagedGoogleRelayClaim | null;
      try {
        claim = await options.engine.claimManagedGoogleRelay(parsed.sessionId, parsed.relayToken);
      } catch (error) {
        app.log?.warn(
          {
            sessionId: parsed.sessionId,
            stage: 'claim',
            ...extractSafeErrorMetadata(error),
          },
          'Managed world session relay failed to claim session ticket',
        );
        writeHttpRejection(socket, 502, 'Bad Gateway');
        return;
      }
      if (!claim) {
        writeHttpRejection(socket, 401, 'Unauthorized');
        return;
      }

      const { workspaceId, sessionId } = claim;
      const reportEnd = async (outcome: ManagedRelayOutcome) => {
        await options.engine?.endWorldSession?.(workspaceId, sessionId, outcome).catch(() => {});
      };
      if (socket.destroyed) {
        await reportEnd({ endedAt: claimedAt });
        return;
      }

      const abortController = new AbortController();
      const onEarlyClose = () => abortController.abort();
      socket.once('close', onEarlyClose);
      const upstreamPath = sanitizeUpstreamPath(claim.upstreamWsUrl);
      const upstreamHeaders: Record<string, string> = {
        'api-revision': GOOGLE_GENIE_API_REVISION,
        ...(claim.upstreamHeaders ?? {}),
      };
      // The connector's own timeoutMs would also cut the connection once it is in use.
      const connectTimer = setTimeout(
        () => abortController.abort(new DOMException('Connecting timed out.', 'TimeoutError')),
        options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
      );
      let upstream: Awaited<ReturnType<PublicWebSocketConnector>>;
      try {
        upstream = await connectUpstream(claim.upstreamWsUrl, upstreamHeaders, {
          signal: abortController.signal,
        }).finally(() => clearTimeout(connectTimer));
      } catch (error) {
        socket.off('close', onEarlyClose);
        if (error instanceof WebSocketHandshakeError) {
          const upstreamCode = extractSafeUpstreamErrorCode(error.body);
          app.log?.warn(
            {
              sessionId: claim.sessionId,
              stage: 'upstream_handshake',
              upstreamPath,
              httpStatus: error.status,
              ...(upstreamCode ? { upstreamCode } : {}),
            },
            'Managed world session relay upstream WebSocket handshake rejected',
          );
        } else {
          app.log?.warn(
            {
              sessionId: claim.sessionId,
              stage: 'upstream_connect',
              upstreamPath,
              ...extractSafeErrorMetadata(error),
            },
            'Managed world session relay upstream WebSocket connection failed',
          );
        }
        await reportEnd({ endedAt: claimedAt });
        writeHttpRejection(socket, 502, 'Bad Gateway');
        return;
      }
      socket.off('close', onEarlyClose);
      if (socket.destroyed || !socket.writable) {
        try {
          upstream.close(1000);
        } catch {
          // Ignore close error.
        }
        await reportEnd({ endedAt: claimedAt });
        return;
      }

      const acceptKey = createHash('sha1').update(`${wsKey}${WS_MAGIC_GUID}`).digest('base64');
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${acceptKey}`,
          `Sec-WebSocket-Protocol: ${WORLD_SESSION_RELAY_SUBPROTOCOL}`,
          'Cache-Control: no-store',
          '',
          '',
        ].join('\r\n'),
      );

      const relayState: ManagedGenieRelayState = {
        usedSteeringInputTokens: 0,
        userActionCount: 0,
      };
      let clientTerminating = false;
      // The client is no longer served; the relay may still be waiting for Google.
      let stopped = false;
      let endedAt: Date | null = null;
      let reported: Promise<void> | null = null;
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
      let statusTimer: ReturnType<typeof setInterval> | undefined;
      let terminalGraceTimer: ReturnType<typeof setTimeout> | undefined;

      const closeClient = (code: number, reason: string) => {
        if (stopped) return;
        stopped = true;
        clearTimeout(deadlineTimer);
        clearInterval(statusTimer);
        stopRunningRelay.delete(shutDown);
        sendServerClose(socket, code, reason);
        socket.end();
        setTimeout(() => socket.destroy(), CLIENT_CLOSE_GRACE_MS).unref?.();
      };

      const finishRelay = (
        closeCode: number,
        reason: string,
        terminalEvent?: Record<string, unknown>,
      ) => {
        if (reported) return;
        clearTimeout(terminalGraceTimer);
        reported = reportEnd({
          endedAt: endedAt ?? new Date(),
          ...(terminalEvent ? { terminalEvent } : {}),
        });
        try {
          upstream.close(1000);
        } catch {
          // Ignore close errors.
        }
        abortController.abort();
        closeClient(closeCode, reason);
      };

      // Google confirms the end of a session, and what it cost, only on this connection. Hanging up
      // before that leaves the session unconfirmed, so wait for it, but never for long.
      const awaitTerminalEvent = (reason: string) => {
        endedAt ??= new Date();
        terminalGraceTimer ??= setTimeout(
          () => finishRelay(1000, reason),
          options.terminalEventGraceMs ?? TERMINAL_EVENT_GRACE_MS,
        );
        terminalGraceTimer.unref?.();
      };

      /** Stops serving the client and asks Google to complete the interaction. */
      const stopRelay = (closeCode: number, reason: string) => {
        if (stopped) return;
        endedAt ??= new Date();
        closeClient(closeCode, reason);
        if (!clientTerminating) {
          try {
            upstream.sendText(JSON.stringify({ event_type: 'interaction.complete' }));
          } catch {
            finishRelay(closeCode, reason);
            return;
          }
        }
        awaitTerminalEvent(reason);
      };

      const shutDown = () => stopRelay(1001, 'server_shutdown');
      stopRunningRelay.add(shutDown);

      // Anything else that ends the session (the API, a missed heartbeat) ends it here too, also
      // when it was handled by another server.
      statusTimer = setInterval(() => {
        void options.engine
          ?.getWorldSession?.(workspaceId, sessionId)
          .then((session) => {
            if (session && session.status !== 'active' && !clientTerminating) {
              stopRelay(1000, 'session_ended');
            }
          })
          .catch(() => {});
      }, STATUS_POLL_MS);
      statusTimer.unref?.();

      const msUntilDeadline = Math.max(0, claim.deadlineAt.getTime() - Date.now());
      deadlineTimer = setTimeout(() => {
        sendServerText(
          socket,
          JSON.stringify({
            event_type: 'error',
            error: {
              code: 'deadline_reached',
              message: 'World session reached its reserved duration limit.',
            },
          }),
        );
        stopRelay(1000, 'deadline_reached');
      }, msUntilDeadline);
      deadlineTimer.unref?.();

      // 1. Mandatory initial Live Interactions frame binding the socket to upstreamSessionId
      //    (required on /v1beta/interactions/live per @google/genai@3.12.0).
      // 2. Server sends the validated initial world_setup ONCE (prompt + resolved reference_image).
      try {
        upstream.sendText(
          JSON.stringify({
            event_type: 'interaction.connect',
            id: claim.upstreamSessionId,
          }),
        );
        if (claim.worldSetupEvent) {
          upstream.sendText(JSON.stringify(claim.worldSetupEvent));
        }
      } catch (error) {
        app.log?.warn(
          {
            sessionId: claim.sessionId,
            stage: 'upstream_setup',
            upstreamPath,
            ...extractSafeErrorMetadata(error),
          },
          'Managed world session relay failed to send initial interaction.connect/world_setup',
        );
        finishRelay(1011, 'upstream_setup_failed');
        await reported;
        return;
      }

      const feedClientBytes = createClientFrameParser({
        onText: (rawText) => {
          if (clientTerminating) {
            sendServerText(
              socket,
              JSON.stringify({
                event_type: 'error',
                error: {
                  code: 'session_terminating',
                  message: 'World session is already completing and cannot accept further input.',
                },
              }),
            );
            return;
          }
          const decision = evaluateManagedGenieClientEvent(
            rawText,
            relayState,
            claim.steeringBudget,
          );
          if (!decision.ok) {
            sendServerText(
              socket,
              JSON.stringify({
                event_type: 'error',
                error: {
                  code: decision.code,
                  message: decision.message,
                  ...(decision.remainingSteeringInputTokens !== undefined
                    ? { remainingSteeringInputTokens: decision.remainingSteeringInputTokens }
                    : {}),
                },
              }),
            );
            return;
          }
          try {
            upstream.sendText(decision.payload);
          } catch {
            finishRelay(1011, 'upstream_send_failed');
            return;
          }
          if (decision.kind === 'terminate') {
            clientTerminating = true;
            // The client stays connected meanwhile, so the terminal event reaches it too.
            awaitTerminalEvent('client_ended');
          }
        },
        onPing: (payload) => {
          if (!socket.destroyed && socket.writable) {
            socket.write(encodeServerFrame(0xa, payload));
          }
        },
        onClose: () => {
          stopRelay(1000, 'client_closed');
        },
        onProtocolError: (code, reason) => {
          stopRelay(code, reason);
        },
      });

      socket.on('data', (chunk: Buffer) => {
        if (!stopped) feedClientBytes(chunk);
      });
      socket.on('error', () => stopRelay(1011, 'socket_error'));
      socket.on('close', () => stopRelay(1000, 'socket_closed'));

      if (head && head.byteLength > 0) {
        feedClientBytes(head);
      }

      try {
        for await (const msg of upstream.messages()) {
          if (reported) break;
          const rawText = decodeUpstreamMessageText(msg);
          if (rawText === null) continue;
          if (!stopped && socket.writableLength > MAX_CLIENT_BUFFER_CLOSE_BYTES) {
            stopRelay(1008, 'client_backpressure_exceeded');
          }
          const needsBackpressureCheck = socket.writableLength > MAX_CLIENT_BUFFER_DROP_VIDEO_BYTES;
          const maybeTerminal =
            rawText.includes('"interaction.comp') || rawText.includes('"interaction.canc');
          const classified =
            needsBackpressureCheck || maybeTerminal ? classifyGoogleUpstreamFrame(rawText) : null;
          if (needsBackpressureCheck && classified?.dropEligibleVideoOnly) {
            continue;
          }
          if (!stopped) sendServerText(socket, rawText);
          if (classified?.terminal) {
            finishRelay(
              1000,
              classified.terminalEventType ?? 'interaction_completed',
              classified.terminalEvent,
            );
            break;
          }
        }
      } catch (error) {
        app.log?.warn(
          {
            sessionId: claim.sessionId,
            stage: 'upstream_stream',
            upstreamPath,
            ...extractSafeErrorMetadata(error),
          },
          'Managed world session relay upstream stream closed with error',
        );
      } finally {
        finishRelay(1000, 'upstream_closed');
      }
      await reported;
    })()
      .catch((error: unknown) => {
        app.log?.error(extractSafeErrorMetadata(error), 'Managed world session relay failed');
        socket.destroy();
      })
      .finally(() => openRelays.delete(relay));
    openRelays.add(relay);
  };

  app.server.on('upgrade', onUpgrade);
  // preClose, not onClose: the server waits for open relay sockets before it runs onClose hooks.
  app.addHook('preClose', async () => {
    app.server.off('upgrade', onUpgrade);
    for (const stop of stopRunningRelay) stop();
    for (const socket of clientSockets) socket.destroy();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(openRelays),
      new Promise((resolve) => (timer = setTimeout(resolve, SHUTDOWN_GRACE_MS))),
    ]);
    clearTimeout(timer);
  });
}
