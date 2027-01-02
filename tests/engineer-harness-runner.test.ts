import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REQUIRED_CI_CHECKS } from '../scripts/engineer-harness/src/controller.js';
import { GitHubClient } from '../scripts/engineer-harness/src/github-client.js';
import {
  type HarnessRunnerClient,
  parsePrNumbers,
  readBaseEditPrNumber,
  resolveSyncAllPlan,
  runSyncAll,
} from '../scripts/engineer-harness/src/runner.js';
import type { HarnessConfig, PullRequestSnapshot } from '../scripts/engineer-harness/src/types.js';

const HEAD_SHA = 'b'.repeat(40);

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const baseConfig = (overrides: Partial<HarnessConfig> = {}): HarnessConfig => ({
  mergePolicy: 'auto-merge',
  codexReviewActor: 'chatgpt-codex-connector',
  maxRounds: 5,
  now: '2027-01-01T00:00:00.000Z',
  runUrl: 'https://github.com/atomstobits/opengen/actions/runs/1',
  ...overrides,
});

const baseSnapshot = (
  prNumber: number,
  overrides: Partial<PullRequestSnapshot> = {},
): PullRequestSnapshot => ({
  number: prNumber,
  title: `PR #${prNumber}`,
  url: `https://github.com/atomstobits/opengen/pull/${prNumber}`,
  state: 'OPEN',
  merged: false,
  isDraft: false,
  headSha: HEAD_SHA,
  headCommittedAt: '2027-01-01T00:00:00.000Z',
  headRefName: `feat/pr-${prNumber}`,
  headRepositoryNameWithOwner: 'atomstobits/opengen',
  baseRefName: 'main',
  baseRepositoryNameWithOwner: 'atomstobits/opengen',
  authorLogin: 'lxa2b',
  authorPermission: 'write',
  labels: ['agent:awaiting-codex'],
  reviewThreads: [],
  reviews: [],
  issueComments: [],
  ciChecks: REQUIRED_CI_CHECKS.map((name) => ({
    name,
    status: 'completed',
    conclusion: 'success',
    startedAt: '2027-01-01T00:00:01.000Z',
    completedAt: '2027-01-01T00:01:00.000Z',
  })),
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHubClient single-job batching and cost-mitigation methods', () => {
  it('skips PATCH when the harness state comment body is unchanged', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ id: 99 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    await expect(
      client.upsertHarnessStateComment(12, 99, 'same body\n', 'same body\n'),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    await expect(
      client.upsertHarnessStateComment(12, 99, 'new body\n', 'same body\n'),
    ).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://github.test/repos/atomstobits/opengen/issues/comments/99',
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'PATCH' });

    await expect(client.upsertHarnessStateComment(12, null, 'initial body\n')).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://github.test/repos/atomstobits/opengen/issues/12/comments',
    );
  });

  it('paginates open pull requests with non-draft, harness-labeled, and all filters', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith('/pulls?state=open&per_page=100&page=1')) {
        return jsonResponse([
          { number: 1, draft: false, labels: [] },
          { number: 2, draft: true, labels: [{ name: 'agent:awaiting-codex' }] },
          { number: 3, draft: true, labels: [{ name: 'docs' }] },
        ]);
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    await expect(client.listOpenPullRequestNumbers(null, 'non-draft')).resolves.toEqual([1]);
    await expect(
      client.listOpenPullRequestNumbers(null, 'non-draft-or-harness-labeled'),
    ).resolves.toEqual([1, 2]);
    await expect(client.listOpenPullRequestNumbers(null, 'all')).resolves.toEqual([1, 2, 3]);
  });

  it('resolves fork PRs by owner:branch (preferring head SHA) and deleted-fork PRs by commit SHA', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes('/pulls?state=open&head=fork-user%3Afeat-1&per_page=20')) {
        return jsonResponse([
          { number: 18, head: { sha: 'a'.repeat(40) } },
          { number: 19, head: { sha: HEAD_SHA } },
        ]);
      }
      if (input.endsWith(`/commits/${HEAD_SHA}/pulls?per_page=100&page=1`)) {
        return jsonResponse([
          { number: 22, state: 'closed', head: { sha: HEAD_SHA } },
          { number: 23, state: 'open', head: { sha: HEAD_SHA } },
        ]);
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    await expect(
      client.listOpenPullRequestNumbersForBranch('fork-user', 'feat-1', HEAD_SHA),
    ).resolves.toEqual([19]);
    await expect(client.listOpenPullRequestNumbersForCommit(HEAD_SHA)).resolves.toEqual([23]);
    await expect(client.listOpenPullRequestNumbersForCommit('not-a-sha')).rejects.toThrow(
      'Invalid commit SHA',
    );
  });

  it('detects superseded and failed harness runs since the last executed successful job', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (
        input.endsWith(
          '/actions/workflows/engineer-harness.yml/runs?status=completed&per_page=100&page=1',
        )
      ) {
        return jsonResponse({
          workflow_runs: [
            { id: 507, event: 'issue_comment', status: 'completed', conclusion: 'skipped' },
            { id: 506, event: 'issue_comment', status: 'completed', conclusion: 'success' },
            { id: 505, event: 'push', status: 'completed', conclusion: 'failure' },
            { id: 504, event: 'pull_request_target', status: 'completed', conclusion: 'cancelled' },
            { id: 503, event: 'workflow_dispatch', status: 'completed', conclusion: 'cancelled' },
            { id: 502, event: 'workflow_run', status: 'completed', conclusion: 'success' },
            { id: 501, event: 'issue_comment', status: 'completed', conclusion: 'cancelled' },
          ],
        });
      }
      if (input.endsWith('/actions/runs/506/jobs?per_page=10')) {
        return jsonResponse({ jobs: [{ conclusion: 'skipped' }] });
      }
      if (input.endsWith('/actions/runs/502/jobs?per_page=10')) {
        return jsonResponse({ jobs: [{ conclusion: 'success' }] });
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    await expect(client.listSupersededHarnessRunEvents(507)).resolves.toEqual([
      'push',
      'pull_request_target',
      'workflow_dispatch',
    ]);
    await expect(client.listSupersededHarnessRunEvents(503)).resolves.toEqual([]);
    await expect(client.listSupersededHarnessRunEvents(0)).rejects.toThrow(
      'Invalid workflow run ID',
    );
  });

  it('retains a lower-ID pending run cancelled after a higher-ID successful run started', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (
        input.endsWith(
          '/actions/workflows/engineer-harness.yml/runs?status=completed&per_page=100&page=1',
        )
      ) {
        return jsonResponse({
          workflow_runs: [
            {
              id: 101,
              event: 'workflow_run',
              status: 'completed',
              conclusion: 'success',
              created_at: '2027-01-01T00:00:01Z',
              run_started_at: '2027-01-01T00:00:02Z',
              updated_at: '2027-01-01T00:00:10Z',
            },
            {
              id: 100,
              event: 'pull_request_target',
              status: 'completed',
              conclusion: 'cancelled',
              created_at: '2027-01-01T00:00:00Z',
              updated_at: '2027-01-01T00:00:05Z',
            },
            {
              id: 99,
              event: 'issue_comment',
              status: 'completed',
              conclusion: 'cancelled',
              created_at: '2026-12-31T23:55:00Z',
              updated_at: '2026-12-31T23:56:00Z',
            },
          ],
        });
      }
      if (input.endsWith('/actions/runs/101/jobs?per_page=10')) {
        return jsonResponse({ jobs: [{ conclusion: 'success' }] });
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    await expect(client.listSupersededHarnessRunEvents(102)).resolves.toEqual([
      'pull_request_target',
    ]);
  });
});

