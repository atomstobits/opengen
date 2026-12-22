import { canonicalUrl, pageMetadata } from '../seo';
import { SKILLS_HUB_SEO } from './skill-catalog-ui';
import { SkillsLanding } from './skills-landing';

export const revalidate = 300;

export const metadata = pageMetadata({
  title: SKILLS_HUB_SEO.title,
  description: SKILLS_HUB_SEO.description,
  path: '/skills',
  markdownPath: '/skills.md',
  image: {
    url: canonicalUrl('/skills/reverse-video/opengraph-image'),
    width: 1200,
    height: 630,
    alt: 'Reverse Video with OpenGen MCP Skills',
  },
});

export default function SkillsPage() {
  return <SkillsLanding />;
}
