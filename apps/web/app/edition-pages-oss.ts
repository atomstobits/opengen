import { notFound } from 'next/navigation';
import type { WebEditionPages } from './edition-contract';

function OssNotFoundPage(): never {
  notFound();
}

export const webEditionPages: WebEditionPages = {
  BillingPage: OssNotFoundPage,
  PricingPage: OssNotFoundPage,
  FeedbackPage: OssNotFoundPage,
  renderLegalPage: () => notFound(),
  renderRefundsPage: () => notFound(),
};
