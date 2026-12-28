import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hasCodexReviewRequest,
  REQUIRED_CI_CHECKS,
} from '../scripts/engineer-harness/src/controller.js';

const repoRoot = resolve(import.meta.dirname, '..');
const harnessWorkflow = readFileSync(
  resolve(repoRoot, '.github/workflows/engineer-harness.yml'),
  'utf8',
);
const forkReviewWorkflow = readFileSync(
  resolve(repoRoot, '.github/workflows/engineer-harness-fork-review.yml'),
  'utf8',
);
const baseEditWorkflow = readFileSync(
  resolve(repoRoot, '.github/workflows/engineer-harness-base-edit.yml'),
  'utf8',
);
const autoReviewWorkflow = readFileSync(
  resolve(repoRoot, '.github/workflows/codex-auto-review.yml'),
  'utf8',
);
const checkWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/check.yml'), 'utf8');
const provenanceWorkflow = readFileSync(
  resolve(repoRoot, '.github/workflows/provenance.yml'),
  'utf8',
);
const controllerSource = readFileSync(
  resolve(repoRoot, 'scripts/engineer-harness/src/controller.ts'),
  'utf8',
);

const syncSection = harnessWorkflow.slice(
  harnessWorkflow.indexOf('\n  sync:\n'),
  harnessWorkflow.indexOf('\n  reconcile_behind:\n'),
);
const reconcileSection = harnessWorkflow.slice(harnessWorkflow.indexOf('\n  reconcile_behind:\n'));
const jobCondition = (
  syncSection.match(/^ {4}if: >-\n {6}\$\{\{\n([\s\S]*?)\n {6}\}\}\n/m)?.[1] ?? ''
)
  .replace(/\s+/g, ' ')
  .trim();

const actorClause = (field: string): string =>
  `${field} == (vars.CODEX_REVIEW_ACTOR || 'chatgpt-codex-connector') || ${field} == format('{0}[bot]', vars.CODEX_REVIEW_ACTOR || 'chatgpt-codex-connector')`;

