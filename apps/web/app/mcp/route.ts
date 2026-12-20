import { forward } from '../proxy';
import { mcpMethodNotAllowedResponse } from './handlers';
export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = (request: Request) => forward(request, '/mcp');
export const OPTIONS = (request: Request) => forward(request, '/mcp');
const unavailable = () => mcpMethodNotAllowedResponse();
export const GET = unavailable;
export const DELETE = unavailable;
