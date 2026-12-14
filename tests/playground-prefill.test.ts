import { describe, expect, it, vi } from 'vitest';
import {
  clearPlaygroundPrefill,
  consumePlaygroundPrefill,
  PLAYGROUND_PREFILL_KEY,
  writePlaygroundPrefill,
} from '../apps/web/app/playground-prefill';

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

describe('playground prompt prefill handoff', () => {
  it('stores and consumes a matching model/operation prompt at most once', () => {
    const storage = new MemoryStorage();
    writePlaygroundPrefill(
      {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        prompt: '  Neon rain over Tokyo alley  ',
      },
      storage,
    );

    expect(consumePlaygroundPrefill('alibaba/wan-3.0', 'text-to-video', storage)).toBeNull();
    expect(storage.getItem(PLAYGROUND_PREFILL_KEY)).not.toBeNull();

    expect(
      consumePlaygroundPrefill('bytedance/seedance-2.5', 'image-to-video', storage),
    ).toBeNull();
    expect(storage.getItem(PLAYGROUND_PREFILL_KEY)).not.toBeNull();

    expect(consumePlaygroundPrefill('bytedance/seedance-2.5', 'text-to-video', storage)).toEqual({
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      prompt: 'Neon rain over Tokyo alley',
    });
    expect(storage.getItem(PLAYGROUND_PREFILL_KEY)).toBeNull();
    expect(consumePlaygroundPrefill('bytedance/seedance-2.5', 'text-to-video', storage)).toBeNull();
  });

  it('drops expired, corrupted, or blank prefills and clears cleanly on sign-out', () => {
    const storage = new MemoryStorage();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      writePlaygroundPrefill(
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          prompt: 'Timed prompt',
        },
        storage,
      );
      nowSpy.mockReturnValue(1_000_000 + 16 * 60 * 1000);
      expect(
        consumePlaygroundPrefill('bytedance/seedance-2.5', 'text-to-video', storage),
      ).toBeNull();
      expect(storage.getItem(PLAYGROUND_PREFILL_KEY)).toBeNull();

      storage.setItem(PLAYGROUND_PREFILL_KEY, '{bad-json');
      expect(
        consumePlaygroundPrefill('bytedance/seedance-2.5', 'text-to-video', storage),
      ).toBeNull();
      expect(storage.getItem(PLAYGROUND_PREFILL_KEY)).toBeNull();

      writePlaygroundPrefill(
        {
          modelId: 'bytedance/seedance-2.5',
          prompt: 'To be cleared',
        },
        storage,
      );
      clearPlaygroundPrefill(storage);
      expect(storage.getItem(PLAYGROUND_PREFILL_KEY)).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });
});

it('matches a homepage preset only to the selected route and drops untrusted settings', () => {
  const storage = new MemoryStorage();
  const modelId = 'bytedance/seedance-2.5';
  const operation = 'text-to-video';
  const settings = { routeId: 'pinned', resolution: '720p', duration: 10, audio: true };
  writePlaygroundPrefill({ modelId, operation, prompt: 'Sample', settings }, storage);
  const record = JSON.parse(storage.getItem(PLAYGROUND_PREFILL_KEY)!);
  record.settings.billing = 'byok';
  record.settings.previousJobId = 'private';
  storage.setItem(PLAYGROUND_PREFILL_KEY, JSON.stringify(record));
  expect(consumePlaygroundPrefill(modelId, operation, storage, 'different')).toBeNull();
  expect(consumePlaygroundPrefill(modelId, operation, storage, 'pinned')?.settings).toEqual(
    settings,
  );
  expect(consumePlaygroundPrefill(modelId, operation, storage, 'pinned')).toBeNull();
});
