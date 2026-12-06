import type { GitHubClient, OpenBasePullRequest, PullRequestMergeState } from './github-client.js';
import type { PullRequestSnapshot } from './types.js';

/**
 * How the harness lands a pull request it has judged `ready-merge` targeting `main`:
 *
 * - Stacked PRs (`baseRefName !== "main"`) are refused with `refused-base` (exit 0 + notice) and
 *   no GitHub API calls. Once the parent merges and the PR is retargeted to `main`, a subsequent
 *   harness run lands it.
 * - When `main` has advanced (`mergeStateStatus === "BEHIND"` under strict required checks), same-
 *   repository PRs are refreshed via head-pinned `updatePullRequestBranch` (`updateMethod: MERGE`,
 *   `expectedHeadOid = snapshot.headSha`) using a non-`GITHUB_TOKEN` token (`ENGINEER_HARNESS_MERGE_TOKEN`)
 *   so GitHub fires fresh `pull_request` CI and `Codex Auto Review` runs on the updated head before
 *   landing. External fork PRs are never mutated automatically (`behind-fork`).
 * - When `main` is immediately mergeable (`CLEAN`, `HAS_HOOKS`, or `UNSTABLE`), `mergePullRequest`
 *   is called with `mergeMethod: SQUASH` and `expectedHeadOid = snapshot.headSha` so concurrent
 *   head updates fail safely. If `main` advances in flight during the merge call, the harness
 *   rechecks state and falls through to the same head-pinned branch refresh when `BEHIND`.
 * - When ruleset checks are still settling (`BLOCKED`, `UNKNOWN`, etc.), `enablePullRequestAutoMerge`
 *   arms GitHub squash auto-merge with `expectedHeadOid = snapshot.headSha` (falling back to direct
 *   `mergePullRequest` if the PR becomes immediately mergeable in flight).
 */
export const MERGE_BASE_BRANCH = 'main';
export const MERGE_METHOD = 'SQUASH' as const;

export const stackedBaseNotice = (baseRefName: string): string =>
  `The base branch is ${baseRefName}, not ${MERGE_BASE_BRANCH}: the engineer harness merges only pull ` +
  `requests whose base is ${MERGE_BASE_BRANCH}. Merge waits until this pull request is retargeted to ` +
  `${MERGE_BASE_BRANCH} (normally when its parent merges).`;

export const behindForkNotice = (baseRefName: string): string =>
  `This fork pull request is behind ${baseRefName} and requires an up-to-date branch before merging. ` +
  'The engineer harness does not push merge commits to external forks; update the branch and obtain a ' +
  'fresh collaborator approval on the new head SHA.';

export type LandResult =
  | { kind: 'refused-base'; baseRefName: string; notice: string }
  | { kind: 'already-merged' }
  | { kind: 'not-open'; state: string }
  | { kind: 'merged'; mergeCommitOid: string | null }
  | { kind: 'branch-updated'; headRefOid: string }
  | { kind: 'behind-needs-refresh' }
  | { kind: 'behind-fork'; notice: string }
  | { kind: 'auto-merge-enabled' }
  | { kind: 'auto-merge-already-enabled' };

export type MergeClient = Pick<
  GitHubClient,
  'mergePullRequest' | 'enablePullRequestAutoMerge' | 'updatePullRequestBranch'
>;

export type LandingClient = Pick<GitHubClient, 'getPullRequestMergeState'> & MergeClient;

export const AUTO_MERGE_NOT_ALLOWED =
  `The pull request targeting ${MERGE_BASE_BRANCH} cannot be merged immediately and repository auto-merge is disabled. ` +
  'Enable "Allow auto-merge" in repository settings so the harness can arm squash auto-merge while ' +
  'branch protection requirements settle, or update and merge this pull request by hand.';

export const BRANCH_REFRESH_TOKEN_MISSING =
  `The pull request targeting ${MERGE_BASE_BRANCH} is behind ${MERGE_BASE_BRANCH} and requires a branch update, ` +
  'but ENGINEER_HARNESS_MERGE_TOKEN is not set. Updating a branch with the workflow GITHUB_TOKEN ' +
  'suppresses pull_request CI and Codex review triggers on the new commit. Configure the repository ' +
  'secret ENGINEER_HARNESS_MERGE_TOKEN (a fine-grained personal access token with contents and ' +
  'pull-requests write), or update the branch manually.';

