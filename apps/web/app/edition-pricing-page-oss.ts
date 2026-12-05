import { notFound } from 'next/navigation';
import type { WebEditionPages } from './edition-contract';

function OssNotFoundPage(): never {
  notFound();
}

export const PricingPage: WebEditionPages['PricingPage'] = OssNotFoundPage;
