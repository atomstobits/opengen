import { z } from 'zod';
import {
  createInitialHarnessState,
  ENGINEER_HARNESS_LABELS,
  ENGINEER_HARNESS_PR_LABELS,
  ENGINEER_HARNESS_READY_CHECK,
  hasCodexReviewRequest,
} from './controller.js';
import {
  isHarnessStateComment,
  isTrustedHarnessStateAuthor,
  parseHarnessStateComment,
} from './state-comment.js';
import type {
  CheckRunStatus,
  HarnessState,
  IssueComment,
  PullRequestReview,
  PullRequestSnapshot,
  ReadyCheckPlan,
  ReviewThread,
  ReviewThreadComment,
} from './types.js';

export interface GitHubClientOptions {
  owner: string;
  repo: string;
  token: string;
  apiBaseUrl?: string;
}

export interface HarnessStateComment {
  id: number;
  body: string;
  state: HarnessState;
}

interface LabelDefinition {
  name: (typeof ENGINEER_HARNESS_LABELS)[number];
  color: string;
  description: string;
}

export interface CreateIssueInput {
  title: string;
  body: string;
  labels: string[];
}

export interface CreatedIssue {
  number: number;
  url: string;
}

const nullableActorSchema = z
  .object({
    login: z.string().nullable(),
  })
  .nullable();

const reviewThreadCommentNodeSchema = z.object({
  id: z.string(),
  body: z.string(),
  url: z.string(),
  createdAt: z.string(),
  author: nullableActorSchema,
});

const reviewThreadNodeSchema = z.object({
  id: z.string(),
  isResolved: z.boolean(),
  comments: z.object({
    nodes: z.array(reviewThreadCommentNodeSchema),
  }),
});

const reviewNodeSchema = z.object({
  id: z.string(),
  body: z.string(),
  state: z.string(),
  submittedAt: z.string().nullable(),
  url: z.string(),
  authorAssociation: z.string(),
  author: z
    .object({
      login: z.string().nullable(),
      __typename: z.string().nullable(),
    })
    .nullable(),
  commit: z
    .object({
      oid: z.string().nullable(),
    })
    .nullable(),
});

const reactionGroupSchema = z.object({
  content: z.string(),
  users: z.object({
    nodes: z.array(
      z.object({
        login: z.string().nullable(),
      }),
    ),
  }),
});

const issueCommentNodeSchema = z.object({
  databaseId: z.number(),
  body: z.string(),
  url: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  author: nullableActorSchema,
  authorAssociation: z.string().optional(),
  reactionGroups: z.array(reactionGroupSchema).optional(),
});

const graphqlErrorsSchema = z.object({
  errors: z.array(z.object({ message: z.string() })).optional(),
});

const mergeStateGraphqlResponseSchema = z.object({
  data: z.object({
    repository: z.object({
      autoMergeAllowed: z.boolean(),
      pullRequest: z.object({
        id: z.string(),
        merged: z.boolean(),
        state: z.string(),
        baseRefName: z.string(),
        headRefOid: z.string(),
        mergeStateStatus: z.string(),
        autoMergeRequest: z
          .object({
            enabledAt: z.string(),
            mergeMethod: z.string(),
          })
          .nullable(),
      }),
    }),
  }),
});

const mergePullRequestGraphqlResponseSchema = z.object({
  data: z.object({
    mergePullRequest: z.object({
      pullRequest: z.object({
        merged: z.boolean(),
        mergeCommit: z.object({ oid: z.string() }).nullable(),
      }),
    }),
  }),
});

const enableAutoMergeGraphqlResponseSchema = z.object({
  data: z.object({
    enablePullRequestAutoMerge: z.object({
      pullRequest: z.object({
        autoMergeRequest: z
          .object({
            enabledAt: z.string(),
            mergeMethod: z.string(),
          })
          .nullable(),
      }),
    }),
  }),
});

const updateBranchGraphqlResponseSchema = z.object({
  data: z.object({
    updatePullRequestBranch: z.object({
      pullRequest: z
        .object({
          headRefOid: z.string(),
        })
        .nullable(),
    }),
  }),
});

const openBasePullRequestsGraphqlResponseSchema = z.object({
  data: z.object({
    repository: z.object({
      pullRequests: z.object({
        pageInfo: z.object({
          hasNextPage: z.boolean(),
          endCursor: z.string().nullable(),
        }),
        nodes: z.array(
          z.object({
            number: z.number(),
            id: z.string(),
            isDraft: z.boolean(),
            headRefOid: z.string(),
            headRepository: z
              .object({
                nameWithOwner: z.string().nullable(),
              })
              .nullable(),
            baseRepository: z.object({
              nameWithOwner: z.string(),
            }),
            mergeStateStatus: z.string(),
            autoMergeRequest: z
              .object({
                enabledAt: z.string(),
                mergeMethod: z.string(),
              })
              .nullable(),
            labels: z.object({
              nodes: z.array(z.object({ name: z.string() })),
            }),
          }),
        ),
      }),
    }),
  }),
});

export interface PullRequestMergeState {
  pullRequestId: string;
  merged: boolean;
  state: string;
  baseRefName: string;
  headSha: string;
  mergeStateStatus: string;
  autoMergeAllowed: boolean;
  autoMergeEnabled: boolean;
}

export interface MergedPullRequest {
  merged: boolean;
  mergeCommitOid: string | null;
}

export interface AutoMergeRequest {
  enabledAt: string;
  mergeMethod: string;
}

export interface UpdatedPullRequestBranch {
  headRefOid: string;
}

