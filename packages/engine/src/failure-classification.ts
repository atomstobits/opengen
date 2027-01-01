import { providerFailureError, type JobError } from './execution-telemetry.js';
import {
  SubmissionRejected,
  type SubmissionFailureCategory,
  type SubmissionRejectedOptions,
} from './adapters.js';

export type FailureCategory = 'policy' | 'invalid' | 'technical' | 'unknown';

export type ProviderClassifierKind =
  'minimax' | 'kling' | 'runway' | 'byteplus' | 'google' | 'atlascloud' | 'generic';

export interface ClassifiedProviderFailure {
  failureCategory: FailureCategory;
  providerCode?: string;
  field?: string;
  structuredError: JobError;
  error: string;
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function asNonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function collectSignalStrings(body: JsonObject): {
  codes: string[];
  params: string[];
  messages: string[];
  numericCodes: number[];
} {
  const codes: string[] = [];
  const params: string[] = [];
  const messages: string[] = [];
  const numericCodes: number[] = [];

  const pushCode = (value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      numericCodes.push(value);
      codes.push(String(value));
    } else if (typeof value === 'string' && value.trim()) {
      codes.push(value.trim());
    }
  };
  const pushParam = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) params.push(value.trim());
  };
  const pushMessage = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) messages.push(value.trim());
  };

  const inspectObject = (obj: JsonObject, depth = 0) => {
    pushCode(obj.code);
    pushCode(obj.Code);
    pushCode(obj.error_code);
    pushCode(obj.errorCode);
    pushCode(obj.err_code);
    pushCode(obj.errCode);
    pushCode(obj.failureCode);
    pushCode(obj.failure_code);
    pushCode(obj.error_type);
    pushCode(obj.type);
    pushCode(obj.status);
    pushCode(obj.status_code);
    pushCode(obj.reason);
    pushCode(obj.safety_reason);
    pushCode(obj.safetyReason);
    pushCode(obj.block_reason);
    pushCode(obj.blockReason);
    pushCode(obj.finish_reason);
    pushCode(obj.finishReason);
    pushParam(obj.param);
    pushParam(obj.field);
    pushMessage(obj.message);
    pushMessage(obj.Message);
    pushMessage(obj.msg);
    pushMessage(obj.status_msg);
    pushMessage(obj.status_message);
    pushMessage(obj.statusMessage);
    pushMessage(obj.task_status_msg);
    pushMessage(obj.error_message);
    pushMessage(obj.errorMessage);
    pushMessage(obj.error_msg);
    pushMessage(obj.errorMsg);
    pushMessage(obj.err_msg);
    pushMessage(obj.errMsg);
    pushMessage(obj.failure);
    pushMessage(obj.failure_reason);
    pushMessage(obj.failure_message);
    pushMessage(obj.failureMessage);
    pushMessage(obj.fail_reason);
    pushMessage(obj.fail_msg);
    pushMessage(obj.moderation_reason);
    if (Array.isArray(obj.moderation_reasons)) {
      for (const reason of obj.moderation_reasons.slice(0, 10)) {
        pushCode(reason);
      }
    }
    if (typeof obj.error === 'string') {
      pushMessage(obj.error);
    } else if (
      depth < 2 &&
      obj.error &&
      typeof obj.error === 'object' &&
      !Array.isArray(obj.error)
    ) {
      inspectObject(obj.error as JsonObject, depth + 1);
    }
    if (depth < 2 && obj.Error && typeof obj.Error === 'object' && !Array.isArray(obj.Error)) {
      inspectObject(obj.Error as JsonObject, depth + 1);
    }
    if (typeof obj.detail === 'string') {
      pushMessage(obj.detail);
    } else if (depth < 2 && Array.isArray(obj.detail)) {
      for (const item of obj.detail.slice(0, 10)) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          inspectObject(item as JsonObject, depth + 1);
        } else if (typeof item === 'string') {
          pushMessage(item);
        }
      }
    } else if (
      depth < 2 &&
      obj.detail &&
      typeof obj.detail === 'object' &&
      !Array.isArray(obj.detail)
    ) {
      inspectObject(obj.detail as JsonObject, depth + 1);
    }
    if (typeof obj.details === 'string') {
      pushMessage(obj.details);
    } else if (depth < 2 && Array.isArray(obj.details)) {
      for (const item of obj.details.slice(0, 10)) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          inspectObject(item as JsonObject, depth + 1);
        } else if (typeof item === 'string') {
          pushMessage(item);
        }
      }
    } else if (
      depth < 2 &&
      obj.details &&
      typeof obj.details === 'object' &&
      !Array.isArray(obj.details)
    ) {
      inspectObject(obj.details as JsonObject, depth + 1);
    }
    if (Array.isArray(obj.loc)) {
      for (const segment of obj.loc) {
        if (typeof segment === 'string' && segment !== 'body' && segment !== 'input') {
          params.push(segment);
        }
      }
    }
  };

  inspectObject(body, 0);

  for (const nestedKey of [
    'base_resp',
    'output',
    'task',
    'data',
    'result',
    'promptFeedback',
    'prompt_feedback',
    'ResponseMetadata',
  ] as const) {
    const nested = body[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      inspectObject(nested as JsonObject, 1);
    }
  }

  if (Array.isArray(body.errors)) {
    for (const item of body.errors.slice(0, 10)) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        inspectObject(item as JsonObject, 1);
      } else if (typeof item === 'string') {
        pushMessage(item);
      }
    }
  }
  if (Array.isArray(body.candidates)) {
    for (const rawCandidate of body.candidates.slice(0, 10)) {
      if (!rawCandidate || typeof rawCandidate !== 'object' || Array.isArray(rawCandidate))
        continue;
      const candidate = rawCandidate as JsonObject;
      pushCode(candidate.finishReason);
      pushCode(candidate.finish_reason);
      const ratings = Array.isArray(candidate.safetyRatings)
        ? candidate.safetyRatings
        : Array.isArray(candidate.safety_ratings)
          ? candidate.safety_ratings
          : null;
      if (ratings) {
        for (const rating of ratings.slice(0, 10)) {
          if (rating && typeof rating === 'object' && !Array.isArray(rating)) {
            if ((rating as JsonObject).blocked === true) {
              pushCode('safety');
            }
          }
        }
      }
    }
  }
  if (Array.isArray(body.steps)) {
    for (const rawStep of body.steps.slice(0, 20)) {
      if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) continue;
      const step = rawStep as JsonObject;
      const stepType = typeof step.type === 'string' ? step.type.trim().toLowerCase() : '';
      // Never inspect user input or thought prose so prompt text cannot skew classification.
      if (stepType === 'user_input' || stepType === 'thought') continue;
      if (stepType === 'error') {
        inspectObject(step);
      } else {
        pushCode(step.code);
        pushCode(step.error_code);
        pushCode(step.errorCode);
        pushCode(step.reason);
        pushCode(step.block_reason);
        pushCode(step.blockReason);
        pushCode(step.finish_reason);
        pushCode(step.finishReason);
        const stepStatus = typeof step.status === 'string' ? step.status.trim().toLowerCase() : '';
        if (
          stepStatus &&
          stepStatus !== 'completed' &&
          stepStatus !== 'in_progress' &&
          stepStatus !== 'ok'
        ) {
          pushCode(step.status);
        }
      }
      if (step.error && typeof step.error === 'object' && !Array.isArray(step.error)) {
        inspectObject(step.error as JsonObject);
      } else if (typeof step.error === 'string') {
        pushMessage(step.error);
      }
      const safetyRatings = Array.isArray(step.safety_ratings)
        ? step.safety_ratings
        : Array.isArray(step.safetyRatings)
          ? step.safetyRatings
          : null;
      if (safetyRatings) {
        for (const rating of safetyRatings.slice(0, 10)) {
          if (rating && typeof rating === 'object' && !Array.isArray(rating)) {
            if ((rating as JsonObject).blocked === true) {
              pushCode('safety');
            }
          }
        }
      }
    }
  }

  return { codes, params, messages, numericCodes };
}

