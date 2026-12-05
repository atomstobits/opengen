import { webEdition } from '@opengen/web-edition';
import { webEditionPages } from '@opengen/web-edition/pages';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return webEdition.legalPageMetadata('data-processing');
}

export default function DataProcessingReviewPage() {
  return webEditionPages.renderLegalPage('data-processing');
}
