# Self-hosting and deployment

OpenGen's public OSS Core can run as a self-hosted catalog, API gateway, worker, and web console using Node.js 22.12+, PostgreSQL, and S3-compatible private object storage. Public catalog pages and `/v1/models/schema` discovery render without provider credentials; durable generation requires PostgreSQL, gateway authorization, private object storage, and configured provider credentials.

## Topology

1. **Web frontend (`apps/web`):** Server-rendered catalog, company/series pages, `/docs/**` (including `/docs/api`, `/docs/clients`, and `/docs/guides/<operation>`), `.md` twins and `/llms.txt`, `/playground`, and self-hosted workspace console. Proxies registered `/v1/*`, `/mcp`, `/mcp/readonly`, `/openapi.json`, `/skill.md`, `/.well-known/webhook-jwks.json`, and OAuth metadata requests to `MEDIA_ROUTER_API_URL`. Never receives provider keys, database credentials, or `MR_API_TOKEN`.
2. **API server (`apps/server`):** Fastify HTTP + Streamable HTTP MCP gateway (`/mcp` and zero-auth `/mcp/readonly`), Remote MCP OAuth 2.1 authorization server (`/oauth/*`, `/.well-known/*`), API keys, browser sessions, optional single-OIDC sign-in, and job admission/status endpoints.
3. **Worker (`apps/server` worker entrypoint):** Polls queued jobs, executes provider requests, stages/archives owned outputs to private S3-compatible storage, and delivers Ed25519-signed per-request outbound webhooks. Runs separately from API-only session, OIDC, and bootstrap tokens.
4. **PostgreSQL:** Durable storage for jobs, attempts, leases, workspace ledger, API keys, OAuth grants, encrypted BYOK connections, policies, webhooks, and alerts. Schema initialization runs idempotently under an advisory lock on `Engine.initialize()`.
5. **Private S3-compatible storage:** Stores workspace-owned uploads (`inputs/...`) and archived outputs (`outputs/...`). Disable public listing/access; configure CORS only for your `OPENGEN_PUBLIC_URL` origin if direct browser uploads are used.

## Container deployment

Use Docker Compose (`deploy/compose.yaml`) or build the `server` and `web` stages from [`Dockerfile`](../Dockerfile) (`OPENGEN_EDITION=oss`):

```sh
npm ci
npm run setup:local
docker compose --env-file .env -f deploy/compose.yaml config --quiet
docker compose --env-file .env -f deploy/compose.yaml up --build --detach --wait
node scripts/wait-http.mjs http://127.0.0.1:4310/health http://127.0.0.1:4320
node scripts/container-smoke.mjs
```

`deploy/compose.yaml` binds PostgreSQL, API, worker, and web on loopback ports (`127.0.0.1:4310` for API, `127.0.0.1:4320` for web). When deploying on a public host, place web (and any external `/v1` / `/mcp` endpoints) behind a TLS-terminating reverse proxy and set `OPENGEN_PUBLIC_URL` to the exact canonical HTTPS origin (no trailing slash, path, or query).

## Required configuration and secret boundaries

| Variable                                              | Process          | Purpose                                                                                                                                                                          |
| ----------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPENGEN_PUBLIC_URL`                                  | Web, API, Worker | Canonical public site origin (`https://your-opengen.example`), used for OAuth issuer, cookie origin checks, and canonical links (`MEDIA_ROUTER_PUBLIC_URL` is a legacy alias).   |
| `MEDIA_ROUTER_API_URL`                                | Web              | Internal/backend URL of the API server (`http://127.0.0.1:4310` locally or internal service origin). Server-only; never use `NEXT_PUBLIC_`.                                      |
| `DATABASE_URL`                                        | API, Worker      | PostgreSQL connection string.                                                                                                                                                    |
| `MR_API_TOKEN`                                        | API only         | Privileged installation bootstrap/operator token (`POST /v1/workspaces`, `POST /v1/workspaces/{id}/credits`, reconciliation). Never expose to browsers or anonymous proxy paths. |
| `MR_VAULT_KEY`                                        | API, Worker      | 32-byte hex key encrypting workspace BYOK provider connections in PostgreSQL. Back up separately from DB dumps.                                                                  |
| `MR_SESSION_SECRET`                                   | API only         | At least 32 random characters for signing HttpOnly browser sessions.                                                                                                             |
| `MR_STORAGE_*` / `S3_*`                               | API, Worker      | Private S3-compatible bucket, endpoint, region, and scoped HMAC/IAM credentials.                                                                                                 |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | API only         | Optional external OpenID Connect provider; register `${OPENGEN_PUBLIC_URL}/auth/callback` as the redirect URI.                                                                   |
| `OPENGEN_WEBHOOK_SIGNING_KEYS_JSON`                   | API, Worker      | Optional multi-key Ed25519 JWK array for signing per-request webhooks and serving `/.well-known/webhook-jwks.json`.                                                              |
| `METRICS_ORIGIN_REGION`                               | Worker           | Actual worker deployment region label so observed latency metrics remain attributable.                                                                                           |
| `OPENGEN_PROVIDER_EXECUTION_ENABLED`                  | API, Worker      | Optional non-secret boolean (`true` by default; `false` pauses new provider dispatch while retaining existing jobs and ledger holds).                                            |
| `OPENGEN_EXECUTION_SCOPE`                             | API, Worker      | Defaults to `unrestricted`.                                                                                                                                                      |

Provider credentials (`OPENAI_API_KEY`, `FAL_KEY`, `FAL_BILLING_KEY`, `ALIBABA_*`, `BYTEDANCE_*`, `KLING_*`, `BFL_API_KEY`, `MINIMAX_API_KEY`, `GOOGLE_API_KEY`, `XAI_API_KEY`, `ELEVENLABS_API_KEY`, `ATLASCLOUD_API_KEY`, `META_API_KEY`, `PIKA_API_KEY`, `REPLICATE_API_TOKEN`, `RUNWAYML_API_SECRET`) stay server-side on API/worker only. Endpoint region, processing scope, and data residency are independent; set only credentials for the exact regional endpoints you intend to operate.

## Updating and rollbacks

1. Pin the Git commit or immutable container digest before deploying.
2. Stop new admissions and wait for active worker polling turns to finish, then take and verify a PostgreSQL backup per [OPERATIONS.md](OPERATIONS.md#backup-and-restore).
3. Rebuild and roll out the new `api`, `worker`, and `web` images (`docker compose --env-file .env -f deploy/compose.yaml up --build --detach --wait`).
4. Start the API before resuming worker execution and verify `/health` and `/openapi.json`. Do not roll back application code past an applied SQL migration without restoring the matching pre-migration database backup.