function isAmbiguousContentMediaParam(rawParam: string): boolean {
  const normalized = rawParam
    .trim()
    .toLowerCase()
    .replace(/^input\./, '');
  return /^content(?:\[\d+\])?\.(?:image_url|video_url|audio_url)(?:\.url)?$/.test(normalized);
}

function mapParamToField(rawParam: string): string | undefined {
  const normalized = rawParam
    .trim()
    .toLowerCase()
    .replace(/^input\./, '')
    .replace(/\[\d+\](?:\.(?:url|asset))?$/, '')
    .replace(/\.(?:url|asset)$/, '');
  if (!normalized) return undefined;
  if (normalized === 'prompt' || normalized === 'text' || normalized === 'prompttext') {
    return 'input.prompt';
  }
  if (normalized === 'negative_prompt' || normalized === 'negativeprompt') {
    return 'input.negativePrompt';
  }
  if (normalized === 'resolution' || normalized === 'image_size' || normalized === 'area') {
    return 'input.resolution';
  }
  if (normalized === 'size' || normalized === 'width' || normalized === 'height') {
    return 'input.size';
  }
  if (normalized === 'duration' || normalized === 'seconds') return 'input.duration';
  if (normalized === 'aspect_ratio' || normalized === 'aspectratio' || normalized === 'ratio') {
    return 'input.aspectRatio';
  }
  if (normalized === 'n' || normalized === 'num_images' || normalized === 'count') {
    return 'input.count';
  }
  if (normalized === 'seed') return 'input.seed';
  if (normalized === 'audio' || normalized === 'generate_audio') return 'input.audio';
  if (
    normalized === 'first_frame' ||
    normalized === 'first_frame_url' ||
    normalized === 'firstframe' ||
    normalized === 'promptimage' ||
    normalized === 'image' ||
    normalized === 'image_url'
  ) {
    return 'input.firstFrame';
  }
  if (
    normalized === 'last_frame' ||
    normalized === 'last_frame_url' ||
    normalized === 'last_frame_image' ||
    normalized === 'end_image_url' ||
    normalized === 'lastframe'
  ) {
    return 'input.lastFrame';
  }
  if (
    normalized === 'references' ||
    normalized === 'image_urls' ||
    normalized === 'video_urls' ||
    normalized === 'images' ||
    normalized === 'image_input' ||
    normalized === 'reference_image' ||
    normalized === 'reference_image_url' ||
    normalized === 'reference_images' ||
    normalized === 'reference_image_urls' ||
    normalized === 'reference_video' ||
    normalized === 'reference_video_url' ||
    normalized === 'reference_videos' ||
    normalized === 'reference_video_urls' ||
    normalized === 'reference_audio_url' ||
    normalized === 'reference_audios' ||
    normalized === 'reference_audio_urls' ||
    normalized === 'audio_urls'
  ) {
    return 'input.references';
  }
  if (
    normalized === 'source_video' ||
    normalized === 'sourcevideo' ||
    normalized === 'previous_video' ||
    normalized === 'video_url' ||
    normalized === 'video' ||
    normalized === 'start_video'
  ) {
    return 'input.sourceVideo';
  }
  if (
    normalized === 'source_mesh' ||
    normalized === 'sourcemesh' ||
    normalized === 'model_url' ||
    normalized === 'mesh_url' ||
    normalized === 'mesh' ||
    normalized === 'glb' ||
    normalized === 'gltf'
  ) {
    return 'input.sourceMesh';
  }
  if (
    normalized === 'face_count' ||
    normalized === 'facecount' ||
    normalized === 'face_limit' ||
    normalized === 'target_polycount' ||
    normalized === 'decimation_target'
  ) {
    return 'input.faceCount';
  }
  if (normalized === 'topology') return 'input.topology';
  if (normalized === 'geometry_quality' || normalized === 'geometry_resolution') {
    return 'input.geometryQuality';
  }
  if (
    normalized === 'texture_resolution' ||
    normalized === 'texture_quality' ||
    normalized === 'texture_size'
  ) {
    return 'input.textureResolution';
  }
  if (normalized === 'pose' || normalized === 'pose_mode' || normalized === 'tapose') {
    return 'input.pose';
  }
  if (normalized === 'voice' || normalized === 'voice_id' || normalized === 'speaker') {
    return 'input.voice';
  }
  if (
    normalized === 'source_audio' ||
    normalized === 'sourceaudio' ||
    normalized === 'reference_audio' ||
    normalized === 'target_audio'
  ) {
    return 'input.sourceAudio';
  }
  if (normalized === 'mask' || normalized === 'mask_url') return 'input.mask';
  if (
    normalized === 'output_format' ||
    normalized === 'outputformat' ||
    normalized === 'audio_format' ||
    normalized === 'format' ||
    normalized === 'response_format'
  ) {
    return 'input.outputFormat';
  }
  if (normalized === 'watermark') return 'input.watermark';
  if (normalized === 'draft' || normalized === 'draft_id') return 'input.draft';
  if (normalized === 'speed' || normalized === 'rate' || normalized === 'speech_rate') {
    return 'input.speed';
  }
  if (normalized === 'background' || normalized === 'transparent_background') {
    return 'input.background';
  }
  if (normalized === 'quality') return 'input.quality';
  if (
    normalized === 'system_prompt' ||
    normalized === 'systemprompt' ||
    normalized === 'system_instruction' ||
    normalized === 'voice_instruction'
  ) {
    return 'input.systemPrompt';
  }
  return undefined;
}

