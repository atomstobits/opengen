import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const VERSION = '0.1.4';
const root = fileURLToPath(new URL('../', import.meta.url));
const destination = process.argv[2];
if (!destination || !destination.endsWith('.tar.gz')) {
  console.error(`Usage: npm run release:archive -- /absolute/path/opengen-${VERSION}.tar.gz`);
  process.exit(2);
}
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
if (git(root, ['status', '--porcelain']).trim()) {
  console.error(
    'Commit the reviewed release tree before creating an archive; dirty/untracked source would be omitted.',
  );
  process.exit(1);
}
execFileSync(process.execPath, ['scripts/release-check.mjs'], { cwd: root, stdio: 'inherit' });
const commit = git(root, ['rev-parse', 'HEAD']).trim();

if (existsSync(resolve(root, 'ee')) || existsSync(resolve(root, 'internal'))) {
  console.error(
    'Cannot create OSS release archive: unexpected ee/ or internal/ directory present in OSS repository.',
  );
  process.exit(1);
}

// Archive committed HEAD directly from the boundary-verified OSS repository.
const tar = execFileSync(
  'git',
  ['archive', '--format=tar', `--prefix=opengen-${VERSION}/`, commit],
  {
    cwd: root,
    maxBuffer: 128 * 1024 * 1024,
  },
);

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
