import { pageMetadata } from '../seo';
import { Dashboard } from '../dashboard/workspace';

export const metadata = pageMetadata({
  title: 'Dashboard | OpenGen',
  description:
    'Review balance, recent private generations and quick access across browser, agents and API.',
  path: '/app',
  noindex: true,
});

export default function AccountPage() {
  return <Dashboard appMode initialView="start" />;
}
