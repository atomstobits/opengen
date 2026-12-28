import { createHash } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { catalog, estimateGenerationPricing, planGeneration } from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import type { GenerateInput, OutputAsset } from '@media-router/contracts';
import {
  alibabaCosyVoiceWebSocketUrl,
  createAlibabaMediaAdapter,
  createAtlasCloudAdapter,
  createBytePlusAdapter,
  createFalAdapter,
  createPublicPinnedWebSocket,
  PublicTargetRejectedError,
  SubmissionRejected,
  SubmissionUnknown,
  WebSocketHandshakeError,
  type AdapterContext,
  type StoreProviderOutput,
} from '@media-router/engine';
import { seedreamImageSize } from '../packages/engine/src/byteplus.js';
import { buildApp } from '../apps/server/src/app.js';
import { TTS_VOICE_PRESETS } from '../apps/web/app/playground-fields.js';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const VALID_MP3_BYTES = Buffer.concat([
  Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'binary'),
  Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);

const FULL_ALIBABA_ENV: NodeJS.ProcessEnv = {
  ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-sg-key',
  ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ws-sg.ap-southeast-1.maas.aliyuncs.com/api/v1',
  ALIBABA_CN_BEIJING_API_KEY: 'ali-bj-key',
  ALIBABA_CN_BEIJING_ENDPOINT: 'https://ws-bj.cn-beijing.maas.aliyuncs.com/api/v1',
};

function encodeServerFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const len = payload.byteLength;
  const first = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  if (len < 126) {
    return Buffer.concat([Buffer.from([first, len]), payload]);
  }
  if (len <= 0xffff) {
    const hdr = Buffer.allocUnsafe(4);
    hdr[0] = first;
    hdr[1] = 126;
    hdr.writeUInt16BE(len, 2);
    return Buffer.concat([hdr, payload]);
  }
  const hdr = Buffer.allocUnsafe(10);
  hdr[0] = first;
  hdr[1] = 127;
  hdr.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([hdr, payload]);
}

function decodeClientFrames(buf: Buffer): {
  frames: Array<{ opcode: number; payload: Buffer }>;
  rest: Buffer;
} {
  const frames: Array<{ opcode: number; payload: Buffer }> = [];
  let offset = 0;
  while (buf.length - offset >= 2) {
    const b0 = buf[offset]!;
    const b1 = buf[offset + 1]!;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    if (!masked) throw new Error('Client frame must be masked per RFC 6455.');
    let len = b1 & 0x7f;
    let hdr = 2;
    if (len === 126) {
      if (buf.length - offset < 4) break;
      len = buf.readUInt16BE(offset + 2);
      hdr = 4;
    } else if (len === 127) {
      if (buf.length - offset < 10) break;
      len = Number(buf.readBigUInt64BE(offset + 2));
      hdr = 10;
    }
    if (buf.length - offset < hdr + 4 + len) break;
    const mask = buf.subarray(offset + hdr, offset + hdr + 4);
    const data = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i += 1) {
      data[i] = buf[offset + hdr + 4 + i]! ^ mask[i & 3]!;
    }
    frames.push({ opcode, payload: data });
    offset += hdr + 4 + len;
  }
  return { frames, rest: buf.subarray(offset) };
}

function makeStoreOutput(): {
  stored: Array<{ jobId: string; mediaType: string; bytes: Buffer }>;
  storeOutput: StoreProviderOutput;
} {
  const stored: Array<{ jobId: string; mediaType: string; bytes: Buffer }> = [];
  const storeOutput: StoreProviderOutput = async ({ jobId, bytes, mediaType }) => {
    const buf = Buffer.from(bytes);
    stored.push({ jobId, mediaType, bytes: buf });
    const asset: OutputAsset = {
      url: `https://outputs.opengen.test/${jobId}.${mediaType === 'audio/wav' ? 'wav' : 'mp3'}`,
      mediaType,
      fidelity: 'unverified',
      byteLength: buf.byteLength,
    };
    return asset;
  };
  return { stored, storeOutput };
}

function makeContext(
  routeId: string,
  operation: GenerateInput['operation'],
  input: Partial<GenerateInput['input']>,
): AdapterContext {
  const route = catalog.routes.find((r) => r.id === routeId)!;
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
  return {
    jobId: '00000000-0000-4000-8000-000000000555',
    route,
    deployment,
    input: {
      modelId: route.modelId,
      operation,
      routeId: route.id,
      billing: 'managed',
      input: {
        prompt: 'A quiet studio test sample.',
        ...input,
      },
    },
  };
}

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length > 0) {
    await closers.pop()!();
  }
});

