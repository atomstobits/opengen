import {
  type GenerationArguments,
  type Operation,
  type ReferenceType,
  type Route,
  type Source,
} from '@media-router/contracts';
import { supplierNames } from '@media-router/contracts/generation';
import { alibabaMediaRules } from './input-media-rules/alibaba.js';
import { atlascloudMediaRules } from './input-media-rules/atlascloud.js';
import { byteplusMediaRules } from './input-media-rules/byteplus.js';
import { elevenlabsMediaRules } from './input-media-rules/elevenlabs.js';
import { falMediaRules } from './input-media-rules/fal.js';
import { googleMediaRules } from './input-media-rules/google.js';
import { klingMediaRules } from './input-media-rules/kling.js';
import { minimaxMediaRules } from './input-media-rules/minimax.js';
import { openaiMediaRules } from './input-media-rules/openai.js';
import { opengenMediaRules } from './input-media-rules/opengen.js';
import { pikaMediaRules } from './input-media-rules/pika.js';
import { replicateMediaRules } from './input-media-rules/replicate.js';
import { runwayMediaRules } from './input-media-rules/runway.js';
import { xaiMediaRules } from './input-media-rules/xai.js';
import type { InputManifestEntry } from './owned-assets.js';
import { megabyte } from './units.js';

export type MeasuredInput = Omit<InputManifestEntry, 'assetKey' | 'sha256'>;

export interface MediaLimits {
  mediaTypes?: readonly string[];
  maxBytes?: number;
  /** Pixels, for the shorter and the longer side. */
  minSide?: number;
  maxSide?: number;
  minPixels?: number;
  maxPixels?: number;
  /** The least and the most width for one unit of height. */
  ratio?: readonly [number, number];
  /** Seconds in each file, and in all files of this type that the rule is about. */
  minSeconds?: number;
  maxSeconds?: number;
  totalSeconds?: number;
}

/** The first part of an input path, such as `references` in `references[0].asset`. */
export type InputField =
  | 'firstFrame'
  | 'lastFrame'
  | 'references'
  | 'sourceVideo'
  | 'elements'
  | 'keyframes'
  | 'mask'
  | 'targetAudio';

/** The files that one supplier accepts. Add only limits that it publishes at `source`. */
export interface InputMediaRule {
  modelIds: readonly string[];
  operations?: readonly Operation[];
  deploymentIds?: readonly string[];
  /** Every input when left out. */
  paths?: readonly InputField[];
  source: Source;
  image?: MediaLimits;
  video?: MediaLimits;
  audio?: MediaLimits;
  /**
   * Anything the limits cannot say, such as a shape that depends on the request. Here too
   * durationSeconds is the playing time.
   */
  check?(manifest: readonly MeasuredInput[], args: GenerationArguments): MediaRuleIssue | undefined;
}

export type MediaRuleViolationKind =
  'format' | 'file_size' | 'dimensions' | 'aspect_ratio' | 'duration' | 'total_duration' | 'other';

export interface MediaRuleIssue {
  path: string;
  message: string;
}

export interface DetailedMediaRuleIssue extends MediaRuleIssue {
  mediaKind?: ReferenceType;
  rule?: MediaRuleViolationKind;
  acceptedFormats?: string[];
}

type Adapter = NonNullable<Route['adapter']>;

export const inputMediaRules: Partial<Record<Adapter, readonly InputMediaRule[]>> = {
  alibaba: alibabaMediaRules,
  atlascloud: atlascloudMediaRules,
  byteplus: byteplusMediaRules,
  elevenlabs: elevenlabsMediaRules,
  fal: falMediaRules,
  google: googleMediaRules,
  kling: klingMediaRules,
  minimax: minimaxMediaRules,
  openai: openaiMediaRules,
  opengen: opengenMediaRules,
  pika: pikaMediaRules,
  replicate: replicateMediaRules,
  runway: runwayMediaRules,
  xai: xaiMediaRules,
};

/**
 * A difference below this is forgiven. Encoders and cutters often add some frames, so a 15-second
 * clip can measure 15.17. For Seedance, fal gives 1.8 to 30.2 seconds where others say 2 to 30. An
 * MP3 also gets a few frames of silence, which are longer at low sample rates.
 * https://fal.ai/models/bytedance/seedance-2.5/reference-to-video/llms.txt
 */
