---
slug: authentication
path: /docs/authentication
section: getting-started
order: 2
title: Authentication, Scopes & OAuth 2.1 | OpenGen
h1: Authentication & Scopes
description: Authenticate OpenGen REST and MCP calls with scoped workspace API keys, OAuth 2.1 DCR + PKCE, or browser sessions with strict tenant isolation.
summary: OpenGen authenticates REST and MCP requests using workspace-scoped API keys (og_sk_), OAuth 2.1 Dynamic Client Registration with S256 PKCE tokens (og_mcp_a_), or HttpOnly browser sessions. Provider API keys are never OpenGen client credentials; BYOK supplier keys are stored encrypted separately per deployment.
agentPrompt: |
  Verify workspace authentication before running private OpenGen endpoints using {{ORIGIN}}/docs/authentication:
  1. Never accept or send a third-party provider key (such as an OpenAI or fal key) as an OpenGen Authorization Bearer token, and never place tokens in URLs or shell argv.
  2. For public discovery (GET {{ORIGIN}}/v1/models, /v1/pricing, /openapi.json, or {{ORIGIN}}/mcp/readonly public tools), no token is needed.
  3. For private reads (GET {{ORIGIN}}/v1/balance, /v1/analytics, /v1/generations, /v1/assets), confirm read scope. For paid submissions, uploads, cancellations, or deletions, confirm generate scope and verify budget via POST {{ORIGIN}}/v1/pricing/estimate before submitting with an Idempotency-Key.
  4. When using OAuth on {{ORIGIN}}/mcp or {{ORIGIN}}/mcp/readonly, discover metadata at /.well-known/oauth-protected-resource/mcp (or /mcp/readonly) and /.well-known/oauth-authorization-server.
keywords:
  - authentication
  - api keys
  - get an api key
  - create an api key
  - sign in
  - log in
  - bearer
  - oauth 2.1
  - dcr
  - pkce
  - scopes
  - rfc 9728
  - byok
schemaType: TechArticle
reviewedAt: 2026-12-24
mcpTopic: quickstart
---

## Authentication methods

OpenGen supports three authentication transports, all strictly scoped to a single workspace:

| Method                      | Token or Cookie                                 | Intended Caller                                                          | Lifecycle & Revocation                                                                                                                                                                                                |
| --------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace API key           | `Authorization: Bearer og_sk_<64-hex>`          | Server backends, CI jobs, scripts, non-OAuth agents                      | Created in `/app/keys`; supports explicit scopes, expiry, routing policy, and monthly spend cap; revocable anytime                                                                                                    |
| OAuth 2.1 (DCR + S256 PKCE) | `Authorization: Bearer og_mcp_a_<43-base64url>` | Hosted assistants, coding agents, IDEs, `@opengen-dev/cli`               | 1-hour access token TTL; refresh-token rotation (`og_mcp_r_...`) and eligible silent reconnects renew the grant for 30 days, up to 180 days from original approval; revocable via `POST /oauth/revoke` or `/app/apps` |
| Browser session cookie      | `Cookie: og_session=<opaque>`                   | OpenGen web console (`/app`, `/playground`, and `/billing` on hosted EE) | `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, 12-hour TTL; signed in via standard OIDC (plus GitHub OAuth and Email OTP on hosted EE)                                                                                |

> [!IMPORTANT]
> Upstream supplier keys (OpenAI, fal, Alibaba, BytePlus, Replicate, etc.) are **never** OpenGen authentication credentials. For Bring Your Own Key (`"billing": "byok"`), store encrypted supplier keys per regional deployment in `/app/providers`, then call OpenGen with your OpenGen workspace token.

## Scoped workspace API keys

Create dedicated least-privilege keys in [`/app/keys`](/app/keys). Before your first key, one button there makes a key that can read and generate and ends in 30 days, and copies a command that makes your first image. **Other settings** and **Add key** open the full form.

A key is shown once. Set it for your terminal window, and every example in these docs uses it:

```bash
export OPENGEN_API_URL="{{ORIGIN}}"
export OPENGEN_API_KEY="og_sk_..."
```

Send the key strictly in the `Authorization` header — never in query strings, request bodies, committed files, or CLI positional arguments.

```bash tab="cURL"
# Verify authentication and inspect available/reserved workspace credit
curl --fail-with-body "$OPENGEN_API_URL/v1/balance" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const res = await fetch(`${baseUrl}/v1/balance`, {
  headers: {
    Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  },
});

if (res.status === 401) {
  throw new Error('OpenGen API key is missing, expired, or revoked.');
}
console.log(await res.json());
```

```python tab="Python"
import os
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
response = httpx.get(
    f"{base_url}/v1/balance",
    headers={"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"},
    timeout=15.0,
)
response.raise_for_status()
print(response.json())
```

```bash tab="CLI"
# Browser PKCE login (recommended for local interactive terminals)
opengen login