describe('Alibaba CosyVoice v3 Singapore WebSocket transport and RFC 6455 framing', () => {
  it('derives official WebSocket inference endpoints from regional HTTP workspace URLs', () => {
    expect(
      alibabaCosyVoiceWebSocketUrl('https://ws-sg.ap-southeast-1.maas.aliyuncs.com/api/v1'),
    ).toBe('wss://ws-sg.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/inference');
    expect(alibabaCosyVoiceWebSocketUrl('https://dashscope-intl.aliyuncs.com/api/v1')).toBe(
      'wss://dashscope-intl.aliyuncs.com/api-ws/v1/inference',
    );
    expect(alibabaCosyVoiceWebSocketUrl('https://proxy.example.com/custom/api/v1')).toBe(
      'wss://proxy.example.com/custom/api-ws/v1/inference',
    );
  });

  it('completes real RFC 6455 WebSocket upgrade, ping/pong, fragmented text & binary frames, and CosyVoice Singapore synthesis end-to-end', async () => {
    let receivedAuth = '';
    let receivedPong = false;
    const receivedActions: string[] = [];

    const server = createServer((_req, res) => {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'InvalidParameter', message: 'Bad request' }));
    });

    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (req.url?.includes('/redirect')) {
        socket.end(
          'HTTP/1.1 302 Found\r\nLocation: https://evil.example.com/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
        );
        return;
      }
      if (req.url?.includes('/unauthorized')) {
        const body = JSON.stringify({ code: 'InvalidApiKey', message: 'API key rejected' });
        socket.end(
          'HTTP/1.1 401 Unauthorized\r\n' +
            'Content-Type: application/json\r\n' +
            `Content-Length: ${Buffer.byteLength(body)}\r\n` +
            'Connection: close\r\n\r\n' +
            body,
        );
        return;
      }
      receivedAuth = String(req.headers.authorization ?? '');
      const key = String(req.headers['sec-websocket-key'] ?? '');
      const accept = createHash('sha1').update(`${key}${WS_MAGIC_GUID}`).digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );

      let rx: Buffer = head;
      let taskId = '';
      socket.on('data', (chunk: Buffer) => {
        rx = Buffer.concat([rx, chunk]);
        const { frames, rest } = decodeClientFrames(rx);
        rx = rest;
        for (const frame of frames) {
          if (frame.opcode === 0x0a) {
            if (frame.payload.toString('utf8') === 'hb') receivedPong = true;
            continue;
          }
          if (frame.opcode === 0x08) {
            socket.end(encodeServerFrame(0x08, Buffer.alloc(0)));
            return;
          }
          if (frame.opcode === 0x01) {
            const msg = JSON.parse(frame.payload.toString('utf8')) as {
              header: { action: string; task_id: string };
            };
            receivedActions.push(msg.header.action);
            taskId = msg.header.task_id;
            if (msg.header.action === 'run-task') {
              // Exercise server ping + fragmented task-started JSON frame
              socket.write(encodeServerFrame(0x09, Buffer.from('hb', 'utf8')));
              const started = Buffer.from(
                JSON.stringify({
                  header: { event: 'task-started', task_id: taskId, task_uuid: 'ws-uuid-real-1' },
                  payload: {},
                }),
                'utf8',
              );
              socket.write(encodeServerFrame(0x01, started.subarray(0, 20), false));
              socket.write(encodeServerFrame(0x00, started.subarray(20), true));
            } else if (msg.header.action === 'finish-task') {
              // Exercise fragmented binary MP3 audio + cumulative usage on task-finished
              socket.write(encodeServerFrame(0x02, VALID_MP3_BYTES.subarray(0, 8), false));
              socket.write(encodeServerFrame(0x00, VALID_MP3_BYTES.subarray(8), true));
              socket.write(
                encodeServerFrame(
                  0x01,
                  Buffer.from(
                    JSON.stringify({
                      header: { event: 'task-finished', task_id: taskId },
                      payload: { output: {}, usage: { characters: 120 } },
                    }),
                    'utf8',
                  ),
                ),
              );
            }
          }
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
    );

    // Redirect pinned httpsRequest onto the local loopback HTTP Upgrade server while keeping
    // real DNS pinning / SNI / RFC 6455 framing intact.
    const localConnector = createPublicPinnedWebSocket({
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      httpsRequest: ((url: string | URL, opts: Record<string, unknown>, cb?: unknown) => {
        const parsed = typeof url === 'string' ? new URL(url) : url;
        return httpRequest(
          {
            hostname: '127.0.0.1',
            port,
            path: `${parsed.pathname}${parsed.search}`,
            method: String(opts.method ?? 'GET'),
            headers: opts.headers as Record<string, string>,
          },
          cb as never,
        );
      }) as unknown as typeof import('node:https').request,
    });

    const { stored, storeOutput } = makeStoreOutput();
    const adapter = createAlibabaMediaAdapter({
      env: FULL_ALIBABA_ENV,
      storeOutput,
      connectWebSocket: localConnector,
    });

    const res = await adapter.submit(
      makeContext(
        'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-plus',
        'text-to-speech',
        {
          prompt: 'Hello Singapore CosyVoice WebSocket.',
          voice: 'longanhuan',
          outputFormat: 'mp3',
        },
      ),
    );

    expect(receivedAuth).toBe('Bearer ali-sg-key');
    expect(receivedPong).toBe(true);
    expect(receivedActions).toEqual(['run-task', 'continue-task', 'finish-task']);
    expect(res.immediateResult?.status).toBe('succeeded');
    // 120 chars * $0.026 / 1k = ceil(3120) = 3,120 micros
    expect(res.immediateResult?.billedCostMicros).toBe(3_120);
    expect(stored[0]!.bytes.equals(VALID_MP3_BYTES)).toBe(true);

    // Non-101 401 handshake surfaces WebSocketHandshakeError and classifies cleanly as SubmissionRejected
    await expect(
      localConnector('wss://ws-sg.ap-southeast-1.maas.aliyuncs.com/unauthorized', {
        Authorization: 'Bearer bad',
      }),
    ).rejects.toMatchObject({
      name: 'WebSocketHandshakeError',
      status: 401,
      body: { code: 'InvalidApiKey' },
    });

    // 302 redirect is refused fail-closed
    await expect(
      localConnector('wss://ws-sg.ap-southeast-1.maas.aliyuncs.com/redirect', {}),
    ).rejects.toBeInstanceOf(PublicTargetRejectedError);

    // Private-IP DNS answer is refused before any socket opens
    const privatePinned = createPublicPinnedWebSocket({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    await expect(
      privatePinned('wss://ws-sg.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/inference', {}),
    ).rejects.toBeInstanceOf(PublicTargetRejectedError);
  });

  it('classifies CosyVoice Singapore WebSocket task-failed with zero-bill safety and fail-closed non-zero audio protection', async () => {
    const { storeOutput } = makeStoreOutput();
    const secretSentinel = 'TOP_SECRET_PROMPT_DO_NOT_ECHO';

    const makeFailingConnector = (
      mode: 'invalid-zero' | 'policy-zero' | 'after-audio' | 'handshake-401',
    ) =>
      (async () => {
        if (mode === 'handshake-401') {
          throw new WebSocketHandshakeError(401, {
            code: 'InvalidApiKey',
            message: `Bad key ${secretSentinel}`,
          });
        }
        const pending: Array<{ type: 'text'; data: string } | { type: 'binary'; data: Buffer }> =
          [];
        let wake: (() => void) | null = null;
        let done = false;
        const push = (item: (typeof pending)[number]) => {
          pending.push(item);
          wake?.();
          wake = null;
        };
        const end = () => {
          done = true;
          wake?.();
          wake = null;
        };
        return {
          sendText(raw: string) {
            const parsed = JSON.parse(raw) as { header: { action: string; task_id: string } };
            const taskId = parsed.header.task_id;
            if (parsed.header.action === 'run-task') {
              push({
                type: 'text',
                data: JSON.stringify({
                  header: { event: 'task-started', task_id: taskId },
                  payload: {},
                }),
              });
            } else if (parsed.header.action === 'finish-task') {
              if (mode === 'after-audio') {
                push({ type: 'binary', data: VALID_MP3_BYTES });
              }
              push({
                type: 'text',
                data: JSON.stringify({
                  header: {
                    event: 'task-failed',
                    task_id: taskId,
                    error_code:
                      mode === 'policy-zero' ? 'DataInspectionFailed' : 'InvalidParameter',
                    error_message:
                      mode === 'invalid-zero'
                        ? `Unsupported voice ${secretSentinel}`
                        : `Failed ${secretSentinel}`,
                  },
                  payload: {},
                }),
              });
              end();
            }
          },
          close: end,
          messages() {
            return {
              async *[Symbol.asyncIterator]() {
                while (true) {
                  while (pending.length) yield pending.shift()!;
                  if (done) return;
                  await new Promise<void>((r) => {
                    wake = r;
                  });
                }
              },
            };
          },
        };
      }) as Parameters<typeof createAlibabaMediaAdapter>[0]['connectWebSocket'];

    const ctx = makeContext(
      'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-plus',
      'text-to-speech',
      { prompt: 'Test failure classification.', voice: 'longanhuan' },
    );

    const invalidZero = await createAlibabaMediaAdapter({
      env: FULL_ALIBABA_ENV,
      storeOutput,
      connectWebSocket: makeFailingConnector('invalid-zero'),
    }).submit(ctx);
    expect(invalidZero.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_invalid_input', providerCode: 'unsupported_voice' },
    });
    expect(JSON.stringify(invalidZero)).not.toContain(secretSentinel);

    const policyZero = await createAlibabaMediaAdapter({
      env: FULL_ALIBABA_ENV,
      storeOutput,
      connectWebSocket: makeFailingConnector('policy-zero'),
    }).submit(ctx);
    expect(policyZero.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_policy_rejected' },
    });
    expect(JSON.stringify(policyZero)).not.toContain(secretSentinel);

    // Partial audio bytes received before task-failed MUST fail closed (billedCostMicros: null)
    const afterAudio = await createAlibabaMediaAdapter({
      env: FULL_ALIBABA_ENV,
      storeOutput,
      connectWebSocket: makeFailingConnector('after-audio'),
    }).submit(ctx);
    expect(afterAudio.immediateResult).toMatchObject({
      status: 'failed',
      billedCostMicros: null,
    });
    expect(afterAudio.immediateResult?.verifiedZeroBill).toBeUndefined();

    // Handshake 401 classifies as SubmissionRejected with verifiedZeroBill and zero raw leakage
    let handshakeErr: unknown;
    try {
      await createAlibabaMediaAdapter({
        env: FULL_ALIBABA_ENV,
        storeOutput,
        connectWebSocket: makeFailingConnector('handshake-401'),
      }).submit(ctx);
    } catch (err) {
      handshakeErr = err;
    }
    expect(handshakeErr).toBeInstanceOf(SubmissionRejected);
    expect(handshakeErr).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'authentication_error',
      verifiedZeroBill: true,
    });
    expect(JSON.stringify(handshakeErr)).not.toContain(secretSentinel);
  });

  it('releases reservations and cleans up enrolled voices on pre-submission WebSocket handshake failures while keeping post-submission drops unknown', async () => {
    const { storeOutput } = makeStoreOutput();
    const ctx = makeContext(
      'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-plus',
      'text-to-speech',
      { prompt: 'Test handshake failures.', voice: 'longanhuan' },
    );

    // HTTP 503 handshake rejection before run-task is verified zero-bill technical rejection
    await expect(
      createAlibabaMediaAdapter({
        env: FULL_ALIBABA_ENV,
        storeOutput,
        connectWebSocket: async () => {
          throw new WebSocketHandshakeError(503, { message: 'Service temporarily unavailable' });
        },
      }).submit(ctx),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SubmissionRejected &&
        err.failureCategory === 'technical' &&
        err.verifiedZeroBill === true,
    );

    // HTTP 408 handshake timeout before run-task is verified zero-bill timeout
    await expect(
      createAlibabaMediaAdapter({
        env: FULL_ALIBABA_ENV,
        storeOutput,
        connectWebSocket: async () => {
          throw new WebSocketHandshakeError(408, {});
        },
      }).submit(ctx),
    ).rejects.toMatchObject({
      name: 'SubmissionRejected',
      failureCategory: 'technical',
      providerCode: 'timeout',
      verifiedZeroBill: true,
    });

    // DNS/TLS failure before upgrade with voice cloning deletes the temporary voice and releases funds
    const enrollmentActions: string[] = [];
    const cloneCtx: AdapterContext = {
      ...makeContext(
        'alibaba-model-studio-ap-southeast-1/alibaba-cosyvoice-v3-flash',
        'text-to-speech',
        {
          prompt: 'Clone then fail handshake.',
          references: [{ type: 'audio', asset: { url: 'https://assets.example.com/ref.wav' } }],
        },
      ),
      recordProviderAssetIds: async () => {},
    };
    const makeEnrollmentFetch = (deleteSucceeds: boolean): typeof fetch =>
      (async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { input?: { action?: string } };
        const action = body.input?.action ?? '';
        enrollmentActions.push(action);
        if (action === 'create_voice') {
          return Response.json({ output: { voice_id: 'cosyvoice-ogtmp-1' } });
        }
        if (action === 'query_voice') {
          return Response.json({ output: { status: 'OK' } });
        }
        if (action === 'delete_voice') {
          return deleteSucceeds
            ? Response.json({ output: {} })
            : new Response('error', { status: 500 });
        }
        return new Response('unexpected', { status: 400 });
      }) as typeof fetch;

    let dnsErr: unknown;
    try {
      await createAlibabaMediaAdapter({
        env: FULL_ALIBABA_ENV,
        storeOutput,
        fetch: makeEnrollmentFetch(true),
        connectWebSocket: async () => {
          throw new Error('TLS handshake failed');
        },
      }).submit(cloneCtx);
    } catch (err) {
      dnsErr = err;
    }
    expect(dnsErr).toBeInstanceOf(SubmissionRejected);
    expect(dnsErr).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'service_unavailable',
      verifiedZeroBill: true,
    });
    expect((dnsErr as SubmissionRejected).remainingProviderAssetIds).toBeUndefined();
    expect(enrollmentActions).toEqual(['create_voice', 'query_voice', 'delete_voice']);

    // When temporary-voice cleanup fails after a handshake timeout, remainingProviderAssetIds is preserved
    let timeoutErr: unknown;
    try {
      await createAlibabaMediaAdapter({
        env: FULL_ALIBABA_ENV,
        storeOutput,
        fetch: makeEnrollmentFetch(false),
        connectWebSocket: async () => {
          const err = new Error('Provider WebSocket handshake timed out.');
          err.name = 'TimeoutError';
          throw err;
        },
      }).submit(cloneCtx);
    } catch (err) {
      timeoutErr = err;
    }
    expect(timeoutErr).toBeInstanceOf(SubmissionRejected);
    expect(timeoutErr).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'timeout',
      verifiedZeroBill: true,
      remainingProviderAssetIds: ['cosyvoice-ogtmp-1'],
    });

    // Once run-task has been sent, a connection drop MUST still throw SubmissionUnknown
    await expect(
      createAlibabaMediaAdapter({
        env: FULL_ALIBABA_ENV,
        storeOutput,
        connectWebSocket: async () => ({
          sendText() {},
          close() {},
          messages() {
            return {
              async *[Symbol.asyncIterator]() {
                throw new Error('socket hang up after run-task');
              },
            };
          },
        }),
      }).submit(ctx),
    ).rejects.toBeInstanceOf(SubmissionUnknown);
  });

  it('uses verified Singapore-and-Beijing compatible system voices for CosyVoice v3 Playground presets', () => {
    expect(TTS_VOICE_PRESETS['alibaba/cosyvoice-v3-plus']).toEqual(['longanyang', 'longanhuan']);
    expect(TTS_VOICE_PRESETS['alibaba/cosyvoice-v3-flash']).not.toContain('longxiaochun_v3');
    expect(TTS_VOICE_PRESETS['alibaba/cosyvoice-v3-flash']).not.toContain('longanhuan_v3');
    expect(TTS_VOICE_PRESETS['alibaba/cosyvoice-v3-flash']).not.toContain('longxiaoxia_v3');
  });
});

