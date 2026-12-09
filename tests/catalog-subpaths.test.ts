import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog, companies, modelProviders, modelSeries } from '@media-router/catalog';
import { catalog as dataCatalog } from '@media-router/catalog/data';
import {
  companies as metaCompanies,
  modelProviders as metaProviders,
  modelSeries as metaSeries,
} from '@media-router/catalog/series-meta';

const rootDir = resolve(import.meta.dirname, '..');

describe('catalog lightweight subpaths & playground RSC payload hygiene', () => {
  it('re-exports identical series metadata from @media-router/catalog/series-meta with zero runtime imports', async () => {
    expect(metaProviders).toBe(modelProviders);
    expect(metaCompanies).toBe(companies);
    expect(metaSeries).toBe(modelSeries);
    expect(metaProviders.length).toBeGreaterThan(0);
    expect(metaSeries.length).toBeGreaterThan(0);

    const source = await readFile(resolve(rootDir, 'packages/catalog/src/series-meta.ts'), 'utf8');
    const importLines = source
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('import '));
    expect(importLines.length).toBeGreaterThan(0);
    for (const line of importLines) {
      expect(line.startsWith('import type ')).toBe(true);
    }
  });

  it('re-exports the canonical catalog object from @media-router/catalog/data', () => {
    expect(dataCatalog).toBe(catalog);
    expect(dataCatalog.models.length).toBeGreaterThan(0);
    expect(dataCatalog.routes.length).toBeGreaterThan(0);
  });

  it('keeps full catalog objects out of /playground and /playground/compare RSC props', async () => {
    const [playgroundPage, comparePage] = await Promise.all([
      readFile(resolve(rootDir, 'apps/web/app/playground/page.tsx'), 'utf8'),
      readFile(resolve(rootDir, 'apps/web/app/playground/compare/page.tsx'), 'utf8'),
    ]);
    expect(playgroundPage).not.toContain('catalog={catalog}');
    expect(comparePage).not.toContain('catalog={catalog}');
  });
});
