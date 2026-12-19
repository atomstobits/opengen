import { webEdition } from '@opengen/web-edition';
import { forward } from '../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function GET(request: Request) {
  if (!webEdition.features.billing) return notFound();
  const response = await forward(request, '/v1/promotions');
  if (response.status === 503 && process.env.VERCEL_ENV === 'preview') {
    const preview = await webEdition.publicPromotionPreview?.(request);
    if (preview) return preview;
  }
  const headers = new Headers(response.headers);
  const hasSession = Boolean(request.headers.get('cookie') || request.headers.get('authorization'));
  if (hasSession) {
    headers.set('cache-control', 'private, no-store');
  }
  return new Response(response.body, { status: response.status, headers });
}
