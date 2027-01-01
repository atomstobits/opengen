import { describe, it, expect } from 'vitest';
import { saveRemix, takeRemix } from '../apps/web/app/skills/remix-session';
import { DEFAULT_REVERSE_VIDEO_BRIEF as input } from '../apps/web/app/skills/skill-catalog-ui';

function tab() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    removeItem: (k: string) => data.delete(k),
    setItem: (k: string, v: string) => data.set(k, v),
    data,
  } as unknown as Storage & { data: Map<string, string> };
}
describe('tab-scoped remix handoff', () => {
  it('only resumes the active inputs once in the initiating tab and excludes spending options', () => {
    const current = tab();
    const id = saveRemix(current, '/skills', { ...input, sourceMode: 'local' });
    expect(takeRemix(tab(), '/skills', id)).toBeNull();
    expect(takeRemix(current, '/skills', 'other')).toBeNull();
    expect(takeRemix(current, '/skills/reverse-video', id)).toBeNull();
    const restored = takeRemix(current, '/skills', id);
    expect(restored).toMatchObject({
      sourceMode: 'local',
      sourceUrl: '',
      localFileHint: input.localFileHint,
      brief: input.brief,
    });
    expect(restored).not.toHaveProperty('budgetCap');
    expect(restored).not.toHaveProperty('autoInspect');
    expect(takeRemix(current, '/skills', id)).toBeNull();

    const inspectId = saveRemix(current, '/skills/reverse-video', input, { autoInspect: true });
    const restoredInspect = takeRemix(current, '/skills/reverse-video', inspectId);
    expect(restoredInspect).toMatchObject({
      sourceMode: 'url',
      sourceUrl: input.sourceUrl,
      autoInspect: true,
    });
    expect(restoredInspect).not.toHaveProperty('budgetCap');
    expect(restoredInspect).not.toHaveProperty('client');

    const agentId = saveRemix(current, '/skills/reverse-video', input, {
      client: 'grok',
      focusUpload: true,
    });
    const restoredAgent = takeRemix(current, '/skills/reverse-video', agentId);
    expect(restoredAgent).toMatchObject({
      sourceMode: 'url',
      sourceUrl: input.sourceUrl,
      client: 'grok',
      focusUpload: true,
    });

    // Reject unknown agent slugs from untrusted browser storage.
    const invalidAgentId = saveRemix(current, '/skills/reverse-video', input, {
      client: 'unknown-agent',
    });
    const restoredInvalidAgent = takeRemix(current, '/skills/reverse-video', invalidAgentId);
    expect(restoredInvalidAgent).not.toHaveProperty('client');
  });
  it('clears expired and corrupt data without applying it', () => {
    for (const raw of [
      '{',
      JSON.stringify({ created: Date.now() - 21 * 60 * 1000 }),
      JSON.stringify({ created: Date.now(), edits: { sourceMode: 'bad' } }),
    ]) {
      const current = tab();
      const id = saveRemix(current, '/skills', input);
      const key = [...current.data.keys()][0]!;
      current.setItem(
        key,
        raw === '{' ? raw : JSON.stringify({ ...JSON.parse(raw), id, page: '/skills' }),
      );
      expect(takeRemix(current, '/skills', id)).toBeNull();
      expect(current.data.size).toEqual(0);
    }
  });
});
