import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  DIRECT_UPLOAD_MAX_BYTES,
  JSON_BASE64_UPLOAD_MAX_BYTES,
  type Principal,
  type KeyScope,
  type OwnedAssetService,
} from '@media-router/engine';

export const DIRECT_ASSET_UPLOAD_LIMIT_BYTES = DIRECT_UPLOAD_MAX_BYTES;
export const JSON_BASE64_ASSET_UPLOAD_LIMIT_BYTES = JSON_BASE64_UPLOAD_MAX_BYTES;
const MULTIPART_UPLOAD_FRAMING_ALLOWANCE = 64 * 1024;
const ASSET_UPLOAD_BODY_LIMIT =
  DIRECT_ASSET_UPLOAD_LIMIT_BYTES + MULTIPART_UPLOAD_FRAMING_ALLOWANCE;
const DIRECT_UPLOAD_GUIDANCE =
  'Direct upload is limited to 4 MiB. Use POST /v1/assets with { mediaType, size } (presigned PUT) for files up to 100 MiB.';
const BASE64_UPLOAD_GUIDANCE =
  'Inline JSON base64 upload is limited to 3 MiB. Use multipart/form-data on POST /v1/assets (<= 4 MiB) or presigned PUT ({ mediaType, size }, <= 100 MiB) for larger files.';

export const assetKeySchema = z.object({ key: z.string().min(1).max(300) }).strict();
const optionalAssetKeySchema = z.object({ key: assetKeySchema.shape.key.optional() }).strict();
export const assetListQuerySchema = z
  .object({
    state: z
      .enum(['prepared', 'uploading', 'processing', 'ready', 'failed', 'expired', 'deleted'])
      .optional(),
    mediaTypePrefix: z
      .enum(['image/', 'video/', 'audio/', 'application/pdf', 'model/gltf-binary'])
      .optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(2048).optional(),
  })
  .strict();
export const assetGetQuerySchema = z.union([assetKeySchema, assetListQuerySchema]);

export const assetUploadSchema = z
  .object({
    source: z.literal('presign').optional(),
    mediaType: z.string().min(1).max(100),
    size: z
      .number()
      .int()
      .min(1)
      .max(100 * 1024 * 1024),
  })
  .strict();
export const assetReuseSchema = z
  .object({
    source: z.literal('job_output'),
    sourceJobId: z.uuid(),
    outputIndex: z.number().int().min(0).max(63),
  })
  .strict();
export const assetImportSchema = z
  .object({
    source: z.literal('url'),
    url: z.string().min(1).max(8192),
    type: z.enum(['image', 'video', 'audio', 'document', 'mesh']),
  })
  .strict();
export const assetBase64UploadSchema = z
  .object({
    source: z.literal('base64'),
    mediaType: z.string().min(1).max(100),
    dataBase64: z.string().min(1),
  })
  .strict();
export const assetCreateSchema = z.union([
  assetImportSchema,
  assetReuseSchema,
  assetBase64UploadSchema,
  assetUploadSchema,
]);

function parseAssetListHttpQuery(rawQuery: unknown) {
  if (!rawQuery || typeof rawQuery !== 'object' || Array.isArray(rawQuery)) {
    return assetListQuerySchema.parse({});
  }
  const source = { ...(rawQuery as Record<string, unknown>) };
  if (source.limit !== undefined && typeof source.limit === 'string') {
    if (!/^[1-9]\d{0,2}$/.test(source.limit)) {
      throw Object.assign(new Error('limit must be an integer between 1 and 100.'), {
        code: 'invalid_input',
        statusCode: 400,
      });
    }
    source.limit = Number.parseInt(source.limit, 10);
  }
  return assetListQuerySchema.parse(source);
}

