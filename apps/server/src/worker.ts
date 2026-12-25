import { createEngine, readExecutionScopeConfiguration } from '@media-router/engine';
import { operationalError } from './operational-error.js';
import { readProviderExecutionConfiguration } from './provider-execution.js';
import { resolveWorkerDeliveryOptions } from './worker-delivery.js';
import {
  readWorkerLoopConfiguration,
  readWorldReaperIntervalMs,
  runWorkerLoop,
} from './worker-turn.js';

export {
  resolveWorkerDeliveryOptions,
  runScrubbedInspectionBinary,
  verifyTrustedWorkerBinary,
} from './worker-delivery.js';

async function runWorker() {
  const providerExecutionEnabled = readProviderExecutionConfiguration(process.env);
  const executionScope = readExecutionScopeConfiguration(process.env);
  const workerLoop = readWorkerLoopConfiguration(process.env);
  const worldReaperIntervalMs = readWorldReaperIntervalMs(process.env);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for the worker.');
  const delivery = await resolveWorkerDeliveryOptions(process.env);
  const engine = createEngine({
    databaseUrl: process.env.DATABASE_URL,
    providerExecutionEnabled,
    executionScope,
    delivery,
  });
  await engine.initialize();
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    await runWorkerLoop(engine, {
      signal: shutdown.signal,
      ...workerLoop,
      worldReaperIntervalMs,
      onError: (error) => {
        console.error('Worker iteration failed:', operationalError(error));
      },
    });
  } finally {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    await engine.close();
  }
}

if (process.env.OPENGEN_WORKER_NO_AUTOSTART !== '1') {
  await runWorker();
}