export interface OpenBasePullRequest {
  number: number;
  pullRequestId: string;
  isDraft: boolean;
  headSha: string;
  headRepositoryNameWithOwner: string | null;
  baseRepositoryNameWithOwner: string;
  mergeStateStatus: string;
  autoMergeEnabled: boolean;
  labels: string[];
}

const pageInfoSchema = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});

const pullRequestGraphqlResponseSchema = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        number: z.number(),
        title: z.string(),
        url: z.string(),
        state: z.string(),
        merged: z.boolean(),
        isDraft: z.boolean(),
        author: nullableActorSchema.optional(),
        authorAssociation: z.string().optional(),
        headRefOid: z.string(),
        headRefName: z.string(),
        headRepository: z
          .object({
            nameWithOwner: z.string().nullable(),
          })
          .nullable(),
        baseRefName: z.string(),
        baseRepository: z.object({
          nameWithOwner: z.string(),
        }),
        labels: z.object({
          nodes: z.array(z.object({ name: z.string() })),
        }),
        commits: z.object({
          nodes: z.array(
            z.object({
              commit: z.object({
                committedDate: z.string(),
              }),
            }),
          ),
        }),
      }),
    }),
  }),
});

const reviewsGraphqlResponseSchema = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        reviews: z.object({
          pageInfo: pageInfoSchema,
          nodes: z.array(reviewNodeSchema),
        }),
      }),
    }),
  }),
});

const reviewThreadsGraphqlResponseSchema = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        reviewThreads: z.object({
          pageInfo: pageInfoSchema,
          nodes: z.array(reviewThreadNodeSchema),
        }),
      }),
    }),
  }),
});

const issueCommentsGraphqlResponseSchema = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        comments: z.object({
          pageInfo: pageInfoSchema,
          nodes: z.array(issueCommentNodeSchema),
        }),
      }),
    }),
  }),
});

const issueCommentResponseSchema = z.array(
  z.object({
    id: z.number(),
    body: z.string(),
    html_url: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    user: z.object({
      login: z.string().nullable(),
    }),
  }),
);

const createdIssueResponseSchema = z.object({
  number: z.number(),
  html_url: z.string(),
});

const checkRunsResponseSchema = z.object({
  check_runs: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      started_at: z.string().nullable(),
      completed_at: z.string().nullable(),
    }),
  ),
});

const ENGINEER_HARNESS_LABEL_DEFINITIONS: LabelDefinition[] = [
  {
    name: 'agent:ready-for-local-claude',
    color: '1d76db',
    description: 'Codex plan issue is ready for local Claude Code execution.',
  },
  {
    name: 'agent:needs-local-claude',
    color: 'b60205',
    description: 'Engineer harness needs another local Claude repair round.',
  },
  {
    name: 'agent:awaiting-codex',
    color: '1d76db',
    description: 'Engineer harness is waiting for Codex review or CI.',
  },
  {
    name: 'agent:ready-human',
    color: 'fbca04',
    description: 'Automation is clean and waiting for a human approval.',
  },
  {
    name: 'agent:ready-merge',
    color: '0e8a16',
    description: 'Automation and merge policy are satisfied.',
  },
  {
    name: 'agent:halted',
    color: '5319e7',
    description: 'Engineer harness halted and needs manual intervention.',
  },
] satisfies LabelDefinition[];

const isEngineerHarnessPrLabel = (
  label: string,
): label is (typeof ENGINEER_HARNESS_PR_LABELS)[number] =>
  ENGINEER_HARNESS_PR_LABELS.some((candidateLabel) => candidateLabel === label);

const toReviewThreadComment = (
  comment: z.infer<typeof reviewThreadCommentNodeSchema>,
): ReviewThreadComment => ({
  id: comment.id,
  authorLogin: comment.author?.login ?? null,
  body: comment.body,
  url: comment.url,
  createdAt: comment.createdAt,
});

const toReviewThread = (thread: z.infer<typeof reviewThreadNodeSchema>): ReviewThread => ({
  id: thread.id,
  isResolved: thread.isResolved,
  comments: thread.comments.nodes.map(toReviewThreadComment),
});

const toPullRequestReview = (review: z.infer<typeof reviewNodeSchema>): PullRequestReview => ({
  id: review.id,
  authorLogin: review.author?.login ?? null,
  authorType: review.author?.__typename ?? null,
  authorAssociation: review.authorAssociation,
  body: review.body,
  state: review.state,
  submittedAt: review.submittedAt ?? '',
  url: review.url,
  commitOid: review.commit?.oid ?? null,
});

const collaboratorPermissionResponseSchema = z.object({ permission: z.string() });

export type OpenPullRequestFilter = 'non-draft' | 'non-draft-or-harness-labeled' | 'all';

const openPullRequestSummarySchema = z.array(
  z.object({
    number: z.number().int().positive(),
    draft: z.boolean().optional(),
    head: z
      .object({
        sha: z.string(),
      })
      .optional(),
    labels: z
      .array(
        z.object({
          name: z.string(),
        }),
      )
      .optional(),
  }),
);

const commitPullRequestSummarySchema = z.array(
  z.object({
    number: z.number().int().positive(),
    state: z.string(),
    head: z.object({
      sha: z.string(),
    }),
  }),
);

const harnessWorkflowRunsResponseSchema = z.object({
  workflow_runs: z.array(
    z.object({
      id: z.number().int().positive(),
      event: z.string(),
      status: z.string().nullable(),
      conclusion: z.string().nullable(),
      created_at: z.string().optional(),
      run_started_at: z.string().nullable().optional(),
      updated_at: z.string().optional(),
    }),
  ),
});

