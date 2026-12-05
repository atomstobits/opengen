import { forward } from '../proxy';
export const runtime = 'nodejs';
export const GET = (request: Request) => forward(request, '/health');
export const HEAD = (request: Request) => forward(request, '/health');
export const OPTIONS = (request: Request) => forward(request, '/health');
