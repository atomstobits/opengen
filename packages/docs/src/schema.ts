import type { GenerateInput, Model, Operation } from '@media-router/contracts';

export const DOC_SECTIONS = ['getting-started', 'concepts', 'guides', 'reference'] as const;
export type DocSection = (typeof DOC_SECTIONS)[number];

export const DOC_SCHEMA_TYPES = ['TechArticle', 'HowTo', 'FAQPage'] as const;
export type DocSchemaType = (typeof DOC_SCHEMA_TYPES)[number];

export const DOC_TOPICS = [
  'quickstart',
  'models',
  'generation',
  'pricing',
  'assets',
  'webhooks',
  'recovery',
  'analytics',
  'privacy',
  'mcp-cli',
] as const;
export type McpDocTopic = (typeof DOC_TOPICS)[number];
export type DocTopic = McpDocTopic;

export interface DocFrontmatter {
  slug: string;
  path: string;
  section: DocSection;
  order: number;
  title: string;
  h1: string;
  description: string;
  summary: string;
  agentPrompt: string;
  keywords: readonly string[];
  schemaType: DocSchemaType;
  reviewedAt: string;
  mcpTopic: McpDocTopic;
  mcpTopics?: readonly McpDocTopic[];
  supportedOperation?: Operation;
}

export interface DocHeading {
  id: string;
  level: 2 | 3;
  text: string;
}

export interface CodeTabItem {
  label: string;
  language: string;
  code: string;
}

export type DocCalloutKind = 'note' | 'important' | 'warning' | 'tip';

export type DocBlock =
  | { type: 'heading'; id: string; level: 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: readonly string[] }
  | { type: 'table'; headers: readonly string[]; rows: readonly (readonly string[])[] }
  | { type: 'callout'; kind: DocCalloutKind; title?: string; text: string }
  | { type: 'code'; language: string; code: string; title?: string }
  | { type: 'code-tabs'; tabs: readonly CodeTabItem[] }
  /** A clip from the site's own files, with a still of the same name beside it. */
  | { type: 'video'; src: string; poster: string; alt: string; caption?: string };

export interface FaqItem {
  question: string;
  answer: string;
}

export interface DocPageNavLink {
  path: string;
  title: string;
  h1: string;
}

export interface DocPage {
  frontmatter: DocFrontmatter;
  bodyMarkdown: string;
  headings: readonly DocHeading[];
  blocks: readonly DocBlock[];
  faqItems: readonly FaqItem[];
  prev?: DocPageNavLink;
  next?: DocPageNavLink;
}

export interface DocsSearchItem {
  id: string;
  kind: 'doc' | 'guide' | 'client' | 'api' | 'mcp' | 'model';
  title: string;
  path: string;
  section: string;
  summary: string;
  keywords: readonly string[];
}

export interface SupportedOperationModel {
  modelId: string;
  name: string;
  creator: string;
  modality: Model['modality'];
  seriesPath: string;
  apiDetailPath: string;
  routeCount: number;
  lowestPriceLabel: string;
  openWeights: boolean;
}

export interface DocSearchHit {
  id: string;
  topic: McpDocTopic;
  title: string;
  url: string;
  markdownUrl: string;
  summary: string;
  agentPrompt: string;
  content: string;
  truncated?: boolean;
}

export interface DocSearchResponse {
  query: string;
  topic?: McpDocTopic;
  totalMatches: number;
  docs: DocSearchHit[];
}

export interface ModelConnectDocLink {
  label: string;
  path: string;
  markdownPath: string;
  kind: 'guide' | 'doc' | 'api';
  operation?: Operation;
  description: string;
}

export interface ModelConnectStep {
  number: number;
  title: string;
  summary: string;
  endpoint: string;
  mcpTool?: string;
  docLabel: string;
  docPath: string;
}

export interface ModelConnectGuide {
  modelId: string;
  modelName: string;
  modality: Model['modality'];
  seriesId: string;
  seriesName: string;
  seriesPath: string;
  markdownPath: string;
  operation: Operation;
  operations: readonly Operation[];
  apiDetailPath: string;
  schemaPath: string;
  guidePath: string;
  guideTitle: string;
  requiresAssetUpload: boolean;
  assetPlaceholders: readonly string[];
  assetMediaType?: 'image/png' | 'video/mp4' | 'audio/wav' | 'model/gltf-binary';
  routeCount: number;
  hasActiveRoutes: boolean;
  sampleRequest: GenerateInput;
  agentPrompt: string;
  steps: readonly ModelConnectStep[];
  codeTabs: readonly CodeTabItem[];
  docLinks: readonly ModelConnectDocLink[];
}
