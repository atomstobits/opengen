import { describe, expect, it, vi } from 'vitest';
import { readPublicInput, type InputImportError } from '../packages/engine/src/input-download';
import { readPublicAsset } from '../packages/engine/src/output';
import {
  answeringServer,
  cutOff,
  ok,
  outcome,
  resolve,
  switches,
  switching,
  type Answer,
} from './helpers/answering-server';

const { received, receiver } = answeringServer();

/** A valid WAV file of this many bytes. */
function wav(size: number): Buffer {
  const bytes = Buffer.alloc(size, 7);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(size - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  for (const [at, value] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ] as const)
    bytes.writeUInt16LE(value, at);
  bytes.writeUInt32LE(8_000, 24);
  bytes.writeUInt32LE(16_000, 28);
  bytes.write('data', 36);
  bytes.writeUInt32LE(size - 44, 40);
  return bytes;
}
const small = wav(1_000);
const large = wav(4_000_000);
const file =
  (bytes: Buffer, headers = `Content-Length: ${bytes.length}\r\n`): Answer =>
  (socket) => {
    socket.write(`${ok}Content-Type: audio/wav\r\n${headers}\r\n`);
    socket.end(bytes);
  };
const redirect =
  (to: string): Answer =>
  (socket) =>
    socket.end(`HTTP/1.1 302 Found\r\nLocation: ${to}\r\nContent-Length: 0\r\n\r\n`);

const input = (answer: Answer, maxBytes?: number) =>
  readPublicInput(receiver(answer), { resolve, maxRedirects: 3, maxBytes });
const output = (answer: Answer, maxBytes?: number) =>
  readPublicAsset(receiver(answer), { resolve, maxBytes, timeoutMs: 30_000 });

const code = (work: ReturnType<typeof input>) =>
  outcome(work, (error) => ({ code: (error as InputImportError).code }));

describe.each([
  ['an input', input, { failed: 'Input media could not be downloaded.' }],
  ['an output', output, { failed: expect.any(String) }],
])('downloading %s from a server that answers badly', (_what, read, failed) => {
  it('does not wait for a server that switches to another protocol', async () => {
    expect(await outcome(read(switches))).toEqual(failed);
    expect(await outcome(read((socket) => socket.write(switching)))).toEqual(failed);
  });

  it.each(cutOff)('counts an answer that is cut off in %s as failed', async (_where, answer) => {
    expect(await outcome(read(answer))).toEqual(failed);
  });

  it('counts a connection that closes without an answer as failed', async () => {
    expect(await outcome(read((socket) => socket.end()))).toEqual(failed);
  });

  it.each<[string, Answer]>([
    ['never answers', () => undefined],
    ['stops half way', (s) => s.write(`${ok}Content-Length: 100\r\n\r\nhalf`)],
  ])('stops at the time limit when the server %s', async (_when, answer) => {
    // Both limits here are 30 seconds. With any other limit, this test keeps waiting.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms === 30_000 ? 200 : ms));
    const started = performance.now();
    expect(await outcome(read(answer))).toEqual({
      failed: expect.stringMatching(/timed out|aborted/),
    });
    expect(performance.now() - started).toBeGreaterThan(150);
  });

  it.each<[string, Buffer, Answer]>([
    ['of 4 MB', large, file(large)],
    ['of 4 MB that ends when the connection closes', large, file(large, 'Connection: close\r\n')],
    ['of a few bytes', small, file(small)],
    [
      'before a reset',
      small,
      (s) =>
        s.write(
          Buffer.concat([Buffer.from(`${ok}Content-Length: ${small.length}\r\n\r\n`), small]),
          () => s.resetAndDestroy(),
        ),
    ],
    [
      'after an early hint',
      small,
      (s) => {
        s.write('HTTP/1.1 103 Early Hints\r\nLink: </a>\r\n\r\n');
        file(small)(s);
      },
    ],
  ])('still reads a complete file %s', async (_which, bytes, answer) => {
    const result = await outcome(read(answer));
    expect(result).toMatchObject({ mediaType: 'audio/wav' });
    expect((result as { bytes: Buffer }).bytes.equals(bytes)).toBe(true);
  });
});

it('keeps the reason when an output is cut off after its answer began', async () => {
  const lastByteMissing: Answer = (socket) =>
    socket.end(`${ok}Content-Length: 1000\r\n\r\n${'x'.repeat(999)}`);
  expect(await outcome(output(lastByteMissing))).toEqual({ failed: 'aborted' });
});

describe('downloading an input', () => {
  it('still follows a redirect, and fails when the next server switches protocols', async () => {
    const moved = receiver(file(large));
    expect(await outcome(input(redirect(moved)))).toMatchObject({ byteLength: large.length });
    expect(received).toHaveLength(2);
    expect(await code(input(redirect(receiver(switches))))).toEqual({
      code: 'input_download_failed',
    });
  });

  it.each<[string, Answer]>([
    ['input_too_large', file(large)],
    ['input_too_large', file(large, 'Connection: close\r\n')],
    ['invalid_input_media', (s) => s.end(`${ok}Content-Type: text/html\r\n\r\n<p>`)],
    ['invalid_input_media', (s) => s.end(`${ok}Content-Length: 0\r\n\r\n`)],
    ['invalid_input_media', (s) => s.end(`${ok}Content-Length: 5\r\n\r\nhello`)],
    ['input_download_failed', (s) => s.end('HTTP/1.1 404 Gone\r\nContent-Length: 0\r\n\r\n')],
  ])('still gives the reason %s', async (reason, answer) => {
    expect(await code(input(answer, 1_000_000))).toEqual({ code: reason });
  });

  it('still reports a time limit as a time limit', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms === 30_000 ? 200 : ms));
    expect(await code(input(() => undefined))).toEqual({ code: 'input_download_timeout' });
  });
});

describe('downloading an output', () => {
  it.each<[RegExp, Answer]>([
    [/size limit/, file(large)],
    [/size limit/, file(large, 'Connection: close\r\n')],
    [/media type/, (s) => s.end(`${ok}Content-Type: text/html\r\n\r\n<p>`)],
    [/empty/, (s) => s.end(`${ok}Content-Length: 0\r\n\r\n`)],
    [/download failed/, (s) => s.end('HTTP/1.1 404 Gone\r\nContent-Length: 0\r\n\r\n')],
  ])('still gives the reason %s', async (reason, answer) => {
    expect(await outcome(output(answer, 1_000_000))).toEqual({
      failed: expect.stringMatching(reason),
    });
  });
});