describe('runner parsePrNumbers, base-edit handoff, and resolveSyncAllPlan', () => {
  it('parses single, comma-separated, and JSON array values while deduplicating', () => {
    expect(parsePrNumbers('42')).toEqual([42]);
    expect(parsePrNumbers('42, 17, 42, 99')).toEqual([42, 17, 99]);
    expect(parsePrNumbers('[7, 8, 7]')).toEqual([7, 8]);
    expect(parsePrNumbers('   ')).toEqual([]);
    expect(parsePrNumbers(undefined)).toEqual([]);
    for (const raw of ['0', '-5', 'abc', '12,abc', '[0]', '[null]', '[1.5]', '{}']) {
      expect(() => parsePrNumbers(raw), raw).toThrow('Invalid PR');
    }
  });

  it('reads and strictly validates base-edit handoff artifacts (failing closed on missing/invalid prNumber)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-base-edit-'));
    try {
      const validPath = join(dir, 'pr.json');
      writeFileSync(validPath, '{"prNumber":42}\n', 'utf8');
      await expect(readBaseEditPrNumber(validPath)).resolves.toBe(42);

      const zeroPath = join(dir, 'zero.json');
      writeFileSync(zeroPath, '{"prNumber":0}\n', 'utf8');
      await expect(readBaseEditPrNumber(zeroPath)).rejects.toThrow(/positive prNumber/);

      await expect(readBaseEditPrNumber(join(dir, 'missing.json'))).rejects.toThrow(
        /Failed to read base-edit PR handoff artifact/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves direct, fork-branch, deleted-fork, orphaned, base-edit, and superseded-run plans', async () => {
    const client = {
      listOpenPullRequestNumbers: vi.fn(async (_base?: string | null, filter?: string) =>
        filter === 'all' ? [7, 8, 9] : filter === 'non-draft-or-harness-labeled' ? [7, 8] : [7],
      ),
      listOpenPullRequestNumbersForBranch: vi.fn(async () => [19]),
      listOpenPullRequestNumbersForCommit: vi.fn(async () => [23]),
      listSupersededHarnessRunEvents: vi.fn(async () => [] as string[]),
    };

    // Direct explicit PR number.
    await expect(
      resolveSyncAllPlan({ PR_NUMBERS: '7', REQUIRE_EXPLICIT_PR_NUMBERS: 'true' }, client),
    ).resolves.toEqual({ prNumbers: [7], reconcileMain: false });

    // Missing required explicit PR number fails closed before checking superseded runs.
    await expect(
      resolveSyncAllPlan(
        { PR_NUMBERS: '', REQUIRE_EXPLICIT_PR_NUMBERS: 'true', GITHUB_RUN_ID: '600' },
        client,
      ),
    ).rejects.toThrow('A positive PR number is required.');
    expect(client.listSupersededHarnessRunEvents).not.toHaveBeenCalled();

    // Fork workflow_run resolved via owner:branch.
    await expect(
      resolveSyncAllPlan(
        {
          WORKFLOW_RUN_HEAD_OWNER: 'fork-user',
          WORKFLOW_RUN_HEAD_BRANCH: 'feat-1',
          WORKFLOW_RUN_HEAD_SHA: HEAD_SHA,
        },
        client,
      ),
    ).resolves.toEqual({ prNumbers: [19], reconcileMain: false });

    // Deleted fork workflow_run resolved via commit association.
    client.listOpenPullRequestNumbersForBranch.mockResolvedValueOnce([]);
    await expect(
      resolveSyncAllPlan(
        {
          WORKFLOW_RUN_HEAD_OWNER: '',
          WORKFLOW_RUN_HEAD_BRANCH: 'feat-2',
          WORKFLOW_RUN_HEAD_SHA: HEAD_SHA,
        },
        client,
      ),
    ).resolves.toEqual({ prNumbers: [23], reconcileMain: false });

    // Orphaned workflow_run resolves cleanly to empty plan.
    client.listOpenPullRequestNumbersForBranch.mockResolvedValueOnce([]);
    client.listOpenPullRequestNumbersForCommit.mockResolvedValueOnce([]);
    await expect(
      resolveSyncAllPlan(
        {
          WORKFLOW_RUN_HEAD_OWNER: 'fork-user',
          WORKFLOW_RUN_HEAD_BRANCH: 'gone',
          WORKFLOW_RUN_HEAD_SHA: HEAD_SHA,
        },
        client,
      ),
    ).resolves.toEqual({ prNumbers: [], reconcileMain: false });

    // Push-only superseded event sets reconcileMain without sweeping all open PRs.
    client.listSupersededHarnessRunEvents.mockResolvedValueOnce(['push']);
    await expect(
      resolveSyncAllPlan({ PR_NUMBERS: '42', GITHUB_RUN_ID: '601' }, client),
    ).resolves.toEqual({ prNumbers: [42], reconcileMain: true });
    expect(client.listOpenPullRequestNumbers).not.toHaveBeenCalled();

    // Superseded workflow_dispatch widens to all open PRs and triggers reconcileMain.
    client.listSupersededHarnessRunEvents.mockResolvedValueOnce(['workflow_dispatch']);
    await expect(
      resolveSyncAllPlan({ PR_NUMBERS: '42', GITHUB_RUN_ID: '602' }, client),
    ).resolves.toEqual({ prNumbers: [42, 7, 8, 9], reconcileMain: true });
    expect(client.listOpenPullRequestNumbers).toHaveBeenCalledWith(null, 'all');

    // Rerunning an older workflow run (GITHUB_RUN_ATTEMPT > 1) forces a full open-PR sweep and
    // reconcileMain even when displaced pending runs have higher run IDs than GITHUB_RUN_ID.
    client.listSupersededHarnessRunEvents.mockClear();
    client.listOpenPullRequestNumbers.mockClear();
    await expect(
      resolveSyncAllPlan(
        { PR_NUMBERS: '42', GITHUB_RUN_ID: '150', GITHUB_RUN_ATTEMPT: '2' },
        client,
      ),
    ).resolves.toEqual({ prNumbers: [42, 7, 8, 9], reconcileMain: true });
    expect(client.listSupersededHarnessRunEvents).not.toHaveBeenCalled();
    expect(client.listOpenPullRequestNumbers).toHaveBeenCalledWith(null, 'all');
  });
});

