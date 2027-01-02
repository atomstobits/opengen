import { readFile } from 'node:fs/promises';
import {
  createInitialHarnessState,
  ENGINEER_HARNESS_PR_LABELS,
  evaluateHarness,
} from './controller.js';
import type { GitHubClient, OpenPullRequestFilter } from './github-client.js';
import {
  landPullRequest,
  MERGE_BASE_BRANCH,
  reconcileBehindPullRequests,
  type LandResult,
  type MergeClient,
} from './merge.js';
import { formatHarnessStateComment } from './state-comment.js';
import type { HarnessConfig } from './types.js';

export type HarnessRunnerClient = Pick<
  GitHubClient,
  | 'enablePullRequestAutoMerge'
  | 'ensureHarnessLabels'
  | 'findHarnessStateComment'
  | 'getPullRequestMergeState'
  | 'getPullRequestSnapshot'
  | 'listOpenBasePullRequests'
  | 'listOpenPullRequestNumbers'
  | 'listOpenPullRequestNumbersForBranch'
  | 'listOpenPullRequestNumbersForCommit'
  | 'listSupersededHarnessRunEvents'
  | 'mergePullRequest'
  | 'reportReadyStatus'
  | 'syncIssueLabels'
  | 'updatePullRequestBranch'
  | 'upsertHarnessStateComment'
>;

export interface RunnerIo {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
}

export interface SyncAllPlan {
  prNumbers: number[];
  reconcileMain: boolean;
}

export interface SyncAllFailure {
  prNumber: number;
  message: string;
}

export interface SyncAllResult {
  synced: Array<{
    prNumber: number;
    status: string;
    baseRefName?: string;
    landResult?: LandResult['kind'];
  }>;
  failed: SyncAllFailure[];
  reconciledMain: boolean;
}

const RECONCILE_TRIGGER_STATUSES = new Set([
  'needs-local-claude',
  'halted',
  'ready-human',
  'awaiting-codex',
]);

const RECONCILE_SUPERSEDED_EVENTS = new Set([
  'push',
  'pull_request_target',
  'workflow_run',
  'workflow_dispatch',
]);

const isHarnessPrLabel = (label: string): boolean =>
  ENGINEER_HARNESS_PR_LABELS.some((candidate) => candidate === label);

const parsePositivePrNumber = (rawValue: unknown): number => {
  const normalized =
    typeof rawValue === 'number' ? String(rawValue) : String(rawValue ?? '').trim();
  if (!/^[1-9]\d*$/.test(normalized)) {
    throw new Error(`Invalid PR number: ${normalized || '<empty>'}`);
  }
  const prNumber = Number(normalized);
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) {
    throw new Error(`Invalid PR number: ${normalized}`);
  }
  return prNumber;
};

export const parsePrNumbers = (raw: string | undefined): number[] => {
  const trimmed = raw?.trim() ?? '';
  if (trimmed === '') {
    return [];
  }

  let items: unknown[];
  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(`Invalid PR_NUMBERS JSON array: ${trimmed}`);
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`Invalid PR_NUMBERS JSON array: ${trimmed}`);
    }
    items = parsed;
  } else {
    items = trimmed.split(',').map((part) => part.trim());
  }

  const numbers: number[] = [];
  const seen = new Set<number>();
  for (const item of items) {
    const prNumber = parsePositivePrNumber(item);
    if (!seen.has(prNumber)) {
      seen.add(prNumber);
      numbers.push(prNumber);
    }
  }
  return numbers;
};