const REAL_HUMAN_FACE_RE =
  /(?:real[_\s-]?person|real[_\s-]?human|realistic[_\s-]?human|human[_\s-]?face|photorealistic[_\s-]?(?:person|face|human)|person[_\s-]?generation|face[_\s-]?not[_\s-]?supported|realpersonnotsupported)/i;

const OUTPUT_MODERATION_RE =
  /(?:output[_\s-]?(?:video|image|audio|content)?[_\s-]?(?:sensitive|moderated|blocked|filtered)|safety\.output|content[_\s-]?moderated|nsfw[_\s-]?output|has_nsfw_concepts)/i;

const POLICY_CODE_RE =
  /(?:content_policy|policy_violation|security_policy|platform_security|user_blocked|moderation|safety|nsfw|sensitive_?content|sensitivecontent|datainspection|contentinspection|content_?filter|prohibited_content|blocklist|recitation|\bspii\b|jailbreak|flagged|harmful|risk_control|image_safety|audit_failed|guardrail|content_blocked|prompt_blocked|output_blocked|privacy_?information|\be005\b)/i;

const EMBEDDED_POLICY_CODE_RE =
  /(?:content_policy|policy_violation|security_policy|platform_security|user_blocked|sensitive_?content|sensitivecontent|datainspection|contentinspection|prohibited_content|image_safety|audit_failed|risk_control|content_blocked|prompt_blocked|output_blocked|privacy_?information|\be005\b)/i;

const POLICY_MESSAGE_RE =
  /(?:content\s*policy|policy\s*violation|platform\s+(?:security|safety|content)\s+policy|security\s*policy|\bsafety\s+(?:system|checker|filter|policy|violation|guidelines?)|nsfw|moderated|\bmoderation\s+(?:system|filter|check|policy|failed|blocked|rejected)|sensitive\s*(?:content|information|text|image|video|audio)|violat(?:es|ed|ing)\s+(?:our\s+|the\s+|platform\s+)?(?:[\w-]+\s+){0,2}(?:polic(?:y|ies)|guidelines?|terms\s+of\s+(?:service|use))|prohibited\s*content|risk\s*control|data\s*inspection\s*failed|content\s*(?:filter(?:ing)?|moderation|guidelines?|blocked|check(?:er)?\s*failed)|(?:usage|community|acceptable\s+use|ethical)\s*(?:polic(?:y|ies)|guidelines?)|blocked\s*(?:by|due\s+to|for|under)\s*(?:safety|moderation|policy|security|content|prohibited|this\s+model\s+provider)|failed\s+(?:content|safety|moderation|security|risk)\s+(?:check|inspection|review|audit|verification|control)|flagged\s+as\s+(?:sensitive|nsfw|unsafe|inappropriate|harmful|explicit)|(?:inappropriate|unsafe|harmful|restricted|disallowed)\s*content|copyright(?:ed)?\s+(?:content|material|character|image|video|audio|restrictions?)|intellectual\s+property|celebrity\s+likeness|public\s+figure|guardrail)/i;

const RATE_LIMIT_CODE_RE =
  /(?:rate[_\s-]?limit|too[_\s-]?many[_\s-]?requests|throttl|resource[_\s-]?exhausted|(?:qps|rpm|tpm|rpd|concurrency|concurrent)[_\s-]?limit|request[_\s-]?rate[_\s-]?limit|requests?[_\s-]?per[_\s-]?(?:second|minute|hour|day))/i;

const QUOTA_CODE_RE =
  /(?:insufficient[_\s-]?(?:quota|balance|credits?|funds)|not[_\s-]?enough[_\s-]?(?:credits?|balance|quota|funds)|balance[_\s-]?(?:not[_\s-]?enough|insufficient|exhausted|depleted)|exceeded[_\s-]?(?:your\s+)?(?:current\s+)?quota|account[_\s-]?overdue|billing[_\s-]?hard[_\s-]?limit|quota[_\s-]?exceeded|out[_\s-]?of[_\s-]?credits|payment[_\s-]?required|arrearage|spending[_\s-]?limit)/i;

const AUTH_CODE_RE =
  /(?:authentication|unauthorized|unauthenticated|invalid[_\s-]?api[_\s-]?key|invalid[_\s-]?token|permission[_\s-]?denied|access[_\s-]?denied|forbidden)/i;

const OVERLOADED_CODE_RE =
  /(?:service[_\s-]?unavailable|overloaded|model[_\s-]?overloaded|capacity|temporarily[_\s-]?unavailable|server[_\s-]?busy|system[_\s-]?busy|unavailable|bad[_\s-]?gateway|gateway[_\s-]?timeout|modelunavailable|downstream[_\s-]?service[_\s-]?unavailable|\be004\b)/i;

