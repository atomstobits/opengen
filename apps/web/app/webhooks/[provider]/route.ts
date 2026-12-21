import { webEdition } from '@opengen/web-edition';
import { forward } from '../../proxy';

export const runtime = 'nodejs';
export const maxDuration = 60;

const SAFE_WEBHOOK_PROVIDER = /^[a-z0-9-]{1,64}$/;

export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  if (!SAFE_WEBHOOK_PROVIDER.test(provider)) {
    return Response.json(
      { error: { code: 'not_found', message: 'Not found.' } },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const backendPath = webEdition.resolveWebhookPath?.(provider);
  if (!backendPath || backendPath !== `/webhooks/${provider}`) {
    return Response.json(
      { error: { code: 'not_found', message: 'Not found.' } },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return forward(request, backendPath);
}