describe('runSyncAll single-job execution', () => {
  const createMockClient = (overrides: Partial<HarnessRunnerClient> = {}): HarnessRunnerClient => ({
    enablePullRequestAutoMerge: vi.fn(async () => ({
      enabledAt: '2027-01-01T00:02:00.000Z',
      mergeMethod: 'SQUASH',
    })),
    ensureHarnessLabels: vi.fn(async () => {}),
    findHarnessStateComment: vi.fn(async () => null),
    getPullRequestMergeState: vi.fn(async () => ({
      pullRequestId: 'PR_1',
      merged: false,
      state: 'OPEN',
      baseRefName: 'main',
      headSha: HEAD_SHA,
      mergeStateStatus: 'CLEAN',
      autoMergeAllowed: true,
      autoMergeEnabled: false,
    })),
    getPullRequestSnapshot: vi.fn(async (prNumber: number) => baseSnapshot(prNumber)),
    listOpenBasePullRequests: vi.fn(async () => []),
    listOpenPullRequestNumbers: vi.fn(async () => []),
    listOpenPullRequestNumbersForBranch: vi.fn(async () => []),
    listOpenPullRequestNumbersForCommit: vi.fn(async () => []),
    listSupersededHarnessRunEvents: vi.fn(async () => []),
    mergePullRequest: vi.fn(async () => ({ merged: true, mergeCommitOid: 'c'.repeat(40) })),
    reportReadyStatus: vi.fn(async () => {}),
    syncIssueLabels: vi.fn(async () => {}),
    updatePullRequestBranch: vi.fn(async () => ({ headRefOid: 'd'.repeat(40) })),
    upsertHarnessStateComment: vi.fn(async () => true),
    ...overrides,
  });

  it('skips ensureHarnessLabels when PR already carries the desired agent label and runs reconcile-main in-process', async () => {
    const client = createMockClient({
      findHarnessStateComment: vi.fn(async () => ({
        id: 77,
        body: 'existing\n',
        state: {
          version: 1 as const,
          roundsUsed: 0,
          lastTaskSignature: null,
          lastTaskHeadSha: HEAD_SHA,
          lastTaskItems: null,
          halted: false,
          haltReason: null,
        },
      })),
    });

    const out: string[] = [];
    const result = await runSyncAll(
      client,
      null,
      { prNumbers: [10], reconcileMain: false },
      baseConfig(),
      { io: { stdout: (chunk) => out.push(chunk), stderr: () => {} } },
    );

    expect(client.ensureHarnessLabels).not.toHaveBeenCalled();
    expect(client.upsertHarnessStateComment).toHaveBeenCalledWith(
      10,
      77,
      expect.any(String),
      'existing\n',
    );
    expect(client.listOpenBasePullRequests).toHaveBeenCalledWith('main');
    expect(result.reconciledMain).toBe(true);
    expect(result.synced).toEqual([
      { prNumber: 10, status: 'awaiting-codex', baseRefName: 'main' },
    ]);
    expect(result.failed).toEqual([]);
  });

  it('ensures labels once when missing, isolates per-PR errors, and merges with a fresh snapshot', async () => {
    const cleanReview = {
      id: 'PRR_CODEX',
      authorLogin: 'chatgpt-codex-connector[bot]',
      authorType: 'Bot',
      authorAssociation: 'NONE',
      body: 'No major issues found.',
      state: 'COMMENTED',
      submittedAt: '2027-01-01T00:01:00.000Z',
      url: 'https://github.com/atomstobits/opengen/pull/1#pullrequestreview-1',
      commitOid: HEAD_SHA,
    };
    const client = createMockClient({
      getPullRequestSnapshot: vi.fn(async (prNumber: number) => {
        if (prNumber === 2) {
          throw new Error('transient API failure');
        }
        return baseSnapshot(prNumber, {
          labels: [],
          reviews: prNumber === 1 ? [cleanReview] : [],
        });
      }),
    });

    const stderr: string[] = [];
    const result = await runSyncAll(
      client,
      client,
      { prNumbers: [1, 2, 3], reconcileMain: false },
      baseConfig(),
      { io: { stdout: () => {}, stderr: (chunk) => stderr.push(chunk) } },
    );

    expect(client.ensureHarnessLabels).toHaveBeenCalledTimes(1);
    expect(client.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(result.synced).toEqual([
      { prNumber: 1, status: 'ready-merge', baseRefName: 'main', landResult: 'merged' },
      { prNumber: 3, status: 'awaiting-codex', baseRefName: 'main' },
    ]);
    expect(result.failed).toEqual([{ prNumber: 2, message: 'transient API failure' }]);
    expect(result.reconciledMain).toBe(true);
    expect(stderr.join('')).toContain('PR #2: failed: transient API failure');
  });
});
