import { inflateRawSync } from 'node:zlib';
import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  isPublicHttpsAssetUrl,
  referenceTypeIssue,
  referenceUrls,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { captureProviderResult, type CaptureProviderOutputs } from './adapter-output.js';
import type { StoreProviderOutput } from './openai.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  classifyProviderErrorBody,
  hasExplicitZeroUsage,
  hasNonEmptyStringField,
  hasNonZeroUsage,
} from './failure-classification.js';
import { outputLimitBytes } from './output.js';
import { createPublicPinnedFetch, type PublicResolver } from './public-network.js';
import { isValidGlb } from './glb.js';

const BYTEPLUS_3D_MODEL = 'hyper3d-gen2-260112';
const BYTEPLUS_3D_ENDPOINT =
  'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks';
const BYTEPLUS_3D_COMPLETION_TOKEN_RATE_MICROS_PER_1K = 13_300n;
const MAX_BYTEPLUS_3D_DOWNLOAD_BYTES = 120 * 1024 * 1024;
const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CD_SIGNATURE = 0x02014b50;
const ZIP_LFH_SIGNATURE = 0x04034b50;
const DEFAULT_MAX_ZIP_ENTRIES = 64;
const DEFAULT_MAX_COMPRESSION_RATIO = 100;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ExtractGlbFromZipOptions {
  maxEntries?: number;
  maxEntryUncompressedBytes?: number;
  maxTotalUncompressedBytes?: number;
  maxCompressionRatio?: number;
}

export interface ExtractedZipGlb {
  fileName: string;
  bytes: Uint8Array;
}

function isSafeZipEntryName(name: string): boolean {
  if (!name || name.length > 512) return false;
  if (name.includes('\0') || name.includes('\\')) return false;
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false;
  const segments = name.split('/');
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg === '.' || seg === '..') return false;
    if (seg === '' && i !== segments.length - 1) return false;
  }
  return true;
}

/**
 * Pure-Node hardened ZIP extractor for BytePlus ModelArk 3D `.zip` archives.
 * Enforces entry count caps, path-traversal/symlink checks, encryption rejection,
 * decompression ratio and byte ceilings, CRC-32 verification, and strict glTF 2.0
 * binary (`.glb`) container validation.
 */
