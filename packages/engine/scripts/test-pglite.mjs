import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const requireFromScript = createRequire(import.meta.url);
const pgliteServerPath = resolve(
  dirname(requireFromScript.resolve('@electric-sql/pglite-socket')),
  'scripts/server.js',
);
const vitestBinPath = resolve(
  dirname(requireFromScript.resolve('vitest/package.json')),
  'vitest.mjs',
);
const port = Number(process.env.ENGINE_TEST_PORT ?? 55439);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('Invalid ENGINE_TEST_PORT.');
const startupStartedAt = performance.now();
const server = spawn(
  process.execPath,
  [
    pgliteServerPath,
    '--db=memory://',
    `--port=${port}`,
    '--host=127.0.0.1',
    '--max-connections=20',
  ],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
);
let diagnostics = '';
server.stderr.on('data', (chunk) => {
  diagnostics = `${diagnostics}${chunk}`.slice(-3_000);
});

try {
  await new Promise((resolveReady, reject) => {
    let stdout = '';
    const timeout = setTimeout(
      () => reject(new Error(`PGlite startup timed out. ${diagnostics}`)),
      60_000,
    );
    const fail = (code) => {
      clearTimeout(timeout);
      reject(new Error(`PGlite exited before readiness (${code}). ${diagnostics}`));
    };
    server.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    server.once('exit', fail);
    server.stdout.on('data', (chunk) => {
      stdout = `${stdout}${chunk}`.slice(-3_000);
      diagnostics = `${diagnostics}${chunk}`.slice(-3_000);
      if (stdout.includes('PGLiteSocketServer listening on')) {
        clearTimeout(timeout);
        server.removeListener('exit', fail);
        resolveReady();
      }
    });
  });
  console.log(
    `PGlite became ready in ${Math.round(performance.now() - startupStartedAt)}ms on ${process.version}.`,
  );
  console.log(
    'Running local PostgreSQL-wire checks against ephemeral PGlite. Real PostgreSQL concurrency must also run in CI.',
  );
  const childEnv = {
    ...process.env,
    MR_DATABASE_POOL_SIZE: '1',
    TEST_DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
  };
  delete childEnv.TEST_NATIVE_POSTGRES;
  delete childEnv.EXECUTION_NATIVE_DATABASE_URL;
  const tests = spawn(
    process.execPath,
    [
      vitestBinPath,
      'run',
      '--no-file-parallelism',
      ...(process.argv.length > 2
        ? process.argv.slice(2)
        : [
            'tests/engine.test.ts',
            'tests/reconciliation-race.test.ts',
            'tests/reconciliation-pipeline.test.ts',
            'tests/engine-adapters.test.ts',
            'tests/events.test.ts',
            'tests/routing-execution.test.ts',
            'tests/comparison.test.ts',
            'tests/engine-oss-migrations.test.ts',
            'tests/accounts.test.ts',
            'tests/mcp-authorization.test.ts',
            'tests/mcp-client-documents.test.ts',
            'tests/mcp-device-authorization.test.ts',
            'tests/mcp-native-authorization.test.ts',
            'tests/operator.test.ts',
            'tests/phase2-progress-sse-cancel.test.ts',
            'tests/phase3-assets-webhooks.test.ts',
            'tests/phase4-catalog-privacy.test.ts',
            'tests/tts-adapters.test.ts',
            'tests/worker-graceful-shutdown-and-drain.test.ts',
          ]),
    ],
    {
      cwd: root,
      env: childEnv,
      stdio: 'inherit',
    },
  );
  const [code] = await once(tests, 'exit');
  process.exitCode = code ?? 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (server.exitCode === null) {
    const stopped = once(server, 'exit');
    server.kill('SIGTERM');
    const timeout = setTimeout(() => server.kill('SIGKILL'), 5_000);
    timeout.unref();
    await stopped;
    clearTimeout(timeout);
  }
}
