import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  detectedMediaType,
  verifyMediaCapabilityToken,
  type AssetStore,
} from '@media-router/engine';

/**
 * Maximum image size streamed directly from the OpenGen origin (`200 OK`).
 * Kept comfortably below serverless buffered response limits (4.5 MiB on Vercel);
 * larger images, videos, and byte-range GET requests receive a clean `302 Found`
 * redirect to a fresh short-lived private storage URL stripped of caller query params.
 */
export const INLINE_MEDIA_CAPABILITY_LIMIT_BYTES = 3_500_000;
const MAX_REDIRECT_TTL_SECONDS = 300;
const HTML_ERROR_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

type MediaStorage = Pick<AssetStore, 'sign'> & Partial<Pick<AssetStore, 'bucket' | 'client'>>;

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );

function applyBaseMediaHeaders(reply: FastifyReply) {
  reply
    .header('Cache-Control', 'private, no-store')
    .header('Referrer-Policy', 'no-referrer')
    .header('X-Robots-Tag', 'noindex, nofollow, noarchive')
    .header('X-Content-Type-Options', 'nosniff');
}

function wantsHtml(request: FastifyRequest): boolean {
  const accept = request.headers.accept;
  return typeof accept === 'string' && /(?:^|,)\s*text\/html\b/i.test(accept);
}

function destroyBody(body: unknown) {
  if (!body || typeof body !== 'object') return;
  const stream = body as { destroy?: () => void; cancel?: () => Promise<unknown> };
  if (typeof stream.destroy === 'function') stream.destroy();
  else if (typeof stream.cancel === 'function') void stream.cancel().catch(() => {});
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.name === 'NoSuchKey' ||
    e.name === 'NotFound' ||
    e.Code === 'NoSuchKey' ||
    e.Code === 'NotFound' ||
    e.$metadata?.httpStatusCode === 404
  );
}

