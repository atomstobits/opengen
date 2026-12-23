import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';

export type Answer = (socket: Socket) => void;
export const ok = 'HTTP/1.1 200 OK\r\n';
export const switching =
  'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n';
export const switches: Answer = (socket) => socket.end(switching);
/** Ways to end a connection before the answer is complete. */
export const cutOff: [string, Answer][] = [
  ['the body', (s) => s.end(`${ok}Content-Length: 100\r\n\r\nhalf`)],
  ['a chunk', (s) => s.end(`${ok}Transfer-Encoding: chunked\r\n\r\n64\r\nhalf`)],
  ['the headers', (s) => s.end(`${ok}Content-Le`)],
  [
    'the body, with a reset',
    (s) => s.write(`${ok}Content-Length: 100\r\n\r\nhalf`, () => s.resetAndDestroy()),
  ],
];
export const resolve = async () => [{ address: '93.184.216.34', family: 4 }];

/** The outcome, or `still waiting` after 2 seconds, so that a hang fails instead of blocking. */
export const outcome = <T>(
  work: Promise<T>,
  tell: (error: Error) => object = (error) => ({ failed: error.message }),
) =>
  Promise.race([
    work.catch(tell),
    new Promise<'still waiting'>((done) => setTimeout(done, 2_000, 'still waiting')),
  ]);

/**
 * Anyone can choose an address that we send to or read from, so its server can answer with anything.
 * A real server answers here, byte for byte. The request goes to it over plain HTTP, without the
 * TLS, DNS and header size options. The rest of the code that sends or reads is what production uses.
 */
export function answeringServer() {
  const answers = new Map<string, Answer>();
  const received: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
    socket.once('data', (head) => {
      const path = head.toString('latin1').split(' ')[1]!;
      received.push(path);
      const answer = answers.get(path);
      if (typeof answer === 'function') answer(socket);
      else socket.destroy();
    });
  });
  beforeAll(async () => {
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  });
  beforeEach(() => {
    vi.spyOn(https, 'request').mockImplementation(((
      url: URL,
      options: https.RequestOptions,
      done: Parameters<typeof httpRequest>[1],
    ) =>
      httpRequest(
        {
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          path: url.pathname,
          method: options.method,
          headers: { ...options.headers, host: url.host },
          signal: options.signal,
          agent: false,
        },
        done,
      )) as unknown as typeof https.request);
    syncBuiltinESMExports();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    syncBuiltinESMExports();
    answers.clear();
    received.length = 0;
  });
  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((closed) => server.close(closed));
  });
  return {
    /** The path of every request, in order. */
    received,
    /** Registers an answer, and returns the address that gives it. */
    receiver(answer: Answer): string {
      const path = `/${randomUUID()}`;
      answers.set(path, answer);
      return `https://hooks.example${path}`;
    },
  };
}
