import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { firstImage } from '../apps/web/app/agent-setup-prompt';
import type { FirstRequest } from '../apps/web/app/dashboard/first-request';
import { renderedText } from './helpers/rendered-text';

// Same approach as operations-ui.test.ts: compile the real client components, then render them.
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.first-request-ui-'));
const entry = join(temporary, 'components.cjs');
await build({
  stdin: {
    contents: `export {CreatedKeyDialog} from './apps/web/app/dashboard/created-key-dialog'; export {FirstRequestView} from './apps/web/app/dashboard/first-request-panel'; export {FirstKeyStart} from './apps/web/app/dashboard/first-key-start'; export {WorkspaceOverview} from './apps/web/app/dashboard/overview'; export {webEditionClient} from '@opengen/web-edition/client';`,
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
const { CreatedKeyDialog, FirstKeyStart, FirstRequestView, WorkspaceOverview, webEditionClient } =
  requireFromTest(entry) as typeof import('../apps/web/app/dashboard/created-key-dialog') &
    typeof import('../apps/web/app/dashboard/first-request-panel') &
    typeof import('../apps/web/app/dashboard/first-key-start') &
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

type ViewProps = Parameters<typeof FirstRequestView>[0];
type ViewState = ViewProps['state'];
const view = (state: ViewState, hosted = true, props: Partial<ViewProps> = {}) =>
  renderToStaticMarkup(
    createElement(FirstRequestView, {
      state,
      hosted,
      origin: 'https://opengen.dev',
      token,
      keyId: 'key-1',
      commandCopied: false,
      picture: { status: 'idle' },
      onRetry: () => {},
      onMakeHere: () => {},
      ...props,
    }),
  );
const ready = (first: FirstRequest | null, hosted = true, props: Partial<ViewProps> = {}) =>
  view({ status: 'ready', first }, hosted, props);
const buttons = (html: string) =>
  [...html.matchAll(/<button[\s\S]*?<\/button>/g)].map(([tag]) => renderedText(tag));

describe('the request beside a new key', () => {
  it('offers the free image, its command and what the command does', () => {
    const html = ready(free);
    expect(html).toContain('Make a free image');
    expect(html).toContain('2 free images left');
    expect(html).toContain('/v1/generations');
    expect(html).toContain('&quot;maxCostMicros&quot;:0');
    expect(html).toContain('can’t charge you');
    expect(html).toContain('The command saves the image in the folder you are in.');
    expect(html).toContain('WSL or Git Bash');
    expect(html).toMatch(
      /<a[^>]*href="\/app\/activity"[^>]*target="_blank"|target="_blank"[^>]*href="\/app\/activity"/,
    );
    expect(html).not.toContain('/billing');
    expect(ready({ ...free, remaining: 1 })).toContain('1 free image left');
  });

  it('says what to do next, whether or not the browser let the page copy the command', () => {
    const copied = ready(free, true, { commandCopied: true });
    expect(copied).toContain('The command is copied. Paste it into a terminal and press Enter.');
    const notCopied = ready(free);
    expect(notCopied).not.toContain('is copied');
    expect(notCopied).toContain('Copy the command, paste it into a terminal and press Enter.');
    for (const html of [copied, notCopied]) expect(buttons(html)).toContain('Copy command');
  });

  it('makes “Copy command” the main button only when the command can run now', () => {
    const copyButton = (first: FirstRequest) =>
      ready(first).match(/<button(?:(?!<button)[\s\S])*?Copy command/)![0];
    for (const first of [free, paid(false), paid(false, 'byok')])
      expect(copyButton(first)).toContain('button-dark');
    expect(copyButton(paid(true))).toContain('button-outline');
  });

  it('can make the image on the page, but only when it is free', () => {
    expect(buttons(ready(free))).toContain('Make it here');
    for (const first of [paid(false), paid(true), paid(false, 'byok')])
      for (const hosted of [true, false])
        expect(buttons(ready(first, hosted))).not.toContain('Make it here');

    const making = ready(free, true, { picture: { status: 'making' } });
    expect(buttons(making)).not.toContain('Make it here');
    expect(making).toContain('Making your image');
  });

  it('shows the image beside the command, out of session recordings', () => {
    const url = 'https://opengen.dev/media/v1.payload.signature.png';
    const html = ready(free, true, {
      picture: {
        status: 'ready',
        image: { url, mediaType: 'image/png' } as Extract<
          ViewProps['picture'],
          { status: 'ready' }
        >['image'],
      },
    });
    expect(html).toMatch(new RegExp(`<img[^>]*src="${url}"`));
    const frame = html.lastIndexOf('<div', html.indexOf('<img'));
    expect(html.slice(frame, html.indexOf('<img'))).toMatch(
      /og-private-content ph-no-capture"[^>]*data-og-private="true"/,
    );
    expect(html).toContain('this same image');
    expect(html).not.toContain('2 free images left');
    expect(html).toContain('/v1/generations');
  });

  it('says why there is no image, and offers another try only when one can help', () => {
    const failed = (ended: boolean) =>
      ready(free, true, {
        picture: { status: 'failed', message: 'The provider is busy.', ended },
      });
    for (const ended of [true, false]) {
      expect(failed(ended)).toContain('The provider is busy.');
      expect(failed(ended)).toContain('role="alert"');
    }
    expect(buttons(failed(false))).toContain('Try again');
    expect(buttons(failed(true))).not.toContain('Try again');
    expect(failed(true)).toContain('href="/playground"');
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
    expect(html).toMatch(
      new RegExp(
        `<code[^>]*og-private-content ph-no-capture"[^>]*data-og-private="true"[^>]*>${token}`,
      ),
    );
    expect(html.indexOf(token)).toBeLessThan(html.indexOf(heading));
    expect(html.indexOf(heading)).toBeLessThan(html.indexOf('type="checkbox"'));
    expect(dialog()).not.toContain(heading);
  });
});

describe('the keys page before the first key', () => {
  const start = (state: ViewState, hosted = true) =>
    renderToStaticMarkup(
      createElement(FirstKeyStart, {
        state,
        hosted,
        busy: false,
        onCreate: () => {},
        onOtherSettings: () => {},
      }),
    );

  it('has one button that makes the key and copies the command, and says what the key can do', () => {
    const html = start({ status: 'ready', first: free });
    expect(buttons(html)).toEqual(['Create key and copy the command', 'Other settings']);
    expect(html.match(/button-dark/g)).toHaveLength(1);
    expect(html).toContain('The key can read and generate, and ends in 30 days.');
    expect(html).toContain('to make a free image. You have 2 left. It can’t charge you.');
  });

  it('shows a price before the press when the image is not free', () => {
    const html = start({ status: 'ready', first: paid(false) });
    expect(html).toContain('one image with FLUX 3 Klein for about $0.009.');
    expect(html).not.toMatch(/free/i);
    expect(html).not.toContain('/billing');
    expect(start({ status: 'ready', first: paid(true) })).toMatch(/href="\/billing"/);
    const selfHosted = start({ status: 'ready', first: paid(true) }, false);
    expect(selfHosted).not.toMatch(/billing|free/i);
    expect(selfHosted).toContain('/app/providers');
  });

  it('never waits for the price, and promises no command when there is none', () => {
    const loading = start({ status: 'loading' });
    expect(buttons(loading)[0]).toBe('Create key and copy the command');
    expect(loading).not.toMatch(/free|disabled/i);
    for (const state of [{ status: 'error' }, { status: 'ready', first: null }] as const) {
      const html = start(state);
      expect(buttons(html)[0]).toBe('Create key');
      expect(html).not.toMatch(/command|free|disabled/i);
    }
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