const secondsOfGrace = (type: ReferenceType) => (type === 'audio' ? 0.3 : 0.2);

const plural: Partial<Record<ReferenceType, string>> = {
  image: 'images',
  video: 'videos',
  audio: 'audio files',
};
const formatNames: Record<string, string> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/webp': 'WebP',
  'image/gif': 'GIF',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
  'video/webm': 'WebM',
  'audio/mpeg': 'MP3',
  'audio/wav': 'WAV',
  'audio/x-wav': 'WAV',
  'audio/ogg': 'OGG',
  'audio/flac': 'FLAC',
  'audio/mp4': 'M4A',
  'audio/webm': 'WebM audio',
};
const formatName = (mediaType: string) => formatNames[mediaType] ?? mediaType;
const listed = (values: readonly string[]) =>
  [...new Set(values)].join(', ').replace(/, ([^,]*)$/, ' or $1');
const number = (value: number) =>
  value.toLocaleString('en-US', { maximumFractionDigits: value < 10 ? 2 : 1 });
const known = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

interface FileIssueDetail {
  expected: string;
  actual: string;
  rule: MediaRuleViolationKind;
  acceptedFormats?: string[];
}

/** What is wrong with one file: what the supplier takes, and what this file has. */
function fileIssue(limits: MediaLimits, file: MeasuredInput): FileIssueDetail | undefined {
  const { mediaTypes, maxBytes, minSide, maxSide, minPixels, maxPixels, ratio } = limits;
  if (mediaTypes && !mediaTypes.includes(file.mediaType)) {
    const acceptedFormats = [...new Set(mediaTypes.map(formatName))];
    return {
      expected: `as ${listed(acceptedFormats)}`,
      actual: `is ${formatName(file.mediaType)}`,
      rule: 'format',
      acceptedFormats,
    };
  }
  if (maxBytes !== undefined && file.byteLength > maxBytes)
    return {
      expected: `up to ${number(maxBytes / megabyte)} MB`,
      actual: `has ${number(file.byteLength / megabyte)} MB`,
      rule: 'file_size',
    };
  if (known(file.width) && known(file.height)) {
    const { width, height } = file;
    const actual = `is ${width}x${height}`;
    if (minSide !== undefined && Math.min(width, height) < minSide)
      return {
        expected: `with sides of at least ${number(minSide)} pixels`,
        actual,
        rule: 'dimensions',
      };
    if (maxSide !== undefined && Math.max(width, height) > maxSide)
      return {
        expected: `with sides of at most ${number(maxSide)} pixels`,
        actual,
        rule: 'dimensions',
      };
    if (minPixels !== undefined && width * height < minPixels)
      return {
        expected: `of at least ${number(minPixels)} pixels, width times height`,
        actual,
        rule: 'dimensions',
      };
    if (maxPixels !== undefined && width * height > maxPixels)
      return {
        expected: `of at most ${number(maxPixels)} pixels, width times height`,
        actual,
        rule: 'dimensions',
      };
    if (ratio && (width < ratio[0] * height || width > ratio[1] * height))
      return {
        expected: `that are ${number(ratio[0])} to ${number(ratio[1])} times as wide as they are high`,
        actual,
        rule: 'aspect_ratio',
      };
  }
  if (known(file.durationSeconds)) {
    const seconds = file.durationSeconds;
    const grace = secondsOfGrace(file.type);
    const actual = `has ${number(seconds)} seconds`;
    if (limits.minSeconds !== undefined && seconds <= limits.minSeconds - grace)
      return {
        expected: `of at least ${number(limits.minSeconds)} seconds`,
        actual,
        rule: 'duration',
      };
    if (limits.maxSeconds !== undefined && seconds >= limits.maxSeconds + grace)
      return {
        expected: `of at most ${number(limits.maxSeconds)} seconds`,
        actual,
        rule: 'duration',
      };
  }
  return undefined;
}

