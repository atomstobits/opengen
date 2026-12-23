import type { WebEdition, WebEditionFeatures } from './edition-contract';
import { DEFAULT_LEGAL_PRESENTATION } from './legal/presentation';
import { pageMetadata } from './seo';

const ossFeatures: WebEditionFeatures = Object.freeze({
  billing: false,
  hostedLegal: false,
  pricingPage: false,
  operatorBilling: false,
  teams: false,
  feedback: false,
  heroVideo: false,
  uploadHandoff: false,
});

function ossNotFoundResponse(): Response {
  return Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}

export const webEdition: WebEdition = {
  edition: 'oss',
  features: ossFeatures,
  extraProtocolTargets: [],
  extraOperationTargets: {},
  hiddenOperationIds: [],
  extraSitemapPaths: [],
  extraSitemapEntries: () => [],
  extraMcpTools: [],
  extraLlmsCoreLinks: () => [],
  extraLlmsSections: [],
  getSeriesEditorialGuides: () => [],
  getDocsEditorialGuides: () => [],
  getSkillExamplesSync: () => [],
  readLegalPresentation: () => DEFAULT_LEGAL_PRESENTATION,
  getHeroComparisonsSafe: () => [],
  get billingMetadata() {
    return pageMetadata({
      title: 'Page Not Found | OpenGen',
      description: 'This route is not available in the Apache-2.0 self-hosted edition.',
      path: '/billing',
      noindex: true,
    });
  },
  get membersMetadata() {
    return pageMetadata({
      title: 'Page Not Found | OpenGen',
      description: 'This route is not available in the Apache-2.0 self-hosted edition.',
      path: '/app/members',
      noindex: true,
    });
  },
  get pricingMetadata() {
    return pageMetadata({
      title: 'Page Not Found | OpenGen',
      description: 'This route is not available in the Apache-2.0 self-hosted edition.',
      path: '/pricing',
      noindex: true,
    });
  },
  get feedbackMetadata() {
    return pageMetadata({
      title: 'Page Not Found | OpenGen',
      description: 'This route is not available in the Apache-2.0 self-hosted edition.',
      path: '/feedback',
      noindex: true,
    });
  },
  get uploadMetadata() {
    return pageMetadata({
      title: 'Page Not Found | OpenGen',
      description: 'This route is not available in the Apache-2.0 self-hosted edition.',
      path: '/app/upload',
      noindex: true,
    });
  },
  legalPageMetadata: (slug) =>
    pageMetadata({
      title: 'Page Not Found | OpenGen',
      description: 'This route is not available in the Apache-2.0 self-hosted edition.',
      path: `/${slug}`,
      noindex: true,
    }),
  renderLegalMarkdown: () => ossNotFoundResponse(),
  renderLegalPublicationManifest: () => ossNotFoundResponse(),
  renderRefundsMarkdown: () => ossNotFoundResponse(),
};
