import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import type { Operation } from '@media-router/contracts';
import type {
  AccountStore,
  AssistantFamily,
  KeyScope,
  McpAutoApprovalResult,
  PendingAuthorizationSummary,
  Principal,
} from '@media-router/engine';
import type { AccountsEngine } from './accounts.js';
import type { AppOptions } from './app.js';
import { withinTime } from './within-time.js';

export interface AuthProvidersSummary {
  oidc: boolean;
  oidcLabel?: string;
  github: boolean;
  emailOtp: boolean;
}

export interface AuthExtensionContext {
  app: FastifyInstance;
  publicUrl: URL;
  env: Readonly<Record<string, string | undefined>>;
  cookieOptions: {
    path: string;
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'lax';
    maxAge: number;
  };
  engine?: AccountsEngine;
  oidcProviderEnabled: boolean;
  oidcLabel?: string;
  authProviders: AuthProvidersSummary;
  authenticate: (
    request: Pick<FastifyRequest, 'headers' | 'cookies'>,
    scope?: KeyScope | null,
  ) => Promise<Principal>;
  authenticateBrowser: (request: Pick<FastifyRequest, 'cookies'>) => Promise<Principal>;
  unauthorized: () => Error;
  requireAccountStore: () => AccountStore;
  pendingMcpAuthorization: (id: string) => Promise<unknown>;
  pendingMcpAuthorizationSummary?: (id: string) => Promise<PendingAuthorizationSummary | null>;
  autoApproveMcpCombinedLogin?: (
    id: string,
    actor: Principal,
  ) => Promise<McpAutoApprovalResult | null>;
  /**
   * Which assistant an authorization request belongs to, for analytics only: an app can call itself
   * anything. Null when that is not known. It never rejects and answers within half a second.
   */
  mcpAssistant?: (id: string) => Promise<AssistantFamily | null>;
  buildOidcAuthorizationUrl: (params: {
    redirectUri: string;
    state: string;
    nonce: string;
    codeChallenge: string;
  }) => Promise<URL>;
  exchangeOidcCallback: (
    callbackUrl: URL,
    expected: { pkceCodeVerifier: string; expectedState: string; expectedNonce: string },
  ) => Promise<Record<string, unknown> & { iss: string; sub: string }>;
  validateSafeReturnTo: (value: unknown) => string | null;
}

export interface AuthProviderExtension {
  /** Additional provider flags merged into /v1/session `authProviders` and `oidcEnabled`. */
  getProviders?(
    env: Readonly<Record<string, string | undefined>>,
    publicUrl?: URL,
  ): Partial<AuthProvidersSummary>;
  /** Extra URL pathnames exempt from origin checks on POST (e.g. webhook endpoints). */
  originExemptPostPaths?: readonly string[];
  /** Custom human login + callback routes replacing default OIDC-only /auth/login & /auth/callback. */
  registerLoginRoutes?(ctx: AuthExtensionContext): Promise<boolean> | boolean;
  /** Optional post-authentication hook after verified identity sign-in. */
  onVerifiedIdentitySignIn?(params: {
    request: FastifyRequest;
    principal: Principal;
    claims: Record<string, unknown> & { iss: string; sub: string };
    verificationMethod?: string;
    engine?: AccountsEngine;
  }): Promise<void>;
}

export interface ServerOperationMetadata {
  readonly scope: string;
  readonly financialEffects: boolean;
  readonly readOnly: boolean;
  readonly description: string;
}

export interface ServerOperationDefinition {
  readonly operationId: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly callInputSchema: z.ZodType;
  readonly callDescription?: string;
  readonly openApiInputSchema?: z.ZodType;
  readonly summary?: string;
  readonly responseSchema?: Record<string, unknown>;
  readonly successCode?: '200' | '201' | '202';
  readonly metadata?: ServerOperationMetadata;
  readonly mcpMetaGroup?: string;
  readonly isEnabled?: (ctx: { billingAvailable: boolean }) => boolean;
}

export interface ServerExtensionContext {
  app: FastifyInstance;
  options: AppOptions;
  publicUrl: string;
  env: Readonly<Record<string, string | undefined>>;
  authenticate: (
    request: Pick<FastifyRequest, 'headers' | 'cookies'>,
    scope?: KeyScope | null,
  ) => Promise<Principal>;
  authenticateBrowser: (request: Pick<FastifyRequest, 'cookies'>) => Promise<Principal>;
  oauthEnabled: boolean;
  oidcEnabled: boolean;
}

