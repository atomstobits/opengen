import { webEdition } from '@opengen/web-edition';
import { forward } from '../../proxy';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  const backendPath = webEdition.paymentWebhookPath;
  if (!webEdition.features.billing || !backendPath) {
    return Response.json(
      { error: { code: 'not_found', message: 'Not found.' } },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return forward(request, backendPath);
}
