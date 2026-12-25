# OpenGen OSS release gates

All user generations remain private to authorized workspace identities; public sharing/gallery/visibility controls are outside v1. SDK distribution, new SDKs, and framework adapters are deferred and are not release gates. Human/agent HTTP/MCP documentation and canonical executable examples are the adoption deliverable.

A source package being publishable is different from completing live provider or deployment qualification. Keep documentation, the README, and release notes truthful: fixture-backed tests do not establish live provider availability or hosted production verification.

## Reproducible local checks

```sh
npm ci
npm run format:check
npm run typecheck
npm run catalog:check
npm run docs:check
node scripts/build-onboarding.mjs --check
npm test
npm run test:sql
npm run build
npm run release:check
npm run scan:secrets
```

`release:check` verifies release documents, package versions/licenses, Open Core boundary hygiene, forbidden release paths, and high-confidence credential patterns. It is not a full secret scanner or a production-readiness assessment. `scan:secrets` requires Gitleaks and scans both complete Git history and a snapshot of the proposed source tree, including non-ignored untracked files. It redacts findings. Ignored `.env`, `.next`, account bindings, and local artifacts must never enter the source release.

`release:check` also works after extracting a source archive without `.git`. In that case its hygiene check walks the source files directly, skips installed dependencies, build caches, and test reports, and rejects symbolic links instead of following them. Private `.env` and credential files in the source tree still fail the check; only public example templates are allowed. Run it before generating private local configuration. This archive check does **not** inspect Git history. Run `scan:secrets` in the original repository before exporting the archive. When `.git` exists, a Git enumeration failure is an error, never a reason to fall back to an archive pass.

Git source selection rejects tracked local account bindings, private evidence, backup/database files, and generated bundles even if `.gitignore` would normally exclude them. Secret-scan staging also rejects file and parent symlinks before copying any linked bytes. Ignore rules alone do not protect a force-added file.

Use the official [Gitleaks 8.30.1 release](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1), verify its platform archive against the published checksum, and put the executable on PATH or set `GITLEAKS_BINARY` privately. CI installs that pinned version with a checksum check. The scanner allowlist in `.gitleaks.toml` holds only exact values that are not credentials: public environment-variable identifiers, one example profile name, and made-up values in tests. A made-up test value is allowed only in the test file that uses it. Never add a real key, a pattern that could match one, or a whole file or directory.

## Source, Open Core, and license gates

- [ ] OSS Core (`packages/*`, `apps/*`, `skills/`, `plugins/`, `examples/`, public `docs/`) contains zero imports from proprietary or internal modules and zero commercial billing/Stripe dependencies.
- [ ] Documented self-hosted paths work with normal operator-owned dependencies and configuration (`OPENGEN_EDITION=oss`, PostgreSQL, S3-compatible storage, operator credit funding or BYOK) with usable setup, deployment, upgrade, backup, restore, and secret-rotation documentation in `docs/`.
- [ ] Actual credentials, customer/private-generation data, and internal operational artifacts remain excluded.
- [ ] All source changes are reviewed and committed; no local secrets, account bindings, evidence, or build caches are tracked.
- [ ] Full Git history and proposed tree pass Gitleaks with findings reviewed without exposing values.
- [ ] All public package manifests agree on version (`0.1.6`) and Apache-2.0 project license (`LICENSE`); third-party obligations in [DEPENDENCIES.md](DEPENDENCIES.md) are reviewed.
- [ ] Public catalog facts have dated primary evidence; unknown regions, prices, and performance stay unknown.
- [ ] No treg implementation, assets, or catalog content copied. Original OpenGen branding and media rights are recorded.
- [ ] Clean-checkout `npm ci`, build, catalog, docs, onboarding, type, API, and SQL checks pass.
- [ ] Native PostgreSQL concurrency CI passes; PGlite is supplementary evidence.
- [ ] Desktop/phone browser checks and anonymous-generation rejection pass.
- [ ] Container build/start and disposable database dump/restore pass in CI or a Docker-capable host.
- [ ] Installation, upgrade, backup, restore, and secret rotation procedures are verified for the advertised deployment.
- [ ] GitHub repository ownership/name, security reporting, and branch/release settings are confirmed; CI results link to the exact release commit.

## Product and live-provider gates

- [ ] Every advertised executable route has dated, explicitly budgeted real smoke evidence. Fixtures never count as live verification.
- [ ] Initial provider/model coverage and regional audits are complete, with provider-specific capability/price evidence. Canonical schemas/discovery, named asset roles, and rejection of unsupported arguments agree across REST, MCP, CLI, and Playground on the exact release commit.
- [ ] Scoped authentication/workspaces/keys/grants, encrypted provider connections, Remote MCP OAuth 2.1/consent, local CLI/binding, and actual client/version authorization are verified for the advertised deployment.
- [ ] Private storage is required before generation admission; customer HTTP/MCP/event responses never expose raw provider output URLs. Delivery retry resumes existing work without repeated provider submission or settlement.
- [ ] Inputs/history/reuse/status and browser recovery enforce the owning workspace; no private content/credentials enter public sitemap, metadata, examples, public metrics, or unredacted telemetry.
- [ ] Human/agent HTTP/MCP examples validate against effective schemas and pass fixture-backed end-to-end walkthroughs without installing a new SDK.
- [ ] Saved regional routing policies/fallback constraints, C2PA verification, per-request Ed25519-signed outbound webhooks, and alerts are validated.

## Packaging after the gates pass

Create a clean tagged commit only after acceptance. `npm run release:archive -- /absolute/private/path/opengen-0.1.6.tar.gz` refuses dirty/untracked source and archives the committed tree with a SHA-256 sidecar. It does not create a GitHub release, push a tag, or publish npm packages. Scan/extract the archive and run the clean-install checks against that exact archive before publication. Release notes must state supported/executable routes, observed test dates, and known limitations without claiming planned features work.

For source-only packaging acceptance, use a clean, reviewed commit and a fresh private temporary directory. Record `git rev-parse HEAD HEAD^{tree}`, the lockfile SHA-256, `node --version`, `npm --version`, `node -p 'process.platform + " " + process.arch'`, and the Gitleaks version alongside the results. Run `release:check` and `scan:secrets` in the source repository first. Create two archives at distinct paths with the existing `release:archive` command, verify their SHA-256 sidecars, and compare their bytes with `cmp`.

List the archive before extraction: it must contain only the `opengen-0.1.6/` tree, regular source files/directories, licenses/notices, and public configuration templates. No `.git`, installed dependencies, private configuration, account bindings, customer media/receipts, database backups, or generated distribution artifacts belong in it. Extract into a new directory outside the checkout, run `npm ci` from the lockfile, then `release:check`, type/catalog checks, and `vitest run tests/release-packaging.test.ts --maxWorkers=1 --no-file-parallelism`. Run the production build once there if archive/build qualification is still needed.

`server.json` is the entry for the [official MCP registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=opengen). Its version must equal the package version, and the registry does not accept the same version twice, so publish it once for each release, after the matching version is live. Keep counts of routes, providers or models out of its description: directories copy it, and a published version cannot be edited.

The root repository is intentionally `private: true` for npm: the open-source release is a source repository/archive, not an accidental monorepo npm publication. Individual SDK publication and new SDK/framework packages are deferred; do not add them as prerequisites.
