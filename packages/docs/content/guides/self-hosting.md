---
slug: self-hosting
path: /docs/guides/self-hosting
section: guides
order: 12
title: Self-Host with Docker Compose & PostgreSQL | OpenGen
h1: Self-host OpenGen with Docker Compose and PostgreSQL
description: Deploy Apache-2.0 OpenGen with Docker Compose, PostgreSQL 17, private S3/R2 storage, AES-256-GCM vault encryption, OIDC auth, and Ed25519 webhooks.
summary: OpenGen Core is Apache-2.0 open source and self-hosts with three Node.js 22 processes (web, api, and worker), PostgreSQL 17 with automatic transactional migrations, and private S3 or R2 object storage—with no Redis or Kubernetes required. Configure AES-256-GCM provider vault encryption, standard OIDC sign-in, operator workspace credits or BYOK, and Ed25519 webhook signing keys.
agentPrompt: |
  Help me self-host Apache-2.0 OpenGen using Docker Compose (local or single-host):
  1. Walk me through bootstrapping a 0600 .env file via npm run setup:local and launching PostgreSQL 17, api (:4310), worker, and web (:4320) with deploy/compose.yaml.
  2. Verify GET /health reports database readiness and public catalog pages render with zero provider credentials.
  3. Guide me through configuring private S3/R2 storage (S3_BUCKET, S3_ENDPOINT, S3_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY), 32-byte hex MR_VAULT_KEY, standard OIDC auth, operator workspace credits or BYOK, and Ed25519 OPENGEN_WEBHOOK_SIGNING_KEYS_JSON.
  4. Keep web isolated from database, storage HMAC, and provider credentials; grant API and worker only the exact secrets each process needs.
keywords:
  - self-host OpenGen
  - self-hosting
  - own server
  - open source
  - Docker Compose
  - PostgreSQL 17
  - S3 R2
  - OIDC
  - BYOK
  - database
schemaType: HowTo
reviewedAt: 2026-12-22
mcpTopic: quickstart
---

