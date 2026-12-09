# OpenGen

OpenGen is an independent Apache-2.0 image, video, and audio API gateway. Do not copy treg code, branding, or catalog content; reference product patterns only and independently source all provider facts.

## Core invariants

- **Exact model & regional identity:** Exact variant identity and regional deployment IDs are fixed execution choices. Never merge derivatives by name or infer model availability from a provider's global region list. (`minimax/h3-max` is the confirmed shared variant for MiniMax H3 Max and fal H3 Max; `fal/h3-max` is a legacy alias. Do not infer equivalence for Turbo or other derivatives.)
- **Distinct location/scope/residency:** Endpoint location, inference scope, and data residency are distinct and may be unknown.
- **Honest catalog evidence:** Public catalog metadata must include dated primary sources and distinguish documented from live-verified support. Unknown prices and metrics are `null`, never zero, free, or 100%.
- **Idempotent execution & money safety:** Submit once, persist IDs, and resume. Unknown upstream acceptance must never trigger a blind paid retry. Cancellation does not establish refundability. Preserve money and tenant isolation transactionally; never put keys, private prompts, or customer media in public telemetry.
- **Managed billing across every executable API & MCP route:** Every active catalog route backed by an execution adapter MUST work with `billing: "managed"` across all supported REST API (`/v1/pricing/estimate`, `/v1/generations`) and MCP (`estimate_cost`, `generate`) operations, resolutions, and variable-input modes (edits, references, `sourceVideo`, `previousJobId`, `duration: "auto"`, masks, upscaling). Never ship an executable operation as BYOK-only or unquoted for managed billing: provide fixed tariffs in `route.rates` or explicit conservative upper-bound reservations in `boundedTokenEstimate` / `boundedManagedRouteQuote`, keep `publishedTariffQuote` exact so authoritative settlements are never over-floored, and verify via `npm run catalog:check` and `tests/managed-billing-coverage.test.ts`.
- **Shared contracts:** REST, MCP, CLI, and web share application rules (`packages/contracts`, `packages/catalog`, `packages/engine`). Keep provider adapters explicit; avoid generic expression engines and unrestricted URL proxies.
- **Private user generations:** All user generations are private to the owning workspace and authorized scopes. Customer outputs must use owned private media capabilities; raw provider output URLs are internal recovery data.

## Open Core dependency rule

- Dependency direction is strictly one-way: **`ee/` → Core (`packages/*`, `apps/*`), NEVER Core → `ee/` or `internal/`**.
- Public OSS Core files under `packages/`, `apps/`, `skills/`, `plugins/`, `examples/`, and `docs/` must never import `ee/`, `internal/`, `@opengen/ee-*`, or `stripe`.

## Validation commands

```sh
npm run format:check
npm run boundary:check
npm run typecheck
npm run catalog:check
npm run docs:check
npm test
npm run test:sql
npm run build
npm run release:check
```

Paid provider calls are never run from unit/browser tests and require an explicit bounded budget.
