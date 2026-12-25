import type { Operation, Route, Source } from './index';
import type { GenerationArguments, GenerationIssue, GenerationRequest } from './generation-types';
import { alibabaInputRules } from './route-input-rules/alibaba';
import { atlascloudInputRules } from './route-input-rules/atlascloud';
import { byteplusInputRules } from './route-input-rules/byteplus';
import { elevenlabsInputRules } from './route-input-rules/elevenlabs';
import { falInputRules } from './route-input-rules/fal';
import { googleInputRules } from './route-input-rules/google';
import { klingInputRules } from './route-input-rules/kling';
import { minimaxInputRules } from './route-input-rules/minimax';
import { openaiInputRules } from './route-input-rules/openai';
import { pikaInputRules } from './route-input-rules/pika';
import { replicateInputRules } from './route-input-rules/replicate';
import { runwayInputRules } from './route-input-rules/runway';
import { xaiInputRules } from './route-input-rules/xai';

/**
 * What one supplier accepts for a model, where that is less than the model's own schema allows.
 * The gateway checks it before a hold and before the supplier is called, so routing can pick a
 * supplier that takes the request, or the reply can say what to change.
 *
 * Add a rule only for a limit that the supplier publishes at `source`.
 */
export interface RouteInputRule {
  modelIds: readonly string[];
  /** Every operation when left out. */
  operations?: readonly Operation[];
  /** Every deployment of the supplier when left out. */
  deploymentIds?: readonly string[];
  source: Source;
  prompt?: {
    required?: boolean;
    min?: number;
    max?: number;
    /** The lower limit for a prompt with letters outside the Latin alphabet. */
    maxNonEnglish?: number;
  };
  negativePromptMax?: number;
  shotPromptMax?: number;
  seed?: { min: number; max: number };
  references?: {
    total?: number;
    image?: number;
    video?: number;
    audio?: number;
    document?: number;
    /** False when audio needs an image or a video beside it. */
    audioAlone?: false;
  };
  /** Pictures in one element, the first of which is the front view. */
  elementImages?: { min: number; max: number };
  /** Fields of an element that the supplier has no place for. */
  refuseInElement?: readonly ('voice' | 'description')[];
  /** Accepted voice names, and the form of an ID such as a cloned voice. */
  voices?: { names: readonly string[]; pattern?: RegExp; hint?: string };
  /** Arguments that would be ignored, each with what happens instead. */
  refuse?: Partial<Record<keyof GenerationArguments, string>>;
  /** Anything the fields above cannot say. */
  check?(args: GenerationArguments, request: GenerationRequest): GenerationIssue | undefined;
}

type Adapter = NonNullable<Route['adapter']>;

export const routeInputRules: Partial<Record<Adapter, readonly RouteInputRule[]>> = {
  alibaba: alibabaInputRules,
  atlascloud: atlascloudInputRules,
  byteplus: byteplusInputRules,
  elevenlabs: elevenlabsInputRules,
  fal: falInputRules,
  google: googleInputRules,
  kling: klingInputRules,
  minimax: minimaxInputRules,
  openai: openaiInputRules,
  pika: pikaInputRules,
  replicate: replicateInputRules,
  runway: runwayInputRules,
  xai: xaiInputRules,
};

export const supplierNames: Record<Adapter, string> = {
  alibaba: 'Alibaba Cloud',
  atlascloud: 'Atlas Cloud',
  bfl: 'Black Forest Labs',
  byteplus: 'BytePlus',
  elevenlabs: 'ElevenLabs',
  fal: 'fal',
  google: 'Google',
  kling: 'Kling AI',
  meta: 'Meta',
  minimax: 'MiniMax',
  openai: 'OpenAI',
  opengen: 'OpenGen',
  pika: 'Pika',
  replicate: 'Replicate',
  runway: 'Runway',
  xai: 'xAI',
};

const count = (value: number) => value.toLocaleString('en-US');
/** Suppliers count characters, where `length` counts an emoji as two. */
const characters = (text: string) => [...text].length;
const otherAlphabet = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