describe('engineer-harness.yml workflow contract and security invariants', () => {
  it('triggers on base-branch edits, Checks, and fork review signals while filtering noisy or unprivileged fork runs', () => {
    const onBlock = harnessWorkflow.slice(
      harnessWorkflow.indexOf('\non:\n'),
      harnessWorkflow.indexOf('\npermissions:\n'),
    );
    expect([...onBlock.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1])).toEqual([
      'workflow_dispatch',
      'push',
      'pull_request_target',
      'pull_request_review',
      'pull_request_review_comment',
      'issue_comment',
      'workflow_run',
    ]);
    expect(onBlock).toMatch(/push:\n {4}branches: \[main\]\n/);
    expect(onBlock).toMatch(
      /pull_request_target:\n {4}types: \[opened, synchronize, reopened, ready_for_review, closed, converted_to_draft\]\n/,
    );
    expect(onBlock).toMatch(
      /workflow_run:\n {4}workflows: \['Checks', 'Engineer Harness Fork Review', 'Engineer Harness Base Edit'\]\n {4}types: \[completed\]\n/,
    );
    expect(harnessWorkflow).toMatch(
      /permissions:\n {2}actions: read\n {2}checks: read\n {2}contents: write\n {2}issues: write\n {2}pull-requests: write\n {2}statuses: write\n/,
    );
    expect(syncSection).toMatch(
      /outputs:\n {6}status: \$\{\{ steps\.harness_sync\.outputs\.status \}\}\n {6}base_ref: \$\{\{ steps\.harness_sync\.outputs\.base_ref \}\}\n {6}land_result: \$\{\{ steps\.harness_merge\.outputs\.land_result \}\}\n/,
    );
    expect(syncSection).toContain("ENGINEER_HARNESS_DEFER_BEHIND: 'true'");
    expect(syncSection).toContain(
      'ENGINEER_HARNESS_MERGE_TOKEN: ${{ secrets.ENGINEER_HARNESS_MERGE_TOKEN || secrets.ENGINEER_HARNESS_QUEUE_TOKEN }}',
    );
    expect(reconcileSection).toContain('needs: [sync]');
    expect(reconcileSection).toContain(
      "(github.event_name == 'push' && github.ref == 'refs/heads/main')",
    );
    expect(reconcileSection).toContain(
      "(github.event.action == 'closed' && github.event.pull_request.merged == false && github.event.pull_request.base.ref == 'main')",
    );
    expect(reconcileSection).toContain(
      "(github.event.action == 'converted_to_draft' && github.event.pull_request.base.ref == 'main')",
    );
    expect(reconcileSection.replace(/\s+/g, ' ')).toContain(
      "( github.event_name == 'workflow_run' && github.event.workflow_run.name == 'Engineer Harness Base Edit' && github.event.workflow_run.event == 'pull_request_target' && github.event.workflow_run.conclusion == 'success' )",
    );
    expect(reconcileSection).toContain("needs.sync.result == 'success'");
    expect(reconcileSection).toContain("needs.sync.outputs.base_ref == 'main'");
    expect(reconcileSection).toContain("needs.sync.outputs.status == 'needs-local-claude'");
    expect(reconcileSection).toContain("needs.sync.outputs.status == 'halted'");
    expect(reconcileSection).toContain("needs.sync.outputs.status == 'ready-human'");
    expect(reconcileSection).toContain("needs.sync.outputs.status == 'awaiting-codex'");
    expect(reconcileSection).toContain("needs.sync.outputs.land_result == 'behind-needs-refresh'");
    expect(reconcileSection).toMatch(
      /^ {4}concurrency:\n {6}group: engineer-harness-reconcile-main\n {6}cancel-in-progress: false\n/m,
    );
    expect(reconcileSection).toContain(
      'ENGINEER_HARNESS_MERGE_TOKEN: ${{ secrets.ENGINEER_HARNESS_MERGE_TOKEN || secrets.ENGINEER_HARNESS_QUEUE_TOKEN }}',
    );
    expect(reconcileSection).toContain(
      'run: node --import tsx scripts/engineer-harness/src/cli.ts reconcile-main',
    );

    const expectedClauses = [
      "github.event_name != 'push'",
      "( github.event_name != 'pull_request_target' || ( github.event.action != 'closed' && github.event.action != 'converted_to_draft' ) )",
      "( github.event_name != 'workflow_run' || (github.event.workflow_run.name == 'Checks' && github.event.workflow_run.event == 'pull_request') || ( github.event.workflow_run.name == 'Engineer Harness Fork Review' && (github.event.workflow_run.event == 'pull_request_review' || github.event.workflow_run.event == 'pull_request_review_comment') && github.event.workflow_run.conclusion == 'success' ) || ( github.event.workflow_run.name == 'Engineer Harness Base Edit' && github.event.workflow_run.event == 'pull_request_target' && github.event.workflow_run.conclusion == 'success' ) )",
      `( github.event_name != 'issue_comment' || ( github.event.issue.pull_request != null && ( ${actorClause('github.event.comment.user.login')} || contains(github.event.comment.body, '@codex') || contains(github.event.comment.body, 'codex-auto-review') ) ) )`,
      `( github.event_name != 'pull_request_review' || ( github.event.pull_request.head.repo.full_name == github.repository && ( ${actorClause('github.event.review.user.login')} || github.event.review.state == 'approved' || github.event.review.state == 'changes_requested' ) ) )`,
      `( github.event_name != 'pull_request_review_comment' || ( github.event.pull_request.head.repo.full_name == github.repository && github.event.comment.user.login != (vars.CODEX_REVIEW_ACTOR || 'chatgpt-codex-connector') && github.event.comment.user.login != format('{0}[bot]', vars.CODEX_REVIEW_ACTOR || 'chatgpt-codex-connector') ) )`,
    ];
    expect(jobCondition).toBe(expectedClauses.join(' && '));
    expect(jobCondition).not.toContain('workflow_dispatch');
    expect(jobCondition).not.toContain('dequeued');
    expect(jobCondition).not.toContain('/harness-requeue');

    expect(forkReviewWorkflow).toContain('name: Engineer Harness Fork Review');
    expect(forkReviewWorkflow).toMatch(/^permissions: \{\}$/m);
    expect(forkReviewWorkflow).toContain(
      'github.event.pull_request.head.repo.full_name != github.repository',
    );
    expect(forkReviewWorkflow).toMatch(
      /run: \|\n {10}echo "Signaling Engineer Harness sync for fork PR #\$\{PR_NUMBER\}\."\n/,
    );

    expect(baseEditWorkflow).toContain('name: Engineer Harness Base Edit');
    expect(baseEditWorkflow).toMatch(/^permissions: \{\}$/m);
    expect(baseEditWorkflow).toMatch(/pull_request_target:\n {4}types: \[edited\]\n/);
    expect(baseEditWorkflow).toContain('if: ${{ github.event.changes.base != null }}');
    expect(baseEditWorkflow).toContain('name: engineer-harness-base-edit-pr');
    expect(baseEditWorkflow).toContain('if-no-files-found: error');
    expect(baseEditWorkflow).toContain('retention-days: 1');
    expect(syncSection).toContain('name: Download base-edit pull request handoff artifact');
    expect(syncSection).toContain('name: engineer-harness-base-edit-pr');
    expect(syncSection).toContain('run-id: ${{ github.event.workflow_run.id }}');
  });

  it('keeps workflow event filters coupled to controller.ts Codex review request syntax', () => {
    expect(controllerSource).toContain('<!--\\s*codex-auto-review:([a-f0-9]{7,40})\\s*-->');
    expect(controllerSource).toContain(
      '/@codex\\s+review[\\s\\S]*?\\bcurrent head\\s+([a-f0-9]{7,40})\\b/i',
    );

    const sha = '533c00a904b717af6f4c721354c51f425493b174';
    for (const body of [
      `<!-- codex-auto-review:${sha} -->\n@codex review current head ${sha}`,
      `@codex review — current head ${sha}`,
      `@Codex   Review\nplease, current head ${sha.slice(0, 7)}`,
      `<!--CODEX-AUTO-REVIEW:${sha}-->`,
    ]) {
      expect(hasCodexReviewRequest(body)).toBe(true);
      expect(
        body.toLowerCase().includes('@codex') || body.toLowerCase().includes('codex-auto-review'),
      ).toBe(true);
    }
  });

  it('uses job-level concurrency, checks out only default-branch code with persist-credentials: false, and SHA-pins all external actions', () => {
    expect(harnessWorkflow).not.toMatch(/^concurrency:/m);
    expect(syncSection).toMatch(
      /^ {4}concurrency:\n {6}group: engineer-harness-\$\{\{ inputs\.pr_number \|\| github\.event\.pull_request\.number \|\| github\.event\.issue\.number \|\| github\.event\.workflow_run\.pull_requests\[0\]\.number \|\| github\.event\.workflow_run\.head_sha \|\| github\.run_id \}\}\n {6}cancel-in-progress: false\n/m,
    );

    const checkouts = [
      ...harnessWorkflow.matchAll(/^ {6}- uses: actions\/checkout@[^\n]+\n((?: {8}[^\n]*\n)*)/gm),
    ].map((m) => m[1]);
    expect(checkouts).toEqual([
      '        with:\n          ref: ${{ github.event.repository.default_branch }}\n          persist-credentials: false\n',
      '        with:\n          ref: ${{ github.event.repository.default_branch }}\n          persist-credentials: false\n',
    ]);

    // codex-auto-review.yml, engineer-harness-fork-review.yml, and engineer-harness-base-edit.yml must NEVER check out repository or PR code.
    expect(autoReviewWorkflow).not.toMatch(/uses:\s*actions\/checkout/);
    expect(forkReviewWorkflow).not.toMatch(/uses:\s*actions\/checkout/);
    expect([...forkReviewWorkflow.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)]).toEqual([]);
    expect(baseEditWorkflow).not.toMatch(/uses:\s*actions\/checkout/);

    // Every external `uses:` across harness + CI workflows must be pinned to a 40-char commit SHA.
    for (const wf of [harnessWorkflow, baseEditWorkflow, autoReviewWorkflow, checkWorkflow]) {
      const externalUses = [...wf.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)]
        .map((m) => m[1]!)
        .filter((target) => !target.startsWith('./'));
      expect(externalUses.length).toBeGreaterThan(0);
      for (const target of externalUses) {
        expect(target).toMatch(/^[^@]+@[0-9a-f]{40}$/);
      }
    }
  });

  it('resolves pull request numbers across direct, fork-branch, deleted-fork, and orphaned workflow_run events', async () => {
    const lines = harnessWorkflow.split('\n');
    const start = lines.findIndex((line) => line.trim() === 'script: |');
    expect(start).toBeGreaterThan(0);
    const firstBodyLine = lines[start + 1] ?? '';
    const indent = firstBodyLine.match(/^ */)?.[0].length ?? 0;
    const bodyLines: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (line.trim() !== '' && (line.match(/^ */)?.[0].length ?? 0) < indent) {
        break;
      }
      bodyLines.push(line.slice(indent));
    }
    const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
      ...args: string[]
    ) => (
      requireFn: NodeRequire,
      github: unknown,
      context: unknown,
      core: unknown,
    ) => Promise<void>;
    const resolvePrScript = new AsyncFunction(
      'require',
      'github',
      'context',
      'core',
      bodyLines.join('\n'),
    );
    const scriptRequire = createRequire(import.meta.url);

    const runResolve = async (options: {
      workflowRun: Record<string, unknown>;
      branchPulls?: Array<Record<string, unknown>>;
      commitPulls?: Array<Record<string, unknown>>;
    }): Promise<string | undefined> => {
      const outputs = new Map<string, string>();
      await resolvePrScript(
        scriptRequire,
        {
          rest: {
            pulls: {
              list: async () => ({ data: options.branchPulls ?? [] }),
            },
            repos: {
              listPullRequestsAssociatedWithCommit: async () => ({
                data: options.commitPulls ?? [],
              }),
            },
          },
        },
        {
          eventName: 'workflow_run',
          repo: { owner: 'atomstobits', repo: 'opengen' },
          payload: { workflow_run: options.workflowRun },
        },
        {
          setOutput: (k: string, v: string) => outputs.set(k, v),
          setFailed: (msg: string) => {
            throw new Error(msg);
          },
          info: () => undefined,
        },
      );
      return outputs.get('number');
    };

    // 1. Same-repo workflow_run with populated pull_requests.
    await expect(runResolve({ workflowRun: { pull_requests: [{ number: 7 }] } })).resolves.toBe(
      '7',
    );

    // 2. Fork PR workflow_run where pull_requests is empty -> resolved via head owner:branch.
    await expect(
      runResolve({
        workflowRun: {
          pull_requests: [],
          head_repository: { owner: { login: 'fork-user' } },
          head_branch: 'feat-1',
          head_sha: 'a'.repeat(40),
        },
        branchPulls: [{ number: 19, head: { sha: 'a'.repeat(40) } }],
      }),
    ).resolves.toBe('19');

    // 3. Deleted-fork workflow_run where head_repository is null -> resolved via commit association.
    await expect(
      runResolve({
        workflowRun: {
          pull_requests: [],
          head_repository: null,
          head_branch: 'feat-2',
          head_sha: 'b'.repeat(40),
        },
        commitPulls: [{ number: 23, state: 'open' }],
      }),
    ).resolves.toBe('23');

    // 4. Orphaned workflow_run -> empty output so sync steps skip cleanly without failing.
    await expect(
      runResolve({
        workflowRun: {
          pull_requests: [],
          head_repository: { owner: { login: 'fork-user' } },
          head_branch: 'gone',
          head_sha: 'c'.repeat(40),
        },
      }),
    ).resolves.toBe('');

    // 5. Base-edit workflow_run resolves strictly from the validated handoff artifact (never default-branch head_sha).
    const tempRunnerDir = mkdtempSync(join(tmpdir(), 'harness-base-edit-'));
    const previousRunnerTemp = process.env.RUNNER_TEMP;
    try {
      process.env.RUNNER_TEMP = tempRunnerDir;
      const handoffDir = join(tempRunnerDir, 'engineer-harness-base-edit');
      mkdirSync(handoffDir, { recursive: true });
      writeFileSync(join(handoffDir, 'pr.json'), '{"prNumber":42}\n', 'utf8');

      await expect(
        runResolve({
          workflowRun: {
            name: 'Engineer Harness Base Edit',
            pull_requests: [],
            head_repository: { owner: { login: 'atomstobits' } },
            head_branch: 'main',
            head_sha: 'd'.repeat(40),
          },
          commitPulls: [{ number: 99, state: 'closed' }],
        }),
      ).resolves.toBe('42');

      // Invalid/missing prNumber must fail explicitly rather than falling back to default-branch commit PRs.
      writeFileSync(join(handoffDir, 'pr.json'), '{"prNumber":0}\n', 'utf8');
      await expect(
        runResolve({
          workflowRun: {
            name: 'Engineer Harness Base Edit',
            pull_requests: [],
            head_sha: 'd'.repeat(40),
          },
          commitPulls: [{ number: 99, state: 'closed' }],
        }),
      ).rejects.toThrow(/positive prNumber/);

      rmSync(join(handoffDir, 'pr.json'));
      await expect(
        runResolve({
          workflowRun: {
            name: 'Engineer Harness Base Edit',
            pull_requests: [],
            head_sha: 'd'.repeat(40),
          },
          commitPulls: [{ number: 99, state: 'closed' }],
        }),
      ).rejects.toThrow(/Failed to read base-edit PR handoff artifact/);
    } finally {
      if (previousRunnerTemp === undefined) {
        delete process.env.RUNNER_TEMP;
      } else {
        process.env.RUNNER_TEMP = previousRunnerTemp;
      }
      rmSync(tempRunnerDir, { recursive: true, force: true });
    }
  });
});

