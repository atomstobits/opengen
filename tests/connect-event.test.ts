import { build } from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import {
  CONNECT_EVENT,
  connectAssistants,
  connectPlaces,
  connectPresses,
  pressAttribute,
  readPress,
} from '../apps/web/app/docs/clients/connect-event';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import { connectActions, otherAppAction } from '../apps/web/app/docs/clients/connect-actions';

describe('counting presses on the setup guides', () => {
  it('knows every assistant by one fixed name', () => {
    const actions = [
      ...connectActions('https://opengen.dev'),
      otherAppAction('https://opengen.dev'),
    ];
    expect(new Set(actions.map(({ id }) => id)).size).toBe(actions.length);
    for (const { id, name } of actions) expect(connectAssistants, name).toContain(id);
    for (const { slug } of agentClients) expect(connectAssistants).toContain(slug);
  });

  it('keeps to the agreed actions and places', () => {
    expect(connectPresses).toEqual([
      'add',
      'open',
      'copy_command',
      'copy_address',
      'copy_setup_prompt',
      'try_prompt',
      'copy_prompt',
    ]);
    expect(connectPlaces).toEqual(['first_screen', 'sticky_bar', 'steps', 'examples', 'hub']);
  });

  it('reads back what a button carries', () => {
    const press = { assistant: 'claude', action: 'add', place: 'first_screen' } as const;
    expect(readPress(pressAttribute(press)['data-press'])).toEqual(press);
  });

  it.each([
    null,
    undefined,
    '',
    'claude add',
    'claude add first_screen extra',
    'someone add first_screen',
    'claude https://opengen.dev/mcp first_screen',
    'claude add my prompt',
    'constructor add hub',
  ])('sends nothing for %s', (value) => {
    expect(readPress(value)).toBeNull();
  });
});

describe('the listener on a guide', () => {
  it('sends one event with fixed words for a press on a button, and nothing for the rest', async () => {
    // There is no browser here, so the page, React's effect and the sender are stand-ins.
    const { outputFiles } = await build({
      entryPoints: [
        new URL('../apps/web/app/docs/clients/connect-press.tsx', import.meta.url).pathname,
      ],
      bundle: true,
      write: false,
      format: 'esm',
      jsx: 'automatic',
      plugins: [
        {
          name: 'stand-ins',
          setup({ onResolve, onLoad }) {
            const modules: Record<string, string> = {
              react:
                'export const useEffect = (run) => run(); export const useState = (value) => [value, () => {}];',
              'react/jsx-runtime': 'export const jsx = () => null; export const jsxs = jsx;',
              '../../edition-analytics':
                'export const trackClientEvent = (...event) => globalThis.sentEvents.push(event);',
              '../../ui': 'export const Icon = () => null;',
              './guide.module.css': 'export default {};',
            };
            onResolve({ filter: /.*/ }, ({ path }) =>
              path in modules ? { path, namespace: 'stand-in' } : undefined,
            );
            onLoad({ filter: /.*/, namespace: 'stand-in' }, ({ path }) => ({
              contents: modules[path]!,
            }));
          },
        },
      ],
    });
    class FakeElement {
      constructor(readonly press: string | null) {}
      closest = () => (this.press === null ? null : this);
      getAttribute = () => this.press;
    }
    const sent: unknown[] = [];
    let click: (event: { target: unknown }) => void = () => {};
    vi.stubGlobal('sentEvents', sent);
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLDetailsElement', class {});
    vi.stubGlobal('window', { location: { hash: '' }, addEventListener: () => {} });
    vi.stubGlobal('document', {
      addEventListener: (name: string, listener: typeof click) => {
        if (name === 'click') click = listener;
      },
    });
    const code = Buffer.from(outputFiles[0]!.text).toString('base64');
    const { ConnectPresses } = await import(
      /* @vite-ignore */ `data:text/javascript;base64,${code}`
    );
    ConnectPresses();
    click({ target: new FakeElement('claude add first_screen') });
    click({ target: new FakeElement(null) });
    click({ target: new FakeElement('claude add https://example.com/?q=secret') });
    click({ target: null });
    expect(sent).toEqual([
      [CONNECT_EVENT, { assistant: 'claude', action: 'add', place: 'first_screen' }],
    ]);
    vi.unstubAllGlobals();
  });
});