function decodeStrictBase64(dataBase64: string, maxBytes: number): Buffer {
  const maxChars = Math.ceil(maxBytes / 3) * 4;
  if (dataBase64.length > maxChars * 2) {
    throw Object.assign(new Error(BASE64_UPLOAD_GUIDANCE), {
      code: 'upload_too_large',
      statusCode: 413,
    });
  }
  const normalized = dataBase64.replace(/\s+/g, '');
  if (!normalized || normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw Object.assign(new Error('dataBase64 must be valid standard base64.'), {
      code: 'invalid_upload',
      statusCode: 400,
    });
  }
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0;
  const decodedLength = (normalized.length / 4) * 3 - padding;
  if (decodedLength > maxBytes) {
    throw Object.assign(new Error(BASE64_UPLOAD_GUIDANCE), {
      code: 'upload_too_large',
      statusCode: 413,
    });
  }
  const bytes = Buffer.from(normalized, 'base64');
  if (!bytes.byteLength || bytes.byteLength > maxBytes) {
    throw Object.assign(new Error(BASE64_UPLOAD_GUIDANCE), {
      code: 'upload_too_large',
      statusCode: 413,
    });
  }
  return bytes;
}

async function parseSingleFileMultipart(
  body: unknown,
  contentType: string,
): Promise<{ bytes: Buffer; mediaType?: string }> {
  const semi = contentType.indexOf(';');
  const mimeType = (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
  if (mimeType !== 'multipart/form-data' || semi === -1) {
    throw Object.assign(
      new Error('Multipart upload to POST /v1/assets requires a multipart/form-data boundary.'),
      { code: 'invalid_upload', statusCode: 415 },
    );
  }
  if (!Buffer.isBuffer(body) || !body.byteLength) {
    throw Object.assign(new Error('Upload body is required.'), {
      code: 'invalid_upload',
      statusCode: 400,
    });
  }
  let form: FormData;
  try {
    form = await new Request('https://multipart.invalid', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: new Uint8Array(body),
    }).formData();
  } catch {
    throw Object.assign(new Error('Malformed multipart/form-data body or boundary.'), {
      code: 'invalid_upload',
      statusCode: 400,
    });
  }
  const entries = [...form.entries()];
  if (entries.length !== 1 || entries[0]![0] !== 'file') {
    throw Object.assign(
      new Error('Multipart upload to POST /v1/assets accepts exactly one part named "file".'),
      { code: 'invalid_upload', statusCode: 400 },
    );
  }
  const part = entries[0]![1];
  if (typeof part === 'string') {
    throw Object.assign(new Error('The "file" multipart field must be a binary file part.'), {
      code: 'invalid_upload',
      statusCode: 400,
    });
  }
  const bytes = Buffer.from(await part.arrayBuffer());
  if (bytes.byteLength > DIRECT_ASSET_UPLOAD_LIMIT_BYTES) {
    throw Object.assign(new Error(DIRECT_UPLOAD_GUIDANCE), {
      code: 'upload_too_large',
      statusCode: 413,
    });
  }
  return {
    bytes,
    mediaType: part.type ? part.type : undefined,
  };
}

type Assets = Pick<
  OwnedAssetService,
  | 'get'
  | 'prepareUpload'
  | 'completeUpload'
  | 'delete'
  | 'reuse'
  | 'importAsset'
  | 'prepareMultipart'
  | 'signMultipartPart'
  | 'resumeMultipart'
  | 'completeMultipart'
  | 'abortMultipart'
> &
  Partial<Pick<OwnedAssetService, 'list' | 'uploadDirect'>>;

