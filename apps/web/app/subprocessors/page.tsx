import { webEdition } from '@opengen/web-edition';
import { renderLegalPage } from '@opengen/web-edition/legal-pages';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return webEdition.legalPageMetadata('subprocessors');
}

export default function SubprocessorsReviewPage() {
  return renderLegalPage('subprocessors');
}
