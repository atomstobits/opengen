import { GUIDE_TRANSFER, storeGuideText, takeGuideText } from '../apps/web/app/guide-transfer';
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

it('preserves allowlisted reverse-video-preview source tag and drops arbitrary untrusted sources', () => {
  const storage = new MemoryStorage();
  const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
  writePlaygroundPrefill(
    {
      modelId: 'kling/kling-image-4.0',
      operation: 'text-to-image',
      prompt: 'Midnight coffee frame',
      settings: { routeId },
      source: 'reverse-video-preview',
    },
    storage,
  );
  expect(
    consumePlaygroundPrefill('kling/kling-image-4.0', 'text-to-image', storage, routeId),
  ).toEqual({
    modelId: 'kling/kling-image-4.0',
    operation: 'text-to-image',
    prompt: 'Midnight coffee frame',
    settings: { routeId },
    source: 'reverse-video-preview',
  });

  // Tampered or unknown source tags are ignored.
  storage.setItem(
    PLAYGROUND_PREFILL_KEY,
    JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      modelId: 'kling/kling-image-4.0',
      operation: 'text-to-image',
      prompt: 'Tampered source',
      source: 'injected-banner',
    }),
  );
  expect(consumePlaygroundPrefill('kling/kling-image-4.0', 'text-to-image', storage)).toEqual({
    modelId: 'kling/kling-image-4.0',
    operation: 'text-to-image',
    prompt: 'Tampered source',
  });
});

describe('inline docs editor to Playground', () => {
  const session = {
    authenticated: true,
    workspaceId: 'one',
    recoveryScope: 'owner',
    scopes: ['generate', 'read'],
  };
  const path = '/playground?model=openai%2Fgpt-image-2&operation=text-to-image&sample=v1%3A1K';
  const text = '  A private 🌿\nsecond line  ';
  it('keeps the prompt out of the URL, preserves exact input and accepts it once', () => {
    const storage = new MemoryStorage();
    const target = storeGuideText(path, text, session, storage)!;
    expect(target).toMatch(/#guide-[0-9a-f]{32}$/);
    expect(target).not.toContain('private');
    expect(takeGuideText(target, { ...session, scopes: ['read', 'generate'] }, storage)).toBe(text);
    expect(takeGuideText(target, session, storage)).toBeUndefined();
    expect(storage.length).toBe(0);
  });
  it('rejects a different workspace, session, permission set, public sample, or expired marker', () => {
    const storage = new MemoryStorage();
    for (const other of [
      { ...session, workspaceId: 'two' },
      { ...session, recoveryScope: 'other' },
      { ...session, scopes: ['read'] },
      { authenticated: false },
    ]) {
      const target = storeGuideText(path, text, session, storage)!;
      expect(takeGuideText(target, other, storage)).toBeUndefined();
      expect(storage.length).toBe(0);
    }
    const target = storeGuideText(path, text, session, storage)!;
    expect(takeGuideText(target.replace('1K', '2K'), session, storage)).toBeUndefined();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const value = storeGuideText(path, text, session, storage)!;
      now.mockReturnValue(62000);
      expect(takeGuideText(value, session, storage)).toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });
  it('ignores invalid state, incomplete sessions and blank text and clears abandoned edits on sign-out', () => {
    const storage = new MemoryStorage();
    expect(storeGuideText(path, text, { authenticated: true }, storage)).toBeUndefined();
    expect(
      storeGuideText(path, text, { ...session, checkingAuthority: true }, storage),
    ).toBeUndefined();
    expect(storeGuideText(path, '  ', session, storage)).toBeUndefined();
    storage.setItem(GUIDE_TRANSFER, '{bad-json');
    expect(takeGuideText(path, session, storage)).toBeUndefined();
    const target = storeGuideText(path, text, { authenticated: false }, storage)!;
    clearPlaygroundPrefill(storage);
    expect(takeGuideText(target, { authenticated: false }, storage)).toBeUndefined();
  });
});