export type ServerTelemetryValue = string | number | boolean | null | undefined;

export interface ServerTelemetryEvent {
  readonly name: string;
  readonly distinctId?: string;
  readonly anonymousId?: string;
  readonly processPersonProfile?: boolean;
  readonly properties?: Readonly<Record<string, ServerTelemetryValue>>;
}

export interface McpExtensionToolContext {
  readonly server: McpServer;
  readonly mode: 'full' | 'readonly';
  readonly publicUrl?: string;
  readonly authorizationHeader?: string;
  readonly authenticate: (scope?: KeyScope | null) => Promise<Principal>;
  readonly formatResult: (value: unknown) => CallToolResult;
  readonly formatError: (error: unknown) => CallToolResult;
}

export interface ServerBalanceExtrasContext {
  /** Which MCP server asks. The read-only one has no generate tool to name. */
  readonly mode?: 'full' | 'readonly';
  readonly publicUrl?: string;
  readonly workspaceId?: string;
  readonly principal?: Principal;
  readonly availableMicros?: number;
  readonly reservedMicros?: number;
}

export interface ServerCreditRefusalContext extends ServerBalanceExtrasContext {
  /**
   * Who reads the refusal. A REST reply uses only `freeNote`, `freeOffer` and `billingUrl`:
   * advice that names MCP tools means nothing there.
   */
  readonly surface: 'mcp' | 'rest';
  /** What the refused request needs in all. REST only. */
  readonly requiredMicros?: number;
}

/** A request this workspace may still make for free. The caller checks its estimate first. */
export interface ServerFreeOffer {
  readonly modelId: string;
  readonly operation: Operation;
  readonly routeId: string;
  /** Operations on this route covered by the free offer (e.g. text-to-image and image-edit). */
  readonly coveredOperations?: readonly Operation[];
  /** Null when the server could not find out how many are left. */
  readonly remainingFreeUnits: number | null;
  /**
   * The MCP generate call that makes one, still without the prompt and the idempotencyKey. Only for
   * MCP replies, and only while some are known to be left. Its cap of 0 refuses anything with a price.
   */
  readonly arguments?: {
    readonly modelId: string;
    readonly operation: Operation;
    readonly billing: 'managed';
    readonly maxCostMicros: 0;
    readonly waitMs: number;
  };
  /**
   * Optional ready template for free image-edit on the same route (still needs the uploaded
   * assetKey inside canonical input.references, plus input.prompt and a new idempotencyKey).
   */
  readonly editArguments?: {
    readonly modelId: string;
    readonly operation: 'image-edit';
    readonly billing: 'managed';
    readonly maxCostMicros: 0;
    readonly waitMs: number;
  };
}

function buildUseFreeOfferPrompt(inlineArgs?: string): string {
  const target = inlineArgs ? `freeOffer.arguments (${inlineArgs})` : 'freeOffer.arguments';
  return `If the user asked for a new image from words alone and named no model, call generate with ${target}, their prompt as input.prompt and a new idempotencyKey. It uses managed billing with a cap of 0, so it cannot cost anything and needs no price check.`;
}

function buildOfferFreeOfferPrompt(inlineArgs?: string): string {
  const target = inlineArgs ? `freeOffer.arguments (${inlineArgs})` : 'freeOffer.arguments';
  return `You may offer the user one instead. Only if they say yes, call generate with ${target}, their prompt as input.prompt and a new idempotencyKey.`;
}

/** What to do with `freeOffer.arguments` in a reply that does not know what the user asked for. */
export const useFreeOfferArguments = buildUseFreeOfferPrompt();

/** The same in a refusal or an estimate of something else. It comes last, and it needs a yes. */
export const offerFreeOfferArguments = buildOfferFreeOfferPrompt();

function formatInlineArgs(args: {
  modelId: string;
  operation: Operation;
  billing: 'managed';
  maxCostMicros: 0;
  waitMs: number;
}): string {
  return `${args.modelId}, ${args.operation}, billing ${args.billing}, maxCostMicros ${args.maxCostMicros}, waitMs ${args.waitMs}`;
}

