import { pageMetadata } from '../../seo';
import { Dashboard } from '../../dashboard/workspace';

export const metadata = pageMetadata({
  title: 'Provider keys (BYOK) | OpenGen',
  description:
    'Connect encrypted regional provider API keys to bill your own provider accounts directly at $0 OpenGen platform fee.',
  path: '/app/providers',
  noindex: true,
});

export default function ProvidersPage() {
  return <Dashboard appMode initialView="providers" />;
}
