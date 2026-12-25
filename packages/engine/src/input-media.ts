import { createHash, randomUUID } from 'node:crypto';
import { outputLimitBytes } from './output-limits.js';
import { isValidGlb } from './glb.js';

/** Storage acceptance is deliberately independent of any model's media capabilities. */
export const maxInputBytes = 100 * 1024 * 1024;
const maxProbeBytes = Math.max(maxInputBytes, outputLimitBytes);
function resolveProbeMaxBytes(maxBytes?: number): number | null {
  const limit = maxBytes ?? maxInputBytes;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxProbeBytes) return null;
  return limit;
}
const extensions = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['video/mp4', 'mp4'],
  ['video/quicktime', 'mov'],
  ['video/webm', 'webm'],
  ['audio/mpeg', 'mp3'],
  ['audio/wav', 'wav'],
  ['audio/ogg', 'ogg'],
  ['audio/flac', 'flac'],
  ['audio/mp4', 'm4a'],
  ['audio/webm', 'weba'],
  ['application/pdf', 'pdf'],
  ['model/gltf-binary', 'glb'],
]);
export function inputMediaExtension(mediaType: string): string | undefined {
  return extensions.get(mediaType);
}
/** Omit mediaType only for server-managed imports whose type has not yet been inspected. */
export function createInputKey(workspaceId: string, mediaType?: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(workspaceId))
    throw Object.assign(new Error('Asset not found.'), { statusCode: 404 });
  const extension = mediaType === undefined ? 'bin' : inputMediaExtension(mediaType);
  if (!extension) throw invalid('Unsupported input media type.');
  return `inputs/${workspaceId}/${randomUUID()}.${extension}`;
}
function invalid(message = 'Input bytes do not match a supported media container.') {
  return Object.assign(new Error(message), { statusCode: 400 });
}
function ascii(bytes: Buffer, start: number, length: number) {
  return bytes.toString('ascii', start, start + length);
}

// These are bounded container checks, not a decoder, malware scanner, or track-quality claim.
function png(bytes: Buffer): boolean {
  if (
    bytes.length < 45 ||
    !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return false;
  let offset = 8;
  let imageData = false;
  while (offset + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(offset);
    if (offset + 12 + size > bytes.length) return false;
    const type = ascii(bytes, offset + 4, 4);
    if (
      offset === 8 &&
      (type !== 'IHDR' ||
        size !== 13 ||
        !bytes.readUInt32BE(offset + 8) ||
        !bytes.readUInt32BE(offset + 12))
    )
      return false;
    if (type === 'IDAT') imageData = true;
    if (type === 'IEND') return size === 0 && imageData && offset + 12 === bytes.length;
    offset += size + 12;
  }
  return false;
}
function jpeg(bytes: Buffer): boolean {
  if (
    bytes.length < 12 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[bytes.length - 2] !== 0xff ||
    bytes[bytes.length - 1] !== 0xd9
  )
    return false;
  let offset = 2;
  let frame = false;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0xd9 || offset + 2 > bytes.length) return false;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const size = bytes.readUInt16BE(offset);
    if (size < 2 || offset + size > bytes.length) return false;
    if (
      [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(
        marker,
      )
    ) {
      if (size < 8 || !bytes.readUInt16BE(offset + 3) || !bytes.readUInt16BE(offset + 5))
        return false;
      frame = true;
    }
    if (marker === 0xda) return frame && offset + size < bytes.length - 2;
    offset += size;
  }
  return false;
}
function riff(bytes: Buffer, kind: 'WEBP' | 'WAVE'): boolean {
  if (
    bytes.length < 20 ||
    ascii(bytes, 0, 4) !== 'RIFF' ||
    ascii(bytes, 8, 4) !== kind ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  )
    return false;
  let offset = 12;
  let format = false;
  let data = false;
  while (offset + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(offset + 4);
    if (offset + 8 + size > bytes.length) return false;
    const type = ascii(bytes, offset, 4);
    if (
      kind === 'WEBP' &&
      ((type === 'VP8 ' &&
        size >= 10 &&
        bytes.subarray(offset + 11, offset + 14).equals(Buffer.from([0x9d, 0x01, 0x2a]))) ||
        (type === 'VP8L' && size >= 5 && bytes[offset + 8] === 0x2f))
    )
      data = true;
    if (kind === 'WAVE' && type === 'fmt ' && size >= 16) {
      format =
        bytes.readUInt16LE(offset + 10) > 0 &&
        bytes.readUInt32LE(offset + 12) > 0 &&
        bytes.readUInt16LE(offset + 20) > 0;
    }
    if (kind === 'WAVE' && type === 'data' && size > 0) data = true;
    offset += 8 + size + (size % 2);
  }
  return offset === bytes.length && data && (kind === 'WEBP' || format);
}
function mp4(bytes: Buffer): string | null {
  let ftyp = false;
  let majorBrand = '';
  let data = false;
  const tracks = new Set<string>();
  let boxes = 0;
  function walk(start: number, end: number, depth: number): boolean {
    let offset = start;
    while (offset < end) {
      if (++boxes > 100_000 || offset + 8 > end) return false;
      let size = bytes.readUInt32BE(offset);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) return false;
        const extended = bytes.readBigUInt64BE(offset + 8);
        if (extended > BigInt(maxInputBytes)) return false;
        size = Number(extended);
        header = 16;
      } else if (size === 0) size = end - offset;
      if (size < header || offset + size > end) return false;
      const type = ascii(bytes, offset + 4, 4);
      if (depth === 0 && offset === 0 && type === 'ftyp' && size >= header + 8) {
        ftyp = true;
        majorBrand = ascii(bytes, offset + header, 4);
      }
      if (depth === 0 && type === 'mdat' && size > header) data = true;
      if (type === 'hdlr' && depth === 3 && size >= header + 12)
        tracks.add(ascii(bytes, offset + header + 8, 4));
      if (['moov', 'trak', 'mdia'].includes(type)) {
        if (depth >= 3 || !walk(offset + header, offset + size, depth + 1)) return false;
      }
      offset += size;
    }
    return offset === end;
  }
  if (!walk(0, bytes.length, 0) || !ftyp || !data) return null;
  if (tracks.has('vide')) {
    return majorBrand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }
  return tracks.has('soun') ? 'audio/mp4' : null;
}
function webm(bytes: Buffer): string | null {
  // EBML lengths use bounded vints; reject unknown-length metadata, allow streaming Segment/Cluster.
  function vint(
    offset: number,
    id: boolean,
  ): { value: number; length: number; unknown: boolean } | null {
    const first = bytes[offset];
    if (!first) return null;
    let length = 1;
    let mask = 0x80;
    while (!(first & mask)) {
      length++;
      mask >>= 1;
    }
    if (length > (id ? 4 : 8) || offset + length > bytes.length) return null;
    let value = BigInt(id ? first : first & (mask - 1));
    for (let i = 1; i < length; i++) value = (value << 8n) | BigInt(bytes[offset + i]!);
    const unknown = !id && value === (1n << BigInt(7 * length)) - 1n;
    if (!unknown && value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return { value: unknown ? 0 : Number(value), length, unknown };
  }
  const tracks = new Set<number>();
  let docType = false;
  let cluster = false;
  let count = 0;
  function walk(start: number, end: number, depth: number): boolean {
    let offset = start;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, true);
      if (!id) return false;
      const size = vint(offset + id.length, false);
      if (!size) return false;
      const content = offset + id.length + size.length;
      const next = size.unknown ? end : content + size.value;
      if (next > end || (size.unknown && id.value !== 0x18538067 && id.value !== 0x1f43b675))
        return false;
      if (id.value === 0x4282 && depth === 1 && ascii(bytes, content, next - content) === 'webm')
        docType = true;
      if (id.value === 0x83 && depth === 3 && next - content === 1) tracks.add(bytes[content]!);
      if (id.value === 0x1f43b675 && depth === 1 && next > content) cluster = true;
      if ([0x1a45dfa3, 0x18538067, 0x1654ae6b, 0xae].includes(id.value)) {
        if (depth >= 4 || !walk(content, next, depth + 1)) return false;
      }
      offset = next;
    }
    return offset === end;
  }
  if (
    bytes.length < 16 ||
    bytes.readUInt32BE(0) !== 0x1a45dfa3 ||
    !walk(0, bytes.length, 0) ||
    !docType ||
    !cluster
  )
    return null;
  return tracks.has(1) ? 'video/webm' : tracks.has(2) ? 'audio/webm' : null;
}
function mpeg(bytes: Buffer): boolean {
  let offset = 0;
  if (ascii(bytes, 0, 3) === 'ID3') {
    if (
      bytes.length < 10 ||
      [bytes[6], bytes[7], bytes[8], bytes[9]].some((value) => value === undefined || value > 127)
    )
      return false;
    offset = 10 + (bytes[6]! << 21) + (bytes[7]! << 14) + (bytes[8]! << 7) + bytes[9]!;
    if (bytes[5]! & 0x10) offset += 10;
  }
  if (offset + 4 > bytes.length || bytes[offset] !== 255 || (bytes[offset + 1]! & 0xe0) !== 0xe0)
    return false;
  const version = (bytes[offset + 1]! >> 3) & 3;
  const layer = (bytes[offset + 1]! >> 1) & 3;
  const rate = (bytes[offset + 2]! >> 2) & 3;
  const bitrateIndex = bytes[offset + 2]! >> 4;
  if (version === 1 || layer !== 1 || rate === 3 || bitrateIndex === 0 || bitrateIndex === 15)
    return false;
  const bitrates =
    version === 3
      ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
      : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const sampleRate = [44100, 48000, 32000][rate]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const frameSize =
    Math.floor(((version === 3 ? 144_000 : 72_000) * bitrates[bitrateIndex]!) / sampleRate) +
    ((bytes[offset + 2]! >> 1) & 1);
  return frameSize >= 4 && offset + frameSize <= bytes.length;
}
function ogg(bytes: Buffer): boolean {
  let offset = 0;
  let audio = false;
  while (offset < bytes.length) {
    if (offset + 27 > bytes.length || ascii(bytes, offset, 4) !== 'OggS' || bytes[offset + 4] !== 0)
      return false;
    const segments = bytes[offset + 26]!;
    if (offset + 27 + segments > bytes.length) return false;
    let payloadLength = 0;
    for (let i = 0; i < segments; i++) payloadLength += bytes[offset + 27 + i]!;
    const content = offset + 27 + segments;
    if (content + payloadLength > bytes.length) return false;
    if (offset === 0)
      audio =
        ascii(bytes, content, 8) === 'OpusHead' ||
        (bytes[content] === 1 && ascii(bytes, content + 1, 6) === 'vorbis');
    offset = content + payloadLength;
  }
  return audio;
}
function flac(bytes: Buffer): boolean {
  if (bytes.length < 43 || ascii(bytes, 0, 4) !== 'fLaC') return false;
  let offset = 4;
  let first = true;
  while (offset + 4 <= bytes.length) {
    const type = bytes[offset]!;
    const size = bytes.readUIntBE(offset + 1, 3);
    if (first && ((type & 0x7f) !== 0 || size !== 34)) return false;
    first = false;
    offset += 4 + size;
    if (offset >= bytes.length) return false;
    if (type & 0x80) return bytes[offset] === 255 && (bytes[offset + 1]! & 0xfc) === 0xf8;
  }
  return false;
}
function pdf(bytes: Buffer): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}
export function detectInputMediaType(value: Uint8Array): string | null {
  if (!value.byteLength || value.byteLength > maxInputBytes) return null;
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (png(bytes)) return 'image/png';
  if (jpeg(bytes)) return 'image/jpeg';
  if (riff(bytes, 'WEBP')) return 'image/webp';
  if (riff(bytes, 'WAVE')) return 'audio/wav';
  if (mpeg(bytes)) return 'audio/mpeg';
  if (ogg(bytes)) return 'audio/ogg';
  if (flac(bytes)) return 'audio/flac';
  if (pdf(bytes)) return 'application/pdf';
  if (isValidGlb(bytes)) return 'model/gltf-binary';
  return mp4(bytes) ?? webm(bytes);
}
export function isCompatibleStoredMediaType(detected: string, declared: string): boolean {
  return detected === declared || (detected === 'video/quicktime' && declared === 'video/mp4');
}

