import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  assistantFamily,
  assistantRedirectHost,
  McpOAuthError,
  McpOAuthStore,
  mcpDeviceGrantType,
  mcpOAuthHourlyLimits,
  mcpOAuthScopes,
  type AssistantFamily,
  type Principal,
} from '@media-router/engine';
import { resolveTrustedClientIp } from './client-ip.js';
import {
  findWorkspaceFreeOffer,
  type ServerExtension,
  type ServerTelemetryEvent,
} from './extensions.js';

interface Context {
  store?: McpOAuthStore;
  publicUrl: string;
  signInEnabled?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  extensions?: readonly ServerExtension[];
  /** Cookie session only: never treat a caller-supplied bearer token as browser consent. */
  authenticateBrowser(request: FastifyRequest): Promise<Principal>;
  authenticate(request: FastifyRequest): Promise<Principal>;
  onTelemetryEvent?: (event: ServerTelemetryEvent) => void | Promise<void>;
}
const assistantLookupMs = 500;
/**
 * The assistant whose request for access this is, for analytics. It never fails and never holds up a
 * sign-in: no answer in time, or a store that cannot tell, is the same as not knowing.
 */
export async function authorizationAssistant(
  store: McpOAuthStore | undefined,
  requestId: string,
): Promise<AssistantFamily | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      store?.authorizationAssistant?.(requestId) ?? null,
      new Promise<null>((resolve) => {
        timer = setTimeout(resolve, assistantLookupMs, null);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
const scalar = z.string().max(4096);
// RFC 6749 §4.1.1 / OAuth 2.1 requires ignoring unrecognized authorization parameters
// (such as ui_locales), while explicitly rejecting unsupported protocol-altering fields.
const authorizationSchema = z.object({
  client_id: scalar,
  redirect_uri: scalar,
  response_type: z.literal('code'),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal('S256'),
  scope: z.string().max(200).optional(),
  state: scalar.optional(),
  resource: scalar.optional(),
  prompt: z.literal('consent').optional(),
  response_mode: z.literal('query').optional(),
  client_secret: z.never().optional(),
  code_verifier: z.never().optional(),
  request: z.never().optional(),
  request_uri: z.never().optional(),
});
const tokenSchema = z.discriminatedUnion('grant_type', [
  z.object({
    grant_type: z.literal('authorization_code'),
    client_id: scalar,
    code: scalar,
    redirect_uri: scalar,
    code_verifier: scalar,
    resource: scalar.optional(),
    client_secret: z.literal('').optional(),
  }),
  z.object({
    grant_type: z.literal('refresh_token'),
    client_id: scalar,
    refresh_token: scalar,
    scope: z.string().max(200).optional(),
    resource: scalar.optional(),
    client_secret: z.literal('').optional(),
  }),
  z.object({
    grant_type: z.literal(mcpDeviceGrantType),
    client_id: scalar,
    device_code: scalar,
    resource: scalar.optional(),
    client_secret: z.literal('').optional(),
  }),
]);
/** Addresses that a program calls. One that runs in a browser may be on any site. */
const programPaths = [
  '/oauth/token',
  '/oauth/register',
  '/oauth/revoke',
  '/oauth/device_authorization',
];
const KNOWN_OAUTH_AUTH_METHODS = new Set([
  'none',
  'client_secret_basic',
  'client_secret_post',
  'client_secret_jwt',
  'private_key_jwt',
  'tls_client_auth',
  'self_signed_tls_client_auth',
]);
const KNOWN_OAUTH_GRANT_TYPES = new Set([
  'authorization_code',
  'refresh_token',
  'client_credentials',
  'implicit',
  'password',
  'urn:ietf:params:oauth:grant-type:device_code',
  'urn:ietf:params:oauth:grant-type:jwt-bearer',
  'urn:ietf:params:oauth:grant-type:token-exchange',
]);
const KNOWN_OAUTH_RESPONSE_TYPES = new Set([
  'code',
  'token',
  'id_token',
  'none',
  'code id_token',
  'code token',
  'id_token token',
  'code id_token token',
]);
const KNOWN_REDIRECT_SCHEMES = new Set([
  'https',
  'http',
  'cursor',
  'vscode',
  'vscode-insiders',
  'windsurf',
  'zed',
  'claude',
  'file',
  'data',
  'javascript',
  'mailto',
  'urn',
]);

function normalizeAllowlistedStrings(
  values: unknown,
  allowlist: ReadonlySet<string>,
): string[] | undefined {
  if (!Array.isArray(values)) return undefined;
  const normalized = [
    ...new Set(
      values.slice(0, 10).map((value) => {
        if (typeof value !== 'string') return typeof value;
        const trimmed = value.trim();
        return allowlist.has(trimmed) ? trimmed : 'other';
      }),
    ),
  ].slice(0, 5);
  return normalized.length ? normalized : undefined;
}

function safeOAuthRegisterLogDetails(body: unknown, rejectedField?: string) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      ...(rejectedField ? { rejectedField } : {}),
      bodyType: body === null ? 'null' : Array.isArray(body) ? 'array' : typeof body,
    };
  }
  const record = body as Record<string, unknown>;
  const rawAuth = record.token_endpoint_auth_method;
  const offeredAuthMethod =
    typeof rawAuth === 'string'
      ? KNOWN_OAUTH_AUTH_METHODS.has(rawAuth.trim())
        ? rawAuth.trim()
        : 'other'
      : rawAuth !== undefined
        ? typeof rawAuth
        : undefined;
  let redirectUriCount: number | undefined;
  let redirectSchemes: string[] | undefined;
  if (Array.isArray(record.redirect_uris)) {
    redirectUriCount = record.redirect_uris.length;
    const schemes = new Set<string>();
    for (const entry of record.redirect_uris.slice(0, 10)) {
      if (typeof entry !== 'string') {
        schemes.add('non-string');
        continue;
      }
      try {
        const scheme = new URL(entry).protocol.replace(/:$/, '').toLowerCase();
        schemes.add(KNOWN_REDIRECT_SCHEMES.has(scheme) ? scheme : 'custom');
      } catch {
        schemes.add('invalid');
      }
    }
    if (schemes.size) redirectSchemes = [...schemes].slice(0, 5);
  }
  const offeredGrantTypes =
    rejectedField === 'grant_types'
      ? normalizeAllowlistedStrings(record.grant_types, KNOWN_OAUTH_GRANT_TYPES)
      : undefined;
  const offeredResponseTypes =
    rejectedField === 'response_types'
      ? normalizeAllowlistedStrings(record.response_types, KNOWN_OAUTH_RESPONSE_TYPES)
      : undefined;
  return {
    ...(rejectedField ? { rejectedField } : {}),
    ...(offeredAuthMethod !== undefined ? { offeredAuthMethod } : {}),
    ...(redirectUriCount !== undefined ? { redirectUriCount } : {}),
    ...(redirectSchemes ? { redirectSchemes } : {}),
    ...(offeredGrantTypes?.length ? { offeredGrantTypes } : {}),
    ...(offeredResponseTypes?.length ? { offeredResponseTypes } : {}),
  };
}

