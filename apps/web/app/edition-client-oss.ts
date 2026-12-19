'use client';

import type { WebEditionClient, WebEditionFeatures } from './edition-contract';

export const ossEditionFeatures: WebEditionFeatures = Object.freeze({
  billing: false,
  hostedLegal: false,
  pricingPage: false,
  operatorBilling: false,
  teams: false,
  feedback: false,
  heroVideo: false,
});

export const webEditionClient: WebEditionClient = {
  edition: 'oss',
  features: ossEditionFeatures,
  extraFooterLinks: [],
  AnalyticsProvider: null,
  AnalyticsFooterControl: null,
  trackEvent: () => {},
  TopPromotionBanner: null,
  RoutePromotionBadge: null,
  WorkspaceAdministration: null,
  HeroMedia: null,
  HeroSplitMedia: null,
  HeroComparisonModal: null,
};
