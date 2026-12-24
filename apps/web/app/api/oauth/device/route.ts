import { forward } from '../../../proxy';
export async function POST(request: Request) {
  return forward(request, '/oauth/device');
}
