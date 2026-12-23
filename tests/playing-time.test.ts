import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerationArguments, Operation } from '@media-router/contracts';
import {
  inspectInputVideoDurationSeconds,
  inspectInputVideoLengths,
} from '../packages/engine/src/input-media.js';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { mp4Fixture, type Mp4Track } from './helpers/mp4.js';

// A clip that was cut without encoding it again keeps the frames back to the last keyframe, and an
// edit list hides them. Money counts all frames, the limits of the suppliers only what plays.
describe('Playing time of an MP4 or MOV', () => {
  // The first three are the boxes that ffmpeg wrote with -c copy and with 8 kHz sound.
  it.each<[string, number, Mp4Track[], number, number]>([
    [
      'cut from a phone clip',
      384_000,
      [
        { scale: 15_360, samples: [[459, 512]], edits: [[5_683_200, 7_680]] },
        { scale: 48_000, samples: [[719, 1_024]], edits: [[5_690_880, 24_896]] },
      ],
      15.339,
      14.82,
    ],
    [
      'cut far from a keyframe',
      384_000,
      [{ scale: 15_360, samples: [[690, 512]], edits: [[5_376_000, 138_240]] }],
      23,
      14,
    ],
    [
      'silence before 8 kHz sound',
      24_000,
      [
        { scale: 12_288, samples: [[360, 512]], edits: [[360_000, 0]] },
        // prettier-ignore
        { scale: 8_000, samples: [[118, 1_024], [1, 192]], edits: [[360_000, 1_024]] },
      ],
      15.128,
      15,
    ],
    [
      'only one track has an edit list',
      1_000,
      [
        { scale: 1_000, samples: [[16, 1_000]], edits: [[14_000, 2_000]] },
        { scale: 1_000, samples: [[15, 1_000]] },
      ],
      16,
      15,
    ],
    [
      'starts with half a second of nothing',
      1_000,
      // prettier-ignore
      [{ scale: 1_000, samples: [[6, 1_000]], edits: [[500, -1], [5_000, 1_000]] }],
      6,
      5.5,
    ],
    [
      'frames out of order and no edit list',
      1_000,
      [{ scale: 1_000, samples: [[5, 1_000]], offsets: [[5, 80]] }],
      5.08,
      5,
    ],
    ['no edit list', 1_000, [{ scale: 1_000, samples: [[5, 1_000]] }], 5, 5],
    // Chapters, timecode and subtitles keep their old length when a film is cut.
    ...(['text', 'tmcd', 'sbtl'] as const).map(
      (kind): [string, number, Mp4Track[], number, number] => [
        `a longer ${kind} track`,
        1_000,
        [
          { scale: 1_000, samples: [[16, 1_000]], edits: [[15_000, 1_000]] },
          { scale: 1_000, samples: [[15, 1_000]] },
          { kind, scale: 1_000, samples: [[70, 1_000]] },
          { kind, scale: 1_000, samples: [[60, 1_000]], edits: [[60_000, 0]] },
        ],
        70,
        15,
      ],
    ),
    ['no picture or sound', 1_000, [{ kind: 'text', scale: 1_000, samples: [[7, 1_000]] }], 7, 7],
    [
      'an edit list longer than the frames',
      1_000,
      [{ scale: 1_000, samples: [[45, 1_000]], edits: [[45_212, 80]] }],
      45.212,
      45,
    ],
    [
      'a part that plays twice',
      1_000,
      // prettier-ignore
      [{ scale: 1_000, samples: [[5, 1_000]], edits: [[5_000, 0], [5_000, 0]] }],
      10,
      10,
    ],
  ])('%s', (_name, movieScale, tracks, durationSeconds, playingSeconds) => {
    const bytes = mp4Fixture(movieScale, tracks);
    const lengths = inspectInputVideoLengths(bytes, 'video/mp4')!;
    expect(lengths.durationSeconds).toBeCloseTo(durationSeconds, 3);
    expect(lengths.playingSeconds).toBeCloseTo(playingSeconds, 3);
    // What money counts.
    expect(inspectInputVideoDurationSeconds(bytes, 'video/mp4')).toBe(lengths.durationSeconds);
  });

  it('does not guess when an edit list is unclear', () => {
    const track = { scale: 1_000, samples: [[5, 1_000]], edits: [[0, 0]] } satisfies Mp4Track;
    expect(inspectInputVideoLengths(mp4Fixture(1_000, [track]), 'video/mp4')).toBeNull();
  });
});

describe('Length limits', () => {
  const issue = (
    adapter: string,
    modelId: string,
    operation: Operation,
    files: Partial<MeasuredInput>[],
    input: GenerationArguments = {},
  ) => {
    const route = catalog.routes.find(
      (item) =>
        item.adapter === adapter && item.modelId === modelId && item.operations.includes(operation),
    )!;
    const manifest = files.map((file, index) => ({
      path: operation === 'video-edit' ? 'sourceVideo' : `references[${index}].asset`,
      type: 'video' as const,
      mediaType: 'video/mp4',
      byteLength: 1_000_000,
      width: 1280,
      height: 720,
      ...file,
    }));
    return inputMediaIssue(route, operation, manifest, input)?.message;
  };
  const clip = (durationSeconds: number, playingSeconds?: number) => ({
    durationSeconds,
    ...(playingSeconds === undefined ? {} : { playingSeconds }),
  });
  const seedance = ['byteplus', 'bytedance/seedance-2.0', 'reference-to-video'] as const;
  const grok = ['fal', 'xai/grok-imagine-video', 'video-edit'] as const;

  it.each([
    // ffmpeg -t 15 -c copy often leaves a few frames more, 15.17 seconds in all.
    ['each file', seedance, [clip(23.02, 15.17)], [clip(23.02, 15.3)], /15\.3 seconds/],
    ['the least for each file', seedance, [clip(3.5, 1.83)], [clip(3.5, 1.7)], /1\.7 seconds/],
    ['a file stored without a playing time', seedance, [clip(15)], [clip(15.3)], /15\.3 seconds/],
    [
      'all files together',
      seedance,
      [clip(9, 7), clip(9, 8)],
      [clip(9, 7), clip(9)],
      /16 seconds in total/,
    ],
    ['a check of its own', grok, [clip(8.92, 8.15)], [clip(8.92, 8.5)], /8\.5 seconds/],
  ] as const)('count what plays: %s', (_name, route, good, bad, message) => {
    expect(issue(...route, [...good])).toBeUndefined();
    expect(issue(...route, [...bad])).toMatch(message);
  });
});