export function inspectInputBytes(
  bytes: Uint8Array,
  declaredType?: string,
  options: { allowLegacyQuicktimeAsMp4?: boolean } = {},
): { mediaType: string; byteLength: number; sha256: string } {
  if (!bytes.byteLength || bytes.byteLength > maxInputBytes)
    throw invalid('Input must contain 1 byte to 100 MiB.');
  const detected = detectInputMediaType(bytes);
  if (!detected) throw invalid();
  if (declaredType !== undefined && declaredType !== detected) {
    if (!(
      options.allowLegacyQuicktimeAsMp4 && isCompatibleStoredMediaType(detected, declaredType)
    )) {
      throw invalid();
    }
  }
  const mediaType =
    options.allowLegacyQuicktimeAsMp4 &&
    declaredType === 'video/mp4' &&
    detected === 'video/quicktime'
      ? 'video/mp4'
      : detected;
  return {
    mediaType,
    byteLength: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
export function validateInputMedia(
  bytes: Uint8Array,
  mediaType: string,
  options: { allowLegacyQuicktimeAsMp4?: boolean } = {},
) {
  const facts = inspectInputBytes(bytes, mediaType, options);
  return { mediaType: facts.mediaType, size: facts.byteLength, sha256: facts.sha256 };
}

export interface VideoLengths {
  /** The longest that any part of the file can say. Prices and holds use this. */
  durationSeconds: number;
  /** What a player shows, without the frames that an edit list hides. Never more than the above. */
  playingSeconds: number;
}

function inspectMp4Lengths(bytes: Buffer, maxBytes: number): VideoLengths | null {
  let boxes = 0;
  let ambiguous = false;
  let maxDurationSeconds = 0;
  let trackCount = 0;
  let mvhdTimescale = 0;
  /** The samples of each track in seconds, and its edit list. */
  const tracks: Array<
    Pick<Mp4TrackState, 'handler' | 'elstMovieTicks' | 'oneEdit'> & { samples: number }
  > = [];

  function record(duration: number) {
    if (!Number.isFinite(duration) || duration <= 0 || duration > 3600) {
      ambiguous = true;
      return;
    }
    if (duration > maxDurationSeconds) maxDurationSeconds = duration;
  }

  interface Mp4TrackState {
    /** `vide` for picture, `soun` for sound. */
    handler: string | null;
    timescale: number;
    sttsRuns: Array<[number, number]> | null;
    cttsRuns: Array<[number, number]> | null;
    sawEdts: boolean;
    elstMovieTicks: number | null;
    /** The edit list has a single part, and it shows samples. */
    oneEdit: boolean;
  }

  function walk(
    start: number,
    end: number,
    depth: number,
    trackState: Mp4TrackState | null,
  ): boolean {
    let offset = start;
    while (offset < end) {
      if (++boxes > 100_000 || offset + 8 > end) return false;
      let size = bytes.readUInt32BE(offset);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) return false;
        const extended = bytes.readBigUInt64BE(offset + 8);
        if (extended > BigInt(maxBytes)) return false;
        size = Number(extended);
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header || offset + size > end) return false;
      const type = ascii(bytes, offset + 4, 4);
      const bodyStart = offset + header;
      const bodyEnd = offset + size;

      // Fragmented MP4s (mvex/moof) and stray elst boxes outside edts fail closed to null so
      // managed quoting falls back to the route cap.
      if (type === 'mvex' || type === 'moof' || type === 'elst') {
        ambiguous = true;
        return true;
      }

      if (type === 'mvhd') {
        if (bodyEnd - bodyStart < 20) return false;
        const version = bytes[bodyStart]!;
        if (version === 0) {
          const timescale = bytes.readUInt32BE(bodyStart + 12);
          const duration = bytes.readUInt32BE(bodyStart + 16);
          if (duration === 0xffffffff) {
            ambiguous = true;
          } else if (timescale > 0) {
            if (mvhdTimescale !== 0 && mvhdTimescale !== timescale) ambiguous = true;
            mvhdTimescale = timescale;
            if (duration > 0) record(duration / timescale);
          }
        } else if (version === 1 && bodyEnd - bodyStart >= 32) {
          const timescale = bytes.readUInt32BE(bodyStart + 20);
          const rawDur = bytes.readBigUInt64BE(bodyStart + 24);
          if (rawDur === 0xffffffffffffffffn) {
            ambiguous = true;
          } else if (timescale > 0) {
            if (mvhdTimescale !== 0 && mvhdTimescale !== timescale) ambiguous = true;
            mvhdTimescale = timescale;
            if (rawDur > 0n) record(Number(rawDur) / timescale);
          }
        } else {
          ambiguous = true;
        }
      } else if (type === 'edts') {
        // Parse standard ISO/IEC 14496-12 edts -> elst edit lists so common ffmpeg/iOS B-frame
        // and AAC priming offsets still resolve a conservative upper-bound duration. Fail closed
        // on empty, malformed, indefinite, non-1x-rate, or duplicate edit lists.
        if (!trackState || trackState.sawEdts) {
          ambiguous = true;
          return true;
        }
        trackState.sawEdts = true;
        let edtsOffset = bodyStart;
        while (edtsOffset < bodyEnd) {
          if (++boxes > 100_000 || edtsOffset + 8 > bodyEnd) return false;
          let childSize = bytes.readUInt32BE(edtsOffset);
          let childHeader = 8;
          if (childSize === 1) {
            if (edtsOffset + 16 > bodyEnd) return false;
            const extended = bytes.readBigUInt64BE(edtsOffset + 8);
            if (extended > BigInt(maxBytes)) return false;
            childSize = Number(extended);
            childHeader = 16;
          } else if (childSize === 0) {
            childSize = bodyEnd - edtsOffset;
          }
          if (childSize < childHeader || edtsOffset + childSize > bodyEnd) return false;
          const childType = ascii(bytes, edtsOffset + 4, 4);
          const childStart = edtsOffset + childHeader;
          const childEnd = edtsOffset + childSize;
          if (
            childType !== 'elst' ||
            trackState.elstMovieTicks !== null ||
            childEnd - childStart < 8
          ) {
            ambiguous = true;
            break;
          }
          const version = bytes[childStart]!;
          const entryCount = bytes.readUInt32BE(childStart + 4);
          const entrySize = version === 0 ? 12 : version === 1 ? 20 : 0;
          if (
            entrySize === 0 ||
            entryCount === 0 ||
            entryCount > 64 ||
            childStart + 8 + entryCount * entrySize > childEnd
          ) {
            ambiguous = true;
            break;
          }
          let totalMovieTicks = 0;
          for (let i = 0; i < entryCount; i++) {
            const entryOffset = childStart + 8 + i * entrySize;
            let segmentDuration: number;
            let isEmptyEdit: boolean;
            let mediaRateInteger: number;
            let mediaRateFraction: number;
            if (version === 0) {
              segmentDuration = bytes.readUInt32BE(entryOffset);
              const mediaTime = bytes.readInt32BE(entryOffset + 4);
              mediaRateInteger = bytes.readInt16BE(entryOffset + 8);
              mediaRateFraction = bytes.readInt16BE(entryOffset + 10);
              if (segmentDuration === 0 || segmentDuration === 0xffffffff || mediaTime < -1) {
                ambiguous = true;
                break;
              }
              isEmptyEdit = mediaTime === -1;
            } else {
              const rawSegmentDuration = bytes.readBigUInt64BE(entryOffset);
              const mediaTime = bytes.readBigInt64BE(entryOffset + 8);
              mediaRateInteger = bytes.readInt16BE(entryOffset + 16);
              mediaRateFraction = bytes.readInt16BE(entryOffset + 18);
              if (
                rawSegmentDuration === 0n ||
                rawSegmentDuration === 0xffffffffffffffffn ||
                rawSegmentDuration > BigInt(Number.MAX_SAFE_INTEGER) ||
                mediaTime < -1n
              ) {
                ambiguous = true;
                break;
              }
              segmentDuration = Number(rawSegmentDuration);
              isEmptyEdit = mediaTime === -1n;
            }
            if (
              mediaRateFraction !== 0 ||
              (isEmptyEdit
                ? mediaRateInteger !== 1 && mediaRateInteger !== 0
                : mediaRateInteger !== 1)
            ) {
              ambiguous = true;
              break;
            }
            totalMovieTicks += segmentDuration;
            trackState.oneEdit = entryCount === 1 && !isEmptyEdit;
            if (!Number.isSafeInteger(totalMovieTicks)) {
              ambiguous = true;
              break;
            }
          }
          if (ambiguous || totalMovieTicks <= 0) {
            ambiguous = true;
            break;
          }
          trackState.elstMovieTicks = totalMovieTicks;
          edtsOffset = childEnd;
        }
        if (trackState.elstMovieTicks === null) {
          ambiguous = true;
        }
      } else if (type === 'hdlr') {
        // QuickTime has a second one in minf, about storage.
        if (trackState && bodyEnd - bodyStart >= 12)
          trackState.handler ??= ascii(bytes, bodyStart + 8, 4);
      } else if (type === 'mdhd') {
        if (bodyEnd - bodyStart < 20) return false;
        const version = bytes[bodyStart]!;
        if (version === 0) {
          const timescale = bytes.readUInt32BE(bodyStart + 12);
          const duration = bytes.readUInt32BE(bodyStart + 16);
          if (duration === 0xffffffff) {
            ambiguous = true;
          } else if (timescale > 0) {
            if (trackState) trackState.timescale = timescale;
            if (duration > 0) record(duration / timescale);
          }
        } else if (version === 1 && bodyEnd - bodyStart >= 32) {
          const timescale = bytes.readUInt32BE(bodyStart + 20);
          const rawDur = bytes.readBigUInt64BE(bodyStart + 24);
          if (rawDur === 0xffffffffffffffffn) {
            ambiguous = true;
          } else if (timescale > 0) {
            if (trackState) trackState.timescale = timescale;
            if (rawDur > 0n) record(Number(rawDur) / timescale);
          }
        } else {
          ambiguous = true;
        }
      } else if (type === 'stts' && trackState) {
        if (bodyEnd - bodyStart < 8) return false;
        const entryCount = bytes.readUInt32BE(bodyStart + 4);
        if (
          trackState.sttsRuns !== null ||
          entryCount === 0 ||
          entryCount > 100_000 ||
          bodyStart + 8 + entryCount * 8 > bodyEnd
        ) {
          ambiguous = true;
        } else {
          const runs: Array<[number, number]> = [];
          for (let i = 0; i < entryCount; i++) {
            const sampleCount = bytes.readUInt32BE(bodyStart + 8 + i * 8);
            const sampleDelta = bytes.readUInt32BE(bodyStart + 12 + i * 8);
            runs.push([sampleCount, sampleDelta]);
          }
          trackState.sttsRuns = runs;
        }
      } else if (type === 'ctts' && trackState) {
        if (bodyEnd - bodyStart < 8) return false;
        const version = bytes[bodyStart]!;
        const entryCount = bytes.readUInt32BE(bodyStart + 4);
        if (
          trackState.cttsRuns !== null ||
          (version !== 0 && version !== 1) ||
          entryCount === 0 ||
          entryCount > 100_000 ||
          bodyStart + 8 + entryCount * 8 > bodyEnd
        ) {
          ambiguous = true;
        } else {
          const runs: Array<[number, number]> = [];
          for (let i = 0; i < entryCount; i++) {
            const sampleCount = bytes.readUInt32BE(bodyStart + 8 + i * 8);
            const sampleOffset =
              version === 1
                ? bytes.readInt32BE(bodyStart + 12 + i * 8)
                : bytes.readUInt32BE(bodyStart + 12 + i * 8);
            runs.push([sampleCount, sampleOffset]);
          }
          trackState.cttsRuns = runs;
        }
      } else if (type === 'trak') {
        if (depth >= 6) {
          ambiguous = true;
          return true;
        }
        trackCount += 1;
        const childState: Mp4TrackState = {
          handler: null,
          timescale: 0,
          sttsRuns: null,
          cttsRuns: null,
          sawEdts: false,
          elstMovieTicks: null,
          oneEdit: false,
        };
        if (!walk(bodyStart, bodyEnd, depth + 1, childState)) return false;
        if (!childState.sttsRuns || childState.timescale <= 0) {
          ambiguous = true;
        } else if (childState.cttsRuns) {
          // Walk decoding timeline (stts) aligned with composition offsets (ctts) so large
          // presentation offsets cannot extend actual clip playback beyond the probed bound.
          let sttsIdx = 0;
          let sttsRem = childState.sttsRuns[0]?.[0] ?? 0;
          let cttsIdx = 0;
          let cttsRem = childState.cttsRuns[0]?.[0] ?? 0;
          let dts = 0;
          let maxPtsEnd = 0;
          while (sttsIdx < childState.sttsRuns.length && cttsIdx < childState.cttsRuns.length) {
            if (sttsRem === 0) {
              sttsIdx += 1;
              sttsRem = childState.sttsRuns[sttsIdx]?.[0] ?? 0;
              continue;
            }
            if (cttsRem === 0) {
              cttsIdx += 1;
              cttsRem = childState.cttsRuns[cttsIdx]?.[0] ?? 0;
              continue;
            }
            const step = Math.min(sttsRem, cttsRem);
            const sampleDelta = childState.sttsRuns[sttsIdx]![1];
            const sampleOffset = childState.cttsRuns[cttsIdx]![1];
            const nextDts = dts + step * sampleDelta;
            const ptsEnd = nextDts + sampleOffset;
            if (!Number.isSafeInteger(nextDts) || !Number.isSafeInteger(ptsEnd)) {
              ambiguous = true;
              break;
            }
            if (ptsEnd > maxPtsEnd) maxPtsEnd = ptsEnd;
            dts = nextDts;
            sttsRem -= step;
            cttsRem -= step;
          }
          while (sttsIdx < childState.sttsRuns.length && sttsRem === 0) {
            sttsIdx += 1;
            sttsRem = childState.sttsRuns[sttsIdx]?.[0] ?? 0;
          }
          while (cttsIdx < childState.cttsRuns.length && cttsRem === 0) {
            cttsIdx += 1;
            cttsRem = childState.cttsRuns[cttsIdx]?.[0] ?? 0;
          }
          // Fail closed if stts and ctts cover different sample counts or yield non-positive duration.
          if (
            sttsIdx < childState.sttsRuns.length ||
            cttsIdx < childState.cttsRuns.length ||
            dts <= 0 ||
            maxPtsEnd <= 0
          ) {
            ambiguous = true;
          } else {
            record(Math.max(dts, maxPtsEnd) / childState.timescale);
          }
        } else {
          let totalTicks = 0;
          for (const [sampleCount, sampleDelta] of childState.sttsRuns) {
            totalTicks += sampleCount * sampleDelta;
            if (!Number.isSafeInteger(totalTicks)) {
              ambiguous = true;
              break;
            }
          }
          if (!ambiguous) {
            if (totalTicks > 0) record(totalTicks / childState.timescale);
            else ambiguous = true;
          }
        }
        if (!ambiguous) {
          const ticks = childState.sttsRuns!.reduce(
            (sum, [count, delta]) => sum + count * delta,
            0,
          );
          tracks.push({ ...childState, samples: ticks / childState.timescale });
        }
      } else if (['moov', 'mdia', 'minf', 'stbl'].includes(type)) {
        if (depth >= 6) {
          ambiguous = true;
          return true;
        }
        if (!walk(bodyStart, bodyEnd, depth + 1, trackState)) return false;
      }
      offset = bodyEnd;
    }
    return offset === end;
  }

  if (!walk(0, bytes.length, 0, null)) return null;
  for (const { elstMovieTicks } of tracks) {
    if (elstMovieTicks === null) continue;
    if (mvhdTimescale <= 0) ambiguous = true;
    else record(elstMovieTicks / mvhdTimescale);
  }
  if (ambiguous || trackCount === 0 || maxDurationSeconds <= 0) return null;
  // Chapters, timecode and subtitles often keep their old length when a film is cut.
  const played = tracks.filter(({ handler }) => handler === 'vide' || handler === 'soun');
  const playingSeconds = Math.max(
    ...(played.length ? played : tracks).map(({ samples, elstMovieTicks, oneEdit }) => {
      // ISO/IEC 14496-12: a track without an edit list lasts as long as its samples together.
      if (elstMovieTicks === null) return samples;
      const edited = elstMovieTicks / mvhdTimescale;
      // ffmpeg can write a few frames more into the list than the track has.
      return oneEdit ? Math.min(edited, samples) : edited;
    }),
  );
  return { durationSeconds: maxDurationSeconds, playingSeconds };
}

