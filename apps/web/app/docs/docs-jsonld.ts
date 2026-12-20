import type { DocBlock } from '@media-router/docs';
import { canonicalUrl } from '../seo';

export interface BreadcrumbItem {
  name: string;
  path: string;
}

export interface HowToStepInput {
  name: string;
  text?: string;
  url?: string;
}

export interface FaqItemInput {
  question: string;
  answer: string;
}

const organizationId = () => `${canonicalUrl('/')}#organization`;
const websiteId = () => `${canonicalUrl('/')}#website`;

export function buildBreadcrumbJsonLd(items: readonly BreadcrumbItem[]): Record<string, unknown> {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: canonicalUrl(item.path),
    })),
  };
}

function stripInlineMarkdownToText(raw: string, origin: string): string {
  return raw
    .replaceAll('{{ORIGIN}}', origin.replace(/\/$/, ''))
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractHowToStepsFromBlocks(
  blocks: readonly DocBlock[],
  pagePath: string,
  origin: string,
): HowToStepInput[] {
  const cleanOrigin = origin.replace(/\/$/, '');
  const steps: HowToStepInput[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block || block.type !== 'heading' || block.level !== 2) continue;
    let text = '';
    for (let j = i + 1; j < blocks.length; j += 1) {
      const next = blocks[j];
      if (!next || (next.type === 'heading' && next.level === 2)) break;
      if (next.type === 'paragraph' || next.type === 'callout') {
        text = stripInlineMarkdownToText(next.text, cleanOrigin);
        if (text) break;
      } else if (next.type === 'list' && next.items.length > 0) {
        text = stripInlineMarkdownToText(next.items[0] ?? '', cleanOrigin);
        if (text) break;
      }
    }
    const trimmedName = stripInlineMarkdownToText(block.text, cleanOrigin) || block.text;
    steps.push({
      name: trimmedName,
      text: text || trimmedName,
      url: `${cleanOrigin}${pagePath}#${block.id}`,
    });
  }
  return steps;
}

export function buildDocPageJsonLd({
  schemaType,
  title,
  h1,
  description,
  path,
  reviewedAt,
  keywords = [],
  breadcrumbs,
  steps = [],
  faqItems = [],
}: {
  schemaType: 'TechArticle' | 'HowTo' | 'FAQPage';
  title: string;
  h1: string;
  description: string;
  path: string;
  reviewedAt?: string;
  keywords?: readonly string[];
  breadcrumbs: readonly BreadcrumbItem[];
  steps?: readonly HowToStepInput[];
  faqItems?: readonly FaqItemInput[];
}): Record<string, unknown> {
  const url = canonicalUrl(path);
  const breadcrumbNode = buildBreadcrumbJsonLd(breadcrumbs);

  let mainNode: Record<string, unknown>;
  if (schemaType === 'FAQPage') {
    mainNode = {
      '@type': 'FAQPage',
      '@id': `${url}#page`,
      name: h1,
      description,
      url,
      ...(reviewedAt ? { dateModified: reviewedAt } : {}),
      isPartOf: { '@id': websiteId() },
      publisher: { '@id': organizationId() },
      mainEntity: faqItems.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
      })),
    };
  } else if (schemaType === 'HowTo') {
    mainNode = {
      '@type': 'HowTo',
      '@id': `${url}#page`,
      name: h1,
      description,
      url,
      ...(reviewedAt ? { dateModified: reviewedAt } : {}),
      ...(keywords.length > 0 ? { keywords: keywords.join(', ') } : {}),
      isPartOf: { '@id': websiteId() },
      publisher: { '@id': organizationId() },
      ...(steps.length > 0
        ? {
            step: steps.map((step, index) => ({
              '@type': 'HowToStep',
              position: index + 1,
              name: step.name,
              text: step.text?.trim() || step.name,
              ...(step.url ? { url: step.url } : {}),
            })),
          }
        : {}),
    };
  } else {
    mainNode = {
      '@type': 'TechArticle',
      '@id': `${url}#page`,
      headline: h1,
      name: title,
      description,
      url,
      mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      image: canonicalUrl('/opengraph-image.png'),
      ...(reviewedAt ? { dateModified: reviewedAt } : {}),
      ...(keywords.length > 0 ? { keywords: keywords.join(', ') } : {}),
      isPartOf: { '@id': websiteId() },
      author: { '@id': organizationId() },
      publisher: { '@id': organizationId() },
    };
  }

  return {
    '@context': 'https://schema.org',
    '@graph': [breadcrumbNode, mainNode],
  };
}

export function buildCollectionPageJsonLd({
  name,
  description,
  path,
  breadcrumbs,
  items,
}: {
  name: string;
  description: string;
  path: string;
  breadcrumbs: readonly BreadcrumbItem[];
  items: readonly { name: string; path: string }[];
}): Record<string, unknown> {
  const url = canonicalUrl(path);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      buildBreadcrumbJsonLd(breadcrumbs),
      {
        '@type': 'CollectionPage',
        '@id': `${url}#page`,
        name,
        description,
        url,
        isPartOf: { '@id': websiteId() },
        publisher: { '@id': organizationId() },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: items.length,
          itemListElement: items.map((item, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: item.name,
            url: canonicalUrl(item.path),
          })),
        },
      },
    ],
  };
}

export function buildStaticEntityPageJsonLd({
  type,
  name,
  description,
  path,
  breadcrumbs,
}: {
  type: 'AboutPage' | 'ContactPage';
  name: string;
  description: string;
  path: string;
  breadcrumbs: readonly BreadcrumbItem[];
}): Record<string, unknown> {
  const url = canonicalUrl(path);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      buildBreadcrumbJsonLd(breadcrumbs),
      {
        '@type': type,
        '@id': `${url}#page`,
        name,
        description,
        url,
        isPartOf: { '@id': websiteId() },
        mainEntity: { '@id': organizationId() },
      },
    ],
  };
}
