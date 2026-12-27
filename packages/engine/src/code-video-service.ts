import { createHash } from 'node:crypto';
import { credentialsRejected } from './failure-classification.js';
import { fetchGcpIdentityTokenHeader } from './media-runner.js';

/** The address of the render service, or null when none is set up. */
export function codeVideoServiceUrl(env: Readonly<Record<string, string | undefined>>) {
  try {
    const url = new URL(env.OPENGEN_CODE_VIDEO_URL?.trim() ?? '');
    const local = ['127.0.0.1', 'localhost'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** The name the render service knows a customer by: always the same, and it says nothing. */
export const codeVideoAccount = (workspaceId: string) =>
  createHash('sha256').update(`opengen:${workspaceId}`).digest('hex').slice(0, 32);

export async function connectCodeVideoService(
  env: Readonly<Record<string, string | undefined>>,
  request: typeof fetch,
): Promise<{ base: string; headers: Record<string, string> }> {
  const base = codeVideoServiceUrl(env);
  if (!base) throw credentialsRejected('Configure OPENGEN_CODE_VIDEO_URL for code to video.');
  const token = env.OPENGEN_CODE_VIDEO_TOKEN?.trim();
  if (token) return { base, headers: { Authorization: `Bearer ${token}` } };
  if (base.startsWith('http://')) return { base, headers: {} };
  // On Google Cloud, the service lets in only this server's own identity.
  const header = await fetchGcpIdentityTokenHeader(
    new URL(base).origin,
    AbortSignal.timeout(10_000),
    request,
  ).catch(() => undefined);
  if (!header) throw credentialsRejected('No identity is available for the render service.');
  return { base, headers: { Authorization: header } };
}
