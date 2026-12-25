/** Pure client-safe world session endpoint path builder (zero server/edition imports). */
export function worldSessionPaths(id: string) {
  const encodedId = encodeURIComponent(id);
  return {
    get: `/v1/world-sessions/${encodedId}`,
    signal: `/v1/world-sessions/${encodedId}/signal`,
    heartbeat: `/v1/world-sessions/${encodedId}/heartbeat`,
    end: `/v1/world-sessions/${encodedId}/end`,
  } as const;
}

export function worldSessionLookupPath(idempotencyKey: string): string {
  return `/v1/world-sessions/lookup?idempotencyKey=${encodeURIComponent(idempotencyKey)}`;
}
