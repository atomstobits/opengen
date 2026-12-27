import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { reverseVideoSchema } from '@media-router/contracts/generation';
import {
  CODE_VIDEO_MAX_SCRIPT_CHARS,
  CODE_VIDEO_MAX_SECONDS,
  MAX_INSPECT_DURATION_SECONDS,
  MAX_MEDIA_AUDIO_TRACKS,
  MAX_MEDIA_OVERLAYS,
  MAX_MEDIA_RENDER_CLIPS,
  MAX_RENDER_DURATION_SECONDS,
  MEDIA_PREPARE_OPERATIONS,
  MEDIA_RENDER_MODES,
  codeVideoRatios,
  codeVideoResolutions,
  type MediaTaskKind,
} from '@media-router/contracts';
import type { KeyScope, MediaTaskService, Principal } from '@media-router/engine';
import { parsePreferWait } from './job-status.js';

export const mediaAssetRefSchema = z
  .object({
    assetKey: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('Owned workspace asset key (inputs/<workspaceId>/<uuid>.<ext>).'),
    jobId: z
      .uuid()
      .optional()
      .describe('Owned completed generation job UUID (mutually exclusive with assetKey).'),
    outputIndex: z
      .number()
      .int()
      .min(0)
      .max(63)
      .optional()
      .describe('Zero-based output index when referencing jobId (default 0).'),
  })
  .strict();

export const mediaInspectSchema = z
  .object({
    asset: mediaAssetRefSchema,
    includeTranscript: z.boolean().optional(),
    includeBeats: z.boolean().optional(),
    includeContactSheet: z.boolean().optional(),
    maxFrames: z.number().int().min(1).max(24).optional(),
    maxDurationSeconds: z.number().min(1).max(MAX_INSPECT_DURATION_SECONDS).optional(),
  })
  .strict();

export const mediaPrepareClipSchema = z
  .object({
    asset: mediaAssetRefSchema,
    operation: z.enum(MEDIA_PREPARE_OPERATIONS),
    startSeconds: z.number().min(0).optional(),
    endSeconds: z.number().positive().optional(),
    timestampSeconds: z.number().min(0).optional(),
    outputFormat: z.enum(['mp4', 'png', 'jpg', 'wav', 'mp3', 'webm']).optional(),
    registerAsAsset: z.boolean().optional(),
  })
  .strict();

export const mediaRenderClipSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    asset: mediaAssetRefSchema,
    startSeconds: z.number().min(0).optional(),
    trimStartSeconds: z.number().min(0).optional(),
    trimEndSeconds: z.number().positive().optional(),
    durationSeconds: z.number().positive().max(MAX_RENDER_DURATION_SECONDS).optional(),
    volume: z.number().min(0).max(4).optional(),
    fit: z.enum(['cover', 'contain']).optional(),
  })
  .strict();

export const mediaRenderAudioTrackSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    asset: mediaAssetRefSchema,
    startSeconds: z.number().min(0).optional(),
    trimStartSeconds: z.number().min(0).optional(),
    trimEndSeconds: z.number().positive().optional(),
    volume: z.number().min(0).max(4).optional(),
    loop: z.boolean().optional(),
  })
  .strict();

export const mediaRenderOverlaySchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    startSeconds: z.number().min(0),
    endSeconds: z.number().positive(),
    text: z.string().max(1000).optional(),
    svg: z.string().max(32_768).optional(),
    position: z.enum(['top', 'center', 'bottom', 'lower-third']).optional(),
    style: z
      .looseObject({
        color: z.string().max(64).optional(),
        backgroundColor: z.string().max(64).optional(),
        fontFamily: z.string().max(120).optional(),
        fontSize: z.string().max(32).optional(),
        fontWeight: z.string().max(32).optional(),
      })
      .optional()
      .describe('Optional flat CSS style key/value map for overlay rendering.'),
  })
  .strict();

export const mediaRenderSchema = z
  .object({
    reverseVideo: reverseVideoSchema.optional(),
    mode: z.enum(MEDIA_RENDER_MODES),
    width: z.number().int().min(256).max(3840),
    height: z.number().int().min(256).max(3840),
    fps: z.number().int().min(12).max(60).optional(),
    durationSeconds: z.number().min(0.5).max(MAX_RENDER_DURATION_SECONDS),
    clips: z.array(mediaRenderClipSchema).max(MAX_MEDIA_RENDER_CLIPS),
    audioTracks: z.array(mediaRenderAudioTrackSchema).max(MAX_MEDIA_AUDIO_TRACKS).optional(),
    overlays: z.array(mediaRenderOverlaySchema).max(MAX_MEDIA_OVERLAYS).optional(),
    compositionHtml: z
      .string()
      .min(1)
      .max(256 * 1024)
      .optional(),
    registerAsAsset: z.boolean().optional(),
  })
  .strict();

