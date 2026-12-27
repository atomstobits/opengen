import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  firstImage,
  publicSetupPrompt,
  setupEstimate,
  setupLine,
} from '../apps/web/app/agent-setup-prompt';
import { estimateGenerationPricing } from '../packages/catalog/src/index';
import { agentSkill } from '../packages/contracts/src/index';
import {
  buildWorkspaceDialogCta,
  setupClients,
  setupInstruction,
  supportsWorkspace,
  clientGuide,
} from '../apps/web/app/agent-setup-content';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import {
  addServerCommand,
  connectActions,
  connectCommand,
} from '../apps/web/app/docs/clients/connect-actions';
import { generationSignupLabel, signupLabel } from '../apps/web/app/signup-offer-copy';
import { GET } from '../apps/web/app/setup.md/route';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { webEdition } from '@opengen/web-edition';
import { help as cliHelp } from '../apps/cli/src/index';
import { submitsWithoutAsking } from './helpers/price-first';

const origin = 'https://gateway.example:8443';
/** The first request to copy under a heading of the setup document. */
const jsonAfter = (guide: string, heading: string) =>
  JSON.parse(guide.split(`\n${heading}\n`)[1]!.split('```json\n')[1]!.split('\n```')[0]!);
const edition = webEdition as { features: typeof webEdition.features };
const original = edition.features;
/** Hosted copies have billing and free images. Self-hosted ones have neither. */
const host = (billing: boolean) => {
  edition.features = { ...original, billing };
};
const imagePart = (guide: string) => guide.split('\n## Make one image\n')[1]!.split('\n## ')[0]!;

