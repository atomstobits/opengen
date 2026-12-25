import type { ReactNode, ComponentProps } from 'react';
import { McpIcon } from '../brand-icons';
import { MobileMenu } from './disclosures';
import { DocsConversionProvider } from './docs-conversion-bridge';
import { PageOutline, type SectionLink } from './page-outline';
import { DocsSearch, DocsSearchTrigger } from './docs-search';

import { AppLink, Icon, SiteHeader } from '../ui';
import styles from './docs-shell.module.css';

export interface DocsShellProps {
  activePath: string;
  onThisPage: readonly SectionLink[];
  children: ReactNode;
}
type Item = readonly [
  slug: string,
  title: string,
  icon: ComponentProps<typeof Icon>['name'] | 'mcp',
];
const groups: readonly (readonly [string, readonly Item[]])[] = [
  [
    'Get started',
    [
      ['', 'Overview', 'grid'],
      ['quickstart', 'Quickstart', 'spark'],
      ['clients', 'Connect an agent', 'mcp'],
      ['authentication', 'API keys & access', 'key'],
    ],
  ],
  [
    'Models & pricing',
    [
      ['models-and-catalog', 'Browse models', 'layers'],
      ['pricing-and-analytics', 'Compare prices', 'wallet'],
      ['regional-routing', 'Routing & privacy', 'globe'],
    ],
  ],
  [
    'Generation guides',
    [
      ['text-to-image', 'Text to image', 'grid'],
      ['image-edit', 'Edit an image', 'grid'],
      ['image-upscale', 'Upscale an image', 'grid'],
      ['background-remove', 'Remove a background', 'grid'],
      ['text-to-video', 'Text to video', 'play'],
      ['image-to-video', 'Image to video', 'play'],
      ['reference-to-video', 'Reference to video', 'play'],
      ['video-edit', 'Edit a video', 'play'],
      ['video-extend', 'Extend a video', 'play'],
      ['text-to-audio', 'Text to audio', 'activity'],
      ['text-to-speech', 'Text to speech', 'activity'],
      ['voice-cloning', 'Voice cloning', 'activity'],
      ['voice-design', 'Voice design', 'activity'],
      ['image-to-audio', 'Image to audio', 'activity'],
      ['video-dubbing', 'Video dubbing', 'activity'],
      ['video-translation', 'Video translation', 'activity'],
      ['audio-separation', 'Stem separation', 'activity'],
      ['text-to-dialogue', 'Multi-speaker dialogue', 'activity'],
      ['text-to-3d', 'Text to 3D', 'box'],
      ['image-to-3d', 'Image to 3D', 'box'],
      ['3d-retexture', 'Retexture a 3D model', 'box'],
      ['3d-rig', 'Rig a 3D model', 'box'],
      ['world-session', 'Interactive world session', 'globe'],
    ],
  ],
  [
    'Reference',
    [
      ['mcp', 'MCP tools', 'mcp'],
      ['api', 'API reference', 'code'],
      ['errors', 'Errors & recovery', 'shield'],
    ],
  ],
  [
    'Build & ship',
    [
      ['generations', 'Job lifecycle', 'activity'],
      ['world-sessions', 'World sessions', 'globe'],
      ['assets', 'Private files', 'layers'],
      ['webhooks', 'Webhooks', 'link'],
      ['guides/webhooks-nextjs', 'Next.js webhooks', 'code'],
      ['guides/self-hosting', 'Self-hosting', 'plug'],
      ['faq#how-do-i-migrate-an-existing-integration', 'Migration guides', 'arrow'],
    ],
  ],
  [
    'Resources',
    [
      ['faq', 'Common questions', 'users'],
      ['versioning', 'API versions', 'code'],
    ],
  ],
];
function NavItem({
  item,
  activePath,
  guide = false,
}: {
  item: Item;
  activePath: string;
  guide?: boolean;
}) {
  const [slug, title, icon] = item;
  const href = '/docs' + (slug ? '/' : '') + (guide ? 'guides/' : '') + slug;
  const active =
    activePath === href || (slug === 'clients' && activePath.startsWith('/docs/clients/'));
  return (
    <AppLink href={href} aria-current={active ? 'page' : undefined} className={styles.navLink}>
      {icon === 'mcp' ? <McpIcon size={17} /> : <Icon name={icon} size={17} />}
      {title}
    </AppLink>
  );
}

function Navigation({ activePath }: { activePath: string }) {
  return (
    <>
      {groups.map(([name, items]) => (
        <div key={name} className={styles.group}>
          <span className={styles.groupTitle}>{name}</span>
          {name === 'Generation guides'
            ? (['grid', 'play', 'activity', 'box', 'globe'] as const).map((icon, i) => {
                const children = items.filter((row) => row[2] === icon);
                return (
                  <details
                    key={icon}
                    open={children.some(([slug]) => activePath === '/docs/guides/' + slug)}
                  >
                    <summary className={styles.navLink}>
                      <Icon name={icon} size={17} />
                      {['Image', 'Video', 'Speech', '3D', 'World'][i]}
                      <Icon name="chevron" size={15} />
                    </summary>
                    <div className={styles.nested}>
                      {children.map((item) => (
                        <NavItem item={item} key={item[0]} activePath={activePath} guide />
                      ))}
                    </div>
                  </details>
                );
              })
            : items.map((item) => <NavItem item={item} key={item[0]} activePath={activePath} />)}
        </div>
      ))}
      <div className={styles.group}>
        <a href="/openapi.json">OpenAPI 3.1 ↗</a>
        <a href="/docs/llms.txt">Docs index ↗</a>
        <a href="/llms-full.txt">Full corpus ↗</a>
      </div>
    </>
  );
}

export function DocsShell({ activePath, onThisPage, children }: DocsShellProps) {
  return (
    <DocsConversionProvider>
      <SiteHeader
        active="docs"
        docsSearch={
          <div className={styles.search}>
            <DocsSearchTrigger />
          </div>
        }
      />
      <div className={styles.shell}>
        <DocsSearch />
        <PageOutline key={activePath} entries={onThisPage}>
          <MobileMenu
            label={
              <>
                <Icon name="menu" size={16} /> Menu
              </>
            }
          >
            <nav aria-label="All documentation pages" className={styles.drawer}>
              <Navigation activePath={activePath} />
            </nav>
          </MobileMenu>
          <DocsSearchTrigger variant="mobile" />
        </PageOutline>
        <aside className={styles.sidebar} aria-label="Documentation navigation">
          <Navigation activePath={activePath} />
        </aside>
        <div className={styles.main}>{children}</div>
      </div>
    </DocsConversionProvider>
  );
}
