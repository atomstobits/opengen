import { pageMetadata, siteOrigin } from '../seo';
import { SkillsPlayground } from './skills-playground';

export const metadata = pageMetadata({
  title: 'MCP Skills Playground — Reverse Video & Multi-Step Agent Workflows | OpenGen',
  description:
    'MCP-only playground for multi-step OpenGen agent skills like Reverse Video. Configure a video brief, inspect the 6-step MCP pipeline, run a $0 batch quote dry-run, and launch in Claude, ChatGPT, Cursor, Claude Code, or Codex with zero local installs.',
  path: '/skills',
});

export default function SkillsPlaygroundPage() {
  return <SkillsPlayground initialSkillSlug="reverse-video" initialOrigin={siteOrigin()} />;
}
