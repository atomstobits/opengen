import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  provenanceDockerfile,
  selectUbuntuAptSource,
  type UbuntuAptSource,
} from '../scripts/provenance-smoke.js';

function runCommandFromDockerfile(dockerfile: string): string {
  const line = dockerfile.split('\n').find((entry) => entry.startsWith('RUN '));
  if (!line) throw new Error('Expected RUN instruction in provenance Dockerfile.');
  return line.slice('RUN '.length);
}

function runGeneratedShellWithStubs(source: UbuntuAptSource, aptScript: string) {
  const dir = mkdtempSync(join(tmpdir(), 'opengen-provenance-dockerfile-'));
  try {
    const logFile = join(dir, 'calls.log');
    const writeStub = (name: string, body: string) => {
      const file = join(dir, name);
      writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      chmodSync(file, 0o755);
    };
    writeStub('apt-get', aptScript);
    writeStub('sed', `echo "sed $*" >> "${logFile}"\nexit 0`);
    writeStub('rm', `echo "rm $*" >> "${logFile}"\nexit 0`);
    const result = spawnSync('sh', ['-c', runCommandFromDockerfile(provenanceDockerfile(source))], {
      env: { PATH: `${dir}:${process.env.PATH ?? ''}`, CALL_LOG: logFile, STATE_DIR: dir },
      encoding: 'utf8',
    });
    const calls = (() => {
      try {
        return readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean);
      } catch {
        return [];
      }
    })();
    return { status: result.status, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('provenance smoke Ubuntu APT mirror selection', () => {
  it('keeps default Ubuntu archives when both primary hosts are reachable', async () => {
    const probed: string[] = [];
    const source = await selectUbuntuAptSource(async (url) => {
      probed.push(url);
      return true;
    });
    expect(source).toBe('default');
    expect(probed).toEqual([
      'http://archive.ubuntu.com/ubuntu/dists/noble/InRelease',
      'http://security.ubuntu.com/ubuntu/dists/noble-security/InRelease',
    ]);
  });

  it('falls back to azure.archive.ubuntu.com when a primary Ubuntu archive fails', async () => {
    const source = await selectUbuntuAptSource(async (url) =>
      url.startsWith('http://azure.archive.ubuntu.com/ubuntu/'),
    );
    expect(source).toBe('azure');
  });

  it('falls back to azure.archive.ubuntu.com when only security.ubuntu.com is unreachable', async () => {
    const source = await selectUbuntuAptSource(
      async (url) => !url.startsWith('http://security.ubuntu.com/'),
    );
    expect(source).toBe('azure');
  });

  it('retains default Ubuntu archives when both primary and fallback probes fail', async () => {
    const source = await selectUbuntuAptSource(async () => false);
    expect(source).toBe('default');
  });

  it('emits valid shell instructions that rewrite Ubuntu archive URIs without weakening APT verification', () => {
    const defaultDockerfile = provenanceDockerfile('default');
    const azureDockerfile = provenanceDockerfile('azure');
    for (const dockerfile of [defaultDockerfile, azureDockerfile]) {
      expect(dockerfile).toContain('FROM ubuntu:24.04\n');
      expect(dockerfile).toContain('ca-certificates libssl3t64');
      expect(dockerfile).toContain('COPY c2patool /opt/c2patool/c2patool\n');
      expect(dockerfile).toContain('ENTRYPOINT ["/opt/c2patool/c2patool"]\n');
      expect(dockerfile).not.toMatch(/allow-unauthenticated|allow-insecure-repositories|Trusted:/i);
      execFileSync('sh', ['-n', '-c', runCommandFromDockerfile(dockerfile)], { stdio: 'pipe' });
    }
    expect(defaultDockerfile).toContain('if ! install_pkgs; then');
    expect(azureDockerfile).not.toContain('if ! install_pkgs; then');

    const sedExprMatch = azureDockerfile.match(/sed -i -E '([^']+)'/);
    expect(sedExprMatch?.[1]).toBeTruthy();
    const sampleUbuntuSources = [
      'Types: deb',
      'URIs: http://archive.ubuntu.com/ubuntu/',
      'Suites: noble noble-updates noble-backports',
      'Components: main universe restricted multiverse',
      'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg',
      '',
      'Types: deb',
      'URIs: http://security.ubuntu.com/ubuntu/',
      'Suites: noble-security',
      'Components: main universe restricted multiverse',
      'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg',
      '',
      'deb http://archive.ubuntu.com/ubuntu noble main',
      'URIs: http://archive.ubuntu.com/ubuntu-ports/',
    ].join('\n');
    const rewritten = execFileSync('sed', ['-E', sedExprMatch![1]!], {
      input: sampleUbuntuSources,
      encoding: 'utf8',
    });
    expect(rewritten).toContain(
      'URIs: http://azure.archive.ubuntu.com/ubuntu/\nSuites: noble noble-updates',
    );
    expect(rewritten).toContain(
      'URIs: http://azure.archive.ubuntu.com/ubuntu/\nSuites: noble-security',
    );
    expect(rewritten).toContain('Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg');
    expect(rewritten).toContain('deb http://azure.archive.ubuntu.com/ubuntu noble main');
    expect(rewritten).toContain('URIs: http://archive.ubuntu.com/ubuntu-ports/');
  });

  it('propagates apt-get update failures instead of succeeding with missing packages', () => {
    const failingUpdate = 'echo "apt-get $*" >> "$CALL_LOG"\nexit 100';
    const azureFailure = runGeneratedShellWithStubs('azure', failingUpdate);
    expect(azureFailure.status).toBe(100);
    expect(azureFailure.calls.filter((line) => line.startsWith('apt-get '))).toHaveLength(1);
    expect(azureFailure.calls.some((line) => line.startsWith('rm '))).toBe(false);

    const defaultFailure = runGeneratedShellWithStubs('default', failingUpdate);
    expect(defaultFailure.status).toBe(100);
    expect(defaultFailure.calls.filter((line) => line.startsWith('apt-get '))).toHaveLength(2);

    const failFirstThenSucceed = [
      'echo "apt-get $*" >> "$CALL_LOG"',
      'if [ ! -f "$STATE_DIR/failed-once" ]; then',
      '  touch "$STATE_DIR/failed-once"',
      '  exit 100',
      'fi',
      'exit 0',
    ].join('\n');
    const fallbackRecovery = runGeneratedShellWithStubs('default', failFirstThenSucceed);
    expect(fallbackRecovery.status).toBe(0);
    expect(fallbackRecovery.calls.filter((line) => line.startsWith('apt-get '))).toHaveLength(3);
  });
});
