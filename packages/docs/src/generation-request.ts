import type { GenerateInput } from '@media-router/contracts';

// Shared by the model guide and the browser. Keep the key outside the REST body.
export function mcpGeneration(request: GenerateInput, idempotencyKey: string, waitMs?: number) {
  return {
    tool: 'generate' as const,
    arguments: { idempotencyKey, ...request, ...(waitMs === undefined ? {} : { waitMs }) },
  };
}

export function generationRequests(origin: string, request: GenerateInput, idempotencyKey: string) {
  const ready = typeof request.maxCostMicros === 'number' && request.maxCostMicros > 0;
  // Templates without a known budget deliberately fail closed until edited.
  const bounded = ready ? request : { ...request, maxCostMicros: 0 };
  const call = mcpGeneration(bounded, idempotencyKey);
  const instruction = ready
    ? 'Show me the exact model, route and spending limit. Wait for my approval, then generate once with this exact request. Do not change the route or raise the limit.'
    : 'Prepare this generation. Replace any asset placeholders with my uploaded asset keys. Call estimate_cost without the zero cap, get my approval for a positive maxCostMicros, then use that limit to generate once.';
  const prompt = [
    'Connect to ' + origin + '/mcp with my authorized OpenGen workspace. ' + instruction,
    'Keep the job ID and use job_get to retrieve the result. If submission is uncertain, look up this idempotency key before retrying.',
    '',
    JSON.stringify(call, null, 2),
  ].join('\n');

  const body = JSON.stringify(bounded, null, 2);
  const curl = [
    ...(!ready
      ? ['# Replace any asset placeholders and set maxCostMicros to an approved positive limit.']
      : []),
    "curl --fail-with-body -X POST '" + origin + "/v1/generations' \\",
    '  -H "Authorization: Bearer ${OPENGEN_API_KEY:?Set OPENGEN_API_KEY}" \\',
    "  -H 'Idempotency-Key: " + idempotencyKey + "' \\",
    "  -H 'Content-Type: application/json' \\",
    "  --data-binary @- <<'JSON'",
    body,
    'JSON',
  ].join('\n');
  return { prompt, curl };
}
