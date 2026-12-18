import { createHash, randomBytes } from 'node:crypto';
import type { LookupAddress, LookupAllOptions, LookupOneOptions } from 'node:dns';
import { request } from 'node:https';
import type { Duplex } from 'node:stream';
import {
  PublicTargetRejectedError,
  resolvePublicTarget,
  type PublicResolver,
} from './public-network.js';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_MAX_MESSAGE_BYTES = 16_000_000;
const MAX_HANDSHAKE_ERROR_BYTES = 65_536;

export type PublicWebSocketMessage =
  { type: 'text'; data: string } | { type: 'binary'; data: Buffer };

export interface PublicWebSocketConnection {
  sendText(data: string): void;
  close(code?: number): void;
  messages(): AsyncIterable<PublicWebSocketMessage>;
}

export interface PublicWebSocketConnectOptions {
  timeoutMs?: number;
  maxMessageBytes?: number;
  signal?: AbortSignal;
}

export type PublicWebSocketConnector = (
  url: string,
  headers: Record<string, string>,
  options?: PublicWebSocketConnectOptions,
) => Promise<PublicWebSocketConnection>;

export class WebSocketHandshakeError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(`Provider WebSocket handshake failed (HTTP ${status}).`);
    this.name = 'WebSocketHandshakeError';
  }
}

export interface PublicPinnedWebSocketOptions {
  resolve?: PublicResolver;
  httpsRequest?: typeof request;
}