export const HEAD_CHANGED_BEFORE_MERGE =
  'Pull request head SHA changed before merge or branch update could complete; skipping stale head.';

export type LandingSnapshot = Pick<
  PullRequestSnapshot,
  | 'number'
  | 'headSha'
  | 'baseRefName'
  | 'headRepositoryNameWithOwner'
  | 'baseRepositoryNameWithOwner'
>;

export interface LandOptions {
  /**
   * Optional PAT/App client for mutating operations that must trigger downstream GitHub Actions
   * workflows (`updatePullRequestBranch`, and `mergePullRequest` / `enablePullRequestAutoMerge`
   * when configured).
   */
  mergeClient?: MergeClient | null;
  /**
   * Whether `client` itself may call `updatePullRequestBranch` when `mergeClient` is omitted.
   * Pass `false` inside GitHub Actions (where `client` uses `GITHUB_TOKEN`), and `true` for local
   * user CLI tokens. Defaults to `false` (fail closed).
   */
  allowClientBranchRefresh?: boolean;
  /**
   * When true (used by the per-PR workflow `sync` job), a `BEHIND` same-repository PR is never
   * updated directly from the per-PR job; instead `landPullRequest` returns
   * `{ kind: 'behind-needs-refresh' }` so the globally serialized `reconcile_behind` job owns
   * every `updatePullRequestBranch` call and enforces the one-at-a-time limit without races.
   */
  deferBehindRefresh?: boolean;
  /** Maximum retries when GitHub reports `mergeStateStatus === "UNKNOWN"`. Defaults to 2. */
  unknownStateRetries?: number;
  /** Delay between `UNKNOWN` state polls in milliseconds. Defaults to 2000. */
  unknownStateDelayMs?: number;
  /** Injectable sleep function for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const DIRECTLY_MERGEABLE_STATES: ReadonlySet<string> = new Set(['CLEAN', 'HAS_HOOKS', 'UNSTABLE']);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const isSameRepositoryPullRequest = (
  snapshot: Pick<LandingSnapshot, 'headRepositoryNameWithOwner' | 'baseRepositoryNameWithOwner'>,
): boolean =>
  snapshot.headRepositoryNameWithOwner !== null &&
  snapshot.headRepositoryNameWithOwner === snapshot.baseRepositoryNameWithOwner;

const isImmediatelyMergeableAutoMergeError = (error: unknown): boolean =>
  error instanceof Error &&
  /pull request is in (?:clean|unstable|has_hooks) status/i.test(error.message);

const isAlreadyMergedError = (error: unknown): boolean =>
  error instanceof Error &&
  /pull request (?:is already|has already been) merged/i.test(error.message);

const pollMergeState = async (
  client: Pick<GitHubClient, 'getPullRequestMergeState'>,
  prNumber: number,
  retries: number,
  delayMs: number,
  sleep: (ms: number) => Promise<void>,
): Promise<PullRequestMergeState> => {
  let state = await client.getPullRequestMergeState(prNumber);
  for (
    let attempt = 0;
    attempt < retries &&
    !state.merged &&
    state.state === 'OPEN' &&
    state.mergeStateStatus === 'UNKNOWN';
    attempt += 1
  ) {
    if (delayMs > 0) {
      await sleep(delayMs);
    }
    state = await client.getPullRequestMergeState(prNumber);
  }
  return state;
};

const refreshBehindBranch = async (
  refreshActor: Pick<GitHubClient, 'updatePullRequestBranch'> | null,
  snapshot: LandingSnapshot,
  pullRequestId: string,
  deferBehindRefresh: boolean,
): Promise<LandResult> => {
  if (!isSameRepositoryPullRequest(snapshot)) {
    return { kind: 'behind-fork', notice: behindForkNotice(snapshot.baseRefName) };
  }
  if (deferBehindRefresh) {
    return { kind: 'behind-needs-refresh' };
  }
  if (refreshActor === null) {
    throw new Error(BRANCH_REFRESH_TOKEN_MISSING);
  }
  try {
    const updated = await refreshActor.updatePullRequestBranch(pullRequestId, snapshot.headSha);
    return { kind: 'branch-updated', headRefOid: updated.headRefOid };
  } catch (error: unknown) {
    if (isAlreadyMergedError(error)) {
      return { kind: 'already-merged' };
    }
    throw error;
  }
};

const squashMerge = async (
  client: Pick<GitHubClient, 'getPullRequestMergeState'>,
  mergeActor: MergeClient,
  refreshActor: Pick<GitHubClient, 'updatePullRequestBranch'> | null,
  snapshot: LandingSnapshot,
  pullRequestId: string,
  deferBehindRefresh: boolean,
): Promise<LandResult> => {
  try {
    const merged = await mergeActor.mergePullRequest(pullRequestId, snapshot.headSha);
    return { kind: 'merged', mergeCommitOid: merged.mergeCommitOid };
  } catch (error: unknown) {
    if (isAlreadyMergedError(error)) {
      return { kind: 'already-merged' };
    }
    // If `main` advanced between our state check and `mergePullRequest`, recheck once and refresh
    // (or hand off to serialized reconciliation) while still pinned to the exact evaluated head SHA.
    const rechecked = await client.getPullRequestMergeState(snapshot.number).catch(() => null);
    if (rechecked !== null) {
      if (rechecked.merged) {
        return { kind: 'already-merged' };
      }
      if (rechecked.state === 'OPEN' && rechecked.baseRefName !== MERGE_BASE_BRANCH) {
        return {
          kind: 'refused-base',
          baseRefName: rechecked.baseRefName,
          notice: stackedBaseNotice(rechecked.baseRefName),
        };
      }
      if (
        rechecked.state === 'OPEN' &&
        rechecked.headSha === snapshot.headSha &&
        rechecked.mergeStateStatus === 'BEHIND'
      ) {
        return refreshBehindBranch(
          refreshActor,
          snapshot,
          rechecked.pullRequestId,
          deferBehindRefresh,
        );
      }
    }
    throw error;
  }
};

export const landPullRequest = async (
  client: LandingClient,
  snapshot: LandingSnapshot,
  options: LandOptions = {},
): Promise<LandResult> => {
  if (snapshot.baseRefName !== MERGE_BASE_BRANCH) {
    return {
      kind: 'refused-base',
      baseRefName: snapshot.baseRefName,
      notice: stackedBaseNotice(snapshot.baseRefName),
    };
  }

  const retries = options.unknownStateRetries ?? 2;
  const delayMs = options.unknownStateDelayMs ?? 2000;
  const sleep = options.sleep ?? defaultSleep;
  const deferBehindRefresh = options.deferBehindRefresh ?? false;

  const state = await pollMergeState(client, snapshot.number, retries, delayMs, sleep);

  if (state.merged) {
    return { kind: 'already-merged' };
  }
  if (state.state !== 'OPEN') {
    return { kind: 'not-open', state: state.state };
  }
  if (state.headSha !== snapshot.headSha) {
    throw new Error(HEAD_CHANGED_BEFORE_MERGE);
  }
  if (state.baseRefName !== MERGE_BASE_BRANCH) {
    return {
      kind: 'refused-base',
      baseRefName: state.baseRefName,
      notice: stackedBaseNotice(state.baseRefName),
    };
  }

  const mergeActor = options.mergeClient ?? client;
  const refreshActor = options.mergeClient ?? (options.allowClientBranchRefresh ? client : null);

  if (state.mergeStateStatus === 'BEHIND') {
    return refreshBehindBranch(refreshActor, snapshot, state.pullRequestId, deferBehindRefresh);
  }

  if (DIRECTLY_MERGEABLE_STATES.has(state.mergeStateStatus)) {
    return squashMerge(
      client,
      mergeActor,
      refreshActor,
      snapshot,
      state.pullRequestId,
      deferBehindRefresh,
    );
  }

  if (state.autoMergeEnabled) {
    return { kind: 'auto-merge-already-enabled' };
  }
  if (!state.autoMergeAllowed) {
    throw new Error(AUTO_MERGE_NOT_ALLOWED);
  }

  try {
    await mergeActor.enablePullRequestAutoMerge(state.pullRequestId, snapshot.headSha);
    return { kind: 'auto-merge-enabled' };
  } catch (error: unknown) {
    if (isAlreadyMergedError(error)) {
      return { kind: 'already-merged' };
    }
    if (isImmediatelyMergeableAutoMergeError(error)) {
      return squashMerge(
        client,
        mergeActor,
        refreshActor,
        snapshot,
        state.pullRequestId,
        deferBehindRefresh,
      );
    }
    throw error;
  }
};

export type ReconcileClient = Pick<
  GitHubClient,
  'listOpenBasePullRequests' | 'getPullRequestMergeState'
>;

export interface ReconcileBehindOptions {
  /** Base branch to reconcile (defaults to `main`). */
  baseRefName?: string;
  /** PAT/App client used to call `updatePullRequestBranch` so CI and Codex review trigger. */
  refreshClient: Pick<GitHubClient, 'updatePullRequestBranch'> | null;
  /** Returns whether the candidate PR is currently `ready-merge` on its exact head SHA. */
  isReadyToMerge: (pr: OpenBasePullRequest) => Promise<boolean>;
  /** Maximum retries when a candidate PR still reports `mergeStateStatus === "UNKNOWN"`. */
  unknownStateRetries?: number;
  /** Delay between `UNKNOWN` state polls in milliseconds. */
  unknownStateDelayMs?: number;
  /** Injectable sleep function for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface ReconcileBehindFailure {
  number: number;
  error: string;
}

export interface ReconcileBehindResult {
  refreshed: { number: number; headRefOid: string } | null;
  /** Up-to-date same-repo PR already awaiting CI/Codex or ready to land on the base branch. */
  activeInFlight: number | null;
  skipped: number[];
  failed: ReconcileBehindFailure[];
}

