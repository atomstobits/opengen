// The MCP host serves this static resource before it has any job data.
export const jobResultHtml = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>OpenGen result</title>
<style id="host-fonts"></style>
<style>
  :root {
    color-scheme: light dark;
    --ink: #f5f5f4;
    --muted: #b4b4b0;
    --line: rgba(255, 255, 255, 0.24);
    --wait: rgba(255, 255, 255, 0.08);
    --accent: #d81757;
    --accent-hover: #c4124d;
  }
  @media (prefers-color-scheme: light) {
    :root:not([data-theme="dark"]) {
      --ink: #1a1a19;
      --muted: #5c5c58;
      --line: rgba(0, 0, 0, 0.2);
      --wait: rgba(0, 0, 0, 0.05);
      --accent: #c4124d;
      --accent-hover: #a50f41;
    }
  }
  :root[data-theme="light"] {
    --ink: #1a1a19;
    --muted: #5c5c58;
    --line: rgba(0, 0, 0, 0.2);
    --wait: rgba(0, 0, 0, 0.05);
    --accent: #c4124d;
    --accent-hover: #a50f41;
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html, body { margin: 0; background: transparent; }
  body { color: var(--color-text-primary, var(--ink)); font: 14px/1.45 var(--font-sans, system-ui, -apple-system, "Segoe UI", sans-serif); }
  p, figure { margin: 0; }
  main {
    --cap: 480px;
    --ratio: 1.7778;
    --box: min(100%, calc(var(--cap) * var(--ratio)));
    --round: var(--border-radius-lg, 12px);
    padding: max(3px, var(--inset-top, 0px)) max(3px, var(--inset-right, 0px)) max(3px, var(--inset-bottom, 0px)) max(3px, var(--inset-left, 0px));
  }
  .stage { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; width: var(--box); aspect-ratio: var(--ratio); min-height: 96px; padding: 16px; border-radius: var(--round); background: var(--color-background-secondary, var(--wait)); text-align: center; }
  main:is([data-kind="audio"], [data-kind="3d"], [data-state="failed"], [data-state="cancelled"], [data-state="unknown"], [data-state="unavailable"]) .stage { width: 100%; aspect-ratio: auto; }
  .stage[data-view="hidden"] { position: absolute; width: 1px; height: 1px; min-height: 0; padding: 0; overflow: hidden; clip-path: inset(50%); }
  .status { max-width: 36em; text-wrap: balance; }
  .elapsed, .details, .note { color: var(--color-text-secondary, var(--muted)); font-size: 13px; }
  .elapsed { font-variant-numeric: tabular-nums; }
  .note { margin-top: 8px; }
  .note:empty, .model:empty, .details:empty, .media:empty { display: none; }
  video, img { display: block; width: var(--box); aspect-ratio: var(--ratio); object-fit: contain; border-radius: var(--round); background: var(--color-background-secondary, var(--wait)); }
  audio { display: block; width: 100%; }
  .model-card { display: flex; align-items: center; gap: 14px; padding: 16px; border: 1px solid var(--color-border-primary, var(--line)); border-radius: var(--round); background: var(--color-background-secondary, var(--wait)); }
  .model-icon { width: 44px; height: 44px; border-radius: var(--border-radius-md, 8px); border: 1px solid var(--color-border-primary, var(--line)); background: transparent; color: var(--accent); display: grid; place-items: center; flex-shrink: 0; font: 700 12px/1 ui-monospace, Menlo, monospace; }
  .model-info { min-width: 0; display: grid; gap: 3px; }
  .model-title { font-weight: var(--font-weight-medium, 600); color: var(--color-text-primary, var(--ink)); font-size: 14px; }
  .model-meta { color: var(--color-text-secondary, var(--muted)); font: 12px/1.35 ui-monospace, Menlo, monospace; }
  .media[data-many="true"] { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr)); gap: 12px; }
  .media[data-many="true"] :is(video, img) { width: 100%; }
  .media[data-many="true"] .button { margin-top: 8px; }
  .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; width: max(var(--box), min(100%, 240px)); margin-top: 10px; }
  main:is([data-many="true"], [data-kind="audio"], [data-kind="3d"], [data-state="failed"], [data-state="cancelled"], [data-state="unknown"], [data-state="unavailable"]) .foot { width: 100%; }
  .about { min-width: 0; }
  .model { font-weight: var(--font-weight-medium, 500); overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .button { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; padding: 0 14px; border: 1px solid var(--color-border-primary, var(--line)); border-radius: var(--border-radius-md, 8px); background: transparent; color: inherit; font: inherit; font-weight: var(--font-weight-medium, 500); text-decoration: none; cursor: pointer; white-space: nowrap; }
  .button:hover:not(:disabled) { background: var(--color-background-secondary, var(--wait)); }
  .button.primary { border-color: transparent; background: var(--accent); color: #ffffff; }
  .button.primary:hover { background: var(--accent-hover); }
  .button:disabled { opacity: .6; cursor: default; }
  .button:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
  .button.primary:focus-visible { outline-color: var(--color-text-primary, var(--ink)); }
  @media (pointer: coarse) { .button { min-height: 44px; } }
</style>
</head>
<body>
<main id="preview" aria-label="OpenGen result">
  <div class="stage" id="stage">
    <p class="status" id="status" role="status">Loading</p>
    <p class="elapsed" id="elapsed" hidden></p>
  </div>
  <div class="media" id="media"></div>
  <p class="note" id="note" role="status"></p>
  <div class="foot">
    <div class="about">
      <p class="model" id="model"></p>
      <p class="details" id="details"></p>
    </div>
    <div class="actions" id="actions">
      <button type="button" class="button" id="refresh" hidden>Refresh</button>
      <button type="button" class="button" id="retry" hidden>Try again</button>
    </div>
  </div>
</main>
<script>
  (() => {
    const host = window.parent;
    const preview = document.getElementById('preview');
    const stage = document.getElementById('stage');
    const status = document.getElementById('status');
    const elapsedEl = document.getElementById('elapsed');
    const media = document.getElementById('media');
    const note = document.getElementById('note');
    const modelEl = document.getElementById('model');
    const detailsEl = document.getElementById('details');
    const actions = document.getElementById('actions');
    const refreshBtn = document.getElementById('refresh');
    const retryBtn = document.getElementById('retry');
    const hostFonts = document.getElementById('host-fonts');
    const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    const videoTypes = new Set(['video/mp4', 'video/webm']);
    const audioTypes = new Set(['audio/mpeg', 'audio/wav']);
    const modelTypes = new Set(['model/gltf-binary']);
    const activeStatuses = new Set(['pending', 'queued', 'submitting', 'running']);
    const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    // Each check reads the current status and never waits for a change. Cards that held a 25 s check
    // open stopped updating when a newer card appeared in the chat before the answer came.
    const pollDelaysMs = [4000, 5000, 5000, 10000, 10000, 15000, 15000, 25000];
    const pollErrorDelaysMs = [15000, 25000];
    const pollReplyTimeoutMs = 20000;
    // With the delays above, a card keeps asking for about 27 minutes.
    const maxPolls = 70;
    const maxPollErrors = 3;
    const cleanup = new Set();
    let hostOrigin;
    let openLinks = false;
    let serverTools = false;
    let canMessage = false;
    let displayMode = 'inline';
    let container = {};
    let nextId = 1;
    let openLinkId;
    let retryId;
    let lastHeight = 0;
    let hasToolResult = false;
    let renderEpoch = 0;
    let currentJobId;
    let currentModelLabel;
    let currentSettings = {};
    let currentCharge;
    let currentKind;
    let mediaRatio;
    let awaitingResult = false;
    let pollTimer;
    let pollReplyTimer;
    let pollRequestId;
    let pollEpoch = 0;
    let pollCount = 0;
    let pollErrors = 0;
    let clockTimer;
    let clockStartedAt;

    function post(message) {
      host.postMessage({ jsonrpc: '2.0', ...message }, hostOrigin && hostOrigin !== 'null' ? hostOrigin : '*');
    }
    function reportSize() {
      const height = Math.ceil(preview.getBoundingClientRect().height);
      if (hostOrigin === undefined || height <= 0 || height === lastHeight) return;
      lastHeight = height;
      post({ method: 'ui/notifications/size-changed', params: { height } });
    }
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(reportSize) : null;
    observer?.observe(preview);

    // Only the chat app's own design values: a card must not let it change anything else.
    const hostVariable = /^--(?:color|font|border|shadow)-[a-z0-9-]+$/;
    function applyHostContext(context) {
      if (!context || typeof context !== 'object') return;
      const root = document.documentElement;
      if (context.theme === 'light' || context.theme === 'dark') {
        root.dataset.theme = context.theme;
        root.style.setProperty('color-scheme', context.theme);
      }
      for (const [name, value] of Object.entries(context.styles?.variables ?? {})) {
        if (hostVariable.test(name) && typeof value === 'string') root.style.setProperty(name, value);
      }
      if (typeof context.styles?.css?.fonts === 'string') hostFonts.textContent = context.styles.css.fonts;
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const inset = context.safeAreaInsets?.[side];
        if (Number.isFinite(inset) && inset >= 0) preview.style.setProperty('--inset-' + side, inset + 'px');
      }
      if (typeof context.displayMode === 'string') displayMode = context.displayMode;
      if (context.containerDimensions && typeof context.containerDimensions === 'object') {
        container = context.containerDimensions;
      }
      // Leave room under a tall video for its details and buttons.
      const room = displayMode === 'fullscreen' ? container.height : container.maxHeight;
      const limit = displayMode === 'fullscreen' ? 4000 : 480;
      preview.style.setProperty(
        '--cap',
        Number.isFinite(room) && room > 0
          ? Math.min(limit, Math.max(160, room - 96)) + 'px'
          : displayMode === 'fullscreen'
            ? 'calc(100vh - 96px)'
            : limit + 'px',
      );
    }
    function show(state, message, options) {
      preview.dataset.state = state;
      stage.dataset.view = state === 'ready' ? 'hidden' : 'box';
      status.textContent = message;
      refreshBtn.hidden = !(options?.refresh && serverTools && currentJobId);
      retryBtn.hidden = !(options?.retry && canMessage && currentJobId);
      showDetails();
    }
    function isAmount(value) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0;
    }
    const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
    function price(micros) {
      return '$' + usd.format(micros / 1000000);
    }
    function showDetails() {
      const { duration, resolution } = currentSettings;
      const details = [];
      if (isAmount(duration) && duration > 0) details.push(duration + (duration === 1 ? ' second' : ' seconds'));
      if (typeof resolution === 'string' && resolution) details.push(resolution);
      // A job that made nothing says in its message what it cost.
      if (!['failed', 'cancelled'].includes(preview.dataset.state)) {
        if (isAmount(currentCharge?.finalMicros)) {
          details.push(currentCharge.finalMicros === 0 ? 'free' : price(currentCharge.finalMicros));
        } else if (isAmount(currentCharge?.upToMicros)) {
          details.push(currentCharge.upToMicros === 0 ? 'free' : 'up to ' + price(currentCharge.upToMicros));
        }
      }
      modelEl.textContent = currentModelLabel ?? '';
      detailsEl.textContent = details.join(', ');
    }
    function chargeSentence() {
      if (!isAmount(currentCharge?.finalMicros)) return '';
      return currentCharge.finalMicros === 0
        ? ' You weren’t charged.'
        : ' You were charged ' + price(currentCharge.finalMicros) + '.';
    }
    function noun() {
      return currentKind === '3d' ? '3D model' : (currentKind ?? 'result');
    }
    function setRatio(width, height) {
      if (!(width > 0 && height > 0)) return;
      const ratio = Math.min(4, Math.max(0.25, width / height));
      preview.style.setProperty('--ratio', String(Number(ratio.toFixed(4))));
    }
    // Hold the space the finished media will take, so the chat does not move when it arrives.
    function setExpectedShape() {
      if (currentKind) preview.dataset.kind = currentKind;
      if (mediaRatio) return;
      const shape = /^([0-9]{1,4}):([0-9]{1,4})$/.exec(currentSettings.aspectRatio ?? '');
      if (shape) setRatio(Number(shape[1]), Number(shape[2]));
      else if (currentKind === 'image') setRatio(1, 1);
      else setRatio(16, 9);
    }
    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    }
    function formatRemaining(ms) {
      const secs = Math.max(0, Math.floor(ms / 1000));
      if (secs < 60) return secs + 's';
      const mins = Math.floor(secs / 60);
      if (mins < 60) return mins + 'm ' + String(secs % 60).padStart(2, '0') + 's';
      const hrs = Math.floor(mins / 60);
      return hrs + 'h ' + String(mins % 60).padStart(2, '0') + 'm';
    }
    function buildCubeIcon() {
      const wrap = document.createElement('div');
      wrap.className = 'model-icon';
      wrap.setAttribute('aria-hidden', 'true');
      if (typeof document.createElementNS === 'function') {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '24');
        svg.setAttribute('height', '24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.75');
        svg.setAttribute('stroke-linejoin', 'round');
        const p1 = document.createElementNS(ns, 'path');
        p1.setAttribute('d', 'M12 2.5L20.5 7.25V16.75L12 21.5L3.5 16.75V7.25L12 2.5Z');
        const p2 = document.createElementNS(ns, 'path');
        p2.setAttribute('d', 'M12 12L20.5 7.25M12 12L3.5 7.25M12 12V21.5');
        svg.append(p1, p2);
        wrap.append(svg);
      } else {
        wrap.textContent = '3D';
      }
      return wrap;
    }
    function parseSafeHttpsUrl(raw) {
      if (typeof raw !== 'string') return null;
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
        return parsed;
      } catch {
        return null;
      }
    }
    function formatElapsed(ms) {
      const seconds = Math.max(0, Math.floor(ms / 1000));
      const mins = Math.floor(seconds / 60);
      const secs = seconds % 60;
      return mins + ':' + String(secs).padStart(2, '0');
    }
    function stopClock() {
      if (clockTimer !== undefined) {
        clearInterval(clockTimer);
        clockTimer = undefined;
      }
      elapsedEl.hidden = true;
      elapsedEl.textContent = '';
    }
    function startClock(elapsedMs = 0) {
      if (clockStartedAt === undefined) clockStartedAt = Date.now() - elapsedMs;
      elapsedEl.textContent = formatElapsed(Date.now() - clockStartedAt);
      elapsedEl.hidden = false;
      if (clockTimer === undefined) {
        clockTimer = setInterval(() => {
          if (clockStartedAt !== undefined) {
            elapsedEl.textContent = formatElapsed(Date.now() - clockStartedAt);
          }
        }, 1000);
      }
    }
    function endCheck() {
      clearTimeout(pollReplyTimer);
      pollReplyTimer = undefined;
      pollRequestId = undefined;
      refreshBtn.disabled = false;
    }
    function stopPolling() {
      if (pollTimer !== undefined) {
        clearTimeout(pollTimer);
        pollTimer = undefined;
      }
      endCheck();
      awaitingResult = false;
    }
    function clearMedia() {
      for (const dispose of cleanup) dispose();
    }
    function requestJobRefresh(manual) {
      if (!serverTools || !currentJobId || pollRequestId !== undefined) return;
      if (pollTimer !== undefined) {
        clearTimeout(pollTimer);
        pollTimer = undefined;
      }
      if (manual) {
        pollErrors = 0;
        pollCount = 0;
        refreshBtn.disabled = true;
      }
      pollCount += 1;
      pollEpoch = renderEpoch;
      pollRequestId = ++nextId;
      pollReplyTimer = setTimeout(() => {
        endCheck();
        checkFailed();
      }, pollReplyTimeoutMs);
      post({
        id: pollRequestId,
        method: 'tools/call',
        params: {
          name: 'job_get',
          arguments: { id: currentJobId, uiPoll: true },
        },
      });
    }
    function checkFailed(errCode) {
      pollErrors += 1;
      if (errCode === 'insufficient_scope') {
        awaitingResult = false;
        stopClock();
        show(
          preview.dataset.state,
          'This connection can’t check on your ' + noun() + ' because it has no read permission. Open OpenGen to see it.',
        );
        reportSize();
        return;
      }
      const fatal = ['unauthorized', 'policy_denied', 'not_found', 'job_not_found'].includes(errCode);
      if (fatal || pollErrors >= maxPollErrors) {
        if (fatal) awaitingResult = false;
        stopClock();
        if (fatal) show('unavailable', 'This card can’t reach your ' + noun() + '. Open OpenGen to see it.');
        else show(preview.dataset.state, 'Updates paused. Refresh to check again.', { refresh: true });
        reportSize();
      } else {
        schedulePoll();
      }
    }
    function schedulePoll() {
      if (!serverTools || !currentJobId || pollRequestId !== undefined || pollTimer !== undefined) return;
      if (pollCount >= maxPolls) {
        stopClock();
        show(preview.dataset.state, 'Still generating. Refresh to check again.', { refresh: true });
        reportSize();
        return;
      }
      const delay =
        pollErrors > 0
          ? pollErrorDelaysMs[Math.min(pollErrors - 1, pollErrorDelaysMs.length - 1)]
          : pollDelaysMs[Math.min(pollCount, pollDelaysMs.length - 1)];
      pollTimer = setTimeout(() => {
        pollTimer = undefined;
        requestJobRefresh(false);
      }, delay);
    }
    function deriveFallbackPreview(result) {
      const sc = result?.structuredContent;
      if (!sc || typeof sc !== 'object' || Array.isArray(sc)) return null;
      const rawJob = sc.job && typeof sc.job === 'object' ? sc.job : sc;
      const jobId = typeof rawJob.id === 'string' && uuidPattern.test(rawJob.id) ? rawJob.id : undefined;
      const rawStatus = typeof rawJob.status === 'string' ? rawJob.status : undefined;
      const rawDelivery = typeof rawJob.deliveryStatus === 'string' ? rawJob.deliveryStatus : undefined;
      if (!rawStatus && !rawDelivery) return null;
      const statusValue =
        rawDelivery === 'available' || rawDelivery === 'partial'
          ? rawDelivery
          : rawStatus && (activeStatuses.has(rawStatus) || ['submission-unknown', 'cancelled', 'failed'].includes(rawStatus))
            ? rawStatus
            : (rawDelivery ?? rawStatus);
      // Security: never promote raw structuredContent output URLs; fallback only carries non-media status.
      return {
        jobId,
        modelId: typeof rawJob.input?.modelId === 'string' ? rawJob.input.modelId : undefined,
        routeId: typeof rawJob.routeId === 'string' ? rawJob.routeId : undefined,
        status: statusValue,
        providerPhase: typeof rawJob.progress?.providerPhase === 'string' ? rawJob.progress.providerPhase : undefined,
        percent: typeof rawJob.progress?.percent === 'number' ? rawJob.progress.percent : undefined,
        outcomeUnknown: rawJob.structuredError?.code === 'byok_submission_unknown',
        media: [],
      };
    }
    function activeStatusCopy(data) {
      const percent =
        typeof data.percent === 'number' && Number.isFinite(data.percent) ? ', ' + Math.round(data.percent) + '%' : '';
      const copy =
        data.status === 'submitting'
          ? 'Starting'
          : data.status === 'pending'
            ? 'Almost ready'
            : data.status === 'queued' || data.providerPhase === 'queued'
              ? 'Waiting to start'
              : 'Generating' + percent;
      return serverTools && currentJobId ? copy : copy + '. Ask in the chat to check on it.';
    }
    /** A link from the server that this card may show, or null. */
    function safeUrl(value) {
      if (typeof value !== 'string') return null;
      let url;
      try { url = new URL(value); } catch { return null; }
      return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    }
    function showMedia(items, playgroundUrl) {
      const many = items.length > 1;
      preview.dataset.many = String(many);
      media.dataset.many = String(many);
      items.forEach((item, index) => {
        const { url, downloadUrl, kind, expiresAt, byteLength } = item;
        const isModel = kind === '3d';
        const figure = document.createElement('figure');
        const link = document.createElement('a');
        let asset;
        let playgroundLink;
        let expiryInterval;
        if (isModel) {
          const card = document.createElement('div');
          card.className = 'model-card';
          card.setAttribute('role', 'group');
          card.setAttribute('aria-label', 'Generated 3D model');
          const icon = buildCubeIcon();
          const info = document.createElement('div');
          info.className = 'model-info';
          const title = document.createElement('span');
          title.className = 'model-title';
          title.textContent = '3D model (.glb)';
          const meta = document.createElement('span');
          meta.className = 'model-meta';
          const sizeLabel = formatBytes(byteLength);
          const updateModelMeta = () => {
            const parts = ['glTF 2.0 binary'];
            if (sizeLabel) parts.push(sizeLabel);
            parts.push('expires in ' + formatRemaining(expiresAt - Date.now()));
            meta.textContent = parts.join(' · ');
          };
          updateModelMeta();
          expiryInterval = setInterval(updateModelMeta, 15000);
          info.append(title, meta);
          card.append(icon, info);
          asset = card;
        } else {
          asset = document.createElement(kind === 'image' ? 'img' : kind);
          if (kind === 'image') {
            asset.alt = 'Generated image';
            asset.loading = 'lazy';
          } else {
            asset.controls = true;
            asset.preload = 'metadata';
            asset.setAttribute('aria-label', 'Generated ' + kind);
            if (kind === 'video') asset.playsInline = true;
          }
          function useRealShape(width, height) {
            if (index !== 0 || !(width > 0 && height > 0)) return;
            mediaRatio = width / height;
            setRatio(width, height);
          }
          asset.addEventListener('loadedmetadata', () => useRealShape(asset.videoWidth, asset.videoHeight));
          asset.addEventListener('load', () => useRealShape(asset.naturalWidth, asset.naturalHeight));
          asset.addEventListener('error', () => {
            if (figure.isConnected) note.textContent = 'The preview didn’t load. Use the button to get the file.';
          });
        }
        link.className = many ? 'button' : 'button primary';
        link.href = (downloadUrl ?? url).href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = isModel ? 'Download .glb' : downloadUrl ? 'Download' : 'Open ' + kind;
        if (many) link.setAttribute('aria-label', link.textContent + ' ' + (index + 1));
        if (isModel && playgroundUrl && (many || index === 0)) {
          playgroundLink = document.createElement('a');
          playgroundLink.className = 'button';
          playgroundLink.href = playgroundUrl.href;
          playgroundLink.target = '_blank';
          playgroundLink.rel = 'noopener noreferrer';
          playgroundLink.textContent = 'Open in Playground';
          playgroundLink.addEventListener('click', (event) => {
            if (openLinks) {
              event.preventDefault();
              openLinkId = ++nextId;
              post({ id: openLinkId, method: 'ui/open-link', params: { url: playgroundUrl.href } });
            }
          });
        }

        function dispose() {
          clearTimeout(expiry);
          if (expiryInterval !== undefined) clearInterval(expiryInterval);
          cleanup.delete(dispose);
          figure.remove();
          link.remove();
          link.removeAttribute('href');
          if (playgroundLink) {
            playgroundLink.remove();
            playgroundLink.removeAttribute('href');
          }
          if (!isModel) {
            asset.removeAttribute('src');
            if (kind !== 'image') asset.load();
          }
        }
        function expire() {
          dispose();
          if (!media.childElementCount) {
            note.textContent = '';
            show(
              'expired',
              serverTools && currentJobId
                ? 'This link has expired. Refresh to load your ' + noun() + ' again.'
                : 'This link has expired. Ask in the chat for a new one.',
              { refresh: true },
            );
            reportSize();
          }
        }
        link.addEventListener('click', (event) => {
          if (Date.now() >= expiresAt) {
            event.preventDefault();
            expire();
          } else if (openLinks) {
            event.preventDefault();
            openLinkId = ++nextId;
            post({ id: openLinkId, method: 'ui/open-link', params: { url: link.href } });
          }
        });
        const expiry = setTimeout(expire, Math.min(expiresAt - Date.now(), 2147483647));
        cleanup.add(dispose);
        figure.append(asset);
        const target = many ? figure : actions;
        target.append(link);
        if (playgroundLink) target.append(playgroundLink);
        media.append(figure);
        if (!isModel) asset.src = url.href;
      });
    }
    function render(result, fromPoll) {
      clearMedia();
      note.textContent = '';
      hasToolResult = true;
      if (!fromPoll) {
        stopPolling();
      }
      const data = result?._meta?.openGenPreview ?? (!result?.isError ? deriveFallbackPreview(result) : null);
      if (result?.isError || !data || !Array.isArray(data.media)) {
        stopPolling();
        stopClock();
        show('unavailable', 'There is nothing to show here. The chat has the details.');
        return;
      }

      const nextJobId = typeof data.jobId === 'string' && uuidPattern.test(data.jobId) ? data.jobId : undefined;
      if (nextJobId && nextJobId !== currentJobId) {
        if (currentJobId !== undefined) {
          currentModelLabel = undefined;
          currentSettings = {};
          currentCharge = undefined;
          currentKind = undefined;
          mediaRatio = undefined;
        }
        currentJobId = nextJobId;
        pollCount = 0;
        pollErrors = 0;
        clockStartedAt = undefined;
      }
      const label = [data.modelName, data.modelId, data.routeId].find(
        (value) => typeof value === 'string' && value.trim(),
      );
      if (label) currentModelLabel = label.trim();
      if (data.settings && typeof data.settings === 'object') currentSettings = data.settings;
      if (data.charge && typeof data.charge === 'object') currentCharge = data.charge;
      if (['video', 'image', 'audio', '3d'].includes(data.modality)) currentKind = data.modality;
      setExpectedShape();

      if (activeStatuses.has(data.status)) {
        startClock(isAmount(data.elapsedSeconds) ? data.elapsedSeconds * 1000 : 0);
        show('active', activeStatusCopy(data));
        awaitingResult = true;
        schedulePoll();
        return;
      }

      stopPolling();
      stopClock();

      if (data.status === 'submission-unknown') {
        show('unknown', 'OpenGen can’t tell yet whether this started. Refresh before you try again.', { refresh: true });
        return;
      }
      // The provider may have made it and charged for it, so a second try is not one press away.
      if (data.status === 'failed' && data.outcomeUnknown === true) {
        show(
          'unknown',
          'We don’t know whether your provider finished this ' + noun() + '. Check your provider’s dashboard before you try again. Trying again may cost you a second time.',
        );
        return;
      }
      if (data.status === 'failed') {
        show('failed', 'This ' + noun() + ' couldn’t be finished.' + chargeSentence(), { retry: true });
        return;
      }
      if (data.status === 'cancelled') {
        show('cancelled', 'This ' + noun() + ' was cancelled.' + chargeSentence(), { retry: true });
        return;
      }
      if (data.status === 'expired') {
        show('expired', 'This ' + noun() + ' has expired.', { refresh: true });
        return;
      }

      const delivered = ['available', 'ready', 'succeeded', 'partial'].includes(data.status);
      const playgroundUrl = safeUrl(data.playgroundUrl);
      const items = [];
      for (const item of delivered ? data.media.slice(0, 20) : []) {
        const kind = videoTypes.has(item?.mediaType)
          ? 'video'
          : audioTypes.has(item?.mediaType)
            ? 'audio'
            : modelTypes.has(item?.mediaType)
              ? '3d'
              : imageTypes.has(item?.mediaType)
                ? 'image'
                : undefined;
        const url = safeUrl(item?.url);
        const expiresAt = Date.parse(item?.expiresAt);
        if (!kind || !url || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) continue;
        const saveUrl = safeUrl(item.downloadUrl);
        items.push({
          url,
          downloadUrl: saveUrl?.origin === url.origin ? saveUrl : undefined,
          kind,
          expiresAt,
          byteLength: item.byteLength,
        });
      }
      if (items.length === 0) {
        show('unavailable', 'There is no ' + noun() + ' to show here. The chat has the details.', { refresh: true });
        return;
      }
      currentKind = items[0].kind;
      setExpectedShape();
      showMedia(items, playgroundUrl);
      const plural = currentKind === 'audio' ? 'audio files' : currentKind === '3d' ? '3D models' : currentKind + 's';
      show('ready', items.length > 1 ? 'Your ' + plural + ' are ready.' : 'Your ' + noun() + ' is ready.');
      if (data.status === 'partial') note.textContent = 'Only some of the results are available.';
    }

    // Asks in the chat, where the person sees the new price before anything is spent.
    retryBtn.addEventListener('click', () => {
      if (!canMessage || !currentJobId || retryId !== undefined) return;
      retryId = ++nextId;
      const text =
        'Try this ' + noun() + ' again (OpenGen job ' + currentJobId + '). Tell me the price and wait for my yes first.';
      post({ id: retryId, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text }] } });
    });
    refreshBtn.addEventListener('click', () => {
      requestJobRefresh(true);
    });
    // Browsers slow or stop timers in a hidden page, so check as soon as the person is back.
    function checkOnReturn() {
      if (document.visibilityState === 'visible' && awaitingResult) requestJobRefresh(true);
    }
    document.addEventListener('visibilitychange', checkOnReturn);

    function teardownAll() {
      renderEpoch += 1;
      stopPolling();
      stopClock();
      clearMedia();
      observer?.disconnect();
      document.removeEventListener('visibilitychange', checkOnReturn);
    }
    window.addEventListener('pagehide', teardownAll);
    window.addEventListener('beforeunload', teardownAll);

    if (host === window) {
      status.textContent = 'Open this from a chat that uses OpenGen.';
      return;
    }
    function receive(event) {
      if (event.source !== host || event.data?.jsonrpc !== '2.0') return;
      const message = event.data;
      if (hostOrigin === undefined) {
        if (message.id !== 1) return;
        const version = message.result?.protocolVersion;
        if (message.error || typeof version !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(version)) {
          status.textContent = 'Use the link in the chat to open the file.';
          return;
        }
        hostOrigin = event.origin;
        openLinks = !!message.result.hostCapabilities?.openLinks;
        serverTools = !!message.result.hostCapabilities?.serverTools;
        canMessage = !!message.result.hostCapabilities?.message;
        applyHostContext(message.result.hostContext);
        post({ method: 'ui/notifications/initialized', params: {} });
        reportSize();
        return;
      }
      if (event.origin !== hostOrigin) return;
      if (message.method === 'ping' && (typeof message.id === 'number' || typeof message.id === 'string')) {
        post({ id: message.id, result: {} });
      } else if (message.method === 'ui/notifications/host-context-changed') {
        applyHostContext(message.params);
        reportSize();
      } else if (message.method === 'ui/notifications/tool-input') {
        if (!hasToolResult) {
          const args = message.params?.arguments;
          const argModel = typeof args?.modelId === 'string' ? args.modelId.trim() : undefined;
          const argJobId = typeof args?.id === 'string' && uuidPattern.test(args.id) ? args.id : undefined;
          const input = args?.input && typeof args.input === 'object' ? args.input : {};
          const operation = typeof args?.operation === 'string' ? args.operation : '';
          if (argModel) currentModelLabel = argModel;
          if (argJobId) currentJobId = argJobId;
          // In 'image-to-video' only the last part says what the person will get.
          const target = operation.split('-to-').pop();
          currentKind = target.includes('video')
            ? 'video'
            : target.includes('image')
              ? 'image'
              : target.includes('3d')
                ? '3d'
                : /audio|speech|dialogue|music/.test(target)
                  ? 'audio'
                  : undefined;
          currentSettings = {
            duration: input.duration,
            resolution: input.resolution,
            aspectRatio: typeof input.aspectRatio === 'string' ? input.aspectRatio : undefined,
          };
          setExpectedShape();
          show('active', argModel ? 'Starting' : 'Loading');
          reportSize();
        }
      } else if (message.method === 'ui/notifications/tool-result') {
        renderEpoch += 1;
        render(message.params, false);
        reportSize();
      } else if (message.method === 'ui/notifications/tool-cancelled') {
        renderEpoch += 1;
        stopPolling();
        stopClock();
        clearMedia();
        show('cancelled', 'This request was cancelled.');
        reportSize();
      } else if (message.method === 'ui/resource-teardown' && (typeof message.id === 'number' || typeof message.id === 'string')) {
        teardownAll();
        window.removeEventListener('message', receive);
        post({ id: message.id, result: {} });
      } else if (openLinkId !== undefined && message.id === openLinkId) {
        openLinkId = undefined;
        if (message.error || message.result?.isError) note.textContent = 'The chat app didn’t open the file. Use the link in the chat.';
      } else if (retryId !== undefined && message.id === retryId) {
        retryId = undefined;
        if (message.error || message.result?.isError) note.textContent = 'Ask in the chat to try again.';
      } else if (pollRequestId !== undefined && message.id === pollRequestId) {
        endCheck();
        if (pollEpoch !== renderEpoch) return;
        if (message.error || message.result?.isError) {
          checkFailed(message.result?.structuredContent?.error?.code);
          return;
        }
        pollErrors = 0;
        render(message.result, true);
        reportSize();
      }
    }
    window.addEventListener('message', receive);
    post({
      id: 1,
      method: 'ui/initialize',
      params: {
        appInfo: { name: 'OpenGen result', version: '1.2.0' },
        appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
        protocolVersion: '2026-01-26',
      },
    });
  })();
</script>
</body>
</html>`;