describe('agent setup', () => {
  afterEach(() => {
    edition.features = original;
    vi.unstubAllEnvs();
  });
  it('uses the validated gateway for every link and includes a parseable public estimate', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin + '/prefix');
    host(true);
    const response = GET();
    expect(response.headers.get('Content-Type')).toMatch(/^text\/markdown/);
    const guide = await response.text();
    expect(guide).toContain(origin + '/mcp/readonly');
    expect(guide).toContain(origin + '/v1/pricing/estimate');
    expect(guide).not.toContain('opengen.dev');
    expect(guide).toContain('Refresh tools');
    expect(jsonAfter(guide, '## Check a price without an account')).toEqual(setupEstimate);
    expect(jsonAfter(guide, '## Make one image')).toEqual(firstImage);
    expect(guide).toContain('Never send a paid call again with a new key');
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
    host(true);
    const guide = await GET().text();
    const resume = guide.split('\n').find((line) => line.includes('After a restart'))!;
    expect(guide).toContain('## Make one image');
    expect(resume).toContain(`connected to ${origin}/mcp`);
    expect(resume).toContain('Make one image');
    expect(resume).toContain('repeat the public estimate');
    // Pasting the same line again is all a person has to remember.
    expect(resume).toContain(setupLine(origin, true));
  });

  it.each(['https://opengen.dev', origin])(
    'gives an assistant on %s the exact command for its own client',
    async (address) => {
      vi.stubEnv('OPENGEN_PUBLIC_URL', address);
      const guide = await GET().text();
      const own = connectActions(address).filter(
        ({ place, id }) => place === 'terminal' || id === 'cursor' || id === 'vscode',
      );
      expect(own.length).toBeGreaterThan(10);
      for (const { name, copy } of own) {
        const [, section] = guide.split(`\n### ${name}\n`);
        expect(section, name).toBeDefined();
        expect(section!.split('\n### ')[0], name).toContain(`\`\`\`text\n${copy!.text}\n\`\`\``);
      }
    },
  );

  it('takes the pasted line as the request to add OpenGen, and nothing more', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
    host(true);
    const guide = await GET().text();
    const rules = guide.split('\n## ')[1]!;
    expect(rules).toContain(setupLine(origin, true));
    expect(rules).toMatch(/Show the command you run\. You do not need to ask a second time/);
    expect(rules).toMatch(/Ask before (?:anything else|you install)/);
    expect(rules).toMatch(/Never pay, add credit or upload/);
    expect(rules).toMatch(/Never ask for passwords, keys or sign-in codes/);
    // The person has one thing to do, and it is said in words they can be given.
    expect(guide).toContain('“Approve access in the browser page that just opened.”');
    // The image needs no second yes only because it cannot cost anything.
    const image = imagePart(guide);
    expect(image).toMatch(/approval at \$0 only/);
    expect(image).toMatch(/refuses? .*costs? anything/);
    expect(image).toMatch(/call generate once/);
    expect(image).toContain('waitMs 25000');
    expect(image).toMatch(/If it is refused,[^.]*tell them the price and stop/);
    expect(image).toMatch(/If it finds no job, send the same request again with the same key/);
    expect(image).toMatch(/Never use a new key/);
  });

  // A self-hosted copy has no free offer, so a $0 cap there is always refused.
  it('asks before the first image where nothing is free', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
    host(false);
    const guide = await GET().text();
    expect(guide.split(setupLine(origin, false))).toHaveLength(3);
    expect(guide).not.toMatch(/make my first image|maxCostMicros": 0|at \$0|free/i);
    const image = imagePart(guide);
    const request = jsonAfter(guide, '## Make one image');
    expect(parseGenerationRequest(request)).toMatchObject({ modelId: 'openai/gpt-image-2' });
    expect(request).not.toHaveProperty('maxCostMicros');
    const prices = estimateGenerationPricing(request).candidates;
    expect(prices.some(({ estimatedCostMicros }) => estimatedCostMicros)).toBe(true);
    const order = ['estimate_cost', 'the price', 'Wait for a clear yes', 'call generate once'].map(
      (part) => image.indexOf(part),
    );
    expect(Math.min(...order)).toBeGreaterThan(-1);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(submitsWithoutAsking(image)).toBe(false);
    expect(image).toMatch(/If it finds no job, send the same request again with the same key/);
    expect(image).toMatch(/Never use a new key/);
    expect(image).toContain(`${origin}/app/providers`);
  });

  // Some assistants run commands and cannot add a server. The tools above do not exist for them.
  it.each([true, false])(
    'takes an assistant with only the command line to the image too (hosted %s)',
    async (hosted) => {
      vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
      host(hosted);
      const guide = await GET().text();
      const title = 'With only the OpenGen CLI';
      const [tools, cli] = imagePart(guide).split(`\n### ${title}\n`);
      expect(tools).toContain(`“${title}”`);
      expect(guide.split('\n### Another client\n')[1]!.split('\n## ')[0]).toContain(`“${title}”`);
      expect(cli).toBeDefined();
      // It names commands, never a tool that this assistant does not have.
      expect(cli).not.toMatch(/job_get|estimate_cost|waitMs/);
      const commands = [...cli!.matchAll(/opengen ((?:pricing |job )?[a-z]+)(?= )/g)].map(
        ([, command]) => command!,
      );
      expect(new Set(commands)).toEqual(
        new Set(['generate', 'pricing estimate', 'job resume', 'job recover']),
      );
      for (const command of commands) expect(cliHelp).toMatch(new RegExp(`^ +${command} `, 'm'));
      // One saved key for the request, for looking it up and for sending it again.
      expect(cli).toContain('test -s first-image.key || uuidgen > first-image.key');
      expect(cli!.split('--idempotency-key "$(cat first-image.key)"')).toHaveLength(3);
      expect(cli).toMatch(/Only if it finds no job, run the same generate line again/);
      const [price, yes, submit] = [
        'opengen pricing estimate',
        'clear yes',
        'opengen generate',
      ].map((part) => cli!.indexOf(part));
      if (hosted) {
        const request = JSON.parse(/<<'EOF' > request\.json\n([\s\S]+?)\nEOF/.exec(cli!)![1]!);
        expect(request).toEqual(firstImage);
        expect(cli).toMatch(/If it was refused,[^.]*tell them the price and stop/);
      } else {
        expect(price).toBeGreaterThan(-1);
        expect(yes).toBeGreaterThan(price!);
        expect(submit).toBeGreaterThan(yes!);
      }
      expect(submitsWithoutAsking(cli!)).toBe(false);
    },
  );

  it('names a first image the catalog can really price', () => {
    const { maxCostMicros, ...request } = firstImage;
    expect(maxCostMicros).toBe(0);
    const prices = estimateGenerationPricing(request).candidates.map((c) => c.estimatedCostMicros);
    expect(prices.some((price) => price !== null && price > 0)).toBe(true);
  });

  it('tells the same story in the dialog and the setup guide', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
    host(true);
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
      expect(guide.indexOf('emailed code')).toBeLessThan(guide.indexOf('### Claude Code'));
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

  it('offers sign-up and browser Playground CTAs in Connect workspace mode across auth states', () => {
    const offer = {
      campaignKey: 'kling-image-4-new-user-free',
      eyebrow: 'Free starter offer',
      headline: '2 free Kling Image 4.0 images',
      detail: 'New verified Google or GitHub accounts receive 2 free images.',
      ctaLabel: 'Try free',
      ctaHref: '/auth/login?returnTo=%2Fplayground%3Fmodel%3Dkling%252Fkling-image-4.0',
      requiresSignUp: true,
      freeQuotaLimit: 2,
    };

    const withOffer = buildWorkspaceDialogCta({
      signedIn: false,
      oidcDisabled: false,
      promotionOffer: offer,
    });
    expect(withOffer).toEqual({
      primary: {
        label: generationSignupLabel,
        href: offer.ctaHref,
        nofollow: true,
      },
      secondary: { label: 'Try in Playground', href: '/playground', nofollow: false },
      showSignupNote: true,
      offer,
    });

    const signedOutPlain = buildWorkspaceDialogCta({
      signedIn: false,
      oidcDisabled: false,
      promotionOffer: null,
    });
    expect(signedOutPlain).toEqual({
      primary: {
        label: signupLabel,
        href: '/auth/login?returnTo=%2Fapp%2Fkeys',
        nofollow: true,
      },
      secondary: { label: 'Try in Playground', href: '/playground', nofollow: false },
      showSignupNote: true,
      offer: null,
    });

    const selfHosted = buildWorkspaceDialogCta({
      signedIn: false,
      oidcDisabled: true,
      promotionOffer: offer,
    });
    expect(selfHosted).toEqual({
      primary: { label: 'Open API keys', href: '/app/keys', nofollow: false },
      secondary: { label: 'Try in Playground', href: '/playground', nofollow: false },
      showSignupNote: false,
      offer: null,
    });

    const signedIn = buildWorkspaceDialogCta({
      signedIn: true,
      oidcDisabled: false,
      promotionOffer: offer,
    });
    expect(signedIn).toEqual({
      primary: { label: 'Open Playground', href: '/playground', nofollow: false },
      secondary: { label: 'Manage API keys', href: '/app/keys', nofollow: false },
      showSignupNote: false,
      offer: null,
    });
  });
});
