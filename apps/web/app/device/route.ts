import { readUserCode } from '@media-router/contracts';

/** The short address a terminal shows. Only a well-formed code is carried on, and nothing else. */
export function GET(request: Request) {
  const code = readUserCode(new URL(request.url).searchParams.get('user_code') ?? '');
  return new Response(null, {
    status: 307,
    headers: {
      Location: code ? `/oauth/device?user_code=${code}` : '/oauth/device',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
