import { afterEach, describe, expect, it, vi } from 'vitest';
import { main, runMerge, runReconcileMain, runSync } from '../scripts/engineer-harness/src/cli.js';
import { REQUIRED_CI_CHECKS } from '../scripts/engineer-harness/src/controller.js';
import {
  GitHubClient,
  type OpenBasePullRequest,
  type PullRequestMergeState,
} from '../scripts/engineer-harness/src/github-client.js';
import {
  AUTO_MERGE_NOT_ALLOWED,
  BRANCH_REFRESH_TOKEN_MISSING,
  HEAD_CHANGED_BEFORE_MERGE,
  type LandingSnapshot,
  landPullRequest,
  MERGE_BASE_BRANCH,
  type MergeClient,
  reconcileBehindPullRequests,
} from '../scripts/engineer-harness/src/merge.js';
import {
  ENGINEER_HARNESS_STATE_END,
  ENGINEER_HARNESS_STATE_START,
} from '../scripts/engineer-harness/src/state-comment.js';

const HEAD_SHA = 'b'.repeat(40);

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GitHubClient snapshots, permissions, and state comments', () => {
  // A check run made with GITHUB_TOKEN lands on any older run of the commit, and GitHub only counts
  // the newest run of each workflow. A commit status belongs to no run, so a draft marked ready on
  // an unchanged commit keeps its result (atomstobits/opengen-cloud#355).
  it('reports readiness as a commit status and never as a check run', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({
          url: `${init?.method} ${String(input)}`,
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return jsonResponse({}, 201);
      }),
    );
    const client = new GitHubClient({ owner: 'atomstobits', repo: 'opengen', token: 'test' });
    const plan = { name: 'engineer-harness/ready', title: 'Title', summary: 'Reason.' };
    const runUrl = 'https://github.com/atomstobits/opengen/actions/runs/1';

    await client.reportReadyStatus(
      HEAD_SHA,
      { ...plan, status: 'completed', conclusion: 'success' },
      runUrl,
    );
    await client.reportReadyStatus(
      HEAD_SHA,
      { ...plan, status: 'in_progress', conclusion: null },
      runUrl,
    );
    await client.reportReadyStatus(
      HEAD_SHA,
      { ...plan, status: 'completed', conclusion: 'action_required', summary: 'x'.repeat(300) },
      null,
    );

    const url = `POST https://api.github.com/repos/atomstobits/opengen/statuses/${HEAD_SHA}`;
    const context = 'engineer-harness/ready';
    const description = 'Title: Reason.';
    expect(requests).toEqual([
      { url, body: { context, state: 'success', description, target_url: runUrl } },
      { url, body: { context, state: 'pending', description, target_url: runUrl } },
      // GitHub refuses a description of more than 140 characters.
      { url, body: { context, state: 'failure', description: `Title: ${'x'.repeat(132)}…` } },
    ]);
  });

  it('paginates reviews, review threads, and GraphQL issue comments and batches collaborator permission lookups once per login', async () => {
    const permissionLookups: string[] = [];
    const threadCursors: unknown[] = [];
    const commentCursors: unknown[] = [];
    const reviewCursors: unknown[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith(`/commits/${HEAD_SHA}/check-runs?per_page=100`)) {
          return jsonResponse({ check_runs: [] });
        }

        const permMatch = url.match(
          /\/repos\/atomstobits\/opengen\/collaborators\/([^/]+)\/permission$/,
        );
        if (permMatch !== null) {
          const login = decodeURIComponent(permMatch[1] ?? '');
          permissionLookups.push(login);
          const map: Record<string, string> = {
            maintainer: 'write',
            troll: 'none',
          };
          const permission = map[login];
          return permission === undefined
            ? new Response('Not Found', { status: 404 })
            : jsonResponse({ permission });
        }

        const body = JSON.parse(String(init?.body)) as {
          query: string;
          variables: Record<string, unknown>;
        };
        if (body.query.includes('EngineerHarnessPullRequest')) {
          return jsonResponse({
            data: {
              repository: {
                pullRequest: {
                  number: 17,
                  title: 'Test PR',
                  url: 'https://github.test/atomstobits/opengen/pull/17',
                  state: 'OPEN',
                  merged: false,
                  isDraft: false,
                  author: { login: 'maintainer' },
                  authorAssociation: 'MEMBER',
                  headRefOid: HEAD_SHA,
                  headRefName: 'codex/test',
                  headRepository: { nameWithOwner: 'atomstobits/opengen' },
                  baseRefName: 'main',
                  baseRepository: { nameWithOwner: 'atomstobits/opengen' },
                  labels: { nodes: [{ name: 'enhancement' }] },
                  commits: {
                    nodes: [{ commit: { committedDate: '2026-11-14T00:00:00.000Z' } }],
                  },
                },
              },
            },
          });
        }

        if (body.query.includes('EngineerHarnessReviews')) {
          expect(body.query).toContain(
            'states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]',
          );
          const cursor = body.variables['reviewsCursor'];
          reviewCursors.push(cursor);
          const firstPage = cursor === null;
          const idx = firstPage ? 1 : 2;
          return jsonResponse({
            data: {
              repository: {
                pullRequest: {
                  reviews: {
                    pageInfo: {
                      hasNextPage: firstPage,
                      endCursor: firstPage ? 'review-cursor-1' : null,
                    },
                    nodes: [
                      {
                        id: `REV_${idx}`,
                        body: `Review ${idx}`,
                        state: firstPage ? 'COMMENTED' : 'APPROVED',
                        submittedAt: `2026-11-14T00:0${idx}:00.000Z`,
                        url: `https://github.test/review/${idx}`,
                        authorAssociation: 'MEMBER',
                        author: { login: 'maintainer', __typename: 'User' },
                        commit: { oid: HEAD_SHA },
                      },
                    ],
                  },
                },
              },
            },
          });
        }

        if (body.query.includes('EngineerHarnessIssueComments')) {
          const cursor = body.variables['commentsCursor'];
          commentCursors.push(cursor);
          const firstPage = cursor === null;
          return jsonResponse({
            data: {
              repository: {
                pullRequest: {
                  comments: {
                    pageInfo: {
                      hasNextPage: firstPage,
                      endCursor: firstPage ? 'comment-cursor-1' : null,
                    },
                    nodes: firstPage
                      ? [
                          {
                            databaseId: 1,
                            body: `<!-- codex-auto-review:${HEAD_SHA} -->\n@codex review current head ${HEAD_SHA}`,
                            url: 'https://github.test/comment/1',
                            createdAt: '2026-11-14T00:01:00.000Z',
                            updatedAt: '2026-11-14T00:01:00.000Z',
                            authorAssociation: 'MEMBER',
                            author: { login: 'maintainer' },
                            reactionGroups: [],
                          },
                          {
                            databaseId: 2,
                            body: 'ordinary discussion comment',
                            url: 'https://github.test/comment/2',
                            createdAt: '2026-11-14T00:01:30.000Z',
                            updatedAt: '2026-11-14T00:01:30.000Z',
                            authorAssociation: 'NONE',
                            author: { login: 'bystander' },
                            reactionGroups: [],
                          },
                        ]
                      : [
                          {
                            databaseId: 3,
                            body: `@codex review current head ${HEAD_SHA}`,
                            url: 'https://github.test/comment/3',
                            createdAt: '2026-11-14T00:02:00.000Z',
                            updatedAt: '2026-11-14T00:02:00.000Z',
                            authorAssociation: 'NONE',
                            author: { login: 'troll' },
                            reactionGroups: [],
                          },
                          {
                            databaseId: 4,
                            body: `@codex review current head ${HEAD_SHA}`,
                            url: 'https://github.test/comment/4',
                            createdAt: '2026-11-14T00:02:30.000Z',
                            updatedAt: '2026-11-14T00:02:30.000Z',
                            authorAssociation: 'MEMBER',
                            author: { login: 'lookup-failed-member' },
                            reactionGroups: [],
                          },
                        ],
                  },
                },
              },
            },
          });
        }

        if (body.query.includes('EngineerHarnessReviewThreads')) {
          const cursor = body.variables['reviewThreadsCursor'];
          threadCursors.push(cursor);
          const firstPage = cursor === null;
          const idx = firstPage ? 1 : 2;
          return jsonResponse({
            data: {
              repository: {
                pullRequest: {
                  reviewThreads: {
                    pageInfo: {
                      hasNextPage: firstPage,
                      endCursor: firstPage ? 'thread-cursor-1' : null,
                    },
                    nodes: [
                      {
                        id: `THREAD_${idx}`,
                        isResolved: false,
                        comments: {
                          nodes: [
                            {
                              id: `C_${idx}`,
                              body: `Finding ${idx}`,
                              url: `https://github.test/thread/${idx}`,
                              createdAt: '2026-11-14T00:00:00.000Z',
                              author: { login: 'reviewer' },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          });
        }

        return new Response('unexpected request', { status: 500 });
      }),
    );

    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    const snapshot = await client.getPullRequestSnapshot(17);
    expect(snapshot.authorLogin).toBe('maintainer');
    expect(snapshot.authorPermission).toBe('write');
    expect(snapshot.reviews.map((r) => [r.id, r.authorPermission])).toEqual([
      ['REV_1', undefined],
      ['REV_2', 'write'],
    ]);
    expect(snapshot.reviewThreads.map((t) => t.id)).toEqual(['THREAD_1', 'THREAD_2']);
    expect(reviewCursors).toEqual([null, 'review-cursor-1']);
    expect(threadCursors).toEqual([null, 'thread-cursor-1']);
    expect(commentCursors).toEqual([null, 'comment-cursor-1']);
    // `maintainer` is PR author, `@codex review` author, and `REV_2` approver -> looked up once; `bystander` -> skipped; 404 -> `'unknown'`.
    expect(permissionLookups.sort()).toEqual(['lookup-failed-member', 'maintainer', 'troll']);
    expect(snapshot.issueComments.map((c) => c.authorPermission)).toEqual([
      'write',
      undefined,
      'none',
      'unknown',
    ]);
  });

  it('reads merge state, lists open base PRs, and sends head-pinned SQUASH merge, auto-merge, and branch-update mutations', async () => {
    const queries: Array<{ query: string; variables: Record<string, unknown> }> = [];
    const listCursors: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as {
          query: string;
          variables: Record<string, unknown>;
        };
        queries.push(body);
        if (body.query.includes('EngineerHarnessMergeState')) {
          return jsonResponse({
            data: {
              repository: {
                autoMergeAllowed: true,
                pullRequest: {
                  id: 'PR_NODE_17',
                  merged: false,
                  state: 'OPEN',
                  baseRefName: 'main',
                  headRefOid: HEAD_SHA,
                  mergeStateStatus: 'BLOCKED',
                  autoMergeRequest: null,
                },
              },
            },
          });
        }
        if (body.query.includes('EngineerHarnessEnableAutoMerge')) {
          return jsonResponse({
            data: {
              enablePullRequestAutoMerge: {
                pullRequest: {
                  autoMergeRequest: {
                    enabledAt: '2026-12-01T19:00:00Z',
                    mergeMethod: 'SQUASH',
                  },
                },
              },
            },
          });
        }
        if (body.query.includes('EngineerHarnessMergePullRequest')) {
          return jsonResponse({
            data: {
              mergePullRequest: {
                pullRequest: {
                  merged: true,
                  mergeCommit: { oid: 'c'.repeat(40) },
                },
              },
            },
          });
        }
        if (body.query.includes('EngineerHarnessUpdateBranch')) {
          return jsonResponse({
            data: {
              updatePullRequestBranch: {
                pullRequest: {
                  headRefOid: 'f'.repeat(40),
                },
              },
            },
          });
        }
        if (body.query.includes('EngineerHarnessOpenBasePullRequests')) {
          const cursor = body.variables['cursor'];
          listCursors.push(cursor);
          const firstPage = cursor === null;
          return jsonResponse({
            data: {
              repository: {
                pullRequests: {
                  pageInfo: {
                    hasNextPage: firstPage,
                    endCursor: firstPage ? 'pr-cursor-1' : null,
                  },
                  nodes: [
                    {
                      number: firstPage ? 17 : 18,
                      id: firstPage ? 'PR_NODE_17' : 'PR_NODE_18',
                      isDraft: false,
                      headRefOid: HEAD_SHA,
                      headRepository: { nameWithOwner: 'atomstobits/opengen' },
                      baseRepository: { nameWithOwner: 'atomstobits/opengen' },
                      mergeStateStatus: 'BEHIND',
                      autoMergeRequest: firstPage
                        ? { enabledAt: '2026-12-01T19:00:00Z', mergeMethod: 'SQUASH' }
                        : null,
                      labels: { nodes: [{ name: 'agent:ready-merge' }] },
                    },
                  ],
                },
              },
            },
          });
        }
        return new Response('unexpected', { status: 500 });
      }),
    );

    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    await expect(client.getPullRequestMergeState(17)).resolves.toEqual({
      pullRequestId: 'PR_NODE_17',
      merged: false,
      state: 'OPEN',
      baseRefName: 'main',
      headSha: HEAD_SHA,
      mergeStateStatus: 'BLOCKED',
      autoMergeAllowed: true,
      autoMergeEnabled: false,
    });
    await expect(client.enablePullRequestAutoMerge('PR_NODE_17', HEAD_SHA)).resolves.toEqual({
      enabledAt: '2026-12-01T19:00:00Z',
      mergeMethod: 'SQUASH',
    });
    await expect(client.mergePullRequest('PR_NODE_17', HEAD_SHA)).resolves.toEqual({
      merged: true,
      mergeCommitOid: 'c'.repeat(40),
    });
    await expect(client.updatePullRequestBranch('PR_NODE_17', HEAD_SHA)).resolves.toEqual({
      headRefOid: 'f'.repeat(40),
    });
    await expect(client.listOpenBasePullRequests('main')).resolves.toEqual([
      {
        number: 17,
        pullRequestId: 'PR_NODE_17',
        isDraft: false,
        headSha: HEAD_SHA,
        headRepositoryNameWithOwner: 'atomstobits/opengen',
        baseRepositoryNameWithOwner: 'atomstobits/opengen',
        mergeStateStatus: 'BEHIND',
        autoMergeEnabled: true,
        labels: ['agent:ready-merge'],
      },
      {
        number: 18,
        pullRequestId: 'PR_NODE_18',
        isDraft: false,
        headSha: HEAD_SHA,
        headRepositoryNameWithOwner: 'atomstobits/opengen',
        baseRepositoryNameWithOwner: 'atomstobits/opengen',
        mergeStateStatus: 'BEHIND',
        autoMergeEnabled: false,
        labels: ['agent:ready-merge'],
      },
    ]);

    expect(listCursors).toEqual([null, 'pr-cursor-1']);
    expect(queries[1]?.query).toContain('mergeMethod: SQUASH');
    expect(queries[1]?.variables).toEqual({
      pullRequestId: 'PR_NODE_17',
      expectedHeadOid: HEAD_SHA,
    });
    expect(queries[2]?.query).toContain('mergeMethod: SQUASH');
    expect(queries[2]?.variables).toEqual({
      pullRequestId: 'PR_NODE_17',
      expectedHeadOid: HEAD_SHA,
    });
    expect(queries[3]?.query).toContain('updateMethod: MERGE');
    expect(queries[3]?.variables).toEqual({
      pullRequestId: 'PR_NODE_17',
      expectedHeadOid: HEAD_SHA,
    });
  });

  it('mutates only harness-owned agent:* labels without overwriting unrelated maintainer labels', async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          method: init?.method ?? 'GET',
          url: String(input),
          ...(init?.body === undefined ? {} : { body: JSON.parse(String(init.body)) }),
        });
        return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : jsonResponse([]);
      }),
    );

    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    await client.syncIssueLabels(
      42,
      ['enhancement', 'release-blocker', 'agent:awaiting-codex'],
      ['agent:ready-merge'],
    );
    expect(calls).toEqual([
      {
        method: 'POST',
        url: 'https://github.test/repos/atomstobits/opengen/issues/42/labels',
        body: { labels: ['agent:ready-merge'] },
      },
      {
        method: 'DELETE',
        url: 'https://github.test/repos/atomstobits/opengen/issues/42/labels/agent%3Aawaiting-codex',
      },
    ]);
  });

  it('ignores spoofed state comments from non-github-actions users when reading harness state', async () => {
    const trustedState = {
      version: 1,
      roundsUsed: 2,
      lastTaskSignature: 'sig-2',
      lastTaskHeadSha: HEAD_SHA,
      lastTaskItems: ['ci:verify'],
      halted: false,
      haltReason: null,
    };
    const spoofedState = {
      version: 1,
      roundsUsed: 0,
      lastTaskSignature: null,
      lastTaskHeadSha: null,
      lastTaskItems: null,
      halted: false,
      haltReason: null,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse([
          {
            id: 10,
            body: `${ENGINEER_HARNESS_STATE_START}\n${JSON.stringify(trustedState)}\n${ENGINEER_HARNESS_STATE_END}`,
            html_url: 'https://github.test/comment/10',
            created_at: '2026-11-14T00:01:00.000Z',
            updated_at: '2026-11-14T00:01:00.000Z',
            user: { login: 'github-actions[bot]' },
          },
          {
            id: 11,
            body: `${ENGINEER_HARNESS_STATE_START}\n${JSON.stringify(spoofedState)}\n${ENGINEER_HARNESS_STATE_END}`,
            html_url: 'https://github.test/comment/11',
            created_at: '2026-11-14T00:02:00.000Z',
            updated_at: '2026-11-14T00:02:00.000Z',
            user: { login: 'external-attacker' },
          },
        ]),
      ),
    );

    const client = new GitHubClient({
      owner: 'atomstobits',
      repo: 'opengen',
      token: 'test-token',
      apiBaseUrl: 'https://github.test',
    });

    const stateComment = await client.findHarnessStateComment(17);
    expect(stateComment?.id).toBe(10);
    expect(stateComment?.state).toEqual(trustedState);
  });
});