function formatImageReferencesHint(assetKey?: string): string {
  return assetKey
    ? `input.references containing an image entry with asset.assetKey ${assetKey}`
    : 'input.references containing an image entry with the uploaded asset.assetKey';
}

/**
 * Plain-text (zero-braces) guidance for a reply that does not know what the user asked for.
 * Inlines the exact generate parameters so MCP hosts that read only content[0].text never miss them.
 */
export function formatFreeOfferUseText(offer?: ServerFreeOffer): string {
  if (!offer?.arguments) return useFreeOfferArguments;
  const base = buildUseFreeOfferPrompt(formatInlineArgs(offer.arguments));
  if (!offer.editArguments) return base;
  return `${base} For an uploaded image, image-edit is also $0 on the same route with managed billing and maxCostMicros 0 (${formatInlineArgs(offer.editArguments)}, ${formatImageReferencesHint()}, input.prompt and a new idempotencyKey).`;
}

/**
 * Plain-text (zero-braces) offer of a free generation instead of another requested model.
 * Highlights free image-edit directly when the user requested an image-edit.
 */
export function formatFreeOfferInsteadText(
  offer?: ServerFreeOffer,
  requestedOperation?: Operation,
): string {
  if (requestedOperation === 'image-edit' && offer?.editArguments) {
    return `You may offer the user a free image-edit instead. Only if they say yes, call generate with freeOffer.editArguments (${formatInlineArgs(offer.editArguments)}), ${formatImageReferencesHint()}, their prompt as input.prompt and a new idempotencyKey. It uses managed billing with a cap of 0, so it cannot cost anything.`;
  }
  if (!offer?.arguments) return offerFreeOfferArguments;
  const base = buildOfferFreeOfferPrompt(formatInlineArgs(offer.arguments));
  if (!offer.editArguments) return base;
  return `${base} Free image-edit is also available on the same route with managed billing and maxCostMicros 0 using ${formatImageReferencesHint()}.`;
}

/**
 * Plain-text tip appended to image upload replies on $0 workspaces with remaining free image edits.
 */
export function formatFreeImageUploadTip(
  note: string,
  offer: ServerFreeOffer,
  assetKey: string,
): string | undefined {
  if (!offer.editArguments) return undefined;
  return `${note} Free image-edit is ready for this uploaded image at $0 with managed billing and maxCostMicros 0. If the user wants a free edit before adding credit, call generate with ${formatInlineArgs(offer.editArguments)}, ${formatImageReferencesHint(assetKey)}, input.prompt and a new idempotencyKey.`;
}

/** What one workspace can still make for free. */
export interface ServerWorkspaceFreeOffer {
  /** How many are left, or why there are none. Plain sentences, at most 500 bytes. */
  readonly note: string;
  /** The route of the standing offer that this is about. */
  readonly routeId: string;
  /** Present while some are left, or while the number is unknown. */
  readonly freeOffer?: ServerFreeOffer;
  /** True while starter units are still held by in-flight jobs (not permanently exhausted). */
  readonly freeUnitsHeld?: boolean;
}

/**
 * A standing offer on some catalog routes. It must be true whoever asks: an offer that only some
 * accounts get goes in `freeNote`, never in a price.
 */
export interface ServerRouteOffer {
  readonly routeIds: readonly string[];
  /** The operations it covers. Omitted: all of them. */
  readonly operations?: readonly Operation[];
  /** Everyone pays the list price less this share (5000 = 50%). */
  readonly discountBps?: number;
  /**
   * Plain sentences on free generations: who gets them and how to check. At most 500 bytes. A reply
   * shows two notes, and replaces a longer one with a general sentence.
   */
  readonly freeNote?: string;
}

export interface ServerUploadExtrasContext {
  readonly mode: 'full' | 'readonly';
  readonly publicUrl?: string;
  readonly workspaceId?: string;
  readonly principal?: Principal;
}

export interface ServerUploadExtras {
  /** Name of an extension-registered MCP tool that creates an interactive browser upload link (e.g. 'create_upload_link'). */
  readonly uploadLinkTool?: string;
  /** Short agent-facing hint explaining when to call uploadLinkTool instead of local presign PUT or inline base64. */
  readonly uploadLinkHint?: string;
  readonly [key: string]: unknown;
}

