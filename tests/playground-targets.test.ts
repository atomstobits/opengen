import { expect, it } from 'vitest';
import { catalog } from '@media-router/catalog/data';
import { playgroundDestination, playgroundTargets } from '../apps/web/app/playground/targets';

it('prerenders each active public pair exactly once, independently of case-sensitive URL encoding', () => {
  const pairs = new Set(
    catalog.routes
      .filter((r) => r.status !== 'retired')
      .flatMap((r) => r.operations.map((op) => r.modelId + '/' + op)),
  );
  const targets = playgroundTargets();
  expect(targets.length).toBe(pairs.size);
  for (const { provider, model, operation } of targets) {
    const id = provider + '/' + model;
    expect(pairs.has(id + '/' + operation)).toBe(true);
    expect(playgroundDestination(new URLSearchParams({ model: id, operation }))).toBe(
      '/playground/selection/' + id + '/' + operation,
    );
  }
});
it('retains server validation for ambiguous URLs, aliases, exact routes, samples and regions', () => {
  const query = 'model=bytedance%2Fseedance-2.5&operation=text-to-video';
  expect(playgroundDestination(new URLSearchParams('utm_source=docs'))).toBeUndefined();
  for (const extra of [
    'route=foo',
    'region=us',
    'sample=arbitrary',
    'example=tv01',
    'example=',
    'model=wrong',
    'operation=video-edit',
  ]) {
    expect(playgroundDestination(new URLSearchParams(query + '&' + extra))).toBe(
      '/playground/selection',
    );
  }
  for (const invalid of [
    'model=bad%2F..',
    'model=x&operation=unknown',
    'model=bytedance%2Fseedance-2.5&operation=text-to-image',
  ]) {
    expect(playgroundDestination(new URLSearchParams(invalid))).toBe('/playground/selection');
  }
});
