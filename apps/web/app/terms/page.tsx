import { webEdition } from '@opengen/web-edition';
import { renderLegalPage } from '@opengen/web-edition/legal-pages';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return webEdition.legalPageMetadata('terms');
}

export default function TermsReviewPage() {
  return renderLegalPage('terms');
}
