import { webEdition } from '@opengen/web-edition';
import { PricingPage } from '@opengen/web-edition/pricing-page';

export const revalidate = 3600;

export const metadata = webEdition.pricingMetadata;

export default function Page() {
  return <PricingPage />;
}
