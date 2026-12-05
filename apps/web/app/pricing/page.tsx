import { webEdition } from '@opengen/web-edition';
import { webEditionPages } from '@opengen/web-edition/pages';

export const revalidate = 3600;

export const metadata = webEdition.pricingMetadata;

export default function Page() {
  const PricingPage = webEditionPages.PricingPage;
  return <PricingPage />;
}
