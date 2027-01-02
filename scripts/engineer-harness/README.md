# Engineer Harness

Coordinates the Codex review, CI gate, repair prompt, and GitHub Auto-Merge loop for OpenGen pull requests, hardened for public open-source operation.

## What it does

- Evaluates pull request readiness across `.github/workflows/check.yml` (`Isolated C2PA integration / provenance`, `verify`, `secrets`, `containers`), inline review threads, and `@codex` review receipts/findings (`P0`–`P3`).
- Requests `@codex review current head <sha>` automatically once per non-draft head via `.github/workflows/codex-auto-review.yml` **only** for same-repository branches authored by `admin`/`write` collaborators (preventing external fork PRs from consuming Codex review quota).
- Forces `human-approval-required` on any fork PR or non-collaborator PR even when `ENGINEER_HARNESS_MERGE_POLICY=auto-merge`, so external code never auto-merges without a current human collaborator `APPROVED` review on the exact current `headSha` (reduced to each reviewer's latest effective review decision). Fork review events synchronize via `.github/workflows/engineer-harness-fork-review.yml` -> `workflow_run` so default-branch write tokens remain isolated from fork code.
- Accepts harness machine-state comments (`<!-- engineer-harness-state:start -->`) exclusively from `github-actions[bot]`, and requires Codex clean issue-comment receipts to include a matching `**Reviewed commit:**` SHA and follow a collaborator/workflow review request (matching both bare and `[bot]`-suffixed actor logins).
- Publishes `engineer-harness/ready` as a commit status, never as a check run (GitHub ignores a check run made with `GITHUB_TOKEN` once a newer run of the workflow it landed on exists, which left drafts marked ready blocked), mutates only harness-owned `agent:*` labels, and lands `ready-merge` pull requests targeting `main` via squash merge (`mergePullRequest`) when immediately mergeable or GitHub Auto-Merge (`enablePullRequestAutoMerge`) when ruleset checks are still settling, always pinned to `expectedHeadOid`. Stacked PRs (`baseRefName !== "main"`) keep `engineer-harness/ready` green with a retarget notice and automatically synchronize when retargeted (`pull_request_target: edited` on base changes).
- Synchronizes PR state, squash/auto-merge landing, and `BEHIND` branch reconciliation inside a **single** globally serialized job (`concurrency: engineer-harness-sync`, `cancel-in-progress: false`) running `node scripts/engineer-harness/dist/cli.js sync-all` from a sparse default-branch checkout with a cached compiled bundle (`dist/` + pruned production `zod`). Because every run holds the same repository-wide lock, `sync`, fresh-snapshot `merge` (`deferBehindRefresh: true`), and `reconcile-main` never race on `updatePullRequestBranch`, and no second runner is spawned for behind-branch refreshes. When a burst causes GitHub to supersede a queued run (or a prior run fails), the next run detects unprocessed runs via `actions: read` and automatically widens its sweep to cover all affected open PRs and behind-branch reconciliation.
- Filters noisy/bot triggers at job `if:` level before acquiring the concurrency lock: skips draft PR lifecycle events (except `converted_to_draft` on `main`), merged `closed` events (covered by `push` on `main`), cancelled/skipped `workflow_run` completions, non-Codex bot comments/edits, automated `<!-- codex-auto-review:` request comments already covered by `pull_request_target`, and bot inline review comments. Skips `PATCH` when the harness state comment is unchanged and only calls `ensureHarnessLabels()` when adding a missing agent label.
- Refreshes `BEHIND` same-repository pull requests via head-pinned `updatePullRequestBranch` (`updateMethod: MERGE`, `expectedHeadOid`) using `ENGINEER_HARNESS_MERGE_TOKEN` so fresh CI (`Checks`) and `@codex` review trigger automatically before landing under `strict_required_status_checks_policy: true`. Reconciliation runs on `push` to `main`, unmerged `closed`/`converted_to_draft` PRs on `main`, `Engineer Harness Base Edit`, and after any synced `main`-targeted PR finishes in `needs-local-claude`, `halted`, `ready-human`, `awaiting-codex`, or `behind-needs-refresh`; it defers whenever another up-to-date same-repository PR is already in flight on `main`, and otherwise refreshes the oldest remaining `BEHIND` `ready-merge` same-repository PR. External fork branches are never mutated automatically.

## Required GitHub configuration

Repository variables:

- `CODEX_REVIEW_ACTOR`: optional, defaults in workflow to `chatgpt-codex-connector`.
- `ENGINEER_HARNESS_MERGE_POLICY`: optional, defaults to `auto-merge` (collaborator same-repo PRs auto-merge when clean; external/fork PRs always require human approval on `headSha`). Set to `human-approval-required` to require human approval on all PRs.
- `ENGINEER_HARNESS_MAX_ROUNDS`: optional, defaults to `5` (`0` disables repair rounds and halts immediately on blockers).

Repository secrets:

- `CODEX_REVIEW_REQUEST_TOKEN`: fine-grained personal access token owned by a Codex-connected repository collaborator, scoped to repository Pull Requests / Issues comment write.
- `ENGINEER_HARNESS_MERGE_TOKEN`: fine-grained personal access token scoped to repository `contents: write` and `pull-requests: write` so the harness can trigger `push` reconciliation on `main` after merges and call `updatePullRequestBranch` on `BEHIND` branches with full CI + Codex workflow triggers (built-in `GITHUB_TOKEN` suppresses downstream workflow triggers). While migrating, `.github/workflows/engineer-harness.yml` falls back to legacy `ENGINEER_HARNESS_QUEUE_TOKEN` if `ENGINEER_HARNESS_MERGE_TOKEN` is unset.

Recommended `main` ruleset and repository settings:

- Enable **Allow auto-merge** (`allow_auto_merge: true`) and **Automatically delete head branches** (`delete_branch_on_merge: true`), and set Actions fork PR approval policy to `all_external_contributors`.
- Require pull request before merging (`required_approving_review_count: 0`, `dismiss_stale_reviews_on_push: true`, `required_review_thread_resolution: true`, `require_extra_approval_for_unattributed_changes: true`, `allowed_merge_methods: ["squash"]`).
- Require status checks to pass (`strict_required_status_checks_policy: true`):
  - `Isolated C2PA integration / provenance`
  - `verify`
  - `secrets`
  - `containers`
  - `engineer-harness/ready` (ensures GitHub Auto-Merge waits for Codex review, unresolved review threads, and fork human approval even when enabled early on a PR)

## Local commands

```sh
GH_TOKEN="$(gh auth token)" PR_NUMBERS=42 node --import tsx scripts/engineer-harness/src/cli.ts sync-all
GH_TOKEN="$(gh auth token)" PR_NUMBER=42 node --import tsx scripts/engineer-harness/src/cli.ts sync
GH_TOKEN="$(gh auth token)" PR_NUMBER=42 node --import tsx scripts/engineer-harness/src/cli.ts merge
GH_TOKEN="$(gh auth token)" node --import tsx scripts/engineer-harness/src/cli.ts reconcile-main
GH_TOKEN="$(gh auth token)" node --import tsx scripts/engineer-harness/src/cli.ts create-plan-issue \
  --title "Feature: ..." \
  --request-file /tmp/request.md \
  --plan-file /tmp/plan.md \
  --acceptance-file /tmp/acceptance.md \
  --risks-file /tmp/risks.md \
  --validation-file /tmp/validation.md
```

When resolving the final inline review thread without a new commit or comment (GitHub does not emit a workflow trigger on thread resolution), dispatch a re-sync manually:

```sh
gh workflow run engineer-harness.yml --ref main -f pr_number=<PR_NUMBER>
```