function encodeClientFrame(opcode: number, payload: Buffer): Buffer {
  const mask = randomBytes(4);
  const length = payload.byteLength;
  let headerLen: number;
  let header: Buffer;
  if (length < 126) {
    headerLen = 2;
    header = Buffer.allocUnsafe(headerLen + 4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | length;
  } else if (length <= 0xffff) {
    headerLen = 4;
    header = Buffer.allocUnsafe(headerLen + 4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(length, 2);
  } else {
    headerLen = 10;
    header = Buffer.allocUnsafe(headerLen + 4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  mask.copy(header, headerLen);
  const masked = Buffer.allocUnsafe(length);
  for (let i = 0; i < length; i += 1) {
    masked[i] = payload[i]! ^ mask[i & 3]!;
  }
  return Buffer.concat([header, masked]);
}

function parseHandshakeErrorBody(chunks: Buffer[], totalBytes: number): Record<string, unknown> {
  if (totalBytes <= 0 || totalBytes > MAX_HANDSHAKE_ERROR_BYTES) return {};
  const text = Buffer.concat(chunks, totalBytes).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { message: text.slice(0, 512) };
  }
}

class AsyncMessageQueue<T> {
  private readonly items: T[] = [];
  private readonly waiters: Array<{
    resolve: (result: IteratorResult<T>) => void;
    reject: (error: unknown) => void;
  }> = [];
  private ended = false;
  private failure: unknown = undefined;

  push(item: T): void {
    if (this.ended || this.failure !== undefined) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter.resolve({ value: item, done: false });
      return;
    }
    this.items.push(item);
  }

  finish(): void {
    if (this.ended || this.failure !== undefined) return;
    this.ended = true;
    while (this.waiters.length > 0) {
      this.waiters.shift()!.resolve({ value: undefined as never, done: true });
    }
  }

  fail(error: unknown): void {
    if (this.ended || this.failure !== undefined) return;
    this.failure = error;
    while (this.waiters.length > 0) {
      this.waiters.shift()!.reject(error);
    }
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    while (true) {
      if (this.items.length > 0) {
        yield this.items.shift()!;
        continue;
      }
      if (this.failure !== undefined) {
        throw this.failure;
      }
      if (this.ended) {
        return;
      }
      const next = await new Promise<IteratorResult<T>>((resolve, reject) => {
        this.waiters.push({ resolve, reject });
      });
      if (next.done) return;
      yield next.value;
    }
  }
}

function attachWebSocketConnection(
  socket: Duplex,
  head: Buffer,
  options: { maxMessageBytes: number; signal?: AbortSignal },
): PublicWebSocketConnection {
  const queue = new AsyncMessageQueue<PublicWebSocketMessage>();
  let rxBuffer: Buffer = Buffer.alloc(0);
  let fragmentOpcode: 1 | 2 | null = null;
  let fragmentChunks: Buffer[] = [];
  let fragmentBytes = 0;
  let closeSent = false;
  let closed = false;

  const sendRaw = (frame: Buffer) => {
    if (closed || socket.destroyed || !socket.writable) return;
    try {
      socket.write(frame);
    } catch {
      // Ignore write errors during teardown; socket error/close handles termination.
    }
  };

  const cleanupSignal = () => {
    if (options.signal) {
      options.signal.removeEventListener('abort', onAbort);
    }
  };

  const failConnection = (error: unknown) => {
    if (closed) return;
    closed = true;
    cleanupSignal();
    queue.fail(error);
    socket.destroy();
  };

  const finishConnection = () => {
    if (closed) return;
    closed = true;
    cleanupSignal();
    queue.finish();
  };

  const closeConnection = (code = 1000) => {
    if (!closeSent && !closed && !socket.destroyed && socket.writable) {
      closeSent = true;
      const payload = Buffer.allocUnsafe(2);
      payload.writeUInt16BE(code, 0);
      sendRaw(encodeClientFrame(0x8, payload));
    }
    finishConnection();
    socket.end();
  };

  const onAbort = () => {
    failConnection(options.signal?.reason ?? new Error('Provider WebSocket request timed out.'));
  };

  if (options.signal) {
    if (options.signal.aborted) {
      onAbort();
    } else {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  const processBuffer = () => {
    while (!closed && rxBuffer.length >= 2) {
      const b0 = rxBuffer[0]!;
      const b1 = rxBuffer[1]!;
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;

      if (rsv !== 0) {
        failConnection(new Error('Provider WebSocket frame set unsupported reserved bits.'));
        return;
      }
      if (masked) {
        failConnection(new Error('Provider WebSocket server frame must not be masked.'));
        return;
      }

      let payloadLen = b1 & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (rxBuffer.length < 4) return;
        payloadLen = rxBuffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (rxBuffer.length < 10) return;
        const high = rxBuffer.readUInt32BE(2);
        const low = rxBuffer.readUInt32BE(6);
        if ((high & 0x80000000) !== 0 || high > 0x1fffff) {
          failConnection(new Error('Provider WebSocket frame length is invalid.'));
          return;
        }
        payloadLen = high * 0x100000000 + low;
        offset = 10;
      }

      if (payloadLen > options.maxMessageBytes) {
        failConnection(new Error('Provider WebSocket frame exceeded the supported limit.'));
        return;
      }
      if (rxBuffer.length < offset + payloadLen) return;

      const payload = Buffer.from(rxBuffer.subarray(offset, offset + payloadLen));
      rxBuffer =
        offset + payloadLen === rxBuffer.length
          ? Buffer.alloc(0)
          : Buffer.from(rxBuffer.subarray(offset + payloadLen));

      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          failConnection(new Error('Provider WebSocket sent an invalid control frame.'));
          return;
        }
        if (opcode === 0x9) {
          sendRaw(encodeClientFrame(0x0a, payload));
        } else if (opcode === 0x0a) {
          // Unsolicited pong: ignore per RFC 6455.
        } else if (opcode === 0x8) {
          if (!closeSent) {
            closeSent = true;
            sendRaw(encodeClientFrame(0x8, payload.subarray(0, 2)));
          }
          finishConnection();
          socket.end();
          return;
        } else {
          failConnection(new Error('Provider WebSocket sent an unknown control opcode.'));
          return;
        }
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fragmentOpcode !== null) {
          failConnection(new Error('Provider WebSocket interleaved fragmented frames.'));
          return;
        }
        if (fin) {
          queue.push(
            opcode === 0x1
              ? { type: 'text', data: payload.toString('utf8') }
              : { type: 'binary', data: payload },
          );
        } else {
          fragmentOpcode = opcode;
          fragmentChunks = [payload];
          fragmentBytes = payload.byteLength;
        }
      } else if (opcode === 0x0) {
        if (fragmentOpcode === null) {
          failConnection(new Error('Provider WebSocket sent an unexpected continuation frame.'));
          return;
        }
        fragmentBytes += payload.byteLength;
        if (fragmentBytes > options.maxMessageBytes) {
          failConnection(new Error('Provider WebSocket message exceeded the supported limit.'));
          return;
        }
        fragmentChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(fragmentChunks, fragmentBytes);
          const completedOpcode = fragmentOpcode;
          fragmentOpcode = null;
          fragmentChunks = [];
          fragmentBytes = 0;
          queue.push(
            completedOpcode === 0x1
              ? { type: 'text', data: full.toString('utf8') }
              : { type: 'binary', data: full },
          );
        }
      } else {
        failConnection(new Error('Provider WebSocket sent an unknown data opcode.'));
        return;
      }
    }
  };

  socket.on('data', (chunk: Buffer) => {
    if (closed) return;
    rxBuffer = rxBuffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([rxBuffer, chunk]);
    processBuffer();
  });
  socket.once('error', (error) => {
    failConnection(error);
  });
  socket.once('close', () => {
    if (!closed) {
      finishConnection();
    }
  });
  socket.once('end', () => {
    if (!closed) {
      finishConnection();
    }
  });

  if (head.length > 0 && !closed) {
    rxBuffer = Buffer.from(head);
    processBuffer();
  }

  return {
    sendText(data: string) {
      if (closed || socket.destroyed) {
        throw new Error('Provider WebSocket connection is closed.');
      }
      sendRaw(encodeClientFrame(0x1, Buffer.from(data, 'utf8')));
    },
    close: closeConnection,
    messages() {
      return queue;
    },
  };
}

