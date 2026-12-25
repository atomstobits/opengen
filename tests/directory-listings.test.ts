import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalog, modelSeries } from '@media-router/catalog';
import { buildMcpServerCard } from '../apps/web/app/.well-known/discovery';

const file = (path: string) => new URL(`../${path}`, import.meta.url);
const text = (path: string) => readFileSync(file(path), 'utf8');
const json = (path: string) => JSON.parse(text(path));

/** "184 routes", "12 providers": true on the day they are typed, and wrong at the next catalog change. */
const typedCount =
  /\b\d+\s+(?:\w+\s+){0,2}(?:routes?|providers?|models?|series|variants?|deployments?)\b/i;

describe('server.json, the entry in the official MCP registry', () => {
  it('has the version of the package it describes', () => {
    expect(json('server.json').version).toBe(json('package.json').version);
  });

  it('describes the same server as the hosted server card', () => {
    const entry = json('server.json');
    const card = buildMcpServerCard('https://opengen.dev');
    expect(entry.name).toBe('dev.opengen/opengen');
    expect(entry.name).toBe(card.name);
    expect(entry.websiteUrl).toBe(card.websiteUrl);
    expect(entry.repository.url).toBe(card.repository.url);
    expect(entry.remotes).toEqual([
      { type: 'streamable-http', url: 'https://opengen.dev/mcp' },
      { type: 'streamable-http', url: 'https://opengen.dev/mcp/readonly' },
    ]);
    expect(entry.remotes.map((remote: { url: string }) => remote.url)).toEqual(
      card.remotes.map((remote: { url: string }) => remote.url),
    );
    for (const icon of entry.icons) {
      const { origin, pathname } = new URL(icon.src);
      expect(origin).toBe('https://opengen.dev');
      expect(existsSync(file(`apps/web/public${pathname}`)), pathname).toBe(true);
    }
  });

  it('fits the registry limits', () => {
    const { description, title } = json('server.json');
    expect(description.length).toBeLessThanOrEqual(100);
    expect(title.length).toBeLessThanOrEqual(100);
  });
});

describe('catalog counts', () => {
  it('stay out of the descriptions that directories copy', () => {
    for (const path of [
      'server.json',
      'package.json',
      'packages/sdk/package.json',
      'apps/cli/packaging/package.template.json',
      'plugins/opengen/.claude-plugin/plugin.json',
    ])
      expect(json(path).description, path).not.toMatch(typedCount);
    expect(text('glama.json')).not.toMatch(typedCount);
  });

  it('match the catalog where the docs state them', () => {
    const providers = new Set(catalog.deployments.map((deployment) => deployment.providerId)).size;
    const verified = catalog.routes.filter((route) => route.status === 'live-verified').length;
    const models = text('packages/docs/content/docs/models-and-catalog.md');
    for (const claim of [
      `description: Discover ${catalog.models.length} exact`,
      `${catalog.routes.length} regional routes across ${providers} providers.`,
      `summary: OpenGen catalogs ${catalog.models.length} exact image, video, audio, 3D, and interactive world model variants across ${modelSeries.length} series, ${providers} serving providers, and ${catalog.routes.length} regional routes.`,
      `OpenGen catalogs **${catalog.models.length}** exact variants`,
      `(${modelSeries.length} series across `,
      `(${catalog.deployments.length} deployments across ${providers} serving providers:`,
      `(${catalog.routes.length} total routes: **${verified}** \`live-verified\``,
      `and **${catalog.routes.length - verified}** \`documented\``,
    ])
      expect(models).toContain(claim);
    expect(text('packages/docs/content/docs/faq.md')).toContain(
      `## Are all ${catalog.routes.length} routes in the catalog live-verified`,
    );
    expect(text('packages/docs/content/docs/mcp.md')).toContain(
      `listing all ${catalog.models.length} exact models`,
    );
  });
});
