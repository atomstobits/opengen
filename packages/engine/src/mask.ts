import { crc32, deflate, inflate } from 'node:zlib';
import { promisify } from 'node:util';
import { SubmissionRejected } from './adapters.js';
import type { readPublicAsset } from './output.js';

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
/** How many values a PNG pixel has, by color type. */
const pngChannels: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** The passes of an interlaced PNG: the first column and row, then the step to the next ones. */
const pngPasses = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'latin1');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, data.length + 8)), data.length + 8);
  return chunk;
}

/** The value that the row filter of a PNG took away from a byte. */
function pngPrediction(filter: number, left: number, up: number, corner: number): number {
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  if (filter !== 4) throw new Error('Unknown PNG row filter.');
  const guess = left + up - corner;
  const byLeft = Math.abs(guess - left);
  const byUp = Math.abs(guess - up);
  const byCorner = Math.abs(guess - corner);
  return byLeft <= byUp && byLeft <= byCorner ? left : byUp <= byCorner ? up : corner;
}

/** A PNG that is white where the given one is see-through and black elsewhere, or null if nowhere. */
export async function whiteWhereClear(file: Buffer): Promise<Buffer | null> {
  if (!file.subarray(0, 8).equals(pngSignature)) return null;
  const chunks = new Map<string, Buffer[]>();
  for (let at = 8; at + 12 <= file.length;) {
    const end = at + 8 + file.readUInt32BE(at);
    const type = file.toString('latin1', at + 4, at + 8);
    const data = file.subarray(at + 8, end);
    const same = chunks.get(type);
    if (same) same.push(data);
    else chunks.set(type, [data]);
    at = end + 4;
  }
  const header = chunks.get('IHDR')?.[0];
  const clearColors = chunks.get('tRNS')?.[0];
  if (header?.length !== 13) throw new Error('The PNG has no header.');
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const [depth, colorType] = [header[8]!, header[9]!];
  const channels = pngChannels[colorType];
  if (!channels || !width || !height || ![1, 2, 4, 8, 16].includes(depth))
    throw new Error('The PNG header is not valid.');
  const hasAlpha = colorType === 4 || colorType === 6;
  if (!hasAlpha && !clearColors) return null;

  const rowBytes = (columns: number) => Math.ceil((columns * channels * depth) / 8);
  const passes = (header[12] ? pngPasses : [[0, 0, 1, 1] as const])
    .map(([x, y, across, down]) => ({
      x,
      y,
      across,
      down,
      columns: Math.ceil((width - x) / across),
      rows: Math.ceil((height - y) / down),
    }))
    .filter(({ columns, rows }) => columns > 0 && rows > 0);
  const size = passes.reduce((sum, { columns, rows }) => sum + (rowBytes(columns) + 1) * rows, 0);
  const maxOutputLength = 256 * 1024 * 1024;
  if (size > maxOutputLength || width * height > maxOutputLength / 4)
    throw new Error('The PNG is too large.');
  const pixels = await promisify(inflate)(Buffer.concat(chunks.get('IDAT') ?? []), {
    maxOutputLength,
  });
  if (pixels.length < size) throw new Error('The PNG is cut short.');

  const value = (row: Buffer, index: number) =>
    depth === 8
      ? row[index]!
      : depth === 16
        ? row.readUInt16BE(index * 2)
        : (row[(index * depth) >> 3]! >> (8 - depth - ((index * depth) & 7))) & ((1 << depth) - 1);
  const half = 2 ** (depth - 1);
  const isClear = (row: Buffer, column: number) => {
    const first = column * channels;
    if (hasAlpha) return value(row, first + channels - 1) < half;
    if (colorType === 3) return (clearColors![value(row, column)] ?? 255) < 128;
    for (let channel = 0; channel < channels; channel += 1)
      if (value(row, first + channel) !== clearColors!.readUInt16BE(channel * 2)) return false;
    return true;
  };

  // Each row starts with the number of its filter, and 0 stands for none.
  const mask = Buffer.alloc((width + 1) * height);
  const back = Math.max(1, (channels * depth) >> 3);
  let found = false;
  let at = 0;
  for (const { x, y, across, down, columns, rows } of passes) {
    let above = Buffer.alloc(rowBytes(columns));
    for (let line = 0; line < rows; line += 1) {
      const filter = pixels[at]!;
      const row = pixels.subarray(at + 1, at + 1 + above.length);
      at += above.length + 1;
      if (filter)
        for (let index = 0; index < row.length; index += 1)
          row[index]! += pngPrediction(
            filter,
            index < back ? 0 : row[index - back]!,
            above[index]!,
            index < back ? 0 : above[index - back]!,
          );
      for (let column = 0; column < columns; column += 1)
        if (isClear(row, column)) {
          mask[(y + line * down) * (width + 1) + 1 + x + column * across] = 255;
          found = true;
        }
      above = row;
    }
  }
  if (!found) return null;
  const grayHeader = Buffer.from(header);
  grayHeader.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([
    pngSignature,
    pngChunk('IHDR', grayHeader),
    pngChunk('IDAT', await promisify(deflate)(mask)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Our masks are see-through where the picture may change. For a supplier that wants white there,
 * this gives a black and white copy, or the URL itself when nothing in the file is see-through.
 */
export async function whiteMaskUrl(
  supplier: string,
  url: string,
  readAsset: typeof readPublicAsset,
): Promise<string> {
  try {
    const { bytes } = await readAsset(url, { maxBytes: 100 * 1024 * 1024 });
    const mask = await whiteWhereClear(bytes);
    return mask ? `data:image/png;base64,${mask.toString('base64')}` : url;
  } catch {
    throw new SubmissionRejected(
      `The mask could not be read, so nothing was sent to ${supplier}. Check that its URL opens a valid PNG, and try again.`,
      {
        failureCategory: 'invalid',
        providerCode: 'media_download_failed',
        field: 'input.mask',
        verifiedZeroBill: true,
      },
    );
  }
}
