// The MCP host serves this static resource before it has any job data.
export const jobResultHtml = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>OpenGen private preview</title>
<style>
  :root {
    color-scheme: light dark;
    --canvas: #061c15;
    --surface: #0c271e;
    --surface-subtle: rgba(246, 243, 236, 0.05);
    --ink: #faf8f2;
    --muted: #e2dfd6;
    --subtle: #b8c9bf;
    --line: rgba(246, 243, 236, 0.22);
    --accent: #d81757;
    --on-accent: #ffffff;
    --signal: #8ee5ea;
    --ok: #6ee7b7;
    --warn: #fbbf24;
    --focus-ring: #f6f3ec;
  }
  @media (prefers-color-scheme: light) {
    :root:not([data-theme="dark"]) {
      --canvas: #f4f7f5;
      --surface: #ffffff;
      --surface-subtle: rgba(12, 39, 30, 0.04);
      --ink: #0c271e;
      --muted: #354c43;
      --subtle: #50695f;
      --line: rgba(12, 39, 30, 0.16);
      --accent: #c4124d;
      --on-accent: #ffffff;
      --signal: #0d7a82;
      --ok: #0f766e;
      --warn: #b45309;
      --focus-ring: #0c271e;
    }
  }
  :root[data-theme="light"] {
    --canvas: #f4f7f5;
    --surface: #ffffff;
    --surface-subtle: rgba(12, 39, 30, 0.04);
    --ink: #0c271e;
    --muted: #354c43;
    --subtle: #50695f;
    --line: rgba(12, 39, 30, 0.16);
    --accent: #c4124d;
    --on-accent: #ffffff;
    --signal: #0d7a82;
    --ok: #0f766e;
    --warn: #b45309;
    --focus-ring: #0c271e;
  }
  * { box-sizing: border-box; }
  body { margin: 0; color: var(--ink); font: 15px/1.45 "Avenir Next", "Segoe UI", sans-serif; }
  main { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; flex-shrink: 0; }
  .brand::before { content: ""; width: 8px; height: 8px; background: var(--accent); box-shadow: 3px 3px 0 var(--signal); }
  .pill { display: inline-flex; align-items: center; gap: 6px; color: var(--subtle); font: 11px/1.25 ui-monospace, Menlo, monospace; letter-spacing: .08em; text-transform: uppercase; white-space: nowrap; }
  .dot { width: 7px; height: 7px; border-radius: 999px; background: var(--subtle); display: none; }
  .pill[data-tone="active"] { color: var(--signal); }
  .pill[data-tone="active"] .dot { display: inline-block; background: var(--signal); animation: pulse 1.6s ease-in-out infinite; }
  .pill[data-tone="ready"] { color: var(--ok); }
  .pill[data-tone="ready"] .dot { display: inline-block; background: var(--ok); }
  .pill[data-tone="warn"] { color: var(--warn); }
  .pill[data-tone="warn"] .dot { display: inline-block; background: var(--warn); }
  .pill[data-tone="error"] { color: var(--accent); }
  .pill[data-tone="error"] .dot { display: inline-block; background: var(--accent); }
  @keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .4; transform: scale(.85); } }
  @media (prefers-reduced-motion: reduce) { .pill[data-tone="active"] .dot { animation: none; } }
  .meta { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 16px; background: var(--surface-subtle); border-bottom: 1px solid var(--line); font: 12px/1.35 ui-monospace, Menlo, monospace; color: var(--subtle); }
  .meta[hidden] { display: none; }
  .meta-info { display: flex; align-items: center; gap: 8px; min-width: 0; overflow: hidden; }
  .model { color: var(--ink); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .job-id, .elapsed { color: var(--subtle); white-space: nowrap; }
  .refresh { padding: 4px 10px; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: var(--ink); font: 12px/1.2 "Avenir Next", "Segoe UI", sans-serif; font-weight: 600; cursor: pointer; white-space: nowrap; }
  .refresh:hover:not(:disabled) { border-color: var(--signal); color: var(--signal); }
  .refresh:disabled { opacity: .55; cursor: default; }
  .refresh:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .refresh[hidden] { display: none; }
  .body { padding: 14px 16px 16px; }
  .status { margin: 0; color: var(--muted); }
  .media { display: grid; gap: 14px; margin-top: 12px; max-height: 440px; overflow-y: auto; }
  .media:empty { display: none; }
  figure { margin: 0; min-width: 0; }
  video, img { display: block; width: 100%; max-height: 360px; object-fit: contain; background: var(--canvas); border-radius: 8px; }
  audio { display: block; width: 100%; border-radius: 8px; background: var(--canvas); }
  figcaption { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
  .kind { color: var(--muted); font-size: 13px; }
  a { padding: 7px 12px; border-radius: 6px; color: var(--on-accent); background: var(--accent); font-weight: 600; text-decoration: none; white-space: nowrap; }
  a:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
</style>
</head>
<body>
<main id="preview" aria-label="OpenGen private preview">
  <header>
    <span class="brand">OpenGen</span>
    <span class="pill" id="pill"><span class="dot" aria-hidden="true"></span><span id="badge">Private result</span></span>
  </header>
  <div class="meta" id="meta" hidden>
    <div class="meta-info">
      <span class="model" id="model" hidden></span>
      <span class="job-id" id="job-id" hidden></span>
      <span class="elapsed" id="elapsed" hidden></span>
    </div>
    <button type="button" class="refresh" id="refresh" hidden>Refresh</button>
  </div>
  <div class="body">
    <p class="status" id="status" role="status">Waiting for the job result…</p>
    <div class="media" id="media"></div>
  </div>
</main>
<script>
  (() => {
    const host = window.parent;
    const preview = document.getElementById('preview');
    const pill = document.getElementById('pill');
    const badge = document.getElementById('badge');
    const metaRow = document.getElementById('meta');
    const modelEl = document.getElementById('model');
    const jobIdEl = document.getElementById('job-id');
    const elapsedEl = document.getElementById('elapsed');
    const refreshBtn = document.getElementById('refresh');
    const status = document.getElementById('status');
    const media = document.getElementById('media');
    const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    const videoTypes = new Set(['video/mp4', 'video/webm']);
    const audioTypes = new Set(['audio/mpeg', 'audio/wav']);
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
    let nextId = 1;
    let openLinkId;
    let lastHeight = 0;
    let hasToolResult = false;
    let renderEpoch = 0;
    let currentJobId;
    let currentModelLabel;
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

    function applyTheme(theme) {
      if (theme === 'light' || theme === 'dark') {
        document.documentElement.dataset.theme = theme;
      }
    }
    function setBadge(label, tone) {
      badge.textContent = label;
      if (tone) pill.dataset.tone = tone;
      else delete pill.dataset.tone;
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
    function startClock() {
      if (clockStartedAt === undefined) clockStartedAt = Date.now();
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
    function updateMetaRow(modelLabel, jobId, showRefresh) {
      const hasModel = typeof modelLabel === 'string' && modelLabel.length > 0;
      const hasJob = typeof jobId === 'string' && jobId.length > 0;
      modelEl.textContent = hasModel ? modelLabel : '';
      modelEl.hidden = !hasModel;
      if (hasJob) {
        jobIdEl.textContent = (hasModel ? '· ' : 'Job ') + jobId.slice(0, 8);
        jobIdEl.title = jobId;
        jobIdEl.hidden = false;
      } else {
        jobIdEl.textContent = '';
        jobIdEl.removeAttribute('title');
        jobIdEl.hidden = true;
      }
      refreshBtn.hidden = !(showRefresh && serverTools && currentJobId);
      metaRow.hidden = !hasModel && !hasJob && elapsedEl.hidden && refreshBtn.hidden;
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
        updateMetaRow(currentModelLabel, currentJobId, false);
        status.textContent = 'Automatic refresh requires read permission. Check this job in OpenGen.';
        reportSize();
        return;
      }
      const fatal = ['unauthorized', 'policy_denied', 'not_found', 'job_not_found'].includes(errCode);
      if (fatal || pollErrors >= maxPollErrors) {
        if (fatal) awaitingResult = false;
        stopClock();
        updateMetaRow(currentModelLabel, currentJobId, !fatal);
        status.textContent = fatal
          ? 'Preview unavailable. Check this job in OpenGen.'
          : 'Auto-refresh paused. Click Refresh or check this job in OpenGen.';
        reportSize();
      } else {
        schedulePoll();
      }
    }
    function schedulePoll() {
      if (!serverTools || !currentJobId || pollRequestId !== undefined || pollTimer !== undefined) return;
      if (pollCount >= maxPolls) {
        stopClock();
        updateMetaRow(currentModelLabel, currentJobId, true);
        status.textContent = 'Still processing. Click Refresh or check this job in OpenGen.';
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
        media: [],
      };
    }
    function activeStatusCopy(data) {
      const pct = typeof data.percent === 'number' && Number.isFinite(data.percent) ? ' (' + Math.round(data.percent) + '%)' : '';
      let headline;
      if (data.status === 'queued') headline = 'Queued for generation…';
      else if (data.status === 'submitting') headline = 'Submitting to provider…';
      else if (data.status === 'pending') headline = 'Generation complete — preparing private delivery…';
      else if (data.providerPhase === 'queued') headline = 'Queued at provider…';
      else headline = 'Generating' + pct + '…';
      return serverTools && currentJobId
        ? headline + ' Updating automatically.'
        : headline + ' Check this job again when it finishes.';
    }
    function render(result, fromPoll) {
      clearMedia();
      hasToolResult = true;
      if (!fromPoll) {
        stopPolling();
      }
      const data = result?._meta?.openGenPreview ?? (!result?.isError ? deriveFallbackPreview(result) : null);
      if (result?.isError || !data || !Array.isArray(data.media)) {
        stopPolling();
        stopClock();
        setBadge('Unavailable', 'error');
        updateMetaRow(currentModelLabel, currentJobId, false);
        status.textContent = 'Preview unavailable. Check this job in OpenGen.';
        return;
      }

      const nextJobId = typeof data.jobId === 'string' && uuidPattern.test(data.jobId) ? data.jobId : undefined;
      if (nextJobId && nextJobId !== currentJobId) {
        if (currentJobId !== undefined) currentModelLabel = undefined;
        currentJobId = nextJobId;
        pollCount = 0;
        pollErrors = 0;
        clockStartedAt = undefined;
      }
      const label =
        typeof data.modelId === 'string' && data.modelId.trim()
          ? data.modelId.trim()
          : typeof data.routeId === 'string' && data.routeId.trim()
            ? data.routeId.trim()
            : currentModelLabel;
      if (label) currentModelLabel = label;

      if (activeStatuses.has(data.status)) {
        const badgeLabel =
          data.status === 'queued'
            ? 'Queued'
            : data.status === 'submitting'
              ? 'Submitting'
              : data.status === 'pending'
                ? 'Delivering'
                : 'Processing';
        setBadge(badgeLabel, 'active');
        startClock();
        updateMetaRow(currentModelLabel, currentJobId, true);
        status.textContent = activeStatusCopy(data);
        awaitingResult = true;
        schedulePoll();
        return;
      }

      stopPolling();
      stopClock();

      if (data.status === 'submission-unknown') {
        setBadge('Unresolved', 'warn');
        updateMetaRow(currentModelLabel, currentJobId, true);
        status.textContent = 'Job acceptance is unresolved. Check this job again.';
        return;
      }
      if (!['available', 'ready', 'succeeded', 'partial'].includes(data.status)) {
        if (data.status === 'expired') {
          setBadge('Expired', 'warn');
          status.textContent = 'This preview has expired.';
        } else if (data.status === 'failed') {
          setBadge('Failed', 'error');
          status.textContent = 'This job has no delivered result.';
        } else if (data.status === 'cancelled') {
          setBadge('Cancelled', 'warn');
          status.textContent = 'This generation was cancelled.';
        } else {
          setBadge('Unavailable', 'warn');
          status.textContent = 'This job has no available preview.';
        }
        updateMetaRow(currentModelLabel, currentJobId, data.status === 'expired');
        return;
      }

      for (const item of data.media.slice(0, 20)) {
        if (typeof item?.url !== 'string' || typeof item.expiresAt !== 'string') continue;
        const isVideo = videoTypes.has(item.mediaType);
        const isAudio = audioTypes.has(item.mediaType);
        if (!isVideo && !isAudio && !imageTypes.has(item.mediaType)) continue;
        const expiresAt = Date.parse(item.expiresAt);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) continue;
        let url;
        try { url = new URL(item.url); } catch { continue; }
        if (url.protocol !== 'https:' || url.username || url.password) continue;

        const figure = document.createElement('figure');
        const asset = document.createElement(isVideo ? 'video' : isAudio ? 'audio' : 'img');
        const caption = document.createElement('figcaption');
        const kind = document.createElement('span');
        const link = document.createElement('a');
        const labelText = isVideo ? 'Video' : isAudio ? 'Audio' : 'Image';
        if (isVideo) {
          asset.controls = true;
          asset.playsInline = true;
          asset.preload = 'metadata';
          asset.setAttribute('aria-label', 'Generated video');
        } else if (isAudio) {
          asset.controls = true;
          asset.preload = 'metadata';
          asset.setAttribute('aria-label', 'Generated audio');
        } else {
          asset.alt = 'Generated image';
          asset.loading = 'lazy';
        }
        asset.addEventListener('error', () => {
          if (figure.isConnected) status.textContent = 'The preview could not load. You can open the file directly.';
        });
        kind.className = 'kind';
        kind.textContent = labelText;
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Open ' + labelText.toLowerCase();

        function dispose() {
          clearTimeout(expiry);
          cleanup.delete(dispose);
          figure.remove();
          link.removeAttribute('href');
          asset.removeAttribute('src');
          if (isVideo || isAudio) asset.load();
        }
        function expire() {
          dispose();
          if (!media.childElementCount) {
            setBadge('Expired', 'warn');
            updateMetaRow(currentModelLabel, currentJobId, true);
            status.textContent = serverTools && currentJobId
              ? 'This preview link has expired. Click Refresh to load a new link.'
              : 'This preview link has expired. Check this job again.';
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
            post({ id: openLinkId, method: 'ui/open-link', params: { url: url.href } });
          }
        });
        const expiry = setTimeout(expire, Math.min(expiresAt - Date.now(), 2147483647));
        cleanup.add(dispose);
        caption.append(kind, link);
        figure.append(asset, caption);
        media.append(figure);
        asset.src = url.href;
      }

      if (media.childElementCount) {
        setBadge(data.status === 'partial' ? 'Partial' : 'Ready', 'ready');
        updateMetaRow(currentModelLabel, currentJobId, false);
        status.textContent = data.status === 'partial' ? 'Some results are available.' : 'Your result is ready.';
      } else {
        setBadge('Unavailable', 'warn');
        updateMetaRow(currentModelLabel, currentJobId, true);
        status.textContent = 'There is no current preview. Check this job in OpenGen.';
      }
    }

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
      status.textContent = 'Open this preview from the OpenGen job tool.';
      return;
    }
    function receive(event) {
      if (event.source !== host || event.data?.jsonrpc !== '2.0') return;
      const message = event.data;
      if (hostOrigin === undefined) {
        if (message.id !== 1) return;
        const version = message.result?.protocolVersion;
        if (message.error || typeof version !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(version)) {
          status.textContent = 'Use the private result link in chat to open the file.';
          return;
        }
        hostOrigin = event.origin;
        openLinks = !!message.result.hostCapabilities?.openLinks;
        serverTools = !!message.result.hostCapabilities?.serverTools;
        applyTheme(message.result.hostContext?.theme);
        post({ method: 'ui/notifications/initialized', params: {} });
        reportSize();
        return;
      }
      if (event.origin !== hostOrigin) return;
      if (message.method === 'ping' && (typeof message.id === 'number' || typeof message.id === 'string')) {
        post({ id: message.id, result: {} });
      } else if (message.method === 'ui/notifications/host-context-changed') {
        applyTheme(message.params?.theme);
      } else if (message.method === 'ui/notifications/tool-input') {
        if (!hasToolResult) {
          const args = message.params?.arguments;
          const argModel = typeof args?.modelId === 'string' ? args.modelId.trim() : undefined;
          const argJobId = typeof args?.id === 'string' && uuidPattern.test(args.id) ? args.id : undefined;
          if (argModel) currentModelLabel = argModel;
          if (argJobId) currentJobId = argJobId;
          setBadge(argModel ? 'Submitting' : 'Loading', 'active');
          updateMetaRow(currentModelLabel, currentJobId, false);
          status.textContent = argModel ? 'Submitting generation…' : 'Loading job preview…';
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
        setBadge('Cancelled', 'warn');
        updateMetaRow(currentModelLabel, currentJobId, false);
        status.textContent = 'The preview request was cancelled.';
        reportSize();
      } else if (message.method === 'ui/resource-teardown' && (typeof message.id === 'number' || typeof message.id === 'string')) {
        teardownAll();
        window.removeEventListener('message', receive);
        post({ id: message.id, result: {} });
      } else if (openLinkId !== undefined && message.id === openLinkId) {
        openLinkId = undefined;
        if (message.error) status.textContent = 'This host could not open the file.';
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
        appInfo: { name: 'OpenGen private preview', version: '1.1.0' },
        appCapabilities: {},
        protocolVersion: '2026-01-26',
      },
    });
  })();
</script>
</body>
</html>`;
