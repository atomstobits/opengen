import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import { z } from 'zod';
import { McpOAuthError } from './mcp-oauth-error.js';
import {
  createPublicPinnedFetch,
  type PublicPinnedFetchOptions,
  type PublicResolver,
} from './public-network.js';

/**
 * OAuth Client ID Metadata Documents
 * (https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/).
 *
 * An app can use the HTTPS address of a JSON document about itself as its client ID, so it never has
 * to register. The caller chooses that address, so it is read through the guard for outside requests:
 * public addresses only, checked when connecting, and no redirects.
 */
export interface ClientDocumentNetwork extends Pick<
  PublicPinnedFetchOptions,
  'resolve' | 'httpsRequest'
> {
  /** Name servers to ask instead of the system's. */
  dnsServers?: string[];
}
export interface ClientDocument {
  clientName?: string;
  /** As published. The caller decides which of them it accepts. */
  redirectUris: string[];
  /** How long the copy may be used before it is read again. */
  cacheSeconds: number;
}
/** The size the draft recommends. The documents of Claude, ChatGPT and VS Code are under 1 KB. */
const maximumBytes = 5 * 1024;
/** For the whole request. A person is waiting for the sign-in page. */
const defaultTimeoutMs = 5_000;
const minimumCacheSeconds = 5 * 60;
const defaultCacheSeconds = 60 * 60;
const maximumCacheSeconds = 24 * 60 * 60;

const documentSchema = z.object({
  client_id: z.string(),
  client_name: z.string().optional(),
  redirect_uris: z.array(z.string()).min(1),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
});
const refused = (message: string) => new McpOAuthError('invalid_client', message);

/** The host that vouches for the app, or null for an app that registered. */
export function clientDocumentHost(clientId: string): string | null {
  return clientId.startsWith('https://') && URL.canParse(clientId)
    ? new URL(clientId).hostname
    : null;
}
export function assertClientDocumentUrl(clientId: string, issuer: string) {
  const url = URL.canParse(clientId) ? new URL(clientId) : null;
  const host = url?.hostname ?? '';
  if (
    !url ||
    clientId.length > 2_048 ||
    // Addresses are compared as text, so there must be only one way to write each. This also rules
    // out dot segments, a written-out default port and characters that a browser would rewrite.
    url.href !== clientId ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    clientId.includes('#') ||
    url.pathname === '/' ||
    isIP(host.replace(/^\[|\]$/g, '')) ||
    !host.includes('.') ||
    host.endsWith('.') ||
    /\.(local|localhost|internal)$/.test(host) ||
    host === new URL(issuer).hostname
  )
    throw refused(
      'A client ID that is a web address must be a public HTTPS address with a path, in its normal form, without a port, user information or fragment.',
    );
}
function cacheSeconds(cacheControl: string | null): number {
  const value = cacheControl ?? '';
  const maxAge = /(?:^|[\s,])max-age=(\d+)/i.exec(value)?.[1];
  const asked = /(?:^|[\s,])no-(?:store|cache)/i.test(value)
    ? 0
    : maxAge === undefined
      ? defaultCacheSeconds
      : Number(maxAge);
  return Math.min(Math.max(asked, minimumCacheSeconds), maximumCacheSeconds);
}
/**
 * Looks a name up with requests that stop when the signal says so. The usual lookup of the system
 * cannot be stopped, and Node runs only a few at a time. Anyone can start a sign-in with a name whose
 * name server never answers, and that would hold up every other lookup of the process.
 */
function stoppableResolver(signal: AbortSignal, servers?: string[]): PublicResolver {
  return async (hostname) => {
    const resolver = new Resolver({ timeout: 1_000, tries: 2 });
    if (servers) resolver.setServers(servers);
    const stop = () => resolver.cancel();
    signal.addEventListener('abort', stop, { once: true });
    try {
      const [v4, v6] = await Promise.allSettled([
        resolver.resolve4(hostname),
        resolver.resolve6(hostname),
      ]);
      // The first one is used. Many servers have no route for IPv6.
      return [
        ...(v4.status === 'fulfilled' ? v4.value.map((address) => ({ address, family: 4 })) : []),
        ...(v6.status === 'fulfilled' ? v6.value.map((address) => ({ address, family: 6 })) : []),
      ];
    } finally {
      signal.removeEventListener('abort', stop);
    }
  };
}
/**
 * Reads and checks the document. A 503 means that the site gave no usable answer this time, so an
 * earlier copy may still serve. Any other error is about the document itself.
 */
export async function readClientDocument(
  clientId: string,
  options: { network?: ClientDocumentNetwork; timeoutMs?: number } = {},
): Promise<ClientDocument> {
  const host = clientDocumentHost(clientId);
  const signal = AbortSignal.timeout(options.timeoutMs ?? defaultTimeoutMs);
  const { resolve, httpsRequest, dnsServers } = options.network ?? {};
  const read = createPublicPinnedFetch({
    resolve: resolve ?? stoppableResolver(signal, dnsServers),
    httpsRequest,
    maxBytes: maximumBytes,
  });
  let response: Response;
  try {
    response = await read(clientId, {
      redirect: 'error',
      signal,
      headers: { accept: 'application/json', 'user-agent': 'OpenGen-OAuth/0.1' },
    });
  } catch {
    // One message for every cause, so that it cannot be used to look around a private network.
    response = new Response(null, { status: 503 });
  }
  if (response.status === 404 || response.status === 410)
    throw refused(`${host} no longer publishes the details of this app.`);
  if (response.status !== 200)
    throw new McpOAuthError(
      'temporarily_unavailable',
      `OpenGen could not read the details of this app from ${host}. They must be on a public HTTPS address that answers within 5 seconds, without a redirect, in at most 5 KB. Try again in a few minutes.`,
      503,
    );
  const type = response.headers.get('content-type') ?? '';
  let body: unknown;
  try {
    body = /^application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(type)
      ? await response.json()
      : undefined;
  } catch {
    body = undefined;
  }
  const parsed = documentSchema.safeParse(body);
  if (!parsed.success)
    throw refused(
      `The details that ${host} publishes for this app are not a JSON client document with a client_id and redirect_uris.`,
    );
  const document = parsed.data;
  if (document.client_id !== clientId)
    throw refused(
      `The client_id in the details that ${host} publishes for this app is not the address they are published at.`,
    );
  const methods =
    document.token_endpoint_auth_methods_supported ??
    (document.token_endpoint_auth_method ? [document.token_endpoint_auth_method] : ['none']);
  if (
    !methods.includes('none') ||
    !(document.grant_types ?? ['authorization_code']).includes('authorization_code') ||
    !(document.response_types ?? ['code']).includes('code')
  )
    throw refused(
      'OpenGen signs in public apps that use an authorization code: token_endpoint_auth_method "none", grant type "authorization_code" and response type "code".',
    );
  return {
    clientName: document.client_name,
    redirectUris: document.redirect_uris,
    cacheSeconds: cacheSeconds(response.headers.get('cache-control')),
  };
}
