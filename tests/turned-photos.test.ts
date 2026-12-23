import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createEngine, inspectInputImageDimensions } from '@media-router/engine';
import { createDefaultAdapters } from '../packages/engine/src/providers.js';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine.js';
import {
  pngFixture,
  privateReadyInputFixture,
  privateStorageFixture,
} from './helpers/private-storage.js';

const segment = (marker: number, data: Buffer) =>
  Buffer.concat([
    Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]),
    data,
  ]);
/** The note about the orientation, in either byte order, or with one part of it broken. */
const exif = (
  orientation: number,
  broken: Record<string, number | string> = {},
  little = false,
) => {
  const { order = little ? 'II' : 'MM', directory = 8, entries = 1, tag = 0x0112 } = broken;
  const tiff = Buffer.alloc(26);
  const write = (value: number, at: number, size: number) =>
    little ? tiff.writeUIntLE(value, at, size) : tiff.writeUIntBE(value, at, size);
  tiff.write(String(order), 0, 'latin1');
  write(42, 2, 2);
  write(Number(directory), 4, 4);
  write(Number(entries), 8, 2);
  write(Number(tag), 10, 2);
  write(3, 12, 2);
  write(1, 14, 4);
  write(orientation, 18, 2);
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]));
};
const jpeg = (width: number, height: number, ...segments: Buffer[]) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...segments,
    segment(
      0xc0,
      Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 17, 0]),
    ),
    segment(0xda, Buffer.alloc(0)),
    Buffer.from([0, 0xff, 0xd9]),
  ]);

const measured = (...segments: Buffer[]) =>
  inspectInputImageDimensions(jpeg(4000, 3000, ...segments), 'image/jpeg');
const stored = { width: 4000, height: 3000 };
const turned = { width: 3000, height: 4000 };

describe('A photo that a phone stored on its side', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('is measured as people see it: orientation %s', (value) => {
    for (const little of [false, true])
      expect(measured(exif(value, {}, little))).toEqual(value < 5 ? stored : turned);
  });

  it('has its orientation in one segment, which can follow others', () => {
    const [jfif, profile] = [segment(0xe0, Buffer.alloc(14)), segment(0xe2, Buffer.alloc(65_000))];
    expect(measured(jfif, profile, profile, exif(6))).toEqual(turned);
    // Browsers take the first one too.
    expect(measured(exif(1), exif(6))).toEqual(stored);
    const comment = segment(0xfe, exif(6).subarray(4));
    expect(measured(comment)).toEqual(stored);
  });

  it.each([
    ['none', Buffer.alloc(0)],
    ['no entries', exif(6, { entries: 0 })],
    ['another entry, and a count that does not fit', exif(6, { tag: 0x0100, entries: 65_535 })],
    ['a directory far outside', exif(6, { directory: 0xffff_fff0 })],
    ['no byte order', exif(6, { order: '??' })],
    ['an unknown orientation', exif(9)],
    ['nothing but its name', segment(0xe1, Buffer.from('Exif\0\0', 'latin1'))],
  ])('keeps the stored sides when the EXIF data has %s', (_name, data) => {
    expect(measured(data)).toEqual(stored);
  });

  it.skipIf(!process.env.TEST_DATABASE_URL)('keeps its shape in an edit', async () => {
    const database = await isolatedEngineDatabase(process.env.TEST_DATABASE_URL!, 'turned');
    const ratios: unknown[] = [];
    const engine = database.bind(
      createEngine({
        databaseUrl: database.databaseUrl,
        vaultKey: '33'.repeat(32),
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        delivery: { download: async () => pngFixture(8, 8) },
        adapters: createDefaultAdapters({
          env: { RUNWAYML_API_SECRET: 'test' },
          fetch: async (_url, init) => {
            if (init?.method === 'POST') ratios.push(JSON.parse(String(init.body)).ratio);
            const output = ['https://runway.example.com/out.png'];
            return Response.json({ id: 'task', status: 'SUCCEEDED', output });
          },
        }),
      }),
    );
    try {
      await engine.initialize();
      const workspaceId = `turned-${randomUUID()}`;
      await engine.ensureWorkspace(workspaceId, 10_000_000);
      for (const orientation of [1, 6]) {
        const { assetKey } = await privateReadyInputFixture(
          engine,
          workspaceId,
          'image/jpeg' as 'image/png',
          jpeg(1920, 1088, exif(orientation)),
        );
        const { id } = await engine.submit({
          workspaceId,
          idempotencyKey: randomUUID(),
          input: {
            modelId: 'openai/gpt-image-2.5-flare',
            routeId: 'runway-undisclosed/openai-gpt-image-2.5-flare',
            operation: 'image-edit',
            billing: 'managed',
            input: { prompt: 'Warm light', references: [{ type: 'image', asset: { assetKey } }] },
          },
        });
        await workUntilJob(engine, workspaceId, id, ({ status }) => status === 'succeeded', 20);
      }
      expect(ratios).toEqual(['1920:1088', '1088:1920']);
    } finally {
      await engine.close();
      await database.close();
    }
  });
});
