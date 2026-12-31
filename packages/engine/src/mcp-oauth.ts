import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  mcpConnectionIdleDays,
  mcpConnectionMaximumDays,
  readUserCode,
  userCodeLetters,
  type RoutingPolicy,
} from '@media-router/contracts';
import { type AccountStore, type Principal, tokenHash } from './accounts.js';
import { isIP } from 'node:net';
import {
  assertClientDocumentUrl,
  clientDocumentHost,
  readClientDocument,
  type ClientDocument,
  type ClientDocumentNetwork,
} from './mcp-client-document.js';
import { McpOAuthError } from './mcp-oauth-error.js';
import { assistantFamily, type AssistantFamily } from './mcp-assistant.js';
import { intersectRoutingPolicies } from './routing-governance.js';
import { revalidateGovernanceAuthority } from './governance-authority.js';

export { McpOAuthError };
export const mcpOAuthScopes = ['read', 'generate'] as const;
export type McpOAuthScope = (typeof mcpOAuthScopes)[number];
export type McpConsentCompletionState = 'connected' | 'pending' | 'expired';
export interface PendingAuthorizationSummary {
  requestId: string;
  client: {
    id: string;
    name: string;
    host: string | null;
    redirectOrigin: string;
    isLocal: boolean;
    isConfirmed: boolean;
    otherDevice: boolean;
  };
  assistant: AssistantFamily;
  requestedScopes: McpOAuthScope[];
  resource: string;
  /** True only for non-device, host-verified remote HTTPS document clients (e.g. claude.ai, chatgpt.com). */
  eligibleForCombinedLoginConsent: boolean;
}
export interface McpAutoApprovalResult {
  redirectTo: string;
  workspaceId: string;
  scopes: McpOAuthScope[];
  assistant: AssistantFamily;
}
/** Sign-in for a program on a machine without a browser (RFC 8628). */
export const mcpDeviceGrantType = 'urn:ietf:params:oauth:grant-type:device_code';
/**
 * Requests allowed in one clock hour, for one caller address and for the whole installation.
 *
 * One address is not one person. Claude on the web and on the desktop connects from Anthropic's own
 * servers, so all of its users share a few addresses
 * (https://platform.claude.com/docs/en/api/ip-addresses). Registrations and token requests come from
 * there, so one address may use half of what the installation allows: plenty for a shared source, and
 * never enough for one source to turn everyone else away.
 *
 * Authorization requests come from the person's own browser, so that limit is lower.
 *
 * A `document` request is an authorization request that makes OpenGen read an app's document from
 * another site. Most find a stored copy and do not count.
 *
 * Sign-in from another device has its own limits: `device` for starting one, `deviceCode` for typing
 * a short code and `devicePoll` for a program that asks whether the person has answered. One such
 * sign-in can ask 180 times, so counting that as `token` would let a few dozen of them stop every
 * connected app from renewing. Like `revoke`, asking has no limit for the whole installation: it only
 * reads one row, and a shared limit would let one address hold up everyone who waits. Guessing a short
 * code gets nowhere at these rates: there are 25.6 billion, and a right guess only lets the guesser
 * approve with their own account.
 *
 * Check the address first. A request refused there must not use up the installation's allowance.
 */
export const mcpOAuthHourlyLimits = {
  register: { address: 250, installation: 500 },
  authorize: { address: 120, installation: 10_000 },
  document: { address: 30, installation: 500 },
  token: { address: 5_000, installation: 10_000 },
  revoke: { address: 1_000 },
  device: { address: 60, installation: 2_000 },
  deviceCode: { address: 30, installation: 3_000 },
  devicePoll: { address: 5_000 },
} as const;
/** How long the person has to approve on another device, and how often the program may ask. */
const deviceCodeSeconds = 900;
const devicePollSeconds = 5;
/**
 * How long an app record is kept while nobody approves it. Approval normally follows registration
 * within a minute, and seldom takes more than a few hours. An app that saved its record and comes
 * back later than this has to connect again.
 */
export const mcpUnapprovedClientDays = 14;
/**
 * How long ended browser authorization requests stay in the database for drop-off auditing.
 * Device-code requests still clear an hour after expiry so their short codes do not linger.
 */
export const mcpEndedRequestRetentionDays = 30;
/**
 * Registered apps nobody approved that an installation keeps. Approved ones do not count. Neither do
 * apps with a document: they need no record to come back, and anyone can make up addresses for them,
 * so they must not use up the places of apps that register. The hourly limit on reading documents and
 * the time their copies are kept bound them instead.
 */
const maximumUnapprovedClients = 5_000;
/** How long the last good copy of an app's document serves while its site gives no answer. */
const documentGraceHours = 24;
/**
 * Short window during which a concurrent or retried refresh with the just-rotated token returns
 * the exact replacement token pair instead of revoking the whole grant family. Ends immediately
 * once the replacement refresh token is used, the grant is revoked, or the window expires.
 */
export const mcpRefreshRotationGraceSeconds = 15;
const refreshGraceInfo = Buffer.from('opengen-mcp-oauth-refresh-grace-v1', 'utf8');
const refreshGraceIvBytes = 12;
const opaque = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;
const requestPattern = /^og_req_[A-Za-z0-9_-]{43}$/;
const accessPattern = /^og_mcp_a_[A-Za-z0-9_-]{43}$/;
const refreshPattern = /^og_mcp_r_[A-Za-z0-9_-]{43}$/;
const deviceCodePattern = /^og_dev_[A-Za-z0-9_-]{43}$/;
const invalid = (
  message = 'The authorization is invalid, expired or no longer permitted.',
  reason?: string,
) => new McpOAuthError('invalid_grant', message, 400, reason);

interface RefreshGracePayload {
  access_token: string;
  refresh_token: string;
  scope: string;
  access_expires_at: string;
}

function deriveRefreshGraceKey(refreshToken: string, grantId: string): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(refreshToken, 'utf8'),
      Buffer.from(grantId, 'utf8'),
      refreshGraceInfo,
      32,
    ),
  );
}

function refreshGraceAad(grantId: string, clientId: string, refreshTokenHash: string): Buffer {
  return Buffer.from(`${grantId}:${clientId}:${refreshTokenHash}`, 'utf8');
}

function sealRefreshGracePayload(
  payload: RefreshGracePayload,
  refreshToken: string,
  grantId: string,
  clientId: string,
  refreshTokenHash: string,
): string {
  const key = deriveRefreshGraceKey(refreshToken, grantId);
  const iv = randomBytes(refreshGraceIvBytes);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(refreshGraceAad(grantId, clientId, refreshTokenHash));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function openRefreshGracePayload(
  sealed: string,
  refreshToken: string,
  grantId: string,
  clientId: string,
  refreshTokenHash: string,
): RefreshGracePayload | null {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[1]!, 'base64url');
    const tag = Buffer.from(parts[2]!, 'base64url');
    const ciphertext = Buffer.from(parts[3]!, 'base64url');
    if (iv.length !== refreshGraceIvBytes || tag.length !== 16) return null;
    const key = deriveRefreshGraceKey(refreshToken, grantId);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(refreshGraceAad(grantId, clientId, refreshTokenHash));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf8',
    );
    const parsed = JSON.parse(plaintext) as Partial<RefreshGracePayload>;
    if (
      typeof parsed.access_token !== 'string' ||
      !accessPattern.test(parsed.access_token) ||
      typeof parsed.refresh_token !== 'string' ||
      !refreshPattern.test(parsed.refresh_token) ||
      typeof parsed.scope !== 'string' ||
      typeof parsed.access_expires_at !== 'string' ||
      !Number.isFinite(Date.parse(parsed.access_expires_at))
    ) {
      return null;
    }
    return {
      access_token: parsed.access_token,
      refresh_token: parsed.refresh_token,
      scope: parsed.scope,
      access_expires_at: parsed.access_expires_at,
    };
  } catch {
    return null;
  }
}
const denied = () =>
  new McpOAuthError(
    'access_denied',
    'Sign in with an eligible workspace account and select a workspace you can use.',
    403,
  );
