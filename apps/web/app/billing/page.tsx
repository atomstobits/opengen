import { webEdition } from '@opengen/web-edition';
import { webEditionPages } from '@opengen/web-edition/pages';

export const metadata = webEdition.billingMetadata;

export default function Page() {
  const BillingPage = webEditionPages.BillingPage;
  return <BillingPage />;
}