const TIMEOUT_CODE_RE = /(?:timeout|timed[_\s-]?out|deadline[_\s-]?exceeded|tasktimeout)/i;

const INTERNAL_CODE_RE =
  /(?:internal[_\s-]?(?:error|service|server)|system[_\s-]?error|server[_\s-]?error|cuda|out[_\s-]?of[_\s-]?memory|\boom\b|backend[_\s-]?error|unexpected[_\s-]?error|downstream[_\s-]?(?:service[_\s-]?)?error|upstream[_\s-]?(?:service[_\s-]?)?error|worker[_\s-]?(?:error|crash|died|failed)|aborted|data_loss|failed[_\s-]?to[_\s-]?start|crashed|\be003\b)/i;

const GENERIC_INTERNAL_FALLBACK_RE =
  /(?:generation[_\s-]?failed|inference[_\s-]?(?:error|failed)|service[_\s-]?error)/i;

const MEDIA_DOWNLOAD_RE =
  /(?:download[_\s-]?failed|fetch[_\s-]?failed|asset[_\s-]?(?:download|fetch)|url[_\s-]?(?:invalid|unreachable|download|fetch|access)|failed\s+to\s+(?:download|fetch|load|open|read)\s+(?:the\s+)?(?:image|video|audio|media|file|url|asset)|could\s+not\s+(?:download|fetch)|unable\s+to\s+(?:download|fetch)|unreachable\s+url)/i;

const MEDIA_DIMENSIONS_RE =
  /(?:dimension|pixel|resolution\s+(?:of|too)\s+(?:small|large|high|low)|(?:image|video|frame)[_\s-]?(?:size|width|height)[_\s-]?(?:error|invalid|out|too)|(?:image|video|frame)\s+(?:width|height)\s+(?:should|must|cannot|is|too)|(?:short(?:er)?|long(?:er)?)\s+side|width\s*(?:and|or|\/)\s*height|aspect[_\s-]?ratio\s+of\s+(?:the\s+)?(?:(?:input|source|reference|uploaded|first|last|start|end)\s+)?(?:input|image|video|frame|media|asset)|(?:input|source|reference|uploaded|first|last|start|end)[_\s-]+(?:image|video|frame|media|asset)[_\s-]+aspect[_\s-]?ratio|(?:received|input|source|reference|uploaded|first|last|start|end)\s+(?:the\s+)?(?:image|video|frame|media|asset)\s+with\s+(?:an?\s+)?aspect[_\s-]?ratio|(?:image|video)\s+too\s+(?:small|large)|frame\s+size)/i;