const IN_FLIGHT_LABELS: ReadonlySet<string> = new Set([
  'agent:awaiting-codex',
  'agent:ready-merge',
]);

// Conservatively treat unresolved `UNKNOWN` (pending GitHub mergeability calculation) as in flight
// after bounded polling so reconciliation never triggers a second concurrent CI/Codex run.
const isUpToDateInFlightState = (mergeStateStatus: string): boolean =>
  mergeStateStatus !== 'BEHIND' && mergeStateStatus !== 'DIRTY';

const findActiveInFlightInList = async (
  openPullRequests: ReadonlyArray<OpenBasePullRequest>,
  baseRefName: string,
  resolveMergeState: (pr: OpenBasePullRequest) => Promise<PullRequestMergeState>,
): Promise<number | null> => {
  for (const pr of openPullRequests) {
    if (
      pr.isDraft ||
      !isSameRepositoryPullRequest(pr) ||
      !pr.labels.some((label) => IN_FLIGHT_LABELS.has(label))
    ) {
      continue;
    }

    let mergeStateStatus = pr.mergeStateStatus;
    if (mergeStateStatus === 'UNKNOWN') {
      const resolved = await resolveMergeState(pr);
      if (resolved.merged || resolved.state !== 'OPEN' || resolved.baseRefName !== baseRefName) {
        continue;
      }
      mergeStateStatus = resolved.mergeStateStatus;
    }

    if (isUpToDateInFlightState(mergeStateStatus)) {
      return pr.number;
    }
  }
  return null;
};

