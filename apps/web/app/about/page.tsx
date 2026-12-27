import { catalog, listedModels, listedSeries, modelProviders } from '@media-router/catalog';
import { Footer, SiteHeader } from '../ui';
import { JsonLd, pageMetadata } from '../seo';
import { buildStaticEntityPageJsonLd } from '../docs/docs-jsonld';
import styles from './company-page.module.css';

/** The counts follow a model that closes. */
export const revalidate = 3600;

export const metadata = pageMetadata({
  title: 'About — Open-Source AI Media API & MCP Gateway | OpenGen',
  description:
    'Compare published prices to find the cheapest provider for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan & more. Purely pay-as-you-go, no subscription.',
  path: '/about',
  markdownPath: '/about.md',
});

export default function AboutPage() {
  return (
    <>
      <JsonLd
        data={buildStaticEntityPageJsonLd({
          type: 'AboutPage',
          name: 'About OpenGen',
          description:
            'OpenGen is an independent Apache-2.0, purely pay-as-you-go catalog and gateway that helps you compare available published prices to find the cheapest provider for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, and other supported media models — no subscription.',
          path: '/about',
          breadcrumbs: [
            { name: 'OpenGen', path: '/' },
            { name: 'About', path: '/about' },
          ],
        })}
      />
      <SiteHeader />
      <main className={`${styles.page} page-width`}>
        <nav className={styles.breadcrumb} aria-label="Breadcrumb">
          <a href="/">OpenGen</a>
          <span aria-hidden="true">/</span>
          <span>About</span>
        </nav>

        <header className={styles.hero}>
          <span className="eyebrow">APACHE-2.0 · OPEN-SOURCE MEDIA GATEWAY</span>
          <h1>Transparent routing for image, video, and audio models.</h1>
          <p className={styles.lead}>
            OpenGen is an independent Apache-2.0 catalog and execution gateway built to help
            developers, designers, and AI agents compare available published prices to find the
            cheapest provider for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, Seedream,
            FLUX, and other supported exact variants — with source-linked regional pricing, durable
            job execution, and private workspaces. It is purely pay-as-you-go with no subscription,
            no seat fees, and 0% markup on direct routes.
          </p>
        </header>

        <section className={styles.stats} aria-label="Live catalog scale">
          <div className={styles.statCard}>
            <span className={styles.statValue}>{listedSeries().length}</span>
            <span className={styles.statLabel}>Model series</span>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statValue}>{listedModels().length}</span>
            <span className={styles.statLabel}>Exact model variants</span>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statValue}>
              {catalog.routes.filter(({ status }) => status !== 'retired').length}
            </span>
            <span className={styles.statLabel}>Documented regional routes</span>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statValue}>{modelProviders.length}</span>
            <span className={styles.statLabel}>Model creators</span>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="mission-heading">
          <h2 id="mission-heading">Why we built OpenGen</h2>
          <p>
            Generative media infrastructure has fragmented across dozens of model families, subtle
            variant revisions, regional endpoints, and incompatible provider APIs. Wrapper services
            often hide which exact model or region handled a request, round away unknown tariffs, or
            expose user creations in public feeds.
          </p>
          <p>
            OpenGen takes an evidence-first approach. Every model variant and regional deployment in
            the catalog is a fixed, inspectable execution choice backed by dated, credential-free
            provider documentation. When a provider does not disclose pricing, processing regions,
            or retention terms, OpenGen reports those fields as unknown rather than inventing zero,
            free, or 100% figures.
          </p>
        </section>

        <section className={styles.section} aria-labelledby="architecture-heading">
          <h2 id="architecture-heading">Core architectural guarantees</h2>
          <div className={styles.cardGrid}>
            <article className={styles.card}>
              <span className={styles.cardKicker}>01 · EXACT IDENTITY</span>
              <h3>No silent variant substitution</h3>
              <p>
                Requests target canonical variant IDs and explicit regional deployments. Automatic
                fallback is strictly opt-in, follows only explicit pre-acceptance rejections, and
                never swaps in a different model variant.
              </p>
            </article>

            <article className={styles.card}>
              <span className={styles.cardKicker}>02 · SINGLE-SOURCE PRICING</span>
              <h3>Published tariffs with dated sources</h3>
              <p>
                Every rate displayed across REST, MCP, CLI, and the web catalog is computed from one
                validated micro-USD source of truth with positive integer rates and explicit units.
                Dry-run estimates never reserve credit.
              </p>
            </article>

            <article className={styles.card}>
              <span className={styles.cardKicker}>03 · DURABLE EXECUTION</span>
              <h3>Submit once, persist IDs, resume safely</h3>
              <p>
                Paid submissions require an <code>Idempotency-Key</code> and an explicit spending
                cap (<code>maxCostMicros</code>). Network timeouts enter explicit recovery rather
                than triggering blind paid retries.
              </p>
            </article>

            <article className={styles.card}>
              <span className={styles.cardKicker}>04 · PRIVATE BY DEFAULT</span>
              <h3>Owned workspaces with zero public gallery</h3>
              <p>
                All prompts, uploaded input assets, and generated outputs stay private to the owning
                workspace and its authorized scopes. Output media is served through owned private
                capabilities—never shared publicly.
              </p>
            </article>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="interfaces-heading">
          <h2 id="interfaces-heading">One contract across REST, MCP, CLI, and browser</h2>
          <p>
            OpenGen ships a single PostgreSQL-backed gateway serving a 31-endpoint OpenAPI 3.1 REST
            API, a focused Streamable HTTP MCP server (with zero-auth public discovery on{' '}
            <code>/mcp/readonly</code> and OAuth 2.1 DCR + PKCE on <code>/mcp</code>), a portable
            Node.js CLI (<code>@opengen-dev/cli</code>), and a browser Playground. You can use the
            hosted gateway with prepaid credit or bring-your-own provider keys (BYOK), or self-host
            the complete Apache-2.0 stack on your own infrastructure with no proprietary control
            plane.
          </p>
          <div className={styles.actions}>
            <a className="button button-dark" href="/docs">
              Read the documentation →
            </a>
            <a className="button button-outline" href="/docs/guides/self-hosting">
              Self-hosting guide
            </a>
            <a className="button button-outline" href="/models">
              Explore the model catalog
            </a>
            <a className="button button-outline" href="/contact">
              Contact OpenGen
            </a>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
