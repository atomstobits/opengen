import vm from 'node:vm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  createMediaCapabilityToken,
  JobStatusStore,
  type AccountStore,
  type JobStatusRow,
} from '@media-router/engine';
import { expect, it, vi } from 'vitest';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import { jobResultHtml } from '../apps/server/src/mcp-job-preview';

it('keeps job_get headless while attaching the private MCP result card only to generate and job_preview', async () => {
  const id = 'acb44a4c-3cc8-4c24-a44c-8c78829d585d';
  const storage = 'https://storage.example';
  const uri = 'ui://opengen/job-result';
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const video = {
    url: `${storage}/bucket/outputs/${id}/result.mp4?X-Amz-Signature=fixture`,
    mediaType: 'video/mp4',
    expiresAt,
  };
  const job: Record<string, unknown> = {
    id,
    status: 'succeeded',
    deliveryStatus: 'available',
    routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
    input: { modelId: 'bytedance/seedance-2.5', operation: 'text-to-video', prompt: 'Ocean waves' },
    outputs: [video],
  };
  const submit = vi.fn(async () => {
    throw new Error('Job lookup must not submit another generation.');
  });
  const accounts = {
    authenticate: async (token: string) => {
      if (token === 'owner-fixture') return { workspaceId: 'owner', scopes: ['read'] };
      if (token === 'other-fixture') return { workspaceId: 'other', scopes: ['read'] };
      return null;
    },
  } as unknown as AccountStore;
  const engine: EngineLike = {
    accounts,
    getExecutableRouteIds: () => [],
    submit,
    getJob: async (workspace, requestedId) =>
      workspace === 'owner' && requestedId.toLowerCase() === id ? (job as never) : null,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('Job lookup must not cancel.');
    },
    getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
  };
  const app = await buildApp({ engine, env: { NODE_ENV: 'test', S3_ENDPOINT: storage } });
  const owner = new Client({ name: 'private-result-owner', version: '1' });
  const other = new Client({ name: 'private-result-other', version: '1' });
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const url = new URL('/mcp', app.listeningOrigin);
    await owner.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: 'Bearer owner-fixture' } },
      }),
    );
    await other.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: 'Bearer other-fixture' } },
      }),
    );
    expect(owner.getInstructions()).toContain('call job_get with id');
    expect(owner.getInstructions()).toContain('Give the user every output link in your reply');
    expect(owner.getServerCapabilities()?.extensions?.['io.modelcontextprotocol/ui']).toEqual({
      mimeTypes: ['text/html;profile=mcp-app'],
    });
    const tools = (await owner.listTools()).tools;
    const lookup = tools.find((tool) => tool.name === 'job_get');
    const preview = tools.find((tool) => tool.name === 'job_preview');
    const generate = tools.find((tool) => tool.name === 'generate');
    // The preview belongs to job_preview, and each result tool asks for the links in the reply.
    expect(lookup?.description).toContain('use job_preview once');
    expect(lookup?.description).toContain('Always include clickable Open/Download output URLs');
    expect(preview?.description).toContain('Always include clickable Open/Download output URLs');
    expect(generate?.description).toContain('clickable Open or Download link for each output');
    const uiMetadata = {
      ui: { resourceUri: uri, preferredModelDisplayMode: 'inline' },
      'ui/resourceUri': uri,
    };
    // Headless polling tool MUST NOT declare UI metadata (prevents inline card spam on polls).
    expect(lookup?._meta).toBeUndefined();
    // Explicit preview and generate tools DO attach the interactive preview UI.
    expect(preview?._meta).toMatchObject(uiMetadata);
    expect(generate?._meta).toMatchObject(uiMetadata);

    const resource = (await owner.readResource({ uri })).contents[0];
    expect(resource).toMatchObject({
      uri,
      mimeType: 'text/html;profile=mcp-app',
      _meta: { ui: { csp: { resourceDomains: [storage] } } },
    });
    expect(JSON.stringify(resource)).not.toContain(video.url);
    expect((resource as { text: string }).text).toContain('/^\\d{4}-\\d{2}-\\d{2}$/');
    expect((resource as { text: string }).text).toContain(
      '<meta name="color-scheme" content="light dark">',
    );
    expect((resource as { text: string }).text).toContain('@media (prefers-color-scheme: light)');

    // Headless job_get returns links and _meta.openGenPreview (for live card self-polling) WITHOUT ui.resourceUri.
    const getRes = await owner.callTool({ name: 'job_get', arguments: { id } });
    expect(getRes.structuredContent).toEqual(job);
    expect(getRes.content).toMatchObject([
      { type: 'text', text: JSON.stringify(job) },
      { type: 'resource_link', uri: video.url, mimeType: 'video/mp4' },
    ]);
    expect(getRes._meta).toEqual({
      openGenPreview: {
        jobId: id,
        modelId: 'bytedance/seedance-2.5',
        routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
        status: 'available',
        media: [video],
      },
    });
    expect(getRes._meta).not.toHaveProperty('ui');
    expect(getRes._meta).not.toHaveProperty('ui/resourceUri');

    // Dedicated job_preview attaches uiMetadata + verified openGenPreview.
    const previewRequest = { name: 'job_preview', arguments: { id } };
    const visible = await owner.callTool(previewRequest);
    expect(visible.structuredContent).toEqual(job);
    expect(visible.content).toEqual(getRes.content);
    expect(visible._meta).toEqual({
      ...uiMetadata,
      openGenPreview: {
        jobId: id,
        modelId: 'bytedance/seedance-2.5',
        routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
        status: 'available',
        media: [video],
      },
    });
    const uppercase = await owner.callTool({
      ...previewRequest,
      arguments: { id: id.toUpperCase() },
    });
    expect(uppercase.content).toEqual(visible.content);
    expect(uppercase._meta?.openGenPreview).toEqual(visible._meta?.openGenPreview);

    // Foreign workspace fails closed on BOTH job_get and job_preview without leaking metadata or URLs.
    for (const toolName of ['job_get', 'job_preview'] as const) {
      const hidden = await other.callTool({ name: toolName, arguments: { id } });
      expect(hidden.isError).toBe(true);
      expect(hidden._meta).toBeUndefined();
      expect(JSON.stringify(hidden)).not.toContain(video.url);
    }

    (job.outputs as unknown[]).push({
      ...video,
      url: video.url.replace(storage, 'https://untrusted.example'),
    });
    (job.outputs as unknown[]).push({ ...video, expiresAt: '2000-01-01T00:00:00.000Z' });
    const filtered = await owner.callTool(previewRequest);
    expect(filtered._meta?.openGenPreview).toEqual({
      jobId: id,
      modelId: 'bytedance/seedance-2.5',
      routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
      status: 'available',
      media: [video],
    });
    expect(filtered.content).toHaveLength(2);

    job.deliveryStatus = 'pending';
    const pending = await owner.callTool(previewRequest);
    expect(pending._meta?.openGenPreview).toEqual({
      jobId: id,
      modelId: 'bytedance/seedance-2.5',
      routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
      status: 'pending',
      media: [],
    });
    expect(pending.content).toHaveLength(1);

    for (const [jobStatus, delivery, expectedStatus] of [
      ['queued', 'unverified', 'queued'],
      ['running', 'unverified', 'running'],
      ['failed', 'pending', 'failed'],
      ['submission-unknown', 'pending', 'submission-unknown'],
      ['cancelled', 'failed', 'cancelled'],
    ]) {
      job.status = jobStatus!;
      job.deliveryStatus = delivery!;
      const incomplete = await owner.callTool(previewRequest);
      expect(incomplete._meta?.openGenPreview).toEqual({
        jobId: id,
        modelId: 'bytedance/seedance-2.5',
        routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
        status: expectedStatus,
        media: [],
      });
    }
    expect(submit).not.toHaveBeenCalled();
  } finally {
    await owner.close();
    await other.close();
    await app.close();
  }
});

