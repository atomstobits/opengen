import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { firstImage } from '../apps/web/app/agent-setup-prompt';
import type { FirstRequest } from '../apps/web/app/dashboard/first-request';

// Same approach as operations-ui.test.ts: compile the real client components, then render them.
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.first-request-ui-'));
const entry = join(temporary, 'components.cjs');
await build({
  stdin: {
    contents: `export {CreatedKeyDialog} from './apps/web/app/dashboard/created-key-dialog'; export {FirstRequestView} from './apps/web/app/dashboard/first-request-panel'; export {WorkspaceOverview} from './apps/web/app/dashboard/overview'; export {webEditionClient} from '@opengen/web-edition/client';`,
    resolveDir: join(import.meta.dirname, '..'),
    loader: 'tsx',
  },
  alias: {
    '@opengen/web-edition/client': join(
      import.meta.dirname,
      '../apps/web/app/edition-client-oss.ts',
    ),
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  loader: { '.css': 'empty' },
});
const { CreatedKeyDialog, FirstRequestView, WorkspaceOverview, webEditionClient } = requireFromTest(
  entry,
) as typeof import('../apps/web/app/dashboard/created-key-dialog') &
  typeof import('../apps/web/app/dashboard/first-request-panel') &
  typeof import('../apps/web/app/dashboard/overview') &
  typeof import('../apps/web/app/edition-client-oss');
afterAll(() => rm(temporary, { recursive: true, force: true }));

const klingRoute = 'kling-ap-southeast-1/kling-kling-image-4.0';
const token = `og_sk_${'b'.repeat(64)}`;
const free: FirstRequest = {
  kind: 'free',
  remaining: 2,
  request: { ...firstImage, routeId: klingRoute },
};
const paid = (needsCredit: boolean, billing: 'managed' | 'byok' = 'managed'): FirstRequest => ({
  kind: 'paid',
  modelName: 'FLUX 3 Klein',
  costMicros: 9_000,
  needsCredit,
  request: {
    modelId: 'bfl/flux-3-klein',
    operation: 'text-to-image',
    billing,
    input: firstImage.input,
    ...(billing === 'managed' ? { maxCostMicros: 9_000 } : {}),
  },
});

type ViewState = Parameters<typeof FirstRequestView>[0]['state'];
const view = (state: ViewState, hosted = true) =>
  renderToStaticMarkup(
    createElement(FirstRequestView, {
      state,
      hosted,
      origin: 'https://opengen.dev',
      token,
      keyId: 'key-1',
      onRetry: () => {},
    }),
  );
const ready = (first: FirstRequest | null, hosted = true) =>
  view({ status: 'ready', first }, hosted);

describe('the request beside a new key', () => {
  it('offers the free image, its command and where the image will appear', () => {
    const html = ready(free);
    expect(html).toContain('Make a free image');
    expect(html).toContain('2 free images left');
    expect(html).toContain('/v1/generations');
    expect(html).toContain('&quot;maxCostMicros&quot;: 0');
    expect(html).toMatch(
      /<a[^>]*href="\/app\/activity"[^>]*target="_blank"|target="_blank"[^>]*href="\/app\/activity"/,
    );
    expect(html).not.toContain('/billing');
    expect(ready({ ...free, remaining: 1 })).toContain('1 free image left');
  });

  it('keeps the command, which holds the key, out of session recordings and links', () => {
    const html = ready(free);
    expect(html.split(token)).toHaveLength(2);
    expect(html).toMatch(/<pre[^>]*class="[^"]*og-private-content ph-no-capture"[^>]*>/);
    expect(html).toMatch(/<pre[^>]*data-og-private="true"/);
    for (const [, href] of html.matchAll(/href="([^"]*)"/g)) expect(href).not.toContain('og_sk_');
  });

  it('shows the live price and no offer when no free image is left', () => {
    const html = ready(paid(false));
    expect(html).toContain('FLUX 3 Klein');
    expect(html).toContain('$0.009');
    expect(html).not.toMatch(/free/i);
    expect(html).not.toContain('/billing');
  });

  it('asks for credit only when this workspace needs it', () => {
    expect(ready(paid(true))).toMatch(/href="\/billing"/);
    const selfHosted = ready(paid(true), false);
    expect(selfHosted).not.toContain('/billing');
    expect(selfHosted).toContain('/app/providers');
  });

  it('says who bills a request that uses the workspace’s own provider key', () => {
    expect(ready(paid(false, 'byok'))).toContain('Your provider bills you');
    expect(ready(paid(false))).not.toContain('Your provider bills you');
  });

  it('shows a self-hosted copy a request without any offer', () => {
    const html = ready(paid(false), false);
    expect(html).toContain('/v1/generations');
    expect(html).not.toMatch(/free/i);
  });

  it('shows no command without a known price', () => {
    for (const html of [
      view({ status: 'loading' }),
      view({ status: 'error' }),
      ready(null),
      ready(null, false),
    ]) {
      expect(html).not.toContain('curl');
      expect(html).not.toContain(token);
    }
    expect(view({ status: 'error' })).toContain('Try again');
    expect(ready(null)).toContain('/app/providers');
  });

  it('appears in the dialog for a new key only, between the key and the confirmation', () => {
    const dialog = (firstRequest?: Parameters<typeof CreatedKeyDialog>[0]['firstRequest']) =>
      renderToStaticMarkup(
        createElement(CreatedKeyDialog, { token, onConfirmSaved: () => {}, firstRequest }),
      );
    const heading = 'Make your first image';
    const html = dialog({
      keyId: 'key-1',
      authority: { workspaceId: 'studio', recoveryScope: 'scope' },
    });
    expect(html.indexOf(token)).toBeLessThan(html.indexOf(heading));
    expect(html.indexOf(heading)).toBeLessThan(html.indexOf('type="checkbox"'));
    expect(dialog()).not.toContain(heading);
  });
});

describe('the workspace home', () => {
  const { features } = webEditionClient;
  afterEach(() => {
    webEditionClient.features = features;
  });
  const home = (props: Partial<Parameters<typeof WorkspaceOverview>[0]>, hosted = true) => {
    webEditionClient.features = { ...features, billing: hosted };
    const html = renderToStaticMarkup(
      createElement(WorkspaceOverview, {
        availableMicros: 0,
        reservedMicros: 0,
        hasReadPermission: true,
        recentActivity: [],
        hasMoreActivity: false,
        loading: false,
        freeImage: null,
        ...props,
      }),
    );
    return html.slice(html.indexOf('aria-label="Available credit"'), html.indexOf('</section>'));
  };
  const freeImage = { remaining: 2, routeId: klingRoute };

  it('puts the free image ahead of “Add credit” while one is left', () => {
    const card = home({ freeImage });
    expect(card).toContain('2 free images left');
    expect(card).toContain(
      `/playground?model=kling%2Fkling-image-4.0&amp;operation=text-to-image&amp;route=${encodeURIComponent(klingRoute)}`,
    );
    expect(card.indexOf('Make a free image')).toBeGreaterThan(-1);
    expect(card.indexOf('Make a free image')).toBeLessThan(card.indexOf('Add credit'));
    expect(card.match(/button-dark/g)).toHaveLength(1);
  });

  it('leads with “Add credit” when none is left', () => {
    const card = home({});
    expect(card).toContain('Add credit');
    expect(card).not.toMatch(/free/i);
  });

  it('never makes the offer on a self-hosted copy', () => {
    const card = home({ freeImage }, false);
    expect(card).not.toMatch(/free/i);
    expect(card).toContain('/app/providers');
  });
});
