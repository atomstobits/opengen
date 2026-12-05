import { pageMetadata } from '../../seo';
import { Dashboard } from '../../dashboard/workspace';

export const metadata = pageMetadata({
  title: 'Workspaces | OpenGen',
  description: 'Manage your personal profile, switch workspaces or create a team workspace.',
  path: '/app/workspaces',
  noindex: true,
});

export default function WorkspacesPage() {
  return <Dashboard appMode initialView="team" />;
}
