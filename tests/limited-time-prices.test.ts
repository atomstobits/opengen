import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  listRoutePricing,
  nextScheduledPriceAt,
  planGeneration,
  startedScheduledPrices,
} from '@media-router/catalog';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { createEngine, listedPriceFallbackQuote, type ProviderAdapter } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { modelPriceLabel } from '../apps/web/app/dashboard/model-price-label';
import { homePriceModels } from '../apps/web/app/home-price-data';
import { watchScheduledPrices } from '../apps/web/app/use-scheduled-prices';
import type { Route } from '@media-router/contracts';
import { privateStorageFixture } from './helpers/private-storage';

// Replicate sells both models at half price "through December 31, 2026" and names no time zone.
// The end of that day in UTC is the earliest it can mean, so OpenGen never sells below cost.
const LAST_OFFER_MOMENT = new Date('2026-12-31T23:59:59.999Z');
const FIRST_LIST_MOMENT = new Date('2027-01-01T00:00:00.000Z');

const PRICES = [
  { modelId: 'minimax/h3-lite', resolution: '480p', offer: 12_500, list: 25_000 },
  { modelId: 'minimax/h3-lite', resolution: '768p', offer: 20_000, list: 40_000 },
  { modelId: 'minimax/h3-highspeed', resolution: '768p', offer: 30_000, list: 60_000 },
] as const;

const at = (moment: Date) => vi.setSystemTime(moment);
const routeIdOf = (modelId: string) => `replicate-undisclosed/${modelId.replace('/', '-')}`;
function routeOf(modelId: string): Route {
  const route = catalog.routes.find((entry) => entry.id === routeIdOf(modelId));
  if (!route) throw new Error(`Missing route for ${modelId}`);
  return route;
}
const request = (modelId: string, resolution: string, extra: Record<string, unknown> = {}) =>
  parseGenerationRequest({
    modelId,
    operation: 'text-to-video',
    routeId: routeIdOf(modelId),
    billing: 'managed',
    input: { prompt: 'Paper lanterns over a river', resolution, duration: 5 },
    ...extra,
  });