# Or authenticate headless CI via environment variable (overrides saved browser login)
export OPENGEN_API_KEY="og_sk_..."
opengen status
```

On a machine without a browser, run `opengen login --device` and approve on your phone or another computer. It needs version 0.1.6 or later of the command-line tool. For scripts and CI, set `OPENGEN_API_KEY`.

Each workspace API key can optionally bind:

- **Expiration (`expiresAt`)**: expired keys immediately fail with `401 unauthorized`. A workspace administrator can move the expiry of an active key in `/app/keys` without changing its secret; an expired or revoked key can't be brought back.
- **Monthly spend cap (`monthlyCapMicros`)**: hard integer micro-USD ceiling per key.
- **Governance routing policy (`policyId`)**: restricts allowed models, serving providers, endpoint regions, and per-request `maxCostMicros`. Request-level `routing` parameters can only narrow an attached policy, never broaden it.

## Permission scopes

Every workspace credential carries an explicit set of scopes. Requests missing the required scope fail closed with `403 insufficient_scope`.

| Scope               | Public Developer Endpoints & MCP Tools                                                                                                                                                                                                                                                                                                                                         | Notes                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| _(none — public)_   | `GET /health`, `GET /openapi.json`, `GET /v1/models*`, `GET /v1/collections*`, `GET /v1/routes`, `GET /v1/pricing`, `POST /v1/pricing/estimate`, `GET /.well-known/webhook-jwks.json`, public discovery manifests (`/.well-known/mcp/server-card.json`, `/.well-known/mcp.json`, `/.well-known/api-catalog`, `/.well-known/glama.json`), and 4 public tools on `/mcp/readonly` | Unauthenticated catalog and `/.well-known/*` discovery GETs are CDN-cached; authenticated calls switch to `Cache-Control: no-store` |
| `read`              | `GET /v1/balance`, `GET /v1/analytics`, `GET /v1/generations`, `GET /v1/generations/lookup`, `GET /v1/generations/{id}`, `GET /v1/generations/{id}/status`, `GET /v1/generations/{id}/events`, `GET /v1/assets`, and workspace read MCP tools (`balance`, `analytics`, `job_get`, `job_preview`, `jobs_list`, `assets_list`)                                                   | Safe read-only visibility into workspace balance, jobs, outputs, assets, and analytics                                              |
| `generate`          | `POST /v1/generations`, `POST /v1/generations/{id}/cancel`, `DELETE /v1/generations/{id}/outputs`, `POST /v1/assets`, `POST /v1/assets/complete`, `DELETE /v1/assets`, and `/mcp` write tools (`generate`, `job_cancel`, `upload_asset`, `upload_attachment`, `delete_asset`, `purge_job_outputs`)                                                                             | Authorizes spending managed credit or BYOK runs and mutating/purging private media                                                  |
| `keys:write`        | Workspace API key administration (internal console surface)                                                                                                                                                                                                                                                                                                                    | Never delegated via MCP OAuth                                                                                                       |
| `policies:write`    | Governance routing policy administration                                                                                                                                                                                                                                                                                                                                       | Never delegated via MCP OAuth                                                                                                       |
| `connections:write` | Encrypted BYOK provider connection administration                                                                                                                                                                                                                                                                                                                              | Never delegated via MCP OAuth                                                                                                       |
| `webhooks:write`    | Workspace alert configuration (`GET/PUT /v1/alerts/settings`, `GET /v1/alerts`)                                                                                                                                                                                                                                                                                                | Not required for per-request `webhookUrl` on `POST /v1/generations`                                                                 |
| `members:write`     | Team membership and role administration                                                                                                                                                                                                                                                                                                                                        | Admin only; never delegated via MCP OAuth                                                                                           |
| `feedback:write`    | Feedback and catalog request submission                                                                                                                                                                                                                                                                                                                                        | Never delegated via MCP OAuth                                                                                                       |

> [!NOTE]
> OAuth 2.1 grants for MCP and `@opengen-dev/cli` can only request `read` and `generate` (and `/mcp/readonly` grants are strictly restricted to `read`). Administrative `*:write` scopes are never delegated through OAuth.

## OAuth 2.1 with Dynamic Client Registration & PKCE

OpenGen implements OAuth 2.1 with Dynamic Client Registration (RFC 7591), S256 PKCE, Protected Resource Metadata (RFC 9728), and Resource Indicators (RFC 8707). An app can also connect without registering, by using the HTTPS address of its published Client ID Metadata Document (CIMD) as its `client_id`, on any server whose metadata has `client_id_metadata_document_supported: true`.

### Discovery and protocol endpoints

- `GET /.well-known/oauth-authorization-server` — authorization server metadata (`issuer`, `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`).
- `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/mcp` — RFC 9728 metadata for full `/mcp` (`scopes_supported: ["read", "generate"]`).
- `GET /.well-known/oauth-protected-resource/mcp/readonly` — RFC 9728 metadata for `/mcp/readonly` (`scopes_supported: ["read"]`).
- `GET /.well-known/mcp/server-card.json`, `GET /.well-known/mcp.json`, `GET /.well-known/api-catalog` (RFC 9727 `application/linkset+json`), and `GET /.well-known/glama.json` (plus path-relative `GET /mcp/.well-known/glama.json` and `GET /mcp/readonly/.well-known/glama.json`) — zero-auth discovery manifests linking directly to OpenGen's MCP remotes, OAuth metadata, `/openapi.json`, and `/docs/mcp`.
- `POST /oauth/register` — public client registration (`1–10` redirect URIs; supports public HTTPS callbacks, RFC 8252 literal HTTP loopback `http://127.0.0.1` / `http://[::1]` with ephemeral positive ports, and exact `http://localhost:<port>/` callbacks). A registration that nobody approves can be removed after `14` days, when another app registers. If yours is gone, register again to connect.
- `GET /oauth/authorize` — browser authorization endpoint requiring `response_type=code` and `code_challenge_method=S256`. When a signed-in, single-workspace browser user reconnects a host-verified remote HTTPS CIMD client (`client_id` host matching its HTTPS redirect host, non-device) with an active, non-revoked grant matching the exact requested scopes and resource — and `prompt=consent` is not passed — OpenGen reuses that grant and redirects immediately with a fresh code (pass `prompt=consent` to force the consent screen; unconfirmed DCR clients, localhost callbacks, device flows, multi-workspace accounts, and scope changes always show consent). When the metadata has `authorization_response_iss_parameter_supported: true`, every answer to your redirect address carries `iss` (RFC 9207).
- `POST /oauth/device_authorization` — starts a sign-in that the person approves on another device (RFC 8628). Only the OpenGen command-line tool can use it.
- `POST /oauth/token` — exchanges `authorization_code` or rotates `refresh_token` (`1` hour access token TTL). Each successful refresh or eligible silent reconnect renews the grant for `30` days, up to the original `180`-day ceiling from approval; after that ceiling, or after `30` idle days without a refresh or reconnect, silent reconnect is refused and the user authorizes the client again. A `15`-second rotation grace window replays the same replacement token pair for concurrent or retried refresh calls while the new refresh token has not yet been used; once the grace window ends or the new refresh token is used, replaying an older refresh token revokes the entire grant family.
- `POST /oauth/revoke` — revokes an access or refresh token (grants can also be revoked individually in `/app/apps`).

### Connect without registering (CIMD)

Publish a JSON document about your app, and send its address as `client_id`:

```json
{
  "client_id": "https://app.example.com/oauth/client.json",
  "client_name": "Example App",
  "redirect_uris": ["https://app.example.com/callback"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

- `client_id` must be exactly the address of the document: public HTTPS, with a path and without a port or fragment.
- Serve it as `application/json` with status `200`, without a redirect, in at most `5` KB and within `5` seconds.
- Redirect addresses follow the same rules as for registration. `http://localhost/callback` without a port matches any port.
- OpenGen keeps a copy for as long as your `Cache-Control` allows, between `5` minutes and `24` hours. A change can take that long to apply.
- The approval page shows the host of your `client_id` as the app that asks for access, with `client_name` below it. If your redirect address is on another host, the page adds that OpenGen has not confirmed who runs the app.

### RFC 8707 audience isolation

OAuth tokens minted for `/mcp` (`resource`: {{ORIGIN}}/mcp) and tokens minted for `/mcp/readonly` (`resource`: {{ORIGIN}}/mcp/readonly) are strictly audience-isolated. Presenting a `/mcp/readonly` token to `/mcp` — or a `/mcp` token to `/mcp/readonly` — fails with `401` and a `WWW-Authenticate` challenge pointing to the matching `resource_metadata` URL.

## Workspace isolation, CSRF, and caching boundaries

- **Expected workspace guard**: On `GET /v1/balance`, callers can send `X-OpenGen-Expected-Workspace: <workspaceId>` to ensure the credential still resolves to the intended paying workspace; mismatches return `409 workspace_changed`.
- **CSRF protection**: Cookie-bearing (`og_session`) cross-origin mutations are rejected with `403 origin_denied`. Cookie-free Bearer/public cross-origin `POST` calls on `/mcp`, `/mcp/readonly`, and `/v1/pricing/estimate` are permitted via public CORS (`Access-Control-Allow-Origin: *`, never `Access-Control-Allow-Credentials: true`).
- **Private caching**: Every request carrying an `Authorization` header or `og_session` cookie — and every private endpoint under `/v1/generations*`, `/v1/assets*`, `/v1/balance`, `/v1/analytics`, `/mcp`, and `/mcp/readonly` — is served with `Cache-Control: no-store`.

## Related pages

- [MCP Server & Tools](/docs/mcp) — connect `/mcp` or zero-auth `/mcp/readonly`.
- [Agent Clients](/docs/clients) — client-specific OAuth setup for ChatGPT, Claude, Codex, Claude Code, Cursor, Grok Bot, Hermes Agent, Muse Code, and CLI.
- [Errors & Recovery](/docs/errors) — handle `401 unauthorized`, `403 insufficient_scope`, and `403 policy_denied`.