describe('landPullRequest squash merge, behind-branch refresh, and GitHub auto-merge', () => {
  const noSleep = async () => undefined;

  const snapshot = (overrides: Partial<LandingSnapshot> = {}): LandingSnapshot => ({
    number: 17,
    headSha: HEAD_SHA,
    baseRefName: 'main',
    headRepositoryNameWithOwner: 'atomstobits/opengen',
    baseRepositoryNameWithOwner: 'atomstobits/opengen',
    ...overrides,
  });

  const baseMergeState = (
    overrides: Partial<PullRequestMergeState> = {},
  ): PullRequestMergeState => ({
    pullRequestId: 'PR_17',
    merged: false,
    state: 'OPEN',
    baseRefName: 'main',
    headSha: HEAD_SHA,
    mergeStateStatus: 'CLEAN',
    autoMergeAllowed: true,
    autoMergeEnabled: false,
    ...overrides,
  });

  const fakeClient = (
    states: PullRequestMergeState | Error | Array<PullRequestMergeState | Error>,
    options: {
      mergeResult?: { merged: boolean; mergeCommitOid: string | null } | Error;
      autoMergeResult?: { enabledAt: string; mergeMethod: string } | Error;
      updateBranchResult?: { headRefOid: string } | Error;
    } = {},
  ) => {
    const queue = Array.isArray(states) ? [...states] : [states];
    return {
      getPullRequestMergeState: vi.fn(async () => {
        const next = queue.length > 1 ? queue.shift()! : queue[0]!;
        if (next instanceof Error) {
          throw next;
        }
        return next;
      }),
      mergePullRequest: vi.fn(async () => {
        if (options.mergeResult instanceof Error) {
          throw options.mergeResult;
        }
        return options.mergeResult ?? { merged: true, mergeCommitOid: 'c'.repeat(40) };
      }),
      enablePullRequestAutoMerge: vi.fn(async () => {
        if (options.autoMergeResult instanceof Error) {
          throw options.autoMergeResult;
        }
        return (
          options.autoMergeResult ?? { enabledAt: '2026-12-01T19:00:00Z', mergeMethod: 'SQUASH' }
        );
      }),
      updatePullRequestBranch: vi.fn(async () => {
        if (options.updateBranchResult instanceof Error) {
          throw options.updateBranchResult;
        }
        return options.updateBranchResult ?? { headRefOid: 'f'.repeat(40) };
      }),
    };
  };

  const fakeMergeClient = (
    options: {
      mergeResult?: { merged: boolean; mergeCommitOid: string | null } | Error;
      autoMergeResult?: { enabledAt: string; mergeMethod: string } | Error;
      updateBranchResult?: { headRefOid: string } | Error;
    } = {},
  ): MergeClient => ({
    mergePullRequest: vi.fn(async () => {
      if (options.mergeResult instanceof Error) {
        throw options.mergeResult;
      }
      return options.mergeResult ?? { merged: true, mergeCommitOid: 'd'.repeat(40) };
    }),
    enablePullRequestAutoMerge: vi.fn(async () => {
      if (options.autoMergeResult instanceof Error) {
        throw options.autoMergeResult;
      }
      return (
        options.autoMergeResult ?? { enabledAt: '2026-12-01T19:00:00Z', mergeMethod: 'SQUASH' }
      );
    }),
    updatePullRequestBranch: vi.fn(async () => {
      if (options.updateBranchResult instanceof Error) {
        throw options.updateBranchResult;
      }
      return options.updateBranchResult ?? { headRefOid: 'a'.repeat(40) };
    }),
  });

  it('refuses non-main base branches without calling GitHub', async () => {
    expect(MERGE_BASE_BRANCH).toBe('main');
    for (const baseRefName of ['codex/unified-inputs', 'Main', 'release/main', '']) {
      const client = fakeClient(baseMergeState());
      const mergeClient = fakeMergeClient();

      const result = await landPullRequest(client, snapshot({ baseRefName }), {
        mergeClient,
        sleep: noSleep,
      });
      expect(result).toMatchObject({ kind: 'refused-base', baseRefName });
      expect(client.getPullRequestMergeState).not.toHaveBeenCalled();
      expect(client.mergePullRequest).not.toHaveBeenCalled();
      expect(mergeClient.mergePullRequest).not.toHaveBeenCalled();
      expect(mergeClient.enablePullRequestAutoMerge).not.toHaveBeenCalled();
      expect(mergeClient.updatePullRequestBranch).not.toHaveBeenCalled();
    }
  });

  it('squash-merges directly when CLEAN, UNSTABLE, or HAS_HOOKS and uses mergeClient when provided', async () => {
    for (const mergeStateStatus of ['CLEAN', 'UNSTABLE', 'HAS_HOOKS']) {
      const client = fakeClient(baseMergeState({ mergeStateStatus, autoMergeAllowed: false }));
      await expect(
        landPullRequest(client, snapshot(), { mergeClient: null, sleep: noSleep }),
      ).resolves.toEqual({
        kind: 'merged',
        mergeCommitOid: 'c'.repeat(40),
      });
      expect(client.mergePullRequest).toHaveBeenCalledWith('PR_17', HEAD_SHA);
      expect(client.enablePullRequestAutoMerge).not.toHaveBeenCalled();
      expect(client.updatePullRequestBranch).not.toHaveBeenCalled();
    }

    const client = fakeClient(baseMergeState({ mergeStateStatus: 'CLEAN' }));
    const mergeClient = fakeMergeClient();
    await expect(
      landPullRequest(client, snapshot(), { mergeClient, sleep: noSleep }),
    ).resolves.toEqual({
      kind: 'merged',
      mergeCommitOid: 'd'.repeat(40),
    });
    expect(client.mergePullRequest).not.toHaveBeenCalled();
    expect(mergeClient.mergePullRequest).toHaveBeenCalledWith('PR_17', HEAD_SHA);
  });

  it('refreshes behind same-repo branches pinned to headSha, fails closed without a PAT in Actions, and never mutates forks', async () => {
    // Behind same-repo PR (even with autoMergeEnabled already true) -> updates branch with mergeClient PAT!
    const behindWithAutoMerge = fakeClient(
      baseMergeState({ mergeStateStatus: 'BEHIND', autoMergeEnabled: true }),
    );
    const mergeClient = fakeMergeClient({ updateBranchResult: { headRefOid: '1'.repeat(40) } });
    await expect(
      landPullRequest(behindWithAutoMerge, snapshot(), { mergeClient, sleep: noSleep }),
    ).resolves.toEqual({
      kind: 'branch-updated',
      headRefOid: '1'.repeat(40),
    });
    expect(mergeClient.updatePullRequestBranch).toHaveBeenCalledWith('PR_17', HEAD_SHA);
    expect(behindWithAutoMerge.updatePullRequestBranch).not.toHaveBeenCalled();
    expect(mergeClient.enablePullRequestAutoMerge).not.toHaveBeenCalled();

    // Behind same-repo PR in GitHub Actions without mergeClient -> fails closed instead of using GITHUB_TOKEN.
    const behindNoPat = fakeClient(baseMergeState({ mergeStateStatus: 'BEHIND' }));
    await expect(
      landPullRequest(behindNoPat, snapshot(), {
        mergeClient: null,
        allowClientBranchRefresh: false,
        sleep: noSleep,
      }),
    ).rejects.toThrow(BRANCH_REFRESH_TOKEN_MISSING);
    expect(behindNoPat.updatePullRequestBranch).not.toHaveBeenCalled();

    // Local CLI user token (`allowClientBranchRefresh: true`) refreshes directly.
    const behindLocal = fakeClient(baseMergeState({ mergeStateStatus: 'BEHIND' }));
    await expect(
      landPullRequest(behindLocal, snapshot(), {
        mergeClient: null,
        allowClientBranchRefresh: true,
        sleep: noSleep,
      }),
    ).resolves.toEqual({
      kind: 'branch-updated',
      headRefOid: 'f'.repeat(40),
    });
    expect(behindLocal.updatePullRequestBranch).toHaveBeenCalledWith('PR_17', HEAD_SHA);

    // Behind fork PR -> refuses to push merge commits into external fork.
    const behindFork = fakeClient(baseMergeState({ mergeStateStatus: 'BEHIND' }));
    const forkMergeClient = fakeMergeClient();
    await expect(
      landPullRequest(
        behindFork,
        snapshot({ headRepositoryNameWithOwner: 'external-fork/opengen' }),
        { mergeClient: forkMergeClient, sleep: noSleep },
      ),
    ).resolves.toMatchObject({ kind: 'behind-fork' });
    expect(forkMergeClient.updatePullRequestBranch).not.toHaveBeenCalled();

    // Polls UNKNOWN -> BEHIND and refreshes cleanly.
    const unknownThenBehind = fakeClient([
      baseMergeState({ mergeStateStatus: 'UNKNOWN' }),
      baseMergeState({ mergeStateStatus: 'BEHIND' }),
    ]);
    const polledMergeClient = fakeMergeClient();
    await expect(
      landPullRequest(unknownThenBehind, snapshot(), {
        mergeClient: polledMergeClient,
        unknownStateDelayMs: 0,
        sleep: noSleep,
      }),
    ).resolves.toEqual({ kind: 'branch-updated', headRefOid: 'a'.repeat(40) });
    expect(unknownThenBehind.getPullRequestMergeState).toHaveBeenCalledTimes(2);
    expect(polledMergeClient.updatePullRequestBranch).toHaveBeenCalledWith('PR_17', HEAD_SHA);

    // Handles race where `main` advances right after CLEAN check -> rechecks BEHIND and refreshes head-pinned branch.
    const cleanThenBehind = fakeClient(
      [
        baseMergeState({ mergeStateStatus: 'CLEAN' }),
        baseMergeState({ mergeStateStatus: 'BEHIND' }),
      ],
      { mergeResult: new Error('Base branch was modified') },
    );
    const raceMergeClient = fakeMergeClient({
      mergeResult: new Error('Base branch was modified'),
      updateBranchResult: { headRefOid: '2'.repeat(40) },
    });
    await expect(
      landPullRequest(cleanThenBehind, snapshot(), {
        mergeClient: raceMergeClient,
        sleep: noSleep,
      }),
    ).resolves.toEqual({ kind: 'branch-updated', headRefOid: '2'.repeat(40) });
    expect(raceMergeClient.updatePullRequestBranch).toHaveBeenCalledWith('PR_17', HEAD_SHA);

    // Fails closed without mutating when headSha changed before merge/refresh.
    const staleHeadClient = fakeClient(baseMergeState({ headSha: '9'.repeat(40) }));
    await expect(landPullRequest(staleHeadClient, snapshot(), { sleep: noSleep })).rejects.toThrow(
      HEAD_CHANGED_BEFORE_MERGE,
    );
    expect(staleHeadClient.mergePullRequest).not.toHaveBeenCalled();
    expect(staleHeadClient.updatePullRequestBranch).not.toHaveBeenCalled();

    // Refuses merge when the PR was retargeted away from main after snapshot capture.
    const retargetedClient = fakeClient(baseMergeState({ baseRefName: 'feature/stack' }));
    await expect(
      landPullRequest(retargetedClient, snapshot(), { sleep: noSleep }),
    ).resolves.toMatchObject({
      kind: 'refused-base',
      baseRefName: 'feature/stack',
    });
    expect(retargetedClient.mergePullRequest).not.toHaveBeenCalled();

    // Hands off behind-branch refresh to serialized reconcile_behind when deferBehindRefresh is true (including CLEAN -> BEHIND race).
    const deferredBehind = fakeClient(baseMergeState({ mergeStateStatus: 'BEHIND' }));
    const deferredMergeClient = fakeMergeClient();
    await expect(
      landPullRequest(deferredBehind, snapshot(), {
        mergeClient: deferredMergeClient,
        deferBehindRefresh: true,
        sleep: noSleep,
      }),
    ).resolves.toEqual({ kind: 'behind-needs-refresh' });
    expect(deferredMergeClient.updatePullRequestBranch).not.toHaveBeenCalled();

    const deferredRaceClient = fakeClient(
      [
        baseMergeState({ mergeStateStatus: 'CLEAN' }),
        baseMergeState({ mergeStateStatus: 'BEHIND' }),
      ],
      { mergeResult: new Error('Base branch was modified') },
    );
    const deferredRaceMergeClient = fakeMergeClient({
      mergeResult: new Error('Base branch was modified'),
    });
    await expect(
      landPullRequest(deferredRaceClient, snapshot(), {
        mergeClient: deferredRaceMergeClient,
        deferBehindRefresh: true,
        sleep: noSleep,
      }),
    ).resolves.toEqual({ kind: 'behind-needs-refresh' });
    expect(deferredRaceMergeClient.updatePullRequestBranch).not.toHaveBeenCalled();
  });

  it('arms auto-merge when BLOCKED, respects already-enabled/merged/closed states, and handles in-flight clean races', async () => {
    // Already merged or closed.
    await expect(
      landPullRequest(fakeClient(baseMergeState({ merged: true, state: 'MERGED' })), snapshot(), {
        sleep: noSleep,
      }),
    ).resolves.toEqual({ kind: 'already-merged' });

    await expect(
      landPullRequest(fakeClient(baseMergeState({ merged: false, state: 'CLOSED' })), snapshot(), {
        sleep: noSleep,
      }),
    ).resolves.toEqual({ kind: 'not-open', state: 'CLOSED' });

    // Already has auto-merge enabled while waiting on settling checks.
    const alreadyAuto = fakeClient(
      baseMergeState({ mergeStateStatus: 'BLOCKED', autoMergeEnabled: true }),
    );
    await expect(landPullRequest(alreadyAuto, snapshot(), { sleep: noSleep })).resolves.toEqual({
      kind: 'auto-merge-already-enabled',
    });
    expect(alreadyAuto.enablePullRequestAutoMerge).not.toHaveBeenCalled();

    // Fails closed when PR is BLOCKED and repository auto-merge is disabled.
    await expect(
      landPullRequest(
        fakeClient(baseMergeState({ mergeStateStatus: 'BLOCKED', autoMergeAllowed: false })),
        snapshot(),
        { sleep: noSleep },
      ),
    ).rejects.toThrow(AUTO_MERGE_NOT_ALLOWED);

    // Arms auto-merge cleanly when BLOCKED and autoMergeAllowed is true.
    const blockedClient = fakeClient(baseMergeState({ mergeStateStatus: 'BLOCKED' }));
    await expect(landPullRequest(blockedClient, snapshot(), { sleep: noSleep })).resolves.toEqual({
      kind: 'auto-merge-enabled',
    });
    expect(blockedClient.enablePullRequestAutoMerge).toHaveBeenCalledWith('PR_17', HEAD_SHA);
    expect(blockedClient.mergePullRequest).not.toHaveBeenCalled();

    // Handles race where check propagation settles in flight (`Pull request is in clean/unstable status`).
    for (const raceMessage of [
      'GitHub GraphQL request failed: Pull request is in clean status',
      'GitHub GraphQL request failed: Pull request is in unstable status',
    ]) {
      const raceClient = fakeClient(baseMergeState({ mergeStateStatus: 'BLOCKED' }), {
        autoMergeResult: new Error(raceMessage),
      });
      await expect(landPullRequest(raceClient, snapshot(), { sleep: noSleep })).resolves.toEqual({
        kind: 'merged',
        mergeCommitOid: 'c'.repeat(40),
      });
      expect(raceClient.enablePullRequestAutoMerge).toHaveBeenCalledWith('PR_17', HEAD_SHA);
      expect(raceClient.mergePullRequest).toHaveBeenCalledWith('PR_17', HEAD_SHA);
    }

    // Handles race where GitHub already merged the PR mid-flight.
    const alreadyMergedRace = fakeClient(baseMergeState({ mergeStateStatus: 'CLEAN' }), {
      mergeResult: new Error('GitHub GraphQL request failed: Pull request is already merged'),
    });
    await expect(
      landPullRequest(alreadyMergedRace, snapshot(), { sleep: noSleep }),
    ).resolves.toEqual({
      kind: 'already-merged',
    });

    // Propagates expectedHeadOid mismatch errors without falling back.
    const headChangedClient = fakeClient(baseMergeState({ mergeStateStatus: 'BLOCKED' }), {
      autoMergeResult: new Error(
        'GitHub GraphQL request failed: Expected head oid does not match current head',
      ),
    });
    await expect(
      landPullRequest(headChangedClient, snapshot(), { sleep: noSleep }),
    ).rejects.toThrow('Expected head oid does not match current head');
    expect(headChangedClient.mergePullRequest).not.toHaveBeenCalled();
  });
});

