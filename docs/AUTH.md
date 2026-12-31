# Authentication and workspace access

OpenGen supports workspace API keys, HttpOnly browser sessions, its own MCP OAuth authorization server and optional external identity-provider integration. The repository does not provision an identity provider. Real browser sign-in and hosted-client validation remain deployment release checks.

## API keys and browser sessions

`MR_API_TOKEN` is the privileged installation bootstrap token. Keep it in the operator's secret manager; do not share it as a customer credential or inject it into anonymous website proxy calls. Workspace API keys are generated once by `POST /v1/keys`, stored as hashes and revoked through `DELETE /v1/keys/{id}`. Use distinct scoped keys for each agent/application. Scopes include `read`, `generate`, `keys:write`, `policies:write`, `connections:write` and `webhooks:write`; the server is authoritative about supported scopes.

The browser exchanges a workspace key at `POST /v1/session` for an opaque HttpOnly session. Sessions use Secure cookies on HTTPS installations and expire after twelve hours. Revoking a key invalidates its dependent sessions. `DELETE /v1/session` signs out. The website does not persist the API key in local/session storage. Mutating browser requests must match the configured `OPENGEN_PUBLIC_URL` origin, so set that public origin to the actual website URL, including the local port during development.

Saved policies can restrict providers/deployments, endpoint/processing regions, fidelity, fallback and per-request cost. Requests may narrow these rules; a restricted key cannot create an unrestricted child key. Workspace provider connections are separate from OpenGen keys: they are encrypted with `MR_VAULT_KEY` and bound to one regional deployment. Set `billing: "byok"` explicitly to use an owned provider connection. Managed calls use operator-funded credentials exclusively; BYOK calls must never fall back to operator credentials.

## Optional browser OpenID Connect

Configure these server-only values:

```dotenv
OPENGEN_PUBLIC_URL=https://your-opengen.example
OIDC_ISSUER=https://your-identity-provider.example
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
MR_SESSION_SECRET=
```

Create a client with your chosen identity provider and register the exact redirect URL `https://your-opengen.example/auth/callback`. Supply a cryptographically random `MR_SESSION_SECRET` of at least 32 characters through secure configuration. The identity provider handles authentication and its own multi-factor/account policy. OpenGen's `/auth/login` uses discovery and authorization-code exchange with PKCE, state, nonce and ID-token validation through `openid-client`. The frontend `/auth/login` and `/auth/callback` handlers proxy to the configured gateway.

`GET /auth/login` uses discovery and authorization-code exchange with PKCE, state, nonce and ID-token validation through `openid-client`. In hosted/commercial editions with legal publication enabled, `/auth/login` also presents a server-rendered Terms/Privacy notice and bounded same-origin Continue before starting the OIDC flow; self-hosted OSS deployments use standard OIDC sign-in directly.

The verified issuer/subject identity maps to a private zero-credit workspace. Browser sign-in does not mint managed credit. In editions with multi-tenant teams enabled, a verified user can create an unfunded team workspace; administrators can invite identities that have already signed in to the installation, the recipient explicitly accepts and selects the workspace in the browser, admin/member roles clamp access on each request, and removal invalidates membership-backed keys/sessions. Invitation email delivery is not provided in OSS Core. Fixed-workspace API keys cannot switch a browser session into another workspace.

Normal browser sign-in lands on `/app#start`. A valid pending MCP consent request takes precedence and returns to its consent screen. Arbitrary return URLs are not accepted. The authenticated application has Start (`/app#start`), Activity (`/app#activity`), Workspaces (`/app#workspaces`, with `/app#team` kept as a compatible alias), Team members (`/app#members`), and Webhooks & alerts (`/app#webhooks`) views, with separate API-key and connected-app destinations. Existing `/dashboard` hashes remain compatible. `/start` remains the public sign-in/onboarding entry.

Browser login requires a running account backend with PostgreSQL (`DATABASE_URL`) as well as the OIDC configuration above. A catalog-only preview with `database: false` and `oidcEnabled: false` cannot sign in real accounts. Its login-unavailable message is intentional. Protocol tests and screenshots with synthetic sessions do not establish a configured hosted identity provider.

