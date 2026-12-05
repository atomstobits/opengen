import { catalog } from '@media-router/catalog';
import { AppLink, Footer, SiteHeader } from '../../ui';
import { pageMetadata } from '../../seo';
import studioStyles from '../../private-playground.module.css';
import { PrivateComparison } from './private-comparison';

export const metadata = pageMetadata({
  title: 'Private model comparison | OpenGen',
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
              <div className={studioStyles.breadcrumbBar}>
                <span className={studioStyles.creator}>Studio</span>
                <span className={studioStyles.slash} aria-hidden="true">
                  /
                </span>
                <h1 className={studioStyles.modelNameStatic} style={{ margin: 0 }}>
                  Compare two image models
                </h1>
                <span className="modality-tag">Image</span>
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
                  Private A/B comparison · Atomic admission
                </span>
              </div>
            </div>
            <div style={{ padding: '18px' }}>
              <PrivateComparison catalog={catalog} />
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