const ASPECT_RATIO_RANGE_RE =
  /(?:expected\s+(?:the\s+)?aspect[_\s-]?ratio\s+to\s+be\s+between|aspect[_\s-]?ratio\s+(?:must|should|needs?\s+to)\s+be\s+(?:between|in\s+(?:the\s+)?(?:range|interval)|within|from)\s+[\[(]?\d+(?:\.\d+)?)/i;

const INPUT_MEDIA_ASPECT_CONTEXT_RE =
  /(?:(?:input|source|reference|uploaded|received|downloading|downloaded|first|last|start|end)\s+(?:the\s+)?(?:image|video|frame|media|asset)|\b(?:image|frame|reference)[_\s-]+aspect[_\s-]?ratio\b)/i;

const MEDIA_DURATION_RE =
  /(?:(?:input|source|reference|audio|video)\s+duration|audio\s+(?:too\s+)?(?:short|long)|video\s+(?:too\s+)?(?:short|long)|clip\s+(?:too\s+)?(?:short|long))/i;

const MEDIA_FILE_TOO_LARGE_RE =
  /(?:file[_\s-]?size|too\s+large|exceeds?\s+(?:the\s+)?(?:max(?:imum)?\s+)?(?:file\s+)?size|payload\s+too\s+large|entity\s+too\s+large)/i;

const MEDIA_FORMAT_RE =
  /(?:unsupported[_\s-]?(?:media|file|image|video|audio|output)?[_\s-]?(?:type|format|codec)|invalid[_\s-]?(?:file|image|video|audio|format|mime)|corrupt(?:ed)?\s+(?:image|video|audio|file)|decode\s+(?:image|video|audio)\s+failed)/i;

const MESH_INVALID_RE =
  /(?:(?:invalid|unsupported|corrupt(?:ed)?|malformed|empty|non-?humanoid|unriggable)\s+(?:3d\s+(?:mesh|model|geometry|skeleton)|mesh|glb|gltf|skeleton)|(?:glb|gltf)\s+(?:file\s+)?(?:is\s+)?(?:invalid|unsupported|corrupt(?:ed)?|malformed|empty|parse\s+error|decode\s+error)|(?:failed|unable|cannot|could\s+not)\s+to\s+(?:rig|load\s+(?:the\s+)?(?:3d\s+(?:mesh|model)|mesh|glb|gltf))|rig(?:ging)?\s+(?:failed|error|not\s+supported|requires|only\s+supports)|(?:requires|must\s+be|expected)\s+(?:a\s+)?(?:humanoid|biped)\s+(?:mesh|3d\s+model|character|3d)|non-?manifold|polycount|face[_\s-]?count|topology\s+(?:error|invalid|unsupported))/i;

const PROMPT_TOO_LONG_RE =
  /(?:prompt[_\s-]?(?:too[_\s-]?long|exceeds|length|limit)|text[_\s-]?(?:too[_\s-]?long|exceeds|length|limit)|max(?:imum)?\s+(?:prompt|text|character|token)\s*(?:length|limit))/i;

const ASPECT_RATIO_RE = /(?:aspect[_\s-]?ratio|invalid[_\s-]?ratio|unsupported[_\s-]?ratio)/i;
const RESOLUTION_RE = /(?:unsupported[_\s-]?resolution|invalid[_\s-]?resolution|\bresolution\b)/i;
const DURATION_RE = /(?:unsupported[_\s-]?duration|invalid[_\s-]?duration|\bduration\b)/i;
const VOICE_RE =
  /(?:voice[_\s-]?(?:id|not[_\s-]?found|invalid|unsupported)|unsupported[_\s-]?voice|invalid[_\s-]?speaker|speaker[_\s-]?not[_\s-]?found)/i;

const INVALID_CODE_RE =
  /(?:invalid[_\s-]?(?:request|parameter|argument|input|value|url|file|image|video|audio)|bad[_\s-]?request|validation[_\s-]?error|unprocessable|missing[_\s-]?(?:required|parameter|field)|input_preprocessing|out_of_range|failed_precondition|\be006\b)/i;

const MEDIA_INPUT_FIELDS = new Set([
  'input.firstFrame',
  'input.lastFrame',
  'input.references',
  'input.sourceVideo',
]);

function hasInputMediaAspectContext(
  combined: string,
  field: string | undefined,
  hasMediaParam: boolean,
): boolean {
  if (hasMediaParam || (field && MEDIA_INPUT_FIELDS.has(field))) return true;
  if (/\boutput\b/i.test(combined)) return false;
  return INPUT_MEDIA_ASPECT_CONTEXT_RE.test(combined);
}

function classifyInvalidDetails(
  combined: string,
  field: string | undefined,
  httpStatus?: number,
  hasMediaParam = false,
): { providerCode: string; field?: string } {
  if (httpStatus === 413 || MEDIA_FILE_TOO_LARGE_RE.test(combined)) {
    return { providerCode: 'media_file_too_large', ...(field ? { field } : {}) };
  }
  if (
    MEDIA_DIMENSIONS_RE.test(combined) ||
    (ASPECT_RATIO_RANGE_RE.test(combined) &&
      hasInputMediaAspectContext(combined, field, hasMediaParam))
  ) {
    const mediaField = field && field !== 'input.aspectRatio' ? field : undefined;
    return {
      providerCode: 'media_dimensions_out_of_range',
      ...(mediaField ? { field: mediaField } : {}),
    };
  }
  if (MEDIA_DURATION_RE.test(combined)) {
    return { providerCode: 'media_duration_out_of_range', ...(field ? { field } : {}) };
  }
  if (MEDIA_DOWNLOAD_RE.test(combined)) {
    return { providerCode: 'media_download_failed', ...(field ? { field } : {}) };
  }
  if (httpStatus === 415 || MEDIA_FORMAT_RE.test(combined)) {
    return {
      providerCode: 'unsupported_media_format',
      ...(field ? { field } : {}),
    };
  }
  if (field === 'input.sourceMesh' || MESH_INVALID_RE.test(combined)) {
    return { providerCode: 'mesh_invalid', field: field ?? 'input.sourceMesh' };
  }
  if (PROMPT_TOO_LONG_RE.test(combined)) {
    return { providerCode: 'prompt_too_long', field: field ?? 'input.prompt' };
  }
  if (field === 'input.voice' || VOICE_RE.test(combined)) {
    return { providerCode: 'unsupported_voice', field: field ?? 'input.voice' };
  }
  if (
    (hasMediaParam || (field && MEDIA_INPUT_FIELDS.has(field))) &&
    ASPECT_RATIO_RE.test(combined)
  ) {
    return { providerCode: 'media_dimensions_out_of_range', ...(field ? { field } : {}) };
  }
  if (field === 'input.aspectRatio' || ASPECT_RATIO_RE.test(combined)) {
    return { providerCode: 'unsupported_aspect_ratio', field: field ?? 'input.aspectRatio' };
  }
  if (field === 'input.duration' || DURATION_RE.test(combined)) {
    return { providerCode: 'unsupported_duration', field: field ?? 'input.duration' };
  }
  if (field === 'input.resolution' || RESOLUTION_RE.test(combined)) {
    return { providerCode: 'unsupported_resolution', field: field ?? 'input.resolution' };
  }
  return { providerCode: 'invalid_request', ...(field ? { field } : {}) };
}

function buildClassified(
  failureCategory: FailureCategory,
  providerCode?: string,
  field?: string,
): ClassifiedProviderFailure {
  const structuredError = providerFailureError(failureCategory, providerCode, field);
  return {
    failureCategory,
    ...(structuredError.providerCode ? { providerCode: structuredError.providerCode } : {}),
    ...(structuredError.field ? { field: structuredError.field } : {}),
    structuredError,
    error: structuredError.message,
  };
}

/**
 * Classifies an upstream provider error body strictly into closed-set categories,
 * allowlisted semantic providerCodes, and canonical fields. NEVER echoes raw provider text.
 */
export function classifyProviderErrorBody(
  body: Record<string, unknown>,
  options: {
    httpStatus?: number;
    provider?: ProviderClassifierKind;
    defaultField?: string;
  } = {},
): ClassifiedProviderFailure {
  const { codes, params, messages, numericCodes } = collectSignalStrings(body);
  const codeText = codes.join(' ');
  const messageText = messages.join(' ');
  const combined = `${codeText} ${messageText}`.trim();
  const parsedField = params.map(mapParamToField).find((value): value is string => Boolean(value));
  const field = parsedField;
  const invalidDefaultField = parsedField ?? options.defaultField;
  const hasMediaParam = params.some(isAmbiguousContentMediaParam);

  // Provider-specific numeric codes checked before generic regexes.
  if (options.provider === 'atlascloud') {
    for (const num of numericCodes) {
      if (num === 1012000 || num === 1039) {
        return buildClassified('policy', 'content_policy_violation', field);
      }
      if (num === 1013004) {
        return buildClassified('technical', 'provider_rate_limited');
      }
    }
  }

  // ElevenLabs sends this with HTTP 403, but the key works: another voice does too.
  if (codes.includes('voice_access_denied'))
    return buildClassified('invalid', 'unsupported_voice', 'input.voice');

  // TaskTypeMismatch and TaskTypeConstraint: the messages name a ratio or a duration, but the
  // prompt is what asks for another task.
  if (
    options.provider === 'byteplus' &&
    codes.some((code) => /^InvalidParameter\.TaskType/i.test(code))
  )
    return buildClassified('invalid', 'task_type_mismatch', 'input.prompt');

  if (options.provider === 'minimax') {
    for (const num of numericCodes) {
      if (num === 1026 || num === 1027) {
        return buildClassified(
          'policy',
          num === 1027 ? 'output_moderated' : 'content_policy_violation',
          field,
        );
      }
      if (num === 1002 || num === 1039 || num === 1041 || num === 2045) {
        return buildClassified('technical', 'provider_rate_limited');
      }
      if (num === 1042) {
        return buildClassified('invalid', 'invalid_request', field ?? 'input.prompt');
      }
      if (num === 1008 || num === 2056) {
        return buildClassified('technical', 'insufficient_quota');
      }
      if (num === 1004 || num === 2049) {
        return buildClassified('technical', 'authentication_error');
      }
      if (num === 1000 || num === 1001 || num === 1024 || num === 1033) {
        return buildClassified('technical', num === 1001 ? 'timeout' : 'internal_error');
      }
      if (num === 2054) {
        return buildClassified('invalid', 'unsupported_voice', 'input.voice');
      }
      if (num === 2037 || num === 2038 || num === 2048) {
        return buildClassified('invalid', 'prompt_too_long', 'input.prompt');
      }
      if (num === 2013 || num === 2014) {
        const details = classifyInvalidDetails(combined, invalidDefaultField, options.httpStatus);
        return buildClassified('invalid', details.providerCode, details.field);
      }
    }
  }

  if (options.provider === 'kling') {
    for (const num of numericCodes) {
      if (num === 1301) return buildClassified('policy', 'content_policy_violation', field);
      if (num === 1302 || num === 1303 || num === 1304) {
        return buildClassified('technical', 'provider_rate_limited');
      }
      if (num === 1102) return buildClassified('technical', 'insufficient_quota');
      if (
        num === 1000 ||
        num === 1001 ||
        num === 1002 ||
        num === 1003 ||
        num === 1004 ||
        num === 1100 ||
        num === 1101
      ) {
        return buildClassified('technical', 'authentication_error');
      }
      if (num === 1200 || num === 1201 || num === 1202 || num === 1203) {
        const details = classifyInvalidDetails(combined, invalidDefaultField, options.httpStatus);
        return buildClassified('invalid', details.providerCode, details.field);
      }
      if (num >= 5000 && num < 6000) {
        return buildClassified('technical', 'internal_error');
      }
    }
  }

  // HTTP status signals for auth / payment / rate limit.
  if (options.httpStatus === 401) {
    return buildClassified('technical', 'authentication_error');
  }
  if (options.httpStatus === 402) {
    return buildClassified('technical', 'insufficient_quota');
  }
  if (options.httpStatus === 429) {
    if (QUOTA_CODE_RE.test(combined)) {
      return buildClassified('technical', 'insufficient_quota');
    }
    return buildClassified('technical', 'provider_rate_limited');
  }

  // Policy / safety / moderation checks (checked before generic invalid checks because
  // providers frequently wrap safety blocks in HTTP 400 / InvalidParameter responses).
  if (REAL_HUMAN_FACE_RE.test(combined)) {
    return buildClassified('policy', 'real_human_face_restricted', field);
  }
  if (OUTPUT_MODERATION_RE.test(combined)) {
    return buildClassified('policy', 'output_moderated', field);
  }
  if (
    POLICY_CODE_RE.test(codeText) ||
    EMBEDDED_POLICY_CODE_RE.test(combined) ||
    POLICY_MESSAGE_RE.test(messageText)
  ) {
    return buildClassified('policy', 'content_policy_violation', field);
  }

  // Quota and rate-limit signals are checked BEFORE HTTP 403 because providers like Alibaba
  // (Arrearage), BytePlus (AccountOverdueError), and Runway/ElevenLabs return HTTP 403 for
  // billing/quota exhaustion, which must trigger Core #128 supply cooldown and failover.
  if (QUOTA_CODE_RE.test(combined)) {
    return buildClassified('technical', 'insufficient_quota');
  }
  if (RATE_LIMIT_CODE_RE.test(combined)) {
    return buildClassified('technical', 'provider_rate_limited');
  }
  if (options.httpStatus === 403) {
    return buildClassified('technical', 'authentication_error');
  }

  // Technical / auth / availability / timeout checks.
  if (
    AUTH_CODE_RE.test(codeText) ||
    (options.httpStatus === undefined && AUTH_CODE_RE.test(combined))
  ) {
    return buildClassified('technical', 'authentication_error');
  }
  if (TIMEOUT_CODE_RE.test(combined)) {
    return buildClassified('technical', 'timeout');
  }
  if (OVERLOADED_CODE_RE.test(combined)) {
    return buildClassified('technical', 'provider_overloaded');
  }
  if (INTERNAL_CODE_RE.test(combined)) {
    return buildClassified('technical', 'internal_error');
  }

  // Runway structured failureCode prefixes (e.g. INTERNAL.BAD_OUTPUT.CODE01, ASSET_*).
  if (options.provider === 'runway') {
    for (const rawCode of codes) {
      const upper = rawCode.trim().toUpperCase();
      if (upper === 'INTERNAL' || upper.startsWith('INTERNAL.')) {
        return buildClassified('technical', 'internal_error');
      }
      if (upper.startsWith('ASSET_')) {
        return buildClassified('invalid', 'media_download_failed', field);
      }
    }
  }

  // Google Interactions API bare gRPC status codes (e.g. INTERNAL, CANCELLED) that omit
  // "_ERROR" suffixes or carry generic messages. Check specific gRPC error codes before
  // generic CANCELLED so a top-level status="cancelled" never shadows a concrete error.code.
  if (options.provider === 'google') {
    const upperCodes = new Set(codes.map((rawCode) => rawCode.trim().toUpperCase()));
    if (upperCodes.has('INTERNAL') || upperCodes.has('ABORTED') || upperCodes.has('DATA_LOSS')) {
      return buildClassified('technical', 'internal_error');
    }
    if (upperCodes.has('DEADLINE_EXCEEDED')) {
      return buildClassified('technical', 'timeout');
    }
    if (upperCodes.has('UNAVAILABLE')) {
      return buildClassified('technical', 'provider_overloaded');
    }
    if (upperCodes.has('RESOURCE_EXHAUSTED')) {
      if (QUOTA_CODE_RE.test(combined)) {
        return buildClassified('technical', 'insufficient_quota');
      }
      return buildClassified('technical', 'provider_rate_limited');
    }
    if (
      upperCodes.has('INVALID_ARGUMENT') ||
      upperCodes.has('FAILED_PRECONDITION') ||
      upperCodes.has('OUT_OF_RANGE') ||
      upperCodes.has('NOT_FOUND')
    ) {
      const details = classifyInvalidDetails(
        combined,
        invalidDefaultField,
        options.httpStatus,
        hasMediaParam,
      );
      return buildClassified('invalid', details.providerCode, details.field);
    }
    if (upperCodes.has('CANCELLED')) {
      return buildClassified('technical', 'cancelled');
    }
  }

  // Invalid input checks (specific signals or HTTP 400/404/413/415/422).
  if (
    INVALID_CODE_RE.test(combined) ||
    MEDIA_DOWNLOAD_RE.test(combined) ||
    MEDIA_DIMENSIONS_RE.test(combined) ||
    MEDIA_DURATION_RE.test(combined) ||
    MEDIA_FILE_TOO_LARGE_RE.test(combined) ||
    MEDIA_FORMAT_RE.test(combined) ||
    MESH_INVALID_RE.test(combined) ||
    PROMPT_TOO_LONG_RE.test(combined) ||
    VOICE_RE.test(combined) ||
    ASPECT_RATIO_RE.test(combined) ||
    DURATION_RE.test(combined) ||
    RESOLUTION_RE.test(combined) ||
    parsedField !== undefined ||
    hasMediaParam ||
    (options.httpStatus !== undefined &&
      options.httpStatus >= 400 &&
      options.httpStatus < 500 &&
      options.httpStatus !== 408)
  ) {
    const details = classifyInvalidDetails(
      combined,
      invalidDefaultField,
      options.httpStatus,
      hasMediaParam,
    );
    return buildClassified('invalid', details.providerCode, details.field);
  }

  if (GENERIC_INTERNAL_FALLBACK_RE.test(combined)) {
    return buildClassified('technical', 'internal_error');
  }

  if (options.httpStatus === 503) {
    return buildClassified('technical', 'provider_overloaded');
  }
  if (options.httpStatus === 504) {
    return buildClassified('technical', 'timeout');
  }
  if (options.httpStatus !== undefined && options.httpStatus >= 500) {
    return buildClassified('technical', 'internal_error');
  }

  return buildClassified('unknown');
}

/**
 * Classifies an HTTP 4xx submission rejection (excluding 408) into a SubmissionRejected
 * carrying closed-set telemetry metadata and verifiedZeroBill: true.
 */
export function classifyHttpRejection(
  provider: string,
  status: number,
  body: Record<string, unknown>,
  options: {
    providerKind?: ProviderClassifierKind;
  } = {},
): SubmissionRejected {
  const classified = classifyProviderErrorBody(body, {
    httpStatus: status,
    provider: options.providerKind,
  });
  const failureCategory: SubmissionFailureCategory =
    classified.failureCategory === 'unknown' ? 'invalid' : classified.failureCategory;
  return new SubmissionRejected(`${provider} rejected submission (HTTP ${status}).`, {
    failureCategory,
    ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
    ...(classified.field ? { field: classified.field } : {}),
    verifiedZeroBill: true,
  });
}

/**
 * Safely reads a bounded JSON/text error body from a rejected HTTP 4xx response without
 * hanging on unclosed binary/custom streams or overriding SubmissionRejected on cancel failure.
 */
export async function readBoundedErrorBody(
  response: Response,
  maxBytes = 65_536,
  timeoutMs = 2_000,
): Promise<Record<string, unknown>> {
  const contentType = response.headers.get('content-type')?.toLowerCase().trim() ?? '';
  const isReadableErrorType =
    contentType === '' ||
    contentType.includes('json') ||
    contentType.startsWith('text/') ||
    contentType.includes('xml');
  if (!response.body || typeof response.body.getReader !== 'function' || !isReadableErrorType) {
    try {
      await response.body?.cancel?.();
    } catch {
      // Ignore cancel errors on unreadable or mock streams.
    }
    return {};
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const readAll = (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          length += value.byteLength;
          if (length > maxBytes) break;
          chunks.push(value);
        }
      }
    })();
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([readAll, timeout]);
  } catch {
    return {};
  } finally {
    if (timer) clearTimeout(timer);
    await reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors when stream already errored/cancelled.
    }
  }
  if (length === 0 || length > maxBytes) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return asObject(parsed);
  } catch {
    return { message: text.slice(0, 512) };
  }
}