export interface McpInstructionsContext {
  readonly mode: 'full' | 'readonly';
  readonly publicUrl?: string;
  readonly signInEnabled: boolean;
}

type ServerExtras = Record<string, unknown> | undefined;

export interface ServerExtension {
  readonly id: string;
  readonly authExtension?: AuthProviderExtension;
  readonly extraOperations?: readonly ServerOperationDefinition[];
  readonly extraOpenApiSchemas?: Readonly<Record<string, Record<string, unknown>>>;
  readonly extraCallDescription?: string;
  readonly billingAvailable?: boolean;
  /** Optional fire-and-forget non-PII product telemetry sink. Never awaited and sync/async errors are ignored. */
  onTelemetryEvent?(event: ServerTelemetryEvent): void | Promise<void>;
  /**
   * Optional extra MCP server instructions (keeping Open Core boundary clean). They come before
   * Core's on /mcp, because some clients cut long instructions, and after Core's on /mcp/readonly.
   */
  getMcpInstructions?(ctx: McpInstructionsContext): string | undefined;
  /** Optional extra fields merged into MCP balance tool output (e.g. hosted top-up tool, billing URL, min top-up, and optional textSummary lead line). */
  getBalanceExtras?(ctx: ServerBalanceExtrasContext): ServerExtras | Promise<ServerExtras>;
  /**
   * Optional extra fields for a 402 insufficient_balance error. MCP merges them all (e.g.
   * create_topup_link guidance). REST takes only `freeNote`, `freeOffer` and `billingUrl`. `freeNote`
   * says what is free instead. It ends the message, after the price and how to pay.
   */
  getInsufficientBalanceExtras?(
    ctx: ServerCreditRefusalContext,
  ): ServerExtras | Promise<ServerExtras>;
  /**
   * Optional: what this workspace can still make for free. MCP uses it in a search and after a free
   * result, and both MCP and REST when they refuse a request with a $0 cap. Undefined when no free
   * offer runs.
   */
  getWorkspaceFreeOffer?(
    ctx: ServerBalanceExtrasContext,
  ): ServerWorkspaceFreeOffer | undefined | Promise<ServerWorkspaceFreeOffer | undefined>;
  /** Optional standing offers, so MCP model search shows the price an estimate would. */
  getRouteOffers?(): readonly ServerRouteOffer[];
  /** Optional extra upload guidance merged into MCP upload_asset tool description and upload error hints (e.g. interactive browser upload link tool). */
  getUploadExtras?(ctx: ServerUploadExtrasContext): ServerUploadExtras | undefined;
  /** Optional hook to register additional extension-owned MCP tools (e.g. hosted billing links on full /mcp). */
  registerMcpTools?(ctx: McpExtensionToolContext): void;
  /** Validate extension-specific AppOptions invariants before registering routes. */
  validateOptions?(options: AppOptions): void;
  /** Mount extension HTTP routes. */
  registerRoutes?(app: FastifyInstance, ctx: ServerExtensionContext): Promise<void> | void;
  /** Start background loops owned by this extension (e.g. billing recharge worker). */
  startBackgroundLoops?(app: FastifyInstance): { stop(): Promise<void> | void } | void;
}

export function enabledExtensionOperations(
  extensions: readonly ServerExtension[] | undefined,
  billingAvailable: boolean,
): ServerOperationDefinition[] {
  if (!extensions?.length) return [];
  const list: ServerOperationDefinition[] = [];
  for (const ext of extensions) {
    for (const op of ext.extraOperations ?? []) {
      if (op.isEnabled && !op.isEnabled({ billingAvailable })) continue;
      list.push(op);
    }
  }
  return list;
}

export function mergeExtensionOpenApiSchemas(
  extensions: readonly ServerExtension[] | undefined,
): Record<string, Record<string, unknown>> {
  if (!extensions?.length) return {};
  const merged: Record<string, Record<string, unknown>> = {};
  for (const ext of extensions) {
    if (ext.extraOpenApiSchemas) Object.assign(merged, ext.extraOpenApiSchemas);
  }
  return merged;
}

export async function mergeExtensionBalanceExtras(
  extensions: readonly ServerExtension[] | undefined,
  ctx: ServerBalanceExtrasContext,
): Promise<Record<string, unknown>> {
  if (!extensions?.length) return {};
  const merged: Record<string, unknown> = {};
  for (const ext of extensions) {
    const extras = await ext.getBalanceExtras?.(ctx);
    if (extras) Object.assign(merged, extras);
  }
  return merged;
}

