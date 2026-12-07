import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOpenCoreBoundary } from '../scripts/check-open-core-boundary.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const rootLicense = readFileSync(resolve(repoRoot, 'LICENSE'), 'utf8');
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createSyntheticOssRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'opengen-boundary-test-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'LICENSE'), rootLicense);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'opengen',
        version: '0.1.3',
        private: true,
        license: 'Apache-2.0',
        workspaces: ['apps/*', 'packages/*'],
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, 'package-lock.json'),
    JSON.stringify({ name: 'opengen', lockfileVersion: 3, packages: { '': {} } }, null, 2),
  );
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: {} }, include: ['apps/**/*.ts'] }, null, 2),
  );
  writeFileSync(
    join(dir, 'vitest.config.ts'),
    "export default { test: { include: ['tests/**/*.test.ts'] } };\n",
  );
  writeFileSync(join(dir, '.env.example'), 'OPENGEN_EXECUTION_SCOPE=unrestricted\n');
  mkdirSync(join(dir, 'packages/core/src'), { recursive: true });
  writeFileSync(
    join(dir, 'packages/core/package.json'),
    JSON.stringify(
      { name: '@media-router/core', version: '0.1.3', license: 'Apache-2.0' },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, 'packages/core/src/index.ts'), 'export const ok = true;\n');
  mkdirSync(join(dir, 'packages/docs/src'), { recursive: true });
  writeFileSync(
    join(dir, 'packages/docs/package.json'),
    JSON.stringify(
      { name: '@media-router/docs', version: '0.1.3', private: true, license: 'Apache-2.0' },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, 'packages/docs/src/index.ts'), 'export const docs = [];\n');
  mkdirSync(join(dir, 'apps/web'), { recursive: true });
  writeFileSync(
    join(dir, 'apps/web/package.json'),
    JSON.stringify({ name: '@media-router/web', version: '0.1.3', license: 'Apache-2.0' }, null, 2),
  );
  return dir;
}

describe('checkOpenCoreBoundary', () => {
  it('passes on the current repository and on a clean synthetic OSS tree', () => {
    const repoResult = checkOpenCoreBoundary(repoRoot);
    expect(repoResult.ok).toBe(true);
    expect(repoResult.failures).toEqual([]);

    const oss = createSyntheticOssRepo();
    const ossResult = checkOpenCoreBoundary(oss);
    expect(ossResult.ok).toBe(true);
    expect(ossResult.eeExists).toBe(false);
  });

  it('rejects forbidden imports, stripe/@vercel/oidc dependencies, and leaked ee/ or lockfile entries', () => {
    const oss = createSyntheticOssRepo();
    writeFileSync(
      join(oss, 'packages/core/src/index.ts'),
      [
        "import Stripe from 'stripe';",
        "import posthog from 'posthog-js';",
        "import { PostHog } from 'posthog-node';",
        "import { PostHogProvider } from 'posthog-react-native';",
        "import { getVercelOidcToken } from '@vercel/oidc';",
        "import { foo } from '@opengen/ee-engine';",
        "import { bar } from '../../ee/server/src/index.js';",
        "const dyn = () => import('../../internal/harness/src/cli.js');",
      ].join('\n'),
    );
    writeFileSync(
      join(oss, 'packages/docs/src/index.ts'),
      "import { secret } from '@opengen/ee-catalog';\nexport const leaked = secret;\n",
    );
    writeFileSync(
      join(oss, 'packages/docs/package.json'),
      JSON.stringify(
        {
          name: '@media-router/docs',
          version: '0.1.3',
          license: 'UNLICENSED',
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(oss, 'apps/web/package.json'),
      JSON.stringify(
        {
          name: '@media-router/web',
          version: '0.1.3',
          license: 'UNLICENSED',
          dependencies: {
            stripe: '^23.1.0',
            'posthog-js': '^1.0.0',
            'posthog-node': '^5.0.0',
            'posthog-react-native': '^4.0.0',
            '@vercel/oidc': '^4.0.0',
          },
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(oss, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'opengen',
          lockfileVersion: 3,
          packages: {
            '': {},
            ee: { name: 'ee-root' },
            'node_modules/stripe': { name: 'stripe', version: '23.1.0' },
            'node_modules/posthog-js': { name: 'posthog-js', version: '1.0.0' },
            'node_modules/posthog-node': { name: 'posthog-node', version: '5.0.0' },
            'node_modules/posthog-react-native': { version: '4.0.0' },
            'node_modules/@posthog/core': { version: '1.0.0' },
            'node_modules/@vercel/oidc': { name: '@vercel/oidc', version: '4.0.0' },
          },
        },
        null,
        2,
      ),
    );
    mkdirSync(join(oss, 'deploy/cloud'), { recursive: true });
    mkdirSync(join(oss, '.github/workflows'), { recursive: true });
    writeFileSync(join(oss, '.github/workflows/sync-oss.yml'), 'name: Sync OSS\n');
    writeFileSync(
      join(oss, '.env.example'),
      ['STRIPE_SECRET_KEY=', 'POSTHOG_API_KEY=', 'GCP_SERVICE_ACCOUNT_EMAIL=', ''].join('\n'),
    );

    const result = checkOpenCoreBoundary(oss);
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('forbidden import/require/export "stripe"'),
        expect.stringContaining('forbidden import/require/export "posthog-js"'),
        expect.stringContaining('forbidden import/require/export "posthog-node"'),
        expect.stringContaining('forbidden import/require/export "posthog-react-native"'),
        expect.stringContaining('forbidden import/require/export "@vercel/oidc"'),
        expect.stringContaining('forbidden import/require/export "@opengen/ee-engine"'),
        expect.stringContaining('forbidden import/require/export "@opengen/ee-catalog"'),
        expect.stringContaining('forbidden import/require/export "../../ee/server/src/index.js"'),
        expect.stringContaining(
          'forbidden import/require/export "../../internal/harness/src/cli.js"',
        ),
        expect.stringContaining('packages/docs/package.json: expected license "Apache-2.0"'),
        expect.stringContaining('apps/web/package.json: expected license "Apache-2.0"'),
        expect.stringContaining('forbidden dependencies entry "stripe"'),
        expect.stringContaining('forbidden dependencies entry "posthog-js"'),
        expect.stringContaining('forbidden dependencies entry "posthog-node"'),
        expect.stringContaining('forbidden dependencies entry "posthog-react-native"'),
        expect.stringContaining('forbidden dependencies entry "@vercel/oidc"'),
        expect.stringContaining('package-lock.json: forbidden entry "ee"'),
        expect.stringContaining('package-lock.json: forbidden entry "node_modules/stripe"'),
        expect.stringContaining('package-lock.json: forbidden entry "node_modules/posthog-js"'),
        expect.stringContaining('package-lock.json: forbidden entry "node_modules/posthog-node"'),
        expect.stringContaining(
          'package-lock.json: forbidden entry "node_modules/posthog-react-native"',
        ),
        expect.stringContaining('package-lock.json: forbidden entry "node_modules/@posthog/core"'),
        expect.stringContaining('package-lock.json: forbidden entry "node_modules/@vercel/oidc"'),
        expect.stringContaining('Exported OSS tree must not contain deploy/cloud/'),
        expect.stringContaining(
          'Exported OSS tree must not contain .github/workflows/sync-oss.yml',
        ),
        expect.stringContaining('.env.example: exported OSS tree must not contain commercial'),
      ]),
    );
  });
});