/**
 * Maps an adapter's own static preflight issue string into a classified verified-zero-bill
 * SubmissionRejected. Preflight strings are internal static literals, never user/provider text.
 */
export function preflightRejected(issue: string): SubmissionRejected {
  const lower = issue.toLowerCase();
  let providerCode = 'invalid_request';
  let field: string | undefined;

  if (
    /(?:input|source|reference|uploaded|first|last)[_\s-]+(?:image|video|frame|media|asset)[_\s-]+aspect[_\s-]?ratio|aspect[_\s-]?ratio\s+of\s+(?:the\s+)?(?:(?:input|source|reference|first|last)\s+)?(?:image|video|frame|media|asset)/.test(
      lower,
    )
  ) {
    providerCode = 'media_dimensions_out_of_range';
    if (/\bfirstframe\b|\bfirst frame\b|\bfirst-frame\b/.test(lower)) {
      field = 'input.firstFrame';
    } else if (/\blastframe\b|\blast frame\b/.test(lower)) {
      field = 'input.lastFrame';
    } else {
      field = 'input.references';
    }
  } else if (/\baspect\s*ratio\b|\bratio\b/.test(lower)) {
    providerCode = 'unsupported_aspect_ratio';
    field = 'input.aspectRatio';
  } else if (/\bresolution\b|\boutput size\b/.test(lower)) {
    providerCode = 'unsupported_resolution';
    field = 'input.resolution';
  } else if (/\bduration\b|\bseconds\b/.test(lower)) {
    providerCode = 'unsupported_duration';
    field = 'input.duration';
  } else if (/\bvoice\b|\bspeaker\b/.test(lower)) {
    providerCode = 'unsupported_voice';
    field = 'input.voice';
  } else if (/\bdimensions?\b|\bpixels?\b/.test(lower)) {
    providerCode = 'media_dimensions_out_of_range';
    field = 'input.size';
  } else if (
    (/\bprompt\b/.test(lower) &&
      (lower.includes('exceeds') ||
        lower.includes('limit') ||
        lower.includes('characters') ||
        lower.includes('at most'))) ||
    ((lower.includes('accepts at most') || lower.includes('must satisfy')) &&
      lower.includes('characters'))
  ) {
    providerCode = 'prompt_too_long';
    field = 'input.prompt';
  } else if (
    /\boutputformat\b|\bformat\b|\bmp3\b|\bwav\b|\bpng\b|\bjpeg\b|\bwebp\b|\bmp4\b/.test(lower)
  ) {
    providerCode = 'unsupported_media_format';
    field = 'input.outputFormat';
  } else if (/\bsourcemesh\b|\bsource mesh\b|\b\.glb\b|\brigging\b/.test(lower)) {
    providerCode = 'mesh_invalid';
    field = 'input.sourceMesh';
  } else if (/\bmask\b/.test(lower)) {
    field = 'input.mask';
  } else if (/\bdraft\b/.test(lower)) {
    field = 'input.draft';
  } else if (/\bwatermark\b/.test(lower)) {
    field = 'input.watermark';
  } else if (/\bsourcevideo\b|\bsource video\b/.test(lower)) {
    field = 'input.sourceVideo';
  } else if (/\bfirstframe\b|\bfirst frame\b|\bfirst-frame\b/.test(lower)) {
    field = 'input.firstFrame';
  } else if (/\blastframe\b|\blast frame\b/.test(lower)) {
    field = 'input.lastFrame';
  } else if (/\breferences?\b|\bmedia\b/.test(lower)) {
    field = 'input.references';
  } else if (/\bprompt\b|\btext\b/.test(lower)) {
    field = 'input.prompt';
  } else if (/\bcount\b|\bone (?:video|image|output) per\b/.test(lower)) {
    field = 'input.count';
  } else if (/\bseed\b/.test(lower)) {
    field = 'input.seed';
  } else if (/\baudio\b/.test(lower)) {
    field = 'input.audio';
  } else if (/\bspeed\b/.test(lower)) {
    field = 'input.speed';
  } else if (/\bbackground\b|\btransparent\b/.test(lower)) {
    field = 'input.background';
  } else if (/\bquality\b/.test(lower)) {
    field = 'input.quality';
  } else if (/\boperation\b/.test(lower)) {
    field = 'operation';
  }

  return new SubmissionRejected(issue, {
    failureCategory: 'invalid',
    providerCode,
    ...(field ? { field } : {}),
    verifiedZeroBill: true,
  });
}

