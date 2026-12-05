import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const VERSION = '0.1.3';
const root = fileURLToPath(new URL('../', import.meta.url));
const destination = process.argv[2];
if (!destination || !destination.endsWith('.tar.gz')) {
  console.error(`Usage: npm run release:archive -- /absolute/path/opengen-${VERSION}.tar.gz`);
  process.exit(2);
}
const git = (cwd, args, extraEnv) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
  });
if (git(root, ['status', '--porcelain']).trim()) {
  console.error(
    'Commit the reviewed release tree before creating an archive; dirty/untracked source would be omitted.',
  );
  process.exit(1);
}
execFileSync(process.execPath, ['scripts/release-check.mjs'], { cwd: root, stdio: 'inherit' });
const commit = git(root, ['rev-parse', 'HEAD']).trim();
const commitTimestamp = git(root, ['show', '-s', '--format=%ct', commit]).trim();

const exportOssUrl = new URL('./export-oss.mjs', import.meta.url);
let tar;
if (existsSync(exportOssUrl)) {
  const { exportOss } = await import('./export-oss.mjs');
  const staging = mkdtempSync(join(tmpdir(), 'opengen-release-archive-'));
  try {
    const sourceSnapshot = join(staging, 'source');
    const ossTree = join(staging, 'oss');
    // Materialize the exact committed HEAD tree without ee/, internal/, infra/, or deploy/cloud/.
    execFileSync('git', ['worktree', 'add', '--detach', sourceSnapshot, commit], {
      cwd: root,
      stdio: 'ignore',
    });
    try {
      exportOss({ sourceRoot: sourceSnapshot, outDir: ossTree });
    } finally {
      execFileSync('git', ['worktree', 'remove', '--force', sourceSnapshot], {
        cwd: root,
        stdio: 'ignore',
      });
    }

    // Archive the clean OSS tree deterministically using HEAD's commit timestamp.
    const gitEnv = {
      GIT_AUTHOR_NAME: 'OpenGen Release',
      GIT_AUTHOR_EMAIL: 'release@opengen.dev',
      GIT_COMMITTER_NAME: 'OpenGen Release',
      GIT_COMMITTER_EMAIL: 'release@opengen.dev',
      GIT_AUTHOR_DATE: `${commitTimestamp} +0000`,
      GIT_COMMITTER_DATE: `${commitTimestamp} +0000`,
    };
    git(ossTree, ['init', '--quiet']);
    git(ossTree, ['add', '-A']);
    git(ossTree, ['commit', '--quiet', '-m', `OpenGen OSS release ${commit}`], gitEnv);
    tar = execFileSync('git', ['archive', '--format=tar', `--prefix=opengen-${VERSION}/`, 'HEAD'], {
      cwd: ossTree,
      maxBuffer: 128 * 1024 * 1024,
    });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
} else if (existsSync(resolve(root, 'ee')) || existsSync(resolve(root, 'internal'))) {
  console.error(
    'Cannot create OSS release archive: ee/ or internal/ present without scripts/export-oss.mjs.',
  );
  process.exit(1);
} else {
  // Already in a boundary-verified exported OSS repository; archive committed HEAD directly.
  tar = execFileSync('git', ['archive', '--format=tar', `--prefix=opengen-${VERSION}/`, commit], {
    cwd: root,
    maxBuffer: 128 * 1024 * 1024,
  });
}

const archive = gzipSync(tar, { level: 9 });
const file = resolve(destination);
writeFileSync(file, archive, { flag: 'wx', mode: 0o644 });
writeFileSync(
  `${file}.sha256`,
  `${createHash('sha256').update(archive).digest('hex')}  ${file.split('/').at(-1)}\n`,
  { flag: 'wx', mode: 0o644 },
);
console.log(
  `Created OSS source archive and SHA-256 for ${commit}. Verify the acceptance checklist before publishing.`,
);
