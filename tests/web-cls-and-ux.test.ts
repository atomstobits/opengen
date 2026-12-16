import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { billingFocusTopUpEvent, notifyBillingFocusTopUp } from '../apps/web/app/billing-events.js';

const webAppDir = join(import.meta.dirname, '..', 'apps', 'web', 'app');

describe('Playground CLS, model card links, sidebar switcher, and preview video UX contracts', () => {
  it('dispatches the billingFocusTopUpEvent custom event via notifyBillingFocusTopUp()', () => {
    const dispatched: string[] = [];
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        dispatchEvent(event: Event) {
          dispatched.push(event.type);
          return true;
        },
      },
    });
    try {
      notifyBillingFocusTopUp();
      expect(dispatched).toEqual([billingFocusTopUpEvent]);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as { window?: Window }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          value: originalWindow,
        });
      }
    }
  });
  it('renders playground authorityStatus out-of-flow inside workspaceShell to prevent double layout shift', () => {
    const css = readFileSync(join(webAppDir, 'private-playground.module.css'), 'utf8');
    const tsx = readFileSync(join(webAppDir, 'private-playground.tsx'), 'utf8');
    expect(css).toMatch(/\.workspaceShell\s*\{[^}]*position:\s*relative;/s);
    expect(css).toMatch(/\.authorityStatus\s*\{[^}]*position:\s*absolute;/s);
    expect(tsx).toContain('<div className={styles.workspaceShell}>');
  });

  it('places async credit/sign-in callouts below actionDock and gates zero-balance flash on promotionsPending', () => {
    const tsx = readFileSync(join(webAppDir, 'playground-pricing.tsx'), 'utf8');
    const css = readFileSync(join(webAppDir, 'playground-pricing.module.css'), 'utf8');
    const actionDockIdx = tsx.indexOf('<div className={styles.actionDock}>');
    const creditIdx = tsx.indexOf('data-testid="playground-credit-callout"');
    const signInIdx = tsx.indexOf('data-testid="playground-signin-callout"');
    expect(actionDockIdx).toBeGreaterThan(-1);
    expect(creditIdx).toBeGreaterThan(actionDockIdx);
    expect(signInIdx).toBeGreaterThan(actionDockIdx);
    expect(tsx).toContain('usePromotionsPending?.()');
    expect(tsx).toContain('promotionsPending && Boolean(activePromoTarget)');
    expect(css).toMatch(/\.costPillBar\s*\{[^}]*min-height:\s*28px;/s);
  });

  it('makes full model directory cards clickable via stretched-link CSS while keeping secondary links raised', () => {
    const tsx = readFileSync(join(webAppDir, 'models-catalog-view.tsx'), 'utf8');
    const css = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    expect(tsx.match(/className="model-card-primary-link"/g)?.length).toBe(2);
    expect(css).toMatch(/\.model-directory-card\s*\{[^}]*position:\s*relative;/s);
    expect(css).toMatch(
      /\.model-card-primary-link::after\s*\{[^}]*position:\s*absolute;\s*inset:\s*0;/s,
    );
    expect(css).toMatch(/\.model-directory-source\s*>\s*a[^{]*\{[^}]*z-index:\s*2;/s);
  });

  it('dispatches billing focus event when clicking header balance/add-credit links while already on /billing', () => {
    const uiTsx = readFileSync(join(webAppDir, 'ui.tsx'), 'utf8');
    expect(billingFocusTopUpEvent).toBe('opengen:billing-focus-topup');
    expect(uiTsx).toContain('notifyBillingFocusTopUp');
    expect(uiTsx).toContain("pathname === '/billing'");
    expect(uiTsx).toContain('onClick={handleBillingLinkClick}');
  });

  it('makes sidebar identity row toggle workspace switcher without nesting CopyButton and closes on active re-select', () => {
    const sidebarTsx = readFileSync(join(webAppDir, 'dashboard', 'sidebar.tsx'), 'utf8');
    const css = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    const triggerStart = sidebarTsx.indexOf('className="account-switcher-trigger"');
    const triggerEnd = sidebarTsx.indexOf('</button>', triggerStart);
    const copyBtnIdx = sidebarTsx.indexOf('<CopyButton text={workspaceId}');
    expect(triggerStart).toBeGreaterThan(-1);
    expect(copyBtnIdx).toBeGreaterThan(triggerEnd);
    expect(sidebarTsx).toContain('if (targetId === workspaceId)');
    expect(sidebarTsx).toContain('setSwitcherOpen(false)');
    expect(sidebarTsx).toContain('workspaces.length <= 1');
    expect(css).toMatch(/\.account-nav-group\s*>\s*span\s*\{[^}]*user-select:\s*none;/s);
  });

  it('mirrors video playback state and provides safe deferred click-to-toggle playback on preview videos', () => {
    const galleryTsx = readFileSync(join(webAppDir, 'preview-showcase-gallery.tsx'), 'utf8');
    expect(galleryTsx).toContain('data-playing={stageVideoActive');
    expect(galleryTsx).toContain('data-playing={modalVideoActive');
    expect(galleryTsx).toContain('onPointerDown={handleVideoPointerDown}');
    expect(galleryTsx).toContain('onClick={handleVideoClick}');
    expect(galleryTsx).toContain('event.clientY - rect.top > rect.height - 52');
  });
});
