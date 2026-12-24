import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { longRequestFetch } from '../packages/engine/src/long-request';

const servers: Server[] = [];

async function serve(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/images/edits`;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

const post = (body = '{"prompt":"a boat"}', signal?: AbortSignal): RequestInit => ({
  method: 'POST',
  redirect: 'error',
  headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
  body,
  signal,
});

describe('requests that may take longer than five minutes', () => {
  it('sends the request once, without the built-in fetch and its five-minute limit', async () => {
    const builtIn = vi.fn();
    vi.stubGlobal('fetch', builtIn);
    const seen: { method?: string; headers: IncomingMessage['headers']; body: string }[] = [];
    const url = await serve((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        seen.push({ method: request.method, headers: request.headers, body });
        setTimeout(() => {
          response.setHeader('x-request-id', 'req_fixture');
          response.end('{"data":[{"b64_json":"é"}]}');
        }, 300);
      });
    });
    const response = await longRequestFetch(url, post('{"prompt":"café"}'));
    expect(response.status).toBe(200);
    expect(response.ok).toBe(true);
    expect(response.headers.get('x-request-id')).toBe('req_fixture');
    expect(await response.json()).toEqual({ data: [{ b64_json: 'é' }] });
    expect(builtIn).not.toHaveBeenCalled();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: 'POST',
      body: '{"prompt":"café"}',
      headers: {
        authorization: 'Bearer fixture',
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength('{"prompt":"café"}')),
      },
    });
  });

  it('hands over the answer as it arrives, so a reader can stop at its own size limit', async () => {
    let closed = false;
    const url = await serve((_request, response) => {
      response.on('close', () => (closed = true));
      const timer = setInterval(() => response.write(Buffer.alloc(64_000, 97)), 1);
      response.on('close', () => clearInterval(timer));
    });
    const response = await longRequestFetch(url, post());
    const reader = response.body!.getReader();
    expect((await reader.read()).value!.byteLength).toBeGreaterThan(0);
    await reader.cancel();
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it('returns a refusal with its body', async () => {
    const url = await serve((_request, response) => {
      response.statusCode = 429;
      response.end('{"error":{"code":"rate_limit_exceeded"}}');
    });
    const response = await longRequestFetch(url, post());
    expect(response.ok).toBe(false);
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code: 'rate_limit_exceeded' } });
  });

  it('refuses a redirect, so the key never travels to another address', async () => {
    const elsewhere = vi.fn();
    const target = await serve((_request, response) => {
      elsewhere();
      response.end('{}');
    });
    const url = await serve((_request, response) => {
      response.statusCode = 307;
      response.setHeader('location', target);
      response.end();
    });
    await expect(longRequestFetch(url, post())).rejects.toThrow(/redirect/i);
    expect(elsewhere).not.toHaveBeenCalled();
  });

  it('ends at the time limit of the caller, before and during the answer', async () => {
    const silent = await serve(() => {});
    await expect(longRequestFetch(silent, post('{}', AbortSignal.timeout(50)))).rejects.toThrow();
    const halfway = await serve((_request, response) => {
      response.write('{"data":');
    });
    const response = await longRequestFetch(halfway, post('{}', AbortSignal.timeout(300)));
    await expect(response.text()).rejects.toThrow();
    const never = vi.fn();
    const unused = await serve(never);
    await expect(longRequestFetch(unused, post('{}', AbortSignal.abort()))).rejects.toThrow();
    expect(never).not.toHaveBeenCalled();
  });

  it('fails when the connection closes without a complete answer, instead of waiting for ever', async () => {
    const cut = await serve((request) => request.socket.destroy());
    await expect(longRequestFetch(cut, post())).rejects.toThrow();
    const partial = await serve((request, response) => {
      response.setHeader('content-length', '1000');
      response.write('{"data":');
      setTimeout(() => request.socket.destroy(), 20);
    });
    const response = await longRequestFetch(partial, post());
    await expect(response.text()).rejects.toThrow();
  });
});