function inspectWebmDurationSeconds(bytes: Buffer): number | null {
  function vint(
    offset: number,
    end: number,
    id: boolean,
  ): { value: number; length: number; unknown: boolean } | null {
    if (offset >= end) return null;
    const first = bytes[offset];
    if (!first) return null;
    let length = 1;
    let mask = 0x80;
    while (!(first & mask)) {
      length++;
      mask >>= 1;
    }
    if (length > (id ? 4 : 8) || offset + length > end) return null;
    let value = BigInt(id ? first : first & (mask - 1));
    for (let i = 1; i < length; i++) value = (value << 8n) | BigInt(bytes[offset + i]!);
    const unknown = !id && value === (1n << BigInt(7 * length)) - 1n;
    if (!unknown && value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return { value: unknown ? 0 : Number(value), length, unknown };
  }

  function readUintBE(start: number, end: number): number | null {
    const len = end - start;
    if (len < 1 || len > 8) return null;
    let value = 0n;
    for (let i = start; i < end; i++) value = (value << 8n) | BigInt(bytes[i]!);
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  }

  function parseBlockHeader(
    start: number,
    end: number,
  ): { trackNumber: number; relativeTimestamp: number; laced: boolean } | null {
    const track = vint(start, end, false);
    if (!track || track.unknown || track.value <= 0) return null;
    const afterTrack = start + track.length;
    if (afterTrack + 3 > end) return null;
    const relativeTimestamp = bytes.readInt16BE(afterTrack);
    const flags = bytes[afterTrack + 2]!;
    const laced = (flags & 0x06) !== 0;
    return { trackNumber: track.value, relativeTimestamp, laced };
  }

  let timestampScaleNs = 1_000_000;
  let rawDuration: number | null = null;
  let segmentCount = 0;
  let clusterCount = 0;
  let blockCount = 0;
  let count = 0;
  const trackDefaultDurationNs = new Map<number, number>();
  const observedBlocks: Array<{
    trackNumber: number;
    startTicks: number;
    explicitDurationTicks: number;
  }> = [];

  function walkTrackEntry(start: number, end: number): boolean {
    let offset = start;
    let trackNumber: number | null = null;
    let defaultDurationNs: number | null = null;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;

      if (id.value === 0xd7) {
        trackNumber = readUintBE(content, next);
        if (trackNumber === null || trackNumber <= 0) return false;
      } else if (id.value === 0x23e383) {
        defaultDurationNs = readUintBE(content, next);
        if (defaultDurationNs === null || defaultDurationNs <= 0) return false;
      } else if (id.value === 0x6d80 || id.value === 0x23314f) {
        // ContentEncodings or TrackTimestampScale can alter block parsing/timing; fail closed.
        return false;
      }
      offset = next;
    }
    if (offset !== end) return false;
    if (trackNumber !== null && defaultDurationNs !== null) {
      trackDefaultDurationNs.set(trackNumber, defaultDurationNs);
    }
    return true;
  }

  function walkTracks(start: number, end: number): boolean {
    let offset = start;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;
      if (id.value === 0xae && !walkTrackEntry(content, next)) return false;
      offset = next;
    }
    return offset === end;
  }

  function walkBlockGroup(start: number, end: number, clusterTimestamp: number): boolean {
    let offset = start;
    let blockHeader: { trackNumber: number; relativeTimestamp: number; laced: boolean } | null =
      null;
    let blockDurationTicks = 0;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;

      if (id.value === 0xa1) {
        blockHeader = parseBlockHeader(content, next);
        if (!blockHeader || blockHeader.laced) return false;
      } else if (id.value === 0x9b) {
        const dur = readUintBE(content, next);
        if (dur === null) return false;
        blockDurationTicks = dur;
      }
      offset = next;
    }
    if (offset !== end || !blockHeader) return false;
    const startTicks = clusterTimestamp + blockHeader.relativeTimestamp;
    if (startTicks < 0) return false;
    observedBlocks.push({
      trackNumber: blockHeader.trackNumber,
      startTicks,
      explicitDurationTicks: blockDurationTicks,
    });
    blockCount += 1;
    return true;
  }

  function walkCluster(start: number, end: number): boolean {
    let offset = start;
    let clusterTimestamp: number | null = null;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;

      if (id.value === 0xe7) {
        const ts = readUintBE(content, next);
        if (ts === null) return false;
        clusterTimestamp = ts;
      } else if (id.value === 0xa3) {
        if (clusterTimestamp === null) return false;
        const header = parseBlockHeader(content, next);
        if (!header || header.laced) return false;
        const startTicks = clusterTimestamp + header.relativeTimestamp;
        if (startTicks < 0) return false;
        observedBlocks.push({
          trackNumber: header.trackNumber,
          startTicks,
          explicitDurationTicks: 0,
        });
        blockCount += 1;
      } else if (id.value === 0xa0) {
        if (clusterTimestamp === null) return false;
        if (!walkBlockGroup(content, next, clusterTimestamp)) return false;
      }
      offset = next;
    }
    return offset === end && clusterTimestamp !== null;
  }

  function walkInfo(start: number, end: number): boolean {
    let offset = start;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;

      if (id.value === 0x2ad7b1) {
        const scale = readUintBE(content, next);
        if (scale === null || scale <= 0) return false;
        timestampScaleNs = scale;
      } else if (id.value === 0x4489) {
        const len = next - content;
        if (len === 4) rawDuration = bytes.readFloatBE(content);
        else if (len === 8) rawDuration = bytes.readDoubleBE(content);
        else return false;
      }
      offset = next;
    }
    return offset === end;
  }

  function walkSegment(start: number, end: number): boolean {
    let offset = start;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;

      if (id.value === 0x1549a966) {
        if (!walkInfo(content, next)) return false;
      } else if (id.value === 0x1654ae6b) {
        if (!walkTracks(content, next)) return false;
      } else if (id.value === 0x1f43b675) {
        clusterCount += 1;
        if (!walkCluster(content, next)) return false;
      }
      offset = next;
    }
    return offset === end;
  }

  if (bytes.length < 16 || bytes.readUInt32BE(0) !== 0x1a45dfa3) return null;
  let offset = 0;
  while (offset < bytes.length) {
    if (++count > 100_000) return null;
    const id = vint(offset, bytes.length, true);
    if (!id) return null;
    const size = vint(offset + id.length, bytes.length, false);
    if (!size || size.unknown) return null;
    const content = offset + id.length + size.length;
    const next = content + size.value;
    if (next > bytes.length) return null;
    if (id.value === 0x18538067) {
      segmentCount += 1;
      if (segmentCount > 1 || !walkSegment(content, next)) return null;
    }
    offset = next;
  }
  if (offset !== bytes.length || segmentCount !== 1 || clusterCount === 0 || blockCount === 0)
    return null;
  if (rawDuration === null || !Number.isFinite(rawDuration) || rawDuration <= 0) return null;

  const infoDurationSeconds = (rawDuration * timestampScaleNs) / 1_000_000_000;
  if (
    !Number.isFinite(infoDurationSeconds) ||
    infoDurationSeconds <= 0 ||
    infoDurationSeconds > 3600
  )
    return null;

  // Validate complete block timeline: fail closed if any SimpleBlock/Block lacks a verified
  // positive block duration (explicit BlockDuration or track DefaultDuration), starts at or
  // beyond Info.Duration, or ends beyond Info.Duration.
  for (const block of observedBlocks) {
    if (block.startTicks >= rawDuration) return null;
    const defaultDurNs = trackDefaultDurationNs.get(block.trackNumber) ?? 0;
    const explicitDurNs = block.explicitDurationTicks * timestampScaleNs;
    const blockDurationNs = Math.max(explicitDurNs, defaultDurNs);
    if (!Number.isFinite(blockDurationNs) || blockDurationNs <= 0) return null;
    const blockEndSeconds = (block.startTicks * timestampScaleNs + blockDurationNs) / 1_000_000_000;
    if (!Number.isFinite(blockEndSeconds) || blockEndSeconds > infoDurationSeconds) return null;
  }

  return infoDurationSeconds;
}