Run OpenGen on your own server as an open-source alternative to calling [fal.ai](https://fal.ai) or [Replicate](https://replicate.com) directly. It sends jobs to the providers whose keys you add and does not run models itself.

OpenGen Core is Apache-2.0 open source and self-hosts cleanly with three Node.js 22 processes (`web`, `api`, and `worker`), PostgreSQL 17, and an S3-compatible private bucket. No Redis, Kafka, Temporal, or Kubernetes cluster is required—PostgreSQL handles durable job queues, transactional reservations, ledger accounting, and webhook outbox retries.

> [!NOTE]
> **OSS Core vs. Hosted Commercial Edition:** The public Apache-2.0 repository builds and runs in `OPENGEN_EDITION=oss` mode (catalog, Playground, side-by-side comparisons, `/docs/**`, REST + Streamable HTTP `/mcp` and `/mcp/readonly`, OAuth 2.1, standard OIDC sign-in, BYOK vault, micro-USD operator credits, Ed25519 webhooks, and private S3/R2 delivery). Hosted [opengen.dev](https://opengen.dev) commercial billing (`/billing`, Stripe), multi-tenant team RBAC, GitHub OAuth / Email OTP, hosted legal publication, and managed Cloud Run / Vercel WIF deployment automation (`ee/infra/`) live exclusively in the private OpenGen Cloud edition (`OPENGEN_EDITION=ee`).

## Architecture and multi-stage `Dockerfile`

The root `Dockerfile` builds two production targets from one TypeScript monorepo (`node:22-bookworm-slim`, running as non-root `USER node`, defaulting to `OPENGEN_EDITION=oss`):

| Target            | Port   | Command                   | Responsibilities & secret boundary                                                                                                                                                                                                                                |
| ----------------- | ------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web`             | `4320` | Next.js production server | Public catalog/docs/SEO UI + authenticated Playground/Workspace BFF proxy. Receives **zero** provider keys, DB credentials, or storage HMAC keys.                                                                                                                 |
| `server` (API)    | `4310` | `npm run dev:api`         | Fastify REST + Streamable HTTP `/mcp` & `/mcp/readonly`, OAuth 2.1 + standard OIDC auth, `/.well-known/webhook-jwks.json`, `/media/:token` capability serving.                                                                                                    |
| `server` (Worker) | none   | `npm run worker`          | Continuous background poll loop executing provider adapters, archiving outputs to private S3, dispatching Ed25519 webhooks, and running bounded asset cleanup. Includes `/usr/bin/ffmpeg` and `/usr/bin/ffprobe`. Isolated from API-only session and IdP secrets. |

## 1. Quick start with Docker Compose and PostgreSQL 17

Generate private local cryptographic material (`POSTGRES_PASSWORD`, `MR_API_TOKEN`, `MR_VAULT_KEY`, and `MR_SESSION_SECRET`) with `0600` file permissions, then launch the full four-service stack (`db`, `api`, `worker`, `web`):

```bash
git clone https://github.com/atomstobits/opengen.git
cd opengen

# Generates private 0600 .env without printing secrets (fails safely if .env already exists)
npm run setup:local

# Build and start PostgreSQL 17, API (:4310), worker, and web (:4320)
docker compose --env-file .env -f deploy/compose.yaml up --build --detach --wait

# Verify API health and public catalog availability (zero provider keys needed)
curl --fail-with-body http://127.0.0.1:4310/health
curl --fail-with-body http://127.0.0.1:4320/v1/models
```

### Automatic PostgreSQL 17 migrations

`deploy/compose.yaml` runs `postgres:17-bookworm`. On startup, `engine.initialize()` acquires a PostgreSQL transaction advisory lock (`pg_advisory_xact_lock(hashtext('media-router-schema'))`), applies the OSS Core migration stream from `packages/engine/migrations/` (through `047.sql`, excluding commercial billing/terms tables), and records each migration's SHA-256 checksum in `mr_migrations`.

> [!WARNING]
> Historical migrations are immutable. Never edit an already-applied `.sql` file—checksum mismatches fail startup intentionally. Before upgrading a production database with new migrations, take a verified PostgreSQL backup and quiesce admissions and workers first.

## 2. Configure private S3 / Cloudflare R2 / GCS HMAC storage

Private uploaded inputs (`inputs/<workspace>/...`) and archived generation outputs (`outputs/<jobId>/...`) require a **private** S3-compatible bucket (AWS S3, Cloudflare R2, or Google Cloud Storage S3-interoperability HMAC). Never expose storage credentials to `web` or `NEXT_PUBLIC_*` variables.

```dotenv
# Shared by API and worker only (never web)
S3_BUCKET=your-private-opengen-bucket
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
AWS_ACCESS_KEY_ID=your-restricted-access-key
AWS_SECRET_ACCESS_KEY=your-restricted-secret-key

# Ready-input lifetime in milliseconds (604800000 = 7 days; blank disables automatic expiry)
MR_INPUT_RETENTION_MS=604800000
```

Storage requirements:

- **Private ACL / block public access:** every customer input and output stays private; `api` serves temporary first-party `/media/v1.<payload>.<hmac>.<ext>` capability links signed with `OPENGEN_MEDIA_SIGNING_SECRET` (or domain-separated `MR_SESSION_SECRET`, >= 32 characters), valid for 24 hours by default (configurable via `OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS`, 60–604800 seconds) and immediately revoked on output purge.
- **Bucket CORS for presigned browser PUTs:** allow `PUT` from your `OPENGEN_PUBLIC_URL` origin with headers `Content-Type`, `If-None-Match` (S3/R2), and `x-goog-if-generation-match` (GCS).
- **No age-only bucket lifecycle deletion on `inputs/`:** OpenGen pins accepted generation inputs in PostgreSQL and performs bounded cleanup in the worker only once pins and active write leases clear.

## 3. Encrypted provider vault, BYOK, and operator credits

Workspace BYOK provider connections are encrypted at rest with **AES-256-GCM** using `MR_VAULT_KEY` (must be a 64-character / 32-byte hex secret; keep an offline backup separate from database backups).

For operator-managed routes (`billing: "managed"`), configure only the exact provider keys you intend to serve on **both** `api` and `worker`:

```dotenv
MR_VAULT_KEY=<64-hex-char-32-byte-secret>
OPENGEN_EXECUTION_SCOPE=unrestricted
OPENGEN_PROVIDER_EXECUTION_ENABLED=true
METRICS_ORIGIN_REGION=us-central1

# Optional managed provider credentials (add only what you activate)
OPENAI_API_KEY=
BFL_API_KEY=
KLING_API_KEY=
BYTEPLUS_API_KEY=
# BytePlus Voice Seed TTS 3.0 keys are region-specific (bind only activated regions):
BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY=
BYTEPLUS_VOICE_EU_WEST_API_KEY=
ELEVENLABS_API_KEY=
ATLASCLOUD_API_KEY=
META_API_KEY=
FAL_KEY=
FAL_BILLING_KEY=
GOOGLE_API_KEY=
XAI_API_KEY=
MINIMAX_API_KEY=
REPLICATE_API_TOKEN=
RUNWAYML_API_SECRET=
PIKA_API_KEY=

# Alibaba Model Studio credentials are bound per exact region:
# ALIBABA_AP_SOUTHEAST_1_API_KEY / ALIBABA_AP_SOUTHEAST_1_ENDPOINT, etc.
ALIBABA_AP_SOUTHEAST_1_API_KEY=
ALIBABA_AP_SOUTHEAST_1_ENDPOINT=
```

Self-hosting does **not** require Stripe. Use the operator bootstrap token `MR_API_TOKEN` (`Authorization: Bearer $MR_API_TOKEN`) to create workspaces (`POST /v1/workspaces`) and grant accounting credit (`POST /v1/workspaces/{id}/credits` with `{ "amountMicros": 5000000, "reference": "unique-funding-ref" }`, or set `MR_INITIAL_BALANCE_MICROS` for the bootstrap workspace), or let users connect their own encrypted provider keys in `/app/providers` for `billing: "byok"`.

## 4. Configure authentication (standard OIDC and Remote MCP OAuth 2.1)

All identity and session secrets belong on the **API process only** (never the worker or `web` frontend). Set `OPENGEN_PUBLIC_URL` to your exact public HTTPS origin (no trailing slash) on both `api` and `web`.

```dotenv
OPENGEN_PUBLIC_URL=https://opengen.example.com
MR_SESSION_SECRET=<at-least-32-random-characters>

# Standard OpenID Connect (Google, Okta, Auth0, Keycloak, Authentik, etc.)
# Register callback URL: https://opengen.example.com/auth/callback
OIDC_ISSUER=https://accounts.google.com
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
OPENGEN_OIDC_DISPLAY_NAME=Google

# Reverse-proxy client-IP attribution (API + web shared >=32 char HMAC secret).
# Without it, all sign-ins and assistant connections share the hourly limits of one address.
OPENGEN_PROXY_CLIENT_SECRET=<at-least-32-random-characters>
# Optional comma-separated ingress IP/CIDR allowlist for Fastify trustProxy (never "true" or /0)
OPENGEN_TRUSTED_PROXIES=
# Optional single header overwritten by your reverse proxy / CDN (set on web)
OPENGEN_TRUSTED_CLIENT_IP_HEADER=
# Assistants such as Claude can sign in with a document they publish, which `api` reads over HTTPS.
# Set to false if `api` cannot reach other sites directly. They then register instead.
OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED=true
```

Register `${OPENGEN_PUBLIC_URL}/auth/callback` with your OIDC provider. OpenGen Core includes the built-in Remote MCP OAuth 2.1 authorization server (`/oauth/*`, `/.well-known/*`) for connecting remote AI assistants and `@opengen-dev/cli`. For external OAuth resource tokens on `/mcp`, optionally set `OIDC_JWKS_URI`, `OIDC_API_AUDIENCE=https://opengen.example.com/mcp`, and `OIDC_ALLOWED_SCOPES="read generate"`.

## 5. Configure Ed25519 webhook signing keys (`OPENGEN_WEBHOOK_SIGNING_KEYS_JSON`)

Both `api` (serving public JWKs at `GET /.well-known/webhook-jwks.json`) and `worker` (signing outbound webhook deliveries) load Ed25519 keys from `OPENGEN_WEBHOOK_SIGNING_KEYS_JSON` (multi-key rotation array) or single-key `OPENGEN_WEBHOOK_SIGNING_PRIVATE_KEY_PEM` / `OPENGEN_WEBHOOK_SIGNING_KEY_JWK`.

Generate a fresh Ed25519 key entry locally with Node.js 22:

```bash
node -e '
  const { generateKeyPairSync } = require("node:crypto");
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  console.log(JSON.stringify([{ kid: "og_whk_2026_12", active: true, ...jwk }]));
'
```

To rotate keys with zero downtime, roll out in two phases so recipients never see a signature signed with an unpublished `kid`:

1. **Publish the new public key on `api` first**: add the new key's **public-only** JWK (`kty`, `crv`, `kid`, `x` — without `d` or `"active": true`) alongside the existing active key in `OPENGEN_WEBHOOK_SIGNING_KEYS_JSON` on `api`, roll out `api`, and allow recipient JWKS caches to refresh.
2. **Activate the new private key on `worker` (and `api`)**: switch `"active": true` to the new key (with `d`) while keeping the retired key's **public-only** JWK in the array during your grace window, then remove the retired key after the grace window completes:

```json
[
  {
    "kid": "og_whk_2027_01",
    "active": true,
    "kty": "OKP",
    "crv": "Ed25519",
    "x": "<new-x>",
    "d": "<new-d>"
  },
  { "kid": "og_whk_2026_12", "kty": "OKP", "crv": "Ed25519", "x": "<previous-x>" }
]
```

Verify that `GET https://opengen.example.com/.well-known/webhook-jwks.json` returns **only** public keys (`kty: "OKP"`, `crv: "Ed25519"`, `alg: "EdDSA"`, `use: "sig"`, `kid`, `x`) and never exposes `d`.

## 6. Production deployment topology and secret boundaries

When deploying OpenGen Core behind your own reverse proxy or container orchestrator (Docker host, Fly.io, Railway, ECS, Cloud Run, or Kubernetes):

1. **Keep `api` behind a private network or authenticated ingress:** point `web` at your internal API origin via `MEDIA_ROUTER_API_URL`, and configure `OPENGEN_PROXY_CLIENT_SECRET` (shared between `web` and `api`) so rate limiting attributes real client IPs accurately.
2. **Isolate `web` from backend secrets:** pass `OPENGEN_PUBLIC_URL`, `MEDIA_ROUTER_API_URL`, and optional `OPENGEN_PROXY_CLIENT_SECRET` / `OPENGEN_TRUSTED_CLIENT_IP_HEADER` to `web`. Never place database URLs, `MR_VAULT_KEY`, `MR_SESSION_SECRET`, `MR_API_TOKEN`, provider keys, or storage HMAC keys on `web`.
3. **Isolate `worker` from session and IdP secrets:** run `npm run worker` with only `DATABASE_URL`, private S3/R2 storage credentials, `MR_VAULT_KEY`, configured managed provider keys, and webhook signing keys—never `MR_API_TOKEN`, `MR_SESSION_SECRET`, or OIDC client secrets.
4. **Build reproducible container images:** build the `web` and `server` stages of the root `Dockerfile` (`docker build --target web` and `docker build --target server`), verify `GET /health` returns `{ "status": "ok", "database": true }`, and test PostgreSQL backup/restore before opening traffic.

## Next steps

- Wire up inbound webhook verification in your app with [Next.js Webhook Verification](/docs/guides/webhooks-nextjs).
- Connect local coding agents or hosted assistants to your self-hosted `/mcp` endpoint in [Client Setup](/docs/clients) and [Authentication](/docs/authentication).
