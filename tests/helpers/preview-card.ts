import vm from 'node:vm';
import { jobResultHtml } from '../../apps/server/src/mcp-job-preview';

type Listener = (event: Record<string, unknown>) => void;
export type HostMessage = Record<string, unknown> & {
  id?: unknown;
  method?: string;
  params?: Record<string, unknown>;
};

/**
 * Runs the preview card's real script beside a stand-in for the chat app that shows it. Nothing
 * answers the card unless the test calls `send`. Use fake timers before opening a card.
 */
export function openPreviewCard() {
  // Custom properties and other inline styles, as the browser would keep them.
  const makeStyle = () => {
    const values: Record<string, string> = {};
    return {
      values,
      setProperty(name: string, value: string) {
        values[name] = value;
      },
    };
  };
  const openTag = '<script>';
  const scriptStart = jobResultHtml.indexOf(openTag);
  const scriptEnd = jobResultHtml.lastIndexOf('</script>');
  if (scriptStart < 0 || scriptEnd <= scriptStart) throw new Error('The card has no script.');
  const scriptSource = jobResultHtml.slice(scriptStart + openTag.length, scriptEnd);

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
      parent: undefined as Record<string, unknown> | undefined,
      style: makeStyle(),
      isConnected: true,
      get childElementCount() {
        return (this.children as unknown[]).length;
      },
      append(...nodes: Record<string, unknown>[]) {
        for (const node of nodes) node.parent = this;
        (this.children as Record<string, unknown>[]).push(...nodes);
      },
      remove() {
        this.isConnected = false;
        const siblings = (this.parent as { children: unknown[] } | undefined)?.children;
        const idx = siblings?.indexOf(this) ?? -1;
        if (idx >= 0) siblings!.splice(idx, 1);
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
      /** Something happens to the element, such as a click or a video that has loaded. */
      emit(type: string, event: Record<string, unknown> = {}) {
        for (const fn of listeners.get(type) ?? []) fn({ preventDefault() {}, ...event });
      },
      click() {
        (this.emit as (type: string) => void)('click');
      },
    };
    return el;
  };

  const elements = {
    preview: makeEl('main', 'preview'),
    stage: makeEl('div', 'stage'),
    status: makeEl('p', 'status'),
    elapsed: makeEl('p', 'elapsed'),
    media: makeEl('div', 'media'),
    note: makeEl('p', 'note'),
    model: makeEl('p', 'model'),
    details: makeEl('p', 'details'),
    actions: makeEl('div', 'actions'),
    refresh: makeEl('button', 'refresh'),
    retry: makeEl('button', 'retry'),
    'host-fonts': makeEl('style', 'host-fonts'),
  };
  const posted: Array<{ message: HostMessage; targetOrigin: string }> = [];
  const windowListeners = new Map<string, Listener[]>();
  const documentListeners = new Map<string, Listener[]>();
  const parentWindow = {
    postMessage(message: HostMessage, targetOrigin: string) {
      posted.push({ message, targetOrigin });
    },
  };
  const windowObj: Record<string, unknown> = {
    parent: parentWindow,
    addEventListener(type: string, fn: Listener) {
      windowListeners.set(type, [...(windowListeners.get(type) ?? []), fn]);
    },
    removeEventListener(type: string, fn: Listener) {
      windowListeners.set(
        type,
        (windowListeners.get(type) ?? []).filter((entry) => entry !== fn),
      );
    },
  };
  const documentObj = {
    documentElement: { dataset: {} as Record<string, string>, style: makeStyle() },
    visibilityState: 'visible',
    getElementById: (id: string) => elements[id as keyof typeof elements] ?? null,
    createElement: (tag: string) => makeEl(tag),
    addEventListener(type: string, fn: Listener) {
      documentListeners.set(type, [...(documentListeners.get(type) ?? []), fn]);
    },
    removeEventListener(type: string, fn: Listener) {
      documentListeners.set(
        type,
        (documentListeners.get(type) ?? []).filter((entry) => entry !== fn),
      );
    },
  };

  /** Deliver a message from the chat app to the card. */
  const send = (data: Record<string, unknown>, origin = 'https://host.example') => {
    for (const fn of [...(windowListeners.get('message') ?? [])]) {
      fn({ source: parentWindow, origin, data });
    }
  };
  /** The person leaves the chat, or comes back to it. */
  const setVisible = (visible: boolean) => {
    documentObj.visibilityState = visible ? 'visible' : 'hidden';
    for (const fn of [...(documentListeners.get('visibilitychange') ?? [])]) fn({});
  };
  /** Every status check the card has asked the chat app to make. */
  const checks = () =>
    posted.map((entry) => entry.message).filter((message) => message.method === 'tools/call');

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

  return { elements, posted, documentObj, send, setVisible, checks };
}
