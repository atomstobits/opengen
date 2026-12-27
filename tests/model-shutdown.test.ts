import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  getModelDetail,
  planGeneration,
  searchCatalog,
  validateCatalog,
} from '@media-router/catalog';
import {
  lifecycleLabel,
  modelLifecycles,
  routeRetirementNotice,
  routeRetirements,
} from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';

const DAY = 86_400_000;
const dated = Object.entries(modelLifecycles).flatMap(([id, { shutdownOn }]) =>
  shutdownOn ? [[id, shutdownOn] as const] : [],
);
const routesOf = (id: string) => catalog.routes.filter(({ modelId }) => modelId === id);
const lifecycleOf = (id: string) => getModelDetail(id)!.model.lifecycle!;
const closing = (day: string) => new Date(Date.parse(day) - DAY);
const at = (moment: Date) => vi.setSystemTime(moment);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(new Date('2026-12-28T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a model that shuts down on a date', () => {
  it.each(dated)('closes every route of %s a day before %s', (id, day) => {
    const routes = routesOf(id);
    expect(routes.length).toBeGreaterThan(0);
    const closesAt = closing(day);
    // 10:00 UTC the day before is the first moment that is already that day somewhere.
    expect(closesAt.getTime()).toBeLessThan(Date.parse(day) - 14 * 3_600_000);
    expect(lifecycleOf(id)).toMatchObject({
      status: 'deprecated',
      shutdownOn: day,
      closesAt: closesAt.toISOString(),
    });
    for (const { retirement } of routes)
      expect(retirement).toMatchObject({ removedOn: day, closesAt: closesAt.toISOString() });

    at(new Date(closesAt.getTime() - 1));
    expect(routes.map(({ status }) => status)).not.toContain('retired');
    expect(lifecycleOf(id).status).toBe('deprecated');
    at(closesAt);
    expect(new Set(routes.map(({ status }) => status))).toEqual(new Set(['retired']));
    expect(lifecycleOf(id).status).toBe('retired');
  });

  it('leaves every other route open, and the catalog valid', () => {
    const ending = new Set([
      ...dated.map(([id]) => id),
      ...Object.keys(routeRetirements).map(
        (id) => catalog.routes.find((route) => route.id === id)!.modelId,
      ),
    ]);
    const others = () =>
      catalog.routes.filter(({ modelId }) => !ending.has(modelId)).map(({ status }) => status);
    const before = others();
    at(new Date('2028-01-01T00:00:00Z'));
    expect(others()).toEqual(before);
    expect(before).not.toContain('retired');
    expect(validateCatalog()).toEqual([]);
  });

  it('keeps a model without a date open', () => {
    const open = Object.entries(modelLifecycles).filter(([, { shutdownOn }]) => !shutdownOn);
    expect(open.length).toBeGreaterThan(0);
    at(new Date('2028-01-01T00:00:00Z'));
    for (const [id] of open) {
      expect(lifecycleOf(id).status).toBe('deprecated');
      expect(lifecycleOf(id)).not.toHaveProperty('closesAt');
      expect(routesOf(id).some(({ status }) => status !== 'retired')).toBe(true);
    }
  });

  it('names only models that are not ending themselves as the replacement', () => {
    for (const [id, { replacements = [] }] of Object.entries(modelLifecycles))
      for (const next of replacements) {
        expect(getModelDetail(next), `${id} → ${next}`).toBeDefined();
        expect(modelLifecycles[next], `${id} → ${next}`).toBeUndefined();
      }
  });

  it('refuses a request after the closing, with the date and what to use instead', () => {
    const id = 'openai/gpt-image-2';
    const request = (routeId?: string) =>
      parseGenerationRequest({
        modelId: id,
        operation: 'text-to-image',
        billing: 'managed',
        ...(routeId ? { routeId } : {}),
        input: { prompt: 'A carved stone lantern', resolution: '1K', quality: 'low' },
      });
    const executableRouteIds = routesOf(id).map((route) => route.id);
    const plan = (routeId?: string) => planGeneration(request(routeId), { executableRouteIds });

    expect(plan().selectedRouteId).not.toBeNull();
    expect(plan().candidates[0]!.notices.join(' ')).toContain('2027-02-10');
    at(closing('2027-02-10'));
    const said = /This model is retired\. Its shutdown date is 2027-02-10.*openai\/gpt-image-2\.6/;
    expect(() => plan()).toThrow(said);
    for (const routeId of executableRouteIds) expect(() => plan(routeId)).toThrow(said);
  });

  it('leaves the search once it is closed, and can still be opened', () => {
    const found = () => searchCatalog('gpt-image-2').map(({ id }) => id);
    expect(found()).toContain('openai/gpt-image-2');
    at(closing('2027-02-10'));
    expect(found()).not.toContain('openai/gpt-image-2');
    expect(getModelDetail('openai/gpt-image-2')).toBeDefined();
  });
});

describe('the words for it', () => {
  it('name the date before, and say that it is over after', () => {
    const lifecycle = lifecycleOf('openai/gpt-image-2');
    expect(lifecycleLabel(lifecycle)).toBe('Deprecated · Shuts down 2027-02-10');
    expect(routeRetirementNotice(routesOf('openai/gpt-image-2')[0]!.retirement!)).toMatch(
      /^This model shuts down on 2027-02-10\. OpenGen takes no new jobs on it from 2027-02-09 00:00 UTC\. /,
    );
    at(closing('2027-02-10'));
    expect(lifecycleLabel(lifecycle)).toBe('Retired · Shut down 2027-02-10');
    expect(lifecycleLabel(lifecycleOf('google/nano-banana-2'))).toBe('Deprecated');
  });

  it('speaks of the closing in the past once it has happened', () => {
    const notice = (day: string) => {
      vi.setSystemTime(new Date(day));
      return ['openai/gpt-image-2', 'tencent/hunyuan-3d-3.1-pro'].map((id) =>
        routeRetirementNotice(routesOf(id).find(({ retirement }) => retirement)!.retirement!),
      );
    };
    const [modelBefore, routeBefore] = notice('2026-12-28T00:00:00Z');
    expect(modelBefore).toContain(
      'This model shuts down on 2027-02-10. OpenGen takes no new jobs on it from 2027-02-09 00:00 UTC.',
    );
    expect(routeBefore).toContain('The provider removes this route on 2027-02-08. OpenGen takes');
    const [modelAfter, routeAfter] = notice('2027-02-09T00:00:00Z');
    expect(modelAfter).toContain(
      'This model is retired. Its shutdown date is 2027-02-10. OpenGen has taken no new jobs on it since 2027-02-09 00:00 UTC.',
    );
    expect(routeAfter).toContain(
      'This route is closed. Its provider set 2027-02-08 as the removal date. OpenGen has taken',
    );
  });
});