export const readBaseEditPrNumber = async (artifactPath: string): Promise<number> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(artifactPath, 'utf8'));
  } catch (error: unknown) {
    throw new Error(
      `Failed to read base-edit PR handoff artifact: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const rawPrNumber =
    typeof parsed === 'object' && parsed !== null && 'prNumber' in parsed
      ? (parsed as { prNumber?: unknown }).prNumber
      : undefined;
  const pullRequestNumber = Number(rawPrNumber);
  if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber <= 0) {
    throw new Error('Base-edit PR handoff artifact must contain a positive prNumber.');
  }
  return pullRequestNumber;
};

const parseOptionalPositiveInt = (raw: string | undefined): number | null => {
  const trimmed = raw?.trim() ?? '';
  if (trimmed === '' || !/^[1-9]\d*$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

const selectSweepFilter = (supersededEvents: readonly string[]): OpenPullRequestFilter | null => {
  if (supersededEvents.includes('workflow_dispatch')) {
    return 'all';
  }
  if (supersededEvents.includes('pull_request_target')) {
    return 'non-draft-or-harness-labeled';
  }
  if (supersededEvents.some((event) => event !== 'push')) {
    return 'non-draft';
  }
  return null;
};

export const resolveSyncAllPlan = async (
  environment: NodeJS.ProcessEnv,
  client: Pick<
    GitHubClient,
    | 'listOpenPullRequestNumbers'
    | 'listOpenPullRequestNumbersForBranch'
    | 'listOpenPullRequestNumbersForCommit'
    | 'listSupersededHarnessRunEvents'
  >,
): Promise<SyncAllPlan> => {
  let explicitNumbers: number[] = [];
  let reconcileMain = environment['RECONCILE_MAIN'] === 'true';

  const baseEditArtifactPath = environment['BASE_EDIT_ARTIFACT_PATH']?.trim() ?? '';
  if (baseEditArtifactPath !== '') {
    explicitNumbers = [await readBaseEditPrNumber(baseEditArtifactPath)];
    reconcileMain = true;
  } else {
    const rawPrNumbers =
      environment['PR_NUMBERS']?.trim() || environment['PR_NUMBER']?.trim() || '';
    if (rawPrNumbers !== '') {
      explicitNumbers = parsePrNumbers(rawPrNumbers);
    } else if (environment['REQUIRE_EXPLICIT_PR_NUMBERS'] === 'true') {
      throw new Error('A positive PR number is required.');
    } else if (!reconcileMain) {
      const headOwner = environment['WORKFLOW_RUN_HEAD_OWNER']?.trim() ?? '';
      const headBranch = environment['WORKFLOW_RUN_HEAD_BRANCH']?.trim() ?? '';
      const headSha = environment['WORKFLOW_RUN_HEAD_SHA']?.trim() ?? '';

      if (headOwner !== '' && headBranch !== '') {
        explicitNumbers = await client.listOpenPullRequestNumbersForBranch(
          headOwner,
          headBranch,
          headSha || undefined,
        );
      }

      if (explicitNumbers.length === 0 && headSha !== '') {
        explicitNumbers = await client.listOpenPullRequestNumbersForCommit(headSha);
      }
    }
  }

  const runAttempt = parseOptionalPositiveInt(environment['GITHUB_RUN_ATTEMPT']);
  const currentRunId = parseOptionalPositiveInt(environment['GITHUB_RUN_ID']);
  const supersededEvents =
    runAttempt !== null && runAttempt > 1
      ? ['workflow_dispatch', 'push']
      : currentRunId !== null
        ? await client.listSupersededHarnessRunEvents(currentRunId)
        : [];

  if (supersededEvents.some((event) => RECONCILE_SUPERSEDED_EVENTS.has(event))) {
    reconcileMain = true;
  }

  const sweepFilter = selectSweepFilter(supersededEvents);
  if (sweepFilter === null) {
    return { prNumbers: explicitNumbers, reconcileMain };
  }

  const sweepNumbers = await client.listOpenPullRequestNumbers(null, sweepFilter);
  const merged: number[] = [];
  const seen = new Set<number>();
  for (const prNumber of [...explicitNumbers, ...sweepNumbers]) {
    if (!seen.has(prNumber)) {
      seen.add(prNumber);
      merged.push(prNumber);
    }
  }
  return { prNumbers: merged, reconcileMain };
};

export const formatLandResultMessage = (
  landed: LandResult,
  baseRefName: string,
): { lines: string[] } => {
  if (landed.kind === 'refused-base') {
    return {
      lines: [
        `::notice title=Engineer harness merge waits for retarget to main::${landed.notice}\n`,
        `Not merging: ${landed.notice}\n`,
      ],
    };
  }
  if (landed.kind === 'behind-fork') {
    return {
      lines: [
        `::notice title=Engineer harness waits for fork branch update::${landed.notice}\n`,
        `Not refreshing fork branch: ${landed.notice}\n`,
      ],
    };
  }
  if (landed.kind === 'behind-needs-refresh') {
    return {
      lines: [
        `Pull request is behind ${baseRefName}; running serialized behind-branch reconciliation.\n`,
      ],
    };
  }
  if (landed.kind === 'branch-updated') {
    return {
      lines: [
        `Updated behind pull request branch onto ${baseRefName} (${landed.headRefOid}); awaiting fresh CI and Codex review.\n`,
      ],
    };
  }
  if (landed.kind === 'already-merged') {
    return { lines: ['Pull request is already merged.\n'] };
  }
  if (landed.kind === 'not-open') {
    return { lines: ['Pull request is already closed.\n'] };
  }
  if (landed.kind === 'auto-merge-already-enabled') {
    return { lines: ['Auto-merge is already enabled for this pull request.\n'] };
  }
  if (landed.kind === 'auto-merge-enabled') {
    return {
      lines: [`Enabled squash auto-merge for this pull request targeting ${baseRefName}.\n`],
    };
  }
  const commitSuffix = landed.mergeCommitOid === null ? '' : ` (${landed.mergeCommitOid})`;
  return { lines: [`Squash-merged pull request into ${baseRefName}${commitSuffix}.\n`] };
};

export const runSyncAll = async (
  client: HarnessRunnerClient,
  mergeClient: MergeClient | null,
  plan: SyncAllPlan,
  config: HarnessConfig,
  options: {
    isGitHubActions?: boolean;
    io?: RunnerIo;
  } = {},
): Promise<SyncAllResult> => {
  const isGitHubActions = options.isGitHubActions ?? false;
  const io = options.io ?? {
    stdout: (chunk: string) => process.stdout.write(chunk),
    stderr: (chunk: string) => process.stderr.write(chunk),
  };

  const synced: SyncAllResult['synced'] = [];
  const failed: SyncAllFailure[] = [];
  let labelsEnsured = false;
  let shouldReconcileMain = plan.reconcileMain;

  if (plan.prNumbers.length === 0 && !shouldReconcileMain) {
    io.stdout('No target pull requests to synchronize.\n');
    return { synced, failed, reconciledMain: false };
  }

  for (const prNumber of plan.prNumbers) {
    try {
      const snapshot = await client.getPullRequestSnapshot(prNumber);
      if (snapshot.merged || snapshot.state !== 'OPEN') {
        io.stdout(`PR #${prNumber}: Pull request is not open.\n`);
        synced.push({ prNumber, status: 'closed', baseRefName: snapshot.baseRefName });
        continue;
      }

      const existingStateComment = await client.findHarnessStateComment(prNumber);
      const previousState = existingStateComment?.state ?? createInitialHarnessState();
      const evaluation = evaluateHarness(snapshot, previousState, config);
      const nextStateComment = formatHarnessStateComment(evaluation.state, evaluation);

      const currentLabels = new Set(snapshot.labels);
      const needsNewAgentLabel = evaluation.desiredLabels.some(
        (label) => isHarnessPrLabel(label) && !currentLabels.has(label),
      );
      if (needsNewAgentLabel && !labelsEnsured) {
        await client.ensureHarnessLabels();
        labelsEnsured = true;
      }

      await client.syncIssueLabels(snapshot.number, snapshot.labels, evaluation.desiredLabels);
      await client.upsertHarnessStateComment(
        snapshot.number,
        existingStateComment?.id ?? null,
        nextStateComment,
        existingStateComment?.body,
      );
      await client.reportReadyStatus(snapshot.headSha, evaluation.readyCheck, config.runUrl);
      io.stdout(`PR #${prNumber}: ${evaluation.status}\n`);

      let landResult: LandResult['kind'] | undefined;
      if (evaluation.status === 'ready-merge') {
        // Merge always takes a fresh snapshot; a previous successful sync is not authority.
        const freshSnapshot = await client.getPullRequestSnapshot(prNumber);
        if (!freshSnapshot.merged && freshSnapshot.state === 'OPEN') {
          const freshStateComment = await client.findHarnessStateComment(prNumber);
          const freshEvaluation = evaluateHarness(
            freshSnapshot,
            freshStateComment?.state ?? createInitialHarnessState(),
            config,
          );
          if (freshEvaluation.status === 'ready-merge') {
            const landed = await landPullRequest(client, freshSnapshot, {
              mergeClient,
              allowClientBranchRefresh: !isGitHubActions,
              deferBehindRefresh: true,
            });
            landResult = landed.kind;
            for (const line of formatLandResultMessage(landed, freshSnapshot.baseRefName).lines) {
              io.stdout(`PR #${prNumber}: ${line}`);
            }
          } else {
            io.stdout(
              `PR #${prNumber}: Pull request is not ready to merge: ${freshEvaluation.status}\n`,
            );
          }
        }
      }

      if (
        snapshot.baseRefName === MERGE_BASE_BRANCH &&
        (RECONCILE_TRIGGER_STATUSES.has(evaluation.status) || landResult === 'behind-needs-refresh')
      ) {
        shouldReconcileMain = true;
      }

      synced.push({
        prNumber,
        status: evaluation.status,
        baseRefName: snapshot.baseRefName,
        ...(landResult === undefined ? {} : { landResult }),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`PR #${prNumber}: failed: ${message}\n`);
      failed.push({ prNumber, message });
    }
  }

  let reconciledMain = false;
  if (shouldReconcileMain) {
    reconciledMain = true;
    const refreshClient = mergeClient ?? (isGitHubActions ? null : client);
    const result = await reconcileBehindPullRequests(client, {
      baseRefName: MERGE_BASE_BRANCH,
      refreshClient,
      isReadyToMerge: async (candidate) => {
        const snapshot = await client.getPullRequestSnapshot(candidate.number);
        if (
          snapshot.merged ||
          snapshot.state !== 'OPEN' ||
          snapshot.isDraft ||
          snapshot.baseRefName !== MERGE_BASE_BRANCH ||
          snapshot.headSha !== candidate.headSha
        ) {
          return false;
        }
        const existingStateComment = await client.findHarnessStateComment(candidate.number);
        const previousState = existingStateComment?.state ?? createInitialHarnessState();
        return evaluateHarness(snapshot, previousState, config).status === 'ready-merge';
      },
    });

    for (const failure of result.failed) {
      io.stdout(
        `::warning title=Engineer harness failed to refresh behind PR #${failure.number}::${failure.error}\n`,
      );
    }

    if (result.activeInFlight !== null) {
      io.stdout(
        `Skipping behind-branch refresh while pull request #${result.activeInFlight} is already in flight on ${MERGE_BASE_BRANCH}.\n`,
      );
    } else if (result.refreshed !== null) {
      io.stdout(
        `Refreshed behind pull request #${result.refreshed.number} onto ${MERGE_BASE_BRANCH} (${result.refreshed.headRefOid}); awaiting fresh CI and Codex review.\n`,
      );
    } else if (result.failed.length > 0) {
      for (const failure of result.failed) {
        failed.push({ prNumber: failure.number, message: failure.error });
      }
    } else {
      io.stdout(`No behind ready pull requests targeting ${MERGE_BASE_BRANCH} to refresh.\n`);
    }
  }

  return { synced, failed, reconciledMain };
};
