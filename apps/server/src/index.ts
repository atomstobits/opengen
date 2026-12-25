import {
  createEngine,
  readExecutionScopeConfiguration,
  resolveMediaCapabilitySecret,
} from '@media-router/engine';
import { buildApp } from './app.js';
import { readProviderExecutionConfiguration } from './provider-execution.js';

const providerExecutionEnabled = readProviderExecutionConfiguration(process.env);
const executionScope = readExecutionScopeConfiguration(process.env);
const publicUrl = process.env.OPENGEN_PUBLIC_URL ?? 'http://localhost:4320';
const databaseUrl = process.env.DATABASE_URL;
const mediaSigningSecret = resolveMediaCapabilitySecret(process.env);

const engine = databaseUrl
  ? createEngine({
      databaseUrl,
      publicUrl,
      mediaSigningSecret,
      providerExecutionEnabled,
      executionScope,
    })
  : undefined;
if (engine) {
  await engine.initialize();
  await engine.ensureWorkspace(
    process.env.MR_WORKSPACE_ID ?? 'local',
    Number(process.env.MR_INITIAL_BALANCE_MICROS ?? 0),
  );
}
const app = await buildApp({
  engine,
  publicUrl,
  relayPublicUrl:
    process.env.OPENGEN_API_PUBLIC_URL ?? process.env.OPENGEN_WS_PUBLIC_URL ?? publicUrl,
  apiToken: process.env.MR_API_TOKEN,
  workspaceId: process.env.MR_WORKSPACE_ID,
  logger: true,
});
let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  await app.close();
  await engine?.close();
  process.exit(0);
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 4310) });
