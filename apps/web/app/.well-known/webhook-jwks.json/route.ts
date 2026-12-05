import { forward } from '../../proxy';
export const runtime = 'nodejs';
export const GET = (request: Request) => forward(request, '/.well-known/webhook-jwks.json');
export const HEAD = (request: Request) => forward(request, '/.well-known/webhook-jwks.json');
export const OPTIONS = (request: Request) => forward(request, '/.well-known/webhook-jwks.json');