function renderStatusHtml(options: {
  title: string;
  heading: string;
  paragraphs: string[];
  expiredJobId?: string;
  actionHref?: string;
  actionLabel?: string;
}): string {
  const bodyParagraphs = options.paragraphs
    .map((text) => `<p>${escapeHtml(text)}</p>`)
    .join('\n  ');
  const jobGuidance = options.expiredJobId
    ? `<p>For generation outputs, ask your assistant to refresh ID <code>${escapeHtml(options.expiredJobId)}</code> using <code>job_get</code> (<code>GET /v1/generations/${escapeHtml(options.expiredJobId)}</code>) or open Generation Activity in your OpenGen workspace for a fresh link. For media-task outputs, refresh ID <code>${escapeHtml(options.expiredJobId)}</code> using <code>media_task_get</code> (<code>GET /v1/media/tasks/${escapeHtml(options.expiredJobId)}</code>).</p>`
    : '';
  const action =
    options.actionHref && options.actionLabel
      ? `<a class="cta" href="${escapeHtml(options.actionHref)}">${escapeHtml(options.actionLabel)}</a>`
      : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(options.title)} — OpenGen</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #061c15; color: #faf8f2; font: 15px/1.55 "Avenir Next", "Segoe UI", system-ui, sans-serif; }
  main { width: 100%; max-width: 520px; background: #0c271e; border: 1px solid rgba(246, 243, 236, 0.22); border-radius: 12px; padding: 24px 26px; box-sizing: border-box; }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; margin-bottom: 14px; }
  .brand::before { content: ""; width: 8px; height: 8px; background: #d81757; box-shadow: 3px 3px 0 #8ee5ea; }
  h1 { margin: 0 0 10px; font-size: 20px; line-height: 1.3; }
  p { margin: 0 0 12px; color: #e2dfd6; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: 13px; background: rgba(255, 255, 255, 0.08); padding: 2px 6px; border-radius: 4px; color: #8ee5ea; word-break: break-all; }
  a.cta { display: inline-block; margin-top: 8px; padding: 9px 14px; border-radius: 6px; background: #d81757; color: #ffffff; font-weight: 600; text-decoration: none; }
</style>
</head>
<body>
<main>
  <div class="brand">OpenGen</div>
  <h1>${escapeHtml(options.heading)}</h1>
  ${bodyParagraphs}
  ${jobGuidance}
  ${action}
</main>
</body>
</html>`;
}

function sendError(
  request: FastifyRequest,
  reply: FastifyReply,
  isHead: boolean,
  statusCode: number,
  code: string,
  message: string,
  extra?: {
    jobId?: string;
    html?: {
      title: string;
      heading: string;
      paragraphs: string[];
      expiredJobId?: string;
      actionHref?: string;
      actionLabel?: string;
    };
  },
) {
  applyBaseMediaHeaders(reply);
  if (wantsHtml(request)) {
    reply
      .code(statusCode)
      .header('Content-Security-Policy', HTML_ERROR_CSP)
      .type('text/html; charset=utf-8');
    if (isHead) return reply.send();
    return reply.send(
      renderStatusHtml({
        title: extra?.html?.title ?? 'Private media unavailable',
        heading: extra?.html?.heading ?? 'Private media unavailable',
        paragraphs: extra?.html?.paragraphs ?? [message],
        expiredJobId: extra?.html?.expiredJobId,
        actionHref: extra?.html?.actionHref ?? '/app',
        actionLabel: extra?.html?.actionLabel ?? 'Open OpenGen workspace',
      }),
    );
  }
  reply.code(statusCode).type('application/json; charset=utf-8');
  if (isHead) return reply.send();
  return reply.send({
    error: {
      code,
      message,
      ...(extra?.jobId ? { jobId: extra.jobId } : {}),
    },
  });
}

async function readBoundedInlineBytes(
  stream: AsyncIterable<Uint8Array>,
  maxBytes: number,
): Promise<{ status: 'ok'; bytes: Buffer } | { status: 'oversized' } | { status: 'empty' }> {
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of stream) {
    received += chunk.byteLength;
    if (received > maxBytes) {
      destroyBody(stream);
      return { status: 'oversized' };
    }
    chunks.push(Buffer.from(chunk));
  }
  if (!received) return { status: 'empty' };
  return { status: 'ok', bytes: Buffer.concat(chunks, received) };
}

function isValidHttpsTarget(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export async function registerMediaCapabilityRoutes(
  app: FastifyInstance,
  options: {
    storage?: MediaStorage;
    secret?: string;
    now?: () => number;
    inlineLimitBytes?: number;
    isJobOutputsPurged?: (jobId: string) => Promise<boolean>;
  },
) {
  const now = options.now ?? Date.now;
  const inlineLimitBytes = options.inlineLimitBytes ?? INLINE_MEDIA_CAPABILITY_LIMIT_BYTES;

  const handle = async (
    request: FastifyRequest<{ Params: { token: string } }>,
    reply: FastifyReply,
    isHead: boolean,
    asAttachment: boolean,
  ) => {
    applyBaseMediaHeaders(reply);
    if (!options.secret || !options.storage) {
      return sendError(
        request,
        reply,
        isHead,
        404,
        'media_unavailable',
        'Private media link is unavailable.',
      );
    }

    // Strictly validate only the path token; ignore all query parameters (e.g. ?utm_source=chatgpt.com).
    const verified = verifyMediaCapabilityToken(request.params.token, options.secret, now());
    if (!verified.ok) {
      if (verified.reason === 'expired') {
        return sendError(
          request,
          reply,
          isHead,
          410,
          'media_link_expired',
          'This private media link has expired. Retrieve the generation (GET /v1/generations/:id or MCP job_get) or media task (GET /v1/media/tasks/:id or MCP media_task_get) again for a fresh link.',
          {
            jobId: verified.jobId,
            html: {
              title: 'Private media link expired',
              heading: 'This private media link has expired',
              paragraphs: [
                'Private OpenGen download links expire automatically, while retained outputs remain available in your workspace until purged or retention ends.',
              ],
              expiredJobId: verified.jobId,
              actionHref: '/app/activity',
              actionLabel: 'Open Generation Activity',
            },
          },
        );
      }
      return sendError(
        request,
        reply,
        isHead,
        403,
        'invalid_media_link',
        'This private media link is invalid.',
        {
          html: {
            title: 'Invalid private media link',
            heading: 'Invalid private media link',
            paragraphs: [
              'This link is malformed or could not be verified. Open your OpenGen workspace or retrieve the job again for a valid private link.',
            ],
          },
        },
      );
    }

    if (options.isJobOutputsPurged) {
      let purged = false;
      try {
        purged = await options.isJobOutputsPurged(verified.jobId);
      } catch {
        return sendError(
          request,
          reply,
          isHead,
          503,
          'media_unavailable',
          'Private media could not be verified right now.',
        );
      }
      if (purged) {
        return sendError(
          request,
          reply,
          isHead,
          410,
          'media_outputs_purged',
          'This generation’s output payloads have been purged and are no longer available.',
          {
            jobId: verified.jobId,
            html: {
              title: 'Private media purged',
              heading: 'This private media has been purged',
              paragraphs: [
                'Output payloads for this generation were deleted by the owning workspace and can no longer be downloaded.',
              ],
            },
          },
        );
      }
    }

    const storage = options.storage;
    const dispositionType = asAttachment ? 'attachment' : 'inline';
    const disposition = `${dispositionType}; filename="opengen-${verified.jobId.slice(0, 8)}.${verified.ext}"`;
    const hasStorageClient = Boolean(storage.bucket) && typeof storage.client?.send === 'function';

    // Handle all HEAD probes directly from object metadata instead of redirecting to a GET-signed URL.
    if (isHead) {
      if (!hasStorageClient) {
        reply.header('Allow', 'GET');
        return sendError(
          request,
          reply,
          true,
          405,
          'method_not_allowed',
          'HEAD is unavailable for this storage configuration; use GET.',
        );
      }
      try {
        const head = await storage.client!.send(
          new HeadObjectCommand({ Bucket: storage.bucket!, Key: verified.key }),
          { abortSignal: AbortSignal.timeout(10_000) },
        );
        const declared = head.ContentType?.split(';')[0]?.trim().toLowerCase();
        if ((declared && declared !== verified.mediaType) || head.ContentLength === 0) {
          return sendError(
            request,
            reply,
            true,
            404,
            'media_not_found',
            'Private media output is unavailable.',
          );
        }
        reply
          .code(200)
          .header('Content-Type', verified.mediaType)
          .header('Accept-Ranges', 'bytes')
          .header('Content-Disposition', disposition)
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .header('Cross-Origin-Resource-Policy', 'cross-origin');
        if (Number.isSafeInteger(head.ContentLength) && head.ContentLength! >= 1) {
          reply.header('Content-Length', String(head.ContentLength));
        }
        return reply.send();
      } catch (error) {
        if (isNotFoundError(error)) {
          return sendError(
            request,
            reply,
            true,
            404,
            'media_not_found',
            'Private media output is unavailable.',
          );
        }
        return sendError(
          request,
          reply,
          true,
          503,
          'media_unavailable',
          'Private media could not be retrieved right now.',
        );
      }
    }

    const canInlineMedia =
      (verified.mediaType.startsWith('image/') ||
        verified.mediaType.startsWith('audio/') ||
        verified.mediaType === 'model/gltf-binary') &&
      request.headers.range === undefined &&
      hasStorageClient;

    if (canInlineMedia) {
      try {
        const object = await storage.client!.send(
          new GetObjectCommand({ Bucket: storage.bucket!, Key: verified.key }),
          { abortSignal: AbortSignal.timeout(20_000) },
        );
        const declared = object.ContentType?.split(';')[0]?.trim().toLowerCase();
        if (declared && declared !== verified.mediaType) {
          destroyBody(object.Body);
          return sendError(
            request,
            reply,
            false,
            404,
            'media_not_found',
            'Private media output is unavailable.',
          );
        }
        const oversizedHeader =
          object.ContentLength !== undefined && object.ContentLength > inlineLimitBytes;
        if (oversizedHeader) {
          destroyBody(object.Body);
        } else {
          if (!object.Body) {
            return sendError(
              request,
              reply,
              false,
              404,
              'media_not_found',
              'Private media output is unavailable.',
            );
          }
          const collected = await readBoundedInlineBytes(
            object.Body as AsyncIterable<Uint8Array>,
            inlineLimitBytes,
          );
          if (collected.status === 'empty') {
            return sendError(
              request,
              reply,
              false,
              404,
              'media_not_found',
              'Private media output is unavailable.',
            );
          }
          if (collected.status === 'ok') {
            if (
              detectedMediaType(collected.bytes) !== verified.mediaType ||
              (object.ContentLength !== undefined &&
                object.ContentLength !== collected.bytes.length)
            ) {
              return sendError(
                request,
                reply,
                false,
                404,
                'media_not_found',
                'Private media output is unavailable.',
              );
            }
            return reply
              .code(200)
              .header('Content-Type', verified.mediaType)
              .header('Content-Length', String(collected.bytes.length))
              .header('Accept-Ranges', 'bytes')
              .header('Content-Disposition', disposition)
              .header('Content-Security-Policy', "default-src 'none'; sandbox")
              .header('Cross-Origin-Resource-Policy', 'cross-origin')
              .send(collected.bytes);
          }
          // Oversized image without ContentLength: fall through cleanly to 302 redirect.
        }
      } catch (error) {
        if (isNotFoundError(error)) {
          return sendError(
            request,
            reply,
            false,
            404,
            'media_not_found',
            'Private media output is unavailable.',
          );
        }
        return sendError(
          request,
          reply,
          false,
          503,
          'media_unavailable',
          'Private media could not be retrieved right now.',
        );
      }
    }

    // GET requests for videos, Range requests, and images above the inline threshold redirect
    // cleanly to a fresh short-lived private storage URL without any caller-appended query params.
    try {
      const ttl = Math.max(1, Math.min(MAX_REDIRECT_TTL_SECONDS, verified.remainingSeconds));
      const signed = asAttachment
        ? await storage.sign(verified.key, verified.mediaType, ttl, {
            responseContentDisposition: disposition,
          })
        : await storage.sign(verified.key, verified.mediaType, ttl);
      if (!isValidHttpsTarget(signed.url)) {
        return sendError(
          request,
          reply,
          false,
          503,
          'media_unavailable',
          'Private media redirect target is unavailable.',
        );
      }
      return reply.code(302).header('Location', signed.url).send();
    } catch {
      return sendError(
        request,
        reply,
        false,
        503,
        'media_unavailable',
        'Private media could not be retrieved right now.',
      );
    }
  };

  app.get<{ Params: { token: string } }>(
    '/media/:token',
    { exposeHeadRoute: false },
    async (request, reply) => handle(request, reply, false, false),
  );
  app.head<{ Params: { token: string } }>('/media/:token', async (request, reply) =>
    handle(request, reply, true, false),
  );
  app.get<{ Params: { token: string } }>(
    '/media/:token/download',
    { exposeHeadRoute: false },
    async (request, reply) => handle(request, reply, false, true),
  );
  app.head<{ Params: { token: string } }>('/media/:token/download', async (request, reply) =>
    handle(request, reply, true, true),
  );
}
