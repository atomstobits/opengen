import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { planGeneration } from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';
import { createEngine, type Engine, type ProviderAdapter } from '@media-router/engine';
import { createDefaultAdapters } from '../packages/engine/src/providers.js';
import { isolatedEngineDatabase } from './helpers/isolated-engine.js';
import { privateStorageFixture } from './helpers/private-storage.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const NOT_CONFIGURED = 'No qualified adapter and regional credentials are configured.';
const NO_EXPANSION_SWITCH = 'This provider route does not implement promptExpansion.';
const DEVELOPER = 'atlascloud-developer-undisclosed/minimax-h3-image';
const STANDARD = 'atlascloud-undisclosed/minimax-h3-image';
const FAL = 'fal-undisclosed/minimax-h3-image';

// Every Atlas Cloud route takes this request except Developer, which has no
// prompt-expansion switch.
const expansionOff: GenerateInput = {
  modelId: 'minimax/h3-image',
  operation: 'text-to-image',
  billing: 'managed',
  input: { prompt: 'A red cube', resolution: '1K', aspectRatio: '1:1', promptExpansion: false },
};

const candidate = <T extends { routeId: string }>(plan: { candidates: T[] }, routeId: string) =>
  plan.candidates.find((entry) => entry.routeId === routeId)!;

describe('Planner reasons for a route that cannot run', () => {
  it("reports the adapter's refusal instead of missing credentials", () => {
    const plan = planGeneration(expansionOff, {
      executableRouteIds: [STANDARD],
      refusalReasons: new Map([[DEVELOPER, NO_EXPANSION_SWITCH]]),
    });
    expect(candidate(plan, DEVELOPER)).toMatchObject({
      executable: false,
      reason: NO_EXPANSION_SWITCH,
    });
    expect(candidate(plan, STANDARD)).toMatchObject({ executable: true, reason: null });
  });

  it('still reports missing credentials when nothing refused the request', () => {
    const plan = planGeneration(expansionOff, { executableRouteIds: [STANDARD] });
    expect(candidate(plan, FAL)).toMatchObject({ executable: false, reason: NOT_CONFIGURED });
  });

  it('reports the refusal ahead of the budget, which raising would not fix', () => {
    const plan = planGeneration(
      { ...expansionOff, maxCostMicros: 1 },
      { refusalReasons: new Map([[DEVELOPER, NO_EXPANSION_SWITCH]]) },
    );
    expect(candidate(plan, DEVELOPER).reason).toBe(NO_EXPANSION_SWITCH);
  });
});

describe.skipIf(!databaseUrl)('Engine reasons for a route that cannot run', () => {
  const env = { ATLASCLOUD_API_KEY: 'fixture-atlas-key' };
  let database: Awaited<ReturnType<typeof isolatedEngineDatabase>>;
  let engine: Engine;
  let workspaceId: string;

  async function start(adapters?: ProviderAdapter[]) {
    engine = database.bind(
      createEngine({
        databaseUrl: database.databaseUrl,
        vaultKey: 'ab'.repeat(32),
        storage: privateStorageFixture(),
        adapters:
          adapters ??
          createDefaultAdapters({
            env,
            fetch: async () => {
              throw new Error('An estimate must not call a provider.');
            },
          }),
      }),
    );
    await engine.initialize();
    workspaceId = `refusal-${randomUUID()}`;
    await engine.ensureWorkspace(workspaceId, 1_000_000);
  }

  beforeEach(async () => {
    database = await isolatedEngineDatabase(databaseUrl!, 'route_refusal');
  });
  afterEach(async () => {
    await engine?.close();
    await database.close();
  });

  it('names the unsupported argument in signed-in and public estimates', async () => {
    await start();
    for (const estimate of [
      await engine.estimateGeneration(expansionOff, {
        workspaceId,
        scopes: ['read', 'generate'],
      }),
      await engine.estimateGeneration(expansionOff),
    ]) {
      expect(candidate(estimate, DEVELOPER)).toMatchObject({
        executable: false,
        reason: NO_EXPANSION_SWITCH,
      });
      expect(candidate(estimate, STANDARD)).toMatchObject({ executable: true, reason: null });
      // fal has no key here, so the credentials reason is the true one.
      expect(candidate(estimate, FAL).reason).toBe(NOT_CONFIGURED);
    }
  });

  it("uses the workspace's own connections for BYOK", async () => {
    await start();
    const byok: GenerateInput = { ...expansionOff, billing: 'byok' };
    const principal = { workspaceId, scopes: ['read', 'generate'] as ('read' | 'generate')[] };

    // The same Atlas key would fit both deployments, but only one is connected.
    await engine.accounts.putConnection(workspaceId, 'atlascloud-undisclosed', {
      apiKey: 'fixture-atlas-key',
    });
    const standardOnly = await engine.estimateGeneration(byok, principal);
    expect(candidate(standardOnly, STANDARD)).toMatchObject({ executable: true, reason: null });
    expect(candidate(standardOnly, DEVELOPER).reason).toBe(NOT_CONFIGURED);

    await engine.accounts.putConnection(workspaceId, 'atlascloud-developer-undisclosed', {
      apiKey: 'fixture-atlas-key',
    });
    const both = await engine.estimateGeneration(byok, principal);
    expect(candidate(both, DEVELOPER).reason).toBe(NO_EXPANSION_SWITCH);
  });

  it('names the refusal when a side-by-side comparison cannot start', async () => {
    const refusal = 'This fixture route refuses the prompt.';
    const adapter = (id: string, preflight: ProviderAdapter['preflight']): ProviderAdapter => ({
      id,
      isConfigured: () => true,
      preflight,
      submit: async () => {
        throw new Error('A refused comparison must not submit.');
      },
      poll: async () => {
        throw new Error('A refused comparison must not poll.');
      },
    });
    await start([adapter('xai', () => null), adapter('byteplus', () => refusal)]);
    await expect(
      engine.submitComparison(
        { workspaceId, scopes: ['read', 'generate'] },
        {
          prompt: 'A red cube',
          routeIds: [
            'xai-undisclosed/xai-grok-imagine-image-2.0',
            'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-pro',
          ],
          idempotencyKey: randomUUID(),
        },
      ),
    ).rejects.toMatchObject({
      code: 'comparison_route_unavailable',
      message: expect.stringContaining(refusal),
    });
  });
});
