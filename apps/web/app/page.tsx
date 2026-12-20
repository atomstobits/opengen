import { preconnect, preload } from 'react-dom';
import { catalog, modelSeries } from '@media-router/catalog';
import { AgentSetup, Footer, HomeHero, Icon, SiteHeader } from './ui';
import { HomePriceComparison } from './home-price-comparison';
import { comparisonDirectory } from './home-price-data';
import { PublicSignupBoundary } from './public-signup-boundary';
import { HomeEntry } from './home-entry';
import { SeriesCards } from './provider-cards';
import { webEdition } from '@opengen/web-edition';
import {
  HomeOverview,
  JsonLd,
  homeStructuredData,
  pageMetadata,
  SITE_DESCRIPTION,
  canonicalUrl,
  siteOrigin,
} from './seo';

export const revalidate = 3600;

const { alternates: _homeAlternates, ...homeMetadata } = pageMetadata({
  title: 'Cheapest Image, Video & Audio API & MCP — Pay-as-You-Go | OpenGen',
  description: SITE_DESCRIPTION,
  path: '/',
});

export const metadata = homeMetadata;

const officialProviderChips = [
  { name: 'BytePlus', href: '/bytedance' },
  { name: 'Google Gemini', href: '/google' },
  { name: 'OpenAI', href: '/openai' },
  { name: 'Black Forest Labs (BFL)', href: '/bfl' },
  { name: 'Alibaba Cloud', href: '/alibaba' },
  { name: 'MiniMax', href: '/minimax' },
  { name: 'Kling AI', href: '/kling' },
  { name: 'xAI', href: '/xai' },
  { name: 'ElevenLabs', href: '/elevenlabs' },
  { name: 'Meta', href: '/meta' },
] as const;

const aggregatorProviderChips = [
  { name: 'fal', href: '/models' },
  { name: 'Replicate', href: '/models' },
  { name: 'Runway', href: '/models' },
  { name: 'Pika', href: '/models' },
  { name: 'Atlas Cloud', href: '/models' },
] as const;

export default function Home() {
  return (
    <PublicSignupBoundary>
      <HomeContent />
    </PublicSignupBoundary>
  );
}

