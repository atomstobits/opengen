import { webEdition } from '@opengen/web-edition';

export const dynamic = 'force-dynamic';

export function GET() {
  return webEdition.renderLegalMarkdown('data-processing');
}