it('promotes verified first-party /media capability URLs in MCP job_get and job_preview and allows both public and storage CSP domains', async () => {
  const id = 'acb44a4c-3cc8-4c24-a44c-8c78829d585d';
  const otherId = '11111111-2222-4333-8444-555555555555';
  const fileId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const publicOrigin = 'https://opengen.example';
  const storage = 'https://storage.example';
  const secret = 'm'.repeat(48);
  const uri = 'ui://opengen/job-result';

  const validPng = createMediaCapabilityToken({
    key: `outputs/${id}/${fileId}.png`,
    mediaType: 'image/png',
    secret,
    expiresInSeconds: 600,
  });
  const foreignJob = createMediaCapabilityToken({
    key: `outputs/${otherId}/${fileId}.png`,
    mediaType: 'image/png',
    secret,
    expiresInSeconds: 600,
  });
  const validOutput = {
    url: `${publicOrigin}/media/${validPng.token}`,
    mediaType: 'image/png',
    expiresAt: validPng.expiresAt,
  };
  const job = {
    id,
    status: 'succeeded',
    deliveryStatus: 'available',
    outputs: [
      validOutput,
      // Foreign job capability must never be promoted.
      {
        url: `${publicOrigin}/media/${foreignJob.token}`,
        mediaType: 'image/png',
        expiresAt: foreignJob.expiresAt,
      },
      // Tampered token must never be promoted.
      {
        url: `${publicOrigin}/media/v1.${'A'.repeat(50)}.${'B'.repeat(43)}.png`,
        mediaType: 'image/png',
        expiresAt: validPng.expiresAt,
      },
      // Wrong declared mediaType must never be promoted.
      {
        url: validOutput.url,
        mediaType: 'video/mp4',
        expiresAt: validPng.expiresAt,
      },
      // Non-canonical query-mutated output URL must never be promoted.
      {
        url: `${validOutput.url}?extra=1`,
        mediaType: 'image/png',
        expiresAt: validPng.expiresAt,
      },
    ],
  };
  const accounts = {
    authenticate: async (token: string) =>
      token === 'owner-fixture' ? { workspaceId: 'owner', scopes: ['read'] } : null,
  } as unknown as AccountStore;
  const engine: EngineLike = {
    accounts,
    getExecutableRouteIds: () => [],
    submit: async () => {
      throw new Error('unused');
    },
    getJob: async (workspace, requestedId) =>
      workspace === 'owner' && requestedId.toLowerCase() === id ? (job as never) : null,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('unused');
    },
    getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
  };
  const app = await buildApp({
    engine,
    publicUrl: publicOrigin,
    env: { NODE_ENV: 'test', S3_ENDPOINT: storage, MR_SESSION_SECRET: secret },
  });
  const owner = new Client({ name: 'first-party-owner', version: '1' });
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    await owner.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { Authorization: 'Bearer owner-fixture' } },
      }),
    );
    const resource = (await owner.readResource({ uri })).contents[0];
    expect(resource).toMatchObject({
      uri,
      mimeType: 'text/html;profile=mcp-app',
      _meta: { ui: { csp: { resourceDomains: [publicOrigin, storage] } } },
    });

    const visible = await owner.callTool({ name: 'job_get', arguments: { id } });
    expect(visible.content).toMatchObject([
      { type: 'text', text: JSON.stringify(job) },
      { type: 'resource_link', uri: validOutput.url, mimeType: 'image/png' },
    ]);
    expect(visible._meta).toEqual({
      openGenPreview: {
        jobId: id,
        status: 'available',
        media: [validOutput],
      },
    });

    const card = await owner.callTool({ name: 'job_preview', arguments: { id } });
    expect(card._meta).toMatchObject({
      ui: { resourceUri: uri, preferredModelDisplayMode: 'inline' },
      'ui/resourceUri': uri,
      openGenPreview: {
        jobId: id,
        status: 'available',
        media: [validOutput],
      },
    });
  } finally {
    await owner.close();
    await app.close();
  }
});