export const mediaDiffSchema = z
  .object({
    referenceAsset: mediaAssetRefSchema,
    candidateAsset: mediaAssetRefSchema,
    maxFrames: z.number().int().min(2).max(16).optional(),
  })
  .strict();

export const mediaCheckScriptSchema = z
  .object({
    script: z
      .string()
      .min(1)
      .max(CODE_VIDEO_MAX_SCRIPT_CHARS)
      .describe(
        'Complete Blender 5.2 Python script (bpy) that builds the scene, its camera and its animation. The scene starts empty. Do not render, save or open files in it.',
      ),
    duration: z
      .number()
      .int()
      .min(1)
      .max(CODE_VIDEO_MAX_SECONDS)
      .optional()
      .describe('Length of the video in whole seconds (default 5).'),
    resolution: z.enum(codeVideoResolutions).optional().describe('Default 1080p.'),
    aspectRatio: z.enum(codeVideoRatios).optional().describe('Default 16:9.'),
  })
  .strict();

export const mediaTaskGetQuerySchema = z
  .object({
    waitMs: z.coerce.number().int().min(0).max(25_000).optional(),
  })
  .strict();

export const mediaTaskLookupQuerySchema = z
  .object({
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();

function requireIdempotencyKey(request: FastifyRequest): string {
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 1 || key.length > 200) {
    throw Object.assign(new Error('An Idempotency-Key header of 1–200 characters is required.'), {
      statusCode: 400,
      code: 'idempotency_key_required',
    });
  }
  return key;
}

export async function registerMediaTaskRoutes(
  app: FastifyInstance,
  options: {
    mediaTasks?: MediaTaskService;
    authenticate(request: FastifyRequest, scope?: KeyScope | null): Promise<Principal>;
  },
) {
  const requireService = (): MediaTaskService => {
    if (!options.mediaTasks) {
      throw Object.assign(
        new Error('Server-side media processing requires a database-backed gateway.'),
        { statusCode: 503, code: 'media_runner_not_configured' },
      );
    }
    return options.mediaTasks;
  };

  const registerSubmitRoute = (path: string, kind: MediaTaskKind, schema: z.ZodTypeAny) => {
    app.post(path, async (request, reply) => {
      const principal = await options.authenticate(request, 'generate');
      const idempotencyKey = requireIdempotencyKey(request);
      const preferWait = parsePreferWait(request.headers.prefer);
      const input = schema.parse(request.body);
      const service = requireService();
      let task = await service.submitTask({
        workspaceId: principal.workspaceId,
        idempotencyKey,
        kind,
        input,
      });
      reply.header('Location', `/v1/media/tasks/${task.id}`);
      reply.header('Cache-Control', 'no-store');
      if (preferWait) {
        reply.header('Preference-Applied', `wait=${preferWait.appliedSeconds}`);
        if (task.status === 'queued' || task.status === 'running') {
          const waited = await service.waitForTask(
            principal.workspaceId,
            task.id,
            preferWait.waitMs,
          );
          if (waited) task = waited;
        }
      }
      reply.code(task.status === 'queued' || task.status === 'running' ? 202 : 200);
      return task;
    });
  };

  registerSubmitRoute('/v1/media/inspect', 'inspect', mediaInspectSchema);
  registerSubmitRoute('/v1/media/prepare-clip', 'prepare-clip', mediaPrepareClipSchema);
  registerSubmitRoute('/v1/media/render', 'render', mediaRenderSchema);
  registerSubmitRoute('/v1/media/diff', 'diff', mediaDiffSchema);
  registerSubmitRoute('/v1/media/check-script', 'check-script', mediaCheckScriptSchema);

  app.get('/v1/media/tasks/lookup', async (request, reply) => {
    const principal = await options.authenticate(request, 'read');
    const query = mediaTaskLookupQuerySchema.parse(request.query ?? {});
    const service = requireService();
    const task = await service.lookupTask(principal.workspaceId, query.idempotencyKey);
    reply.header('Cache-Control', 'no-store');
    if (!task) {
      return reply.code(404).send({
        error: { code: 'media_task_not_found', message: 'Media task not found.' },
      });
    }
    return task;
  });

  app.get<{ Params: { id: string } }>('/v1/media/tasks/:id', async (request, reply) => {
    const principal = await options.authenticate(request, 'read');
    const query = mediaTaskGetQuerySchema.parse(request.query ?? {});
    const service = requireService();
    const task = query.waitMs
      ? await service.waitForTask(principal.workspaceId, request.params.id, query.waitMs)
      : await service.getTask(principal.workspaceId, request.params.id);
    reply.header('Cache-Control', 'no-store');
    if (!task) {
      return reply.code(404).send({
        error: { code: 'media_task_not_found', message: 'Media task not found.' },
      });
    }
    return task;
  });
}
