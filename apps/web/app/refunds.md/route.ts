import { webEdition } from '@opengen/web-edition';

export function GET() {
  return webEdition.renderRefundsMarkdown();
}