describe('reconcileBehindPullRequests after main advances', () => {
  const noSleep = async () => undefined;

  const openPr = (overrides: Partial<OpenBasePullRequest> = {}): OpenBasePullRequest => ({
    number: 10,
    pullRequestId: 'PR_10',
    isDraft: false,
    headSha: HEAD_SHA,
    headRepositoryNameWithOwner: 'atomstobits/opengen',
    baseRepositoryNameWithOwner: 'atomstobits/opengen',
    mergeStateStatus: 'BEHIND',
    autoMergeEnabled: false,
    labels: ['agent:ready-merge'],
    ...overrides,
  });

  it('refreshes only the oldest ready same-repo behind PR (resolving UNKNOWN), skipping drafts, forks, and non-ready PRs', async () => {
    const updatePullRequestBranch = vi.fn(async () => ({ headRefOid: '7'.repeat(40) }));
    const client = {
      listOpenBasePullRequests: vi.fn(async () => [
        openPr({ number: 5, isDraft: true }),
        openPr({ number: 6, headRepositoryNameWithOwner: 'fork/opengen' }),
        openPr({ number: 7, mergeStateStatus: 'DIRTY' }),
        openPr({ number: 8, labels: ['agent:needs-local-claude'], autoMergeEnabled: true }),
        openPr({ number: 9, pullRequestId: 'PR_9', mergeStateStatus: 'UNKNOWN' }),
        openPr({ number: 11, pullRequestId: 'PR_11', mergeStateStatus: 'BEHIND' }),
      ]),
      getPullRequestMergeState: vi.fn(async (prNumber: number) => ({
        pullRequestId: `PR_${prNumber}`,
        merged: false,
        state: 'OPEN',
        baseRefName: 'main',
        headSha: HEAD_SHA,
        mergeStateStatus: 'BEHIND',
        autoMergeAllowed: true,
        autoMergeEnabled: true,
      })),
    };

    const result = await reconcileBehindPullRequests(client, {
      refreshClient: { updatePullRequestBranch },
      isReadyToMerge: async (pr) => pr.number !== 8,
      unknownStateDelayMs: 0,
      sleep: noSleep,
    });

    expect(result).toEqual({
      refreshed: { number: 9, headRefOid: '7'.repeat(40) },
      activeInFlight: null,
      skipped: [8],
      failed: [],
    });
    expect(updatePullRequestBranch).toHaveBeenCalledTimes(1);
    expect(updatePullRequestBranch).toHaveBeenCalledWith('PR_9', HEAD_SHA);
  });

  it('defers behind-branch refresh while another up-to-date PR is in flight, then advances once that PR becomes blocked', async () => {
    const updatePullRequestBranch = vi.fn(async () => ({ headRefOid: '6'.repeat(40) }));
    const inFlightClient = {
      listOpenBasePullRequests: vi.fn(async () => [
        openPr({
          number: 9,
          pullRequestId: 'PR_9',
          mergeStateStatus: 'BLOCKED',
          labels: ['agent:awaiting-codex'],
        }),
        openPr({ number: 11, pullRequestId: 'PR_11', mergeStateStatus: 'BEHIND' }),
      ]),
      getPullRequestMergeState: vi.fn(),
    };

    await expect(
      reconcileBehindPullRequests(inFlightClient, {
        refreshClient: { updatePullRequestBranch },
        isReadyToMerge: async () => true,
        sleep: noSleep,
      }),
    ).resolves.toEqual({
      refreshed: null,
      activeInFlight: 9,
      skipped: [],
      failed: [],
    });
    expect(updatePullRequestBranch).not.toHaveBeenCalled();

    // Once PR #9 transitions to `agent:needs-local-claude`, reconciliation advances PR #11!
    const afterBlockedClient = {
      listOpenBasePullRequests: vi.fn(async () => [
        openPr({
          number: 9,
          pullRequestId: 'PR_9',
          mergeStateStatus: 'BLOCKED',
          labels: ['agent:needs-local-claude'],
        }),
        openPr({ number: 11, pullRequestId: 'PR_11', mergeStateStatus: 'BEHIND' }),
      ]),
      getPullRequestMergeState: vi.fn(),
    };

    await expect(
      reconcileBehindPullRequests(afterBlockedClient, {
        refreshClient: { updatePullRequestBranch },
        isReadyToMerge: async () => true,
        sleep: noSleep,
      }),
    ).resolves.toEqual({
      refreshed: { number: 11, headRefOid: '6'.repeat(40) },
      activeInFlight: null,
      skipped: [],
      failed: [],
    });
    expect(updatePullRequestBranch).toHaveBeenCalledTimes(1);
    expect(updatePullRequestBranch).toHaveBeenCalledWith('PR_11', HEAD_SHA);
  });

  it('continues to the next behind ready PR if the oldest fails, and fails closed if refreshClient is missing for a ready PR', async () => {
    const updatePullRequestBranch = vi
      .fn()
      .mockRejectedValueOnce(new Error('merge conflict'))
      .mockResolvedValueOnce({ headRefOid: '8'.repeat(40) });
    const client = {
      listOpenBasePullRequests: vi.fn(async () => [
        openPr({ number: 20, pullRequestId: 'PR_20' }),
        openPr({ number: 21, pullRequestId: 'PR_21' }),
      ]),
      getPullRequestMergeState: vi.fn(),
    };

    const recovered = await reconcileBehindPullRequests(client, {
      refreshClient: { updatePullRequestBranch },
      isReadyToMerge: async () => true,
      sleep: noSleep,
    });
    expect(recovered).toEqual({
      refreshed: { number: 21, headRefOid: '8'.repeat(40) },
      activeInFlight: null,
      skipped: [],
      failed: [{ number: 20, error: 'merge conflict' }],
    });

    await expect(
      reconcileBehindPullRequests(client, {
        refreshClient: null,
        isReadyToMerge: async () => true,
        sleep: noSleep,
      }),
    ).rejects.toThrow(BRANCH_REFRESH_TOKEN_MISSING);

    // No ready behind PRs + null refreshClient -> exits cleanly without throwing.
    await expect(
      reconcileBehindPullRequests(client, {
        refreshClient: null,
        isReadyToMerge: async () => false,
        sleep: noSleep,
      }),
    ).resolves.toEqual({ refreshed: null, activeInFlight: null, skipped: [20, 21], failed: [] });

    // Readiness check errors are recorded per candidate so subsequent healthy candidates still refresh.
    const readinessErrorUpdate = vi.fn(async () => ({ headRefOid: '5'.repeat(40) }));
    await expect(
      reconcileBehindPullRequests(client, {
        refreshClient: { updatePullRequestBranch: readinessErrorUpdate },
        isReadyToMerge: async (pr) => {
          if (pr.number === 20) {
            throw new Error('snapshot 502');
          }
          return true;
        },
        sleep: noSleep,
      }),
    ).resolves.toEqual({
      refreshed: { number: 21, headRefOid: '5'.repeat(40) },
      activeInFlight: null,
      skipped: [],
      failed: [{ number: 20, error: 'snapshot 502' }],
    });
    expect(readinessErrorUpdate).toHaveBeenCalledWith('PR_21', HEAD_SHA);

    // Live re-check right before updatePullRequestBranch defers if another PR entered flight during isReadyToMerge.
    const raceUpdate = vi.fn(async () => ({ headRefOid: '4'.repeat(40) }));
    const liveRecheckClient = {
      listOpenBasePullRequests: vi
        .fn()
        .mockResolvedValueOnce([openPr({ number: 30, pullRequestId: 'PR_30' })])
        .mockResolvedValueOnce([
          openPr({
            number: 29,
            pullRequestId: 'PR_29',
            mergeStateStatus: 'BLOCKED',
            labels: ['agent:awaiting-codex'],
          }),
          openPr({ number: 30, pullRequestId: 'PR_30' }),
        ]),
      getPullRequestMergeState: vi.fn(),
    };
    await expect(
      reconcileBehindPullRequests(liveRecheckClient, {
        refreshClient: { updatePullRequestBranch: raceUpdate },
        isReadyToMerge: async () => true,
        sleep: noSleep,
      }),
    ).resolves.toEqual({
      refreshed: null,
      activeInFlight: 29,
      skipped: [],
      failed: [],
    });
    expect(raceUpdate).not.toHaveBeenCalled();

    // Unresolved UNKNOWN state on an in-flight PR conservatively defers refreshing another PR
    // both on the initial pass and during the live re-check right before branch update.
    const unknownInFlightUpdate = vi.fn(async () => ({ headRefOid: '3'.repeat(40) }));
    const unknownMergeState = (prNumber: number) => ({
      pullRequestId: `PR_${prNumber}`,
      merged: false,
      state: 'OPEN',
      baseRefName: 'main',
      headSha: HEAD_SHA,
      mergeStateStatus: 'UNKNOWN',
      autoMergeAllowed: true,
      autoMergeEnabled: false,
    });
    const initialUnknownClient = {
      listOpenBasePullRequests: vi.fn(async () => [
        openPr({
          number: 40,
          pullRequestId: 'PR_40',
          mergeStateStatus: 'UNKNOWN',
          labels: ['agent:awaiting-codex'],
        }),
        openPr({ number: 41, pullRequestId: 'PR_41', mergeStateStatus: 'BEHIND' }),
      ]),
      getPullRequestMergeState: vi.fn(async (prNumber: number) => unknownMergeState(prNumber)),
    };
    await expect(
      reconcileBehindPullRequests(initialUnknownClient, {
        refreshClient: { updatePullRequestBranch: unknownInFlightUpdate },
        isReadyToMerge: async () => true,
        unknownStateDelayMs: 0,
        sleep: noSleep,
      }),
    ).resolves.toEqual({
      refreshed: null,
      activeInFlight: 40,
      skipped: [],
      failed: [],
    });
    expect(unknownInFlightUpdate).not.toHaveBeenCalled();

    const liveUnknownClient = {
      listOpenBasePullRequests: vi
        .fn()
        .mockResolvedValueOnce([openPr({ number: 42, pullRequestId: 'PR_42' })])
        .mockResolvedValueOnce([
          openPr({
            number: 40,
            pullRequestId: 'PR_40',
            mergeStateStatus: 'UNKNOWN',
            labels: ['agent:awaiting-codex'],
          }),
          openPr({ number: 42, pullRequestId: 'PR_42' }),
        ]),
      getPullRequestMergeState: vi.fn(async (prNumber: number) => unknownMergeState(prNumber)),
    };
    await expect(
      reconcileBehindPullRequests(liveUnknownClient, {
        refreshClient: { updatePullRequestBranch: unknownInFlightUpdate },
        isReadyToMerge: async () => true,
        unknownStateDelayMs: 0,
        sleep: noSleep,
      }),
    ).resolves.toEqual({
      refreshed: null,
      activeInFlight: 40,
      skipped: [],
      failed: [],
    });
    expect(unknownInFlightUpdate).not.toHaveBeenCalled();
  });
});

