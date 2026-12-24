import { spawn, spawnSync } from 'node:child_process';

/** The shells people paste into that this machine has. macOS and Linux both have the first two. */
export const shells = ['sh', 'bash', 'zsh', 'dash'].filter(
  (shell) => spawnSync(shell, ['-c', 'exit 0']).status === 0,
);

/** Runs a pasted command for real and returns what the person sees. */
export function runCommand(
  command: string,
  { shell = 'sh', cwd, before = '' }: { shell?: string; cwd: string; before?: string },
): Promise<{ code: number | null; printed: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-c', `${before}\n${command}`], { cwd });
    let printed = '';
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (text: string) => (printed += text));
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, printed }));
  });
}

/** What the command gives curl for its first request. Nothing is sent. */
export function sentByCommand(command: string): {
  args: string[];
  url: string;
  headers: Record<string, string>;
  body: unknown;
} {
  const standIn = `curl() { printf '%s\\0' "$@" >&2; printf '{}400'; }`;
  const { stderr } = spawnSync('sh', ['-c', `${standIn}\n${command}`], { encoding: 'utf8' });
  const args = stderr.split('\0').slice(0, -1);
  const after = (flag: string) => args.filter((_, index) => args[index - 1] === flag);
  return {
    args,
    url: args.find((arg) => /^https?:/.test(arg))!,
    headers: Object.fromEntries(
      after('-H').map((header) => [
        header.slice(0, header.indexOf(':')).toLowerCase(),
        header.slice(header.indexOf(':') + 2),
      ]),
    ),
    body: JSON.parse(after('-d')[0]!),
  };
}