it('always attaches _meta.openGenPreview on generate (waitMs:0 and wait fallback) and headless job_get compact /status polls', async () => {
  const id = '7fa8f56b-48da-4315-88ce-fc076dddbae2';
  const routeId = 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5';
  const uri = 'ui://opengen/job-result';
  let statusRow: JobStatusRow = {
    id,
    status: 'running',
    delivery_status: 'pending',
    route_id: routeId,
    deployment_id: 'byteplus-modelark-ap-southeast-1',
    created_at: '2026-12-10T00:01:44.187Z',
    updated_at: '2026-12-10T00:04:19.126Z',
    reserved_micros: '2959632',
    settled_micros: null,
    execution_progress: {
      phase: 'running',
      percent: 42,
      observedAt: '2026-12-10T00:04:19.118Z',
      source: 'provider',
      providerPhase: 'processing',
      queuePosition: null,
    },
  };
  let failStatusOnce = false;
  let queryCount = 0;
  const jobStatus = new JobStatusStore(
    {
      query: async () => {
        queryCount += 1;
        if (failStatusOnce) {
          failStatusOnce = false;
          throw new Error('transient status error');
        }
        return { rows: [statusRow] };
      },
    },
    { pollIntervalMs: 50 },
  );
  const queuedJob = {
    id,
    workspaceId: 'owner',
    status: 'queued',
    deliveryStatus: 'pending',
    routeId,
    deploymentId: 'byteplus-modelark-ap-southeast-1',
    input: {
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      prompt: 'A glowing studio montage',
    },
    outputs: [],
    error: null,
    createdAt: '2026-12-10T00:01:44.187Z',
    updatedAt: '2026-12-10T00:01:44.187Z',
    reservedMicros: 2959632,
    settledMicros: null,
    attemptCount: 0,
  };
  const accounts = {
    authenticate: async (token: string) =>
      token === 'owner-fixture' ? { workspaceId: 'owner', scopes: ['read', 'generate'] } : null,
  } as unknown as AccountStore;
  const engine: EngineLike = {
    accounts,
    jobStatus,
    getExecutableRouteIds: () => [routeId],
    submit: async () => queuedJob as never,
    getJob: async (_ws, requestedId) => (requestedId === id ? (queuedJob as never) : null),
    listJobs: async () => [],
    cancel: async () => queuedJob as never,
    getBalance: async () => ({ availableMicros: 10_000_000, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
  };
  const app = await buildApp({
    engine,
    publicUrl: 'https://opengen.dev',
    env: { NODE_ENV: 'test' },
  });
  const client = new Client({ name: 'preview-envelope-client', version: '1' });
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { Authorization: 'Bearer owner-fixture' } },
      }),
    );

    // 1. generate without waitMs MUST attach _meta.openGenPreview (never "Preview unavailable")
    // and active polling/ETA/cancellable metadata.
    const immediateGen = await client.callTool({
      name: 'generate',
      arguments: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'A glowing studio montage', duration: 4, resolution: '1080p' },
        idempotencyKey: 'preview-no-wait-1',
      },
    });
    expect(immediateGen.isError).not.toBe(true);
    expect(immediateGen.structuredContent).toMatchObject({
      id,
      status: 'queued',
      typicalDurationSeconds: { min: 120, max: 240 },
      recommendedWaitMs: 40_000,
      cancellable: true,
    });
    expect(typeof (immediateGen.structuredContent as Record<string, unknown>).elapsedSeconds).toBe(
      'number',
    );
    expect(
      String((immediateGen.structuredContent as Record<string, unknown>).pollGuidance),
    ).toContain('waitMs=40000');
    expect(immediateGen._meta).toEqual({
      ui: { resourceUri: uri, preferredModelDisplayMode: 'inline' },
      'ui/resourceUri': uri,
      openGenPreview: {
        jobId: id,
        modelId: 'bytedance/seedance-2.5',
        routeId,
        status: 'queued',
        media: [],
      },
    });

    // 2. generate with waitMs whose compact status wait times out returns accepted job with latest status without calling getJob().
    let getJobCalls = 0;
    const originalGetJob = engine.getJob;
    engine.getJob = async (ws, requestedId) => {
      getJobCalls += 1;
      return originalGetJob(ws, requestedId);
    };
    const timedOutGen = await client.callTool({
      name: 'generate',
      arguments: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'A glowing studio montage', duration: 4, resolution: '1080p' },
        idempotencyKey: 'preview-wait-timeout-1',
        waitMs: 80,
      },
    });
    engine.getJob = originalGetJob;
    expect(timedOutGen.isError).not.toBe(true);
    expect(getJobCalls).toBe(0);
    expect(timedOutGen._meta).toMatchObject({
      ui: { resourceUri: uri, preferredModelDisplayMode: 'inline' },
      openGenPreview: {
        jobId: id,
        modelId: 'bytedance/seedance-2.5',
        routeId,
        status: 'running',
        providerPhase: 'processing',
        percent: 42,
        media: [],
      },
    });

    // 2b. generate with waitMs whose post-submit wait fails MUST still attach _meta.openGenPreview.
    failStatusOnce = true;
    const fallbackGen = await client.callTool({
      name: 'generate',
      arguments: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'A glowing studio montage', duration: 4, resolution: '1080p' },
        idempotencyKey: 'preview-wait-fallback-1',
        waitMs: 120,
      },
    });
    expect(fallbackGen.isError).not.toBe(true);
    expect(fallbackGen._meta).toMatchObject({
      ui: { resourceUri: uri, preferredModelDisplayMode: 'inline' },
      openGenPreview: {
        jobId: id,
        modelId: 'bytedance/seedance-2.5',
        routeId,
        status: 'queued',
        media: [],
      },
    });

    // 3. Headless job_get(waitMs) without afterRevision actually waits across the window and attaches
    // _meta.openGenPreview (without ui.resourceUri) plus active ETA/cancellable metadata (BytePlus running => cancellable: false).
    queryCount = 0;
    const polled = await client.callTool({
      name: 'job_get',
      arguments: { id, waitMs: 120 },
    });
    expect(polled.isError).not.toBe(true);
    expect(queryCount).toBeGreaterThanOrEqual(2);
    expect(polled.structuredContent).toMatchObject({
      id,
      status: 'running',
      changed: false,
      timedOut: true,
      typicalDurationSeconds: { min: 120, max: 240 },
      recommendedWaitMs: 40_000,
      cancellable: false,
    });
    expect(String((polled.structuredContent as Record<string, unknown>).pollGuidance)).toContain(
      'waitMs=40000',
    );
    expect(polled._meta).toEqual({
      openGenPreview: {
        jobId: id,
        modelId: 'bytedance/seedance-2.5',
        routeId,
        status: 'running',
        providerPhase: 'processing',
        percent: 42,
        media: [],
      },
    });
    expect(polled._meta).not.toHaveProperty('ui');

    // 4. job_get accepts waitMs up to 40000 and rejects > 40000.
    const toolsList = (await client.listTools()).tools;
    const jobGetSchema = toolsList.find((t) => t.name === 'job_get')?.inputSchema as {
      properties?: { waitMs?: { maximum?: number } };
    };
    expect(jobGetSchema?.properties?.waitMs?.maximum).toBe(40_000);
  } finally {
    await client.close();
    await app.close();
  }
});