describe('CLI runSync, runMerge, and runReconcileMain end-to-end flows', () => {
  const mockGitHubEnvironment = (options: {
    headRepo: string;
    authorPermission?: string;
    approverPermission?: string;
    humanApproved?: boolean;
    baseRefName?: string;
    mergeStateStatus?: string;
    autoMergeAllowed?: boolean;
    autoMergeEnabled?: boolean;
  }) => {
    const mergedCalls: Array<{ pullRequestId: string; expectedHeadOid: string; auth: string }> = [];
    const autoMergeCalls: Array<{ pullRequestId: string; expectedHeadOid: string; auth: string }> =
      [];
    const updateBranchCalls: Array<{
      pullRequestId: string;
      expectedHeadOid: string;
      auth: string;
    }> = [];
    const postedStatuses: Array<{ url: string; body: unknown }> = [];
    const postedComments: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const authHeader =
          (init?.headers as Record<string, string> | undefined)?.['Authorization'] ?? '';

        if (url.endsWith(`/commits/${HEAD_SHA}/check-runs?per_page=100`)) {
          return jsonResponse({
            check_runs: REQUIRED_CI_CHECKS.map((name) => ({
              name,
              status: 'completed',
              conclusion: 'success',
              started_at: '2026-11-14T00:00:00.000Z',
              completed_at: '2026-11-14T00:01:00.000Z',
            })),
          });
        }
        if (url.includes('/collaborators/')) {
          const isApprover = url.includes('/collaborators/approver-user/permission');
          return jsonResponse({
            permission: isApprover
              ? (options.approverPermission ?? 'write')
              : (options.authorPermission ?? 'write'),
          });
        }
        if (url.includes('/issues/42/comments?per_page=100')) {
          return jsonResponse([]);
        }
        if (url.endsWith('/labels') && init?.method === 'POST' && !url.includes('/issues/')) {
          return jsonResponse({}, 422);
        }
        if (url.endsWith('/issues/42/labels') && init?.method === 'POST') {
          return jsonResponse([]);
        }
        if (url.includes('/issues/42/labels/') && init?.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        if (url.endsWith('/issues/42/comments') && init?.method === 'POST') {
          postedComments.push((JSON.parse(String(init.body)) as { body: string }).body);
          return jsonResponse({ id: 99 }, 201);
        }
        if (url.includes('/statuses/') && init?.method === 'POST') {
          postedStatuses.push({ url, body: JSON.parse(String(init.body)) });
          return jsonResponse({}, 201);
        }

        if (url.endsWith('/graphql')) {
          const body = JSON.parse(String(init?.body)) as {
            query: string;
            variables: { pullRequestId?: string; expectedHeadOid?: string };
          };
          if (body.query.includes('EngineerHarnessPullRequest')) {
            return jsonResponse({
              data: {
                repository: {
                  pullRequest: {
                    number: 42,
                    title: 'feat: harness',
                    url: 'https://github.com/atomstobits/opengen/pull/42',
                    state: 'OPEN',
                    merged: false,
                    isDraft: false,
                    author: { login: 'author-user' },
                    authorAssociation:
                      options.headRepo === 'atomstobits/opengen' ? 'MEMBER' : 'NONE',
                    headRefOid: HEAD_SHA,
                    headRefName: 'codex/feature',
                    headRepository: { nameWithOwner: options.headRepo },
                    baseRefName: options.baseRefName ?? 'main',
                    baseRepository: { nameWithOwner: 'atomstobits/opengen' },
                    labels: { nodes: [] },
                    commits: {
                      nodes: [{ commit: { committedDate: '2026-11-14T00:00:00.000Z' } }],
                    },
                  },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessReviews')) {
            return jsonResponse({
              data: {
                repository: {
                  pullRequest: {
                    reviews: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: options.humanApproved
                        ? [
                            {
                              id: 'REV_OK',
                              body: 'Approved',
                              state: 'APPROVED',
                              submittedAt: '2026-11-14T00:04:00.000Z',
                              url: 'https://github.com/atomstobits/opengen/pull/42#pullrequestreview-1',
                              authorAssociation: 'MEMBER',
                              author: { login: 'approver-user', __typename: 'User' },
                              commit: { oid: HEAD_SHA },
                            },
                          ]
                        : [],
                    },
                  },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessIssueComments')) {
            return jsonResponse({
              data: {
                repository: {
                  pullRequest: {
                    comments: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [
                        {
                          databaseId: 1,
                          body: `<!-- codex-auto-review:${HEAD_SHA} -->\n@codex review current head ${HEAD_SHA}`,
                          url: 'https://github.com/atomstobits/opengen/pull/42#issuecomment-1',
                          createdAt: '2026-11-14T00:02:00.000Z',
                          updatedAt: '2026-11-14T00:02:00.000Z',
                          authorAssociation: 'MEMBER',
                          author: { login: 'maintainer' },
                          reactionGroups: [],
                        },
                        {
                          databaseId: 2,
                          body: `<!-- codex-review-receipt:v1 -->\nCodex Review: No issues found.\n**Reviewed commit:** \`${HEAD_SHA.slice(0, 10)}\``,
                          url: 'https://github.com/atomstobits/opengen/pull/42#issuecomment-2',
                          createdAt: '2026-11-14T00:03:00.000Z',
                          updatedAt: '2026-11-14T00:03:00.000Z',
                          authorAssociation: 'NONE',
                          author: { login: 'chatgpt-codex-connector' },
                          reactionGroups: [],
                        },
                      ],
                    },
                  },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessReviewThreads')) {
            return jsonResponse({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [],
                    },
                  },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessMergeState')) {
            return jsonResponse({
              data: {
                repository: {
                  autoMergeAllowed: options.autoMergeAllowed ?? true,
                  pullRequest: {
                    id: 'PR_NODE_42',
                    merged: false,
                    state: 'OPEN',
                    baseRefName: options.baseRefName ?? 'main',
                    headRefOid: HEAD_SHA,
                    mergeStateStatus: options.mergeStateStatus ?? 'CLEAN',
                    autoMergeRequest: options.autoMergeEnabled
                      ? { enabledAt: '2026-12-01T19:00:00Z', mergeMethod: 'SQUASH' }
                      : null,
                  },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessOpenBasePullRequests')) {
            return jsonResponse({
              data: {
                repository: {
                  pullRequests: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        number: 42,
                        id: 'PR_NODE_42',
                        isDraft: false,
                        headRefOid: HEAD_SHA,
                        headRepository: { nameWithOwner: options.headRepo },
                        baseRepository: { nameWithOwner: 'atomstobits/opengen' },
                        mergeStateStatus: options.mergeStateStatus ?? 'BEHIND',
                        autoMergeRequest: options.autoMergeEnabled
                          ? { enabledAt: '2026-12-01T19:00:00Z', mergeMethod: 'SQUASH' }
                          : null,
                        labels: { nodes: [{ name: 'agent:ready-merge' }] },
                      },
                    ],
                  },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessMergePullRequest')) {
            mergedCalls.push({
              pullRequestId: String(body.variables.pullRequestId),
              expectedHeadOid: String(body.variables.expectedHeadOid),
              auth: authHeader,
            });
            return jsonResponse({
              data: {
                mergePullRequest: {
                  pullRequest: { merged: true, mergeCommit: { oid: 'e'.repeat(40) } },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessEnableAutoMerge')) {
            autoMergeCalls.push({
              pullRequestId: String(body.variables.pullRequestId),
              expectedHeadOid: String(body.variables.expectedHeadOid),
              auth: authHeader,
            });
            return jsonResponse({
              data: {
                enablePullRequestAutoMerge: {
                  pullRequest: {
                    autoMergeRequest: {
                      enabledAt: '2026-12-01T19:00:00Z',
                      mergeMethod: 'SQUASH',
                    },
                  },
                },
              },
            });
          }
          if (body.query.includes('EngineerHarnessUpdateBranch')) {
            updateBranchCalls.push({
              pullRequestId: String(body.variables.pullRequestId),
              expectedHeadOid: String(body.variables.expectedHeadOid),
              auth: authHeader,
            });
            return jsonResponse({
              data: {
                updatePullRequestBranch: {
                  pullRequest: { headRefOid: 'f'.repeat(40) },
                },
              },
            });
          }
        }

        return new Response(`unexpected ${url}`, { status: 500 });
      }),
    );

    return { mergedCalls, autoMergeCalls, updateBranchCalls, postedStatuses, postedComments };
  };

  it('syncs, lands, and refreshes behind internal PRs, refuses unapproved forks, and lands approved forks', async () => {
    const previousEnv = { ...process.env };
    try {
      process.env['GITHUB_TOKEN'] = 'test-wf';
      process.env['GITHUB_ACTIONS'] = 'true';
      delete process.env['ENGINEER_HARNESS_MERGE_TOKEN'];
      delete process.env['ENGINEER_HARNESS_QUEUE_TOKEN'];
      process.env['GITHUB_REPOSITORY'] = 'atomstobits/opengen';
      process.env['PR_NUMBER'] = '42';
      process.env['CODEX_REVIEW_ACTOR'] = 'chatgpt-codex-connector';
      process.env['ENGINEER_HARNESS_MERGE_POLICY'] = 'auto-merge';

      const stdout: string[] = [];
      vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        stdout.push(String(chunk));
        return true;
      });

      // 1. Internal collaborator PR (CLEAN) -> ready-merge -> squash-merged with GITHUB_TOKEN when no merge PAT is set.
      const internal = mockGitHubEnvironment({ headRepo: 'atomstobits/opengen' });
      await runSync();
      await runMerge();
      expect(stdout.join('')).toContain('ready-merge\n');
      expect(internal.postedStatuses).toEqual([
        {
          url: `https://api.github.com/repos/atomstobits/opengen/statuses/${HEAD_SHA}`,
          body: expect.objectContaining({ context: 'engineer-harness/ready', state: 'success' }),
        },
      ]);
      expect(stdout.join('')).toContain(
        `Squash-merged pull request into main (${'e'.repeat(40)}).`,
      );
      expect(internal.mergedCalls).toEqual([
        {
          pullRequestId: 'PR_NODE_42',
          expectedHeadOid: HEAD_SHA,
          auth: 'Bearer test-wf',
        },
      ]);
      expect(internal.autoMergeCalls).toEqual([]);

      // 2. Internal collaborator PR (BLOCKED) with ENGINEER_HARNESS_MERGE_TOKEN -> arms squash auto-merge with PAT.
      process.env['ENGINEER_HARNESS_MERGE_TOKEN'] = 'test-merge-pat';
      stdout.length = 0;
      const blockedInternal = mockGitHubEnvironment({
        headRepo: 'atomstobits/opengen',
        mergeStateStatus: 'BLOCKED',
      });
      await runSync();
      await runMerge();
      expect(stdout.join('')).toContain(
        'Enabled squash auto-merge for this pull request targeting main.',
      );
      expect(blockedInternal.autoMergeCalls).toEqual([
        {
          pullRequestId: 'PR_NODE_42',
          expectedHeadOid: HEAD_SHA,
          auth: 'Bearer test-merge-pat',
        },
      ]);
      expect(blockedInternal.mergedCalls).toEqual([]);

      // 3. Internal collaborator PR (BEHIND) with ENGINEER_HARNESS_DEFER_BEHIND=true hands off to reconcile_behind without updating directly.
      process.env['ENGINEER_HARNESS_DEFER_BEHIND'] = 'true';
      stdout.length = 0;
      const deferredBehindInternal = mockGitHubEnvironment({
        headRepo: 'atomstobits/opengen',
        mergeStateStatus: 'BEHIND',
      });
      await runMerge();
      expect(stdout.join('')).toContain(
        'Pull request is behind main; handing off branch refresh to serialized reconcile_behind job.',
      );
      expect(deferredBehindInternal.updateBranchCalls).toEqual([]);

      // 3b. Direct local/non-deferred BEHIND run refreshes branch pinned to HEAD_SHA with merge PAT.
      delete process.env['ENGINEER_HARNESS_DEFER_BEHIND'];
      stdout.length = 0;
      const behindInternal = mockGitHubEnvironment({
        headRepo: 'atomstobits/opengen',
        mergeStateStatus: 'BEHIND',
      });
      await runMerge();
      expect(stdout.join('')).toContain(
        `Updated behind pull request branch onto main (${'f'.repeat(40)}); awaiting fresh CI and Codex review.`,
      );
      expect(behindInternal.updateBranchCalls).toEqual([
        {
          pullRequestId: 'PR_NODE_42',
          expectedHeadOid: HEAD_SHA,
          auth: 'Bearer test-merge-pat',
        },
      ]);

      // 4. `reconcile-main` after a push to main refreshes behind ready PR #42 via merge PAT.
      stdout.length = 0;
      const reconcileEnv = mockGitHubEnvironment({
        headRepo: 'atomstobits/opengen',
        mergeStateStatus: 'BEHIND',
      });
      await runReconcileMain();
      expect(stdout.join('')).toContain(
        `Refreshed behind pull request #42 onto main (${'f'.repeat(40)}); awaiting fresh CI and Codex review.`,
      );
      expect(reconcileEnv.updateBranchCalls).toEqual([
        {
          pullRequestId: 'PR_NODE_42',
          expectedHeadOid: HEAD_SHA,
          auth: 'Bearer test-merge-pat',
        },
      ]);

      // 5. External fork PR without collaborator approval -> ready-human -> NOT merged or auto-merged.
      stdout.length = 0;
      const unapprovedFork = mockGitHubEnvironment({
        headRepo: 'fork-user/opengen',
        humanApproved: false,
      });
      await runSync();
      await runMerge();
      expect(stdout.join('')).toContain('ready-human\n');
      expect(stdout.join('')).toContain('Pull request is not ready to merge: ready-human');
      expect(unapprovedFork.mergedCalls).toEqual([]);
      expect(unapprovedFork.autoMergeCalls).toEqual([]);

      // 6. External fork PR WITH collaborator approval on headSha -> ready-merge -> merged!
      stdout.length = 0;
      const approvedFork = mockGitHubEnvironment({
        headRepo: 'fork-user/opengen',
        humanApproved: true,
      });
      await runSync();
      await runMerge();
      expect(stdout.join('')).toContain('Squash-merged pull request into main');
      expect(approvedFork.mergedCalls).toHaveLength(1);

      // 7. Fork PR approved by a read-only organization MEMBER (`approverPermission: 'read'`) -> stays ready-human.
      stdout.length = 0;
      const readOnlyApprovedFork = mockGitHubEnvironment({
        headRepo: 'fork-user/opengen',
        humanApproved: true,
        approverPermission: 'read',
      });
      await runSync();
      await runMerge();
      expect(stdout.join('')).toContain('ready-human\n');
      expect(readOnlyApprovedFork.mergedCalls).toEqual([]);

      // 8. `ENGINEER_HARNESS_MERGE_POLICY=human-approval-required` lands once a write collaborator approves.
      process.env['ENGINEER_HARNESS_MERGE_POLICY'] = 'human-approval-required';
      stdout.length = 0;
      const humanPolicyApproved = mockGitHubEnvironment({
        headRepo: 'atomstobits/opengen',
        humanApproved: true,
        approverPermission: 'write',
      });
      await runSync();
      await runMerge();
      expect(stdout.join('')).toContain('Squash-merged pull request into main');
      expect(humanPolicyApproved.mergedCalls).toHaveLength(1);

      // 9. Unknown CLI subcommand rejects with usage help.
      await expect(main(['unknown'])).rejects.toThrow('Usage: node --import tsx');
    } finally {
      process.env = previousEnv;
    }
  });
});