const workflowRunJobsResponseSchema = z.object({
  jobs: z.array(
    z.object({
      conclusion: z.string().nullable(),
    }),
  ),
});

const toGraphqlIssueComment = (comment: z.infer<typeof issueCommentNodeSchema>): IssueComment => ({
  id: comment.databaseId,
  body: comment.body,
  url: comment.url,
  authorLogin: comment.author?.login ?? null,
  createdAt: comment.createdAt,
  updatedAt: comment.updatedAt,
  ...(comment.authorAssociation === undefined
    ? {}
    : { authorAssociation: comment.authorAssociation }),
  reactionGroups:
    comment.reactionGroups?.map((group) => ({
      content: group.content,
      userLogins: group.users.nodes
        .map((user) => user.login)
        .filter((login): login is string => login !== null),
    })) ?? [],
});

const toIssueComment = (
  comment: z.infer<typeof issueCommentResponseSchema>[number],
): IssueComment => ({
  id: comment.id,
  body: comment.body,
  url: comment.html_url,
  authorLogin: comment.user.login,
  createdAt: comment.created_at,
  updatedAt: comment.updated_at,
});

const toCheckRunStatus = (
  checkRun: z.infer<typeof checkRunsResponseSchema>['check_runs'][number],
): CheckRunStatus => ({
  name: checkRun.name,
  status: checkRun.status,
  conclusion: checkRun.conclusion,
  startedAt: checkRun.started_at,
  completedAt: checkRun.completed_at,
});

const needsCommentPermissionCheck = (comment: IssueComment): boolean =>
  comment.authorLogin !== null &&
  comment.authorLogin !== 'github-actions[bot]' &&
  comment.authorLogin !== 'github-actions' &&
  hasCodexReviewRequest(comment.body);

const needsReviewPermissionCheck = (review: PullRequestReview, headSha: string): boolean =>
  review.authorType !== 'Bot' &&
  review.authorLogin !== null &&
  review.state === 'APPROVED' &&
  review.commitOid === headSha;

// GitHub refuses a longer description.
const MAX_STATUS_DESCRIPTION_LENGTH = 140;

const truncateStatusDescription = (description: string): string =>
  description.length <= MAX_STATUS_DESCRIPTION_LENGTH
    ? description
    : `${description.slice(0, MAX_STATUS_DESCRIPTION_LENGTH - 1)}…`;

const getCommitStatusState = (plan: ReadyCheckPlan): 'pending' | 'success' | 'failure' => {
  if (plan.status === 'in_progress') {
    return 'pending';
  }
  return plan.conclusion === 'success' ? 'success' : 'failure';
};

export class GitHubClient {
  private readonly owner: string;
  private readonly repo: string;
  private readonly token: string;
  private readonly apiBaseUrl: string;

  public constructor(options: GitHubClientOptions) {
    this.owner = options.owner;
    this.repo = options.repo;
    this.token = options.token;
    this.apiBaseUrl = options.apiBaseUrl ?? 'https://api.github.com';
  }

  public async getPullRequestSnapshot(prNumber: number): Promise<PullRequestSnapshot> {
    const graphqlResponse = await this.requestJson('/graphql', {
      method: 'POST',
      body: JSON.stringify({
        query: `
          query EngineerHarnessPullRequest($owner: String!, $repo: String!, $pullRequestNumber: Int!) {
            repository(owner: $owner, name: $repo) {
              pullRequest(number: $pullRequestNumber) {
                number
                title
                url
                state
                merged
                isDraft
                author {
                  login
                }
                authorAssociation
                headRefOid
                headRefName
                headRepository {
                  nameWithOwner
                }
                baseRefName
                baseRepository {
                  nameWithOwner
                }
                labels(first: 100) {
                  nodes {
                    name
                  }
                }
                commits(last: 1) {
                  nodes {
                    commit {
                      committedDate
                    }
                  }
                }
              }
            }
          }
        `,
        variables: {
          owner: this.owner,
          repo: this.repo,
          pullRequestNumber: prNumber,
        },
      }),
    });

    const parsedResponse = pullRequestGraphqlResponseSchema.parse(graphqlResponse);
    const pullRequest = parsedResponse.data.repository.pullRequest;
    const [ciChecks, listedComments, reviewThreads, listedReviews] = await Promise.all([
      this.getCheckRuns(pullRequest.headRefOid),
      this.listGraphqlIssueComments(prNumber),
      this.listReviewThreads(prNumber),
      this.listReviews(prNumber),
    ]);

    const headRepositoryNameWithOwner = pullRequest.headRepository?.nameWithOwner ?? null;
    const baseRepositoryNameWithOwner = pullRequest.baseRepository.nameWithOwner;
    const prAuthorLogin = pullRequest.author?.login ?? null;
    const shouldLookupPrAuthor =
      prAuthorLogin !== null && headRepositoryNameWithOwner === baseRepositoryNameWithOwner;

    const loginsToCheck = [
      ...new Set([
        ...(shouldLookupPrAuthor ? [prAuthorLogin] : []),
        ...listedComments
          .filter(needsCommentPermissionCheck)
          .flatMap((comment) => (comment.authorLogin === null ? [] : [comment.authorLogin])),
        ...listedReviews
          .filter((review) => needsReviewPermissionCheck(review, pullRequest.headRefOid))
          .flatMap((review) => (review.authorLogin === null ? [] : [review.authorLogin])),
      ]),
    ];
    const permissions = await this.lookupCollaboratorPermissions(loginsToCheck);

    const issueComments = listedComments.map((comment) => {
      const permission =
        comment.authorLogin !== null && needsCommentPermissionCheck(comment)
          ? permissions.get(comment.authorLogin)
          : undefined;
      return permission === undefined ? comment : { ...comment, authorPermission: permission };
    });

    const reviews = listedReviews.map((review) => {
      const permission =
        review.authorLogin !== null && needsReviewPermissionCheck(review, pullRequest.headRefOid)
          ? permissions.get(review.authorLogin)
          : undefined;
      return permission === undefined ? review : { ...review, authorPermission: permission };
    });

    const authorPermission =
      shouldLookupPrAuthor && prAuthorLogin !== null ? permissions.get(prAuthorLogin) : undefined;

    return {
      number: pullRequest.number,
      title: pullRequest.title,
      url: pullRequest.url,
      state: pullRequest.state,
      merged: pullRequest.merged,
      isDraft: pullRequest.isDraft,
      headSha: pullRequest.headRefOid,
      headCommittedAt: pullRequest.commits.nodes[0]?.commit.committedDate ?? '',
      headRefName: pullRequest.headRefName,
      headRepositoryNameWithOwner,
      baseRefName: pullRequest.baseRefName,
      baseRepositoryNameWithOwner,
      ...(pullRequest.author === undefined ? {} : { authorLogin: prAuthorLogin }),
      ...(pullRequest.authorAssociation === undefined
        ? {}
        : { authorAssociation: pullRequest.authorAssociation }),
      ...(authorPermission === undefined ? {} : { authorPermission }),
      labels: pullRequest.labels.nodes.map((label) => label.name),
      reviewThreads,
      reviews,
      issueComments,
      ciChecks,
    };
  }