it('executes the real jobResultHtml MCP App script end-to-end: tool-input, running self-poll via job_get, live swap to video, and teardown', () => {
  vi.useFakeTimers();
  try {
    const openTag = '<script>';
    const closeTag = '</script>';
    const scriptStart = jobResultHtml.indexOf(openTag);
    const scriptEnd = jobResultHtml.lastIndexOf(closeTag);
    expect(scriptStart).toBeGreaterThan(-1);
    expect(scriptEnd).toBeGreaterThan(scriptStart);
    const scriptSource = jobResultHtml.slice(scriptStart + openTag.length, scriptEnd);

    type Listener = (event: Record<string, unknown>) => void;
    const makeEl = (tag: string, id?: string) => {
      const listeners = new Map<string, Listener[]>();
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        id: id ?? '',
        hidden: false,
        disabled: false,
        textContent: '',
        className: '',
        title: '',
        href: '',
        src: '',
        target: '',
        rel: '',
        controls: false,
        playsInline: false,
        preload: '',
        alt: '',
        loading: '',
        dataset: {} as Record<string, string>,
        attributes: {} as Record<string, string>,
        children: [] as Record<string, unknown>[],
        isConnected: true,
        get childElementCount() {
          return (this.children as unknown[]).length;
        },
        append(...nodes: Record<string, unknown>[]) {
          (this.children as Record<string, unknown>[]).push(...nodes);
        },
        remove() {
          this.isConnected = false;
          const idx = (elements.media.children as unknown[]).indexOf(this);
          if (idx >= 0) (elements.media.children as unknown[]).splice(idx, 1);
        },
        setAttribute(k: string, v: string) {
          (this.attributes as Record<string, string>)[k] = v;
        },
        removeAttribute(k: string) {
          delete (this.attributes as Record<string, string>)[k];
          if (k === 'href') this.href = '';
          if (k === 'src') this.src = '';
          if (k === 'title') this.title = '';
        },
        load() {},
        getBoundingClientRect: () => ({ height: 180 }),
        addEventListener(type: string, fn: Listener) {
          const list = listeners.get(type) ?? [];
          list.push(fn);
          listeners.set(type, list);
        },
        click() {
          for (const fn of listeners.get('click') ?? []) fn({});
        },
      };
      return el;
    };

    const elements = {
      preview: makeEl('main', 'preview'),
      pill: makeEl('span', 'pill'),
      badge: makeEl('span', 'badge'),
      meta: makeEl('div', 'meta'),
      model: makeEl('span', 'model'),
      'job-id': makeEl('span', 'job-id'),
      elapsed: makeEl('span', 'elapsed'),
      refresh: makeEl('button', 'refresh'),
      status: makeEl('p', 'status'),
      media: makeEl('div', 'media'),
    };
    const posted: Array<{ message: Record<string, unknown>; targetOrigin: string }> = [];
    const windowListeners = new Map<string, Listener[]>();
    const parentWindow = {
      postMessage(message: Record<string, unknown>, targetOrigin: string) {
        posted.push({ message, targetOrigin });
      },
    };
    const windowObj: Record<string, unknown> = {
      parent: parentWindow,
      addEventListener(type: string, fn: Listener) {
        const list = windowListeners.get(type) ?? [];
        list.push(fn);
        windowListeners.set(type, list);
      },
      removeEventListener(type: string, fn: Listener) {
        const list = windowListeners.get(type) ?? [];
        windowListeners.set(
          type,
          list.filter((entry) => entry !== fn),
        );
      },
    };
    const documentObj = {
      documentElement: { dataset: {} as Record<string, string> },
      getElementById: (id: string) => elements[id as keyof typeof elements] ?? null,
      createElement: (tag: string) => makeEl(tag),
    };
    const dispatchMessage = (data: Record<string, unknown>, origin = 'https://host.example') => {
      for (const fn of [...(windowListeners.get('message') ?? [])]) {
        fn({ source: parentWindow, origin, data });
      }
    };

    vm.runInNewContext(scriptSource, {
      window: windowObj,
      document: documentObj,
      URL,
      Set,
      Date,
      Math,
      Number,
      String,
      Array,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    });

    // 1. Handshake sends ui/initialize; host responds advertising serverTools + dark theme.
    expect(posted[0]?.message).toMatchObject({ jsonrpc: '2.0', id: 1, method: 'ui/initialize' });
    dispatchMessage({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2026-01-26',
        hostCapabilities: { openLinks: {}, serverTools: {} },
        hostContext: { theme: 'light' },
      },
    });
    expect(documentObj.documentElement.dataset.theme).toBe('light');
    expect(posted.some((p) => p.message.method === 'ui/notifications/initialized')).toBe(true);

    // 2. tool-input shows model immediately before generate returns.
    dispatchMessage({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: { arguments: { modelId: 'bytedance/seedance-2.5' } },
    });
    expect(elements.model.textContent).toBe('bytedance/seedance-2.5');
    expect(elements.status.textContent).toContain('Submitting');

    // 3. tool-result with running job shows model, short jobId, Processing badge, and schedules in-place job_get self-poll.
    const jobId = '7fa8f56b-48da-4315-88ce-fc076dddbae2';
    dispatchMessage({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {
        _meta: {
          openGenPreview: {
            jobId,
            modelId: 'bytedance/seedance-2.5',
            status: 'running',
            providerPhase: 'processing',
            percent: 35,
            media: [],
          },
        },
      },
    });
    expect(elements.badge.textContent).toBe('Processing');
    expect(elements['job-id'].textContent).toBe('· 7fa8f56b');
    expect(elements.status.textContent).toContain('Generating (35%)');
    expect(elements.status.textContent).toContain('Updating automatically');

    // Advance 4s -> card emits tools/call('job_get', { id: jobId, waitMs: 25000, uiPoll: true })!
    vi.advanceTimersByTime(4_000);
    const pollCall = posted.find((p) => p.message.method === 'tools/call');
    expect(pollCall?.message).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'job_get', arguments: { id: jobId, waitMs: 25000, uiPoll: true } },
    });

    // 3b. Host replies with running status + revision -> next poll backs off to 15s and passes afterRevision!
    const rev1 = 'a'.repeat(64);
    dispatchMessage({
      jsonrpc: '2.0',
      id: pollCall!.message.id,
      result: {
        structuredContent: {
          id: jobId,
          status: 'running',
          revision: rev1,
          changed: false,
          timedOut: true,
        },
        _meta: {
          openGenPreview: {
            jobId,
            modelId: 'bytedance/seedance-2.5',
            status: 'running',
            providerPhase: 'processing',
            percent: 55,
            media: [],
          },
        },
      },
    });
    // Does not fire after 10s (old tight-poll delay).
    vi.advanceTimersByTime(10_000);
    expect(posted.filter((p) => p.message.method === 'tools/call')).toHaveLength(1);
    // Fires at 15s with afterRevision=rev1 + waitMs=25000 + uiPoll=true!
    vi.advanceTimersByTime(5_000);
    const pollCall2 = posted.filter((p) => p.message.method === 'tools/call')[1];
    expect(pollCall2?.message).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'job_get',
        arguments: { id: jobId, waitMs: 25000, afterRevision: rev1, uiPoll: true },
      },
    });

    // 3c. Transient poll error backs off by 15s before retrying with the same afterRevision.
    dispatchMessage({
      jsonrpc: '2.0',
      id: pollCall2!.message.id,
      result: {
        isError: true,
        structuredContent: { error: { code: 'status_read_timeout', message: 'Transient timeout' } },
      },
    });
    vi.advanceTimersByTime(14_999);
    expect(posted.filter((p) => p.message.method === 'tools/call')).toHaveLength(2);
    vi.advanceTimersByTime(1);
    const pollCall3 = posted.filter((p) => p.message.method === 'tools/call')[2];
    expect(pollCall3?.message).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'job_get',
        arguments: { id: jobId, waitMs: 25000, afterRevision: rev1, uiPoll: true },
      },
    });

    // 4. Host replies with finished video -> card swaps in-place to <video> and stops polling!
    const videoUrl = `https://opengen.dev/media/v1.payload.sig.mp4`;
    dispatchMessage({
      jsonrpc: '2.0',
      id: pollCall3!.message.id,
      result: {
        _meta: {
          openGenPreview: {
            jobId,
            modelId: 'bytedance/seedance-2.5',
            status: 'available',
            media: [
              {
                url: videoUrl,
                mediaType: 'video/mp4',
                expiresAt: new Date(Date.now() + 300_000).toISOString(),
              },
            ],
          },
        },
      },
    });
    expect(elements.badge.textContent).toBe('Ready');
    expect(elements.status.textContent).toBe('Your result is ready.');
    expect((elements.media.children as unknown[]).length).toBe(1);
    const pollCountAfterDone = posted.filter((p) => p.message.method === 'tools/call').length;
    vi.advanceTimersByTime(30_000);
    expect(posted.filter((p) => p.message.method === 'tools/call').length).toBe(pollCountAfterDone);

    // 4b. When the delivered link expires and Refresh returns insufficient_scope (generate-only token),
    // manual Refresh omits waitMs/afterRevision for immediate refresh and preserves the Expired badge.
    vi.advanceTimersByTime(300_000);
    expect(elements.badge.textContent).toBe('Expired');
    expect(elements.refresh.hidden).toBe(false);
    (elements.refresh.click as () => void)();
    const refreshCall = posted.filter((p) => p.message.method === 'tools/call').at(-1);
    expect(refreshCall?.message.params).toEqual({
      name: 'job_get',
      arguments: { id: jobId, uiPoll: true },
    });
    dispatchMessage({
      jsonrpc: '2.0',
      id: refreshCall!.message.id,
      result: {
        isError: true,
        structuredContent: { error: { code: 'insufficient_scope', message: 'Missing read scope' } },
      },
    });
    expect(elements.badge.textContent).toBe('Expired');
    expect(elements.status.textContent).toContain('read permission');
    expect(elements.status.textContent).not.toContain('still processing');
    expect(elements.refresh.hidden).toBe(true);

    // 5. Security: fallback status when _meta is absent never promotes raw structuredContent.outputs URLs.
    dispatchMessage({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {
        structuredContent: {
          id: jobId,
          status: 'running',
          deliveryStatus: 'pending',
          outputs: [
            {
              url: 'https://evil.example/leak.mp4',
              mediaType: 'video/mp4',
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          ],
        },
      },
    });
    expect(elements.badge.textContent).toBe('Processing');
    expect((elements.media.children as unknown[]).length).toBe(0);

    // 6. Teardown cleans up all timers cleanly.
    dispatchMessage({ jsonrpc: '2.0', id: 99, method: 'ui/resource-teardown', params: {} });
    expect(vi.getTimerCount()).toBe(0);
    expect(posted.some((p) => p.message.id === 99)).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it('returns JSON-RPC -32602 error for unknown MCP tools while preserving isError tool results for invalid arguments and 401 for private readonly tools', async () => {
  const accounts = {
    authenticate: async (token: string) =>
      token === 'owner-fixture' ? { workspaceId: 'owner', scopes: ['read', 'generate'] } : null,
  } as unknown as AccountStore;
  const engine: EngineLike = {
    accounts,
    getExecutableRouteIds: () => [],
    submit: async () => {
      throw new Error('unused');
    },
    getJob: async () => null,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('unused');
    },
    getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
  };
  const app = await buildApp({
    engine,
    publicUrl: 'https://opengen.dev',
    env: { NODE_ENV: 'test' },
  });
  try {
    // Unknown tool on zero-auth /mcp/readonly returns JSON-RPC error -32602 with no-store and CORS.
    const unknownRo = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'nonexistent_probe_tool', arguments: {} },
      },
    });
    expect(unknownRo.statusCode).toBe(200);
    expect(unknownRo.headers['cache-control']).toBe('no-store');
    expect(unknownRo.headers['access-control-allow-origin']).toBe('*');
    expect(unknownRo.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: {
        code: -32602,
        message: 'Unknown tool: nonexistent_probe_tool',
      },
    });

    // Unknown tool on authenticated /mcp also returns JSON-RPC error -32602.
    const unknownFull = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: 'Bearer owner-fixture',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: {
        jsonrpc: '2.0',
        id: 'probe-2',
        method: 'tools/call',
        params: { name: 'does_not_exist', arguments: {} },
      },
    });
    expect(unknownFull.statusCode).toBe(200);
    expect(unknownFull.json()).toEqual({
      jsonrpc: '2.0',
      id: 'probe-2',
      error: {
        code: -32602,
        message: 'Unknown tool: does_not_exist',
      },
    });

    // Registered tool with invalid arguments still returns CallToolResult with isError: true.
    const badArgs = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_model', arguments: {} },
      },
    });
    expect(badArgs.statusCode).toBe(200);
    const badArgsBody = badArgs.json() as {
      result?: { isError?: boolean; content?: Array<{ text?: string }> };
      error?: unknown;
    };
    expect(badArgsBody.error).toBeUndefined();
    expect(badArgsBody.result?.isError).toBe(true);
    expect(badArgsBody.result?.content?.[0]?.text).toBeTruthy();

    // Workspace-private read tools on unauthenticated /mcp/readonly still fail closed with HTTP 401.
    for (const privateTool of [
      { name: 'balance', arguments: {} },
      { name: 'job_preview', arguments: { id: '00000000-0000-4000-8000-000000000001' } },
    ]) {
      const privateRo = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        payload: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: privateTool,
        },
      });
      expect(privateRo.statusCode, privateTool.name).toBe(401);
      expect(privateRo.headers['www-authenticate']).toContain(
        'resource_metadata="https://opengen.dev/.well-known/oauth-protected-resource/mcp/readonly"',
      );
    }
    // Unknown tool with an unsupported MCP-Protocol-Version header must still be rejected with HTTP 400 by the transport.
    const unsupportedVersion = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'mcp-protocol-version': '1999-01-01',
      },
      payload: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'nonexistent_probe_tool', arguments: {} },
      },
    });
    expect(unsupportedVersion.statusCode).toBe(400);
    expect(unsupportedVersion.headers['cache-control']).toBe('no-store');
    expect(unsupportedVersion.json()).toMatchObject({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: expect.stringContaining('Unsupported protocol version'),
      },
    });
  } finally {
    await app.close();
  }
});
