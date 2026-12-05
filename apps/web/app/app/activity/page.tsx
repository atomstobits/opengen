import { pageMetadata } from '../../seo';
import { Dashboard } from '../../dashboard/workspace';

export const metadata = pageMetadata({
  title: 'Activity | OpenGen',
  description: 'Review your private generation history, outputs, and actual settled costs.',
  path: '/app/activity',
  noindex: true,
});

export default function ActivityPage() {
  return <Dashboard appMode initialView="generations" />;
}
