import { afterEach, describe, expect, it, vi } from 'vitest';
import { firstImage, publicSetupPrompt, setupEstimate } from '../apps/web/app/agent-setup-prompt';
import { estimateGenerationPricing } from '../packages/catalog/src/index';
import { agentSkill } from '../packages/contracts/src/index';
import {
  setupClients,
  setupInstruction,
  supportsWorkspace,
  clientGuide,
} from '../apps/web/app/agent-setup-content';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import { addServerCommand, connectCommand } from '../apps/web/app/docs/clients/connect-actions';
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

  it('carries on from the price check to one approved image', () => {
    const prompt = publicSetupPrompt(origin);
    // The old text ended every copied prompt before anyone could connect.
    expect(prompt).not.toMatch(/stop before login/i);
    const order = [
      'estimate_cost for ' + setupEstimate.modelId,
      `offer to connect ${origin}/mcp`,
      'wait while I approve',
      'estimate_cost for ' + firstImage.modelId,
      'maxCostMicros 0',
      'after I say yes',
    ].map((part) => [part, prompt.indexOf(part)] as const);
    for (const [part, at] of order) expect(at, part).toBeGreaterThan(-1);
    expect(order.map(([, at]) => at)).toEqual(order.map(([, at]) => at).toSorted((a, b) => a - b));
    // A price above zero never turns into a charge from a copied prompt.
    expect(prompt).toMatch(/costs anything, tell me the price and stop/);
    expect(prompt).toMatch(/Never ask for (?:my )?passwords or keys/);
    expect(prompt.length).toBeLessThan(1100);
  });

  it('sends a connected user on to the image after a restart', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
    const guide = await GET().text();
    const resume = guide.split('\n').find((line) => line.includes('After a restart'))!;
    expect(guide).toContain('## Make one image');
    expect(resume).toContain(`connected to ${origin}/mcp`);
    expect(resume).toContain('Make one image');
    expect(resume).toContain('repeat the public estimate');
  });

  it('names a first image the catalog can really price', () => {
    const { maxCostMicros, ...request } = firstImage;
    expect(maxCostMicros).toBe(0);
    const prices = estimateGenerationPricing(request).candidates.map((c) => c.estimatedCostMicros);
    expect(prices.some((price) => price !== null && price > 0)).toBe(true);
  });

  it('tells the same story in the dialog and the setup guide', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
    const guide = await GET().text();
    expect(guide).toContain('## Make one image');
    expect(guide).toContain('"maxCostMicros": 0');
    expect(guide).not.toMatch(/^Verify access with read-only calls\. Do not generate/m);
    expect(guide).toMatch(/wait for (?:a clear|their) yes/i);
    const price = setupInstruction(origin, { mode: 'price', client: 'auto', step: 'prompt' });
    expect(price.next).toMatch(/offers to connect/);
    const workspace = setupInstruction(origin, {
      mode: 'workspace',
      client: 'claude',
      step: 'prompt',
    });
    expect(workspace.text).toContain('estimate_cost for ' + firstImage.modelId);
    expect(workspace.text).toContain('after I say yes');
  });

  // Before this, the skill told people to sign up with an emailed code, which gets no free image.
  it('says which sign-up gets the free images, only where they are offered', async () => {
    const who = /new accounts opened with Google or GitHub[^.]*emailed code gets none\./;
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
    expect(await GET().text()).not.toMatch(/emailed code|free Kling/);
    const skill = agentSkill(origin);
    expect(skill).toMatch(who);
    expect(skill).toMatch(/On hosted \[opengen\.dev\][^.]*\.dev\), 2 free Kling Image 4\.0/);
    expect(skill).not.toContain('sign in with Email OTP');

    vi.resetModules();
    vi.doMock('@opengen/web-edition', () => ({ webEdition: { features: { billing: true } } }));
    try {
      const hosted = await import('../apps/web/app/setup.md/route');
      const guide = await hosted.GET().text();
      expect(guide).toMatch(who);
      // It has to come before the sign-in it is about, and the estimate still decides.
      expect(guide.indexOf('emailed code')).toBeLessThan(guide.indexOf('## If setup is needed'));
      expect(guide).toContain('recommendedMaxCostMicros is 0');
    } finally {
      vi.doUnmock('@opengen/web-edition');
      vi.resetModules();
    }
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
      // Only the copied prompt may name the signed-in endpoint, and only as an offer.
      expect(text.replace(`offer to connect ${origin}/mcp `, '')).not.toMatch(
        /https:\/\/gateway\.example:8443\/mcp(?!\/readonly)/,
      );
      if (!supportsWorkspace(client) && step !== 'api') {
        expect(setupInstruction(origin, { mode: 'workspace', client, step }).text).toBe(text);
      }
    }
    expect(setupInstruction(origin, { mode: 'workspace', client, step: 'api' }).text).toContain(
      origin + '/v1/doctor',
    );
  });

  it('uses separate Cursor entries for each access level', () => {
    for (const mode of ['price', 'workspace'] as const) {
      const config = JSON.parse(
        setupInstruction(origin, { client: 'cursor', mode, step: 'manual' }).text,
      );
      expect(config.mcpServers[mode === 'price' ? 'opengen-prices' : 'opengen'].url).toBe(
        origin + (mode === 'price' ? '/mcp/readonly' : '/mcp'),
      );
    }
  });

  it.each(['claude-code', 'codex', 'muse', 'opencode', 'pi'] as const)(
    'adds %s for prices without a sign-in, and with the shared commands for a workspace',
    (client) => {
      const manual = (mode: 'price' | 'workspace') =>
        setupInstruction(origin, { client, mode, step: 'manual' }).text;
      expect(manual('price')).toBe(
        addServerCommand(client, 'opengen-prices', `${origin}/mcp/readonly`),
      );
      expect(manual('workspace')).toBe(connectCommand(client, origin));
    },
  );
});