/**
 * DNS-pinned RFC 6455 `wss://` connector matching `createPublicPinnedFetch`'s SSRF protections:
 * resolves DNS once per connection, rejects private/loopback/link-local/reserved or mixed
 * answers and IP literals, pins TLS directly to the verified public IP with SNI verification,
 * refuses redirects, and surfaces non-101 HTTP responses as bounded `WebSocketHandshakeError`.
 */
export function createPublicPinnedWebSocket(
  options: PublicPinnedWebSocketOptions = {},
): PublicWebSocketConnector {
  const httpsRequest = options.httpsRequest ?? request;

  return async (
    urlString: string,
    headers: Record<string, string>,
    connectOptions: PublicWebSocketConnectOptions = {},
  ): Promise<PublicWebSocketConnection> => {
    let parsed: URL;
    try {
      parsed = new URL(urlString);
    } catch {
      throw new PublicTargetRejectedError('A valid provider endpoint URL is required.');
    }
    if (parsed.protocol !== 'wss:') {
      throw new PublicTargetRejectedError(
        'Provider endpoint WebSocket destinations require public WSS on port 443 without user information or fragments.',
      );
    }
    const httpsUrl = `https:${urlString.slice('wss:'.length)}`;
    const maxMessageBytes = connectOptions.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
    const timeoutSignal =
      connectOptions.timeoutMs !== undefined
        ? AbortSignal.timeout(Math.max(1, connectOptions.timeoutMs))
        : undefined;
    const signal =
      connectOptions.signal && timeoutSignal
        ? AbortSignal.any([connectOptions.signal, timeoutSignal])
        : (connectOptions.signal ?? timeoutSignal);
    signal?.throwIfAborted();

    const target = await (signal
      ? Promise.race([
          resolvePublicTarget(httpsUrl, options.resolve, {
            label: 'Provider endpoint',
            allowIpLiteral: false,
          }),
          new Promise<never>((_resolve, reject) =>
            signal.addEventListener(
              'abort',
              () => reject(signal.reason ?? new Error('Provider WebSocket request timed out.')),
              { once: true },
            ),
          ),
        ])
      : resolvePublicTarget(httpsUrl, options.resolve, {
          label: 'Provider endpoint',
          allowIpLiteral: false,
        }));
    signal?.throwIfAborted();

    const wsKey = randomBytes(16).toString('base64');
    const expectedAccept = createHash('sha1').update(`${wsKey}${WS_MAGIC_GUID}`).digest('base64');

    const normalizedHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      normalizedHeaders[key.toLowerCase()] = value;
    }

    return new Promise<PublicWebSocketConnection>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener('abort', onHandshakeAbort);
        fn();
      };

      const outgoing = httpsRequest(target.url, {
        method: 'GET',
        agent: false,
        family: target.address.family,
        servername: target.url.hostname,
        lookup: (
          _hostname: string,
          lookupOptions: number | LookupOneOptions | LookupAllOptions,
          callback: (
            err: NodeJS.ErrnoException | null,
            address: string | LookupAddress[],
            family?: number,
          ) => void,
        ) => {
          if (typeof lookupOptions === 'object' && lookupOptions !== null && lookupOptions.all) {
            callback(null, [{ address: target.address.address, family: target.address.family }]);
            return;
          }
          callback(null, target.address.address, target.address.family);
        },
        headers: {
          ...normalizedHeaders,
          upgrade: 'websocket',
          connection: 'Upgrade',
          'sec-websocket-key': wsKey,
          'sec-websocket-version': '13',
        },
      });

      const onHandshakeAbort = () => {
        outgoing.destroy();
        done(() => reject(signal?.reason ?? new Error('Provider WebSocket handshake timed out.')));
      };
      if (signal) {
        if (signal.aborted) {
          onHandshakeAbort();
          return;
        }
        signal.addEventListener('abort', onHandshakeAbort, { once: true });
      }

      outgoing.once('upgrade', (response, socket, head) => {
        const upgradeHeader = String(response.headers.upgrade ?? '').toLowerCase();
        const acceptHeader = response.headers['sec-websocket-accept'];
        if (
          response.statusCode !== 101 ||
          upgradeHeader !== 'websocket' ||
          acceptHeader !== expectedAccept
        ) {
          socket.destroy();
          done(() =>
            reject(
              new WebSocketHandshakeError(response.statusCode ?? 0, {
                message: 'Invalid WebSocket upgrade response.',
              }),
            ),
          );
          return;
        }
        done(() =>
          resolve(
            attachWebSocketConnection(socket, head, {
              maxMessageBytes,
              signal,
            }),
          ),
        );
      });

      outgoing.once('response', (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          response.destroy();
          done(() =>
            reject(new PublicTargetRejectedError('Provider endpoint redirects are not allowed.')),
          );
          return;
        }
        const contentType = String(response.headers['content-type'] ?? '').toLowerCase();
        const readableText = contentType.includes('json') || contentType.startsWith('text/');
        if (!readableText) {
          response.resume();
          const finishOpaque = () => done(() => reject(new WebSocketHandshakeError(status, {})));
          response.once('end', finishOpaque);
          response.once('close', finishOpaque);
          response.once('error', finishOpaque);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        let overflowed = false;
        response.on('data', (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > MAX_HANDSHAKE_ERROR_BYTES) {
            overflowed = true;
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        const finishHandshakeError = () => {
          const body = overflowed ? {} : parseHandshakeErrorBody(chunks, total);
          done(() => reject(new WebSocketHandshakeError(status, body)));
        };
        response.once('end', finishHandshakeError);
        response.once('close', finishHandshakeError);
        response.once('error', () => {
          done(() => reject(new WebSocketHandshakeError(status, {})));
        });
      });

      outgoing.once('error', (error) => {
        done(() => reject(error));
      });

      outgoing.end();
    });
  };
}
