import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicSetupPrompt, setupEstimate } from '../apps/web/app/agent-setup-prompt';
import {
  setupClients,
  setupInstruction,
  supportsWorkspace,
  clientGuide,
} from '../apps/web/app/agent-setup-content';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import { GET } from '../apps/web/app/setup.md/route';

const origin = 'https://gateway.example:8443';
describe('agent setup', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('uses the validated gateway for every link and includes a parseable public estimate', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin + '/prefix');
    const response = GET();
    expect(response.headers.get('Content-Type')).toMatch(/^text\/markdown/);
    const guide = await response.text();
    expect(guide).toContain(origin + '/mcp/readonly');
    expect(guide).toContain(origin + '/v1/pricing/estimate');
    expect(guide).not.toContain('opengen.dev');
    expect(guide).toContain('Refresh tools');
    expect(JSON.parse(guide.split('```json\n')[1]!.split('\n```')[0]!)).toEqual(setupEstimate);
    expect(guide).toContain('Never retry a paid call');
  });

  it('keeps the one-click text, preview and setup document in sync', () => {
    expect(setupInstruction(origin, { mode: 'price', client: 'auto', step: 'prompt' }).text).toBe(
      publicSetupPrompt(origin),
    );
    expect(publicSetupPrompt(origin)).toContain(origin + '/setup.md');
    expect(publicSetupPrompt(origin)).toMatch(/Stop before login or generation/);
    expect(publicSetupPrompt(origin)).toContain(origin + '/mcp/readonly');
    for (const step of ['prompt', 'verify'] as const) {
      const { text } = setupInstruction(origin, { mode: 'price', client: 'auto', step });
      for (const detail of [
        'get_model',
        'estimate_cost',
        setupEstimate.modelId,
        setupEstimate.input.prompt,
        '5s',
        '720p',
        '16:9',
        'audio off',
      ])
        expect(text).toContain(detail);
    }
    const { text } = setupInstruction(origin, { mode: 'price', client: 'auto', step: 'api' });
    expect(text).toContain(origin + '/v1/pricing/estimate');
    expect(JSON.parse(text.split("--data '")[1]!.slice(0, -1))).toEqual(setupEstimate);
  });

  it.each(setupClients)('keeps the anonymous path uncredentialed for $name', ({ slug: client }) => {
    if (client !== 'auto')
      expect(agentClients.some((c) => clientGuide(client) === '/docs/clients/' + c.slug)).toBe(
        true,
      );
    for (const step of ['prompt', 'manual', 'verify', 'api'] as const) {
      const { text } = setupInstruction(origin, { mode: 'price', client, step });
      expect(text).not.toMatch(
        /opengen\.dev|opengen login|mcp login|--auth oauth|Authorization:|\/v1\/doctor|\/v1\/generations|undefined/i,
      );
      expect(text).not.toMatch(/https:\/\/gateway\.example:8443\/mcp(?!\/readonly)/);
      if (!supportsWorkspace(client) && step !== 'api') {
        expect(setupInstruction(origin, { mode: 'workspace', client, step }).text).toBe(text);
      }
    }
    expect(setupInstruction(origin, { mode: 'workspace', client, step: 'api' }).text).toContain(
      origin + '/v1/doctor',
    );
  });

  it.each(['cursor', 'opencode'])('uses separate entries for each %s access level', (client) => {
    for (const mode of ['price', 'workspace'] as const) {
      const config = JSON.parse(setupInstruction(origin, { client, mode, step: 'manual' }).text);
      const entry = config.mcp ?? config.mcpServers;
      expect(entry[mode === 'price' ? 'opengen-prices' : 'opengen'].url).toBe(
        origin + (mode === 'price' ? '/mcp/readonly' : '/mcp'),
      );
    }
  });
});