const listedRate = (route: Pick<Route, 'publishedPricing'>, resolution: string) =>
  route.publishedPricing?.outputRates?.find((rate) => rate.resolution === resolution)?.usdMicros;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a supplier price that ends on a date', () => {
  it.each(PRICES)(
    'charges $modelId at $resolution the offer price to the end, then the list price',
    ({ modelId, resolution, offer, list }) => {
      const quote = () =>
        planGeneration(request(modelId, resolution), {
          executableRouteIds: [routeIdOf(modelId)],
        });
      at(LAST_OFFER_MOMENT);
      expect(quote().selectedRouteId).toBe(routeIdOf(modelId));
      expect(quote().reservationMicros).toBe(offer * 5);
      at(FIRST_LIST_MOMENT);
      expect(quote().selectedRouteId).toBe(routeIdOf(modelId));
      expect(quote().reservationMicros).toBe(list * 5);
    },
  );

  it.each(PRICES)(
    'shows $modelId at $resolution with the price it charges, before and after',
    async ({ modelId, resolution, offer, list }) => {
      const app = await buildApp();
      try {
        const shown = async () => {
          const body = (await app.inject('/v1/catalog')).json() as { routes: Route[] };
          return {
            catalog: listedRate(routeOf(modelId), resolution),
            pricing: listedRate(
              listRoutePricing({ modelId }).find((row) => row.routeId === routeIdOf(modelId))! as {
                publishedPricing: NonNullable<Route['publishedPricing']>;
              },
              resolution,
            ),
            websiteTable: listedRate(withExpectedCosts([routeOf(modelId)])[0]!, resolution),
            api: listedRate(
              body.routes.find((route) => route.id === routeIdOf(modelId))!,
              resolution,
            ),
          };
        };
        // Ask twice in one process: a server that started in December keeps running in January.
        at(LAST_OFFER_MOMENT);
        expect(await shown()).toEqual({
          catalog: offer,
          pricing: offer,
          websiteTable: offer,
          api: offer,
        });
        at(FIRST_LIST_MOMENT);
        expect(await shown()).toEqual({
          catalog: list,
          pricing: list,
          websiteTable: list,
          api: list,
        });
      } finally {
        await app.close();
      }
    },
  );

  it('moves the home page comparison to the list price', () => {
    const lowest = () => {
      const model = homePriceModels().find((entry) => entry.id === 'minimax/h3-lite');
      if (!model) throw new Error('H3 Lite is missing from the home page prices');
      return JSON.stringify(model);
    };
    at(LAST_OFFER_MOMENT);
    const before = lowest();
    at(FIRST_LIST_MOMENT);
    expect(lowest()).not.toBe(before);
  });

  it('names the end of the offer and the next price while the offer runs', () => {
    at(LAST_OFFER_MOMENT);
    expect(routeOf('minimax/h3-lite').publishedPricing?.conditions.join(' ')).toMatch(
      /December 31, 2026.*\$0\.025 \/ second at 480p.*\$0\.04 at 768p/,
    );
    expect(routeOf('minimax/h3-highspeed').publishedPricing?.conditions.join(' ')).toMatch(
      /December 31, 2026.*\$0\.06 \/ second at 768p/,
    );
    at(FIRST_LIST_MOMENT);
    for (const modelId of ['minimax/h3-lite', 'minimax/h3-highspeed'])
      expect(routeOf(modelId).publishedPricing?.conditions.join(' ')).not.toMatch(/December 31/);
  });

  it.each(PRICES)(
    'settles $modelId at $resolution at the price of the moment it was submitted',
    ({ modelId, resolution, offer, list }) => {
      const input = request(modelId, resolution);
      const submitted = () => JSON.parse(JSON.stringify(routeOf(modelId))) as Route;
      const deployment = catalog.deployments.find(
        (entry) => entry.id === routeOf(modelId).deploymentId,
      )!;
      at(LAST_OFFER_MOMENT);
      const during = submitted();
      at(FIRST_LIST_MOMENT);
      const after = submitted();
      expect(listedPriceFallbackQuote(during, input, deployment)?.amountMicros).toBe(offer * 5);
      expect(listedPriceFallbackQuote(after, input, deployment)?.amountMicros).toBe(list * 5);
    },
  );

  it.each(PRICES)(
    'bills a reference video for $modelId at $resolution at the same rate as the output',
    ({ modelId, resolution, offer, list }) => {
      const input = parseGenerationRequest({
        modelId,
        operation: 'reference-to-video',
        routeId: routeIdOf(modelId),
        billing: 'managed',
        input: {
          prompt: 'Match the camera move',
          resolution,
          duration: 5,
          references: [{ type: 'video', asset: { url: 'https://assets.example.com/clip.mp4' } }],
        },
      });
      const hold = () =>
        planGeneration(input, {
          executableRouteIds: [routeIdOf(modelId)],
          inputMedia: { referenceVideoDurationsSeconds: [4] },
        }).reservationMicros!;
      at(LAST_OFFER_MOMENT);
      const before = hold();
      expect(before % offer).toBe(0);
      expect(before).toBeGreaterThan(offer * 5);
      at(FIRST_LIST_MOMENT);
      expect(hold()).toBe((before / offer) * list);
    },
  );

  it('refuses a cap taken from the offer price once the list price applies', () => {
    at(FIRST_LIST_MOMENT);
    const plan = planGeneration(request('minimax/h3-lite', '768p', { maxCostMicros: 100_000 }), {
      executableRouteIds: [routeIdOf('minimax/h3-lite')],
    });
    expect(plan.selectedRouteId).toBeNull();
  });

  it('keeps one price for a job that is submitted while the price changes', async () => {
    const pg = new PGlite();
    let onQuery: ((text: string) => void) | undefined;
    const query = async (text: string, values?: unknown[]) => {
      onQuery?.(text);
      if (!values?.length && text.includes(';')) {
        const last = (await pg.exec(text)).at(-1);
        return { rows: last?.rows ?? [], rowCount: last?.rows.length || last?.affectedRows || 0 };
      }
      const result = await pg.query(text, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const adapter = (id: string) =>
      ({
        id,
        isConfigured: (route: Route) => route.adapter === id,
        submit: async () => ({ upstreamId: randomUUID() }),
        poll: async () => ({ status: 'processing' }),
      }) as unknown as ProviderAdapter;
    const engine = createEngine({
      pool: {
        query,
        connect: async () => ({ query, release: () => undefined }),
        end: async () => undefined,
      } as unknown as Pool,
      vaultKey: '33'.repeat(32),
      storage: privateStorageFixture(),
      adapters: [adapter('replicate'), adapter('minimax')],
    });
    at(LAST_OFFER_MOMENT);
    await engine.initialize();
    await engine.ensureWorkspace('w', 90_000_000);

    /** Submits one job. The clock passes the moment of the change at the given read of the time. */
    const submitWithChangeAt = async (read: number) => {
      let reads = 0;
      const plan = { from: 0, to: 0 };
      onQuery = (text) => {
        if (text.includes('mr_managed_route_cooldowns')) plan.from = reads + 1;
        if (text.includes('INTO mr_execution_pools')) plan.to ||= reads + 1;
      };
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
        reads += 1;
        return (reads < read ? LAST_OFFER_MOMENT : FIRST_LIST_MOMENT).getTime();
      });
      const { id } = await engine.submit({
        workspaceId: 'w',
        idempotencyKey: randomUUID(),
        input: parseGenerationRequest({
          modelId: 'minimax/h3-lite',
          routeId: routeIdOf('minimax/h3-lite'),
          operation: 'text-to-video',
          billing: 'managed',
          input: { prompt: 'Paper lanterns over a river', resolution: '768p', duration: 5 },
        }),
      });
      clock.mockRestore();
      onQuery = undefined;
      const { rows } = await pg.query<{ route: Route; hold: string }>(
        'SELECT route_snapshot AS route, reserved_micros AS hold FROM mr_jobs WHERE id=$1',
        [id],
      );
      const { route, hold } = rows[0]!;
      return { plan, hold: Number(hold), stored: 5 * listedRate(route, '768p')! };
    };

    // Try every read of the time between the query before the plan and the first one after it.
    const { plan } = await submitWithChangeAt(Infinity);
    expect(plan.from).toBeGreaterThan(0);
    expect(plan.to).toBeGreaterThan(plan.from);
    const holds = new Set<number>();
    for (let read = plan.from; read <= plan.to; read += 1) {
      const { hold, stored } = await submitWithChangeAt(read);
      expect(stored, `price changed at read ${read} of ${plan.from}-${plan.to}`).toBe(hold);
      holds.add(hold);
    }
    expect([...holds].sort()).toEqual([100_000, 200_000]);
    await pg.close();
  }, 30_000);

  it('tells an open page when the price changes, and then stops looking', () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    at(new Date('2026-12-31T23:50:00Z'));
    const before = startedScheduledPrices();
    expect(nextScheduledPriceAt()).toBe(FIRST_LIST_MOMENT.getTime());
    const onChange = vi.fn();
    const stop = watchScheduledPrices(onChange);
    vi.advanceTimersByTime(10 * 60_000 - 1);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(startedScheduledPrices()).toBeGreaterThan(before);
    expect(nextScheduledPriceAt()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    stop();

    at(new Date('2026-12-31T23:50:00Z'));
    watchScheduledPrices(onChange)();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([1, 2, 3, 4, 5, 6])(
    'tells an open page once when the price changes at read %i of a timer',
    (read) => {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      // The page looks at the clock at least once a minute, here in the last moment of the offer.
      at(new Date(LAST_OFFER_MOMENT.getTime() - 60_000));
      const onChange = vi.fn();
      const stop = watchScheduledPrices(onChange);
      let reads = 0;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
        reads += 1;
        return (reads < read ? LAST_OFFER_MOMENT : FIRST_LIST_MOMENT).getTime();
      });
      vi.advanceTimersByTime(60_000);
      clock.mockRestore();
      vi.advanceTimersByTime(10_000);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      stop();
    },
  );

  it('shows the new price in a dashboard search that was open before the change', () => {
    const label = () => modelPriceLabel(catalog.models.find(({ id }) => id === 'minimax/h3-lite')!);
    at(LAST_OFFER_MOMENT);
    const before = label();
    expect(before).toBeTruthy();
    expect(label()).toBe(before);
    at(FIRST_LIST_MOMENT);
    expect(label()).not.toBe(before);
  });

  // Next.js reads this setting from the source text of the page.
  it.each([
    'page.tsx',
    'models/page.tsx',
    '[provider]/page.tsx',
    '[provider]/[series]/page.tsx',
    'docs/page.tsx',
    'docs/[slug]/page.tsx',
    'docs/guides/[slug]/page.tsx',
    'playground/selection/[provider]/[model]/[operation]/page.tsx',
  ])('rebuilds %s every hour, because it shows prices', (path) => {
    const source = readFileSync(new URL(`../apps/web/app/${path}`, import.meta.url), 'utf8');
    expect(source).toMatch(/^export const revalidate = 3600;$/m);
  });

  it('leaves every other published price as it was', () => {
    const others = () =>
      JSON.stringify(
        catalog.routes.filter(
          (route) => !PRICES.some(({ modelId }) => route.id === routeIdOf(modelId)),
        ),
      );
    at(LAST_OFFER_MOMENT);
    const before = others();
    at(FIRST_LIST_MOMENT);
    expect(others()).toBe(before);
  });
});
