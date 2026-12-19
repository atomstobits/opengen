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
              ...(step.text ? { text: step.text } : {}),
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