A separate public assistant/plugin directory submission has its own compatibility and review gates. Keep human login and connector authorization distinct, and validate any hosted arrangement against the target directory's current MCP requirements.

## Hosted MCP and browser authorization

Add `https://your-opengen.example/mcp` to a remote MCP client. Protected-resource metadata at `/.well-known/oauth-protected-resource/mcp` discovers OpenGen's authorization server at `/.well-known/oauth-authorization-server`. Public clients can register exact HTTPS callbacks, literal HTTP loopback callbacks or `http://localhost:<port>/<path>` callbacks with an explicit positive port through `/oauth/register`; registration, authorization, token and revocation requests have hourly limits kept in the database, for each caller address and for the whole installation. Assistants that connect from their maker's servers, such as Claude on the web, share a few addresses, so one address may make 250 of the installation's 500 registrations an hour. An app record that nobody approves within 14 days is removed when another app registers. A record with an approval, even one that has ended, or with a sign-in in progress is kept. An installation keeps up to 5,000 registered apps that nobody approved. An app can also connect without registering, as described in [Apps that publish a client document](#apps-that-publish-a-client-document).

OpenGen uses authorization code with S256 PKCE. `/oauth/authorize` opens a consent page showing the app, its callback origin, requested `read`/`generate` permissions and workspace (hiding the workspace selector when the account has only one workspace). When a signed-in, single-workspace browser user reconnects a host-verified remote HTTPS client document (`client_id` host matching its HTTPS redirect host, non-device) that already holds an active, non-revoked grant matching the exact requested scopes and resource — and `prompt=consent` is not sent — `/oauth/authorize` silently reuses that grant and redirects straight back to the client with a fresh code. Pass `prompt=consent` to always show the consent page. Unconfirmed DCR clients, localhost callbacks, device-code flows, multi-workspace accounts, and requests with changed scopes always show the consent page. Account sign-in uses the optional OpenID Connect configuration above, then returns to the same pending consent request (hosted editions may combine sign-in and consent on the login page for single-workspace users connecting host-verified remote clients). Account sign-in is offered only after that provider is configured. A self-hosted user can instead connect a workspace API key through the existing browser-session exchange. The installation bootstrap token cannot delegate OAuth access.

Consent never accepts an API bearer token as a substitute for the browser session. It requires the exact public website origin and checks accepted membership in the selected workspace. A fixed workspace-key session can authorize only that key's workspace and permissions. Generation permission authorizes billable requests subject to the workspace balance and existing routing, regional and budget restrictions; sign-in itself creates no credit.

The code is single-use and expires after five minutes. Tokens bind to the canonical `${OPENGEN_PUBLIC_URL}/mcp` resource, client and selected workspace. Access tokens last at most one hour. A grant ends thirty days after its last successful refresh or silent reconnect and, however often it is used or reconnected, 180 days after original approval; once past that 180-day ceiling (or after thirty idle days), silent reconnect is refused and the person approves the client again. Refresh rotates tokens; reuse of a consumed refresh token revokes the authorization family. Code reuse with the correct PKCE verifier also revokes its authorization. Only hashes of opaque authorization codes, access tokens and refresh tokens are stored in the database. Clients receive no upstream provider credentials or workspace API keys.

Each request and refresh rechecks the authority behind the grant. An account grant follows the accepted workspace membership independently of its short-lived browser sign-in key. Removing and later inviting that identity again does not revive the old grant. A key-backed grant follows the source key's current expiry, revocation, scopes and policy, intersected with the original consent restrictions so it cannot grow more permissive. A refused refresh never extends the grant. Administrative scopes are never delegated by this flow.

`POST /oauth/revoke` revokes a client's token family. `GET /v1/oauth/grants` lists visible app authorizations for the current workspace; `DELETE /v1/oauth/grants/{id}` revokes an authorization owned by that browser membership/source key or visible to a workspace key administrator. The protocol's registration, token and revocation endpoints accept public clients without client secrets. Token and revocation requests support standard URL-encoded forms. They do not use browser cookies for authority; consent remains a separate same-origin operation.

### Sign-in from another device

