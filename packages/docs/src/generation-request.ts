import type { GenerateInput } from '@media-router/contracts';

// Shared by the model guide and the browser. Keep the key outside the REST body.
export function mcpGeneration(request: GenerateInput, idempotencyKey: string, waitMs?: number) {
  if (request.operation === 'world-session') {
    return {
      tool: 'world_session_create' as const,
      arguments: { idempotencyKey, ...request },
    };
  }
  return {
    tool: 'generate' as const,
    arguments: { idempotencyKey, ...request, ...(waitMs === undefined ? {} : { waitMs }) },
  };
}

export function generationRequests(origin: string, request: GenerateInput, idempotencyKey: string) {
  const isWorldSession = request.operation === 'world-session';
  const ready = typeof request.maxCostMicros === 'number' && request.maxCostMicros > 0;
  // Templates without a known budget deliberately fail closed until edited.
  const bounded = ready ? request : { ...request, maxCostMicros: 0 };
  const call = mcpGeneration(bounded, idempotencyKey);
  const instruction = isWorldSession
    ? ready
      ? 'Show me the exact world model, route, maxDurationSeconds cap, and spending limit. Wait for my approval, then create one bounded world session with this exact request. Do not change the route or raise the limit.'
      : 'Prepare this interactive world session. Replace any asset placeholders with my uploaded asset keys. Call estimate_cost without the zero cap, get my approval for a positive maxCostMicros and maxDurationSeconds, then use that limit to call world_session_create once.'
    : ready
      ? 'Show me the exact model, route and spending limit. Wait for my approval, then generate once with this exact request. Do not change the route or raise the limit.'
      : 'Prepare this generation. Replace any asset placeholders with my uploaded asset keys. Call estimate_cost without the zero cap, get my approval for a positive maxCostMicros, then use that limit to generate once.';
  const followUp = isWorldSession
    ? 'Keep the session ID and return playgroundUrl so I can start the live WebRTC world session. Use world_session_get to inspect or recover by idempotency key, and call world_session_end to stop billing immediately.'
    : 'Keep the job ID and use job_get to retrieve the result. If submission is uncertain, look up this idempotency key before retrying.';
  const prompt = [
    'Connect to ' + origin + '/mcp with my authorized OpenGen workspace. ' + instruction,
    followUp,
    '',
    JSON.stringify(call, null, 2),
  ].join('\n');

  const body = JSON.stringify(bounded, null, 2);
  const endpoint = isWorldSession ? '/v1/world-sessions' : '/v1/generations';
  const curl = [
    ...(!ready
      ? ['# Replace any asset placeholders and set maxCostMicros to an approved positive limit.']
      : []),
    "curl --fail-with-body -X POST '" + origin + endpoint + "' \\",
    '  -H "Authorization: Bearer ${OPENGEN_API_KEY:?Set OPENGEN_API_KEY}" \\',
    "  -H 'Idempotency-Key: " + idempotencyKey + "' \\",
    "  -H 'Content-Type: application/json' \\",
    "  --data-binary @- <<'JSON'",
    body,
    'JSON',
  ].join('\n');
  return { prompt, curl };
}
