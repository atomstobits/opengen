/** One track. Every list has the pairs of the box: count and length, or length and start. */
export interface Mp4Track {
  /** The handler: picture first and then sound when left out. */
  kind?: 'vide' | 'soun' | 'text' | 'tmcd' | 'sbtl';
  /** Ticks a second in this track. */
  scale: number;
  samples: [count: number, ticks: number][];
  /** How much later than its turn a frame is shown. */
  offsets?: [count: number, ticks: number][];
  /** Length in ticks of the movie, and the first tick of the track, or -1 for nothing. */
  edits?: [ticks: number, start: number][];
}

/** An MP4 with real length boxes and no real frames. */
export function mp4Fixture(movieScale: number, tracks: Mp4Track[]): Buffer {
  const box = (type: string, ...parts: Buffer[]) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0));
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, ...parts]);
  };
  const words = (...values: number[]) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => bytes.writeInt32BE(value | 0, index * 4));
    return bytes;
  };
  const table = (rows: number[][]) => words(0, rows.length, ...rows.flat());
  const total = (rows: number[][]) =>
    rows.reduce((sum, [count, ticks]) => sum + count! * ticks!, 0);
  return Buffer.concat([
    box('ftyp', Buffer.from('isom'), words(0)),
    box(
      'moov',
      box('mvhd', words(0, 0, 0, movieScale, 0)),
      ...tracks.map(({ kind, scale, samples, offsets, edits }, index) =>
        box(
          'trak',
          // The third word is the speed, 1.
          ...(edits
            ? [box('edts', box('elst', table(edits.map((edit) => [...edit, 0x10000]))))]
            : []),
          box(
            'mdia',
            box('mdhd', words(0, 0, 0, scale, total(samples), 0)),
            box(
              'hdlr',
              words(0, 0),
              Buffer.from(kind ?? (index ? 'soun' : 'vide')),
              words(0, 0, 0),
            ),
            box(
              'minf',
              // QuickTime names the kind of storage here, in a box of the same type.
              box('hdlr', words(0, 0), Buffer.from('url '), words(0, 0, 0)),
              box(
                'stbl',
                box('stts', table(samples)),
                ...(offsets ? [box('ctts', table(offsets))] : []),
              ),
            ),
          ),
        ),
      ),
    ),
    box('mdat', Buffer.from([0])),
  ]);
}