export function extractGlbFromZip(
  zipBytes: Uint8Array,
  options: ExtractGlbFromZipOptions = {},
): ExtractedZipGlb {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES;
  const maxEntryBytes = options.maxEntryUncompressedBytes ?? outputLimitBytes;
  const maxTotalBytes = options.maxTotalUncompressedBytes ?? outputLimitBytes;
  const maxRatio = options.maxCompressionRatio ?? DEFAULT_MAX_COMPRESSION_RATIO;

  if (zipBytes.byteLength < 22) {
    throw new Error('Invalid ZIP archive: payload is shorter than EOCD header.');
  }
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // Locate End of Central Directory (EOCD) record scanning backward within max 64 KiB comment.
  const minEocdOffset = Math.max(0, zipBytes.byteLength - 22 - 65_535);
  let eocdOffset = -1;
  for (let pos = zipBytes.byteLength - 22; pos >= minEocdOffset; pos -= 1) {
    if (view.getUint32(pos, true) === ZIP_EOCD_SIGNATURE) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === zipBytes.byteLength) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: missing End of Central Directory record.');
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdStartDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error('Unsupported multi-disk ZIP archive.');
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Unsupported ZIP64 archive.');
  }
  if (totalEntries < 1 || totalEntries > maxEntries) {
    throw new Error(
      `ZIP archive entry count (${totalEntries}) exceeds supported limit (${maxEntries}).`,
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: Central Directory exceeds archive bounds.');
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  interface CdEntry {
    name: string;
    method: number;
    crc32: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
  }

  const glbCandidates: CdEntry[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: truncated Central Directory header.');
    }
    if (view.getUint32(cursor, true) !== ZIP_CD_SIGNATURE) {
      throw new Error('Invalid ZIP archive: corrupt Central Directory signature.');
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const externalAttr = view.getUint32(cursor + 38, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    if ((flags & 0x0001) !== 0) {
      throw new Error('Encrypted ZIP archives are not supported.');
    }
    if (cursor + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: entry metadata exceeds Central Directory bounds.');
    }

    let name: string;
    try {
      name = decoder.decode(zipBytes.subarray(cursor + 46, cursor + 46 + nameLen));
    } catch {
      throw new Error('Invalid ZIP archive: non-UTF-8 entry name.');
    }
    cursor += 46 + nameLen + extraLen + commentLen;

    if (!isSafeZipEntryName(name)) {
      throw new Error(`Unsafe ZIP entry path rejected: ${name}`);
    }
    const unixMode = (externalAttr >>> 16) & 0xf000;
    if (unixMode === 0xa000) {
      throw new Error('Symbolic link entries in ZIP archives are not allowed.');
    }
    if (uncompressedSize > maxEntryBytes) {
      throw new Error('ZIP entry exceeds maximum allowed uncompressed size.');
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error('ZIP archive total uncompressed size exceeds supported limit.');
    }
    if (uncompressedSize > 0 && compressedSize === 0) {
      throw new Error('Suspicious ZIP compression metadata rejected.');
    }
    if (
      uncompressedSize > 1_048_576 &&
      compressedSize > 0 &&
      uncompressedSize / compressedSize > maxRatio
    ) {
      throw new Error('ZIP archive compression ratio exceeds safety ceiling.');
    }

    if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
    if (name.toLowerCase().endsWith('.glb')) {
      glbCandidates.push({
        name,
        method,
        crc32: expectedCrc,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }
  }

  if (glbCandidates.length === 0) {
    throw new Error('ZIP archive does not contain a glTF 2.0 binary (.glb) asset.');
  }
  if (glbCandidates.length > 1) {
    throw new Error('ZIP archive contains multiple ambiguous .glb files.');
  }

  const target = glbCandidates[0]!;
  if (target.method !== 0 && target.method !== 8) {
    throw new Error(`Unsupported ZIP compression method (${target.method}) for .glb entry.`);
  }
  if (target.localHeaderOffset + 30 > cdOffset) {
    throw new Error('Invalid ZIP archive: local file header out of bounds.');
  }
  if (view.getUint32(target.localHeaderOffset, true) !== ZIP_LFH_SIGNATURE) {
    throw new Error('Invalid ZIP archive: corrupt local file header signature.');
  }
  const lfhFlags = view.getUint16(target.localHeaderOffset + 6, true);
  const lfhMethod = view.getUint16(target.localHeaderOffset + 8, true);
  if ((lfhFlags & 0x0001) !== 0 || lfhMethod !== target.method) {
    throw new Error('Invalid ZIP archive: local file header disagrees with Central Directory.');
  }
  const lfhNameLen = view.getUint16(target.localHeaderOffset + 26, true);
  const lfhExtraLen = view.getUint16(target.localHeaderOffset + 28, true);
  const dataStart = target.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
  const dataEnd = dataStart + target.compressedSize;
  if (dataEnd > cdOffset) {
    throw new Error('Invalid ZIP archive: compressed .glb payload exceeds archive bounds.');
  }

  const compressedSlice = zipBytes.subarray(dataStart, dataEnd);
  let extracted: Uint8Array;
  if (target.method === 0) {
    if (target.compressedSize !== target.uncompressedSize) {
      throw new Error(
        'Invalid ZIP archive: stored entry compressed and uncompressed sizes differ.',
      );
    }
    extracted = new Uint8Array(compressedSlice);
  } else {
    const hardCap = Math.min(maxEntryBytes, target.uncompressedSize + 1);
    let inflated: Buffer;
    try {
      inflated = inflateRawSync(compressedSlice, { maxOutputLength: hardCap });
    } catch {
      throw new Error('ZIP .glb decompression failed or exceeded safety limit.');
    }
    if (inflated.byteLength !== target.uncompressedSize) {
      throw new Error('Invalid ZIP archive: decompressed .glb size does not match header.');
    }
    extracted = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
  }

  if (crc32(extracted) !== target.crc32) {
    throw new Error('Invalid ZIP archive: .glb CRC-32 checksum mismatch.');
  }
  if (!isValidGlb(extracted)) {
    throw new Error('Extracted .glb file failed glTF 2.0 binary header verification.');
  }
  return { fileName: target.name, bytes: extracted };
}

export function isBytePlus3dModel(upstreamModelId: string): boolean {
  return upstreamModelId === BYTEPLUS_3D_MODEL;
}

export function settledBytePlus3dCostMicros(body: Record<string, unknown>): number | null {
  const usage = providerObject(body.usage);
  const tokens = usage.completion_tokens;
  if (typeof tokens !== 'number' || !Number.isSafeInteger(tokens) || tokens <= 0) return null;
  const micros = (BigInt(tokens) * BYTEPLUS_3D_COMPLETION_TOKEN_RATE_MICROS_PER_1K + 999n) / 1_000n;
  return micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}

export interface BytePlus3dAdapterOptions {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  resolve?: PublicResolver;
  storeOutput?: StoreProviderOutput;
  captureOutputs?: CaptureProviderOutputs;
}

export function createBytePlus3dAdapter(options: BytePlus3dAdapterOptions = {}): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const downloadFetch =
    options.fetch ??
    createPublicPinnedFetch({
      resolve: options.resolve,
      maxBytes: MAX_BYTEPLUS_3D_DOWNLOAD_BYTES,
    });

  const fields = (context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] => [
    'prompt',
    ...(context.input.operation === 'image-to-3d' ? (['references'] as const) : []),
    'outputFormat',
    'seed',
    'count',
    'geometryQuality',
    'topology',
    'faceCount',
    'pbr',
    'pose',
  ];

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (
      deployment.endpointRegion !== 'ap-southeast-1' ||
      !isBytePlus3dModel(route.upstreamModelId)
    ) {
      return 'Unsupported BytePlus ModelArk 3D deployment or model.';
    }
    if (input.operation !== 'text-to-3d' && input.operation !== 'image-to-3d') {
      return 'BytePlus ModelArk hyper3d-gen2-260112 supports text-to-3d and image-to-3d only.';
    }
    if (input.previousJobId) {
      return 'BytePlus ModelArk 3D routes do not support previousJobId continuation.';
    }
    const issue = adapterInputIssue(context, fields(context));
    if (issue) return issue;
    const args = input.input;
    if (args.count !== undefined && args.count !== 1) {
      return 'BytePlus ModelArk 3D produces one glTF 2.0 binary (.glb) model per job.';
    }
    if (args.outputFormat !== undefined && args.outputFormat !== 'glb') {
      return 'BytePlus ModelArk 3D outputs glTF 2.0 binary (.glb).';
    }
    if (
      args.geometryQuality &&
      !['draft', 'standard', 'high', 'ultra'].includes(args.geometryQuality)
    ) {
      return 'BytePlus ModelArk Rodin Gen-2 supports draft, standard, high, or ultra geometryQuality.';
    }
    if (args.topology && !['triangle', 'quad'].includes(args.topology)) {
      return 'BytePlus ModelArk Rodin Gen-2 supports triangle or quad topology.';
    }
    if (args.faceCount !== undefined) {
      const [minFaces, maxFaces] = args.topology === 'quad' ? [1_000, 200_000] : [500, 1_000_000];
      if (
        !Number.isInteger(args.faceCount) ||
        args.faceCount < minFaces ||
        args.faceCount > maxFaces
      ) {
        return `BytePlus ModelArk Rodin Gen-2 supports faceCount between ${minFaces.toLocaleString('en-US')} and ${maxFaces.toLocaleString('en-US')}${args.topology === 'quad' ? ' for quad meshes' : ''}.`;
      }
    }
    if (args.pose && !['default', 'a-pose', 't-pose'].includes(args.pose)) {
      return 'BytePlus ModelArk Rodin Gen-2 supports default, a-pose, or t-pose.';
    }
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < -1 || args.seed > 65_535)
    ) {
      return 'BytePlus ModelArk Rodin Gen-2 seed must be an integer from 0 through 65,535 (or -1).';
    }
    if (args.prompt && args.prompt.length > 2_048) {
      return 'BytePlus ModelArk Rodin Gen-2 prompt exceeds 2,048 characters.';
    }
    if (args.prompt && /(?:^|\s)--[a-zA-Z0-9_-]+/.test(args.prompt)) {
      return 'BytePlus ModelArk Rodin Gen-2 prompts cannot contain inline --flag directives; use structured 3D fields (geometryQuality, topology, faceCount, pbr, pose).';
    }
    if (input.operation === 'text-to-3d') {
      if (!args.prompt?.trim()) {
        return 'BytePlus ModelArk Rodin Gen-2 text-to-3d requires a prompt.';
      }
      return null;
    }
    const refIssue = referenceTypeIssue(input, ['image']);
    if (refIssue) return refIssue;
    const imageRefs = referenceUrls(input, 'image');
    if (imageRefs.length < 1 || imageRefs.length > 5) {
      return 'BytePlus ModelArk Rodin Gen-2 image-to-3d requires 1–5 image references.';
    }
    return null;
  }

  function auth() {
    if (!env.BYTEPLUS_API_KEY || !(options.captureOutputs || options.storeOutput)) {
      throw new SubmissionRejected(
        'Configure BYTEPLUS_API_KEY and private output storage for BytePlus ModelArk 3D.',
      );
    }
    return { Authorization: `Bearer ${env.BYTEPLUS_API_KEY}` };
  }

  return {
    id: 'byteplus',
    supportedOperations: ['text-to-3d', 'image-to-3d'],
    inputFields: fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'byteplus' &&
      deployment.endpointRegion === 'ap-southeast-1' &&
      isBytePlus3dModel(route.upstreamModelId) &&
      Boolean(env.BYTEPLUS_API_KEY && (options.captureOutputs || options.storeOutput)),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw new SubmissionRejected(issue);
      const args = context.input.input;
      const flags: string[] = [
        '--fileformat glb',
        `--material ${args.pbr === false ? 'Shaded' : 'PBR'}`,
      ];
      if (args.topology) {
        flags.push(`--mesh_mode ${args.topology === 'quad' ? 'Quad' : 'Raw'}`);
      }
      if (args.geometryQuality) {
        const subMap = { draft: 'low', standard: 'medium', high: 'high', ultra: 'high' } as const;
        flags.push(`--subdivisionlevel ${subMap[args.geometryQuality]}`);
        if (args.geometryQuality === 'ultra') {
          flags.push('--addons HighPack');
        }
      }
      if (args.faceCount !== undefined) {
        flags.push(`--quality_override ${args.faceCount}`);
      }
      if (args.pose && args.pose !== 'default') {
        flags.push('--TAPose');
      }
      const promptPrefix = args.prompt?.trim() ?? '';
      const text = promptPrefix ? `${promptPrefix} ${flags.join(' ')}` : flags.join(' ');
      const imageRefs = referenceUrls(context.input, 'image');
      const content: Record<string, unknown>[] = [
        { type: 'text', text },
        ...imageRefs.map((url) => ({ type: 'image_url', image_url: { url } })),
      ];
      const body = await submitProviderJson(request, 'BytePlus', BYTEPLUS_3D_ENDPOINT, auth(), {
        model: context.route.upstreamModelId,
        content,
        ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
      });
      if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
      return { upstreamId: body.id };
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'BytePlus',
        `${BYTEPLUS_3D_ENDPOINT}/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      if (body.status === 'queued' || body.status === 'running') {
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: body.status === 'queued' ? 'queued' : 'processing',
          }),
        };
      }
      if (body.status === 'expired') {
        return {
          status: 'unknown',
          error: 'BytePlus 3D task expired; billing requires reconciliation.',
        };
      }
      if (body.status === 'cancelled') {
        const usageFields = [
          'completion_tokens',
          'total_tokens',
          'output_tokens',
          'billed_tokens',
        ] as const;
        const hasOutput =
          hasNonEmptyStringField(body.content, 'file_url') ||
          hasNonEmptyStringField(body.content, 'model_url');
        const confirmedZeroBill =
          !hasOutput &&
          !hasNonZeroUsage(body.usage, usageFields) &&
          hasExplicitZeroUsage(body.usage, usageFields);
        if (confirmedZeroBill) {
          const structuredError = providerFailureError('technical', 'cancelled');
          return {
            status: 'cancelled',
            structuredError,
            error: structuredError.message,
            billedCostMicros: 0,
            supplierCostMicros: 0,
            verifiedZeroBill: true,
          };
        }
        return {
          status: 'cancelled',
          error:
            'BytePlus cancelled this 3D task without a delivered mesh. Billing requires reconciliation.',
          billedCostMicros: null,
        };
      }
      if (body.status === 'failed') {
        const error = body.error ?? undefined;
        const classified = classifyProviderErrorBody(error === undefined ? body : { error }, {
          provider: 'byteplus',
        });
        const hasOutput =
          hasNonEmptyStringField(body.content, 'file_url') ||
          hasNonEmptyStringField(body.content, 'model_url');
        const hasUsage = hasNonZeroUsage(body.usage, [
          'completion_tokens',
          'total_tokens',
          'output_tokens',
          'billed_tokens',
        ]);
        const confirmedZeroBill =
          classified.failureCategory !== 'unknown' && !hasOutput && !hasUsage;
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          billedCostMicros: confirmedZeroBill ? 0 : null,
          ...(confirmedZeroBill ? { supplierCostMicros: 0, verifiedZeroBill: true } : {}),
        };
      }
      const content = providerObject(body.content);
      const fileUrl =
        typeof content.file_url === 'string'
          ? content.file_url
          : typeof content.model_url === 'string'
            ? content.model_url
            : null;
      if (body.status !== 'succeeded' || !fileUrl || !isPublicHttpsAssetUrl(fileUrl)) {
        throw new Error('BytePlus has not returned a supported 3D archive URL.');
      }

      const billedCostMicros = settledBytePlus3dCostMicros(body);
      const response = await downloadFetch(fileUrl, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(90_000),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`BytePlus 3D archive download failed (HTTP ${response.status}).`);
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          received += value.byteLength;
          if (received > MAX_BYTEPLUS_3D_DOWNLOAD_BYTES) {
            await reader.cancel();
            throw new Error('BytePlus 3D archive exceeds maximum download size.');
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      if (received === 0) {
        throw new Error('BytePlus 3D archive download returned empty payload.');
      }
      const rawBuffer = Buffer.concat(chunks, received);
      const rawBytes = new Uint8Array(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength);

      let glbBytes: Uint8Array;
      if (isValidGlb(rawBytes)) {
        glbBytes = rawBytes;
      } else if (rawBytes.byteLength >= 4 && rawBytes[0] === 0x50 && rawBytes[1] === 0x4b) {
        glbBytes = extractGlbFromZip(rawBytes).bytes;
      } else {
        throw new Error(
          'BytePlus 3D output is neither a valid .glb mesh nor a valid .zip archive.',
        );
      }

      if (options.captureOutputs) {
        return captureProviderResult(
          options.captureOutputs,
          context,
          [{ kind: 'inline', bytes: glbBytes, mediaType: 'model/gltf-binary' }],
          billedCostMicros,
        );
      }
      if (!options.storeOutput) {
        throw new Error(
          'BytePlus 3D completed and unpacked .glb output, but private output storage is unavailable.',
        );
      }
      const stored = await options.storeOutput({
        jobId: context.jobId,
        bytes: glbBytes,
        mediaType: 'model/gltf-binary',
      });
      return {
        status: 'succeeded',
        billedCostMicros,
        outputs: [{ ...stored, mediaType: 'model/gltf-binary', fidelity: 'unverified' }],
      };
    },
  };
}