export function credentialsRejected(message: string): SubmissionRejected {
  return new SubmissionRejected(message, {
    failureCategory: 'technical',
    providerCode: 'authentication_error',
    verifiedZeroBill: true,
  });
}

export function configurationRejected(
  message: string,
  options: Omit<SubmissionRejectedOptions, 'failureCategory' | 'verifiedZeroBill'> = {},
): SubmissionRejected {
  return new SubmissionRejected(message, {
    ...options,
    failureCategory: 'technical',
    verifiedZeroBill: true,
  });
}

/**
 * Conservative usage check: returns true if `usage` is malformed or any listed billable field
 * is present, non-null, and non-zero.
 */
export function hasNonZeroUsage(usage: unknown, fields: readonly string[]): boolean {
  if (usage === undefined || usage === null) return false;
  if (typeof usage !== 'object' || Array.isArray(usage)) return true;
  const obj = usage as JsonObject;
  for (const field of fields) {
    const value = obj[field];
    if (value !== undefined && value !== null && value !== 0 && value !== '0') {
      return true;
    }
  }
  return false;
}

/**
 * Strict explicit-zero usage check: returns true ONLY when `usage` is a plain object containing
 * at least one listed billable field explicitly equal to `0` or `'0'`, and no listed billable
 * field is non-zero or malformed. Absent, empty, or malformed `usage` stays fail-closed (`false`).
 */
export function hasExplicitZeroUsage(usage: unknown, fields: readonly string[]): boolean {
  if (usage === undefined || usage === null || typeof usage !== 'object' || Array.isArray(usage)) {
    return false;
  }
  const obj = usage as JsonObject;
  let sawExplicitZero = false;
  for (const field of fields) {
    const value = obj[field];
    if (value === undefined || value === null) continue;
    if (value === 0 || value === '0') {
      sawExplicitZero = true;
    } else {
      return false;
    }
  }
  return sawExplicitZero;
}

/**
 * Conservative array-container check: returns true if `value` is present (not null/undefined)
 * and either malformed (non-array) or a non-empty array.
 */
export function hasNonEmptyOrMalformedArray(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (!Array.isArray(value)) return true;
  return value.length > 0;
}

/**
 * Conservative output-field check: returns true if `obj` is present and not a plain object,
 * or if `obj[key]` is present and not null/undefined/empty-string.
 */
export function hasNonEmptyStringField(obj: unknown, key: string): boolean {
  if (obj === undefined || obj === null) return false;
  if (typeof obj !== 'object' || Array.isArray(obj)) return true;
  const value = (obj as JsonObject)[key];
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}