/**
 * Reconciles open pull requests targeting `main` by refreshing at most one behind, same-repository,
 * ready-to-merge PR (oldest first) via head-pinned `updatePullRequestBranch`, while enforcing a
 * global one-at-a-time limit across triggers: if another non-draft same-repo PR is already up to
 * date with `main` and actively awaiting CI/Codex or landing, reconciliation defers until that PR
 * either lands (triggering `push` on `main`) or becomes blocked/closed/drafted.
 */
export const reconcileBehindPullRequests = async (
  client: ReconcileClient,
  options: ReconcileBehindOptions,
): Promise<ReconcileBehindResult> => {
  const baseRefName = options.baseRefName ?? MERGE_BASE_BRANCH;
  const retries = options.unknownStateRetries ?? 2;
  const delayMs = options.unknownStateDelayMs ?? 3000;
  const sleep = options.sleep ?? defaultSleep;

  const openPullRequests = (await client.listOpenBasePullRequests(baseRefName)).sort(
    (left, right) => left.number - right.number,
  );
  const resolvedStates = new Map<number, PullRequestMergeState>();

  const resolveMergeState = async (pr: OpenBasePullRequest): Promise<PullRequestMergeState> => {
    const cached = resolvedStates.get(pr.number);
    if (cached !== undefined) {
      return cached;
    }
    const resolved = await pollMergeState(client, pr.number, retries, delayMs, sleep);
    resolvedStates.set(pr.number, resolved);
    return resolved;
  };

  const activeInFlight = await findActiveInFlightInList(
    openPullRequests,
    baseRefName,
    resolveMergeState,
  );
  if (activeInFlight !== null) {
    return {
      refreshed: null,
      activeInFlight,
      skipped: [],
      failed: [],
    };
  }

  const candidates = openPullRequests.filter(
    (pr) =>
      !pr.isDraft &&
      isSameRepositoryPullRequest(pr) &&
      (pr.labels.includes('agent:ready-merge') || pr.autoMergeEnabled) &&
      (pr.mergeStateStatus === 'BEHIND' || pr.mergeStateStatus === 'UNKNOWN'),
  );

  const skipped: number[] = [];
  const failed: ReconcileBehindFailure[] = [];

  for (const candidate of candidates) {
    let headSha = candidate.headSha;
    let pullRequestId = candidate.pullRequestId;
    let mergeStateStatus = candidate.mergeStateStatus;

    if (mergeStateStatus === 'UNKNOWN') {
      let resolved: PullRequestMergeState;
      try {
        resolved = await resolveMergeState(candidate);
      } catch (error: unknown) {
        failed.push({
          number: candidate.number,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      if (resolved.merged || resolved.state !== 'OPEN' || resolved.baseRefName !== baseRefName) {
        skipped.push(candidate.number);
        continue;
      }
      headSha = resolved.headSha;
      pullRequestId = resolved.pullRequestId;
      mergeStateStatus = resolved.mergeStateStatus;
    }

    if (mergeStateStatus !== 'BEHIND') {
      skipped.push(candidate.number);
      continue;
    }

    let ready: boolean;
    try {
      ready = await options.isReadyToMerge({
        ...candidate,
        headSha,
        pullRequestId,
        mergeStateStatus,
      });
    } catch (error: unknown) {
      failed.push({
        number: candidate.number,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (!ready) {
      skipped.push(candidate.number);
      continue;
    }

    if (options.refreshClient === null) {
      throw new Error(BRANCH_REFRESH_TOKEN_MISSING);
    }

    // Re-read live open PR state (bypassing `resolvedStates`) immediately before mutating so a PR
    // that entered flight while `isReadyToMerge` ran still preserves the global one-at-a-time limit.
    const liveOpenPullRequests = (await client.listOpenBasePullRequests(baseRefName)).sort(
      (left, right) => left.number - right.number,
    );
    const liveResolvedStates = new Map<number, PullRequestMergeState>();
    const resolveLiveMergeState = async (
      pr: OpenBasePullRequest,
    ): Promise<PullRequestMergeState> => {
      const cached = liveResolvedStates.get(pr.number);
      if (cached !== undefined) {
        return cached;
      }
      const resolved = await pollMergeState(client, pr.number, retries, delayMs, sleep);
      liveResolvedStates.set(pr.number, resolved);
      return resolved;
    };

    const liveActiveInFlight = await findActiveInFlightInList(
      liveOpenPullRequests,
      baseRefName,
      resolveLiveMergeState,
    );
    if (liveActiveInFlight !== null) {
      return {
        refreshed: null,
        activeInFlight: liveActiveInFlight,
        skipped,
        failed,
      };
    }

    const liveCandidate = liveOpenPullRequests.find((pr) => pr.number === candidate.number);
    if (
      liveCandidate === undefined ||
      liveCandidate.isDraft ||
      !isSameRepositoryPullRequest(liveCandidate) ||
      liveCandidate.headSha !== headSha
    ) {
      skipped.push(candidate.number);
      continue;
    }

    let liveMergeStateStatus = liveCandidate.mergeStateStatus;
    if (liveMergeStateStatus === 'UNKNOWN') {
      let liveResolved: PullRequestMergeState;
      try {
        liveResolved = await resolveLiveMergeState(liveCandidate);
      } catch (error: unknown) {
        failed.push({
          number: candidate.number,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      if (
        liveResolved.merged ||
        liveResolved.state !== 'OPEN' ||
        liveResolved.baseRefName !== baseRefName ||
        liveResolved.headSha !== headSha
      ) {
        skipped.push(candidate.number);
        continue;
      }
      liveMergeStateStatus = liveResolved.mergeStateStatus;
    }
    if (liveMergeStateStatus !== 'BEHIND') {
      skipped.push(candidate.number);
      continue;
    }

    try {
      const updated = await options.refreshClient.updatePullRequestBranch(pullRequestId, headSha);
      return {
        refreshed: { number: candidate.number, headRefOid: updated.headRefOid },
        activeInFlight: null,
        skipped,
        failed,
      };
    } catch (error: unknown) {
      if (isAlreadyMergedError(error)) {
        skipped.push(candidate.number);
        continue;
      }
      failed.push({
        number: candidate.number,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { refreshed: null, activeInFlight: null, skipped, failed };
};