/**
 * Pure-JS, bounded container-header video duration probe used to tighten managed video-edit /
 * video-extend / video-reference reservations once input bytes are frozen in private storage.
 * Fails closed to `null` on fragmented, streaming, or ambiguous containers so quoting falls back
 * safely to the model's documented maximum clip length.
 */
export function inspectInputVideoDurationSeconds(
  value: Uint8Array,
  mediaType: string,
  options?: { maxBytes?: number },
): number | null {
  return inspectInputVideoLengths(value, mediaType, options)?.durationSeconds ?? null;
}

/** The same probe, with the playing time next to the length that is billed. */
export function inspectInputVideoLengths(
  value: Uint8Array,
  mediaType: string,
  options?: { maxBytes?: number },
): VideoLengths | null {
  const maxBytes = resolveProbeMaxBytes(options?.maxBytes);
  if (maxBytes === null || !value.byteLength || value.byteLength > maxBytes) return null;
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (mediaType === 'video/mp4' || mediaType === 'video/quicktime')
    return inspectMp4Lengths(bytes, maxBytes);
  // WebM has no edit lists.
  const seconds = mediaType === 'video/webm' ? inspectWebmDurationSeconds(bytes) : null;
  return seconds === null ? null : { durationSeconds: seconds, playingSeconds: seconds };
}

