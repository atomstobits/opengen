import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openPreviewCard, type HostMessage } from './helpers/preview-card';

const jobId = '7fa8f56b-48da-4315-88ce-fc076dddbae2';

function preview(status: string, media: unknown[] = []) {
  return { _meta: { openGenPreview: { jobId, modelId: 'alibaba/wan-3.0', status, media } } };
}
function finished() {
  return preview('available', [
    {
      url: 'https://opengen.dev/media/v1.payload.sig.mp4',
      mediaType: 'video/mp4',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    },
  ]);
}

/** A card in a chat app that can call tools, showing a job that has just been submitted. */
function openRunningCard() {
  const card = openPreviewCard();
  card.send({
    jsonrpc: '2.0',
    id: 1,
    result: { protocolVersion: '2026-01-26', hostCapabilities: { serverTools: {} } },
  });
  card.send({
    jsonrpc: '2.0',
    method: 'ui/notifications/tool-result',
    params: preview('running'),
  });
  const answer = (check: HostMessage | undefined, result: Record<string, unknown>) =>
    card.send({ jsonrpc: '2.0', id: check?.id, result });
  return { ...card, answer };
}

describe('preview card updates', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // A chat app can drop a card's open request when a newer card appears, so a card asks for the
  // current status and never holds a request open while the job runs.
  it('asks for the current status and does not hold a check open', () => {
    const { checks, answer } = openRunningCard();
    vi.advanceTimersByTime(4_000);
    answer(checks()[0], preview('running'));
    vi.advanceTimersByTime(30_000);
    expect(checks().length).toBeGreaterThan(1);
    for (const check of checks()) {
      expect(check.params).toEqual({ name: 'job_get', arguments: { id: jobId, uiPoll: true } });
    }
  });

  it('shows a result within 5 seconds in the first 15, and within 25 seconds after that', () => {
    const { checks, answer } = openRunningCard();
    const askedAt: number[] = [];
    for (let second = 1; second <= 600; second += 1) {
      vi.advanceTimersByTime(1_000);
      if (checks().length > askedAt.length) {
        askedAt.push(second);
        answer(checks().at(-1), preview('running'));
      }
    }
    const gaps = askedAt.map((at, index) => ({ at, gap: at - (askedAt[index - 1] ?? 0) }));
    expect(Math.max(...gaps.filter(({ at }) => at <= 15).map(({ gap }) => gap))).toBe(5);
    expect(Math.max(...gaps.map(({ gap }) => gap))).toBe(25);
    // A ten-minute video costs the chat app about 30 quick reads, not hundreds.
    expect(askedAt.length).toBeLessThanOrEqual(30);
  });

  /** Answers every check at once with "running" for this many minutes. */
  function stayRunning({ checks, answer }: ReturnType<typeof openRunningCard>, minutes: number) {
    let answered = checks().length;
    for (let second = 1; second <= minutes * 60; second += 1) {
      vi.advanceTimersByTime(1_000);
      if (checks().length === answered) continue;
      answered = checks().length;
      answer(checks().at(-1), preview('running'));
    }
  }

  it('still shows a video that takes 25 minutes', () => {
    const card = openRunningCard();
    stayRunning(card, 25);
    const before = card.checks().length;
    vi.advanceTimersByTime(25_000);
    expect(card.checks()).toHaveLength(before + 1);
    card.answer(card.checks().at(-1), finished());
    expect(card.elements.badge.textContent).toBe('Ready');
  });

  it('stops asking within 30 minutes and offers Refresh', () => {
    const card = openRunningCard();
    stayRunning(card, 30);
    const before = card.checks().length;
    vi.advanceTimersByTime(10 * 60_000);
    expect(card.checks()).toHaveLength(before);
    expect(card.elements.status.textContent).toContain('Click Refresh');
    expect(card.elements.refresh.hidden).toBe(false);
  });

  it('asks again when the chat app never answers a check, then shows the video', () => {
    const { checks, answer, elements } = openRunningCard();
    vi.advanceTimersByTime(4_000);
    expect(checks()).toHaveLength(1);
    vi.advanceTimersByTime(40_000);
    expect(checks()).toHaveLength(2);
    answer(checks()[1], finished());
    expect(elements.badge.textContent).toBe('Ready');
    expect(elements.media.childElementCount).toBe(1);
  });

  it('ignores an answer that arrives after the card has asked again', () => {
    const { checks, answer, elements } = openRunningCard();
    vi.advanceTimersByTime(44_000);
    expect(checks()).toHaveLength(2);
    answer(checks()[1], finished());
    answer(checks()[0], preview('running'));
    expect(elements.badge.textContent).toBe('Ready');
  });

  it('offers Refresh when three checks in a row go unanswered', () => {
    const { checks, answer, elements } = openRunningCard();
    vi.advanceTimersByTime(600_000);
    expect(checks()).toHaveLength(3);
    expect(elements.status.textContent).toContain('Auto-refresh paused');
    expect(elements.refresh.hidden).toBe(false);
    expect(elements.refresh.disabled).toBe(false);
    (elements.refresh.click as () => void)();
    answer(checks()[3], finished());
    expect(elements.badge.textContent).toBe('Ready');
  });

  it('lets a person press Refresh again when that check goes unanswered', () => {
    const { checks, elements } = openRunningCard();
    (elements.refresh.click as () => void)();
    expect(checks()).toHaveLength(1);
    expect(elements.refresh.disabled).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(elements.refresh.disabled).toBe(false);
  });

  it('checks at once when the person comes back to the chat', () => {
    const { checks, answer, setVisible } = openRunningCard();
    vi.advanceTimersByTime(4_000);
    answer(checks()[0], preview('running'));
    setVisible(false);
    vi.advanceTimersByTime(1_000);
    expect(checks()).toHaveLength(1);
    setVisible(true);
    expect(checks()).toHaveLength(2);
  });

  it('starts again when the person comes back after updates had paused', () => {
    const { checks, answer, setVisible, elements } = openRunningCard();
    vi.advanceTimersByTime(600_000);
    expect(elements.status.textContent).toContain('Auto-refresh paused');
    setVisible(false);
    setVisible(true);
    answer(checks().at(-1), finished());
    expect(elements.badge.textContent).toBe('Ready');
  });

  it('does not check on return when the job is over or the card is closed', () => {
    const done = openRunningCard();
    vi.advanceTimersByTime(4_000);
    done.answer(done.checks()[0], finished());
    done.setVisible(false);
    done.setVisible(true);
    expect(done.checks()).toHaveLength(1);

    const closed = openRunningCard();
    closed.send({ jsonrpc: '2.0', id: 99, method: 'ui/resource-teardown', params: {} });
    closed.setVisible(false);
    closed.setVisible(true);
    expect(closed.checks()).toHaveLength(0);
  });
});