const KNOWN_OAUTH_TOKEN_FIELDS = new Set([
  'grant_type',
  'client_id',
  'code',
  'redirect_uri',
  'code_verifier',
  'refresh_token',
  'device_code',
  'scope',
  'resource',
  'client_secret',
]);

function safeOAuthTokenLogDetails(body: unknown, error: unknown) {
  let grantType: string;
  let hasResource = false;
  let hasScope = false;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    grantType = 'missing';
  } else {
    const record = body as Record<string, unknown>;
    const rawGrant = record.grant_type;
    grantType =
      typeof rawGrant === 'string'
        ? KNOWN_OAUTH_GRANT_TYPES.has(rawGrant.trim())
          ? rawGrant.trim()
          : 'other'
        : rawGrant === undefined
          ? 'missing'
          : typeof rawGrant;
    hasResource = typeof record.resource === 'string' && record.resource.length > 0;
    hasScope = typeof record.scope === 'string' && record.scope.length > 0;
  }
  if (error instanceof McpOAuthError) {
    return {
      statusCode: error.statusCode,
      errorCode: error.code,
      grantType,
      ...(error.reason ? { reason: error.reason } : {}),
      hasResource,
      hasScope,
    };
  }
  if (error instanceof z.ZodError) {
    const first = error.issues[0];
    const field = first?.path?.[0];
    const rejectedField =
      typeof field === 'string' && KNOWN_OAUTH_TOKEN_FIELDS.has(field) ? field : 'body';
    return {
      statusCode: 400,
      errorCode: 'invalid_request',
      grantType,
      reason: `invalid_${rejectedField}`,
      rejectedField,
      hasResource,
      hasScope,
    };
  }
  const statusCode =
    error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : 400;
  return {
    statusCode,
    errorCode: 'invalid_request',
    grantType,
    reason: 'malformed_body',
    rejectedField: 'body',
    hasResource,
    hasScope,
  };
}

