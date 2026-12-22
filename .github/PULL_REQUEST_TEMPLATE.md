## Problem and resulting behavior

Describe the concrete trigger, change and user-visible result.

## Validation

List checks actually run and material limitations. Provider fixtures do not count as live smoke tests. Never include credentials or private inputs.

## Manual testing plan

Describe desktop/phone and agent/API steps relevant to the change, including failure/recovery behavior where applicable.

## Catalog, money or security impact

Record changed exact variants/regions, price/source evidence, admission/settlement behavior or authorization boundaries. Leave a brief "None" when irrelevant.

- [ ] **Managed billing always works:** Verified every added or modified executable REST API and MCP model, operation, resolution, and variable-input mode (edits, references, `sourceVideo`, `previousJobId`, `duration: "auto"`, masks, upscaling) supports `billing: "managed"` across `POST /v1/pricing/estimate`, `POST /v1/generations`, MCP `estimate_cost`/`generate`, and settlement with conservative upper-bound reservations and passing `npm run catalog:check` + `tests/managed-billing-coverage.test.ts` (no executable operation left BYOK-only; write "N/A — no execution/catalog/pricing changes" only when untouched)

## Docs, API & MCP consistency

If this PR touches REST routes, OpenAPI, MCP tools, CLI commands, `@media-router/catalog` models/operations, or model pages, confirm all of the following (or write "N/A — no public API, MCP, CLI, or catalog surface changes"):

- [ ] Updated single-source docs/guides in `packages/docs/content/` (including actionable top-of-page `agentPrompt` and live `@media-router/catalog` Supported Models links via `supportedOperation` where applicable)
- [ ] Kept per-model connect docs, agent instructions, 5-tab examples, and doc backlinks on `/[provider]/[series]` and `/[provider]/[series].md` single-sourced through `packages/docs/src/model-connect.ts` (zero duplicate hand-written prompts/snippets)
- [ ] Updated `docs/agent/SKILL.md` (and regenerated onboarding outputs), `/llms.txt` / `/docs/llms.txt` / `/llms-full.txt`, `README.md`, and affected `docs/*.md`
- [ ] Passed `node scripts/build-docs.mjs --check`, `node scripts/build-onboarding.mjs --check`, and `tests/docs-schema-conformance.test.ts`

## Assistant replies, prompts and pages

Confirm what applies (or write "N/A — no MCP reply, prompt or public page changes"). The rules are in `AGENTS.md`.

- [ ] Every new or changed MCP reply is bounded, keeps its data in `structuredContent` with only a short plain-text summary beside it, and passes `tests/mcp-reply-size.test.ts`. State the largest reply measured.
- [ ] Prompts and tool instructions reach the user's goal, offer $0 requests before asking for credit, and have a test for every second copy
- [ ] New public pages are in the sitemap, linked from another public page, open in `robots.txt` and dated only from their own content