export function oauthScopes(value = 'read generate'): McpOAuthScope[] {
  const values = [...new Set(value.split(/\s+/).filter(Boolean))];
  if (!values.length || values.some((scope) => !mcpOAuthScopes.includes(scope as McpOAuthScope)))
    throw new McpOAuthError('invalid_scope', 'Only read and generate scopes are supported.');
  return values as McpOAuthScope[];
}
export function validateOAuthRedirect(
  value: string,
  { anyLocalhostPort = false }: { anyLocalhostPort?: boolean } = {},
): string {
  if (/[\u0000-\u0020\u007f]/.test(value))
    throw new McpOAuthError(
      'invalid_redirect_uri',
      'Redirect URIs cannot contain raw spaces or control characters.',
    );
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new McpOAuthError(
      'invalid_redirect_uri',
      'A registered HTTPS or loopback redirect URI is required.',
    );
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // RFC 8252 prefers literals. Exact localhost callbacks with explicit ports support native clients.
  // An app's document cannot know the port of the day, so there it may be left out.
  const localhost =
    host === 'localhost' &&
    (/^http:\/\/localhost:[1-9][0-9]{0,4}\//.test(value) ||
      (anyLocalhostPort && value.startsWith('http://localhost/')));
  const loopback =
    (host === '127.0.0.1' || host === '::1' || localhost) && url.protocol === 'http:';
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.has('code') ||
    url.searchParams.has('state') ||
    url.searchParams.has('error') ||
    (!loopback &&
      (url.protocol !== 'https:' ||
        Boolean(isIP(host)) ||
        !host.includes('.') ||
        /\.(local|localhost|internal)$/i.test(host)))
  )
    throw new McpOAuthError(
      'invalid_redirect_uri',
      'Redirects require public HTTPS, literal HTTP loopback or exact http://localhost:<port>/ callbacks, without user information, fragments or OAuth response parameters.',
    );
  // Exact string matching for HTTPS and localhost; literal IP loopback ports follow RFC 8252 §7.3.
  return value;
}
function loopbackParts(value: string): { template: string; hasExplicitPort: boolean } | null {
  const match =
    /^(http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost))(?::([1-9][0-9]{0,4}))?(\/[^\s?#\\]*)?(\?[^\s#\\]*)?$/.exec(
      value,
    );
  if (!match) return null;
  const [, schemeHost, portStr, rawPath = '', rawQuery = ''] = match;
  if (portStr !== undefined) {
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' || parsed.username || parsed.password || parsed.hash) return null;
  if (!(
    (schemeHost === 'http://127.0.0.1' && parsed.hostname === '127.0.0.1') ||
    (schemeHost === 'http://[::1]' && parsed.hostname === '[::1]') ||
    (schemeHost === 'http://localhost' && parsed.hostname === 'localhost')
  ))
    return null;
  const expectedPath = rawPath === '' ? '/' : rawPath;
  if (parsed.pathname !== expectedPath || parsed.search !== rawQuery) return null;
  return {
    template: `${schemeHost}${expectedPath}${rawQuery}`,
    hasExplicitPort: portStr !== undefined,
  };
}
export function matchesRegisteredRedirect(
  registeredUris: readonly string[],
  requestedUri: string,
): boolean {
  if (registeredUris.includes(requestedUri)) return true;
  try {
    validateOAuthRedirect(requestedUri);
  } catch {
    return false;
  }
  const requested = loopbackParts(requestedUri);
  if (!requested || !requested.hasExplicitPort) return false;
  return registeredUris.some((registered) => {
    const candidate = loopbackParts(registered);
    if (candidate === null || candidate.template !== requested.template) return false;
    // A localhost address with a port means that port only.
    return !candidate.hasExplicitPort || !registered.startsWith('http://localhost');
  });
}
/**
 * The address the OpenGen command-line tool registers, or null for any other app. Only that tool may
 * sign in from another device, because the approval page then has no return address that tells apps
 * apart. Anyone can copy the shape, so this does not prove who asks. It stops a stranger from choosing
 * the name that the approval page shows.
 */
function commandLineRedirect(app?: { name: string; redirect_uris: string[] }): string | null {
  if (app?.name !== 'OpenGen CLI' || app.redirect_uris.length !== 1) return null;
  const redirect = loopbackParts(app.redirect_uris[0]!);
  return redirect?.template === 'http://127.0.0.1/callback' ? app.redirect_uris[0]! : null;
}
function clientName(value: string | undefined, fallback: string): string {
  const name = value?.trim() || fallback;
  if (name.length > 120 || /[\u0000-\u001f]/.test(name))
    throw new McpOAuthError(
      'invalid_client_metadata',
      'Client name must be 1–120 printable characters.',
    );
  return name;
}
/**
 * What OpenGen uses of an app's document. The document is the same for every service, so it may list
 * redirect addresses that OpenGen refuses. Those are left out, and a sign-in that asks for one fails.
 */
function acceptedDetails(document: ClientDocument, host: string) {
  const redirects = document.redirectUris.filter((value) => {
    try {
      return validateOAuthRedirect(value, { anyLocalhostPort: true });
    } catch {
      return false;
    }
  });
  if (!redirects.length)
    throw new McpOAuthError(
      'invalid_client',
      `The details that ${host} publishes for this app have no HTTPS or loopback redirect address.`,
    );
  return {
    name: clientName(document.clientName, host.slice(0, 120)),
    redirects: [...new Set(redirects)],
    cacheSeconds: document.cacheSeconds,
  };
}
export function intersectOAuthPolicy(
  snapshot?: RoutingPolicy,
  current?: RoutingPolicy,
): RoutingPolicy | undefined {
  return intersectRoutingPolicies(snapshot, current);
}
interface GrantRow {
  id: string;
  client_id: string;
  workspace_id: string;
  resource: string;
  membership_id: string | null;
  membership_epoch: string | null;
  source_key_id: string | null;
  scopes: McpOAuthScope[];
  policy_snapshot: RoutingPolicy | null;
  max_cost_micros: string | null;
  expires_at: Date;
  revoked_at: Date | null;
}
export interface AuthorizationParameters {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  responseType: 'code';
  scope?: string;
  state?: string;
  resource?: string;
}
export class McpOAuthStore {
  readonly issuer: string;
  readonly resource: string;
  readonly readonlyResource: string;
  readonly rescueAliasResource: string;
  readonly allowedResources: readonly string[];
  private readonly clientIdDocuments: boolean;
  private readonly clientDocumentNetwork?: ClientDocumentNetwork;
  private readonly refreshGraceMs: number;
  constructor(
    readonly pool: Pool,
    readonly accounts: AccountStore,
    options: {
      issuer: string;
      /** Let an app use the address of its own document as its client ID. On unless false. */
      clientIdDocuments?: boolean;
      clientDocumentNetwork?: ClientDocumentNetwork;
      /** Concurrent refresh-token rotation grace window in ms (0 disables grace replay). */
      refreshGraceMs?: number;
    },
  ) {
    this.clientIdDocuments = options.clientIdDocuments ?? true;
    this.clientDocumentNetwork = options.clientDocumentNetwork;
    const configuredGraceMs = options.refreshGraceMs ?? mcpRefreshRotationGraceSeconds * 1000;
    this.refreshGraceMs =
      Number.isFinite(configuredGraceMs) && configuredGraceMs > 0
        ? Math.floor(configuredGraceMs)
        : 0;
    const url = new URL(options.issuer);
    if (
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    )
      throw new Error('OpenGen OAuth issuer must be an HTTPS origin or local development origin.');
    this.issuer = url.origin;
    this.resource = `${this.issuer}/mcp`;
    this.readonlyResource = `${this.issuer}/mcp/readonly`;
    this.rescueAliasResource = `${this.issuer}/mpc`;
    this.allowedResources = [this.resource, this.readonlyResource, this.rescueAliasResource];
  }
  metadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/oauth/authorize`,
      token_endpoint: `${this.issuer}/oauth/token`,
      registration_endpoint: `${this.issuer}/oauth/register`,
      revocation_endpoint: `${this.issuer}/oauth/revoke`,
      device_authorization_endpoint: `${this.issuer}/oauth/device_authorization`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token', mcpDeviceGrantType],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...mcpOAuthScopes],
      // RFC 9207. ChatGPT uses one client ID for everyone only when this is offered.
      authorization_response_iss_parameter_supported: true,
      ...(this.clientIdDocuments ? { client_id_metadata_document_supported: true } : {}),
    };
  }
  resourceMetadata() {
    return {
      resource: this.resource,
      authorization_servers: [this.issuer],
      bearer_methods_supported: ['header'],
      scopes_supported: [...mcpOAuthScopes],
      resource_name: 'OpenGen',
    };
  }
  readonlyResourceMetadata() {
    return {
      resource: this.readonlyResource,
      authorization_servers: [this.issuer],
      bearer_methods_supported: ['header'],
      scopes_supported: ['read'],
      resource_name: 'OpenGen',
    };
  }
  rescueAliasResourceMetadata() {
    return {
      ...this.resourceMetadata(),
      resource: this.rescueAliasResource,
    };
  }
  private isAllowedResource(value: string): boolean {
    return (
      value === this.resource ||
      value === this.readonlyResource ||
      value === this.rescueAliasResource
    );
  }
  private resourceMatches(value?: string) {
    if (value !== undefined && !this.isAllowedResource(value))
      throw new McpOAuthError(
        'invalid_target',
        'The resource must be the canonical OpenGen MCP URL.',
      );
  }
  private async transaction<T>(operation: (client: PoolClient) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async rateLimit(action: string, identity: string, limit: number) {
    const bucket = tokenHash(`${action}:${identity}`);
    const result = await this.pool.query(
      `INSERT INTO mr_mcp_oauth_limits(bucket,window_start,count) VALUES($1,date_trunc('hour',now()),1)
      ON CONFLICT(bucket) DO UPDATE SET window_start=date_trunc('hour',now()),count=CASE WHEN mr_mcp_oauth_limits.window_start=date_trunc('hour',now()) THEN mr_mcp_oauth_limits.count+1 ELSE 1 END RETURNING count`,
      [bucket],
    );
    if (result.rows[0].count > limit)
      throw new McpOAuthError(
        'slow_down',
        'Too many authorization requests. Try again later.',
        429,
      );
  }
  async registerClient(input: { clientName?: string; redirectUris: string[] }, requester: string) {
    const { register } = mcpOAuthHourlyLimits;
    await this.rateLimit('register', requester, register.address);
    await this.rateLimit('register-global', 'installation', register.installation);
    if (input.redirectUris.length < 1 || input.redirectUris.length > 10)
      throw new McpOAuthError(
        'invalid_client_metadata',
        'Register one to ten exact redirect URIs.',
      );
    const redirects = [...new Set(input.redirectUris.map((value) => validateOAuthRedirect(value)))];
    const name = clientName(input.clientName, 'MCP client');
    return this.transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('opengen-mcp-client-registration'))",
      );
      await this.removeUnapprovedClients(client);
      const unapproved = Number(
        (
          await client.query(
            `SELECT count(*) AS count FROM mr_mcp_oauth_clients c
             WHERE c.document_expires_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM mr_mcp_oauth_grants g WHERE g.client_id=c.id)`,
          )
        ).rows[0].count,
      );
      if (unapproved >= maximumUnapprovedClients)
        throw new McpOAuthError(
          'temporarily_unavailable',
          'Client registration capacity has been reached.',
          503,
        );
      const clientId = `og_client_${randomUUID()}`;
      await client.query(
        'INSERT INTO mr_mcp_oauth_clients(id,name,redirect_uris) VALUES($1,$2,$3)',
        [clientId, name, JSON.stringify(redirects)],
      );
      return {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: name,
        redirect_uris: redirects,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: 'read generate',
      };
    });
  }
  /**
   * Removes app records that nobody approved in time. A record stays if it has an approval, even one
   * that has ended, or a sign-in in progress. The extra hour on a sign-in keeps this clear of an
   * approval that is being saved just as the sign-in runs out.
   *
   * The copy of an app's document goes as soon as it can no longer serve, because it can be read
   * again. The extra hour there keeps this clear of a sign-in that is starting with that copy.
   *
   * It never waits for a lock, so it cannot hold up or fail a sign-in: a record in use is skipped
   * until the next registration. At most 500 go at once, to keep that registration quick.
   */
  private async removeUnapprovedClients(client: PoolClient) {
    const inUse = `EXISTS (SELECT 1 FROM mr_mcp_oauth_grants g WHERE g.client_id=c.id)
      OR EXISTS (SELECT 1 FROM mr_mcp_oauth_requests r WHERE r.client_id=c.id AND r.expires_at>now()-interval '1 hour')`;
    const ids = (
      await client.query<{ id: string }>(
        `SELECT c.id FROM mr_mcp_oauth_clients c
         WHERE CASE WHEN c.document_expires_at IS NULL
             THEN c.created_at<now()-$1::int*interval '24 hours'
             ELSE c.document_expires_at<now()-($2::int+1)*interval '1 hour' END
           AND NOT (${inUse})
         ORDER BY c.created_at LIMIT 500 FOR UPDATE OF c SKIP LOCKED`,
        [mcpUnapprovedClientDays, documentGraceHours],
      )
    ).rows.map((row) => row.id);
    if (!ids.length) return;
    // These rows are locked now, so nothing new can point at them. Look again for what was saved
    // between the search and the lock, archiving browser requests within the 30-day retention
    // window into mr_mcp_oauth_ended_requests before deleting them so drop-off history survives
    // unapproved client and expired document-copy cleanup.
    await client.query(
      `WITH doomed AS (
         SELECT r.id,r.client_id,c.name AS client_name,r.redirect_uri,r.resource,
                r.scopes,r.expires_at,r.completed_at,r.device_code_hash
         FROM mr_mcp_oauth_requests r JOIN mr_mcp_oauth_clients c ON c.id=r.client_id
         WHERE c.id=ANY($1::text[]) AND NOT (${inUse}) FOR UPDATE OF r SKIP LOCKED
       ),
       archived AS (
         INSERT INTO mr_mcp_oauth_ended_requests(
           id,client_id,client_name,redirect_uri,resource,scopes,expires_at,completed_at
         )
         SELECT id,client_id,client_name,redirect_uri,resource,scopes,expires_at,completed_at
         FROM doomed
         WHERE device_code_hash IS NULL
           AND expires_at>=now()-$2::int*interval '24 hours'
         ON CONFLICT (id) DO NOTHING
       )
       DELETE FROM mr_mcp_oauth_requests WHERE id IN (SELECT id FROM doomed)`,
      [ids, mcpEndedRequestRetentionDays],
    );
    await client.query(
      `DELETE FROM mr_mcp_oauth_clients c WHERE c.id=ANY($1::text[])
         AND NOT EXISTS (SELECT 1 FROM mr_mcp_oauth_grants g WHERE g.client_id=c.id)
         AND NOT EXISTS (SELECT 1 FROM mr_mcp_oauth_requests r WHERE r.client_id=c.id)`,
      [ids],
    );
  }
  /** Makes sure that a current copy of the app's document is stored, reading it if necessary. */
  private async loadClientDocument(clientId: string, host: string, requester: string) {
    assertClientDocumentUrl(clientId, this.issuer);
    const copy = (
      await this.pool.query<{ current: boolean; usable: boolean }>(
        `SELECT document_expires_at>now() AS current,
           document_expires_at>now()-$2::int*interval '1 hour' AS usable
         FROM mr_mcp_oauth_clients WHERE id=$1`,
        [clientId, documentGraceHours],
      )
    ).rows[0];
    if (copy?.current) return;
    let details: ReturnType<typeof acceptedDetails>;
    try {
      const { document: limit } = mcpOAuthHourlyLimits;
      await this.rateLimit('document', requester, limit.address);
      await this.rateLimit('document-global', 'installation', limit.installation);
      details = acceptedDetails(
        await readClientDocument(clientId, { network: this.clientDocumentNetwork }),
        host,
      );
    } catch (error) {
      const status = error instanceof McpOAuthError ? error.statusCode : 500;
      // The site gave no answer, or it is not its turn to be asked. Neither says that the app changed.
      if ([429, 503].includes(status) && copy?.usable) return;
      // The document is gone or no longer valid. End its copy, or the next failure to read the
      // document would bring it back.
      if (status === 400)
        await this.pool.query(
          `UPDATE mr_mcp_oauth_clients
           SET document_expires_at=LEAST(document_expires_at,now()-$2::int*interval '1 hour')
           WHERE id=$1`,
          [clientId, documentGraceHours],
        );
      throw error;
    }
    await this.transaction(async (client) => {
      await client.query(
        `INSERT INTO mr_mcp_oauth_clients(id,name,redirect_uris,document_expires_at)
         VALUES($1,$2,$3,now()+$4::int*interval '1 second')
         ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,redirect_uris=EXCLUDED.redirect_uris,
           document_expires_at=EXCLUDED.document_expires_at`,
        [clientId, details.name, JSON.stringify(details.redirects), details.cacheSeconds],
      );
      await this.removeUnapprovedClients(client);
    });
  }
  private requestedScopes(scope: string | undefined, resource: string) {
    const scopes = oauthScopes(
      scope ?? (resource === this.readonlyResource ? 'read' : 'read generate'),
    );
    if (resource === this.readonlyResource && scopes.some((value) => value !== 'read'))
      throw new McpOAuthError(
        'invalid_scope',
        'The read-only MCP resource only supports the read scope.',
      );
    return scopes;
  }
  /**
   * Removes sign-ins that ran out. Browser authorization requests stay for 30 days so consent
   * abandonment remains observable in analytics and database audits; device sign-ins still clear an
   * hour after expiry so polling clients receive `expired_token` briefly and short codes do not linger.
   */
  private async removeEndedRequests() {
    await this.pool.query(
      `DELETE FROM mr_mcp_oauth_requests
       WHERE (
         (device_code_hash IS NULL AND expires_at<now()-$1::int*interval '24 hours')
         OR (device_code_hash IS NOT NULL AND expires_at<now()-interval '1 hour')
       )
         AND id NOT IN (SELECT request_id FROM mr_mcp_oauth_codes)`,
      [mcpEndedRequestRetentionDays],
    );
    await this.pool.query(
      `DELETE FROM mr_mcp_oauth_ended_requests
       WHERE expires_at<now()-$1::int*interval '24 hours'`,
      [mcpEndedRequestRetentionDays],
    );
  }
  async beginAuthorization(input: AuthorizationParameters, requester: string) {
    const { authorize } = mcpOAuthHourlyLimits;
    await this.rateLimit('authorize', requester, authorize.address);
    await this.rateLimit('authorize-global', 'installation', authorize.installation);
    this.resourceMatches(input.resource);
    const targetResource = input.resource ?? this.resource;
    if (
      input.responseType !== 'code' ||
      input.codeChallengeMethod !== 'S256' ||
      !/^[A-Za-z0-9_-]{43}$/.test(input.codeChallenge) ||
      (input.state?.length ?? 0) > 4096
    )
      throw new McpOAuthError(
        'invalid_request',
        'Authorization code with an S256 PKCE challenge is required.',
      );
    const documentHost = this.clientIdDocuments ? clientDocumentHost(input.clientId) : null;
    if (documentHost) await this.loadClientDocument(input.clientId, documentHost, requester);
    const id = opaque('og_req_');
    await this.removeEndedRequests();
    const assistant = await this.transaction(async (client) => {
      // Holds the app record until the sign-in is saved, so removeUnapprovedClients skips it.
      // With documents switched off, nothing keeps their copies up to date, so none may serve.
      const row = (
        await client.query(
          `SELECT id,name,redirect_uris FROM mr_mcp_oauth_clients
           WHERE id=$1 AND (document_expires_at IS NULL OR $2) FOR KEY SHARE`,
          [input.clientId, this.clientIdDocuments],
        )
      ).rows[0];
      if (!row)
        throw new McpOAuthError(
          'invalid_request',
          `This app is not registered with OpenGen. A registration nobody approves is removed after ${mcpUnapprovedClientDays} days. Remove OpenGen from the app, then connect it again.`,
        );
      if (!matchesRegisteredRedirect(row.redirect_uris, input.redirectUri))
        throw new McpOAuthError('invalid_request', 'The exact redirect URI is not registered.');
      const scopes = this.requestedScopes(input.scope, targetResource);
      await client.query(
        `INSERT INTO mr_mcp_oauth_requests(id,client_id,redirect_uri,scopes,state,challenge,resource,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes')`,
        [
          id,
          input.clientId,
          input.redirectUri,
          JSON.stringify(scopes),
          input.state ?? null,
          input.codeChallenge,
          targetResource,
        ],
      );
      return assistantFamily({ ...input, name: row.name });
    });
    return {
      requestId: id,
      consentUrl: `${this.issuer}/oauth/consent?request=${encodeURIComponent(id)}`,
      assistant,
    };
  }
  /** For analytics only. Also answers for a request that was approved, refused or ran out of time. */
  async authorizationAssistant(id: string): Promise<AssistantFamily | null> {
    if (!requestPattern.test(id)) return null;
    const row = (
      await this.pool.query<{ client_id: string; name: string; redirect_uri: string }>(
        `SELECT r.client_id,r.redirect_uri,c.name
         FROM mr_mcp_oauth_requests r JOIN mr_mcp_oauth_clients c ON c.id=r.client_id
         WHERE r.id=$1
         UNION ALL
         SELECT e.client_id,e.redirect_uri,e.client_name AS name
         FROM mr_mcp_oauth_ended_requests e
         WHERE e.id=$1
         LIMIT 1`,
        [id],
      )
    ).rows[0];
    return row
      ? assistantFamily({ clientId: row.client_id, name: row.name, redirectUri: row.redirect_uri })
      : null;
  }
  /**
   * Starts a sign-in that the person approves on another device. The program keeps `device_code` and
   * asks with it. The person sees `user_code` in both places and compares.
   */
  async beginDevice(
    input: { clientId: string; scope?: string; resource?: string },
    requester: string,
  ) {
    const { device } = mcpOAuthHourlyLimits;
    await this.rateLimit('device', requester, device.address);
    await this.rateLimit('device-global', 'installation', device.installation);
    this.resourceMatches(input.resource);
    const resource = input.resource ?? this.resource;
    const scopes = this.requestedScopes(input.scope, resource);
    const deviceCode = opaque('og_dev_');
    await this.removeEndedRequests();
    const userCode = await this.transaction(async (client) => {
      // Holds the app record until the sign-in is saved, so removeUnapprovedClients skips it.
      const redirect = commandLineRedirect(
        (
          await client.query<{ name: string; redirect_uris: string[] }>(
            `SELECT name,redirect_uris FROM mr_mcp_oauth_clients
             WHERE id=$1 AND document_expires_at IS NULL FOR KEY SHARE`,
            [input.clientId],
          )
        ).rows[0],
      );
      if (!redirect)
        throw new McpOAuthError(
          'unauthorized_client',
          'Only the OpenGen command-line tool can sign in from another device.',
        );
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = readUserCode(
          Array.from({ length: 8 }, () => userCodeLetters[randomInt(userCodeLetters.length)]).join(
            '',
          ),
        )!;
        const saved = await client.query(
          `INSERT INTO mr_mcp_oauth_requests(id,client_id,redirect_uri,scopes,challenge,resource,device_code_hash,user_code,expires_at)
           VALUES($1,$2,$3,$4,$5,$6,$5,$7,now()+$8::int*interval '1 second') ON CONFLICT DO NOTHING`,
          [
            opaque('og_req_'),
            input.clientId,
            redirect,
            JSON.stringify(scopes),
            // Also stored as the challenge. No verifier can match a value of this length, so a
            // device code is of no use as an authorization code.
            tokenHash(deviceCode),
            resource,
            code,
            deviceCodeSeconds,
          ],
        );
        if (saved.rowCount) return code;
      }
      throw new McpOAuthError(
        'temporarily_unavailable',
        'No sign-in code is free. Try again in a few minutes.',
        503,
      );
    });
    return {
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: `${this.issuer}/device`,
      verification_uri_complete: `${this.issuer}/device?user_code=${userCode}`,
      expires_in: deviceCodeSeconds,
      interval: devicePollSeconds,
    };
  }
  /** Finds the sign-in that a short code belongs to, however the person typed it. */
  async requestForUserCode(typed: string, requester: string): Promise<string> {
    const { deviceCode } = mcpOAuthHourlyLimits;
    await this.rateLimit('device-code', requester, deviceCode.address);
    await this.rateLimit('device-code-global', 'installation', deviceCode.installation);
    const userCode = readUserCode(typed);
    const row = userCode
      ? (
          await this.pool.query<{ id: string }>(
            `SELECT id FROM mr_mcp_oauth_requests
             WHERE user_code=$1 AND resource = ANY($2::text[]) AND expires_at>now() AND completed_at IS NULL`,
            [userCode, this.allowedResources],
          )
        ).rows[0]
      : undefined;
    if (!row) throw new McpOAuthError('invalid_user_code', 'That code is wrong or has expired.');
    return row.id;
  }
  private describeAuthorizationClient(
    clientId: string,
    redirectUri: string,
    deviceCodeHash: unknown,
    hasClientDocument: boolean,
  ) {
    const host = this.clientIdDocuments && hasClientDocument ? clientDocumentHost(clientId) : null;
    const redirectUrl = new URL(redirectUri);
    const isLocal = redirectUrl.protocol === 'http:';
    const isConfirmed = Boolean(host && (isLocal || redirectUrl.hostname === host));
    const otherDevice = Boolean(deviceCodeHash);
    return {
      host,
      redirectOrigin: redirectUrl.origin,
      isLocal,
      isConfirmed,
      otherDevice,
      eligibleForAutoConsent: isConfirmed && !isLocal && !otherDevice,
    };
  }
  async pendingAuthorization(id: string) {
    if (!requestPattern.test(id)) return false;
    return Boolean(
      (
        await this.pool.query(
          'SELECT id FROM mr_mcp_oauth_requests WHERE id=$1 AND resource = ANY($2::text[]) AND expires_at>now() AND completed_at IS NULL',
          [id, this.allowedResources],
        )
      ).rowCount,
    );
  }
  async pendingAuthorizationSummary(id: string): Promise<PendingAuthorizationSummary | null> {
    if (!requestPattern.test(id)) return null;
    const row = (
      await this.pool.query<{
        id: string;
        client_id: string;
        client_name: string;
        document_expires_at: Date | null;
        redirect_uri: string;
        scopes: McpOAuthScope[];
        resource: string;
        device_code_hash: string | null;
      }>(
        `SELECT r.id,r.client_id,c.name AS client_name,c.document_expires_at,r.redirect_uri,r.scopes,r.resource,r.device_code_hash
         FROM mr_mcp_oauth_requests r
         JOIN mr_mcp_oauth_clients c ON c.id=r.client_id
         WHERE r.id=$1
           AND r.resource = ANY($2::text[])
           AND r.expires_at>now()
           AND r.completed_at IS NULL
           AND (c.document_expires_at IS NULL OR $3)`,
        [id, this.allowedResources, this.clientIdDocuments],
      )
    ).rows[0];
    if (!row) return null;
    const desc = this.describeAuthorizationClient(
      row.client_id,
      row.redirect_uri,
      row.device_code_hash,
      row.document_expires_at !== null,
    );
    return {
      requestId: row.id,
      client: {
        id: row.client_id,
        name: row.client_name,
        host: desc.host,
        redirectOrigin: desc.redirectOrigin,
        isLocal: desc.isLocal,
        isConfirmed: desc.isConfirmed,
        otherDevice: desc.otherDevice,
      },
      assistant: assistantFamily({
        clientId: row.client_id,
        name: row.client_name,
        redirectUri: row.redirect_uri,
      }),
      requestedScopes: row.scopes,
      resource: row.resource,
      eligibleForCombinedLoginConsent: desc.eligibleForAutoConsent,
    };
  }
  private async request(client: Pool | PoolClient, id: string, lock = false) {
    if (!requestPattern.test(id)) throw invalid();
    const row = (
      await client.query(
        `SELECT r.*,c.name AS client_name,c.document_expires_at FROM mr_mcp_oauth_requests r JOIN mr_mcp_oauth_clients c ON c.id=r.client_id WHERE r.id=$1 AND r.resource = ANY($2::text[]) ${lock ? 'FOR UPDATE OF r' : ''}`,
        [id, this.allowedResources],
      )
    ).rows[0];
    if (!row || row.expires_at <= new Date() || row.completed_at) throw invalid();
    return row;
  }
  private async actorWorkspaces(actor: Principal) {
    if (actor.bootstrap)
      throw new McpOAuthError(
        'access_denied',
        'The installation bootstrap key cannot authorize agents. Sign in with an account or connect a workspace-scoped read/generate key.',
        403,
      );
    if (
      actor.keyKind === 'browser' &&
      (actor.policy || actor.maxCostMicros !== undefined || !actor.scopes.includes('generate'))
    )
      throw denied();
    if (actor.keyKind === 'browser' && actor.identity)
      return (await this.accounts.listWorkspaces(actor)).filter((row) => row.accepted_at);
    if (actor.keyId && actor.keyKind === 'api') {
      const ws = (
        await this.pool.query<{ id: string; name: string | null; available_micros: string }>(
          'SELECT id,coalesce(name,id) AS name,available_micros FROM mr_workspaces WHERE id=$1',
          [actor.workspaceId],
        )
      ).rows[0];
      return [
        {
          id: actor.workspaceId,
          name: ws?.name ?? actor.workspaceId,
          available_micros: ws?.available_micros,
        },
      ];
    }
    throw denied();
  }
  async consentView(id: string, actor: Principal) {
    if (!requestPattern.test(id)) throw invalid();
    const request = (
      await this.pool.query(
        `SELECT r.*,c.name AS client_name FROM mr_mcp_oauth_requests r JOIN mr_mcp_oauth_clients c ON c.id=r.client_id WHERE r.id=$1 AND r.resource = ANY($2::text[])`,
        [id, this.allowedResources],
      )
    ).rows[0];
    if (!request || (!request.completed_at && request.expires_at <= new Date())) throw invalid();
    const workspaces = await this.actorWorkspaces(actor);
    if (request.completed_at) {
      const workspaceIds = workspaces.map((row) => row.id);
      const completedGrant = workspaceIds.length
        ? (
            await this.pool.query<{
              id: string;
              workspace_id: string;
              scopes: McpOAuthScope[];
              consumed_at: Date | null;
              code_expired: boolean;
            }>(
              `SELECT g.id,g.workspace_id,g.scopes,oc.consumed_at,(oc.expires_at<=now()) AS code_expired
               FROM mr_mcp_oauth_codes oc
               JOIN mr_mcp_oauth_grants g ON g.id=oc.grant_id
               LEFT JOIN mr_memberships m ON m.id=g.membership_id
               WHERE oc.request_id=$1
                 AND g.resource = ANY($2::text[])
                 AND g.workspace_id = ANY($3::text[])
                 AND g.revoked_at IS NULL
                 AND g.expires_at>now()
                 AND (
                   ($4::text IS NOT NULL AND $5::text IS NOT NULL
                     AND m.issuer=$4 AND m.subject=$5
                     AND m.accepted_at IS NOT NULL AND m.removed_at IS NULL
                     AND extract(epoch FROM m.accepted_at)::text=g.membership_epoch)
                   OR ($6::uuid IS NOT NULL AND g.source_key_id=$6::uuid)
                 )
               LIMIT 1`,
              [
                id,
                this.allowedResources,
                workspaceIds,
                actor.keyKind === 'browser' ? (actor.identity?.issuer ?? null) : null,
                actor.keyKind === 'browser' ? (actor.identity?.subject ?? null) : null,
                actor.keyKind === 'api' ? (actor.keyId ?? null) : null,
              ],
            )
          ).rows[0]
        : undefined;
      if (!completedGrant) throw invalid();
      const completionState: McpConsentCompletionState = completedGrant.consumed_at
        ? 'connected'
        : completedGrant.code_expired
          ? 'expired'
          : 'pending';
      const matchedWorkspace = workspaces.find((row) => row.id === completedGrant.workspace_id);
      const parsedBalance =
        matchedWorkspace?.available_micros !== undefined &&
        matchedWorkspace?.available_micros !== null
          ? Number(matchedWorkspace.available_micros)
          : undefined;
      return {
        requestId: id,
        alreadyCompleted: true as const,
        completionState,
        assistant: assistantFamily({
          clientId: request.client_id,
          name: request.client_name,
          redirectUri: request.redirect_uri,
        }),
        client: {
          id: request.client_id,
          name: request.client_name,
          host: clientDocumentHost(request.client_id),
          redirectOrigin: new URL(request.redirect_uri).origin,
          ...(request.device_code_hash ? { otherDevice: true } : {}),
        },
        requestedScopes: request.scopes,
        availableScopes: completedGrant.scopes,
        workspaces: matchedWorkspace
          ? [
              {
                id: matchedWorkspace.id,
                name: matchedWorkspace.name,
                role: matchedWorkspace.role ?? null,
                ...(parsedBalance !== undefined && Number.isSafeInteger(parsedBalance)
                  ? { availableMicros: parsedBalance }
                  : {}),
              },
            ]
          : [],
        resource: request.resource,
      };
    }
    return {
      requestId: id,
      assistant: assistantFamily({
        clientId: request.client_id,
        name: request.client_name,
        redirectUri: request.redirect_uri,
      }),
      client: {
        id: request.client_id,
        name: request.client_name,
        // The site that serves the app's document. A name can be anything.
        host: clientDocumentHost(request.client_id),
        redirectOrigin: new URL(request.redirect_uri).origin,
        // The program waits on another device, so the page must not say "this computer". A link can
        // lead straight here, so the person must be able to compare the code here too.
        ...(request.device_code_hash ? { otherDevice: true, userCode: request.user_code } : {}),
      },
      requestedScopes: request.scopes,
      availableScopes: request.scopes.filter((scope: McpOAuthScope) =>
        actor.scopes.includes(scope),
      ),
      workspaces: workspaces.map((row) => {
        const parsedBalance =
          row.available_micros !== undefined && row.available_micros !== null
            ? Number(row.available_micros)
            : undefined;
        return {
          id: row.id,
          name: row.name,
          role: row.role ?? null,
          ...(parsedBalance !== undefined && Number.isSafeInteger(parsedBalance)
            ? { availableMicros: parsedBalance }
            : {}),
        };
      }),
      resource: request.resource,
    };
  }
  private async issueDecisionInTransaction(
    client: PoolClient,
    request: {
      id: string;
      client_id: string;
      redirect_uri: string;
      scopes: McpOAuthScope[];
      state: string | null;
      challenge: string;
      resource: string;
      expires_at: Date;
      device_code_hash: string | null;
    },
    actor: Principal,
    workspaceId: string,
    selected: McpOAuthScope[],
    approve: boolean,
    inheritedCreatedAt?: Date,
  ): Promise<{ redirectTo: string }> {
    const complete = async (answer: { code: string } | { error: string }) => {
      await client.query(
        `UPDATE mr_mcp_oauth_requests SET completed_at=now()${request.device_code_hash ? ',user_code=NULL' : ''} WHERE id=$1`,
        [request.id],
      );
      // The program that waits is on another device and asks for the answer itself. The person
      // stays on OpenGen, and nothing in the address is worth stealing.
      if (request.device_code_hash)
        return {
          redirectTo: `${this.issuer}/oauth/device?result=${'code' in answer ? 'approved' : 'denied'}`,
        };
      const redirect = new URL(request.redirect_uri);
      redirect.searchParams.set('iss', this.issuer);
      for (const [name, value] of Object.entries(answer)) redirect.searchParams.set(name, value);
      if (request.state !== null) redirect.searchParams.set('state', request.state);
      return { redirectTo: redirect.href };
    };
    if (!approve) return complete({ error: 'access_denied' });
    const scopes = oauthScopes(selected.join(' '));
    if (scopes.some((scope) => !request.scopes.includes(scope)))
      throw new McpOAuthError('invalid_scope', 'Consent may only narrow requested permissions.');
    if (request.resource === this.readonlyResource && scopes.some((scope) => scope !== 'read'))
      throw new McpOAuthError(
        'invalid_scope',
        'The read-only MCP resource only supports the read scope.',
      );
    await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
    let membershipId: string | null = null,
      epoch: string | null = null,
      sourceKeyId: string | null = null;
    let authority = actor;
    if (actor.keyKind === 'browser' && actor.identity) {
      const member = (
        await client.query(
          `SELECT id,extract(epoch FROM accepted_at)::text AS epoch FROM mr_memberships WHERE workspace_id=$1 AND issuer=$2 AND subject=$3 AND accepted_at IS NOT NULL AND removed_at IS NULL`,
          [workspaceId, actor.identity.issuer, actor.identity.subject],
        )
      ).rows[0];
      if (!member) throw denied();
      membershipId = member.id;
      epoch = member.epoch;
      // Both current team roles permit read/generate; no administrative permission is delegated.
      authority = { workspaceId, scopes: ['read', 'generate'] };
    } else {
      if (!actor.keyId || actor.workspaceId !== workspaceId) throw denied();
      const current = await revalidateGovernanceAuthority(client, actor, scopes[0]);
      if (current.workspaceId !== workspaceId) throw denied();
      authority = current;
      sourceKeyId = actor.keyId;
    }
    if (scopes.some((scope) => !authority.scopes.includes(scope)))
      throw new McpOAuthError(
        'invalid_scope',
        'The current account does not hold the selected permissions.',
      );
    const grantId = randomUUID(),
      code = opaque('og_code_');
    if (inheritedCreatedAt) {
      await client.query(
        `INSERT INTO mr_mcp_oauth_grants(id,client_id,workspace_id,membership_id,membership_epoch,source_key_id,scopes,policy_snapshot,max_cost_micros,resource,created_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,LEAST(now()+$12::int*interval '24 hours',$11::timestamptz+$13::int*interval '24 hours'))`,
        [
          grantId,
          request.client_id,
          workspaceId,
          membershipId,
          epoch,
          sourceKeyId,
          JSON.stringify(scopes),
          authority.policy ? JSON.stringify(authority.policy) : null,
          authority.maxCostMicros ?? null,
          request.resource,
          inheritedCreatedAt.toISOString(),
          mcpConnectionIdleDays,
          mcpConnectionMaximumDays,
        ],
      );
    } else {
      await client.query(
        `INSERT INTO mr_mcp_oauth_grants(id,client_id,workspace_id,membership_id,membership_epoch,source_key_id,scopes,policy_snapshot,max_cost_micros,resource,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+$11::int*interval '24 hours')`,
        [
          grantId,
          request.client_id,
          workspaceId,
          membershipId,
          epoch,
          sourceKeyId,
          JSON.stringify(scopes),
          authority.policy ? JSON.stringify(authority.policy) : null,
          authority.maxCostMicros ?? null,
          request.resource,
          mcpConnectionIdleDays,
        ],
      );
    }
    // An app collects its code at once. A device code serves until it ends, because the program may
    // ask again only later, and at least another minute, so an approval in the last second counts.
    await client.query(
      `INSERT INTO mr_mcp_oauth_codes(token_hash,request_id,grant_id,redirect_uri,challenge,expires_at)
       VALUES($1,$2,$3,$4,$5,CASE WHEN $6::timestamptz IS NULL THEN now()+interval '5 minutes'
         ELSE GREATEST($6::timestamptz,now()+interval '1 minute') END)`,
      [
        request.device_code_hash ?? tokenHash(code),
        request.id,
        grantId,
        request.redirect_uri,
        request.challenge,
        request.device_code_hash ? request.expires_at : null,
      ],
    );
    return complete({ code });
  }
  async approve(
    id: string,
    actor: Principal,
    workspaceId: string,
    selected: McpOAuthScope[],
    approve = true,
  ) {
    const workspaces = await this.actorWorkspaces(actor);
    if (!workspaces.some((row) => row.id === workspaceId)) throw denied();
    return this.transaction(async (client) => {
      const request = await this.request(client, id, true);
      return this.issueDecisionInTransaction(
        client,
        request,
        actor,
        workspaceId,
        selected,
        approve,
      );
    });
  }
  private async tryAutoApproveBrowserRequest(
    id: string,
    actor: Principal,
    requireExistingGrant: boolean,
  ): Promise<McpAutoApprovalResult | null> {
    if (!requestPattern.test(id)) return null;
    if (
      actor.bootstrap ||
      actor.keyKind !== 'browser' ||
      !actor.identity ||
      actor.policy ||
      actor.maxCostMicros !== undefined ||
      !actor.scopes.includes('generate')
    ) {
      return null;
    }
    const workspaces = await this.actorWorkspaces(actor);
    if (workspaces.length !== 1) return null;
    const workspace = workspaces[0]!;
    return this.transaction(async (client) => {
      const row = (
        await client.query<{
          id: string;
          client_id: string;
          client_name: string;
          document_expires_at: Date | null;
          redirect_uri: string;
          scopes: McpOAuthScope[];
          state: string | null;
          challenge: string;
          resource: string;
          expires_at: Date;
          completed_at: Date | null;
          device_code_hash: string | null;
        }>(
          `SELECT r.*,c.name AS client_name,c.document_expires_at
           FROM mr_mcp_oauth_requests r
           JOIN mr_mcp_oauth_clients c ON c.id=r.client_id
           WHERE r.id=$1 AND r.resource = ANY($2::text[])
           FOR UPDATE OF r`,
          [id, this.allowedResources],
        )
      ).rows[0];
      if (!row || row.expires_at <= new Date() || row.completed_at) return null;
      const desc = this.describeAuthorizationClient(
        row.client_id,
        row.redirect_uri,
        row.device_code_hash,
        row.document_expires_at !== null,
      );
      if (!desc.eligibleForAutoConsent) return null;
      const requestedScopes = Array.isArray(row.scopes) ? row.scopes : [];
      if (
        !requestedScopes.length ||
        requestedScopes.some((scope) => !actor.scopes.includes(scope)) ||
        (row.resource === this.readonlyResource &&
          requestedScopes.some((scope) => scope !== 'read'))
      ) {
        return null;
      }
      let inheritedCreatedAt: Date | undefined;
      if (requireExistingGrant) {
        const activeGrants = (
          await client.query<{ scopes: McpOAuthScope[]; created_at: Date }>(
            `SELECT g.scopes,g.created_at
             FROM mr_mcp_oauth_grants g
             JOIN mr_memberships m ON m.id=g.membership_id
             WHERE g.client_id=$1
               AND g.workspace_id=$2
               AND g.resource=$3
               AND g.revoked_at IS NULL
               AND g.expires_at>now()
               AND g.created_at+$6::int*interval '24 hours'>now()+interval '1 minute'
               AND g.source_key_id IS NULL
               AND g.policy_snapshot IS NULL
               AND g.max_cost_micros IS NULL
               AND m.workspace_id=$2
               AND m.issuer=$4
               AND m.subject=$5
               AND m.accepted_at IS NOT NULL
               AND m.removed_at IS NULL
               AND extract(epoch FROM m.accepted_at)::text=g.membership_epoch
             ORDER BY g.created_at DESC`,
            [
              row.client_id,
              workspace.id,
              row.resource,
              actor.identity!.issuer,
              actor.identity!.subject,
              mcpConnectionMaximumDays,
            ],
          )
        ).rows;
        const coveringGrant = activeGrants.find(
          (grant) =>
            Array.isArray(grant.scopes) &&
            requestedScopes.every((scope) => grant.scopes.includes(scope)),
        );
        if (!coveringGrant) return null;
        inheritedCreatedAt = coveringGrant.created_at;
      }
      const decision = await this.issueDecisionInTransaction(
        client,
        row,
        actor,
        workspace.id,
        requestedScopes,
        true,
        inheritedCreatedAt,
      );
      return {
        redirectTo: decision.redirectTo,
        workspaceId: workspace.id,
        scopes: requestedScopes,
        assistant: assistantFamily({
          clientId: row.client_id,
          name: row.client_name,
          redirectUri: row.redirect_uri,
        }),
      };
    });
  }
  /**
   * Auto-skips the consent screen on repeat authorization when an already-signed-in single-workspace
   * browser user reconnects a host-verified remote HTTPS document client that already holds an
   * active, non-revoked grant covering the requested scopes on the same resource.
   */
  async tryAutoApproveExistingGrant(
    id: string,
    actor: Principal,
  ): Promise<McpAutoApprovalResult | null> {
    return this.tryAutoApproveBrowserRequest(id, actor, true);
  }
  /**
   * Auto-completes consent immediately after browser sign-in ONLY when the caller has already
   * cryptographically verified that the user submitted sign-in from a consent-bound login screen
   * naming this authorization request. Enforces host-verified remote HTTPS client, non-device, and
   * single-workspace guardrails atomically; returns null to fall back to /oauth/consent otherwise.
   */
  async tryAutoApproveFromCombinedLogin(
    id: string,
    actor: Principal,
  ): Promise<McpAutoApprovalResult | null> {
    return this.tryAutoApproveBrowserRequest(id, actor, false);
  }
  private async authority(client: Pool | PoolClient, grant: GrantRow): Promise<Principal | null> {
    if (
      !this.isAllowedResource(grant.resource) ||
      grant.revoked_at ||
      grant.expires_at <= new Date()
    )
      return null;
    let current: Principal | null = grant.source_key_id
      ? await this.accounts.principalForKeyId(grant.source_key_id, client)
      : null;
    if (grant.source_key_id && !current) return null;
    if (grant.membership_id) {
      const member = (
        await client.query(
          `SELECT id,issuer,subject,role,extract(epoch FROM accepted_at)::text AS epoch FROM mr_memberships WHERE id=$1 AND workspace_id=$2 AND accepted_at IS NOT NULL AND removed_at IS NULL`,
          [grant.membership_id, grant.workspace_id],
        )
      ).rows[0];
      if (
        !member ||
        !['admin', 'member'].includes(member.role) ||
        member.epoch !== grant.membership_epoch
      )
        return null;
      if (current?.membershipId && current.membershipId !== member.id) return null;
      current = {
        ...current,
        workspaceId: grant.workspace_id,
        scopes: (current?.scopes ?? ['read', 'generate']).filter(
          (scope) => scope === 'read' || scope === 'generate',
        ),
        membershipId: member.id,
        identity: { issuer: member.issuer, subject: member.subject },
        role: member.role,
        keyKind: 'oauth',
      };
    } else
      current = grant.source_key_id
        ? await this.accounts.principalForKeyId(grant.source_key_id, client)
        : null;
    if (!current || current.workspaceId !== grant.workspace_id) return null;
    const resourceScopes: readonly McpOAuthScope[] =
      grant.resource === this.readonlyResource ? ['read'] : mcpOAuthScopes;
    const scopes = grant.scopes.filter(
      (scope) => current!.scopes.includes(scope) && resourceScopes.includes(scope),
    );
    if (!scopes.length) return null;
    const policy = intersectRoutingPolicies(grant.policy_snapshot ?? undefined, current.policy);
    const amounts = [
      grant.max_cost_micros === null ? undefined : Number(grant.max_cost_micros),
      current.maxCostMicros,
    ].filter((value): value is number => value !== undefined);
    return {
      ...current,
      workspaceId: grant.workspace_id,
      scopes,
      keyKind: 'oauth',
      grantId: grant.id,
      clientId: grant.client_id,
      oauthResource: grant.resource,
      ...(policy ? { policy } : {}),
      ...(amounts.length ? { maxCostMicros: Math.min(...amounts) } : {}),
    };
  }
  /** Call only once a refresh has passed every check, with the grant row locked. */
  private async renew(client: PoolClient, grant: GrantRow) {
    grant.expires_at = (
      await client.query<{ expires_at: Date }>(
        `UPDATE mr_mcp_oauth_grants SET expires_at=GREATEST(expires_at,
           LEAST(now()+$2::int*interval '24 hours',created_at+$3::int*interval '24 hours'))
         WHERE id=$1 RETURNING expires_at`,
        [grant.id, mcpConnectionIdleDays, mcpConnectionMaximumDays],
      )
    ).rows[0]!.expires_at;
  }
  private async mintWithMeta(client: PoolClient, grant: GrantRow) {
    const authority = await this.authority(client, grant);
    if (!authority) throw invalid(undefined, 'authority_inactive');
    const accessToken = opaque('og_mcp_a_'),
      refreshToken = opaque('og_mcp_r_');
    const accessHash = tokenHash(accessToken),
      refreshHash = tokenHash(refreshToken);
    const accessRow = (
      await client.query<{ expires_at: Date; db_now: Date }>(
        `INSERT INTO mr_mcp_oauth_access(token_hash,grant_id,expires_at) VALUES($1,$2,LEAST(now()+interval '1 hour',$3)) RETURNING expires_at,now() AS db_now`,
        [accessHash, grant.id, grant.expires_at],
      )
    ).rows[0]!;
    await client.query(
      'INSERT INTO mr_mcp_oauth_refresh(token_hash,grant_id,expires_at) VALUES($1,$2,$3)',
      [refreshHash, grant.id, grant.expires_at],
    );
    return {
      refreshHash,
      accessExpiresAt: accessRow.expires_at,
      tokens: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: Math.max(
          1,
          Math.min(
            3600,
            Math.floor((accessRow.expires_at.getTime() - accessRow.db_now.getTime()) / 1000),
          ),
        ),
        refresh_token: refreshToken,
        scope: authority.scopes.join(' '),
        workspace_id: grant.workspace_id,
      },
    };
  }
  private async mint(client: PoolClient, grant: GrantRow) {
    return (await this.mintWithMeta(client, grant)).tokens;
  }
  async exchangeCode(input: {
    clientId: string;
    code: string;
    redirectUri: string;
    verifier: string;
    resource?: string;
  }) {
    this.resourceMatches(input.resource);
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier))
      throw invalid(undefined, 'invalid_code_verifier_format');
    const outcome = await this.transaction(async (client) => {
      const row = (
        await client.query(
          `SELECT c.*,g.client_id FROM mr_mcp_oauth_codes c JOIN mr_mcp_oauth_grants g ON g.id=c.grant_id WHERE c.token_hash=$1 FOR UPDATE OF c`,
          [tokenHash(input.code)],
        )
      ).rows[0];
      if (
        !row ||
        row.client_id !== input.clientId ||
        row.redirect_uri !== input.redirectUri ||
        row.expires_at <= new Date()
      )
        throw invalid(undefined, 'authorization_code_invalid');
      const challenge = createHash('sha256').update(input.verifier).digest('base64url'),
        expected = Buffer.from(row.challenge),
        actual = Buffer.from(challenge);
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
        throw invalid(undefined, 'pkce_verification_failed');
      return this.redeem(client, row, input.resource);
    });
    if (!outcome) throw invalid(undefined, 'authorization_code_reused');
    return outcome;
  }
  /**
   * Connects an app with a code, once. A code that comes back may be stolen, so it ends the connection
   * it gave. That must be saved, so the caller refuses only after the transaction: this returns null.
   */
  private async redeem(
    client: PoolClient,
    code: { token_hash: string; grant_id: string; consumed_at: Date | null },
    resource?: string,
  ) {
    const grant = (
      await client.query<GrantRow>('SELECT * FROM mr_mcp_oauth_grants WHERE id=$1 FOR UPDATE', [
        code.grant_id,
      ])
    ).rows[0]!;
    if (!this.isAllowedResource(grant.resource)) throw invalid();
    if (code.consumed_at) {
      await client.query(
        'UPDATE mr_mcp_oauth_grants SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1',
        [grant.id],
      );
      return null;
    }
    if (resource !== undefined && resource !== grant.resource)
      throw new McpOAuthError(
        'invalid_target',
        'The resource must match the authorized OpenGen MCP resource.',
      );
    const tokens = await this.mint(client, grant);
    await client.query('UPDATE mr_mcp_oauth_codes SET consumed_at=now() WHERE token_hash=$1', [
      code.token_hash,
    ]);
    return tokens;
  }
  /** Tells a program on another device whether the person has answered, and connects it if so. */
  async exchangeDevice(input: { clientId: string; deviceCode: string; resource?: string }) {
    this.resourceMatches(input.resource);
    if (!deviceCodePattern.test(input.deviceCode)) throw invalid();
    const ended = () =>
      new McpOAuthError('expired_token', 'The sign-in code has expired. Start sign-in again.');
    // A refusal is returned and thrown afterwards. Thrown inside, it would undo what was saved: the
    // time of this poll, or the end of a connection whose code came back.
    const outcome = await this.transaction(async (client) => {
      const request = (
        await client.query<{
          id: string;
          client_id: string;
          completed_at: Date | null;
          expired: boolean;
          early: boolean | null;
        }>(
          `SELECT id,client_id,completed_at,expires_at<=now() AS expired,
             last_polled_at>now()-$3::int*interval '1 second' AS early
           FROM mr_mcp_oauth_requests
           WHERE device_code_hash=$1 AND resource = ANY($2::text[]) FOR UPDATE`,
          // One second less than the program is told, because replies take different times.
          [tokenHash(input.deviceCode), this.allowedResources, devicePollSeconds - 1],
        )
      ).rows[0];
      if (request?.client_id !== input.clientId) return invalid();
      if (request.completed_at) {
        const code = (
          await client.query<{
            token_hash: string;
            grant_id: string;
            consumed_at: Date | null;
            expired: boolean;
          }>(
            `SELECT token_hash,grant_id,consumed_at,expires_at<=now() AS expired
             FROM mr_mcp_oauth_codes WHERE request_id=$1 FOR UPDATE`,
            [request.id],
          )
        ).rows[0];
        if (!code) return new McpOAuthError('access_denied', 'The person refused this sign-in.');
        if (code.expired) return ended();
        return (await this.redeem(client, code, input.resource)) ?? invalid();
      }
      if (request.expired) return ended();
      await client.query('UPDATE mr_mcp_oauth_requests SET last_polled_at=now() WHERE id=$1', [
        request.id,
      ]);
      return request.early
        ? new McpOAuthError('slow_down', 'Wait five seconds longer between two requests.')
        : new McpOAuthError('authorization_pending', 'The person has not answered yet.');
    });
    if (outcome instanceof McpOAuthError) throw outcome;
    return outcome;
  }
  async refresh(input: {
    clientId: string;
    refreshToken: string;
    scope?: string;
    resource?: string;
    onGraceReplay?: () => void;
  }) {
    this.resourceMatches(input.resource);
    if (!refreshPattern.test(input.refreshToken))
      throw invalid(undefined, 'invalid_refresh_token_format');
    const presentedHash = tokenHash(input.refreshToken);
    type RefreshOutcome =
      | {
          kind: 'ok';
          graceReplayed: boolean;
          tokens: {
            access_token: string;
            token_type: string;
            expires_in: number;
            refresh_token: string;
            scope: string;
            workspace_id: string;
          };
        }
      | { kind: 'reject'; error: McpOAuthError };

    // Reuse must commit family revocation even though the protocol returns invalid_grant.
    const outcome = await this.transaction<RefreshOutcome>(async (client) => {
      // Lock the grant row first so concurrent refreshes on R1/R2 and revocations share one lock order.
      const lookup = (
        await client.query<{ grant_id: string }>(
          'SELECT grant_id FROM mr_mcp_oauth_refresh WHERE token_hash=$1',
          [presentedHash],
        )
      ).rows[0];
      if (!lookup) return { kind: 'reject', error: invalid(undefined, 'refresh_token_not_found') };
      const grant = (
        await client.query<GrantRow>('SELECT * FROM mr_mcp_oauth_grants WHERE id=$1 FOR UPDATE', [
          lookup.grant_id,
        ])
      ).rows[0];
      if (!grant || grant.client_id !== input.clientId || !this.isAllowedResource(grant.resource))
        return { kind: 'reject', error: invalid(undefined, 'refresh_client_mismatch') };
      if (input.resource !== undefined && input.resource !== grant.resource)
        throw new McpOAuthError(
          'invalid_target',
          'The resource must match the authorized OpenGen MCP resource.',
          400,
          'refresh_resource_mismatch',
        );
      const refresh = (
        await client.query<{
          token_hash: string;
          grant_id: string;
          expires_at: Date;
          consumed_at: Date | null;
          replaced_by_hash: string | null;
          grace_until: Date | null;
          grace_ciphertext: string | null;
          db_now: Date;
        }>(
          `SELECT token_hash,grant_id,expires_at,consumed_at,replaced_by_hash,grace_until,grace_ciphertext,clock_timestamp() AS db_now
           FROM mr_mcp_oauth_refresh WHERE token_hash=$1 FOR UPDATE`,
          [presentedHash],
        )
      ).rows[0];
      if (!refresh) return { kind: 'reject', error: invalid(undefined, 'refresh_token_not_found') };
      if (refresh.consumed_at) {
        const withinGrace =
          this.refreshGraceMs > 0 &&
          refresh.grace_until !== null &&
          refresh.grace_until.getTime() > refresh.db_now.getTime() &&
          typeof refresh.grace_ciphertext === 'string' &&
          typeof refresh.replaced_by_hash === 'string';
        if (withinGrace) {
          const authority = await this.authority(client, grant);
          if (!authority) {
            await client.query(
              'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id=$1 AND grace_ciphertext IS NOT NULL',
              [grant.id],
            );
            return { kind: 'reject', error: invalid(undefined, 'refresh_authority_inactive') };
          }
          const successor = (
            await client.query<{
              consumed_at: Date | null;
              expires_at: Date;
              db_now: Date;
            }>(
              `SELECT consumed_at,expires_at,clock_timestamp() AS db_now
               FROM mr_mcp_oauth_refresh
               WHERE token_hash=$1 AND grant_id=$2 FOR UPDATE`,
              [refresh.replaced_by_hash, grant.id],
            )
          ).rows[0];
          if (successor && !successor.consumed_at) {
            if (successor.expires_at.getTime() <= successor.db_now.getTime()) {
              await client.query(
                'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id=$1 AND grace_ciphertext IS NOT NULL',
                [grant.id],
              );
              return { kind: 'reject', error: invalid(undefined, 'refresh_token_expired') };
            }
            const cached = openRefreshGracePayload(
              refresh.grace_ciphertext!,
              input.refreshToken,
              grant.id,
              grant.client_id,
              presentedHash,
            );
            if (cached) {
              const cachedScopes = oauthScopes(cached.scope);
              if (cachedScopes.some((scope) => !authority.scopes.includes(scope))) {
                await client.query(
                  'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id=$1 AND grace_ciphertext IS NOT NULL',
                  [grant.id],
                );
                return {
                  kind: 'reject',
                  error: invalid(undefined, 'refresh_authority_inactive'),
                };
              }
              if (input.scope !== undefined) {
                const requested = oauthScopes(input.scope);
                if (
                  requested.some((scope) => !grant.scopes.includes(scope)) ||
                  (grant.resource === this.readonlyResource &&
                    requested.some((scope) => scope !== 'read'))
                )
                  throw new McpOAuthError(
                    'invalid_scope',
                    'Refresh cannot expand permissions.',
                    400,
                    'refresh_scope_expansion',
                  );
                if (
                  requested.length !== cachedScopes.length ||
                  requested.some((scope) => !cachedScopes.includes(scope))
                )
                  throw new McpOAuthError(
                    'invalid_scope',
                    'Retry with the latest refresh token to change scopes.',
                    400,
                    'refresh_grace_scope_mismatch',
                  );
              }
              const accessExpiresMs = Date.parse(cached.access_expires_at);
              if (accessExpiresMs <= successor.db_now.getTime()) {
                await client.query(
                  'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id=$1 AND grace_ciphertext IS NOT NULL',
                  [grant.id],
                );
                return { kind: 'reject', error: invalid(undefined, 'refresh_token_expired') };
              }
              const remainingSeconds = Math.max(
                1,
                Math.min(3600, Math.floor((accessExpiresMs - successor.db_now.getTime()) / 1000)),
              );
              return {
                kind: 'ok',
                graceReplayed: true,
                tokens: {
                  access_token: cached.access_token,
                  token_type: 'Bearer',
                  expires_in: remainingSeconds,
                  refresh_token: cached.refresh_token,
                  scope: cached.scope,
                  workspace_id: grant.workspace_id,
                },
              };
            }
          }
        }
        await client.query(
          'UPDATE mr_mcp_oauth_grants SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1',
          [grant.id],
        );
        await client.query(
          'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id=$1 AND grace_ciphertext IS NOT NULL',
          [grant.id],
        );
        return { kind: 'reject', error: invalid(undefined, 'refresh_token_reused') };
      }
      if (refresh.expires_at.getTime() <= refresh.db_now.getTime())
        return { kind: 'reject', error: invalid(undefined, 'refresh_token_expired') };
      if (!(await this.authority(client, grant)))
        return { kind: 'reject', error: invalid(undefined, 'refresh_authority_inactive') };
      if (input.scope !== undefined) {
        const requested = oauthScopes(input.scope);
        if (
          requested.some((scope) => !grant.scopes.includes(scope)) ||
          (grant.resource === this.readonlyResource && requested.some((scope) => scope !== 'read'))
        )
          throw new McpOAuthError(
            'invalid_scope',
            'Refresh cannot expand permissions.',
            400,
            'refresh_scope_expansion',
          );
        grant.scopes = requested;
        await client.query('UPDATE mr_mcp_oauth_grants SET scopes=$2 WHERE id=$1', [
          grant.id,
          JSON.stringify(requested),
        ]);
      }
      await this.renew(client, grant);
      const minted = await this.mintWithMeta(client, grant);
      // Once this successor rotates, any earlier refresh token's grace window ends immediately.
      await client.query(
        'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id=$1 AND token_hash<>$2 AND grace_ciphertext IS NOT NULL',
        [grant.id, presentedHash],
      );
      const graceCiphertext =
        this.refreshGraceMs > 0
          ? sealRefreshGracePayload(
              {
                access_token: minted.tokens.access_token,
                refresh_token: minted.tokens.refresh_token,
                scope: minted.tokens.scope,
                access_expires_at: minted.accessExpiresAt.toISOString(),
              },
              input.refreshToken,
              grant.id,
              grant.client_id,
              presentedHash,
            )
          : null;
      await client.query(
        `UPDATE mr_mcp_oauth_refresh
         SET consumed_at=clock_timestamp(),
             replaced_by_hash=$2,
             grace_until=CASE WHEN $3::int > 0 THEN clock_timestamp()+$3::int*interval '1 millisecond' ELSE NULL END,
             grace_ciphertext=$4
         WHERE token_hash=$1`,
        [presentedHash, minted.refreshHash, this.refreshGraceMs, graceCiphertext],
      );
      return { kind: 'ok', graceReplayed: false, tokens: minted.tokens };
    });
    if (outcome.kind === 'reject') throw outcome.error;
    if (outcome.graceReplayed) input.onGraceReplay?.();
    return outcome.tokens;
  }
  async authenticate(token: string): Promise<Principal | null> {
    if (!accessPattern.test(token)) return null;
    const grant = (
      await this.pool.query<GrantRow & { access_expires_at: Date }>(
        `SELECT g.*,a.expires_at AS access_expires_at FROM mr_mcp_oauth_access a JOIN mr_mcp_oauth_grants g ON g.id=a.grant_id WHERE a.token_hash=$1 AND a.expires_at>now()`,
        [tokenHash(token)],
      )
    ).rows[0];
    if (!grant) return null;
    const principal = await this.authority(this.pool, grant);
    return principal
      ? { ...principal, authorityExpiresAt: grant.access_expires_at.toISOString() }
      : null;
  }
  async revoke(clientId: string, token: string) {
    const table = accessPattern.test(token)
      ? 'mr_mcp_oauth_access'
      : refreshPattern.test(token)
        ? 'mr_mcp_oauth_refresh'
        : null;
    if (!table) return;
    const revoked = await this.pool.query<{ id: string }>(
      `UPDATE mr_mcp_oauth_grants SET revoked_at=COALESCE(revoked_at,now()) WHERE client_id=$1 AND resource = ANY($3::text[]) AND id IN (SELECT grant_id FROM ${table} WHERE token_hash=$2) RETURNING id`,
      [clientId, tokenHash(token), this.allowedResources],
    );
    if (revoked.rows.length) {
      await this.pool.query(
        'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id = ANY($1::uuid[]) AND grace_ciphertext IS NOT NULL',
        [revoked.rows.map((row) => row.id)],
      );
    }
  }
  async grants(actor: Principal) {
    const admin = actor.scopes.includes('keys:write');
    return (
      await this.pool.query(
        // A connection approved with an API key stops working when that key does. Live connections
        // come first: one in use can be older than any number of ended ones and must stay revocable.
        `SELECT g.id,g.scopes,g.resource,g.created_at,LEAST(g.expires_at,k.expires_at) AS expires_at,COALESCE(k.expires_at<=g.expires_at,false) AS ends_with_key,g.revoked_at,c.name AS client_name FROM mr_mcp_oauth_grants g JOIN mr_mcp_oauth_clients c ON c.id=g.client_id LEFT JOIN mr_api_keys k ON k.id=g.source_key_id WHERE g.workspace_id=$1 AND g.resource = ANY($4::text[]) AND ($2::boolean OR g.membership_id=$3::uuid OR g.source_key_id=$5::uuid) ORDER BY (g.revoked_at IS NULL AND g.expires_at>now() AND (k.expires_at IS NULL OR k.expires_at>now())) DESC, g.created_at DESC LIMIT 100`,
        [
          actor.workspaceId,
          admin,
          actor.keyKind === 'browser' ? (actor.membershipId ?? null) : null,
          this.allowedResources,
          actor.keyKind === 'api' ? (actor.keyId ?? null) : null,
        ],
      )
    ).rows;
  }
  async revokeGrant(actor: Principal, id: string) {
    const admin = actor.scopes.includes('keys:write');
    const result = await this.pool.query(
      `UPDATE mr_mcp_oauth_grants SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1 AND workspace_id=$2 AND resource = ANY($5::text[]) AND ($3::boolean OR membership_id=$4::uuid OR source_key_id=$6::uuid) RETURNING id`,
      [
        id,
        actor.workspaceId,
        admin,
        actor.keyKind === 'browser' ? (actor.membershipId ?? null) : null,
        this.allowedResources,
        actor.keyKind === 'api' ? (actor.keyId ?? null) : null,
      ],
    );
    if (!result.rowCount) throw new McpOAuthError('not_found', 'App authorization not found.', 404);
    await this.pool.query(
      'UPDATE mr_mcp_oauth_refresh SET grace_until=NULL,grace_ciphertext=NULL WHERE grant_id=$1 AND grace_ciphertext IS NOT NULL',
      [id],
    );
    return { revoked: true };
  }
}
