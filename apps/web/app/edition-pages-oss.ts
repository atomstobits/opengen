import { notFound } from 'next/navigation';
import type { WebEditionPages } from './edition-contract';
import { renderLegalPage, renderRefundsPage } from './edition-legal-pages-oss';
import { PricingPage } from './edition-pricing-page-oss';

function OssNotFoundPage(): never {
  notFound();
}

export const webEditionPages: WebEditionPages = {
  BillingPage: OssNotFoundPage,
  PricingPage,
  FeedbackPage: OssNotFoundPage,
  UploadPage: OssNotFoundPage,
  renderLegalPage,
  renderRefundsPage,
};
