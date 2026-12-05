import { pageMetadata } from '../../seo';
import { Dashboard } from '../../dashboard/workspace';

export const metadata = pageMetadata({
  title: 'API keys & routing policies | OpenGen',
  description: 'Create scoped API keys, set monthly spend caps and pin routing rules.',
  path: '/app/keys',
  noindex: true,
});

export default function KeysPage() {
  return <Dashboard appMode initialView="keys" />;
}
