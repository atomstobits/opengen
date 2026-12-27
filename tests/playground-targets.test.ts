import { expect, it } from 'vitest';
import { catalog } from '@media-router/catalog/data';
import { selectModelRoutes } from '@media-router/catalog/route-order';
import { playgroundDestination, playgroundTargets } from '../apps/web/app/playground/targets';

it('prerenders each public pair exactly once, independently of case-sensitive URL encoding', () => {
  const pairsOf = (routes: typeof catalog.routes) =>
    new Set(routes.flatMap((r) => r.operations.map((op) => r.modelId + '/' + op)));
  const pairs = pairsOf(catalog.routes);
  const open = pairsOf(catalog.routes.filter((r) => r.status !== 'retired'));
  const targets = playgroundTargets();
  expect(targets.length).toBe(pairs.size);
  for (const { provider, model, operation } of targets) {
    const id = provider + '/' + model;
    expect(pairs.has(id + '/' + operation)).toBe(true);
    expect(playgroundDestination(new URLSearchParams({ model: id, operation }))).toBe(
      '/playground/selection' + (open.has(id + '/' + operation) ? '/' + id + '/' + operation : ''),
    );
  }
});

it('rewrites canonical single-param ?model= URLs to their default active operation prerender target', () => {
  const activeModelIds = [
    ...new Set(catalog.routes.filter((r) => r.status !== 'retired').map((r) => r.modelId)),
  ];
  expect(activeModelIds.length).toBeGreaterThan(0);
  for (const modelId of activeModelIds) {
    const defaultOperation = selectModelRoutes(modelId, catalog).find((r) => r.status !== 'retired')
      ?.operations[0];
    expect(defaultOperation).toBeTruthy();
    expect(playgroundDestination(new URLSearchParams({ model: modelId }))).toBe(
      `/playground/selection/${modelId}/${defaultOperation}`,
    );
    expect(
      playgroundDestination(new URLSearchParams({ model: modelId, utm_source: 'chatgpt.com' })),
    ).toBe(`/playground/selection/${modelId}/${defaultOperation}`);
  }
  // Empty operation, duplicate model, or alias must remain on the request renderer.
  expect(
    playgroundDestination(new URLSearchParams('model=bytedance%2Fseedance-2.5&operation=')),
  ).toBe('/playground/selection');
  expect(
    playgroundDestination(
      new URLSearchParams('model=bytedance%2Fseedance-2.5&model=openai%2Fgpt-image-2'),
    ),
  ).toBe('/playground/selection');
  expect(playgroundDestination(new URLSearchParams('model=fal%2Fh3-max'))).toBe(
    '/playground/selection',
  );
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