function HomeContent() {
  const featured = ['bytedance/seedance-2.5', 'google/nano-banana-2.1', 'minimax/h3'].flatMap(
    (id) => {
      const series = modelSeries.find((item) => item.id === id);
      return series ? [series] : [];
    },
  );
  const comparisons = webEdition.getHeroComparisonsSafe();
  const firstMedia = comparisons[0]?.media;
  const firstDesktopPoster = firstMedia?.heroPosterAvif ?? firstMedia?.heroPosterWebp;
  const firstMobilePoster = firstMedia?.heroPosterMobileAvif ?? firstMedia?.heroPosterMobileWebp;
  const posterType = (href: string) => {
    const pathname = href.split(/[?#]/, 1)[0]!.toLowerCase();
    return pathname.endsWith('.avif')
      ? 'image/avif'
      : pathname.endsWith('.webp')
        ? 'image/webp'
        : undefined;
  };
  const preconnectedOrigins = new Set<string>();
  for (const poster of [firstDesktopPoster, firstMobilePoster]) {
    if (poster && /^https?:\/\//i.test(poster)) {
      const mediaOrigin = new URL(poster).origin;
      if (mediaOrigin !== siteOrigin() && !preconnectedOrigins.has(mediaOrigin)) {
        preconnectedOrigins.add(mediaOrigin);
        preconnect(mediaOrigin);
      }
    }
  }
  if (firstMobilePoster && firstDesktopPoster) {
    preload(firstMobilePoster, {
      as: 'image',
      fetchPriority: 'high',
      media: '(max-width: 740px)',
      type: posterType(firstMobilePoster),
    });
    preload(firstDesktopPoster, {
      as: 'image',
      fetchPriority: 'high',
      media: '(min-width: 741px)',
      type: posterType(firstDesktopPoster),
    });
  } else if (firstDesktopPoster) {
    preload(firstDesktopPoster, {
      as: 'image',
      fetchPriority: 'high',
      type: posterType(firstDesktopPoster),
    });
  }
  return (
    <>
      {/* Next.js Metadata strips the root trailing slash when trailingSlash is false;
          emit the exact trailing-slash canonical to match sitemap.xml, JSON-LD, and Link header. */}
      <link rel="canonical" href={canonicalUrl('/')} />
      <link rel="alternate" type="text/markdown" href={canonicalUrl('/index.md')} />
      <HomeEntry>
        <JsonLd data={homeStructuredData()} />
        <SiteHeader overlay />
        <main>
          <HomeHero
            agentUrl={canonicalUrl('/llms.txt')}
            heroVideoUrl={
              webEdition.features.heroVideo ? process.env.OPENGEN_HERO_VIDEO_URL : undefined
            }
            heroPosterUrl={
              webEdition.features.heroVideo ? process.env.OPENGEN_HERO_POSTER_URL : undefined
            }
            comparisons={comparisons}
          />
          <HomePriceComparison directory={comparisonDirectory()} />
          <div className="home-mobile-setup">
            <AgentSetup agentUrl={canonicalUrl('/llms.txt')} />
          </div>
          <section
            className="home-discovery page-width"
            id="catalog"
            aria-labelledby="featured-models-title"
          >
            <div className="section-heading">
              <div>
                <span className="eyebrow">START WITH A MODEL</span>
                <h2 id="featured-models-title">Find a model for your next idea.</h2>
              </div>
              <a className="text-link" href="/models">
                Explore all {catalog.models.length} models <Icon name="arrow" size={16} />
              </a>
            </div>
            <SeriesCards series={featured} compact />
          </section>
          <section
            className="home-providers page-width"
            id="providers"
            aria-labelledby="home-providers-title"
          >
            <div className="section-heading">
              <div>
                <span className="eyebrow">OFFICIAL APIS &amp; AGGREGATORS</span>
                <h2 id="home-providers-title">
                  Compare every provider to find the cheapest, fastest route.
                </h2>
                <p className="home-providers-lead">
                  Side-by-side published pricing, regional disclosures, and observed speed &amp;
                  reliability for Seedance, GPT Image, Nano Banana, MiniMax, Gemini, Kling, Wan, and
                  FLUX.
                </p>
              </div>
              <a className="text-link" href="/providers">
                Browse providers <Icon name="arrow" size={16} />
              </a>
            </div>
            <div className="home-provider-deck">
              <article className="home-provider-card home-provider-card--official">
                <div className="home-provider-card-head">
                  <span className="home-provider-badge home-provider-badge--official">
                    OFFICIAL DIRECT
                  </span>
                  <h3>Direct provider APIs</h3>
                </div>
                <p>
                  Route directly to official model hosts with 0% OpenGen markup, regional endpoint
                  controls, and dated source tariffs.
                </p>
                <ul className="home-provider-chips" aria-label="Official direct providers">
                  {officialProviderChips.map((provider) => (
                    <li key={provider.name}>
                      <a href={provider.href}>{provider.name}</a>
                    </li>
                  ))}
                </ul>
              </article>
              <article className="home-provider-card home-provider-card--aggregator">
                <div className="home-provider-card-head">
                  <span className="home-provider-badge home-provider-badge--aggregator">
                    AGGREGATORS
                  </span>
                  <h3>Multi-model hosts</h3>
                </div>
                <p>
                  Benchmark aggregator endpoints directly against official routes for the exact same
                  model variant on price, observed latency, and reliability.
                </p>
                <ul className="home-provider-chips" aria-label="Aggregator providers">
                  {aggregatorProviderChips.map((provider) => (
                    <li key={provider.name}>
                      <a href={provider.href}>{provider.name}</a>
                    </li>
                  ))}
                </ul>
              </article>
            </div>
            <div className="home-pillars">
              <div className="home-pillar">
                <span className="home-pillar-kicker">01 · LOWEST PUBLISHED RATE</span>
                <h3>Exact-variant price comparison</h3>
                <p>
                  Compare source-linked prices across official and aggregator routes without merging
                  derivatives or hiding unknown rates.
                </p>
              </div>
              <div className="home-pillar">
                <span className="home-pillar-kicker">02 · SPEED &amp; RELIABILITY</span>
                <h3>Observed latency &amp; reliability cohorts</h3>
                <p>
                  Track real per-route p50/p95 latency and reliability via{' '}
                  <code>/v1/analytics</code> and MCP <code>analytics</code> — unmeasured metrics
                  stay honestly unknown.
                </p>
              </div>
              <div className="home-pillar">
                <span className="home-pillar-kicker">03 · NO SUBSCRIPTION</span>
                <h3>Purely pay-as-you-go or BYOK</h3>
                <p>
                  {webEdition.features.billing ? (
                    <>
                      Explore models and estimate costs with zero login on{' '}
                      <code>/mcp/readonly</code>, then fund prepaid USD credit or connect your own
                      keys.
                    </>
                  ) : (
                    <>
                      Explore models and estimate costs with zero login on{' '}
                      <code>/mcp/readonly</code>, then connect your own provider keys (BYOK) on your
                      gateway.
                    </>
                  )}
                </p>
              </div>
            </div>
          </section>
          <section className="home-pricing page-width" aria-labelledby="home-pricing-title">
            <h2 id="home-pricing-title">0% markup on direct routes.</h2>
            <p className="home-pricing-equation">
              provider rate <strong>+ $0.000 OpenGen markup</strong> = your price
            </p>
            <p>
              {webEdition.features.billing
                ? 'Purely pay-as-you-go — no subscription, no monthly minimums, and no seat fees. Compare official providers and aggregators on published rates before generating, then fund prepaid USD credit (upfront card processing fees shown before checkout) or bring your own keys (BYOK).'
                : 'Purely pay-as-you-go — no subscription, no monthly minimums, and no seat fees. Compare official providers and aggregators on published rates before generating, then bring your own provider keys (BYOK) on your self-hosted gateway.'}
              {webEdition.features.pricingPage && (
                <>
                  {' '}
                  <a className="text-link" href="/pricing">
                    Pricing &amp; BYOK details <Icon name="arrow" size={14} />
                  </a>
                </>
              )}
            </p>
          </section>
          <HomeOverview />
        </main>
        <Footer />
      </HomeEntry>
    </>
  );
}