/** Unified 4-route private owned-asset surface: POST/GET/DELETE /v1/assets + POST /v1/assets/complete. */
export function registerOwnedAssetRoutes(
  app: FastifyInstance,
  options: {
    assets?: Assets;
    authenticate: (request: FastifyRequest, scope: KeyScope) => Promise<Principal>;
  },
) {
  const auth = options.authenticate;
  const store = () => {
    if (!options.assets)
      throw Object.assign(new Error('Private object storage is not configured.'), {
        code: 'storage_not_configured',
        statusCode: 503,
      });
    return options.assets;
  };
  const key = (request: FastifyRequest) => {
    const value = request.headers['idempotency-key'];
    return z.string().min(1).max(200).parse(value);
  };
  const optionalKey = (request: FastifyRequest) => {
    const value = request.headers['idempotency-key'];
    return value === undefined ? undefined : z.string().min(1).max(200).parse(value);
  };
  // Encapsulation is supplied by app.register at integration; do not install a global public-cache policy.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.split('?')[0]?.startsWith('/v1/assets'))
      reply.header('Cache-Control', 'no-store');
    return payload;
  });

  // Isolate multipart parsing strictly to POST /v1/assets so other JSON routes stay 415 on multipart.
  app.register(async (assetCreate) => {
    assetCreate.addContentTypeParser(
      'multipart/form-data',
      {
        parseAs: 'buffer',
        bodyLimit: ASSET_UPLOAD_BODY_LIMIT,
      },
      (_request, body, done) => done(null, body),
    );
    assetCreate.post('/v1/assets', { bodyLimit: ASSET_UPLOAD_BODY_LIMIT }, async (request) => {
      const p = await auth(request, 'generate');
      const contentType = request.headers['content-type'] ?? '';
      const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
      if (mime === 'multipart/form-data') {
        const { bytes, mediaType } = await parseSingleFileMultipart(request.body, contentType);
        const assets = store();
        if (!assets.uploadDirect)
          throw Object.assign(new Error('Direct asset upload is unavailable.'), {
            code: 'storage_not_configured',
            statusCode: 503,
          });
        return assets.uploadDirect(p.workspaceId, bytes, {
          mediaType,
          idempotencyKey: optionalKey(request),
          maxBytes: DIRECT_ASSET_UPLOAD_LIMIT_BYTES,
        });
      }
      const input = assetCreateSchema.parse(request.body);
      if (input.source === 'url') {
        return store().importAsset(p.workspaceId, input.url, input.type, key(request));
      }
      if (input.source === 'job_output') {
        return store().reuse(p.workspaceId, input.sourceJobId, input.outputIndex, key(request));
      }
      if (input.source === 'base64') {
        const bytes = decodeStrictBase64(input.dataBase64, JSON_BASE64_ASSET_UPLOAD_LIMIT_BYTES);
        const assets = store();
        if (!assets.uploadDirect)
          throw Object.assign(new Error('Direct asset upload is unavailable.'), {
            code: 'storage_not_configured',
            statusCode: 503,
          });
        return assets.uploadDirect(p.workspaceId, bytes, {
          mediaType: input.mediaType,
          idempotencyKey: optionalKey(request),
          maxBytes: JSON_BASE64_ASSET_UPLOAD_LIMIT_BYTES,
        });
      }
      return store().prepareUpload(p.workspaceId, input.mediaType, input.size);
    });
  });

  app.get('/v1/assets', async (request) => {
    const p = await auth(request, 'read');
    const rawQuery = (request.query ?? {}) as Record<string, unknown>;
    if ('key' in rawQuery && rawQuery.key !== undefined) {
      const input = assetKeySchema.parse(rawQuery);
      return store().get(p.workspaceId, input.key);
    }
    const query = parseAssetListHttpQuery(rawQuery);
    const assets = store();
    if (!assets.list)
      throw Object.assign(new Error('Asset listing is unavailable.'), {
        code: 'storage_not_configured',
        statusCode: 503,
      });
    return assets.list(p.workspaceId, query);
  });

  app.post('/v1/assets/complete', async (request) => {
    const p = await auth(request, 'generate');
    const input = assetKeySchema.parse(request.body);
    return store().completeUpload(p.workspaceId, input.key);
  });

  app.delete('/v1/assets', async (request) => {
    const p = await auth(request, 'generate');
    const queryInput = optionalAssetKeySchema.parse(request.query ?? {});
    const bodyInput =
      request.body === undefined ? undefined : optionalAssetKeySchema.parse(request.body);
    const queryKey = queryInput.key;
    const bodyKey = bodyInput?.key;
    if (queryKey === undefined && bodyKey === undefined) {
      throw Object.assign(
        new Error(
          'Asset key is required via ?key=<assetKey> query parameter or JSON body { key }.',
        ),
        { code: 'invalid_input', statusCode: 400 },
      );
    }
    if (queryKey !== undefined && bodyKey !== undefined && queryKey !== bodyKey) {
      throw Object.assign(
        new Error('Conflicting asset keys supplied in query parameter and JSON body.'),
        { code: 'invalid_input', statusCode: 400 },
      );
    }
    return store().delete(p.workspaceId, (queryKey ?? bodyKey)!);
  });
}
