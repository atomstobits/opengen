import { readUserCode } from '@media-router/contracts';

const wrongCode = 'That code is wrong or has expired. Run opengen login again to get a new one.';

/** Finds the sign-in a code belongs to. Returns the approval page to open, or what to tell the person. */
export async function openRequest(
  typed: string,
  request: typeof fetch = fetch,
): Promise<{ location: string } | { problem: string }> {
  const userCode = readUserCode(typed);
  if (!userCode) return { problem: wrongCode };
  try {
    const response = await request('/api/oauth/device', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ userCode }),
    });
    const result = await response.json();
    if (result.error === 'invalid_user_code') return { problem: wrongCode };
    if (response.status === 429)
      return {
        problem: 'Too many codes were tried from this network. Wait an hour, then try again.',
      };
    if (response.ok && /^og_req_[A-Za-z0-9_-]{43}$/.test(result.requestId))
      return { location: `/oauth/consent?request=${result.requestId}` };
  } catch {
    // The person cannot do more about a lost connection than about a server that has a problem.
  }
  return {
    problem: 'Sign-in is not available right now. Wait a minute, then press Continue again.',
  };
}