function inspectWavDurationSeconds(bytes: Buffer): number | null {
  if (bytes.length < 44) return null;
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  const riffEnd = 8 + bytes.readUInt32LE(4);
  if (riffEnd > bytes.length) return null;
  let offset = 12;
  let byteRate = 0;
  let dataBytes = 0;
  let chunks = 0;
  while (offset + 8 <= riffEnd) {
    if (++chunks > 4_096) return null;
    const chunkId = bytes.toString('ascii', offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > riffEnd) return null;
    if (chunkId === 'fmt ') {
      if (chunkSize < 16) return null;
      const audioFormat = bytes.readUInt16LE(dataStart);
      if (audioFormat !== 1 && audioFormat !== 3) return null;
      const numChannels = bytes.readUInt16LE(dataStart + 2);
      const sampleRate = bytes.readUInt32LE(dataStart + 4);
      const avgByteRate = bytes.readUInt32LE(dataStart + 8);
      const blockAlign = bytes.readUInt16LE(dataStart + 12);
      const bitsPerSample = bytes.readUInt16LE(dataStart + 14);
      if (
        numChannels <= 0 ||
        sampleRate <= 0 ||
        avgByteRate <= 0 ||
        bitsPerSample <= 0 ||
        bitsPerSample % 8 !== 0
      ) {
        return null;
      }
      const expectedBlockAlign = numChannels * (bitsPerSample / 8);
      const expectedByteRate = sampleRate * expectedBlockAlign;
      if (blockAlign !== expectedBlockAlign || avgByteRate !== expectedByteRate) return null;
      byteRate = avgByteRate;
    } else if (chunkId === 'data') {
      dataBytes += chunkSize;
    }
    offset = dataEnd + (chunkSize & 1);
  }
  if (offset !== riffEnd) return null;
  if (byteRate <= 0 || dataBytes <= 0) return null;
  const seconds = dataBytes / byteRate;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

const MP3_SAMPLE_RATES: Record<number, readonly [number, number, number]> = {
  3: [44_100, 48_000, 32_000], // MPEG 1
  2: [22_050, 24_000, 16_000], // MPEG 2
  0: [11_025, 12_000, 8_000], // MPEG 2.5
};

const MP3_BITRATES_KBPS: Record<string, readonly number[]> = {
  '3-3': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], // V1 L1
  '3-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], // V1 L2
  '3-1': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // V1 L3
  '2-3': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256], // V2/2.5 L1
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], // V2/2.5 L2/L3
};