describe('bytedance/seedream-5.5 aspect ratios, custom 4K pixel sizing, and MCP estimate_cost validation parity', () => {
  it('supports 3:2, 2:3, and 21:9 aspect ratios across schema, BytePlus, fal, and Atlas Cloud', () => {
    for (const aspectRatio of ['3:2', '2:3', '21:9'] as const) {
      for (const resolution of ['1K', '1.5K', '2K'] as const) {
        const parsed = parseGenerationRequest({
          modelId: 'bytedance/seedream-5.5',
          operation: 'text-to-image',
          billing: 'managed',
          input: {
            prompt: 'Architectural sunlit glass pavilion.',
            resolution,
            aspectRatio,
          },
        });
        const est = estimateGenerationPricing(parsed, {
          executableRouteIds: [
            'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5',
            'fal-undisclosed/bytedance-seedream-5.5',
            'atlascloud-undisclosed/bytedance-seedream-5.5',
          ],
        });
        expect(est.selectedRouteId).not.toBeNull();
        expect(seedreamImageSize(parsed.input)).not.toBeNull();

        const bp = createBytePlusAdapter({ env: { BYTEPLUS_API_KEY: 'bp-key' } });
        const fal = createFalAdapter({ env: { FAL_KEY: 'fal-key' } });
        const ac = createAtlasCloudAdapter({ env: { ATLASCLOUD_API_KEY: 'ac-key' } });
        expect(
          bp.preflight!(
            makeContext(
              'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5',
              'text-to-image',
              parsed.input,
            ),
          ),
        ).toBeNull();
        expect(
          fal.preflight!(
            makeContext('fal-undisclosed/bytedance-seedream-5.5', 'text-to-image', parsed.input),
          ),
        ).toBeNull();
        expect(
          ac.preflight!(
            makeContext(
              'atlascloud-undisclosed/bytedance-seedream-5.5',
              'text-to-image',
              parsed.input,
            ),
          ),
        ).toBeNull();
      }
    }
  });

  it('quotes and settles custom 4K pixel size (<= 8,294,400 px) on BytePlus ($0.079) and fal ($0.1185) for bytedance/seedream-5.5', async () => {
    const bpRouteId = 'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5';
    const falRouteId = 'fal-undisclosed/bytedance-seedream-5.5';
    const parsedBp = parseGenerationRequest({
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      routeId: bpRouteId,
      billing: 'managed',
      input: {
        prompt: 'Ultra-detailed editorial still life.',
        size: { width: 2880, height: 2880 },
      },
    });
    const bpPlan = planGeneration(parsedBp, { executableRouteIds: [bpRouteId] });
    expect(bpPlan.reservationMicros).toBe(79_000);

    const parsedFal = parseGenerationRequest({
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      routeId: falRouteId,
      billing: 'managed',
      input: {
        prompt: 'Ultra-detailed editorial still life.',
        size: { width: 2880, height: 2880 },
      },
    });
    const falPlan = planGeneration(parsedFal, { executableRouteIds: [falRouteId] });
    expect(falPlan.reservationMicros).toBe(118_500);

    const bp = createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-key' },
      fetch: async () =>
        Response.json({
          data: [{ url: 'https://assets.example.com/sd55-4k.png', size: '2880x2880' }],
          usage: { generated_images: 1 },
        }),
    });
    const submitted = await bp.submit(makeContext(bpRouteId, 'text-to-image', parsedBp.input));
    expect(submitted.immediateResult?.billedCostMicros).toBe(79_000);
  });

  it('returns structured invalid_generation with issues and allowed limits from MCP estimate_cost (matching REST)', async () => {
    const app = await buildApp({ logger: false });
    await app.listen({ host: '127.0.0.1', port: 0 });
    closers.push(() => app.close());

    const client = new Client({ name: 'test-mcp-validation', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp/readonly', app.listeningOrigin)),
    );
    closers.push(() => client.close());

    // 1. Valid 3:2 Seedream 5.5 estimate_cost succeeds cleanly
    const valid = await client.callTool({
      name: 'estimate_cost',
      arguments: {
        modelId: 'bytedance/seedream-5.5',
        operation: 'text-to-image',
        input: {
          prompt: 'Editorial portrait in warm daylight.',
          resolution: '2K',
          aspectRatio: '3:2',
        },
      },
    });
    expect(valid.isError).not.toBe(true);
    expect((valid.structuredContent as { estimateOnly: boolean }).estimateOnly).toBe(true);

    // 2. Unsupported named resolution "4K" on Seedream 5.5 returns structured invalid_generation with limit: "1K,1.5K,2K"
    const badResPayload = {
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      input: {
        prompt: 'Editorial portrait in warm daylight.',
        resolution: '4K',
      },
    };
    const restBad = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: badResPayload,
    });
    expect(restBad.statusCode).toBe(400);
    const mcpBad = await client.callTool({
      name: 'estimate_cost',
      arguments: badResPayload,
    });
    expect(mcpBad.isError).toBe(true);
    expect(mcpBad.structuredContent).toEqual(restBad.json());
    const errObj = (
      mcpBad.structuredContent as {
        error: {
          code: string;
          message: string;
          hint?: string;
          allowedValues?: {
            resolution?: string[];
            aspectRatio?: string[];
            duration?: string;
            quality?: string[];
          };
          issues: Array<{ code: string; field: string; limit?: string; received?: string }>;
        };
      }
    ).error;
    expect(errObj.code).toBe('invalid_generation');
    expect(errObj.message).not.toContain('input.input.');
    expect(errObj.message).not.toContain('..');
    expect(errObj.message).toContain('allowed: 1K,1.5K,2K');
    expect(errObj.message).toContain('received: 4K');
    expect(errObj.hint).toContain('Allowed values');
    expect(errObj.hint).toContain('resolution: 1K, 1.5K, 2K');
    expect(errObj.allowedValues?.resolution).toEqual(['1K', '1.5K', '2K']);
    expect(errObj.issues).toContainEqual(
      expect.objectContaining({
        code: 'unsupported_resolution',
        field: 'input.resolution',
        limit: '1K,1.5K,2K',
        received: '4K',
      }),
    );

    // 2b. MiniMax H3 image-to-video unsupported aspectRatio returns allowed values in message, hint, and allowedValues
    const badH3Payload = {
      modelId: 'minimax/h3',
      operation: 'image-to-video',
      input: {
        prompt: 'Camera orbits smoothly around a red bicycle',
        firstFrame: { url: 'https://example.com/frame.png' },
        aspectRatio: '16:9',
        resolution: '720p',
      },
    };
    const restBadH3 = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: badH3Payload,
    });
    expect(restBadH3.statusCode).toBe(400);
    const mcpBadH3 = await client.callTool({
      name: 'estimate_cost',
      arguments: badH3Payload,
    });
    expect(mcpBadH3.isError).toBe(true);
    expect(mcpBadH3.structuredContent).toEqual(restBadH3.json());
    const h3Err = (
      mcpBadH3.structuredContent as {
        error: {
          code: string;
          message: string;
          hint?: string;
          allowedValues?: {
            resolution?: string[];
            aspectRatio?: string[];
            duration?: string;
          };
        };
      }
    ).error;
    expect(h3Err.code).toBe('invalid_generation');
    expect(h3Err.message).toContain('allowed:');
    expect(h3Err.message).toContain('received: 720p');
    expect(h3Err.message).toContain('received: 16:9');
    expect(h3Err.hint).toContain('Allowed values');
    expect(h3Err.allowedValues?.resolution?.length).toBeGreaterThan(0);
    expect(h3Err.allowedValues?.aspectRatio).toEqual(['source']);
    expect(h3Err.allowedValues?.duration).toBeDefined();
    // Plain-text content summarizes the validation error + hint without re-serializing the structured JSON.
    const h3Text = String(
      (mcpBadH3.content as Array<{ type: string; text?: string }> | undefined)?.[0]?.text ?? '',
    );
    expect(h3Text).not.toMatch(/^\s*\{/);
    expect(h3Text).not.toMatch(/"allowedValues"\s*:|"issues"\s*:|"acceptedInputFields"\s*:/);
    expect(h3Text).toContain('Allowed values');
    expect(Buffer.byteLength(JSON.stringify(mcpBadH3))).toBeLessThan(8 * 1024);

    // 3. Unknown key inside input returns structured unsupported_argument matching REST
    const unknownKeyPayload = {
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      input: {
        prompt: 'Editorial portrait in warm daylight.',
        unknownExtraField: true,
      },
    };
    const restUnknown = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: unknownKeyPayload,
    });
    const mcpUnknown = await client.callTool({
      name: 'estimate_cost',
      arguments: unknownKeyPayload,
    });
    expect(mcpUnknown.isError).toBe(true);
    expect(mcpUnknown.structuredContent).toEqual(restUnknown.json());
  });
});
