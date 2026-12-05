import { nativeGateway } from '../native-gateway';
import { applyPublicEdgeHeaders } from '../proxy';

export const runtime = 'nodejs';

const handleV1Root = async (request: Request): Promise<Response> =>
  applyPublicEdgeHeaders(request, await nativeGateway(request));

export const GET = handleV1Root;
export const HEAD = handleV1Root;
export const POST = handleV1Root;
export const PUT = handleV1Root;
export const PATCH = handleV1Root;
export const DELETE = handleV1Root;
export const OPTIONS = handleV1Root;