function inspectMp3DurationSeconds(bytes: Buffer): number | null {
  if (bytes.length < 4) return null;
  let offset = 0;
  let end = bytes.length;
  // Skip optional ID3v2 header
  if (bytes.length >= 10 && bytes.toString('ascii', 0, 3) === 'ID3') {
    const flags = bytes[5]!;
    const b6 = bytes[6]!;
    const b7 = bytes[7]!;
    const b8 = bytes[8]!;
    const b9 = bytes[9]!;
    if ((b6 | b7 | b8 | b9) & 0x80) return null;
    const tagSize = (b6 << 21) | (b7 << 14) | (b8 << 7) | b9;
    offset = 10 + tagSize + (flags & 0x10 ? 10 : 0);
    if (offset >= end) return null;
  }
  // Exclude optional trailing ID3v1 tag (128 bytes)
  if (end - offset >= 128 && bytes.toString('ascii', end - 128, end - 125) === 'TAG') {
    end -= 128;
  }
  // Exclude optional trailing APEv2 tag (footer at end-32, optional 32-byte header)
  if (end - offset >= 32 && bytes.toString('ascii', end - 32, end - 24) === 'APETAGEX') {
    const apeSize = bytes.readUInt32LE(end - 20);
    const apeFlags = bytes.readUInt32LE(end - 12);
    const hasHeader = (apeFlags & 0x80000000) !== 0;
    const totalApeBytes = apeSize + (hasHeader ? 32 : 0);
    if (totalApeBytes >= 32 && totalApeBytes <= end - offset) {
      end -= totalApeBytes;
    }
  }
  let totalSeconds = 0;
  let frameCount = 0;
  while (offset + 4 <= end) {
    if (frameCount > 200_000) return null;
    const b0 = bytes[offset]!;
    const b1 = bytes[offset + 1]!;
    const b2 = bytes[offset + 2]!;
    if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) {
      return null;
    }
    const versionBits = (b1 >> 3) & 0x03;
    const layerBits = (b1 >> 1) & 0x03;
    const bitrateIdx = (b2 >> 4) & 0x0f;
    const sampleRateIdx = (b2 >> 2) & 0x03;
    const padding = (b2 >> 1) & 0x01;
    if (versionBits === 1 || layerBits === 0 || bitrateIdx === 0 || bitrateIdx === 15) return null;
    if (sampleRateIdx === 3) return null;
    const sampleRates = MP3_SAMPLE_RATES[versionBits];
    if (!sampleRates) return null;
    const sampleRate = sampleRates[sampleRateIdx]!;
    const vKey = versionBits === 3 ? '3' : '2';
    const lKey = versionBits === 3 ? String(layerBits) : layerBits === 3 ? '3' : '2';
    const bitrateKbps = MP3_BITRATES_KBPS[`${vKey}-${lKey}`]?.[bitrateIdx];
    if (!bitrateKbps) return null;
    const bitrate = bitrateKbps * 1_000;
    const samplesPerFrame =
      layerBits === 3 ? 384 : layerBits === 2 ? 1_152 : versionBits === 3 ? 1_152 : 576;
    const frameLength =
      layerBits === 3
        ? (Math.floor((12 * bitrate) / sampleRate) + padding) * 4
        : Math.floor(((samplesPerFrame / 8) * bitrate) / sampleRate) + padding;
    if (frameLength < 4 || offset + frameLength > end) return null;
    totalSeconds += samplesPerFrame / sampleRate;
    frameCount += 1;
    offset += frameLength;
  }
  if (offset !== end || frameCount < 1 || !Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return null;
  }
  return totalSeconds;
}

/**
 * Pure-JS, bounded container/frame audio duration probe for delivered WAV and MP3 audio outputs
 * (used for duration-billed audio settlement such as Seed Audio 1.5). Fails closed to `null`
 * on malformed, truncated, or unsupported containers.
 */
export function inspectAudioDurationSeconds(
  value: Uint8Array,
  mediaType: string,
  options?: { maxBytes?: number },
): number | null {
  const maxBytes = resolveProbeMaxBytes(options?.maxBytes);
  if (maxBytes === null || !value.byteLength || value.byteLength > maxBytes) return null;
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (mediaType === 'audio/wav') return inspectWavDurationSeconds(bytes);
  if (mediaType === 'audio/mpeg') return inspectMp3DurationSeconds(bytes);
  return null;
}

const MAX_VIDEO_DIMENSION = 16_384;

