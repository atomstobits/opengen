import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { onboardingOutputs } from '../scripts/build-onboarding.mjs';
import { packageOnboarding } from '../scripts/package-onboarding.mjs';
import { generationOperations } from '@media-router/contracts/generation';
import { agentSkill, agentEntry, skillBySlug } from '@media-router/contracts';
import { getGuideBySlug, renderDocPageMarkdown } from '@media-router/docs';
import { GET as webSkill } from '../apps/web/app/skill.md/route';
import { GET as webFeatureSkill } from '../apps/web/app/skills/[slug]/SKILL.md/route';
import { GET as webLlms } from '../apps/web/app/llms.txt/route';
import { proxy as webProxy } from '../apps/web/proxy';
import { siteOrigin } from '../apps/web/app/seo';
import { buildApp } from '../apps/server/src/app';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
describe('private checkout-free onboarding release', () => {
  let temporary: string, release: Awaited<ReturnType<typeof packageOnboarding>>;
  const env = () => ({
    PATH: '/usr/bin:/bin',
    NODE_OPTIONS: '',
    XDG_CONFIG_HOME: join(temporary, 'untouched-config'),
  });
  const args = (suffix: string, manifest = release.manifestSha256) => [
    join(release.releaseDirectory, 'install-opengen.mjs'),
    '--release-dir',
    release.releaseDirectory,
    '--expected-manifest-sha256',
    manifest,
    '--prefix',
    join(temporary, `client-${suffix}`),
    '--skill-dir',
    join(temporary, `skill-${suffix}`),
    '--plugin-dir',
    join(temporary, `plugin-${suffix}`),
  ];
  beforeAll(async () => {
    temporary = await realpath(await mkdtemp(join(tmpdir(), 'opengen-onboarding-')));
    await mkdir(join(temporary, 'empty-working-directory'));
    release = await packageOnboarding({
      sourceRoot: root,
      outputDirectory: join(temporary, 'review-release'),
    });
  });
  afterAll(async () => {
    await rm(temporary, { recursive: true, force: true });
  });

  it('keeps the served web, REST and installable skill on the canonical source', async () => {
    for (const [path, expected] of await onboardingOutputs(root))
      expect(await readFile(join(root, path), 'utf8'), path).toBe(expected);
    const origin = 'https://gateway.example';
    const app = await buildApp({ publicUrl: origin });
    try {
      const skill = await app.inject('/skill.md');
      expect(skill.body).toBe(agentSkill(origin));
      expect(skill.body).toContain('`capability`');
      for (const operation of generationOperations) {
        expect(skill.body).toContain(`[\`${operation}\`](${origin}/docs/guides/${operation}.md)`);
        expect(getGuideBySlug(operation)).toBeDefined();
      }
      expect(skill.body.startsWith('---\nname: opengen\ndescription: ')).toBe(true);
      const reverseSkill = await app.inject('/skills/reverse-video/SKILL.md');
      expect(reverseSkill.statusCode).toBe(200);
      expect(reverseSkill.body).toBe(skillBySlug('reverse-video', origin));
      expect(reverseSkill.body.startsWith('---\nname: reverse-video\ndescription: ')).toBe(true);
      const unknownSkill = await app.inject('/skills/unknown-skill/SKILL.md');
      expect(unknownSkill.statusCode).toBe(404);
      const webReverse = await webFeatureSkill(
        new Request(`${siteOrigin()}/skills/reverse-video/SKILL.md`),
        { params: Promise.resolve({ slug: 'reverse-video' }) },
      );
      expect(webReverse.status).toBe(200);
      expect(await webReverse.text()).toBe(skillBySlug('reverse-video', siteOrigin()));
      const entry = await app.inject('/llms.txt');
      expect(entry.body).toContain(`${origin}/skill.md`);
      expect(entry.body).toContain('## When to use OpenGen');
      expect(entry.body).toContain(agentEntry(origin));
      expect(entry.body).toContain('?expand=schemas');
      expect(entry.body).toContain('DELETE /v1/assets?key=');
      expect(entry.body).toContain(`${origin}/v1/analytics`);
      expect(entry.body).toContain('https://www.npmjs.com/package/@opengen-dev/cli');
      expect(await webSkill().text()).toBe(agentSkill(siteOrigin()));
      const guidePage = getGuideBySlug('image-to-video');
      expect(guidePage).toBeDefined();
      const webGuide = webProxy(
        new NextRequest(new URL('/docs/guides/image-to-video.md', siteOrigin())),
      );
      expect(webGuide.status).toBe(200);
      expect(await webGuide.text()).toBe(renderDocPageMarkdown(guidePage!, siteOrigin()));
      expect(renderDocPageMarkdown(guidePage!, origin)).toContain(origin);
      const renderedEntry = agentEntry(origin);
      expect(renderedEntry).toContain('## First 60 seconds');
      expect(renderedEntry).toContain('openai/gpt-image-2.5-flare');
      expect(renderedEntry).toContain('bytedance/seedance-2.5');
      expect(renderedEntry).toContain(`${origin}/billing`);
      expect(renderedEntry).toContain('OPENGEN_API_URL');
      expect(renderedEntry).not.toContain('/absolute/private/client');
      const webIndex = await webLlms().text();
      expect(webIndex).toContain('## First 60 seconds');
      expect(webIndex).toContain('/docs/api');
      expect(webIndex).toContain('/openapi.json');
      if (process.env.OPENGEN_EDITION !== 'oss') {
        expect(webIndex).toContain('/pricing');
        expect(webIndex).toContain('/billing');
      } else {
        expect(webIndex).not.toContain(`[Pricing](${siteOrigin()}/pricing)`);
        expect(webIndex).not.toContain(`[Billing and workspace credit](${siteOrigin()}/billing)`);
      }
    } finally {
      await app.close();
    }
  });

  it('installs CLI, skill and native plugin offline outside a checkout and runs with only Node', async () => {
    const result = await run(process.execPath, args('clean'), {
      cwd: join(temporary, 'empty-working-directory'),
      env: env(),
    });
    const installed = JSON.parse(result.stdout);
    expect(installed.version).toBe(release.version);
    const version = await run(
      process.execPath,
      ['--disallow-code-generation-from-strings', installed.executable, '--version'],
      { cwd: temporary, env: env() },
    );
    expect(version.stdout.trim()).toBe(`@opengen-dev/cli ${release.version}`);
    const help = await run(process.execPath, [installed.executable, '--help'], {
      cwd: temporary,
      env: env(),
    });
    expect(help.stdout).toContain('doctor');
    expect(await readFile(join(installed.skillDirectory, 'SKILL.md'), 'utf8')).toBe(
      agentSkill('https://opengen.dev'),
    );
    expect(
      await readFile(join(installed.pluginDirectory, 'skills/reverse-video/SKILL.md'), 'utf8'),
    ).toBe(skillBySlug('reverse-video', 'https://opengen.dev'));
    const plugin = JSON.parse(
      await readFile(join(installed.pluginDirectory, '.claude-plugin/plugin.json'), 'utf8'),
    );
    expect(plugin.version).toBe(release.version);
    expect(plugin.mcpServers).toEqual({
      opengen: { type: 'http', url: 'https://opengen.dev/mcp' },
    });
  });

  it('refuses a wrong trusted manifest digest, tampered archive and existing destination', async () => {
    await expect(
      run(process.execPath, args('wrong', '0'.repeat(64)), { env: env() }),
    ).rejects.toThrow('reviewed digest');
    const archivePath = join(release.releaseDirectory, `opengen-skill-${release.version}.tgz`);
    const archive = await readFile(archivePath);
    try {
      await writeFile(archivePath, Buffer.from('tampered'));
      await expect(run(process.execPath, args('tampered'), { env: env() })).rejects.toThrow(
        'checksum mismatch',
      );
    } finally {
      await writeFile(archivePath, archive);
    }
    await mkdir(join(temporary, 'client-existing'));
    await writeFile(join(temporary, 'client-existing', 'preserve'), 'existing unrelated file');
    await expect(run(process.execPath, args('existing'), { env: env() })).rejects.toThrow(
      'never overwritten',
    );
    expect(await readFile(join(temporary, 'client-existing', 'preserve'), 'utf8')).toBe(
      'existing unrelated file',
    );
  });

  it('rebuilds byte-identical CLI, skill and plugin archives with the same source/toolchain', async () => {
    const second = await packageOnboarding({
      sourceRoot: root,
      outputDirectory: join(temporary, 'second-review-release'),
    });
    for (const kind of ['cli', 'skill', 'plugin']) {
      const file = `opengen-${kind}-${release.version}.tgz`;
      expect(digest(await readFile(join(second.releaseDirectory, file)))).toBe(
        digest(await readFile(join(release.releaseDirectory, file))),
      );
    }
  });

  it('records exact versioned artifact hashes and honest unsigned source provenance', async () => {
    const manifestBytes = await readFile(join(release.releaseDirectory, 'RELEASE-MANIFEST.json'));
    expect(digest(manifestBytes)).toBe(release.manifestSha256);
    const manifest = JSON.parse(manifestBytes.toString());
    for (const artifact of Object.values(manifest.artifacts) as { file: string; sha256: string }[])
      expect(digest(await readFile(join(release.releaseDirectory, artifact.file)))).toBe(
        artifact.sha256,
      );
    const provenance = JSON.parse(
      await readFile(join(release.releaseDirectory, 'PROVENANCE.json'), 'utf8'),
    );
    expect(
      provenance.source.inputs.find(
        (input: { path: string }) => input.path === 'docs/agent/SKILL.md',
      ),
    ).toBeDefined();
    expect(provenance.attestation).toContain('Unsigned');
    expect(manifest.publication).toBe('unpublished-review-candidate');
  });
});