export function ruleIssues(
  supplier: string,
  rule: RouteInputRule,
  request: GenerationRequest,
): GenerationIssue[] {
  const args = request.input;
  const issues: GenerationIssue[] = [];
  const add = (
    code: GenerationIssue['code'],
    field: string,
    message: string,
    more: Pick<GenerationIssue, 'limit' | 'received'> = {},
  ) => issues.push({ code, field: `input.${field}`, message, ...more });

  const prompt = args.prompt ?? '';
  // A draft already has its prompt.
  if (rule.prompt && !args.draftJobId) {
    const { required, min = 0, max = Infinity, maxNonEnglish } = rule.prompt;
    const limit = maxNonEnglish && otherAlphabet.test(prompt) ? Math.min(max, maxNonEnglish) : max;
    const received = characters(prompt);
    if (!prompt.trim()) {
      if (required)
        add(
          'required_argument',
          'prompt',
          `${supplier} needs a prompt for ${request.operation} with this model.`,
        );
    } else if (received < min)
      add(
        'invalid_value',
        'prompt',
        `${supplier} needs a prompt of at least ${count(min)} characters.`,
        { limit: min, received },
      );
    else if (received > limit)
      add(
        'invalid_value',
        'prompt',
        `${supplier} takes prompts of up to ${count(limit)} characters for this model${
          limit === max ? '' : ' when they are not in English'
        }. This one has ${count(received)}.`,
        { limit, received },
      );
  }

  const negative = characters(args.negativePrompt ?? '');
  if (rule.negativePromptMax !== undefined && negative > rule.negativePromptMax)
    add(
      'invalid_value',
      'negativePrompt',
      `${supplier} takes negative prompts of up to ${count(rule.negativePromptMax)} characters.`,
      { limit: rule.negativePromptMax, received: negative },
    );

  for (const [index, shot] of (args.shots ?? []).entries()) {
    const received = characters(shot.prompt);
    if (rule.shotPromptMax !== undefined && received > rule.shotPromptMax)
      add(
        'invalid_value',
        `shots[${index}].prompt`,
        `${supplier} takes up to ${count(rule.shotPromptMax)} characters for each shot.`,
        { limit: rule.shotPromptMax, received },
      );
  }

  if (
    rule.seed &&
    args.seed !== undefined &&
    (args.seed < rule.seed.min || args.seed > rule.seed.max)
  )
    add(
      'invalid_value',
      'seed',
      `${supplier} takes a seed from ${count(rule.seed.min)} to ${count(rule.seed.max)}. Leave seed out for a random one.`,
      { limit: `${rule.seed.min}..${rule.seed.max}`, received: args.seed },
    );

  const references = args.references ?? [];
  if (rule.references && references.length) {
    const { total, audioAlone, ...byType } = rule.references;
    if (total !== undefined && references.length > total)
      add(
        'too_many_references',
        'references',
        `${supplier} takes at most ${total} references in total for this model.`,
        { limit: total, received: references.length },
      );
    for (const [type, limit] of Object.entries(byType)) {
      const received = references.filter((reference) => reference.type === type).length;
      if (limit !== undefined && received > limit)
        add(
          'too_many_references',
          'references',
          limit
            ? `${supplier} takes at most ${limit} ${type} reference${limit === 1 ? '' : 's'} here.`
            : `${supplier} takes no ${type} references here.`,
          { limit, received },
        );
    }
    if (audioAlone === false && references.every(({ type }) => type === 'audio'))
      add(
        'incompatible_combination',
        'references',
        `${supplier} takes audio references only together with an image or a video.`,
      );
  }

  for (const [index, element] of (args.elements ?? []).entries()) {
    const pictures = element.images?.length ?? 0;
    const range = rule.elementImages;
    if (range && pictures && (pictures < range.min || pictures > range.max))
      add(
        'invalid_value',
        `elements[${index}].images`,
        `${supplier} needs ${range.min} to ${range.max} pictures of each element, the front view first.${
          pictures < range.min
            ? ' Add more views, or send a single picture in input.references instead.'
            : ''
        }`,
        { limit: `${range.min}..${range.max}`, received: pictures },
      );
    for (const field of rule.refuseInElement ?? [])
      if (element[field] !== undefined)
        add(
          'unsupported_argument',
          `elements[${index}].${field}`,
          `${supplier} has no ${field} for an element of this model. Leave it out, or choose another route.`,
        );
  }

  if (
    rule.voices &&
    args.voice !== undefined &&
    !rule.voices.names.includes(args.voice) &&
    !rule.voices.pattern?.test(args.voice)
  ) {
    const { names, hint } = rule.voices;
    const some = names.slice(0, 12).join(', ');
    add(
      'invalid_value',
      'voice',
      `${supplier} does not have this voice for this model. ${
        names.length > 12 ? `Some that it has: ${some}` : `It has: ${some}`
      }.${hint ? ` ${hint}` : ''}`,
      { received: args.voice },
    );
  }

  for (const [field, message] of Object.entries(rule.refuse ?? {}))
    if (args[field as keyof GenerationArguments] !== undefined)
      add('unsupported_argument', field, message);

  const other = rule.check?.(args, request);
  if (other) issues.push(other);
  return issues;
}

/** Why the supplier behind this route would refuse the request, or not do all of it. */
export function routeInputRuleIssues(request: GenerationRequest, route: Route): GenerationIssue[] {
  if (!route.adapter) return [];
  const supplier = supplierNames[route.adapter];
  return (routeInputRules[route.adapter] ?? [])
    .filter(
      (rule) =>
        rule.modelIds.includes(request.modelId) &&
        (!rule.operations || rule.operations.includes(request.operation)) &&
        (!rule.deploymentIds || rule.deploymentIds.includes(route.deploymentId)),
    )
    .flatMap((rule) => ruleIssues(supplier, rule, request));
}