function inspectMp4VideoDimensions(
  bytes: Buffer,
  maxBytes: number,
): { width: number; height: number } | null {
  let boxes = 0;
  let ambiguous = false;
  let videoTrackCount = 0;
  let resolved: { width: number; height: number } | null = null;

  interface TrackDims {
    isVideo: boolean;
    tkhdDims: { width: number; height: number } | null;
    stsdDims: { width: number; height: number } | null;
    stsdAmbiguous: boolean;
  }

  function walk(start: number, end: number, depth: number, track: TrackDims | null): boolean {
    let offset = start;
    while (offset < end) {
      if (++boxes > 100_000 || offset + 8 > end) return false;
      let size = bytes.readUInt32BE(offset);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) return false;
        const extended = bytes.readBigUInt64BE(offset + 8);
        if (extended > BigInt(maxBytes)) return false;
        size = Number(extended);
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header || offset + size > end) return false;
      const type = ascii(bytes, offset + 4, 4);
      const bodyStart = offset + header;
      const bodyEnd = offset + size;

      if (type === 'trak') {
        if (depth >= 4) {
          ambiguous = true;
          return true;
        }
        const child: TrackDims = {
          isVideo: false,
          tkhdDims: null,
          stsdDims: null,
          stsdAmbiguous: false,
        };
        if (!walk(bodyStart, bodyEnd, depth + 1, child)) return false;
        if (child.isVideo) {
          videoTrackCount += 1;
          if (child.stsdAmbiguous) {
            ambiguous = true;
          } else {
            const pair =
              child.stsdDims && child.tkhdDims
                ? child.stsdDims.width * child.stsdDims.height >=
                  child.tkhdDims.width * child.tkhdDims.height
                  ? child.stsdDims
                  : child.tkhdDims
                : (child.stsdDims ?? child.tkhdDims);
            if (
              !pair ||
              pair.width <= 0 ||
              pair.height <= 0 ||
              pair.width > MAX_VIDEO_DIMENSION ||
              pair.height > MAX_VIDEO_DIMENSION
            ) {
              ambiguous = true;
            } else if (
              resolved &&
              (resolved.width !== pair.width || resolved.height !== pair.height)
            ) {
              ambiguous = true;
            } else {
              resolved = pair;
            }
          }
        }
      } else if (type === 'hdlr' && track && bodyEnd - bodyStart >= 12) {
        if (ascii(bytes, bodyStart + 8, 4) === 'vide') {
          track.isVideo = true;
        }
      } else if (type === 'tkhd' && track && bodyEnd - bodyStart >= 20) {
        const version = bytes[bodyStart]!;
        let rawW = 0;
        let rawH = 0;
        if (version === 0 && bodyEnd - bodyStart >= 84) {
          rawW = bytes.readUInt32BE(bodyStart + 76);
          rawH = bytes.readUInt32BE(bodyStart + 80);
        } else if (version === 1 && bodyEnd - bodyStart >= 96) {
          rawW = bytes.readUInt32BE(bodyStart + 88);
          rawH = bytes.readUInt32BE(bodyStart + 92);
        }
        const w = Math.ceil(rawW / 65_536);
        const h = Math.ceil(rawH / 65_536);
        if (w > 0 && h > 0 && w <= MAX_VIDEO_DIMENSION && h <= MAX_VIDEO_DIMENSION) {
          track.tkhdDims = { width: w, height: h };
        }
      } else if (type === 'stsd' && track && bodyEnd - bodyStart >= 16) {
        const entryCount = bytes.readUInt32BE(bodyStart + 4);
        let pos = bodyStart + 8;
        for (let i = 0; i < Math.min(entryCount, 16) && pos + 8 <= bodyEnd; i += 1) {
          const entrySize = bytes.readUInt32BE(pos);
          if (entrySize < 8 || pos + entrySize > bodyEnd) break;
          // VisualSampleEntry: 8-byte box header + 24-byte header fields -> uint16 width/height
          if (entrySize >= 36) {
            const w = bytes.readUInt16BE(pos + 32);
            const h = bytes.readUInt16BE(pos + 34);
            if (w > 0 && h > 0 && w <= MAX_VIDEO_DIMENSION && h <= MAX_VIDEO_DIMENSION) {
              if (track.stsdDims && (track.stsdDims.width !== w || track.stsdDims.height !== h)) {
                track.stsdAmbiguous = true;
              } else {
                track.stsdDims = { width: w, height: h };
              }
            }
          }
          pos += entrySize;
        }
      } else if (['moov', 'mdia', 'minf', 'stbl'].includes(type)) {
        if (depth >= 6) {
          ambiguous = true;
          return true;
        }
        if (!walk(bodyStart, bodyEnd, depth + 1, track)) return false;
      }
      offset = bodyEnd;
    }
    return offset === end;
  }

  if (!walk(0, bytes.length, 0, null)) return null;
  if (ambiguous || videoTrackCount === 0 || !resolved) return null;
  return resolved;
}

function inspectWebmVideoDimensions(bytes: Buffer): { width: number; height: number } | null {
  function vint(
    offset: number,
    end: number,
    id: boolean,
  ): { value: number; length: number; unknown: boolean } | null {
    if (offset >= end) return null;
    const first = bytes[offset];
    if (!first) return null;
    let length = 1;
    let mask = 0x80;
    while (!(first & mask)) {
      length++;
      mask >>= 1;
    }
    if (length > (id ? 4 : 8) || offset + length > end) return null;
    let value = BigInt(id ? first : first & (mask - 1));
    for (let i = 1; i < length; i++) value = (value << 8n) | BigInt(bytes[offset + i]!);
    const unknown = !id && value === (1n << BigInt(7 * length)) - 1n;
    if (!unknown && value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return { value: unknown ? 0 : Number(value), length, unknown };
  }

  function readUintBE(start: number, end: number): number | null {
    const len = end - start;
    if (len < 1 || len > 8) return null;
    let value = 0n;
    for (let i = start; i < end; i++) value = (value << 8n) | BigInt(bytes[i]!);
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  }

  let count = 0;
  let videoTrackCount = 0;
  let resolved: { width: number; height: number } | null = null;
  let ambiguous = false;

  function walkVideoElement(start: number, end: number): { width: number; height: number } | null {
    let offset = start;
    let pixelW: number | null = null;
    let pixelH: number | null = null;
    let displayW: number | null = null;
    let displayH: number | null = null;
    let displayUnit = 0;
    while (offset < end) {
      if (++count > 100_000) return null;
      const id = vint(offset, end, true);
      if (!id) return null;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return null;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return null;
      if (id.value === 0xb0) pixelW = readUintBE(content, next);
      else if (id.value === 0xba) pixelH = readUintBE(content, next);
      else if (id.value === 0x54b0) displayW = readUintBE(content, next);
      else if (id.value === 0x54ba) displayH = readUintBE(content, next);
      else if (id.value === 0x54b2) displayUnit = readUintBE(content, next) ?? 0;
      offset = next;
    }
    if (offset !== end || !pixelW || !pixelH) return null;
    const width = displayUnit === 0 && displayW ? Math.max(pixelW, displayW) : pixelW;
    const height = displayUnit === 0 && displayH ? Math.max(pixelH, displayH) : pixelH;
    if (width <= 0 || height <= 0 || width > MAX_VIDEO_DIMENSION || height > MAX_VIDEO_DIMENSION)
      return null;
    return { width, height };
  }

  function walkTrackEntry(start: number, end: number): boolean {
    let offset = start;
    let trackType: number | null = null;
    let dims: { width: number; height: number } | null = null;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;
      if (id.value === 0x83 && next - content === 1) trackType = bytes[content]!;
      else if (id.value === 0xe0) dims = walkVideoElement(content, next);
      offset = next;
    }
    if (offset !== end) return false;
    if (trackType === 1) {
      videoTrackCount += 1;
      if (!dims) {
        ambiguous = true;
      } else if (resolved && (resolved.width !== dims.width || resolved.height !== dims.height)) {
        ambiguous = true;
      } else {
        resolved = dims;
      }
    }
    return true;
  }

  function walkTracks(start: number, end: number): boolean {
    let offset = start;
    while (offset < end) {
      if (++count > 100_000) return false;
      const id = vint(offset, end, true);
      if (!id) return false;
      const size = vint(offset + id.length, end, false);
      if (!size || size.unknown) return false;
      const content = offset + id.length + size.length;
      const next = content + size.value;
      if (next > end) return false;
      if (id.value === 0xae && !walkTrackEntry(content, next)) return false;
      offset = next;
    }
    return offset === end;
  }

  if (bytes.length < 16 || bytes.readUInt32BE(0) !== 0x1a45dfa3) return null;
  let offset = 0;
  let segmentCount = 0;
  while (offset < bytes.length) {
    if (++count > 100_000) return null;
    const id = vint(offset, bytes.length, true);
    if (!id) return null;
    const size = vint(offset + id.length, bytes.length, false);
    if (!size) return null;
    const content = offset + id.length + size.length;
    const next = size.unknown ? bytes.length : content + size.value;
    if (next > bytes.length) return null;
    if (id.value === 0x18538067) {
      segmentCount += 1;
      if (segmentCount > 1) return null;
      let segOffset = content;
      while (segOffset < next) {
        if (++count > 100_000) return null;
        const childId = vint(segOffset, next, true);
        if (!childId) return null;
        const childSize = vint(segOffset + childId.length, next, false);
        if (!childSize) return null;
        const childContent = segOffset + childId.length + childSize.length;
        const childNext = childSize.unknown ? next : childContent + childSize.value;
        if (childNext > next) return null;
        if (childId.value === 0x1654ae6b && !walkTracks(childContent, childNext)) return null;
        segOffset = childNext;
      }
    }
    offset = next;
  }
  if (ambiguous || segmentCount !== 1 || videoTrackCount === 0 || !resolved) return null;
  return resolved;
}

