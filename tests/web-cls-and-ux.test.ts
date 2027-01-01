import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { billingFocusTopUpEvent, notifyBillingFocusTopUp } from '../apps/web/app/billing-events.js';
import { formatUsdPrice } from '../apps/web/app/format-usd.js';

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
    expect(tsx).toMatch(/<div\s+className=\{styles\.workspaceShell\}/);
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

  it('supports click-to-copy on showcase, agent-prompt, and model-connect prompt boxes without clobbering text selection', () => {
    const galleryTsx = readFileSync(join(webAppDir, 'preview-showcase-gallery.tsx'), 'utf8');
    const galleryCss = readFileSync(join(webAppDir, 'preview-model-page.module.css'), 'utf8');
    const agentBoxTsx = readFileSync(join(webAppDir, 'docs', 'agent-prompt-box.tsx'), 'utf8');
    const agentBoxCss = readFileSync(
      join(webAppDir, 'docs', 'agent-prompt-box.module.css'),
      'utf8',
    );
    const bridgeTsx = readFileSync(join(webAppDir, 'docs', 'docs-connect-bridge.tsx'), 'utf8');
    const bridgeCss = readFileSync(
      join(webAppDir, 'docs', 'docs-connect-bridge.module.css'),
      'utf8',
    );

    expect(galleryTsx).toContain('styles.promptBodyCopyable');
    expect(galleryTsx).toContain('window.getSelection()?.toString()');
    expect(galleryTsx).toContain('latestClipKeyRef.current !== copiedClipKey');
    expect(galleryTsx).toContain("data-copied={promptCopied ? 'true' : 'false'}");
    expect(galleryTsx).toContain('copiedExternal={promptCopied}');
    expect(galleryCss).toMatch(/\.promptBodyCopyable\s*\{[^}]*cursor:\s*copy;/s);

    expect(agentBoxTsx).toContain('styles.promptCopyable');
    expect(agentBoxTsx).toContain('window.getSelection()?.toString()');
    expect(agentBoxTsx).toContain('latestPromptRef.current !== copiedPrompt');
    expect(agentBoxTsx).toContain("data-copied={promptCopied ? 'true' : 'false'}");
    expect(agentBoxTsx).toContain('copiedExternal={promptCopied}');
    expect(agentBoxCss).toMatch(/\.promptCopyable\s*\{[^}]*cursor:\s*copy;/s);

    expect(bridgeTsx).toContain('styles.copyablePre');
    expect(bridgeTsx).toContain('window.getSelection()?.toString()');
    expect(bridgeTsx).toContain('latestCopyKeyRef.current !== copiedKey');
    expect(bridgeTsx).toContain("data-copied={codeCopied ? 'true' : 'false'}");
    expect(bridgeTsx).toContain('copiedExternal={codeCopied}');
    expect(bridgeCss).toMatch(/\.copyablePre\s*\{[^}]*cursor:\s*copy;/s);
  });

  it('renders stable loading skeletons across all /app/* tabs and preserves account-layout before session and data resolve', () => {
    const workspaceTsx = readFileSync(join(webAppDir, 'dashboard', 'workspace.tsx'), 'utf8');
    const consoleCss = readFileSync(join(webAppDir, 'dashboard', 'console.module.css'), 'utf8');
    const gatewayTsx = readFileSync(join(webAppDir, 'gateway-access.tsx'), 'utf8');
    const activityTsx = readFileSync(join(webAppDir, 'dashboard', 'activity.tsx'), 'utf8');
    const operationsCss = readFileSync(
      join(webAppDir, 'dashboard', 'operations.module.css'),
      'utf8',
    );
    const overviewTsx = readFileSync(join(webAppDir, 'dashboard', 'overview.tsx'), 'utf8');
    const apiKeysTsx = readFileSync(join(webAppDir, 'dashboard', 'api-keys-panel.tsx'), 'utf8');
    const providerKeysTsx = readFileSync(
      join(webAppDir, 'dashboard', 'provider-keys-panel.tsx'),
      'utf8',
    );

    // Phase 1: generalized /app/* session-check skeleton preserving .account-layout + sidebar placeholder
    expect(gatewayTsx).toContain('hideWhileChecking = false');
    expect(gatewayTsx).toContain('if (hideWhileChecking && !session && !error)');
    expect(workspaceTsx).toContain(
      'appMode && (session === null || session.checkingAuthority === true)',
    );
    expect(workspaceTsx).toContain('hideWhileChecking={checkingAppSession}');
    expect(workspaceTsx).toContain('consoleStyles.workspaceSkeletonSidebar');
    expect(workspaceTsx).toContain("activity: { testId: 'activity-loading-skeleton'");
    expect(workspaceTsx).toContain("start: { testId: 'dashboard-loading-skeleton'");
    expect(workspaceTsx).toContain("team: { testId: 'workspace-loading-skeleton'");
    expect(workspaceTsx).toContain("members: { testId: 'members-loading-skeleton'");
    expect(workspaceTsx).toContain("keys: { testId: 'keys-loading-skeleton'");
    expect(workspaceTsx).toContain("providers: { testId: 'providers-loading-skeleton'");
    expect(workspaceTsx).toContain("apps: { testId: 'apps-loading-skeleton'");
    expect(workspaceTsx).toContain('<WorkspaceLoadingSkeleton variant="team" />');
    expect(workspaceTsx).toContain('<WorkspaceLoadingSkeleton variant="members" />');
    expect(workspaceTsx).toContain('consoleStyles.workspaceSkeletonContext');
    expect(consoleCss).toContain('.workspaceSkeletonSidebar');
    expect(consoleCss).toContain('.workspaceSkeletonStack');
    expect(consoleCss).toContain('.workspaceSkeletonCard');
    expect(consoleCss).toContain('.workspaceSkeletonContext');
    expect(consoleCss).toContain('.workspaceSkeletonTable');

    // Phase 2: /app/activity reserves tableWrap height, fixes desktop colgroup widths, and renders skeleton rows
    expect(activityTsx).toContain('styles.activityTableWrap');
    expect(activityTsx).toContain('styles.activityTable');
    expect(activityTsx).toContain('<colgroup>');
    expect(activityTsx).toContain('data-testid="activity-skeleton-row"');
    expect(activityTsx).toContain('Loading activity…');
    expect(operationsCss).toMatch(/\.activityTableWrap\s*\{[^}]*min-height:/s);
    expect(operationsCss).toMatch(/\.activityTable\s*\{[^}]*table-layout:\s*fixed;/s);

    // Phase 2: sibling /app/* panels reserve height during async data fetch
    expect(workspaceTsx).toMatch(
      /const summaryLoading\s*=\s*loading \|\| \(canLoadSummary && !currentData && !error\);/,
    );
    expect(workspaceTsx).toContain('loading={summaryLoading}');
    expect(overviewTsx).toContain('data-testid="overview-recent-loading"');
    expect(overviewTsx).toContain('styles.recentBody');
    expect(apiKeysTsx).toContain('data-testid="keys-panel-loading"');
    expect(apiKeysTsx).toContain('consoleStyles.panelBodyReserve');
    expect(providerKeysTsx).toContain('data-testid="providers-panel-loading"');
    expect(consoleCss).toMatch(/\.providerLoadingList\s*\{[^}]*min-height:/s);
  });

  it('links Lowest of N variants badge to #providers and renders overlay TopPromotionBanner below header to avoid / CLS', () => {
    const seriesQuoteTsx = readFileSync(join(webAppDir, 'series-quote.tsx'), 'utf8');
    const seriesQuoteCss = readFileSync(join(webAppDir, 'series-quote.module.css'), 'utf8');
    expect(seriesQuoteTsx).toContain('<a href="#providers" className={styles.best}>');
    expect(seriesQuoteTsx).toContain("'Lowest of ' + models.length + ' variants'");
    expect(seriesQuoteCss).toMatch(/a\.best:hover,/);
    expect(seriesQuoteCss).toMatch(/a\.best:focus-visible\s*\{/);

    const uiTsx = readFileSync(join(webAppDir, 'ui.tsx'), 'utf8');
    const shellStart = uiTsx.indexOf('<div className="site-header-overlay-shell">');
    const shellEnd = uiTsx.indexOf('</div>', shellStart);
    const shellSlice = uiTsx.slice(shellStart, shellEnd);
    expect(shellStart).toBeGreaterThan(-1);
    expect(shellSlice.indexOf('{headerElement}')).toBeGreaterThan(-1);
    expect(shellSlice.indexOf('<TopPromotionBanner overlay />')).toBeGreaterThan(
      shellSlice.indexOf('{headerElement}'),
    );

    const pricingTsx = readFileSync(join(webAppDir, 'playground-pricing.tsx'), 'utf8');
    expect(pricingTsx).toContain('webEditionClient.usePromotionBanner?.()');
    expect(pricingTsx).toContain('data-testid="playground-signin-promo"');
    expect(pricingTsx).toContain('<SignupNote offer={signupOffer}');
    expect(readFileSync(join(webAppDir, 'signup-offer.tsx'), 'utf8')).toContain('No card needed');
  });

  it('keeps provider table 2-column scannable on mobile with 44px price targets and in-viewport Try under prices', () => {
    const css = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    const uiTsx = readFileSync(join(webAppDir, 'ui.tsx'), 'utf8');
    expect(css).toMatch(
      /\.price-details\s*>\s*summary\s*\{[^}]*display:\s*flex;[^}]*width:\s*100%;[^}]*min-height:\s*36px;/s,
    );
    expect(css).toMatch(/\.cheapest-trigger\s*\{[^}]*min-height:\s*36px;/s);
    expect(css).toMatch(
      /@media\s*\(max-width:\s*680px\)\s*\{[\s\S]*?\.route-table thead tr\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:/s,
    );
    expect(css).toMatch(
      /@media\s*\(max-width:\s*680px\)\s*\{[\s\S]*?\.route-table tbody td\.price-cell\s*\{[^}]*grid-column:\s*2;/s,
    );
    expect(css).toMatch(
      /@media\s*\(max-width:\s*680px\)\s*\{[\s\S]*?\.route-table tbody td\.route-actions-td\s*\{[^}]*grid-column:\s*2;/s,
    );
    expect(css).toMatch(/\.route-table \.cheapest-trigger\s*\{[^}]*min-height:\s*44px;/s);
    expect(css).toMatch(
      /\.route-table \.price-details\s*>\s*summary\s*\{[^}]*min-height:\s*44px;/s,
    );
    expect(uiTsx).toContain('data-metric-label="Attempt completion"');
    expect(uiTsx).toContain('data-metric-label="Success rate"');
  });

  it('formats displayed USD pricing to at most 2 decimals unless both decimal places are zero', () => {
    expect(formatUsdPrice(0)).toBe('$0.00');
    expect(formatUsdPrice(10_000)).toBe('$0.01');
    expect(formatUsdPrice(17_500)).toBe('$0.02');
    expect(formatUsdPrice(32_500)).toBe('$0.03');
    expect(formatUsdPrice(41_256)).toBe('$0.04');
    expect(formatUsdPrice(78_745, true)).toBe('≈$0.08');
    expect(formatUsdPrice(134_500, true)).toBe('≈$0.13');
    expect(formatUsdPrice(169_344, true)).toBe('≈$0.17');
    expect(formatUsdPrice(268_800)).toBe('$0.27');
    expect(formatUsdPrice(302_400, true)).toBe('≈$0.30');
    expect(formatUsdPrice(1_004_000)).toBe('$1.00');
    expect(formatUsdPrice(41_256_000)).toBe('$41.26');
    expect(formatUsdPrice(-50_000)).toBe('-$0.05');

    // Non-zero sub-cent prices where both of the first two decimal places are 0 keep precision.
    expect(formatUsdPrice(8_000)).toBe('$0.008');
    expect(formatUsdPrice(2_500)).toBe('$0.0025');
    expect(formatUsdPrice(250, true)).toBe('≈$0.00025');
    expect(formatUsdPrice(1)).toBe('$0.000001');
    expect(formatUsdPrice(-2_500)).toBe('-$0.0025');
  });

  it('keeps /skills skill picker interactive, guards selection-safe copy, and wraps /skills in PublicSignupBoundary', () => {
    const skillsLayout = readFileSync(join(webAppDir, 'skills', 'layout.tsx'), 'utf8');
    const skillsTsx = readFileSync(join(webAppDir, 'skills', 'skills-playground.tsx'), 'utf8');
    const skillsCss = readFileSync(
      join(webAppDir, 'skills', 'skills-playground.module.css'),
      'utf8',
    );
    expect(skillsLayout).toContain('PublicSignupBoundary');
    expect(skillsTsx).toContain('href={`/skills/${activeSkill.slug}`}');
    expect(skillsTsx).toContain('aria-haspopup="menu"');
    expect(skillsTsx).toContain('window.getSelection()?.toString()');
    expect(skillsCss).toMatch(/\.skillPicker\s*\{[^}]*cursor:\s*pointer;/s);
    expect(skillsCss).toContain('.skillPickerMenu');
  });

  it('prevents native media dead clicks on PlaygroundVideo/ExampleMedia and fixes Playground dialog/lightbox/upload friction', () => {
    const videoTsx = readFileSync(join(webAppDir, 'playground-video.tsx'), 'utf8');
    const galleryMediaTsx = readFileSync(join(webAppDir, 'gallery-media.tsx'), 'utf8');
    const galleryTsx = readFileSync(join(webAppDir, 'playground-gallery.tsx'), 'utf8');
    const resultTsx = readFileSync(join(webAppDir, 'playground-result.tsx'), 'utf8');
    const opsTsx = readFileSync(join(webAppDir, 'playground-operations.tsx'), 'utf8');
    const controlsTsx = readFileSync(join(webAppDir, 'playground-controls.tsx'), 'utf8');
    const uploadTsx = readFileSync(join(webAppDir, 'reference-upload.tsx'), 'utf8');

    expect(videoTsx).toContain('className="ph-no-deadclick"');
    expect(videoTsx).toContain("data-playing={playing ? 'true' : 'false'}");
    expect(videoTsx).toContain('event.clientY - rect.top > rect.height - 52');
    expect(videoTsx).toContain('pausedAtPointerDown.current = undefined;');

    expect(galleryMediaTsx).toContain('className="ph-no-deadclick"');
    expect(galleryMediaTsx).toContain("data-playing={playing ? 'true' : 'false'}");
    expect(galleryMediaTsx).toContain('event.clientY - rect.top > rect.height - 52');
    expect(galleryMediaTsx).toContain('[example.src, example.kind]');

    expect(galleryTsx).toContain('pointerDownOutside.current');
    expect(galleryTsx).toContain('isOutsideDialog(event.clientX, event.clientY)');
    expect(resultTsx).toContain('aria-label="Open generated image full screen"');
    expect(resultTsx).toContain(
      'onOpenLightbox={canLightbox ? () => setLightboxOpen(true) : undefined}',
    );
    expect(opsTsx).toContain("className={op === value ? 'ph-no-deadclick' : undefined}");
    expect(controlsTsx).toContain('`${styles.rangeSlider} ph-no-deadclick`');
    expect(uploadTsx).toContain('fileInputRef.current?.click()');
  });

  it('guides users to confirm before closing CreatedKeyDialog and adds copy/CTA ergonomics on /contact', () => {
    const dialogTsx = readFileSync(join(webAppDir, 'dashboard', 'created-key-dialog.tsx'), 'utf8');
    const focusTs = readFileSync(join(webAppDir, 'dashboard', 'dialog-focus.ts'), 'utf8');
    const contactTsx = readFileSync(join(webAppDir, 'contact', 'page.tsx'), 'utf8');
    const pageTsx = readFileSync(join(webAppDir, 'page.tsx'), 'utf8');

    expect(focusTs).toContain('onBlockedCloseRef.current?.()');
    expect(dialogTsx).toContain('canClose: confirmed');
    expect(dialogTsx).toContain('onClose: onConfirmSaved');
    expect(dialogTsx).toContain('onBlockedClose: handleBlockedDismiss');
    expect(dialogTsx).toContain('confirmCheckboxRef.current?.focus()');
    expect(dialogTsx).toContain('data-attention={dismissAttempted && !confirmed');
    expect(dialogTsx).toContain('role="alert"');

    expect(contactTsx).toContain('ariaLabel="Copy support@opengen.dev"');
    expect(contactTsx).toContain('manualCopyLabel="Support email address"');
    expect(contactTsx).toContain('ariaLabel="Copy legal@opengen.dev"');
    expect(contactTsx).toContain('manualCopyLabel="Legal email address"');
    expect(contactTsx).toContain('aria-current="page"');
    expect(contactTsx).toContain('Open feedback form');

    const uiTsx = readFileSync(join(webAppDir, 'ui.tsx'), 'utf8');
    expect(uiTsx).toContain("props.target && props.target !== '_self'");

    expect(pageTsx).toContain('preload(');
    expect(pageTsx).toContain("fetchPriority: 'high'");
  });

  it('prevents Playground & Compare CLS, makes History items clickable, and keeps mobile pane tabs & dock ergonomic', () => {
    const selectionPage = readFileSync(
      join(webAppDir, 'playground', 'selection', 'page.tsx'),
      'utf8',
    );
    const selectionModelPage = readFileSync(
      join(
        webAppDir,
        'playground',
        'selection',
        '[provider]',
        '[model]',
        '[operation]',
        'page.tsx',
      ),
      'utf8',
    );
    const globalsCss = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    const privateCss = readFileSync(join(webAppDir, 'private-playground.module.css'), 'utf8');
    const studioCss = readFileSync(join(webAppDir, 'playground-studio.module.css'), 'utf8');
    const resultTsx = readFileSync(join(webAppDir, 'playground-result.tsx'), 'utf8');
    const historyTsx = readFileSync(join(webAppDir, 'playground-history.tsx'), 'utf8');
    const pricingTsx = readFileSync(join(webAppDir, 'playground-pricing.tsx'), 'utf8');
    const comparePage = readFileSync(join(webAppDir, 'playground', 'compare', 'page.tsx'), 'utf8');
    const compareTsx = readFileSync(
      join(webAppDir, 'playground', 'compare', 'private-comparison.tsx'),
      'utf8',
    );

    expect(selectionPage).toContain('PublicSignupBoundary');
    expect(selectionModelPage).toContain('PublicSignupBoundary');
    expect(globalsCss).not.toMatch(/body:has\([^)]*\.generation-signup-note/);

    // Mobile 620px media query overrides must appear after base .routeControls/.inlineSelect rules.
    const baseRouteControlsIdx = privateCss.indexOf('.routeControls {');
    const mobile620Idx = privateCss.lastIndexOf('@media (max-width: 620px)');
    expect(baseRouteControlsIdx).toBeGreaterThan(-1);
    expect(mobile620Idx).toBeGreaterThan(baseRouteControlsIdx);

    // Media stage reserves aspect ratio and Lightbox supports touch swipe.
    expect(resultTsx).toContain('resolveMediaStageAspectRatio');
    expect(resultTsx).toContain('onTouchStart');
    expect(resultTsx).toContain('onTouchEnd');

    // History cards and thumbnails open jobs on click and include video frame hint.
    expect(historyTsx).toContain('onOpenJob(item)');
    expect(historyTsx).toContain('#t=0.1');

    // Mobile pane tabs and dismissible notice bar exist in Playground studio CSS.
    expect(studioCss).toContain('.mobilePaneTabs');
    expect(studioCss).toContain('.noticeBar');

    // Signed-in free quota badge, email-OTP ineligibility note, and mobile dock status strip exist.
    expect(pricingTsx).toContain('data-testid="playground-free-quota-badge"');
    expect(pricingTsx).toContain('data-testid="playground-promo-ineligible"');
    expect(pricingTsx).toContain('data-testid="playground-free-promo-link"');
    expect(pricingTsx).toContain('styles.mobileDockError');
    expect(pricingTsx).toContain('styles.mobileDockCredit');

    // Compare page uses plain language and renders a public interactive preview when signed out.
    expect(comparePage).not.toContain('Atomic admission');
    expect(compareTsx).toContain('data-testid="comparison-public-preview"');
    expect(compareTsx).toContain('data-testid="comparison-signin-cta"');
  });

  it('stabilizes docs mobileNav + header-actions CLS and eliminates HomeHero/comparator INP bottlenecks', () => {
    const pageOutlineTsx = readFileSync(join(webAppDir, 'docs', 'page-outline.tsx'), 'utf8');
    const docsShellCss = readFileSync(join(webAppDir, 'docs', 'docs-shell.module.css'), 'utf8');
    const globalsCss = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    const uiTsx = readFileSync(join(webAppDir, 'ui.tsx'), 'utf8');
    const compareTsx = readFileSync(join(webAppDir, 'home-price-comparison.tsx'), 'utf8');
    const searchTsx = readFileSync(join(webAppDir, 'comparison-search-box.tsx'), 'utf8');
    const controlsTsx = readFileSync(join(webAppDir, 'price-controls.tsx'), 'utf8');

    // Docs mobile outline always reserves its 2-line subtitle height and keeps mobileNav single-row.
    expect(pageOutlineTsx).toContain('entries[0]?.[1]');
    expect(pageOutlineTsx).toContain("label ?? '\\u00A0'");
    expect(docsShellCss).toMatch(/\.mobileNav\s*\{[^}]*flex-wrap:\s*nowrap;/s);
    expect(globalsCss).toMatch(/\.header-actions\s*\{[^}]*min-height:\s*36px;/s);

    // HomeHero drives its progress bar via GPU scaleX ref instead of 4 Hz React state re-renders.
    expect(uiTsx).toContain('progressFillRef');
    expect(uiTsx).toContain('fill.style.transform = `scaleX(');
    expect(uiTsx).not.toContain('const [progress, setProgress] = useState(0);');
    expect(globalsCss).toMatch(
      /\.hero-prompt-progress-fill\s*\{[^}]*transform:\s*scaleX\(0\);[^}]*transform-origin:\s*left center;/s,
    );

    // Homepage price comparator memoizes operation grouping, defers closed dialog/popover work, and defers search filtering.
    expect(compareTsx).toContain('const modelsByOperation = useMemo(');
    expect(compareTsx).toContain('const [dialogOpen, setDialogOpen] = useState(false);');
    expect(searchTsx).toContain('useDeferredValue(query)');
    expect(searchTsx).toContain('query === deferredQuery');
    expect(searchTsx).toContain('requestAnimationFrame(() =>');
    expect(controlsTsx).toContain('{expanded &&');
  });

  it('prevents /oauth/consent mobile CLS via optional unpreloaded fonts, single-row endpointBox, mobile card priority, and sized loading skeleton', () => {
    const fontsTs = readFileSync(join(webAppDir, 'fonts.ts'), 'utf8');
    const consentTsx = readFileSync(join(webAppDir, 'oauth', 'consent', 'consent.tsx'), 'utf8');
    const consentCss = readFileSync(
      join(webAppDir, 'oauth', 'consent', 'consent.module.css'),
      'utf8',
    );

    // Unpreloaded mono/display fonts use display: 'optional' so late font swaps cannot trigger post-paint CLS.
    expect(fontsTs).toMatch(/jetbrainsMono\s*=\s*JetBrains_Mono\(\{[\s\S]*?display:\s*'optional'/);
    expect(fontsTs).toMatch(/geistPixel\s*=\s*localFont\(\{[\s\S]*?display:\s*'optional'/);

    // .endpointRow stays single-row (flex-wrap: nowrap) unless manual fallback input is shown.
    expect(consentCss).toMatch(/\.endpointRow\s*\{[^}]*flex-wrap:\s*nowrap;/s);
    expect(consentCss).toMatch(/\.endpointRow code\s*\{[^}]*white-space:\s*nowrap;/s);

    // Desktop keeps intro/meta on the left and request on the right; mobile stacks intro -> request -> meta.
    expect(consentTsx).toContain('className={styles.introMeta}');
    expect(consentTsx).toContain('data-testid="oauth-consent-loading"');
    expect(consentCss).toMatch(/\.cardLoading\s*\{[^}]*min-height:\s*440px;/s);
    expect(consentCss).toMatch(
      /@media\s*\(max-width:\s*740px\)\s*\{[\s\S]*?grid-template-areas:\s*'intro'\s*'request'\s*'meta';/s,
    );

    // 1-click consent: no redundant 3rd trust checkbox, simplified single-workspace row & collapsed
    // permission customization, above-the-fold $0.00 reassurance without distracting links,
    // client-specific Connect CTA, assistant telemetry on consent view, and friendly already-connected state.
    expect(consentTsx).not.toContain('I trust this client');
    expect(consentTsx).not.toContain('Paying workspace');
    expect(consentTsx).not.toContain('styles.billable');
    expect(consentTsx).toContain('<label htmlFor="consent-workspace">Workspace</label>');
    expect(consentTsx).toContain('data-testid="oauth-single-workspace"');
    expect(consentTsx).toContain('data-testid="oauth-permissions-summary"');
    expect(consentTsx).toContain('data-testid="oauth-customize-permissions"');
    expect(consentTsx).toContain('data-testid="oauth-endpoint-troubleshooting"');
    expect(consentTsx).toContain('data-testid="oauth-already-connected"');
    expect(consentTsx).toContain('assistant: data.assistant');
    expect(consentTsx).toContain('Connect {appName}');
    const actionsIdx = consentTsx.indexOf('className={styles.actions}');
    const zeroBalanceIdx = consentTsx.indexOf('data-testid="oauth-zero-balance-callout"');
    expect(actionsIdx).toBeGreaterThan(-1);
    expect(zeroBalanceIdx).toBeGreaterThan(-1);
    expect(zeroBalanceIdx).toBeLessThan(actionsIdx);
    const zeroBalanceEnd = consentTsx.indexOf('</div>', zeroBalanceIdx);
    expect(consentTsx.slice(zeroBalanceIdx, zeroBalanceEnd)).not.toContain('<a ');
    expect(consentTsx).toContain('data-testid="oauth-free-starter-badge"');
    expect(consentTsx).toContain('data-testid="oauth-starter-prompt"');
    expect(consentTsx).toContain('data-testid="oauth-readonly-reauth-note"');
    expect(consentTsx).toContain(
      'const showStarterPrompt = hasFreeStarter && canGenerateInClient;',
    );
  });

  it('prevents Playground gallery switch CLS, reserves 3D stage height, splits non-initial studio subtrees, and preloads first mobile example thumb', () => {
    const screenTsx = readFileSync(join(webAppDir, 'playground', 'screen.tsx'), 'utf8');
    const appTsx = readFileSync(join(webAppDir, 'playground-app.tsx'), 'utf8');
    const playgroundTsx = readFileSync(join(webAppDir, 'private-playground.tsx'), 'utf8');
    const galleryTsx = readFileSync(join(webAppDir, 'playground-gallery.tsx'), 'utf8');
    const studioCss = readFileSync(join(webAppDir, 'playground-studio.module.css'), 'utf8');
    const exampleRowTsx = readFileSync(join(webAppDir, 'example-row.tsx'), 'utf8');
    const thumbTsx = readFileSync(join(webAppDir, 'example-thumbnail.tsx'), 'utf8');

    // Server passes known (modelId:operation) gallery keys so switching operations keeps the 2-column side pane reserved.
    expect(screenTsx).toContain('extraExampleKeys');
    expect(appTsx).toContain('extraExampleKeys={extraExampleKeys}');
    expect(playgroundTsx).toContain('useOperationExamplesState');
    expect(playgroundTsx).toContain('pendingExactExample');
    expect(playgroundTsx).toContain('<ExampleGallerySkeleton model={model} />');
    expect(galleryTsx).toContain('data-testid="playground-gallery-loading"');
    expect(galleryTsx).toContain('setFailedOperation(operation)');
    expect(studioCss).toMatch(/\.stage\[data-kind='3d'\]\s*\{[^}]*min-height:\s*360px;/s);

    // Non-initial heavy studio subtrees (Result, History, WorldSessionPlayer) are code-split via next/dynamic.
    expect(playgroundTsx).toMatch(/const PlaygroundHistory = dynamic\(/);
    expect(playgroundTsx).toMatch(/const PlaygroundResult = dynamic\(/);
    expect(playgroundTsx).toMatch(/const WorldSessionPlayer = dynamic\(/);
    expect(playgroundTsx).toContain("from './playground-result-helpers'");
    expect(playgroundTsx).toContain("from './world-session-helpers'");
    expect(playgroundTsx).toContain('handleRef={worldPlayerRef}');
    expect(playgroundTsx).toContain('onHandleReady={setWorldPlayerReady}');
    expect(playgroundTsx).toContain('worldPlayerReady &&');
    expect(playgroundTsx).toContain('data-testid="world-player-loading"');

    // Mobile example row preloads the first visible thumbnail with high priority on narrow viewports
    // and loads it eagerly (never combining loading="lazy" with fetchPriority="high"), while guarding
    // hidden desktop rows with a <source media="(min-width: 961px)"> data-URI placeholder.
    expect(exampleRowTsx).toContain('media: narrowScreen');
    expect(exampleRowTsx).toContain("fetchPriority: 'high'");
    expect(exampleRowTsx).toContain('priority={index === 0}');
    expect(exampleRowTsx).toContain('hideOnMedia={wideScreen}');
    expect(thumbTsx).toContain("loading={priority ? 'eager' : 'lazy'}");
    expect(thumbTsx).toContain("fetchPriority={priority ? 'high' : undefined}");
    expect(thumbTsx).toContain('<source media={hideOnMedia} srcSet={EMPTY_IMAGE_DATA_URI} />');
    const exampleRowCss = readFileSync(join(webAppDir, 'example-row.module.css'), 'utf8');
    expect(exampleRowCss).toContain('.picture > picture');
    expect(exampleRowCss).toContain('.picture > picture > img');

    // Signed-out Playground defaults to active SSR CTA before /api/session resolves in EE,
    // surfaces an above-the-fold starter offer banner, and offers an in-studio auth modal.
    expect(playgroundTsx).toContain('oidcAssumedBeforeSession');
    expect(playgroundTsx).toContain('<PlaygroundSignInBanner');
    expect(playgroundTsx).toContain('<PlaygroundInlineAuthModal');
  });

  it('protects Mobile Playground INP via debounced storage persistence with flush guards, memoized sibling subtrees, and deferred pricing validation', () => {
    const playgroundTsx = readFileSync(join(webAppDir, 'private-playground.tsx'), 'utf8');
    const pricingTsx = readFileSync(join(webAppDir, 'playground-pricing.tsx'), 'utf8');
    const selectorsTsx = readFileSync(join(webAppDir, 'playground-selectors.tsx'), 'utf8');
    const operationsTsx = readFileSync(join(webAppDir, 'playground-operations.tsx'), 'utf8');
    const exampleRowTsx = readFileSync(join(webAppDir, 'example-row.tsx'), 'utf8');
    const galleryTsx = readFileSync(join(webAppDir, 'playground-gallery.tsx'), 'utf8');
    const controlsTsx = readFileSync(join(webAppDir, 'playground-controls.tsx'), 'utf8');
    const appTsx = readFileSync(join(webAppDir, 'playground-app.tsx'), 'utf8');

    // Draft and sign-in handoff storage writes debounce during rapid typing and flush synchronously on lifecycle boundaries.
    expect(playgroundTsx).toContain('pendingDraftPersistRef');
    expect(playgroundTsx).toContain('pendingHandoffPersistRef');
    expect(playgroundTsx).toContain("window.addEventListener('pagehide', flushAll)");
    expect(playgroundTsx).toContain("window.addEventListener('beforeunload', flushAll)");
    expect(playgroundTsx).toContain(
      "document.addEventListener('visibilitychange', onVisibilityChange)",
    );
    expect(playgroundTsx).toContain('readSubmissionReceipts(sessionStorage, context)');
    expect(playgroundTsx).toContain('matchSubmissionReceipt(');
    expect(playgroundTsx).toContain('bumpReceiptJournalRevision()');
    expect(playgroundTsx).toContain(
      '[contextKey, loadedKey, job?.id, busy, receiptJournalRevision]',
    );

    // Sibling subtrees that do not depend on keystroke prompt text stay memoized and receive stable props.
    expect(selectorsTsx).toMatch(/export const PlaygroundModelSelector = memo\(/);
    expect(selectorsTsx).toContain('const deferredQuery = useDeferredValue(query);');
    expect(selectorsTsx).toContain('query === deferredQuery');
    expect(operationsTsx).toMatch(/export const PlaygroundOperationSelector = memo\(/);
    expect(exampleRowTsx).toMatch(/export const ExampleRow = memo\(/);
    expect(galleryTsx).toMatch(/export const ExampleGallery = memo\(/);
    expect(pricingTsx).toMatch(/export const PlaygroundPricing = memo\(/);
    expect(appTsx).toContain('startTransition(() => {');

    // PlaygroundPricing hoists deferred pricingDraft and scheduled-price clock ahead of routeSupportsDraft/findPlaygroundRate/offers memos.
    const pricingDraftIdx = pricingTsx.indexOf('const pricingDraft = useMemo<GenerateInput>(');
    const routeSupportsIdx = pricingTsx.indexOf(
      'routeSupportsDraft(route, model.id, pricingDraft)',
    );
    expect(pricingDraftIdx).toBeGreaterThan(-1);
    expect(routeSupportsIdx).toBeGreaterThan(pricingDraftIdx);
    expect(pricingTsx).toContain(
      '[model, routes, catalog, pricingDraft, active?.id, startedPrices]',
    );

    // CanonicalControls memoizes getGenerationDefinition and reference prompt tag calculations.
    expect(controlsTsx).toContain(
      'const definition = useMemo(\n    () => getGenerationDefinition(modelId, operation),\n    [modelId, operation],\n  );',
    );
  });

  it('prevents repeat-tap Connect agent, Reverse Video handoff copy, and /models series-summary dead clicks plus Desktop Playground/dialog CLS', () => {
    const agentSetupTsx = readFileSync(join(webAppDir, 'agent-setup.tsx'), 'utf8');
    const skillsHomeTsx = readFileSync(join(webAppDir, 'skills', 'skills-home.tsx'), 'utf8');
    const catalogViewTsx = readFileSync(join(webAppDir, 'models-catalog-view.tsx'), 'utf8');
    const globalsCss = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    const playgroundTsx = readFileSync(join(webAppDir, 'private-playground.tsx'), 'utf8');
    const playgroundCss = readFileSync(join(webAppDir, 'private-playground.module.css'), 'utf8');
    const studioCss = readFileSync(join(webAppDir, 'playground-studio.module.css'), 'utf8');

    // Home ConnectAgentButton opens SetupDialog on repeat tap while data-copied is active, and SetupDialog reserves lazy fallback height.
    expect(agentSetupTsx).toContain('if (copiedRef.current)');
    expect(agentSetupTsx).toContain('openSetup(opener, false)');
    expect(agentSetupTsx).toContain('className="agent-dialog-loading"');
    expect(globalsCss).toMatch(/\.agent-dialog-loading\s*\{[^}]*min-height:\s*min\(440px,/s);

    // Reverse Video #handoff renders inline validation feedback with attempt counter and 1-click recovery beneath Copy MCP prompt.
    expect(skillsHomeTsx).toContain('data-testid="handoff-copy-error"');
    expect(skillsHomeTsx).toContain('data-attempt={errorAttempt}');
    expect(skillsHomeTsx).toContain("change({ sourceMode: 'attachment' })");
    expect(skillsHomeTsx).toContain('handoffCopyButton.current?.focus({ preventScroll: true })');

    // Multi-variant .model-series-header stretches model-series-primary-link across .model-series-summary while elevating kicker/summary links.
    expect(catalogViewTsx).toContain('<a className="model-series-primary-link" href={group.href}>');
    expect(globalsCss).toContain('.model-series-primary-link::after');
    expect(globalsCss).toContain('.model-series-header .model-series-kicker a,');

    // Desktop Playground dynamic Result/History chunks reserve loading heights and keep .resultPending/.job-panel stable across async job completion.
    expect(playgroundTsx).toContain('data-testid="playground-result-loading"');
    expect(playgroundTsx).toContain('data-testid="playground-history-loading"');
    expect(playgroundCss).toMatch(
      /@media\s*\(min-width:\s*961px\)\s*\{[\s\S]*?\.resultPending\s*\{[^}]*min-height:\s*440px;/s,
    );
    expect(studioCss).toMatch(
      /\.layout:not\(\.solo\)\s+\.side\s+:global\(\.job-panel\)\s*\{[^}]*min-height:\s*540px;/s,
    );
  });

  it('prevents /docs/clients active-tab rage clicks, Mobile /docs CLS & INP, and Mobile /playground tab/operation INP & CLS', () => {
    const assistantTabsTsx = readFileSync(
      join(webAppDir, 'docs', 'clients', 'assistant-tabs.tsx'),
      'utf8',
    );
    const guideCss = readFileSync(join(webAppDir, 'docs', 'clients', 'guide.module.css'), 'utf8');
    const bridgeCss = readFileSync(
      join(webAppDir, 'docs', 'docs-conversion-bridge.module.css'),
      'utf8',
    );
    const explorerTsx = readFileSync(
      join(webAppDir, 'docs', 'api', 'openapi-explorer.tsx'),
      'utf8',
    );
    const explorerCss = readFileSync(join(webAppDir, 'docs', 'api', 'explorer.module.css'), 'utf8');
    const docsSearchTsx = readFileSync(join(webAppDir, 'docs', 'docs-search.tsx'), 'utf8');
    const guidePickerTsx = readFileSync(join(webAppDir, 'docs', 'guide-picker.tsx'), 'utf8');
    const selectorsTsx = readFileSync(join(webAppDir, 'playground-selectors.tsx'), 'utf8');
    const playgroundTsx = readFileSync(join(webAppDir, 'private-playground.tsx'), 'utf8');
    const exampleRowTsx = readFileSync(join(webAppDir, 'example-row.tsx'), 'utf8');
    const pricingCss = readFileSync(join(webAppDir, 'playground-pricing.module.css'), 'utf8');

    // Active client tab displays selected tab underline, default cursor, ph-no-deadclick, and guides clicks to [data-main-action] (resolving focusable descendants inside copy wrappers).
    expect(assistantTabsTsx).toContain("className={isCurrent ? 'ph-no-deadclick' : undefined}");
    expect(assistantTabsTsx).toContain('handleCurrentTabClick');
    expect(assistantTabsTsx).toContain("querySelector<HTMLElement>('[data-main-action]')");
    expect(assistantTabsTsx).toContain(
      "primaryAction.querySelector<HTMLElement>(\n            'a[href], button:not([disabled]), [tabindex]',",
    );
    expect(guideCss).toMatch(/\.tabs a\[aria-current\]\s*\{[^}]*cursor:\s*default;/s);
    expect(guideCss).toMatch(/\.tabs a\[aria-current\]\s*\{[^}]*box-shadow:\s*inset 0 -2px 0/s);

    // DocsConversionStrip keeps constant CTA heights across offer/auth hydration and bfcache restores.
    expect(bridgeCss).toMatch(/\.connectBtn\s*\{[^}]*min-height:\s*62px;/s);
    expect(bridgeCss).toMatch(/\.primaryBtn\s*\{[^}]*min-height:\s*62px;/s);
    expect(bridgeCss).toMatch(/\.utilityRow\s*\{[^}]*min-height:\s*36px;/s);

    // OpenApiExplorer reserves statusBar height, defers filtering, and lazily mounts collapsed endpoint bodies.
    expect(explorerCss).toMatch(/\.statusBar\s*\{[^}]*min-height:\s*54px;/s);
    expect(explorerTsx).toContain('useDeferredValue(query)');
    expect(explorerTsx).toContain('const [hasOpened, setHasOpened] = useState(defaultOpen);');
    expect(explorerTsx).toContain('const showBody = defaultOpen || hasOpened;');
    expect(explorerTsx).toContain('startTransition(() => {');

    // DocsSearch pre-indexes lowercased fields once, defers query/kind filtering, and recomputes live matches on Enter; GuidePicker memoizes cheapest() lookup.
    expect(docsSearchTsx).toContain('function indexSearchItems(');
    expect(docsSearchTsx).toContain('useDeferredValue(query)');
    expect(docsSearchTsx).toContain('useDeferredValue(kindFilter)');
    expect(docsSearchTsx).toContain(
      'const isSynced = query === deferredQuery && kindFilter === deferredKindFilter;',
    );
    expect(guidePickerTsx).toContain('const cheapestByModel = useMemo(');

    // Mobile Playground caches catalog picker entries in a WeakMap, avoids coarse-pointer keyboard pop-ups, transitions workspace/operation switches, and avoids pricing/example-row CLS.
    expect(selectorsTsx).toContain('const catalogPickerEntriesCache = new WeakMap');
    expect(selectorsTsx).toContain('const deferredModality = useDeferredValue(modality);');
    expect(selectorsTsx).toContain(
      'const isSynced = query === deferredQuery && modality === deferredModality;',
    );
    expect(selectorsTsx).toContain("window.matchMedia('(pointer: fine)').matches");
    expect(playgroundTsx).toContain('data-testid="playground-api-loading"');
    expect(playgroundTsx).toContain('pending={pendingExampleRow}');
    expect(exampleRowTsx).toContain('data-testid="playground-example-row-loading"');
    expect(pricingCss).toMatch(/\.summaryStrip\s*\{\s*order:\s*1;/);
    expect(pricingCss).toMatch(/\.creditCallout,\s*\.signInCallout\s*\{\s*order:\s*2;/);
    expect(pricingCss).not.toContain('.pricing:has(.actionDock :global(.generation-signup-note))');
  });

  it('prevents Mobile /skills INP & CLS regressions, preserves /skills billing returnTo, and stabilizes signed-out /app mobile CLS with inline auth', () => {
    const previewTsx = readFileSync(join(webAppDir, 'skills', 'comparison-preview.tsx'), 'utf8');
    const tileTsx = readFileSync(join(webAppDir, 'skills', 'comparison-tile.tsx'), 'utf8');
    const examplesTsx = readFileSync(
      join(webAppDir, 'skills', 'reverse-video-examples.tsx'),
      'utf8',
    );
    const inspectorTsx = readFileSync(
      join(webAppDir, 'skills', 'reverse-video-inspector.tsx'),
      'utf8',
    );
    const inspectorCss = readFileSync(
      join(webAppDir, 'skills', 'reverse-video-inspector.module.css'),
      'utf8',
    );
    const skillsHomeTsx = readFileSync(join(webAppDir, 'skills', 'skills-home.tsx'), 'utf8');
    const skillsHomeCss = readFileSync(join(webAppDir, 'skills', 'skills-home.module.css'), 'utf8');
    const skillRailTsx = readFileSync(join(webAppDir, 'skills', 'skill-rail.tsx'), 'utf8');
    const viewerCss = readFileSync(join(webAppDir, 'example-viewer.module.css'), 'utf8');
    const uiTsx = readFileSync(join(webAppDir, 'ui.tsx'), 'utf8');
    const workspaceTsx = readFileSync(join(webAppDir, 'dashboard', 'workspace.tsx'), 'utf8');
    const consoleCss = readFileSync(join(webAppDir, 'dashboard', 'console.module.css'), 'utf8');
    const gatewayTsx = readFileSync(join(webAppDir, 'gateway-access.tsx'), 'utf8');

    // Shared IntersectionObservers and deferred video.load() release avoid mobile INP stalls on tile tap/scroll/pause.
    expect(previewTsx).toContain('sharedVisibleObserver');
    expect(previewTsx).toContain('if (!video.isConnected) video.load();');
    expect(previewTsx).toContain('startTransition(() => setAutoplay(!autoplay))');
    expect(tileTsx).toContain('scrollerNearObservers');
    expect(examplesTsx).toContain('preloadComparisonDialog');
    expect(examplesTsx).toContain('onGlobalPointerDown');
    expect(examplesTsx).toContain('tapPausedRef.current = false;');
    expect(examplesTsx).toContain('focusPausedRef.current = true;');
    expect(examplesTsx).toContain('startTransition(() => setInViewport(next))');

    // SkillsHome memoizes SiteHeader, wraps observer transitions, reserves example hint height, and defers below-fold sections.
    expect(skillsHomeTsx).toContain('const MemoSiteHeader = memo(SiteHeader);');
    expect(skillsHomeTsx).toContain('loadedEstimatePending');
    expect(skillsHomeTsx).toContain('startTransition(() => setInDraft(next))');
    expect(skillsHomeTsx).toContain('startTransition(() => setActionsVisible(next))');
    expect(skillsHomeCss).toMatch(/\.fields \.sourceHint\s*\{[^}]*min-height:\s*2\.9em;/s);
    expect(skillsHomeCss).toMatch(/\.read,\s*\.questions\s*\{[^}]*content-visibility:\s*auto;/s);

    // ReverseVideoInspector stays mounted in a stable card slot so loading examples never shifts #handoff.
    expect(inspectorTsx).toContain('data-testid="reverse-video-inspector-card"');
    expect(inspectorTsx).not.toContain("{(hasValidUrl || guestPromptOpen || phase !== 'idle') &&");
    expect(inspectorCss).toMatch(/\.card\s*\{[^}]*min-height:\s*112px;/s);

    // SkillGallery stabilizes tile callbacks, keeps opened dialogs synced across deferred queries, and defers search; ComparisonDetailDialog reserves workflowNote height.
    expect(skillRailTsx).toContain('const deferredQuery = useDeferredValue(query);');
    expect(skillRailTsx).toContain('const open = useCallback(');
    expect(skillRailTsx).toContain('examples.find((e) => e.id === active)');
    expect(viewerCss).toMatch(/\.workflowNote\s*\{[^}]*min-height:\s*2\.9em;/s);

    // SiteHeader preserves /skills* returnTo on Credit & billing links; signed-out /app avoids 54px mobile CLS and offers inline auth with chunk-error fallback.
    expect(uiTsx).toContain(
      "currentPathname === '/skills' || currentPathname.startsWith('/skills/')",
    );
    expect(workspaceTsx).toContain('data-testid="app-signedout-explore"');
    expect(consoleCss).toMatch(/\.signedOutExploreBar\s*\{[^}]*min-height:\s*54px;/s);
    expect(gatewayTsx).toContain('testId="app-inline-auth-modal"');
    expect(gatewayTsx).toContain('InlineAuthErrorBoundary');
  });

  it('prevents signed-in Mobile /playground reload CLS, trims closed modal JS & hidden mobile gallery loads, stabilizes /docs preview, and guards mobile account-nav swipes', () => {
    const playgroundTsx = readFileSync(join(webAppDir, 'private-playground.tsx'), 'utf8');
    const bannerCss = readFileSync(join(webAppDir, 'playground-signin-banner.module.css'), 'utf8');
    const studioCss = readFileSync(join(webAppDir, 'playground-studio.module.css'), 'utf8');
    const galleryTsx = readFileSync(join(webAppDir, 'playground-gallery.tsx'), 'utf8');
    const priceLabCss = readFileSync(join(webAppDir, 'docs', 'price-lab.module.css'), 'utf8');
    const globalsCss = readFileSync(join(webAppDir, 'globals.css'), 'utf8');

    // Matched-height signed-in workspace bar swaps in-place with PlaygroundSignInBanner and mobilePaneTabs (54px mobile / 58px desktop),
    // while keeping the replacement bar mounted on world-session pages where tabs already render during SSR.
    expect(playgroundTsx).toContain('data-testid="playground-signedin-bar"');
    expect(playgroundTsx).toContain(
      "data-mobile-tabs={narrow.tabs && !isWorldSession ? 'true' : undefined}",
    );
    expect(playgroundTsx).toContain('onClick={() => applyFreeOffer(signedInFreeOffer)}');
    expect(playgroundTsx).toContain('writeFreeOfferHandoff(targetContext,');
    expect(playgroundTsx).toMatch(/const PlaygroundInlineAuthModal = dynamic\(/);
    expect(playgroundTsx).toContain('PlaygroundInlineAuthErrorBoundary');
    expect(bannerCss).toMatch(/\.banner\s*\{[^}]*min-height:\s*58px;/s);
    expect(bannerCss).toMatch(
      /@media\s*\(max-width:\s*1120px\)\s*\{[\s\S]*?\.banner\s*\{[^}]*flex-wrap:\s*nowrap;/s,
    );
    expect(bannerCss).toMatch(
      /@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.banner\s*\{[^}]*min-height:\s*54px;/s,
    );
    expect(studioCss).toMatch(/\.signedInBar\s*\{[^}]*min-height:\s*58px;/s);
    expect(studioCss).toMatch(
      /@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.signedInBar\s*\{[^}]*min-height:\s*54px;/s,
    );
    expect(studioCss).toContain(".signedInBar[data-mobile-tabs='true']");
    expect(studioCss).toMatch(/\.mobilePaneTabs\s*\{[^}]*min-height:\s*54px;/s);

    // Hidden desktop gallery hero image falls back to EMPTY_IMAGE_DATA_URI on narrow screens when no shared thumbnail exists.
    expect(galleryTsx).toContain('EMPTY_IMAGE_DATA_URI');
    expect(galleryTsx).toContain(
      '<source media={narrowScreen} srcSet={example.thumbnail ?? EMPTY_IMAGE_DATA_URI} />',
    );

    // Docs generationPreview isolates layout and reserves minimum code height.
    expect(priceLabCss).toMatch(/\.generationPreview\s*\{[^}]*contain:\s*layout style;/s);
    expect(priceLabCss).toMatch(/\.generationPreview pre\s*\{[^}]*min-height:\s*120px;/s);

    // Mobile account nav strip keeps vertical swipes and pinch-zoom unlocked, contains horizontal overscroll, auto-centers active link, and shows scroll-edge fade cues.
    const sidebarTsx = readFileSync(join(webAppDir, 'dashboard', 'sidebar.tsx'), 'utf8');
    const exampleRowCss = readFileSync(join(webAppDir, 'example-row.module.css'), 'utf8');
    expect(globalsCss).toMatch(
      /\.account-nav-groups\s*\{[^}]*overscroll-behavior-x:\s*contain;[^}]*touch-action:\s*pan-x pan-y pinch-zoom;/s,
    );
    expect(globalsCss).toContain(".account-nav-groups[data-scroll-end='true']");
    expect(sidebarTsx).toContain('data-scroll-start={navScrollEdges.start');
    expect(sidebarTsx).toContain('[aria-current="page"]');
    expect(sidebarTsx).toContain('if (isMobileStrip && !wasMobileStrip)');
    expect(bannerCss).toMatch(
      /@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.banner\s*\{[^}]*min-height:\s*54px;[^}]*contain:\s*layout style;/s,
    );
    expect(bannerCss).not.toMatch(/(?:^|[\s;{])height:\s*54px;/);
    expect(studioCss).toMatch(
      /@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.signedInBar\s*\{[^}]*min-height:\s*54px;[^}]*contain:\s*layout style;/s,
    );
    expect(studioCss).toMatch(
      /@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.mobilePaneTabs\s*\{[^}]*min-height:\s*54px;[^}]*contain:\s*layout style;/s,
    );
    expect(studioCss).not.toMatch(/(?:^|[\s;{])height:\s*54px;/);
    expect(exampleRowCss).toMatch(/min-height:\s*143px;[^}]*contain:\s*layout style;/s);
    expect(playgroundTsx).toMatch(
      /const showSignedInContextBar = Boolean\([\s\S]*?webEditionClient\.edition === 'ee' \|\|/,
    );
  });

  it('prevents Mobile /skills dock CLS and Desktop /docs generationPreview CLS across copy/auth transitions', () => {
    const skillsHomeTsx = readFileSync(join(webAppDir, 'skills', 'skills-home.tsx'), 'utf8');
    const skillsHomeCss = readFileSync(join(webAppDir, 'skills', 'skills-home.module.css'), 'utf8');
    const uiTsx = readFileSync(join(webAppDir, 'ui.tsx'), 'utf8');
    const globalsCss = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    const priceLabCss = readFileSync(join(webAppDir, 'docs', 'price-lab.module.css'), 'utf8');
    const bridgeTsx = readFileSync(join(webAppDir, 'docs', 'docs-conversion-bridge.tsx'), 'utf8');
    const bridgeCss = readFileSync(
      join(webAppDir, 'docs', 'docs-conversion-bridge.module.css'),
      'utf8',
    );

    // Mobile /skills dock stays mounted with fixed 60px height, strict layout/size containment, and compositor-only visibility toggles (no conditional mount or display: none churn).
    expect(skillsHomeTsx).toContain('const dockOpen = inDraft && !actionsVisible && !viewing;');
    expect(skillsHomeTsx).toContain("data-open={dockOpen ? 'true' : 'false'}");
    expect(skillsHomeTsx).toContain("matchMedia('(pointer:coarse)').matches");
    expect(skillsHomeTsx).toContain('quickSource.current?.blur()');
    expect(skillsHomeCss).toMatch(
      /\.dock\s*\{[^}]*height:\s*60px;[^}]*contain:\s*layout style size;[^}]*overflow:\s*clip;/s,
    );
    expect(skillsHomeCss).toMatch(
      /\.dock\[data-open='false'\][\s\S]*?transform:\s*translate3d\(0,\s*calc\(100% \+ 24px\),\s*0\);[^}]*visibility:\s*hidden;[^}]*pointer-events:\s*none;/s,
    );
    expect(skillsHomeCss).toMatch(
      /\.dock \.copy,\s*\.dock \.join\s*\{[^}]*height:\s*46px;[^}]*white-space:\s*nowrap;/s,
    );
    expect(skillsHomeCss).not.toMatch(
      /:global\(body:has\(dialog\[open\], input:focus, textarea:focus, select:focus\)\) \.dock\s*\{\s*display:\s*none;\s*\}/s,
    );

    // CopyButton reserves max(label, copiedLabel) width via inline-grid pseudo-elements so the 1800ms label reset never reflows .generationRow above .generationPreview.
    expect(uiTsx).toContain('className="copy-button-label"');
    expect(uiTsx).toContain('data-idle-label={label}');
    expect(uiTsx).toContain('data-copied-label={copiedLabel}');
    expect(uiTsx).toContain('window.clearTimeout(resetTimerRef.current)');
    expect(globalsCss).toMatch(/\.copy-button-label\s*\{[^}]*display:\s*inline-grid;/s);
    expect(globalsCss).toMatch(
      /\.copy-button-label::before\s*\{[^}]*content:\s*attr\(data-idle-label\);/s,
    );
    expect(globalsCss).toMatch(
      /\.copy-button-label::after\s*\{[^}]*content:\s*attr\(data-copied-label\);/s,
    );

    // PriceLab .generationTitle stacks title + limit vertically on desktop so limit/button updates never wrap .generationRow above .generationPreview.
    expect(priceLabCss).toMatch(
      /\.generationTitle\s*\{[^}]*flex-direction:\s*column;[^}]*align-items:\s*flex-start;/s,
    );

    // DocsConversionStrip renders PostCopySignupBanner in a fixed compositor-transformed overlay instead of pushing #workflows / #compare / .generationPreview in document flow.
    expect(bridgeTsx).toContain(
      'const showFloatingPostCopy = ctx ? ctx.postCopySurface !== null : localPostCopy;',
    );
    expect(bridgeTsx).toContain("data-above-bar={showFloatingBar ? 'true' : 'false'}");
    expect(bridgeCss).toMatch(
      /\.floatingPostCopy\[data-above-bar='true'\]\s*\{[^}]*transform:\s*translate3d\(0,\s*-64px,\s*0\);/s,
    );
  });
});