function protocolError(error: unknown, reply: FastifyReply) {
  if (error instanceof McpOAuthError) {
    if (error.statusCode === 429) reply.header('Retry-After', '3600');
    return reply
      .code(error.statusCode)
      .send({ error: error.code, error_description: error.message });
  }
  if (error instanceof z.ZodError)
    return reply.code(400).send({
      error: 'invalid_request',
      error_description: 'The request does not match the supported OAuth protocol.',
    });
  const status =
    error instanceof Error && 'statusCode' in error ? Number(error.statusCode) : undefined;
  if (status === 401 || status === 403)
    return reply.code(status).send({
      error: 'access_denied',
      error_description: 'An eligible browser session and the OpenGen consent origin are required.',
    });
  return reply.code(503).send({
    error: 'temporarily_unavailable',
    error_description:
      'Authorization is unavailable. No credentials or provider request was issued.',
  });
}
export async function registerMcpAuthorization(app: FastifyInstance, context: Context) {
  const issuer = new URL(context.publicUrl).origin;
  const signInEnabled =
    context.signInEnabled ??
    Boolean(
      process.env.OIDC_ISSUER &&
      process.env.OIDC_CLIENT_ID &&
      process.env.OIDC_CLIENT_SECRET &&
      process.env.MR_SESSION_SECRET,
    );
  const metadata = () =>
    context.store?.metadata() ?? {
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      device_authorization_endpoint: `${issuer}/oauth/device_authorization`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token', mcpDeviceGrantType],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...mcpOAuthScopes],
    };
  const store = () => {
    if (!context.store)
      throw new McpOAuthError(
        'temporarily_unavailable',
        'Configure the account database before authorization.',
        503,
      );
    return context.store;
  };
  /** Telemetry must never disrupt a sign-in, and its sinks must never leave a rejection unhandled. */
  const emit = (event: ServerTelemetryEvent) => {
    try {
      void Promise.resolve(context.onTelemetryEvent?.(event)).catch(() => {});
    } catch {
      // A sink that throws at once is ignored in the same way.
    }
  };
  /** The address the website signed, or the connection's own. Never one the caller only claims. */
  const callerAddress = (request: FastifyRequest) =>
    resolveTrustedClientIp(request, context.env ?? process.env).ip;
  const discoveryPaths = [
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
    '/.well-known/oauth-protected-resource/mpc',
    '/.well-known/oauth-protected-resource/mcp/readonly',
  ] as const;
  for (const path of discoveryPaths)
    app.options(path, async (_request, reply) =>
      reply
        .header('Access-Control-Allow-Origin', '*')
        .header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
        .header('Access-Control-Allow-Headers', 'Content-Type, MCP-Protocol-Version')
        .header('Access-Control-Max-Age', '600')
        .code(204)
        .send(),
    );
  const resourceMetadata = () =>
    context.store?.resourceMetadata() ?? {
      resource: `${issuer}/mcp`,
      authorization_servers: [issuer],
      scopes_supported: [...mcpOAuthScopes],
      bearer_methods_supported: ['header'],
    };
  const readonlyResourceMetadata = () =>
    context.store?.readonlyResourceMetadata?.() ?? {
      ...resourceMetadata(),
      resource: `${issuer}/mcp/readonly`,
      authorization_servers: [issuer],
      scopes_supported: ['read'],
      bearer_methods_supported: ['header'],
    };
  const rescueAliasResourceMetadata = () =>
    context.store?.rescueAliasResourceMetadata?.() ?? {
      ...resourceMetadata(),
      resource: `${issuer}/mpc`,
    };
  app.get('/.well-known/oauth-authorization-server', async (_request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    return metadata();
  });
  app.get('/.well-known/oauth-protected-resource', async (_request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    return resourceMetadata();
  });
  app.get('/.well-known/oauth-protected-resource/mcp', async (_request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    return resourceMetadata();
  });
  app.get('/.well-known/oauth-protected-resource/mpc', async (_request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    return rescueAliasResourceMetadata();
  });
  app.get('/.well-known/oauth-protected-resource/mcp/readonly', async (_request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    return readonlyResourceMetadata();
  });
  if (!app.hasContentTypeParser('application/x-www-form-urlencoded'))
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 16384 },
      (_request, body, done) => {
        const params = new URLSearchParams(String(body)),
          result: Record<string, string> = {};
        for (const [key, value] of params) {
          if (Object.hasOwn(result, key))
            return done(
              new McpOAuthError('invalid_request', 'Repeated OAuth parameters are not supported.'),
            );
          Object.defineProperty(result, key, {
            value,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
        done(null, result);
      },
    );
  for (const path of programPaths)
    app.options(path, async (_request, reply) =>
      reply
        .header('Access-Control-Allow-Origin', '*')
        .header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        .header('Access-Control-Allow-Headers', 'Content-Type')
        .header('Access-Control-Max-Age', '600')
        .code(204)
        .send(),
    );
  const oauth =
    (handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply
        .header('Cache-Control', 'no-store')
        .header('Pragma', 'no-cache')
        .header('Referrer-Policy', 'no-referrer');
      if (programPaths.includes(request.url.split('?')[0]!))
        reply.header('Access-Control-Allow-Origin', '*');
      try {
        return await handler(request, reply);
      } catch (error) {
        return protocolError(error, reply);
      }
    };
  const protocolBody = {
    bodyLimit: 16384,
    errorHandler: (
      error: Error & { statusCode?: number },
      request: FastifyRequest,
      reply: FastifyReply,
    ) => {
      const path = request.url.split('?')[0]!;
      reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache');
      if (programPaths.includes(path)) reply.header('Access-Control-Allow-Origin', '*');
      if (
        (path === '/oauth/register' || path === '/oauth/token') &&
        error instanceof McpOAuthError &&
        error.statusCode === 400
      ) {
        if (path === '/oauth/register') {
          request.log.info(
            {
              event: 'oauth_register_rejected',
              route: '/oauth/register',
              statusCode: error.statusCode,
              errorCode: error.code,
              rejectedField: 'body',
            },
            'OAuth client registration rejected.',
          );
        } else {
          request.log.info(
            {
              event: 'oauth_token_rejected',
              route: '/oauth/token',
              ...safeOAuthTokenLogDetails(request.body, error),
            },
            'OAuth token request rejected.',
          );
        }
        return protocolError(error, reply);
      }
      if ([400, 413, 415].includes(error.statusCode ?? 0) && !(error instanceof McpOAuthError)) {
        if (path === '/oauth/register') {
          request.log.info(
            {
              event: 'oauth_register_rejected',
              route: '/oauth/register',
              statusCode: error.statusCode,
              errorCode: 'invalid_request',
              rejectedField: 'body',
            },
            'OAuth client registration rejected.',
          );
        } else if (path === '/oauth/token') {
          request.log.info(
            {
              event: 'oauth_token_rejected',
              route: '/oauth/token',
              ...safeOAuthTokenLogDetails(request.body, error),
            },
            'OAuth token request rejected.',
          );
        }
        return reply.code(error.statusCode!).send({
          error: 'invalid_request',
          error_description: 'Use a supported request body no larger than 16 KiB.',
        });
      }
      return protocolError(error, reply);
    },
  };
  // RFC 7591 section 2: an assistant may ask for more than we offer. It is told what it got in the
  // reply, so only a list with nothing we support is refused.
  const offered = (supported: string[]) =>
    z
      .array(z.string())
      .refine((asked) => !asked.length || asked.some((value) => supported.includes(value)))
      .optional();
  app.post(
    '/oauth/register',
    protocolBody,
    oauth(async (request, reply) => {
      const parsed = z
        .object({
          client_name: z.string().max(120).optional(),
          redirect_uris: z.array(z.string().max(2048)).min(1).max(10),
          token_endpoint_auth_method: z.literal('none').optional(),
          grant_types: offered(['authorization_code', 'refresh_token']),
          response_types: offered(['code']),
        })
        .safeParse(request.body);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        const field = first?.path?.[0];
        const rejectedField = typeof field === 'string' ? field : 'body';
        const description =
          field === 'redirect_uris'
            ? 'redirect_uris must be an array of 1–10 HTTPS or loopback redirect URI strings.'
            : field === 'token_endpoint_auth_method'
              ? 'Only public PKCE clients (token_endpoint_auth_method: "none") are supported.'
              : field === 'grant_types'
                ? 'grant_types must include "authorization_code" or "refresh_token".'
                : field === 'response_types'
                  ? 'response_types must include "code".'
                  : field === 'client_name'
                    ? 'client_name must be a string up to 120 characters.'
                    : 'Registration body must be JSON with redirect_uris (1–10 HTTPS or loopback URIs) and public PKCE metadata (token_endpoint_auth_method: "none").';
        request.log.info(
          {
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_client_metadata',
            ...safeOAuthRegisterLogDetails(request.body, rejectedField),
          },
          'OAuth client registration rejected.',
        );
        throw new McpOAuthError('invalid_client_metadata', description, 400);
      }
      const input = parsed.data;
      let registered;
      try {
        registered = await store().registerClient(
          { clientName: input.client_name, redirectUris: input.redirect_uris },
          callerAddress(request),
        );
      } catch (error) {
        if (error instanceof McpOAuthError && error.statusCode === 400) {
          request.log.info(
            {
              event: 'oauth_register_rejected',
              route: '/oauth/register',
              statusCode: error.statusCode,
              errorCode: error.code,
              ...safeOAuthRegisterLogDetails(request.body, 'redirect_uris'),
            },
            'OAuth client registration rejected.',
          );
        }
        throw error;
      }
      reply.code(201);
      const redirectUri = input.redirect_uris[0];
      // Kept as it was for charts made before `assistant`, which is the better answer.
      const normalizedClientName = input.client_name?.trim().toLowerCase();
      const clientFamily = !normalizedClientName
        ? null
        : normalizedClientName.includes('claude')
          ? 'claude'
          : normalizedClientName.includes('chatgpt') || normalizedClientName.includes('openai')
            ? 'chatgpt'
            : normalizedClientName.includes('codex')
              ? 'codex'
              : normalizedClientName.includes('cursor')
                ? 'cursor'
                : normalizedClientName.includes('windsurf')
                  ? 'windsurf'
                  : normalizedClientName.includes('vscode') ||
                      normalizedClientName.includes('visual studio code')
                    ? 'vscode'
                    : normalizedClientName.includes('opengen')
                      ? 'opengen'
                      : 'other';
      emit({
        name: 'mcp_oauth_registered',
        anonymousId: `dcr_${createHash('sha256')
          .update(`mcp-dcr\0${callerAddress(request)}`)
          .digest('hex')
          .slice(0, 24)}`,
        processPersonProfile: false,
        properties: {
          client_family: clientFamily,
          assistant: assistantFamily({ name: input.client_name, redirectUri }),
          redirect_host: assistantRedirectHost(redirectUri),
        },
      });
      return registered;
    }),
  );
  app.get(
    '/oauth/authorize',
    oauth(async (request, reply) => {
      const input = authorizationSchema.parse(request.query);
      const auth = await store().beginAuthorization(
        {
          clientId: input.client_id,
          redirectUri: input.redirect_uri,
          responseType: input.response_type,
          codeChallenge: input.code_challenge,
          codeChallengeMethod: input.code_challenge_method,
          scope: input.scope,
          state: input.state,
          resource: input.resource,
        },
        callerAddress(request),
      );
      // Once for each request: loading the approval page again does not come back here. The ID is
      // made from the random request and never from the person's address.
      emit({
        name: 'mcp_oauth_started',
        anonymousId: `mcp_start_${createHash('sha256')
          .update(`mcp-oauth-started\0${auth.requestId}`)
          .digest('hex')
          .slice(0, 24)}`,
        processPersonProfile: false,
        properties: {
          assistant: auth.assistant,
          client_kind: input.client_id.startsWith('https://') ? 'document' : 'registered',
        },
      });
      if (signInEnabled) {
        let actor: Principal | null = null;
        try {
          actor = await context.authenticateBrowser(request);
        } catch {
          actor = null;
        }
        if (!actor) {
          return reply.redirect(
            `${issuer}/oauth/login?request=${encodeURIComponent(auth.requestId)}`,
          );
        }
        if (input.prompt !== 'consent' && store().tryAutoApproveExistingGrant) {
          const autoApproved = await store().tryAutoApproveExistingGrant(auth.requestId, actor);
          if (autoApproved) {
            emit({
              name: 'mcp_oauth_consent_approved',
              distinctId: autoApproved.workspaceId,
              properties: {
                scopes: [...autoApproved.scopes].sort().join(','),
                assistant: autoApproved.assistant,
                approval_mode: 'existing_grant',
              },
            });
            return reply.redirect(autoApproved.redirectTo);
          }
        }
      }
      return reply.redirect(auth.consentUrl);
    }),
  );
  app.get(
    '/oauth/login',
    oauth(async (request, reply) => {
      if (!signInEnabled)
        throw new McpOAuthError(
          'temporarily_unavailable',
          'Account sign-in is not configured. Connect a scoped workspace key on the consent page.',
          503,
        );
      // Without a request, no assistant is waiting for an approval: this is an ordinary sign-in.
      if (!Object.hasOwn(request.query as object, 'request'))
        return reply.redirect(`${issuer}/auth/login`);
      // Other keys are ignored: chat apps add their own to the links they show.
      const { request: requestId } = z.object({ request: z.string() }).parse(request.query);
      if (!(await store().pendingAuthorization(requestId)))
        throw new McpOAuthError('invalid_request', 'Authorization request expired.');
      // If the browser already holds a valid OpenGen session, skip the redundant sign-in page
      // and go straight to workspace consent.
      try {
        await context.authenticateBrowser(request);
        return reply.redirect(`${issuer}/oauth/consent?request=${encodeURIComponent(requestId)}`);
      } catch {
        // Not authenticated yet; continue to /auth/login.
      }
      reply.setCookie('og_mcp_consent', requestId, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: issuer.startsWith('https:'),
        maxAge: 600,
      });
      return reply.redirect(`${issuer}/auth/login`);
    }),
  );
  app.get(
    '/oauth/consent',
    oauth(async (request, reply) => {
      const { request: requestId } = z
        .object({ request: z.string() })
        .strict()
        .parse(request.query);
      let actor: Principal;
      try {
        actor = await context.authenticateBrowser(request);
      } catch {
        return reply.code(401).send({
          error: 'login_required',
          loginUrl: signInEnabled ? `/oauth/login?request=${encodeURIComponent(requestId)}` : null,
        });
      }
      const view = await store().consentView(requestId, actor);
      if (!context.extensions?.length || !view.workspaces.length) return view;
      const enrichedWorkspaces = await Promise.all(
        view.workspaces.map(async (ws) => {
          if (!ws.id.startsWith('user-')) return ws;
          const offer = await findWorkspaceFreeOffer(context.extensions, {
            mode: 'full',
            publicUrl: context.publicUrl,
            workspaceId: ws.id,
            principal: { ...actor, workspaceId: ws.id },
          });
          if (!offer) return ws;
          const remaining = offer.freeOffer?.remainingFreeUnits;
          return {
            ...ws,
            freeOffer: {
              remainingFreeUnits:
                typeof remaining === 'number' ? remaining : remaining === null ? null : 0,
              ...(offer.freeOffer
                ? {
                    modelId: offer.freeOffer.modelId,
                    operations: offer.freeOffer.coveredOperations ?? [offer.freeOffer.operation],
                  }
                : {}),
              note: offer.note,
            },
          };
        }),
      );
      return { ...view, workspaces: enrichedWorkspaces };
    }),
  );
  app.post(
    '/oauth/consent',
    protocolBody,
    oauth(async (request) => {
      if (request.headers.origin !== issuer)
        throw new McpOAuthError(
          'access_denied',
          'Consent must be submitted from this OpenGen origin.',
          403,
        );
      const actor = await context.authenticateBrowser(request);
      const input = z
        .object({
          requestId: z.string(),
          workspaceId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
          scopes: z.array(z.enum(mcpOAuthScopes)).max(2),
          approve: z.boolean(),
        })
        .strict()
        .parse(request.body);
      const decision = await store().approve(
        input.requestId,
        actor,
        input.workspaceId,
        input.scopes,
        input.approve,
      );
      const assistant = await authorizationAssistant(context.store, input.requestId);
      emit({
        name: input.approve ? 'mcp_oauth_consent_approved' : 'mcp_oauth_consent_denied',
        distinctId: input.workspaceId,
        properties: {
          scopes: [...input.scopes].sort().join(','),
          ...(input.approve ? { approval_mode: 'manual' } : {}),
          ...(assistant ? { assistant } : {}),
        },
      });
      return decision;
    }),
  );
  app.post(
    '/oauth/device_authorization',
    protocolBody,
    oauth(async (request) => {
      const input = z
        .object({
          client_id: scalar,
          scope: z.string().max(200).optional(),
          resource: scalar.optional(),
          client_secret: z.literal('').optional(),
        })
        .parse(request.body);
      const started = await store().beginDevice(
        { clientId: input.client_id, scope: input.scope, resource: input.resource },
        callerAddress(request),
      );
      // Counted with the other requests for access. Only our own tool can start one like this, and
      // nothing in the event comes from its codes.
      emit({
        name: 'mcp_oauth_started',
        anonymousId: `mcp_start_${randomBytes(12).toString('hex')}`,
        processPersonProfile: false,
        properties: { assistant: 'opengen_cli', client_kind: 'device' },
      });
      return started;
    }),
  );
  // The page where a person types the code. It needs no sign-in: it only finds the request, and the
  // approval page asks for the account.
  app.post(
    '/oauth/device',
    protocolBody,
    oauth(async (request) => {
      if (request.headers.origin !== issuer)
        throw new McpOAuthError(
          'access_denied',
          'A code must be entered on this OpenGen origin.',
          403,
        );
      const { userCode } = z
        .object({ userCode: z.string().max(100) })
        .strict()
        .parse(request.body);
      return { requestId: await store().requestForUserCode(userCode, callerAddress(request)) };
    }),
  );
  app.post(
    '/oauth/token',
    protocolBody,
    oauth(async (request) => {
      try {
        const { token, devicePoll } = mcpOAuthHourlyLimits;
        // A program waiting for an approval asks every few seconds. That must not use up what every
        // connected app needs to renew its access.
        const polls =
          (request.body as { grant_type?: unknown } | null | undefined)?.grant_type ===
          mcpDeviceGrantType;
        if (polls)
          await store().rateLimit('device-poll', callerAddress(request), devicePoll.address);
        else {
          await store().rateLimit('token', callerAddress(request), token.address);
          await store().rateLimit('token-global', 'installation', token.installation);
        }
        const input = tokenSchema.parse(request.body);
        if (input.grant_type === mcpDeviceGrantType)
          return await store().exchangeDevice({
            clientId: input.client_id,
            deviceCode: input.device_code,
            resource: input.resource,
          });
        return input.grant_type === 'authorization_code'
          ? await store().exchangeCode({
              clientId: input.client_id,
              code: input.code,
              redirectUri: input.redirect_uri,
              verifier: input.code_verifier,
              resource: input.resource,
            })
          : await store().refresh({
              clientId: input.client_id,
              refreshToken: input.refresh_token,
              scope: input.scope,
              resource: input.resource,
              onGraceReplay: () => {
                request.log.info(
                  {
                    event: 'oauth_refresh_grace_replayed',
                    route: '/oauth/token',
                    grantType: 'refresh_token',
                  },
                  'OAuth refresh token served within rotation grace window.',
                );
              },
            });
      } catch (error) {
        const isExpectedPendingPoll =
          error instanceof McpOAuthError && error.code === 'authorization_pending';
        const isClientError =
          error instanceof z.ZodError ||
          (error instanceof McpOAuthError && error.statusCode >= 400 && error.statusCode < 500);
        if (isClientError && !isExpectedPendingPoll) {
          request.log.info(
            {
              event: 'oauth_token_rejected',
              route: '/oauth/token',
              ...safeOAuthTokenLogDetails(request.body, error),
            },
            'OAuth token request rejected.',
          );
        }
        throw error;
      }
    }),
  );
  app.post(
    '/oauth/revoke',
    protocolBody,
    oauth(async (request, reply) => {
      await store().rateLimit(
        'revoke',
        callerAddress(request),
        mcpOAuthHourlyLimits.revoke.address,
      );
      const input = z
        .object({
          client_id: scalar,
          token: scalar,
          token_type_hint: z.enum(['access_token', 'refresh_token']).optional(),
          client_secret: z.literal('').optional(),
        })
        .parse(request.body);
      await store().revoke(input.client_id, input.token);
      return reply.code(200).send();
    }),
  );
  app.get('/v1/oauth/grants', async (request) => ({
    data: await store().grants(await context.authenticate(request)),
  }));
  app.delete<{ Params: { id: string } }>('/v1/oauth/grants/:id', async (request) =>
    store().revokeGrant(await context.authenticate(request), z.uuid().parse(request.params.id)),
  );
}
