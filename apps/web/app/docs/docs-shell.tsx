import type { ReactNode } from 'react';
import { listDocsBySection, type DocPage } from '@media-router/docs';
import { AgentIcon } from '../brand-icons';
import { agentClients } from './clients/clients';
import { DocsSearch, DocsSearchTrigger } from './docs-search';
import { buildDocsSearchIndex } from './docs-search-index';
import { AppLink } from '../ui';
import styles from './docs-shell.module.css';

export interface DocsShellProps {
  activePath: string;
  onThisPage?: readonly (readonly [string, string])[];
  children: ReactNode;
}

const quickMobileLinks = [
  { href: '/docs', label: 'Docs Hub' },
  { href: '/docs/quickstart', label: 'Quickstart' },
  { href: '/docs/api', label: 'API' },
  { href: '/docs/mcp', label: 'MCP' },
  { href: '/docs/guides/image-to-video', label: 'Guides' },
  { href: '/docs/clients', label: 'Clients' },
] as const;

function docNavLabel(page: DocPage): string {
  return page.frontmatter.h1.replace(/\.$/, '');
}

export function DocsShell({ activePath, onThisPage, children }: DocsShellProps) {
  const gettingStartedPages = listDocsBySection('getting-started');
  const conceptPages = listDocsBySection('concepts');
  const guidePages = listDocsBySection('guides');
  const referencePages = listDocsBySection('reference');
  const searchItems = buildDocsSearchIndex();

  return (
    <div className={`${styles.shell} page-width`}>
      <DocsSearch items={searchItems} />
      <div className={styles.mobileNav}>
        <nav className={styles.mobileBar} aria-label="Documentation sections">
          <DocsSearchTrigger variant="mobile" />
          {quickMobileLinks.map((item) => (
            <AppLink
              key={item.href}
              href={item.href}
              aria-current={activePath === item.href ? 'page' : undefined}
            >
              {item.label}
            </AppLink>
          ))}
        </nav>
        <details className={styles.mobileSections}>
          <summary className={styles.mobileSectionsSummary}>Browse all docs &amp; guides</summary>
          <nav className={styles.mobileSectionsList} aria-label="All documentation pages">
            <span className={styles.mobileGroupHeading}>Getting Started</span>
            <AppLink
              href="/docs"
              className={styles.mobileSectionLink}
              aria-current={activePath === '/docs' ? 'page' : undefined}
            >
              Docs Hub
            </AppLink>
            {gettingStartedPages.map((page) => (
              <AppLink
                key={page.frontmatter.path}
                href={page.frontmatter.path}
                className={styles.mobileSectionLink}
                aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
              >
                {docNavLabel(page)}
              </AppLink>
            ))}

            {conceptPages.length > 0 && (
              <>
                <span className={styles.mobileGroupHeading}>Core Concepts</span>
                {conceptPages.map((page) => (
                  <AppLink
                    key={page.frontmatter.path}
                    href={page.frontmatter.path}
                    className={styles.mobileSectionLink}
                    aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
                  >
                    {docNavLabel(page)}
                  </AppLink>
                ))}
              </>
            )}

            {guidePages.length > 0 && (
              <>
                <span className={styles.mobileGroupHeading}>Guides</span>
                {guidePages.map((page) => (
                  <AppLink
                    key={page.frontmatter.path}
                    href={page.frontmatter.path}
                    className={styles.mobileSectionLink}
                    aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
                  >
                    {docNavLabel(page)}
                  </AppLink>
                ))}
              </>
            )}

            <span className={styles.mobileGroupHeading}>Agent Clients</span>
            <AppLink
              href="/docs/clients"
              className={styles.mobileSectionLink}
              aria-current={activePath === '/docs/clients' ? 'page' : undefined}
            >
              All clients &amp; matrix
            </AppLink>
            {agentClients.map((client) => {
              const href = `/docs/clients/${client.slug}`;
              return (
                <AppLink
                  key={client.slug}
                  href={href}
                  className={styles.mobileSectionLink}
                  aria-current={activePath === href ? 'page' : undefined}
                >
                  <span>{client.name}</span>
                  {client.verification?.badge === 'LIVE GENERATION VERIFIED' && (
                    <span className={styles.liveDot} title="Live generation verified" />
                  )}
                </AppLink>
              );
            })}

            <span className={styles.mobileGroupHeading}>Reference</span>
            <AppLink
              href="/docs/api"
              className={styles.mobileSectionLink}
              aria-current={activePath === '/docs/api' ? 'page' : undefined}
            >
              Interactive API Reference
            </AppLink>
            {referencePages.map((page) => (
              <AppLink
                key={page.frontmatter.path}
                href={page.frontmatter.path}
                className={styles.mobileSectionLink}
                aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
              >
                {docNavLabel(page)}
              </AppLink>
            ))}
          </nav>
        </details>
        {onThisPage && onThisPage.length > 0 && (
          <details className={styles.mobileSections}>
            <summary className={styles.mobileSectionsSummary}>On this page</summary>
            <nav className={styles.mobileSectionsList} aria-label="On this page">
              {onThisPage.map(([id, label]) => (
                <a key={id} href={`#${id}`} className={styles.mobileSectionLink}>
                  {label}
                </a>
              ))}
            </nav>
          </details>
        )}
      </div>

      <aside className={styles.sidebar} aria-label="Documentation navigation">
        <div className={styles.searchSlot}>
          <DocsSearchTrigger variant="sidebar" />
        </div>

        <div className={styles.group}>
          <span className={styles.groupTitle}>Getting Started</span>
          <AppLink
            href="/docs"
            className={styles.navLink}
            aria-current={activePath === '/docs' ? 'page' : undefined}
          >
            Docs Hub
          </AppLink>
          {gettingStartedPages.map((page) => (
            <AppLink
              key={page.frontmatter.path}
              href={page.frontmatter.path}
              className={styles.navLink}
              aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
            >
              {docNavLabel(page)}
            </AppLink>
          ))}
        </div>

        {conceptPages.length > 0 && (
          <div className={styles.group}>
            <span className={styles.groupTitle}>Core Concepts</span>
            {conceptPages.map((page) => (
              <AppLink
                key={page.frontmatter.path}
                href={page.frontmatter.path}
                className={styles.navLink}
                aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
              >
                {docNavLabel(page)}
              </AppLink>
            ))}
          </div>
        )}

        {guidePages.length > 0 && (
          <div className={styles.group}>
            <span className={styles.groupTitle}>Guides</span>
            {guidePages.map((page) => (
              <AppLink
                key={page.frontmatter.path}
                href={page.frontmatter.path}
                className={styles.navLink}
                aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
              >
                {docNavLabel(page)}
              </AppLink>
            ))}
          </div>
        )}

        <div className={styles.group}>
          <span className={styles.groupTitle}>Agent Clients</span>
          <AppLink
            href="/docs/clients"
            className={styles.navLink}
            aria-current={activePath === '/docs/clients' ? 'page' : undefined}
          >
            All clients &amp; matrix
          </AppLink>
          <div className={styles.clientList}>
            {agentClients.map((client) => {
              const href = `/docs/clients/${client.slug}`;
              return (
                <AppLink
                  key={client.slug}
                  href={href}
                  className={styles.navLink}
                  aria-current={activePath === href ? 'page' : undefined}
                >
                  <span className={styles.clientLabel}>
                    <AgentIcon slug={client.slug} fallback={client.monogram} size={15} />
                    <span>{client.name}</span>
                  </span>
                  {client.verification?.badge === 'LIVE GENERATION VERIFIED' && (
                    <span className={styles.liveDot} title="Live generation verified" />
                  )}
                </AppLink>
              );
            })}
          </div>
        </div>

        <div className={styles.group}>
          <span className={styles.groupTitle}>Reference</span>
          <AppLink
            href="/docs/api"
            className={styles.navLink}
            aria-current={activePath === '/docs/api' ? 'page' : undefined}
          >
            Interactive API Reference
          </AppLink>
          {referencePages.map((page) => (
            <AppLink
              key={page.frontmatter.path}
              href={page.frontmatter.path}
              className={styles.navLink}
              aria-current={activePath === page.frontmatter.path ? 'page' : undefined}
            >
              {docNavLabel(page)}
            </AppLink>
          ))}
          <a href="/openapi.json" className={styles.externalLink}>
            OpenAPI 3.1 (JSON) ↗
          </a>
          <a href="/docs/llms.txt" className={styles.externalLink}>
            Docs index (/docs/llms.txt) ↗
          </a>
          <a href="/llms-full.txt" className={styles.externalLink}>
            Full corpus (/llms-full.txt) ↗
          </a>
        </div>

        {onThisPage && onThisPage.length > 0 && (
          <nav className={styles.onThisPage} aria-label="On this page">
            <span className={styles.groupTitle}>On this page</span>
            {onThisPage.map(([id, label]) => (
              <a key={id} href={`#${id}`} className={styles.anchorLink}>
                {label}
              </a>
            ))}
          </nav>
        )}
      </aside>
      <div className={styles.main}>{children}</div>
    </div>
  );
}
