import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { normalizeRequestBody, normalizeRequestHeaders, toWebHeaders } from './public-network.js';

/** Keeps a connection that is quiet for minutes from being dropped on the way to the provider. */
const TCP_KEEP_ALIVE_MS = 30_000;

/**
 * `fetch` for providers that answer only once the work is done. Node's built-in `fetch` gives up on
 * a server that has sent no headers for five minutes, whatever time limit the caller sets, and an
 * image edit can take longer. Here only the caller's `signal` ends the wait.
 *
 * It sends a request once, on a connection of its own, and never repeats it: after a failure the
 * provider may still have accepted the job. Redirects are refused, so a key stays with its provider.
 */
export const longRequestFetch: typeof fetch = async (input, init) => {
  if (input instanceof Request)
    throw new TypeError('Pass the address and the options, not a Request.');
  const url = new URL(input);
  const signal = init?.signal ?? undefined;
  signal?.throwIfAborted();
  const body = normalizeRequestBody(init?.body);
  const headers = normalizeRequestHeaders(init?.headers);
  if (body) headers['content-length'] = String(body.byteLength);
  const send = url.protocol === 'http:' ? httpRequest : httpsRequest;
  return new Promise<Response>((resolve, reject) => {
    const outgoing = send(
      url,
      { method: init?.method ?? 'GET', headers, agent: false, signal },
      (incoming) => {
        const status = incoming.statusCode ?? 0;
        if (status < 200 || status > 599 || (status >= 300 && status < 400)) {
          incoming.destroy();
          reject(
            new Error(
              status >= 300 && status < 400
                ? 'Provider endpoint redirects are not allowed.'
                : `Provider returned unsupported HTTP status (${status}).`,
            ),
          );
          return;
        }
        const empty = status === 204 || status === 205;
        if (empty) incoming.resume();
        resolve(
          new Response(
            empty
              ? null
              : (Readable.toWeb(incoming) as NodeReadableStream as unknown as ReadableStream),
            { status, headers: toWebHeaders(incoming.headers) },
          ),
        );
      },
    );
    outgoing.on('socket', (socket) => socket.setKeepAlive(true, TCP_KEEP_ALIVE_MS));
    outgoing.once('error', reject);
    // A `101 Switching Protocols` answer closes the connection without a response or an error.
    // After a response this changes nothing.
    outgoing.once('close', () =>
      reject(new Error('Provider endpoint closed the connection without a response.')),
    );
    outgoing.end(body);
  });
};
