/**
 * Strict, pure-TypeScript glTF 2.0 binary (.glb) container validator.
 *
 * Verifies the 12-byte Khronos glTF 2.0 header and 4-byte-aligned chunk framing without
 * invoking `JSON.parse()` or following external buffer URIs (plain JSON `.gltf` files are
 * deliberately rejected to prevent external-URI SSRF/exfiltration).
 */
const GLTF_MAGIC = 0x46546c67; // "glTF" little-endian
const GLTF_VERSION_2 = 2;
const CHUNK_TYPE_JSON = 0x4e4f534a; // "JSON" little-endian
const CHUNK_TYPE_BIN = 0x004e4942; // "BIN\0" little-endian
const MAX_GLB_CHUNKS = 32;
const MAX_GLB_JSON_CHUNK_BYTES = 16 * 1024 * 1024;

function isAsciiWhitespace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

export interface GlbHeaderInfo {
  version: 2;
  byteLength: number;
  jsonChunkLength: number;
  binChunkLength: number;
  chunkCount: number;
}

export function inspectGlbHeader(value: Uint8Array): GlbHeaderInfo | null {
  const byteLength = value.byteLength;
  // Minimum valid GLB: 12B header + 8B JSON chunk header + 4B JSON payload ("{}  ") = 24 bytes.
  if (byteLength < 24 || byteLength % 4 !== 0) return null;

  const view = new DataView(value.buffer, value.byteOffset, byteLength);
  if (view.getUint32(0, true) !== GLTF_MAGIC) return null;
  if (view.getUint32(4, true) !== GLTF_VERSION_2) return null;
  if (view.getUint32(8, true) !== byteLength) return null;

  let offset = 12;
  let chunkCount = 0;
  let jsonChunkLength = 0;
  let binChunkLength = 0;
  let sawBin = false;

  while (offset < byteLength) {
    if (chunkCount >= MAX_GLB_CHUNKS || offset + 8 > byteLength) return null;
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLength;
    if (chunkLength === 0 || chunkLength % 4 !== 0 || dataEnd > byteLength) return null;

    if (chunkCount === 0) {
      if (chunkType !== CHUNK_TYPE_JSON || chunkLength > MAX_GLB_JSON_CHUNK_BYTES) return null;
      let start = dataStart;
      let end = dataEnd - 1;
      while (start <= end && isAsciiWhitespace(value[start]!)) start++;
      while (end >= start && isAsciiWhitespace(value[end]!)) end--;
      if (start >= end || value[start] !== 0x7b || value[end] !== 0x7d) return null;
      // Reject embedded NUL bytes inside the JSON chunk (glTF JSON chunks are space-padded UTF-8).
      for (let i = start; i <= end; i++) {
        if (value[i] === 0x00) return null;
      }
      jsonChunkLength = chunkLength;
    } else if (chunkType === CHUNK_TYPE_JSON) {
      return null;
    } else if (chunkType === CHUNK_TYPE_BIN) {
      if (sawBin) return null;
      sawBin = true;
      binChunkLength = chunkLength;
    }

    offset = dataEnd;
    chunkCount += 1;
  }

  if (offset !== byteLength || chunkCount < 1) return null;
  return {
    version: 2,
    byteLength,
    jsonChunkLength,
    binChunkLength,
    chunkCount,
  };
}

export function isValidGlb(value: Uint8Array): boolean {
  return inspectGlbHeader(value) !== null;
}