  public async findHarnessStateComment(prNumber: number): Promise<HarnessStateComment | null> {
    const issueComments = await this.listIssueComments(prNumber);
    const existingComment = issueComments
      .slice()
      .reverse()
      .find(
        (comment) =>
          isTrustedHarnessStateAuthor(comment.authorLogin) && isHarnessStateComment(comment.body),
      );

    if (existingComment === undefined) {
      return null;
    }

    const parsedState =
      parseHarnessStateComment(existingComment.body) ?? createInitialHarnessState();
    return {
      id: existingComment.id,
      body: existingComment.body,
      state: parsedState,
    };
  }

  public async upsertHarnessStateComment(
    prNumber: number,
    existingCommentId: number | null,
    body: string,
    existingBody?: string,
  ): Promise<boolean> {
    if (existingCommentId === null) {
      await this.requestJson(`/repos/${this.owner}/${this.repo}/issues/${prNumber}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      return true;
    }

    if (existingBody !== undefined && existingBody === body) {
      return false;
    }

    await this.requestJson(
      `/repos/${this.owner}/${this.repo}/issues/comments/${existingCommentId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ body }),
      },
    );
    return true;
  }

  public async listOpenPullRequestNumbers(
    baseBranch: string | null = null,
    filter: OpenPullRequestFilter = 'non-draft',
  ): Promise<number[]> {
    const numbers: number[] = [];
    const seen = new Set<number>();
    const baseQuery = baseBranch !== null ? `&base=${encodeURIComponent(baseBranch)}` : '';
    for (let page = 1; ; page += 1) {
      const response = await this.requestJson(
        `/repos/${this.owner}/${this.repo}/pulls?state=open${baseQuery}&per_page=100&page=${page}`,
        { method: 'GET' },
      );
      const pullRequests = openPullRequestSummarySchema.parse(response);
      for (const pullRequest of pullRequests) {
        const isDraft = pullRequest.draft === true;
        const hasHarnessLabel = (pullRequest.labels ?? []).some((label) =>
          isEngineerHarnessPrLabel(label.name),
        );
        const includePullRequest =
          filter === 'all' ||
          !isDraft ||
          (filter === 'non-draft-or-harness-labeled' && hasHarnessLabel);
        if (includePullRequest && !seen.has(pullRequest.number)) {
          seen.add(pullRequest.number);
          numbers.push(pullRequest.number);
        }
      }
      if (pullRequests.length < 100) {
        return numbers;
      }
    }
  }

  public async listOpenPullRequestNumbersForBranch(
    headOwner: string,
    headBranch: string,
    headSha?: string,
  ): Promise<number[]> {
    const normalizedOwner = headOwner.trim();
    const normalizedBranch = headBranch.trim();
    if (normalizedOwner === '' || normalizedBranch === '') {
      return [];
    }
    const response = await this.requestJson(
      `/repos/${this.owner}/${this.repo}/pulls?state=open&head=${encodeURIComponent(`${normalizedOwner}:${normalizedBranch}`)}&per_page=20`,
      { method: 'GET' },
    );
    const pullRequests = openPullRequestSummarySchema.parse(response);
    if (pullRequests.length === 0) {
      return [];
    }
    const normalizedSha = headSha?.trim().toLowerCase() ?? '';
    const matching =
      normalizedSha !== ''
        ? pullRequests.find((pr) => pr.head?.sha.toLowerCase() === normalizedSha)
        : undefined;
    const chosen = matching ?? pullRequests[0];
    return chosen === undefined ? [] : [chosen.number];
  }

  public async listOpenPullRequestNumbersForCommit(commitSha: string): Promise<number[]> {
    const normalizedSha = commitSha.trim().toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(normalizedSha)) {
      throw new Error(`Invalid commit SHA: ${commitSha}`);
    }
    const numbers: number[] = [];
    const seen = new Set<number>();
    for (let page = 1; ; page += 1) {
      const response = await this.requestJson(
        `/repos/${this.owner}/${this.repo}/commits/${normalizedSha}/pulls?per_page=100&page=${page}`,
        { method: 'GET' },
      );
      const pullRequests = commitPullRequestSummarySchema.parse(response);
      for (const pullRequest of pullRequests) {
        if (pullRequest.state === 'open' && !seen.has(pullRequest.number)) {
          seen.add(pullRequest.number);
          numbers.push(pullRequest.number);
        }
      }
      if (pullRequests.length < 100) {
        return numbers;
      }
    }
  }

  private async hasSuccessfulWorkflowJob(runId: number): Promise<boolean> {
    const response = await this.requestJson(
      `/repos/${this.owner}/${this.repo}/actions/runs/${runId}/jobs?per_page=10`,
      { method: 'GET' },
    );
    const { jobs } = workflowRunJobsResponseSchema.parse(response);
    return jobs.some((job) => job.conclusion === 'success');
  }

  public async listSupersededHarnessRunEvents(
    currentRunId: number,
    maxPages = 5,
    maxSuccessJobChecks = 25,
  ): Promise<string[]> {
    if (!Number.isSafeInteger(currentRunId) || currentRunId < 1) {
      throw new Error(`Invalid workflow run ID: ${String(currentRunId)}`);
    }
    const parseTimestampMs = (value: string | null | undefined): number | null => {
      if (value === undefined || value === null || value === '') {
        return null;
      }
      const parsed = Date.parse(value);
      return Number.isNaN(parsed) ? null : parsed;
    };
    const unprocessedEvents = new Set<string>();
    let successJobChecks = 0;
    let cleanBoundaryStartMs: number | null = null;
    for (let page = 1; page <= maxPages; page += 1) {
      // Do not filter by `branch=main`: pull_request_target runs record the PR's
      // head_branch while still executing from the default branch under the same lock.
      const response = await this.requestJson(
        `/repos/${this.owner}/${this.repo}/actions/workflows/engineer-harness.yml/runs?status=completed&per_page=100&page=${page}`,
        { method: 'GET' },
      );
      const { workflow_runs: runs } = harnessWorkflowRunsResponseSchema.parse(response);
      const orderedRuns = runs.slice().sort((left, right) => right.id - left.id);
      for (const run of orderedRuns) {
        if (run.id >= currentRunId) {
          continue;
        }
        if (run.conclusion === 'skipped') {
          continue;
        }
        if (cleanBoundaryStartMs !== null) {
          // A lower-ID pending run can be cancelled AFTER a higher-ID run acquired the lock and
          // started executing. Keep any non-success run updated at or after that clean run started.
          if (run.conclusion !== 'success') {
            const runUpdatedMs = parseTimestampMs(run.updated_at ?? run.created_at);
            if (runUpdatedMs === null || runUpdatedMs >= cleanBoundaryStartMs) {
              unprocessedEvents.add(run.event);
            }
          }
          continue;
        }
        if (run.conclusion === 'success') {
          // A job-level `if: false` skip can still report workflow-level conclusion="success".
          // Only a run with an executed successful job establishes a clean recovery boundary.
          if (successJobChecks >= maxSuccessJobChecks) {
            unprocessedEvents.add('workflow_dispatch');
            unprocessedEvents.add('push');
            return [...unprocessedEvents];
          }
          successJobChecks += 1;
          if (!(await this.hasSuccessfulWorkflowJob(run.id))) {
            continue;
          }
          const startedAtMs = parseTimestampMs(run.run_started_at ?? run.created_at);
          if (startedAtMs === null) {
            return [...unprocessedEvents];
          }
          cleanBoundaryStartMs = startedAtMs;
          continue;
        }
        // Cancelled, failed, timed-out, or other non-success completed runs do not establish a
        // recovery boundary: retain their event and keep walking back to the last clean run.
        unprocessedEvents.add(run.event);
      }
      if (runs.length < 100) {
        return [...unprocessedEvents];
      }
      if (cleanBoundaryStartMs !== null) {
        const oldestOnPage = orderedRuns[orderedRuns.length - 1];
        const oldestCreatedMs = parseTimestampMs(oldestOnPage?.created_at);
        if (oldestCreatedMs === null || oldestCreatedMs < cleanBoundaryStartMs - 60 * 60 * 1000) {
          return [...unprocessedEvents];
        }
      }
    }
    if (cleanBoundaryStartMs !== null) {
      return [...unprocessedEvents];
    }
    unprocessedEvents.add('workflow_dispatch');
    unprocessedEvents.add('push');
    return [...unprocessedEvents];
  }

  public async createIssueComment(prNumber: number, body: string): Promise<void> {
    await this.requestJson(`/repos/${this.owner}/${this.repo}/issues/${prNumber}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  }

  public async createIssue(input: CreateIssueInput): Promise<CreatedIssue> {
    const response = await this.requestJson(`/repos/${this.owner}/${this.repo}/issues`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
    const parsedResponse = createdIssueResponseSchema.parse(response);

    return {
      number: parsedResponse.number,
      url: parsedResponse.html_url,
    };
  }

  public async ensureHarnessLabels(): Promise<void> {
    for (const definition of ENGINEER_HARNESS_LABEL_DEFINITIONS) {
      await this.requestJson(
        `/repos/${this.owner}/${this.repo}/labels`,
        {
          method: 'POST',
          body: JSON.stringify(definition),
        },
        [201, 422],
      );
    }
  }

  public async syncIssueLabels(
    prNumber: number,
    currentLabels: string[],
    desiredAgentLabels: string[],
  ): Promise<void> {
    const desiredSet = new Set(desiredAgentLabels.filter(isEngineerHarnessPrLabel));
    const currentAgentSet = new Set<string>(currentLabels.filter(isEngineerHarnessPrLabel));

    const labelsToAdd = [...desiredSet].filter((label) => !currentAgentSet.has(label));
    const labelsToRemove = ENGINEER_HARNESS_PR_LABELS.filter(
      (label) => currentAgentSet.has(label) && !desiredSet.has(label),
    );

    if (labelsToAdd.length > 0) {
      await this.requestJson(
        `/repos/${this.owner}/${this.repo}/issues/${prNumber}/labels`,
        {
          method: 'POST',
          body: JSON.stringify({ labels: labelsToAdd }),
        },
        [200, 201],
      );
    }

    for (const label of labelsToRemove) {
      await this.requestJson(
        `/repos/${this.owner}/${this.repo}/issues/${prNumber}/labels/${encodeURIComponent(label)}`,
        { method: 'DELETE' },
        [200, 204, 404],
      );
    }
  }

  /**
   * Reports readiness as a commit status. Do not post a check run instead: one made with
   * `GITHUB_TOKEN` lands on any older workflow run of the commit, and GitHub ignores it as soon as
   * that workflow has a newer run (a draft marked ready, a reopened pull request). Do not post both
   * either, because a check run and a status with the same name must then both pass.
   */
  public async reportReadyStatus(
    headSha: string,
    plan: ReadyCheckPlan,
    targetUrl: string | null,
  ): Promise<void> {
    await this.requestJson(`/repos/${this.owner}/${this.repo}/statuses/${headSha}`, {
      method: 'POST',
      body: JSON.stringify({
        context: ENGINEER_HARNESS_READY_CHECK,
        state: getCommitStatusState(plan),
        description: truncateStatusDescription(`${plan.title}: ${plan.summary}`),
        target_url: targetUrl ?? undefined,
      }),
    });
  }

  public async getPullRequestMergeState(prNumber: number): Promise<PullRequestMergeState> {
    const response = await this.requestGraphql(
      `
        query EngineerHarnessMergeState(
          $owner: String!
          $repo: String!
          $pullRequestNumber: Int!
        ) {
          repository(owner: $owner, name: $repo) {
            autoMergeAllowed
            pullRequest(number: $pullRequestNumber) {
              id
              merged
              state
              baseRefName
              headRefOid
              mergeStateStatus
              autoMergeRequest {
                enabledAt
                mergeMethod
              }
            }
          }
        }
      `,
      {
        owner: this.owner,
        repo: this.repo,
        pullRequestNumber: prNumber,
      },
    );
    const repository = mergeStateGraphqlResponseSchema.parse(response).data.repository;
    return {
      pullRequestId: repository.pullRequest.id,
      merged: repository.pullRequest.merged,
      state: repository.pullRequest.state,
      baseRefName: repository.pullRequest.baseRefName,
      headSha: repository.pullRequest.headRefOid,
      mergeStateStatus: repository.pullRequest.mergeStateStatus,
      autoMergeAllowed: repository.autoMergeAllowed,
      autoMergeEnabled: repository.pullRequest.autoMergeRequest !== null,
    };
  }

  public async listOpenBasePullRequests(baseRefName: string): Promise<OpenBasePullRequest[]> {
    const pullRequests: OpenBasePullRequest[] = [];
    let cursor: string | null = null;

    while (true) {
      const response = await this.requestGraphql(
        `
          query EngineerHarnessOpenBasePullRequests(
            $owner: String!
            $repo: String!
            $baseRefName: String!
            $cursor: String
          ) {
            repository(owner: $owner, name: $repo) {
              pullRequests(
                states: [OPEN]
                baseRefName: $baseRefName
                first: 100
                after: $cursor
                orderBy: { field: CREATED_AT, direction: ASC }
              ) {
                pageInfo {
                  hasNextPage
                  endCursor
                }
                nodes {
                  number
                  id
                  isDraft
                  headRefOid
                  headRepository {
                    nameWithOwner
                  }
                  baseRepository {
                    nameWithOwner
                  }
                  mergeStateStatus
                  autoMergeRequest {
                    enabledAt
                    mergeMethod
                  }
                  labels(first: 100) {
                    nodes {
                      name
                    }
                  }
                }
              }
            }
          }
        `,
        {
          owner: this.owner,
          repo: this.repo,
          baseRefName,
          cursor,
        },
      );

      const page =
        openBasePullRequestsGraphqlResponseSchema.parse(response).data.repository.pullRequests;
      for (const node of page.nodes) {
        pullRequests.push({
          number: node.number,
          pullRequestId: node.id,
          isDraft: node.isDraft,
          headSha: node.headRefOid,
          headRepositoryNameWithOwner: node.headRepository?.nameWithOwner ?? null,
          baseRepositoryNameWithOwner: node.baseRepository.nameWithOwner,
          mergeStateStatus: node.mergeStateStatus,
          autoMergeEnabled: node.autoMergeRequest !== null,
          labels: node.labels.nodes.map((label) => label.name),
        });
      }

      if (!page.pageInfo.hasNextPage) {
        break;
      }

      cursor = page.pageInfo.endCursor;
      if (cursor === null) {
        throw new Error('GitHub reported more open pull requests without a pagination cursor.');
      }
    }

    return pullRequests;
  }

  public async updatePullRequestBranch(
    pullRequestId: string,
    expectedHeadOid: string,
  ): Promise<UpdatedPullRequestBranch> {
    const response = await this.requestGraphql(
      `
        mutation EngineerHarnessUpdateBranch(
          $pullRequestId: ID!
          $expectedHeadOid: GitObjectID!
        ) {
          updatePullRequestBranch(
            input: {
              pullRequestId: $pullRequestId
              expectedHeadOid: $expectedHeadOid
              updateMethod: MERGE
            }
          ) {
            pullRequest {
              headRefOid
            }
          }
        }
      `,
      { pullRequestId, expectedHeadOid },
    );
    const pullRequest =
      updateBranchGraphqlResponseSchema.parse(response).data.updatePullRequestBranch.pullRequest;
    if (pullRequest === null) {
      throw new Error('GitHub accepted the branch update request but returned no pull request.');
    }
    return { headRefOid: pullRequest.headRefOid };
  }

  public async mergePullRequest(
    pullRequestId: string,
    expectedHeadOid: string,
  ): Promise<MergedPullRequest> {
    const response = await this.requestGraphql(
      `
        mutation EngineerHarnessMergePullRequest(
          $pullRequestId: ID!
          $expectedHeadOid: GitObjectID!
        ) {
          mergePullRequest(
            input: {
              pullRequestId: $pullRequestId
              expectedHeadOid: $expectedHeadOid
              mergeMethod: SQUASH
            }
          ) {
            pullRequest {
              merged
              mergeCommit {
                oid
              }
            }
          }
        }
      `,
      { pullRequestId, expectedHeadOid },
    );
    const pullRequest =
      mergePullRequestGraphqlResponseSchema.parse(response).data.mergePullRequest.pullRequest;
    if (!pullRequest.merged) {
      throw new Error(
        'GitHub accepted the merge request but did not report the pull request as merged.',
      );
    }
    return {
      merged: pullRequest.merged,
      mergeCommitOid: pullRequest.mergeCommit?.oid ?? null,
    };
  }

  public async enablePullRequestAutoMerge(
    pullRequestId: string,
    expectedHeadOid: string,
  ): Promise<AutoMergeRequest> {
    const response = await this.requestGraphql(
      `
        mutation EngineerHarnessEnableAutoMerge(
          $pullRequestId: ID!
          $expectedHeadOid: GitObjectID!
        ) {
          enablePullRequestAutoMerge(
            input: {
              pullRequestId: $pullRequestId
              expectedHeadOid: $expectedHeadOid
              mergeMethod: SQUASH
            }
          ) {
            pullRequest {
              autoMergeRequest {
                enabledAt
                mergeMethod
              }
            }
          }
        }
      `,
      { pullRequestId, expectedHeadOid },
    );
    const autoMergeRequest =
      enableAutoMergeGraphqlResponseSchema.parse(response).data.enablePullRequestAutoMerge
        .pullRequest.autoMergeRequest;
    if (autoMergeRequest === null) {
      throw new Error('GitHub accepted the auto-merge request but returned no autoMergeRequest.');
    }
    return autoMergeRequest;
  }

  private async lookupCollaboratorPermissions(logins: string[]): Promise<Map<string, string>> {
    const permissions = new Map<string, string>();
    if (logins.length === 0) {
      return permissions;
    }

    await Promise.all(
      logins.map(async (login) => {
        try {
          const response = await this.requestJson(
            `/repos/${this.owner}/${this.repo}/collaborators/${encodeURIComponent(login)}/permission`,
            { method: 'GET' },
          );
          permissions.set(login, collaboratorPermissionResponseSchema.parse(response).permission);
        } catch (error) {
          permissions.set(login, 'unknown');
          console.error(
            `engineer-harness: no repository permission read for ${login}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }),
    );

    return permissions;
  }

  private async listIssueComments(prNumber: number): Promise<IssueComment[]> {
    const comments: IssueComment[] = [];
    let page = 1;

    while (true) {
      const response = await this.requestJson(
        `/repos/${this.owner}/${this.repo}/issues/${prNumber}/comments?per_page=100&page=${page}`,
        {
          method: 'GET',
        },
      );

      const pageComments = issueCommentResponseSchema.parse(response).map(toIssueComment);
      comments.push(...pageComments);

      if (pageComments.length < 100) {
        break;
      }

      page += 1;
    }

    return comments;
  }

  private async listGraphqlIssueComments(prNumber: number): Promise<IssueComment[]> {
    const comments: IssueComment[] = [];
    let cursor: string | null = null;

    while (true) {
      const response = await this.requestJson('/graphql', {
        method: 'POST',
        body: JSON.stringify({
          query: `
            query EngineerHarnessIssueComments(
              $owner: String!
              $repo: String!
              $pullRequestNumber: Int!
              $commentsCursor: String
            ) {
              repository(owner: $owner, name: $repo) {
                pullRequest(number: $pullRequestNumber) {
                  comments(first: 100, after: $commentsCursor) {
                    pageInfo {
                      hasNextPage
                      endCursor
                    }
                    nodes {
                      databaseId
                      body
                      url
                      createdAt
                      updatedAt
                      authorAssociation
                      author {
                        login
                      }
                      reactionGroups {
                        content
                        users(first: 100) {
                          nodes {
                            login
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          `,
          variables: {
            owner: this.owner,
            repo: this.repo,
            pullRequestNumber: prNumber,
            commentsCursor: cursor,
          },
        }),
      });

      const parsedResponse = issueCommentsGraphqlResponseSchema.parse(response);
      const page = parsedResponse.data.repository.pullRequest.comments;
      comments.push(...page.nodes.map(toGraphqlIssueComment));

      if (!page.pageInfo.hasNextPage) {
        break;
      }

      cursor = page.pageInfo.endCursor;
      if (cursor === null) {
        throw new Error('GitHub reported more issue comments without a pagination cursor.');
      }
    }

    return comments;
  }

  private async listReviewThreads(prNumber: number): Promise<ReviewThread[]> {
    const reviewThreads: ReviewThread[] = [];
    let cursor: string | null = null;

    while (true) {
      const response = await this.requestJson('/graphql', {
        method: 'POST',
        body: JSON.stringify({
          query: `
            query EngineerHarnessReviewThreads(
              $owner: String!
              $repo: String!
              $pullRequestNumber: Int!
              $reviewThreadsCursor: String
            ) {
              repository(owner: $owner, name: $repo) {
                pullRequest(number: $pullRequestNumber) {
                  reviewThreads(first: 100, after: $reviewThreadsCursor) {
                    pageInfo {
                      hasNextPage
                      endCursor
                    }
                    nodes {
                      id
                      isResolved
                      comments(first: 1) {
                        nodes {
                          id
                          body
                          url
                          createdAt
                          author {
                            login
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          `,
          variables: {
            owner: this.owner,
            repo: this.repo,
            pullRequestNumber: prNumber,
            reviewThreadsCursor: cursor,
          },
        }),
      });

      const parsedResponse = reviewThreadsGraphqlResponseSchema.parse(response);
      const page = parsedResponse.data.repository.pullRequest.reviewThreads;
      reviewThreads.push(...page.nodes.map(toReviewThread));

      if (!page.pageInfo.hasNextPage) {
        break;
      }

      cursor = page.pageInfo.endCursor;
      if (cursor === null) {
        throw new Error('GitHub reported more review threads without a pagination cursor.');
      }
    }

    return reviewThreads;
  }

  private async listReviews(prNumber: number): Promise<PullRequestReview[]> {
    const reviews: PullRequestReview[] = [];
    let cursor: string | null = null;

    while (true) {
      const response = await this.requestJson('/graphql', {
        method: 'POST',
        body: JSON.stringify({
          query: `
            query EngineerHarnessReviews(
              $owner: String!
              $repo: String!
              $pullRequestNumber: Int!
              $reviewsCursor: String
            ) {
              repository(owner: $owner, name: $repo) {
                pullRequest(number: $pullRequestNumber) {
                  reviews(
                    first: 100
                    after: $reviewsCursor
                    states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]
                  ) {
                    pageInfo {
                      hasNextPage
                      endCursor
                    }
                    nodes {
                      id
                      body
                      state
                      submittedAt
                      url
                      authorAssociation
                      author {
                        login
                        __typename
                      }
                      commit {
                        oid
                      }
                    }
                  }
                }
              }
            }
          `,
          variables: {
            owner: this.owner,
            repo: this.repo,
            pullRequestNumber: prNumber,
            reviewsCursor: cursor,
          },
        }),
      });

      const parsedResponse = reviewsGraphqlResponseSchema.parse(response);
      const page = parsedResponse.data.repository.pullRequest.reviews;
      reviews.push(...page.nodes.map(toPullRequestReview));

      if (!page.pageInfo.hasNextPage) {
        break;
      }

      cursor = page.pageInfo.endCursor;
      if (cursor === null) {
        throw new Error('GitHub reported more reviews without a pagination cursor.');
      }
    }

    return reviews;
  }

  private async getCheckRuns(headSha: string): Promise<CheckRunStatus[]> {
    const checkRuns: CheckRunStatus[] = [];
    let page = 1;

    while (true) {
      const suffix = page === 1 ? 'per_page=100' : `per_page=100&page=${page}`;
      const response = await this.requestJson(
        `/repos/${this.owner}/${this.repo}/commits/${headSha}/check-runs?${suffix}`,
        {
          method: 'GET',
        },
      );

      const pageRuns = checkRunsResponseSchema.parse(response).check_runs.map(toCheckRunStatus);
      checkRuns.push(...pageRuns);

      if (pageRuns.length < 100) {
        break;
      }

      page += 1;
    }

    return checkRuns;
  }

  private async requestGraphql(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<unknown> {
    const response = await this.requestJson('/graphql', {
      method: 'POST',
      body: JSON.stringify({ query, variables }),
    });
    const errors = graphqlErrorsSchema.parse(response).errors ?? [];
    if (errors.length > 0) {
      throw new Error(
        `GitHub GraphQL request failed: ${errors.map((error) => error.message).join('; ')}`,
      );
    }
    return response;
  }

  private async requestJson(
    path: string,
    init: RequestInit,
    allowedStatusCodes: number[] = [200, 201],
  ): Promise<unknown> {
    const response = await fetch(`${this.apiBaseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        Accept: 'application/vnd.github+json',
        ...init.headers,
      },
    });

    if (!allowedStatusCodes.includes(response.status)) {
      const responseText = await response.text();
      throw new Error(
        `GitHub API request failed (${response.status} ${response.statusText}): ${responseText}`,
      );
    }

    if (response.status === 204) {
      return {};
    }

    return response.json();
  }
}