export function collectExtensionMcpInstructions(
  extensions: readonly ServerExtension[] | undefined,
  ctx: McpInstructionsContext,
): string {
  if (!extensions?.length) return '';
  const parts: string[] = [];
  for (const ext of extensions) {
    const snippet = ext.getMcpInstructions?.(ctx)?.trim();
    if (snippet) parts.push(snippet);
  }
  return parts.join(' ');
}

export async function mergeExtensionInsufficientBalanceExtras(
  extensions: readonly ServerExtension[] | undefined,
  ctx: ServerCreditRefusalContext,
): Promise<Record<string, unknown>> {
  if (!extensions?.length) return {};
  const merged: Record<string, unknown> = {};
  for (const ext of extensions) {
    try {
      Object.assign(merged, await ext.getInsufficientBalanceExtras?.(ctx));
    } catch {
      // The extras are advice. Without them the refusal must still arrive as it is.
    }
  }
  return merged;
}

/** How long a reply waits to hear what is left for free. */
const FREE_OFFER_LOOKUP_WITHIN_MS = 2_000;

/**
 * What this workspace can still make for free. It is only advice, so it never fails, and a lookup
 * that takes too long gives no offer.
 */
export async function findWorkspaceFreeOffer(
  extensions: readonly ServerExtension[] | undefined,
  ctx: ServerBalanceExtrasContext,
): Promise<ServerWorkspaceFreeOffer | undefined> {
  const lookup = async () => {
    for (const ext of extensions ?? []) {
      try {
        const offer = await ext.getWorkspaceFreeOffer?.(ctx);
        if (offer) return offer;
      } catch {
        // The reply it belongs to must still arrive.
      }
    }
    return undefined;
  };
  return withinTime(lookup(), FREE_OFFER_LOOKUP_WITHIN_MS, () => undefined);
}

export function collectExtensionRouteOffers(
  extensions: readonly ServerExtension[] | undefined,
): ServerRouteOffer[] {
  return (extensions ?? []).flatMap((ext) => ext.getRouteOffers?.() ?? []);
}

export function mergeExtensionUploadExtras(
  extensions: readonly ServerExtension[] | undefined,
  ctx: ServerUploadExtrasContext,
): ServerUploadExtras {
  if (!extensions?.length) return {};
  const merged: Record<string, unknown> = {};
  for (const ext of extensions) {
    const extras = ext.getUploadExtras?.(ctx);
    if (extras) Object.assign(merged, extras);
  }
  return merged as ServerUploadExtras;
}

export function emitTelemetryEvent(
  extensions: readonly ServerExtension[] | undefined,
  event: ServerTelemetryEvent,
): void {
  if (!extensions?.length) return;
  for (const ext of extensions) {
    if (!ext.onTelemetryEvent) continue;
    try {
      void Promise.resolve(ext.onTelemetryEvent(event)).catch(() => {
        // Async telemetry sinks must never produce unhandled rejections.
      });
    } catch {
      // Telemetry sinks must never disrupt request handling.
    }
  }
}

export function composeAuthProviderExtensions(
  extensions: readonly ServerExtension[] | undefined,
): AuthProviderExtension | undefined {
  const auths = (extensions ?? [])
    .map((ext) => ext.authExtension)
    .filter((ext): ext is AuthProviderExtension => Boolean(ext));
  if (auths.length === 0) return undefined;
  if (auths.length === 1) return auths[0];
  return {
    originExemptPostPaths: auths.flatMap((ext) => ext.originExemptPostPaths ?? []),
    getProviders(env, publicUrl) {
      const merged: Partial<AuthProvidersSummary> = {};
      for (const ext of auths) Object.assign(merged, ext.getProviders?.(env, publicUrl));
      return merged;
    },
    async registerLoginRoutes(ctx) {
      for (const ext of auths) {
        if (await ext.registerLoginRoutes?.(ctx)) return true;
      }
      return false;
    },
    async onVerifiedIdentitySignIn(params) {
      for (const ext of auths) {
        await ext.onVerifiedIdentitySignIn?.(params);
      }
    },
  };
}
