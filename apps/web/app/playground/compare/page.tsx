import { AppLink, Footer, SiteHeader } from '../../ui';
import { pageMetadata } from '../../seo';
import studioStyles from '../../private-playground.module.css';
import compareStyles from './comparison.module.css';
import { PrivateComparison } from './private-comparison';

export const metadata = pageMetadata({
  title: 'Private Model Comparison | OpenGen',
  description: 'Compare two image models on the same prompt in your OpenGen workspace.',
  path: '/playground/compare',
  noindex: true,
});

export default function ComparisonPage() {
  return (
    <>
      <SiteHeader active="playground" />
      <main className="playground-page page-width">
        <section
          className="standalone-playground"
          data-media="image"
          aria-label="Private model comparison studio"
        >
          <div className={studioStyles.workspace}>
            <header className={studioStyles.workspaceHeader}>
              <div className={`${studioStyles.breadcrumbBar} ${compareStyles.compareBreadcrumb}`}>
                <span className={`${studioStyles.creator} ${compareStyles.desktopCrumb}`}>
                  Studio
                </span>
                <span
                  className={`${studioStyles.slash} ${compareStyles.desktopCrumb}`}
                  aria-hidden="true"
                >
                  /
                </span>
                <h1
                  className={`${studioStyles.modelNameStatic} ${compareStyles.compareTitle}`}
                  style={{ margin: 0 }}
                >
                  Compare two image models
                </h1>
                <span className="modality-tag" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                  Image
                </span>
              </div>
              <div className={studioStyles.headerLinks}>
                <AppLink className="text-link" href="/models">
                  Browse models ↗
                </AppLink>
              </div>
            </header>
            <div className={studioStyles.workspaceSubbar}>
              <nav className={studioStyles.workspaceTabs} aria-label="Studio mode">
                <AppLink href="/playground">Playground</AppLink>
                <AppLink href="/playground/compare" aria-current="page">
                  Compare
                </AppLink>
              </nav>
              <div className={studioStyles.routeControls}>
                <span className={studioStyles.inlineSelect}>
                  Side-by-side model &amp; route comparison
                </span>
              </div>
            </div>
            <div style={{ padding: '18px' }}>
              <PrivateComparison />
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