describe('check.yml triggers and required CI checks alignment', () => {
  it('runs Checks on push to main, pull_request, and workflow_dispatch (without merge_group), and emits all 4 REQUIRED_CI_CHECKS', () => {
    expect(checkWorkflow).toMatch(
      /on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n {2}workflow_dispatch:\n/,
    );
    expect(checkWorkflow).not.toContain('merge_group');
    expect(provenanceWorkflow).toMatch(/on:\n {2}workflow_call:\n/);
    expect(provenanceWorkflow).toMatch(/\n {2}provenance:\n/);
    expect(checkWorkflow).toMatch(/\n {2}provenance:\n {4}name: Isolated C2PA integration\n/);
    expect(checkWorkflow).toMatch(/\n {2}verify:\n/);
    expect(checkWorkflow).toMatch(/\n {2}secrets:\n/);
    expect(checkWorkflow).toMatch(/\n {2}containers:\n/);
    expect(REQUIRED_CI_CHECKS).toEqual([
      'Isolated C2PA integration / provenance',
      'verify',
      'secrets',
      'containers',
    ]);
  });
});

describe('check.yml browser parts', () => {
  const browserJob = checkWorkflow.slice(
    checkWorkflow.indexOf('\n  browser:\n'),
    checkWorkflow.indexOf('\n  verify:\n'),
  );
  const verifyJob = checkWorkflow.slice(
    checkWorkflow.indexOf('\n  verify:\n'),
    checkWorkflow.indexOf('\n  secrets:\n'),
  );
  const parts = (/\n {8}part: \[([\d, ]+)\]\n/.exec(browserJob)?.[1] ?? '').split(', ').map(Number);

  it('gives every browser test file to exactly one part', () => {
    expect(parts).toEqual(parts.map((_, index) => index + 1));
    expect(browserJob.match(/--config apps\/web\/playwright\.config\.ts .*/g)).toEqual([
      '--config apps/web/playwright.config.ts --shard=${{ matrix.part }}/${{ strategy.job-total }} --workers=1',
    ]);
  });

  it('runs the phone tests once, in a part that exists', () => {
    const conditions = [...browserJob.matchAll(/^ {8}if: (.*)$/gm)].map((match) => match[1] ?? '');
    const partConditions = conditions.filter((condition) => condition !== 'failure()');
    expect(partConditions).toHaveLength(1);
    expect(parts.map((part) => `matrix.part == ${part}`)).toContain(partConditions[0]);
    expect(browserJob.split('onboarding.playwright.config.ts --project=phone')).toHaveLength(2);
  });

  it('keeps the traces of every part that fails', () => {
    expect(browserJob).toContain('fail-fast: false');
    expect(browserJob).toContain('name: browser-traces-${{ matrix.part }}\n');
  });

  it('passes verify only when the backend and every browser part succeeded', () => {
    expect(verifyJob).toContain('needs: [backend, browser]\n    if: always()\n');
    expect(verifyJob).toContain('BACKEND: ${{ needs.backend.result }}\n');
    expect(verifyJob).toContain('BROWSER: ${{ needs.browser.result }}\n');
    const script = (verifyJob.split('run: |\n')[1] ?? '').replace(/^ {10}/gm, '');
    const status = (BACKEND: string, BROWSER: string) =>
      spawnSync('bash', ['-e', '-c', script], { env: { ...process.env, BACKEND, BROWSER } }).status;
    expect(status('success', 'success')).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped', '']) {
      expect(status('success', result), `browser ${result}`).not.toBe(0);
      expect(status(result, 'success'), `backend ${result}`).not.toBe(0);
    }
  });
});

