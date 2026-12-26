import { forward } from '../../../proxy';

export const maxDuration = 60;

export async function POST(request: Request) {
  return forward(request, '/v1/media/inspect');
}
