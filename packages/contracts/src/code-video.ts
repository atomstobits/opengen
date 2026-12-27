import { z } from 'zod';
import {
  CODE_VIDEO_MAX_IMAGES,
  CODE_VIDEO_MAX_SCRIPT_CHARS,
  CODE_VIDEO_MAX_SECONDS,
} from './code-video-options';

export * from './code-video-options';

/**
 * The HTTP contract between OpenGen and a code-to-video service.
 *
 * The service writes a Blender script with a language model (or takes a finished one), runs it in a
 * sandbox and returns the video. OpenGen starts a run once, keeps its ID, polls it, and turns the
 * reported usage into a price. Anyone who hosts OpenGen can point it at a service of their own.
 *
 *   POST {base}/v1/runs             start a run, or return the one that has this ID
 *   GET  {base}/v1/runs/{id}        current state
 *   POST {base}/v1/runs/{id}/cancel stop it
 */
const count = z.number().int().nonnegative().max(1_000_000_000);

export const codeVideoRunRequestSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{7,63}$/),
  /** Stable, meaningless name of the customer, for fair queueing and limits against abuse. */
  account: z.string().regex(/^[a-f0-9]{16,64}$/),
  /** Null when the customer's own script is rendered as it is. */
  model: z
    .strictObject({ provider: z.enum(['anthropic', 'openai']), id: z.string().min(1).max(80) })
    .nullable(),
  prompt: z.string().min(1).max(20_000).optional(),
  script: z.string().min(1).max(CODE_VIDEO_MAX_SCRIPT_CHARS).optional(),
  /**
   * Only try the script, without a model and without GPU time. The run ends with pictures and notes
   * instead of a video, and its usage stays zero.
   */
  check: z.literal(true).optional(),
  images: z.array(z.strictObject({ url: z.url().max(4096) })).max(CODE_VIDEO_MAX_IMAGES),
  video: z.strictObject({
    width: z.number().int().min(64).max(3840),
    height: z.number().int().min(64).max(3840),
    fps: z.number().int().min(1).max(60),
    seconds: z.number().int().min(1).max(CODE_VIDEO_MAX_SECONDS),
  }),
  limits: z.strictObject({
    inputTokens: count,
    outputTokens: count,
    renderSeconds: z.number().int().min(10).max(3000),
  }),
});
export type CodeVideoRunRequest = z.infer<typeof codeVideoRunRequestSchema>;

export const codeVideoUsageSchema = z.object({
  /** Input tokens at the full price: neither read from nor written to the provider's cache. */
  inputTokens: count,
  cacheReadTokens: count,
  cacheWriteTokens: count,
  outputTokens: count,
  /** Measured outside the script's reach, from Blender's start to the finished video file. */
  renderSeconds: z.number().nonnegative().max(100_000),
});
export type CodeVideoUsage = z.infer<typeof codeVideoUsageSchema>;

export const CODE_VIDEO_STAGES = [
  'waiting',
  'writing',
  'checking',
  'reviewing',
  'rendering',
] as const;
export type CodeVideoStage = (typeof CODE_VIDEO_STAGES)[number];

export const codeVideoRunSchema = z.object({
  id: z.string(),
  status: z.enum(['running', 'succeeded', 'failed', 'cancelled']),
  stage: z.enum(CODE_VIDEO_STAGES),
  /** Frames rendered so far, while rendering. */
  frames: z.object({ done: count, total: count }).nullable(),
  /** Scripts written so far, the first one included. */
  attempts: count,
  usage: codeVideoUsageSchema,
  /**
   * Who a failure belongs to. `script`: the scene never produced a video, or the model declined.
   * `service`: a machine or a provider broke, so nothing is charged.
   */
  fault: z.enum(['script', 'service']).nullable(),
  error: z
    .object({
      code: z.string().max(60),
      message: z.string().max(4000),
      detail: z.string().max(8000),
    })
    .nullable(),
  outputs: z
    .array(
      z.object({
        /** `sheet`: all pictures of a check in one image. */
        kind: z.enum(['video', 'script', 'scene', 'still', 'sheet']),
        url: z.url().max(4096),
        mediaType: z.string().max(100),
        bytes: count,
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .max(12),
  /** What a check saw. Its stills come in the order of `stillFrames`, then of `motionFrames`. */
  look: z
    .object({
      stillFrames: z.array(count).max(8),
      /** Neighbouring frames from the moment where most changes. */
      motionFrames: z.array(count).max(4),
      notes: z.array(z.string().max(400)).max(20),
    })
    .nullish(),
});
export type CodeVideoRun = z.infer<typeof codeVideoRunSchema>;
