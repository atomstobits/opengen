import { webEdition } from '@opengen/web-edition';
import { webEditionPages } from '@opengen/web-edition/pages';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return webEdition.legalPageMetadata('subprocessors');
}

export default function SubprocessorsReviewPage() {
  return webEditionPages.renderLegalPage('subprocessors');
}