/**
 * Pure-JS, bounded container-header video dimension probe used to determine source-derived
 * resolution tiers (e.g., Runway Seedance 2.5 video-edit/extend 720p vs 1080p) once media bytes
 * are frozen in private storage. Fails closed to `null` on ambiguous or unsupported containers.
 */
export function inspectInputVideoDimensions(
  value: Uint8Array,
  mediaType: string,
  options?: { maxBytes?: number },
): { width: number; height: number } | null {
  const maxBytes = resolveProbeMaxBytes(options?.maxBytes);
  if (maxBytes === null || !value.byteLength || value.byteLength > maxBytes) return null;
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (mediaType === 'video/mp4' || mediaType === 'video/quicktime')
    return inspectMp4VideoDimensions(bytes, maxBytes);
  if (mediaType === 'video/webm') return inspectWebmVideoDimensions(bytes);
  return null;
}

function inspectPngDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (
    bytes.length < 24 ||
    !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return null;
  }
  const size = bytes.readUInt32BE(8);
  const type = ascii(bytes, 12, 4);
  if (type !== 'IHDR' || size !== 13) return null;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width <= 0 || height <= 0 || !Number.isSafeInteger(width * height)) return null;
  return { width, height };
}

/** Whether a PNG can have transparent parts. Null when it cannot be read. */
export function inspectPngAlpha(value: Uint8Array, mediaType: string): boolean | null {
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (mediaType !== 'image/png' || !inspectPngDimensions(bytes)) return null;
  const colorType = bytes[25];
  if (colorType === 4 || colorType === 6) return true;
  // Without an alpha channel, a tRNS chunk before the pixels can still make colors transparent.
  for (let offset = 33; offset + 12 <= bytes.length; offset += bytes.readUInt32BE(offset) + 12) {
    const type = ascii(bytes, offset + 4, 4);
    if (type === 'tRNS') return true;
    if (type === 'IDAT') return false;
  }
  return null;
}

/** Phones store an upright photo on its side, with a note in its EXIF data to turn it by a quarter. */
function turnedByAQuarter(tiff: Buffer): boolean {
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return false;
  const read = (at: number, size: 2 | 4): number =>
    at + size > tiff.length
      ? 0
      : order === 'II'
        ? tiff.readUIntLE(at, size)
        : tiff.readUIntBE(at, size);
  const directory = read(4, 4);
  for (let index = 0; index < read(directory, 2); index++) {
    const entry = directory + 2 + index * 12;
    if (read(entry, 2) === 0x0112) return [5, 6, 7, 8].includes(read(entry + 8, 2));
  }
  return false;
}

/** The sides of a JPEG as people see it. */
function inspectJpegDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (
    bytes.length < 12 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[bytes.length - 2] !== 0xff ||
    bytes[bytes.length - 1] !== 0xd9
  ) {
    return null;
  }
  let offset = 2;
  let resolved: { width: number; height: number } | null = null;
  let turned: boolean | undefined;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0xd9 || offset + 2 > bytes.length) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const size = bytes.readUInt16BE(offset);
    if (size < 2 || offset + size > bytes.length) return null;
    if (
      [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(
        marker,
      )
    ) {
      if (size < 8) return null;
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      if (width <= 0 || height <= 0 || !Number.isSafeInteger(width * height)) return null;
      if (resolved && (resolved.width !== width || resolved.height !== height)) return null;
      resolved = { width, height };
    }
    // The first one counts, as in browsers.
    if (marker === 0xe1 && size >= 8 && ascii(bytes, offset + 2, 6) === 'Exif\0\0')
      turned ??= turnedByAQuarter(bytes.subarray(offset + 8, offset + size));
    if (marker === 0xda)
      return resolved && turned ? { width: resolved.height, height: resolved.width } : resolved;
    offset += size;
  }
  return null;
}

function inspectWebpDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (
    bytes.length < 20 ||
    ascii(bytes, 0, 4) !== 'RIFF' ||
    ascii(bytes, 8, 4) !== 'WEBP' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  ) {
    return null;
  }
  let offset = 12;
  let vp8xDims: { width: number; height: number } | null = null;
  let bitstreamDims: { width: number; height: number } | null = null;
  while (offset + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(offset + 4);
    if (offset + 8 + size > bytes.length) return null;
    const type = ascii(bytes, offset, 4);
    if (type === 'VP8X' && size >= 10) {
      const width =
        1 + (bytes[offset + 12]! | (bytes[offset + 13]! << 8) | (bytes[offset + 14]! << 16));
      const height =
        1 + (bytes[offset + 15]! | (bytes[offset + 16]! << 8) | (bytes[offset + 17]! << 16));
      if (width <= 0 || height <= 0 || !Number.isSafeInteger(width * height)) return null;
      vp8xDims = { width, height };
    } else if (
      type === 'VP8 ' &&
      size >= 10 &&
      bytes[offset + 11] === 0x9d &&
      bytes[offset + 12] === 0x01 &&
      bytes[offset + 13] === 0x2a
    ) {
      const width = bytes.readUInt16LE(offset + 14) & 0x3fff;
      const height = bytes.readUInt16LE(offset + 16) & 0x3fff;
      if (width > 0 && height > 0 && Number.isSafeInteger(width * height)) {
        bitstreamDims = { width, height };
      }
    } else if (type === 'VP8L' && size >= 5 && bytes[offset + 8] === 0x2f) {
      const bits = bytes.readUInt32LE(offset + 9);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >>> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0 && Number.isSafeInteger(width * height)) {
        bitstreamDims = { width, height };
      }
    }
    offset += 8 + size + (size % 2);
  }
  if (offset !== bytes.length) return null;
  return vp8xDims ?? bitstreamDims;
}

/**
 * Pure-JS, bounded image-header dimension probe (PNG IHDR, JPEG SOF, WebP VP8X/VP8/VP8L) used to
 * measure input megapixels for pixel-billed managed routes (e.g., Clarity Upscaler, Replicate Grok
 * image-edit). Fails closed to `null` on ambiguous or unsupported containers.
 */
export function inspectInputImageDimensions(
  value: Uint8Array,
  mediaType: string,
  options?: { maxBytes?: number },
): { width: number; height: number } | null {
  const maxBytes = resolveProbeMaxBytes(options?.maxBytes);
  if (maxBytes === null || !value.byteLength || value.byteLength > maxBytes) return null;
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (mediaType === 'image/png') return inspectPngDimensions(bytes);
  if (mediaType === 'image/jpeg') return inspectJpegDimensions(bytes);
  if (mediaType === 'image/webp') return inspectWebpDimensions(bytes);
  return null;
}