`opengen login --device` signs in on a machine without a browser, with the device authorization grant ([RFC 8628](https://datatracker.ietf.org/doc/html/rfc8628)). `POST /oauth/device_authorization` returns a secret device code for the tool and a short code for the person. The person opens `/device`, compares the code with the one in the terminal, presses Continue, and approves on the same consent page as every other app. For such a sign-in the consent page shows the code and the warning again, because a link can lead straight to it. The tool asks `/oauth/token` until there is an answer.

- **Who may start one.** Only an app registered the way OpenGen's own command-line tool registers: its name, no client secret, and `http://127.0.0.1` on `/callback` as its only callback. Client documents may not. Any program can register like this, so both pages ask the person to continue only if they ran the command themselves.
- **Codes.** Both work once and for 15 minutes. The device code is stored only as a hash. The short code has eight letters without vowels or digits; case, spaces and dashes do not matter. An approval in the last moments can still be collected for a minute.
- **Answers.** After the approval the browser goes to `/oauth/device?result=approved`, never to the callback, and no code for tokens appears in an address. Using a device code again revokes the connection it made. If the reply with the tokens is lost, the tool says so, and the person runs `opengen login` again.
- **Limits.** Each hour, one address may start 60 sign-ins, enter 30 codes and ask for a result 5,000 times. The whole installation may start 2,000 and enter 3,000 codes. These counts are separate from those for tokens, so waiting tools do not use up the limits that connected apps need.

### Native-client callback policy

[Claude Code](https://code.claude.com/docs/en/mcp#use-a-fixed-oauth-callback-port) documents `http://localhost:PORT/callback`; [Cursor](https://cursor.com/docs/mcp#static-redirect-url) documents `http://localhost:8787/callback` alongside its HTTPS web callback. OpenGen accepts those exact registered forms for compatibility. This is protocol-fixture coverage, not a claim that an actual client/version has passed deployed authentication.

[RFC 8252 §8.3](https://datatracker.ietf.org/doc/html/rfc8252#section-8.3) prefers IP literals because localhost resolution and listener binding can be misconfigured. OpenGen's own CLI keeps its literal `127.0.0.1` callback. Allowing exactly localhost trades that literal-address assurance for compatibility with the documented native clients; clients must still bind their listener to the local loopback interface. The gateway does not resolve or fetch callback addresses.

The localhost exception requires an explicit positive port and rejects aliases, subdomains, user information, fragments and OAuth response parameters. S256 PKCE, the canonical resource and complete registered URI binding remain mandatory. OpenGen preserves exact port/path/query matching for HTTPS and `localhost` callbacks, and follows [RFC 8252 §7.3](https://datatracker.ietf.org/doc/html/rfc8252#section-7.3) / [RFC 9700 §2.1](https://datatracker.ietf.org/doc/html/rfc9700#section-2.1) by permitting ephemeral positive ports (`1–65535`) on registered literal HTTP IP loopback callbacks (`http://127.0.0.1` and `http://[::1]`) when scheme, literal IP host, path and query match exactly. Token exchange still enforces exact string equality (including port) with the authorization request's `redirect_uri`. No wildcard is accepted. A `localhost` callback without a port is accepted only in a client document, where it stands for any port.

## Apps that publish a client document

An app can use the HTTPS address of a JSON document about itself as its `client_id` ([OAuth Client ID Metadata Documents](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)), and then never registers. OpenGen offers this with `client_id_metadata_document_supported: true` in its authorization-server metadata. Apps that register keep working as before.

**Reading the document.** The caller chooses the address, so OpenGen reads it through the same guard as other outside requests: HTTPS on port 443, only public addresses, a connection to exactly the address that was checked, and no redirects. It looks names up with requests that stop at the time limit, so a slow name server cannot hold up other work. The answer must be `200` with a JSON content type, in at most 5 KB and within 5 seconds in total. The address must have a path and be written in its normal form, without a port, user information or fragment, and cannot be on OpenGen's own host.

**Checking it.** Its `client_id` must be exactly the address it was read from. It must allow public clients (`none`), the `authorization_code` grant and the `code` response. Redirect addresses follow the rules for registered apps, with one addition: `http://localhost/<path>` without a port matches any port, because Claude Code and Codex publish it that way and listen on a new port each time. Addresses that OpenGen does not accept are left out, and a sign-in that asks for one fails.

**Keeping a copy.** The copy is used for as long as the site's `Cache-Control` allows, but for at least 5 minutes and at most 24 hours, or 1 hour if the site does not say. After that the next sign-in reads the document again. If the site gives no usable answer, or an hourly limit is reached, the last good copy serves for up to 24 more hours. If the document is gone (`404` or `410`) or no longer valid, new sign-ins fail at once, and the old copy does not come back. Existing connections do not depend on the document.

**Limits.** Reading a document counts towards its own hourly limit: 30 for each caller address and 500 for the installation. A sign-in that uses a stored copy does not count. The copy of an app that nobody approved can be removed about a day after it runs out, when another app registers or another document is read. Copies do not count towards the 5,000 registered apps.

**On the consent page.** The heading is the host of the `client_id`, which serves the document, and the name the app chose is below it. Some hosts, such as public file mirrors, serve files that anyone can publish. The page therefore says that OpenGen has not confirmed who runs the app unless the callback is on that same host. It says the same for every registered app. If the callback goes to a program on the person's own computer, the page says so: any program there can use a public app's `client_id`.

Every answer sent back to an app's callback carries `iss`, OpenGen's issuer ([RFC 9207](https://datatracker.ietf.org/doc/html/rfc9207)), which the metadata announces with `authorization_response_iss_parameter_supported: true`. ChatGPT uses one `client_id` for everyone only if a server does this.

The API server must be able to reach the app's site directly. An app that sees the offer does not register instead, so if your network blocks those requests, set `OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED=false`. Apps then register, and an app that connected with a document has to connect again at its next sign-in.

[Claude](https://claude.com/docs/connectors/building/authentication), [ChatGPT](https://developers.openai.com/apps-sdk/build/auth), [Codex](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) and [VS Code](https://code.visualstudio.com/api/extension-guides/ai/mcp) document this method. Their published documents of 2026-12-22 are test fixtures here. That is not a claim that each app has completed a sign-in against a deployed OpenGen this way.

## Local CLI browser sign-in

The CLI's browser-login helper registers a literal `127.0.0.1` callback on a random available port, generates a fresh state and PKCE verifier, and opens the same hosted consent flow. It validates the callback state before exchanging the code. Login, status and logout outputs contain connection metadata rather than tokens. The private token profile defaults to `$XDG_CONFIG_HOME/opengen/auth.json`, or `~/.config/opengen/auth.json` when that variable is unset. On POSIX systems the profile must be a regular private `0600` file; symlink and publicly readable profiles are refused. Keep this directory out of source control and backups intended for sharing.

Refresh uses an exclusive profile lock to avoid parallel reuse of a rotating refresh token. Logout revokes server authorization before deleting the profile; a failed revoke retains it so logout can be retried. If a command is stopped and leaves an `auth.json.lock` file, the next command that renews or saves the login removes the file once it is 30 seconds old. Versions before 0.1.6 do not: there, make sure that no OpenGen process uses the profile, and remove the file yourself. If a refresh response is lost or a grant expires, sign in again; do not weaken token-reuse checks to recover a session.

## Optional external OAuth resource access

For a remote MCP client using an external authorization server, configure:

```dotenv
OIDC_ISSUER=https://your-identity-provider.example
OIDC_JWKS_URI=https://your-identity-provider.example/.well-known/jwks.json
OIDC_API_AUDIENCE=https://your-opengen.example/mcp
```

These identifiers are public configuration, not client secrets. Their URLs must use HTTPS. This is a separate resource-token integration for deployments that already issue external access tokens; OpenGen's own client onboarding above remains the advertised authorization flow. Register/configure the resource audience with that issuer and arrange for its access tokens to carry `read` and/or `generate` scopes. The gateway verifies issuer, audience, signature, required subject/issue/expiry claims and supported signing algorithms. External resource tokens default to recognized `read`/`generate` scopes. Administrative OAuth scopes require explicit deployment opt-in through `OIDC_ALLOWED_SCOPES` and an issuer grant of the same scope; merely requesting a scope does not grant it. An account-identified token with the deliberately enabled `members:write` grant can create an unfunded team. Fixed workspace keys cannot create or switch workspaces. Ordinary workspace administration uses a browser session or a suitably scoped OpenGen key.

MCP authentication failures advertise protected-resource metadata. Availability of metadata does not establish that a specific client's discovery/registration flow has passed live testing. Validate the exact audience/scope policy with each client and deployment; do not turn off audience or signature checks to make it work. The local protocol tests cover registration, payer-workspace consent, redirect/resource/PKCE binding, hashed tokens, revocation and replay checks; they do not certify a live third-party connector or identity-provider deployment.

## Funding and operator boundaries

Self-hosting does not require a payment processor. An installation operator can create a workspace through `POST /v1/workspaces` and fund an existing workspace through `POST /v1/workspaces/{id}/credits`:

```json
{ "amountMicros": 1000000, "reference": "unique-operator-funding-reference" }
```

Only the installation operator may fund balances. Persist and reuse the same reference for a retry; changing the amount under an existing reference is a conflict and cannot credit twice. This records accounting credit, not a card payment, receipt or upstream charge. Never expose this operator operation to anonymous visitors or browser code. New browser identities have zero credit until explicitly funded, or can configure their own provider account for BYOK.

In hosted/commercial editions with pending email credits enabled, the installation operator may pre-deposit credit before a user's first OIDC sign-in using explicit `Authorization: Bearer <MR_API_TOKEN>` authority on `POST /v1/operator/pending-email-credits` (`{ "email", "amountMicros", "reference", "issuer"?, "note"? }`), `GET /v1/operator/pending-email-credits` and `DELETE /v1/operator/pending-email-credits/{id}` (unclaimed rows only). When the user signs in through `/auth/callback`, OpenGen claims matching unclaimed rows atomically into their verified personal workspace only after `openid-client` validates the signed ID token, matching `issuer` and strict boolean `email_verified === true`, using `creditWorkspaceInTransaction` under workspace-first locking. Unverified email claims never claim pending credits, and `mr_ledger` records a noncash `pending-email-credit:<id>` reference without raw email PII.

Before exposing managed generation, verify TLS, proxy forwarding, cookie origin, workspace isolation, key revocation, policy narrowing, external token validation and Vercel-to-GCP identity on the exact deployment. Keep secrets and `MR_VAULT_KEY` outside source and frontend builds; preserve the vault key separately from database backups for restoration and rotation.

## MCP tools and HTTP transports

Streamable HTTP MCP exposes 26 core tools on `/mcp` (`find_models`, `get_model`, `estimate_cost`, `search_docs`, `balance`, `analytics`, `job_get`, `job_preview`, `jobs_list`, `assets_list`, `media_task_get`, `world_session_get`, `world_session_list`, `generate`, `job_cancel`, `purge_job_outputs`, `upload_asset`, `upload_attachment`, `delete_asset`, `inspect_video`, `prepare_video_clip`, `render_composition`, `diff_video`, `check_blender_script`, `world_session_create`, `world_session_end`) and read-only tools on `/mcp/readonly` (advertising only the 4 public zero-auth discovery tools `find_models`, `get_model`, `estimate_cost`, `search_docs` plus public resources when unauthenticated, revealing all 13 read-only tools when authenticated with `read` scope, and returning HTTP `401` with RFC 9728 `WWW-Authenticate` metadata or HTTP `403` `insufficient_scope` if an unauthenticated or under-scoped caller directly invokes a workspace-private read tool), with no generic `call` escape hatch. A gateway can add its own tools to `/mcp`, so `tools/list` is the full list. Every authenticated tool invokes the shared native HTTP handler, preserving workspace scope and policy checks. Workspace administration (keys, policies, encrypted provider connections, team membership, alerts), browser cookie creation/workspace switching, OIDC redirects, OAuth metadata, ledger CSV export, and installation-operator reconciliation remain HTTP endpoints outside MCP (see `/openapi.json` for the public 39-endpoint API schema across 8 tags).
