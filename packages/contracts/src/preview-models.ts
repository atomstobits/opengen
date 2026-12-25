import type { Operation, Source } from './index';

export type PreviewModelStatus = 'preview';
export type PreviewApiAvailability = 'coming-soon' | 'waitlist' | 'private-beta';

export interface PreviewCapabilitySpec {
  /** Label shown in the observed capability table. */
  label: string;
  /** Verified factual value observed in preview showcase outputs. */
  value: string;
  /** Optional clarifying scope note. */
  note?: string;
}

export interface PreviewShowcaseCategory {
  id: string;
  label: string;
  description: string;
}

export interface PreviewShowcaseCreatorHandle {
  platform: string;
  label: string;
  url?: string;
}

export interface PreviewShowcaseCreator {
  /** Attribution display name (required on external creator showcases). */
  name: string;
  /** True when the showcase comes from an external creator rather than internal model team samples. */
  external: boolean;
  /** Optional social/profile handles shown with attribution. */
  handles?: PreviewShowcaseCreatorHandle[];
}

export interface PreviewShowcaseInputMedia {
  /** Relative path under the preview media base URL. */
  webpPath: string;
  /** Short role label (e.g. 'First frame', 'Reference sheet'). */
  role: string;
  alt: string;
}

export interface PreviewShowcaseVariantMedia {
  label: string;
  resolutionLabel: string;
  videoPath: string;
  posterWebpPath: string;
  width: number;
  height: number;
}

export interface PreviewShowcaseCase {
  slug: string;
  title: string;
  categoryId: string;
  /** Concise editorial summary shown on cards and in Markdown twins. */
  summary: string;
  /** Observed generation workflow (informational only until API launches). */
  operation: Operation;
  /** Exact source prompt when published; null when omitted by creator. */
  prompt: string | null;
  /** Original prompt language when provided. */
  promptLanguage?: 'en' | 'zh' | 'mixed';
  /** Concise verified highlights shown as structured metadata. */
  highlights: string[];
  durationSec: number;
  /** Delivered web preview stream width in pixels. */
  width: number;
  /** Delivered web preview stream height in pixels. */
  height: number;
  aspectRatioLabel: string;
  /** Source preview generation tier label (e.g. '1080p', '480p'), separate from delivered web stream dimensions. */
  resolutionLabel: string;
  fps: number;
  hasAudio: boolean;
  audioNote: string;
  shotCountLabel: string;
  /** Relative paths under the preview media base URL (e.g. previews/kling-4.5/v1/...). */
  videoPath: string;
  posterWebpPath: string;
  posterAvifPath?: string;
  /** Optional lower-resolution draft stream for before/after upgrade inspection. */
  draftVariant?: PreviewShowcaseVariantMedia;
  /** Optional first-frame or reference input images. */
  inputs?: PreviewShowcaseInputMedia[];
  creator: PreviewShowcaseCreator;
}

export interface PreviewModelSeries {
  /** Canonical series-style slug matching /[provider]/[series], e.g. 'kling/kling-4.5'. */
  id: string;
  providerId: string;
  /** @deprecated Mirror of providerId for parity with ModelSeries. */
  companyId: string;
  name: string;
  /** Short status badge shown on catalog cards and hero kicker. */
  badgeLabel: string;
  status: PreviewModelStatus;
  apiAvailability: PreviewApiAvailability;
  modality: 'image' | 'video' | 'audio' | '3d' | 'world';
  /** One-sentence editorial tagline for cards, hero subtitle, and SEO descriptions. */
  tagline: string;
  /** Factual overview shown on the preview page and Markdown twins. */
  description: string;
  /** Explicit API and pricing availability notice. */
  availabilityNote: string;
  /** Optional asset watermark / redistribution notice from the model provider. */
  watermarkNotice?: string;
  /** Informational list of observed generation modes (NOT executable routes yet). */
  observedOperations: Operation[];
  /** Factual specifications observed from preview showcase outputs. */
  observedCapabilities: PreviewCapabilitySpec[];
  /** Default showcase clip loaded into the featured screening stage. */
  featuredCaseSlug: string;
  categories: PreviewShowcaseCategory[];
  showcase: PreviewShowcaseCase[];
  /** Live OpenGen series IDs available to execute immediately today. */
  relatedSeriesIds: string[];
  source: Source;
}