function inferRuleFromMessage(message: string): MediaRuleViolationKind {
  const lower = message.toLowerCase();
  if (/\b(?:transparent|transparency|alpha|png|jpeg|webp|mp4|mov|webm|mp3|wav)\b/.test(lower))
    return 'format';
  if (/\bmb\b/.test(lower) || lower.includes('file size')) return 'file_size';
  if (/\bseconds\b/.test(lower)) return lower.includes('in total') ? 'total_duration' : 'duration';
  if (
    lower.includes('aspectratio') ||
    lower.includes('shape of') ||
    lower.includes('wide as they are high')
  )
    return 'aspect_ratio';
  if (/\b\d{1,6}x\d{1,6}\b/.test(lower) || /\b(?:pixels|dimensions)\b/.test(lower))
    return 'dimensions';
  return 'other';
}

/** Files that could not be measured pass, because the supplier may well accept them. */
function detailedMediaRuleIssue(
  supplier: string,
  rule: InputMediaRule,
  manifest: readonly MeasuredInput[],
): DetailedMediaRuleIssue | null {
  for (const type of ['image', 'video', 'audio'] as const) {
    const limits = rule[type];
    if (!limits) continue;
    const files = manifest.filter(
      (file) =>
        file.type === type &&
        (!rule.paths || rule.paths.includes(file.path.split(/[[.]/, 1)[0] as InputField)),
    );
    for (const file of files) {
      const issue = fileIssue(limits, file);
      if (issue)
        return {
          path: file.path,
          mediaKind: type,
          rule: issue.rule,
          ...(issue.acceptedFormats ? { acceptedFormats: issue.acceptedFormats } : {}),
          message: `${supplier} takes ${plural[type]} ${issue.expected}. input.${file.path} ${issue.actual}.`,
        };
    }
    const total = files.reduce((sum, file) => sum + (file.durationSeconds ?? 0), 0);
    if (
      limits.totalSeconds !== undefined &&
      total > limits.totalSeconds + secondsOfGrace(type) * files.length
    )
      return {
        path: files[0]!.path,
        mediaKind: type,
        rule: 'total_duration',
        message: `${supplier} takes at most ${number(limits.totalSeconds)} seconds of ${
          type === 'audio' ? 'audio' : 'video'
        } in total. These files have ${number(total)} seconds in total.`,
      };
  }
  return null;
}

export function mediaRuleIssue(
  supplier: string,
  rule: InputMediaRule,
  manifest: readonly MeasuredInput[],
): MediaRuleIssue | null {
  const issue = detailedMediaRuleIssue(supplier, rule, manifest);
  return issue ? { path: issue.path, message: issue.message } : null;
}

/** Structured refusal metadata for API and MCP recovery guidance. */
export function detailedInputMediaIssue(
  route: Route,
  operation: Operation,
  manifest: readonly MeasuredInput[],
  args: GenerationArguments = {},
): DetailedMediaRuleIssue | null {
  if (!route.adapter || !manifest.length) return null;
  // Limits are about what plays. The longer length, with hidden frames, is only for money.
  const files = manifest.map((file) =>
    known(file.playingSeconds) ? { ...file, durationSeconds: file.playingSeconds } : file,
  );
  for (const rule of inputMediaRules[route.adapter] ?? []) {
    if (
      !rule.modelIds.includes(route.modelId) ||
      (rule.operations && !rule.operations.includes(operation)) ||
      (rule.deploymentIds && !rule.deploymentIds.includes(route.deploymentId))
    )
      continue;
    const issue: DetailedMediaRuleIssue | null | undefined =
      detailedMediaRuleIssue(supplierNames[route.adapter], rule, files) ??
      rule.check?.(files, args);
    if (issue) {
      const matchedFile = files.find((file) => file.path === issue.path);
      return {
        ...issue,
        ...(issue.mediaKind ? {} : matchedFile?.type ? { mediaKind: matchedFile.type } : {}),
        rule: issue.rule ?? inferRuleFromMessage(issue.message),
      };
    }
  }
  return null;
}

/** Why the supplier behind this route would refuse these files. */
export function inputMediaIssue(
  route: Route,
  operation: Operation,
  manifest: readonly MeasuredInput[],
  args: GenerationArguments = {},
): MediaRuleIssue | null {
  const issue = detailedInputMediaIssue(route, operation, manifest, args);
  return issue ? { path: issue.path, message: issue.message } : null;
}
