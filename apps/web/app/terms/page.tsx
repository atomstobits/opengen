import { webEdition } from '@opengen/web-edition';
import { webEditionPages } from '@opengen/web-edition/pages';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return webEdition.legalPageMetadata('terms');
}

export default function TermsReviewPage() {
  return webEditionPages.renderLegalPage('terms');
}
