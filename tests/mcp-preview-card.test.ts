import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openPreviewCard, type HostMessage } from './helpers/preview-card';

const jobId = '7fa8f56b-48da-4315-88ce-fc076dddbae2';

const running = {
  jobId,
  modelId: 'alibaba/wan-3.0',
  modelName: 'Wan 3.0',
  modality: 'video',
  settings: { duration: 2, resolution: '720p', aspectRatio: '16:9' },
  charge: { upToMicros: 70_000 },
};
function preview(status: string, media: unknown[] = [], more: Record<string, unknown> = {}) {
  return { _meta: { openGenPreview: { ...running, status, media, ...more } } };
}
function file(name = 'v1.payload.sig.mp4', mediaType = 'video/mp4') {
  return {
    url: `https://opengen.dev/media/${name}`,
    downloadUrl: `https://opengen.dev/media/${name}/download`,
    mediaType,
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
  };
}
function finished(media: unknown[] = [file()]) {
  return preview('available', media, { charge: { finalMicros: 65_000 } });
}

/** A card in a chat app that can call tools. By default its job has just been submitted. */
function openRunningCard(
  first: Record<string, unknown> = preview('running'),
  host: {
    capabilities?: Record<string, unknown>;
    context?: Record<string, unknown>;
  } = {},
) {
  const card = openPreviewCard();
  card.send({
    jsonrpc: '2.0',
    id: 1,
    result: {
      protocolVersion: '2026-01-26',
      hostCapabilities: host.capabilities ?? { serverTools: {}, openLinks: {}, message: {} },
      hostContext: host.context ?? {},
    },
  });
  card.send({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: first });
  const state = () => (card.elements.preview.dataset as Record<string, string>).state;
  const answer = (check: HostMessage | undefined, result: Record<string, unknown>) =>
    card.send({ jsonrpc: '2.0', id: check?.id, result });
  return { ...card, answer, state };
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
    expect(card.state()).toBe('ready');
  });

  it('stops asking within 30 minutes and offers Refresh', () => {
    const card = openRunningCard();
    stayRunning(card, 30);
    const before = card.checks().length;
    vi.advanceTimersByTime(10 * 60_000);
    expect(card.checks()).toHaveLength(before);
    expect(card.elements.status.textContent).toBe('Still generating. Refresh to check again.');
    expect(card.elements.refresh.hidden).toBe(false);
  });

  it('asks again when the chat app never answers a check, then shows the video', () => {
    const { checks, answer, elements, state } = openRunningCard();
    vi.advanceTimersByTime(4_000);
    expect(checks()).toHaveLength(1);
    vi.advanceTimersByTime(40_000);
    expect(checks()).toHaveLength(2);
    answer(checks()[1], finished());
    expect(state()).toBe('ready');
    expect(elements.media.childElementCount).toBe(1);
  });

  it('ignores an answer that arrives after the card has asked again', () => {
    const { checks, answer, state } = openRunningCard();
    vi.advanceTimersByTime(44_000);
    expect(checks()).toHaveLength(2);
    answer(checks()[1], finished());
    answer(checks()[0], preview('running'));
    expect(state()).toBe('ready');
  });

  it('offers Refresh when three checks in a row go unanswered', () => {
    const { checks, answer, elements, state } = openRunningCard();
    vi.advanceTimersByTime(600_000);
    expect(checks()).toHaveLength(3);
    expect(elements.status.textContent).toBe('Updates paused. Refresh to check again.');
    expect(elements.refresh.hidden).toBe(false);
    expect(elements.refresh.disabled).toBe(false);
    (elements.refresh.click as () => void)();
    answer(checks()[3], finished());
    expect(state()).toBe('ready');
  });

  it('lets a person press Refresh again when that check goes unanswered', () => {
    const { checks, elements } = openRunningCard();
    vi.advanceTimersByTime(600_000);
    (elements.refresh.click as () => void)();
    expect(checks()).toHaveLength(4);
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
    const { checks, answer, setVisible, elements, state } = openRunningCard();
    vi.advanceTimersByTime(600_000);
    expect(elements.status.textContent).toBe('Updates paused. Refresh to check again.');
    setVisible(false);
    setVisible(true);
    answer(checks().at(-1), finished());
    expect(state()).toBe('ready');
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

type Element = ReturnType<typeof openPreviewCard>['elements']['media'] & {
  children: Element[];
  style: { values: Record<string, string> };
  emit: (type: string, event?: Record<string, unknown>) => void;
  click: () => void;
};

describe('preview card design', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const view = (card: ReturnType<typeof openRunningCard>) => ({
    ...(card.elements as unknown as Record<string, Element>),
    ratio: (card.elements.preview as unknown as Element).style.values['--ratio'],
    stageView: (card.elements.stage.dataset as Record<string, string>).view,
    links: () => (card.elements.actions as unknown as Element).children,
    sent: (method: string) =>
      card.posted.map((entry) => entry.message).filter((message) => message.method === method),
  });

  it('shows the model, the settings and the most it can cost while it waits', () => {
    const card = openRunningCard();
    expect(card.elements.status.textContent).toBe('Generating');
    expect(card.elements.model.textContent).toBe('Wan 3.0');
    expect(card.elements.details.textContent).toBe('2 seconds, 720p, up to $0.07');
    expect(card.elements.refresh.hidden).toBe(true);
    expect(card.elements.retry.hidden).toBe(true);
  });

  it('counts from when the job started, not from when the card opened', () => {
    const card = openRunningCard(preview('running', [], { elapsedSeconds: 84 }));
    expect(card.elements.elapsed.textContent).toBe('1:24');
    vi.advanceTimersByTime(3_000);
    expect(card.elements.elapsed.textContent).toBe('1:27');
  });

  it('keeps the shape of the video while it waits, then uses the real size', () => {
    const settings = { ...running.settings, aspectRatio: '9:16' };
    const card = openRunningCard(preview('running', [], { settings }));
    expect(view(card).ratio).toBe('0.5625');
    vi.advanceTimersByTime(4_000);
    card.answer(card.checks()[0], finished());
    const video = (card.elements.media as unknown as Element).children[0]!.children[0]!;
    Object.assign(video, { videoWidth: 1280, videoHeight: 720 });
    video.emit('loadedmetadata');
    expect(view(card).ratio).toBe('1.7778');
  });

  it('shows the video with its price and a Download button that saves the file', () => {
    const card = openRunningCard(finished());
    const { links, sent, stageView } = view(card);
    expect(stageView).toBe('hidden');
    expect(card.elements.details.textContent).toBe('2 seconds, 720p, $0.065');
    expect(links()).toHaveLength(1);
    expect(links()[0]!.textContent).toBe('Download');
    links()[0]!.click();
    expect(sent('ui/open-link')[0]?.params).toEqual({
      url: 'https://opengen.dev/media/v1.payload.sig.mp4/download',
    });
  });

  it('points to the link in the chat when the chat app refuses to open the file', () => {
    for (const refusal of [{ result: { isError: true } }, { error: { code: -32000 } }]) {
      const card = openRunningCard(finished());
      const { links, sent } = view(card);
      links()[0]!.click();
      card.send({ jsonrpc: '2.0', id: sent('ui/open-link')[0]?.id, ...refusal });
      expect(card.elements.note.textContent).toBe(
        'The chat app didn’t open the file. Use the link in the chat.',
      );
    }
  });

  it('gives sound a player and its own words', () => {
    const card = openRunningCard(
      preview('available', [file('v1.a.sig.mp3', 'audio/mpeg')], { modality: 'audio' }),
    );
    const player = (card.elements.media as unknown as Element).children[0]!.children[0]!;
    expect(player.tagName.toLowerCase()).toBe('audio');
    expect(player.controls).toBe(true);
    expect(card.elements.status.textContent).toBe('Your audio is ready.');
  });

  it('says Open when the file cannot be saved directly', () => {
    const { downloadUrl: _none, ...media } = file();
    const card = openRunningCard(finished([media]));
    const [link] = view(card).links();
    expect(link!.textContent).toBe('Open video');
    expect(link!.href).toBe(media.url);
  });

  it('gives each of several results its own link', () => {
    const images = [file('v1.a.sig.png', 'image/png'), file('v1.b.sig.png', 'image/png')];
    const card = openRunningCard(preview('available', images, { modality: 'image' }));
    const { links, media } = view(card);
    expect(links()).toHaveLength(0);
    expect(card.elements.status.textContent).toBe('Your images are ready.');
    expect(media!.children.map((figure) => figure.children[1]!.href)).toEqual(
      images.map((image) => image.downloadUrl),
    );
  });

  it('says a failed video was free only when the server says so', () => {
    const words = (charge?: Record<string, number>) =>
      openRunningCard(preview('failed', [], { charge })).elements;
    expect(words({ finalMicros: 0 }).status.textContent).toBe(
      'This video couldn’t be finished. You weren’t charged.',
    );
    expect(words({ finalMicros: 0 }).details.textContent).toBe('2 seconds, 720p');
    expect(words({ finalMicros: 20_000 }).status.textContent).toBe(
      'This video couldn’t be finished. You were charged $0.02.',
    );
    for (const charge of [{ upToMicros: 70_000 }, undefined]) {
      expect(words(charge).status.textContent).toBe('This video couldn’t be finished.');
    }
  });

  it('asks in the chat for a new price when a person presses Try again', () => {
    const card = openRunningCard(preview('failed'));
    const { retry, sent } = view(card);
    expect(retry!.hidden).toBe(false);
    retry!.click();
    expect(sent('ui/message')[0]?.params).toEqual({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Try this video again (OpenGen job ${jobId}). Tell me the price and wait for my yes first.`,
        },
      ],
    });
    expect(sent('tools/call')).toHaveLength(0);
    card.send({ jsonrpc: '2.0', id: sent('ui/message')[0]?.id, result: { isError: true } });
    expect(card.elements.note.textContent).toBe('Ask in the chat to try again.');
  });

  // The person's own provider may have made it and charged for it, so a second try can cost twice.
  it('warns instead of offering Try again when nobody knows how the job ended', () => {
    const unknown = { charge: undefined, outcomeUnknown: true };
    const card = openRunningCard(preview('failed', [], unknown));
    expect(card.state()).toBe('unknown');
    expect(card.elements.status.textContent).toBe(
      'We don’t know whether your provider finished this video. Check your provider’s dashboard before you try again. Trying again may cost you a second time.',
    );
    expect(card.elements.retry.hidden).toBe(true);
    expect(card.elements.refresh.hidden).toBe(true);
  });

  it('gives the same warning from the job itself when a server sends no card data', () => {
    const card = openRunningCard({
      structuredContent: {
        id: jobId,
        status: 'failed',
        structuredError: { code: 'byok_submission_unknown', recovery: 'none' },
      },
    });
    expect(card.elements.status.textContent).toContain('We don’t know whether');
    expect(card.elements.retry.hidden).toBe(true);
  });

  it('leaves Try again out when the chat app cannot take a message', () => {
    const card = openRunningCard(preview('failed'), { capabilities: { serverTools: {} } });
    expect(card.elements.retry.hidden).toBe(true);
  });

  it('uses the colors and font of the chat app, and nothing else it sends', () => {
    const card = openRunningCard(preview('running'), {
      context: {
        theme: 'dark',
        styles: {
          variables: {
            '--color-text-primary': 'light-dark(#141413, #faf9f5)',
            '--font-sans': '"Anthropic Sans", sans-serif',
            '--border-radius-lg': '10px',
            '--ratio': '9',
            position: 'fixed',
          },
          css: { fonts: '@font-face { font-family: "Anthropic Sans"; }' },
        },
        safeAreaInsets: { top: 0, right: 16, bottom: 8, left: 16 },
      },
    });
    const root = card.documentObj.documentElement;
    expect(root.dataset.theme).toBe('dark');
    expect(root.style.values).toEqual({
      'color-scheme': 'dark',
      '--color-text-primary': 'light-dark(#141413, #faf9f5)',
      '--font-sans': '"Anthropic Sans", sans-serif',
      '--border-radius-lg': '10px',
    });
    expect(card.elements['host-fonts'].textContent).toContain('Anthropic Sans');
    const { style } = card.elements.preview as unknown as Element;
    expect(style.values).toMatchObject({ '--inset-left': '16px', '--inset-bottom': '8px' });
  });

  it('shows the settings as soon as the request is sent', () => {
    const card = openPreviewCard();
    card.send({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2026-01-26' } });
    card.send({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: {
        arguments: {
          modelId: 'alibaba/wan-3.0',
          operation: 'text-to-video',
          input: { prompt: 'Rain', duration: 1, resolution: '720p', aspectRatio: '1:1' },
        },
      },
    });
    expect(card.elements.status.textContent).toBe('Starting');
    expect(card.elements.details.textContent).toBe('1 second, 720p');
    expect((card.elements.preview as unknown as Element).style.values['--ratio']).toBe('1');
  });

  it('knows from the request what kind of result to expect', () => {
    const kind = (operation: string) => {
      const card = openPreviewCard();
      card.send({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2026-01-26' } });
      card.send({
        jsonrpc: '2.0',
        method: 'ui/notifications/tool-input',
        params: { arguments: { modelId: 'a/b', operation, input: {} } },
      });
      return (card.elements.preview.dataset as Record<string, string>).kind;
    };
    expect(kind('image-to-video')).toBe('video');
    expect(kind('image-to-audio')).toBe('audio');
    expect(kind('text-to-speech')).toBe('audio');
    expect(kind('text-to-dialogue')).toBe('audio');
    expect(kind('text-to-image')).toBe('image');
  });
});