describe('codex-auto-review.yml request script behavior and OSS fork/permission guards', () => {
  const extractFirstScript = (): ((
    github: unknown,
    context: unknown,
    core: unknown,
  ) => Promise<void>) => {
    const lines = autoReviewWorkflow.split('\n');
    const start = lines.findIndex((line) => line.trim() === 'script: |');
    expect(start).toBeGreaterThan(0);
    const firstBodyLine = lines[start + 1] ?? '';
    const indent = firstBodyLine.match(/^ */)?.[0].length ?? 0;
    const bodyLines: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (line.trim() !== '' && (line.match(/^ */)?.[0].length ?? 0) < indent) {
        break;
      }
      bodyLines.push(line.slice(indent));
    }
    const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
      ...args: string[]
    ) => (github: unknown, context: unknown, core: unknown) => Promise<void>;
    return new AsyncFunction('github', 'context', 'core', bodyLines.join('\n'));
  };

  const HEAD = '35892a7283c0ffee35892a7283c0ffee35892a72';
  const OTHER = 'b031ff295f00000000000000000000000000000a';

  const cleanReceipt = (sha: string): string =>
    `<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues.\n\n**Reviewed commit:** \`${sha.slice(0, 10)}\``;
  const findingsReceipt = (sha: string): string =>
    `<!-- codex-review-receipt:v1 -->\n\n### Codex Review\n\n**Reviewed commit:** \`${sha.slice(0, 10)}\``;

  let clock = 0;
  const commentBy = (
    login: string,
    body: string,
    authorAssociation?: string,
  ): Record<string, unknown> => ({
    user: { login },
    body,
    ...(authorAssociation === undefined ? {} : { author_association: authorAssociation }),
    created_at: new Date(Date.UTC(2026, 10, 14, 1, clock++)).toISOString(),
  });

  const runRequestScript = async (options: {
    headFullName?: string | null;
    prAuthor?: string;
    authorPermission?: string | Error;
    commenterPermissions?: Record<string, string>;
    comments?: Array<Record<string, unknown>>;
    reviews?: Array<Record<string, unknown>> | null;
  }) => {
    const posted: string[] = [];
    let permissionLookups = 0;
    const listCommentsToken = Symbol('listComments');
    const listReviewsToken = Symbol('listReviews');
    const prAuthorLogin = options.prAuthor ?? 'lxa2b';

    const github = {
      rest: {
        repos: {
          getCollaboratorPermissionLevel: async ({ username }: { username: string }) => {
            permissionLookups += 1;
            if (username !== prAuthorLogin) {
              return { data: { permission: options.commenterPermissions?.[username] ?? 'none' } };
            }
            if (options.authorPermission instanceof Error) {
              throw options.authorPermission;
            }
            return { data: { permission: options.authorPermission ?? 'write' } };
          },
        },
        users: {
          getAuthenticated: async () => ({ data: { login: 'lxa2b' } }),
        },
        issues: {
          listComments: listCommentsToken,
          createComment: async (args: { body: string }) => {
            posted.push(args.body);
          },
        },
        pulls: {
          listReviews: listReviewsToken,
        },
      },
      paginate: async (endpoint: unknown) => {
        if (endpoint === listCommentsToken) {
          return options.comments ?? [];
        }
        if (endpoint === listReviewsToken) {
          if (options.reviews === null) {
            throw new Error('Resource not accessible by personal access token');
          }
          return options.reviews ?? [];
        }
        throw new Error('Unexpected paginate endpoint');
      },
    };

    const context = {
      payload: {
        pull_request: {
          number: 7,
          user: { login: options.prAuthor ?? 'lxa2b' },
          head: {
            sha: HEAD,
            repo:
              options.headFullName === null
                ? null
                : { full_name: options.headFullName ?? 'atomstobits/opengen' },
          },
        },
      },
      repo: { owner: 'atomstobits', repo: 'opengen' },
    };

    await extractFirstScript()(github, context, {
      info: () => undefined,
      warning: () => undefined,
    });
    return { posted, permissionLookups };
  };

  it('skips cross-repository fork PRs and non-write authors without spending Codex review quota', async () => {
    const forkResult = await runRequestScript({ headFullName: 'external-fork/opengen' });
    expect(forkResult.posted).toEqual([]);
    expect(forkResult.permissionLookups).toBe(0);

    const deletedForkResult = await runRequestScript({ headFullName: null });
    expect(deletedForkResult.posted).toEqual([]);
    expect(deletedForkResult.permissionLookups).toBe(0);

    for (const perm of ['read', 'none', new Error('404 Not Found')]) {
      const nonWriteResult = await runRequestScript({
        prAuthor: 'external-user',
        authorPermission: perm,
      });
      expect(nonWriteResult.posted).toEqual([]);
      expect(nonWriteResult.permissionLookups).toBe(1);
    }
  });

  it('posts one head-bound @codex review request for write/admin collaborator PRs and deduplicates existing markers or receipts', async () => {
    const fresh = await runRequestScript({ authorPermission: 'write' });
    expect(fresh.posted).toHaveLength(1);
    expect(fresh.posted[0]).toMatch(
      new RegExp(`^<!-- codex-auto-review:${HEAD} -->\\n@codex review current head ${HEAD} `),
    );

    // Already requested by the authenticated marker author -> no duplicate comment.
    const alreadyRequested = await runRequestScript({
      comments: [
        commentBy(
          'lxa2b',
          `<!-- codex-auto-review:${HEAD} -->\n@codex review current head ${HEAD}`,
        ),
      ],
    });
    expect(alreadyRequested.posted).toEqual([]);

    // Already reviewed via clean receipt or formal review on HEAD -> no duplicate comment.
    for (const botLogin of ['chatgpt-codex-connector[bot]', 'chatgpt-codex-connector']) {
      const withCleanReceipt = await runRequestScript({
        comments: [
          commentBy('lxa2b', `@codex review current head ${HEAD}`, 'MEMBER'),
          commentBy(botLogin, cleanReceipt(HEAD), 'NONE'),
        ],
      });
      expect(withCleanReceipt.posted).toEqual([]);

      const withFormalReview = await runRequestScript({
        reviews: [{ ...commentBy(botLogin, findingsReceipt(HEAD)), commit_id: HEAD }],
      });
      expect(withFormalReview.posted).toEqual([]);
    }

    // External user (`author_association: 'NONE'`) or read-only org member (`permission: 'read'`)
    // trying to spoof an intervening request on OTHER does not hide a valid collaborator receipt on HEAD.
    const trollIntervening = await runRequestScript({
      commenterPermissions: { 'readonly-member': 'read' },
      comments: [
        commentBy('lxa2b', `@codex review current head ${HEAD}`, 'MEMBER'),
        commentBy('troll-user', `@codex review current head ${OTHER}`, 'NONE'),
        commentBy('readonly-member', `@codex review current head ${OTHER}`, 'MEMBER'),
        commentBy('chatgpt-codex-connector[bot]', cleanReceipt(HEAD), 'NONE'),
      ],
    });
    expect(trollIntervening.posted).toEqual([]);
  });
});
