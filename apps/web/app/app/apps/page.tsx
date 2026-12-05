import { pageMetadata } from '../../seo';
import { Dashboard } from '../../dashboard/workspace';

export const metadata = pageMetadata({
  title: 'Agents & AI Tools | OpenGen',
  description:
    'Connect Claude Code, Codex, ChatGPT, Cursor, and CLI workflows to your OpenGen workspace via hosted MCP.',
  path: '/app/apps',
  noindex: true,
});

export default function AppsPage() {
  return <Dashboard appMode initialView="apps" />;
}
