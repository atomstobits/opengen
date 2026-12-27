// Stable native HTTP protocol metadata. No authorization, routing or pricing rules.
export const operationTargets = {
  'catalog.list': { method: 'GET', path: '/v1/catalog' },
  'collections.list': { method: 'GET', path: '/v1/collections' },
  'collections.get': { method: 'GET', path: '/v1/collections/:slug' },
  'models.list': { method: 'GET', path: '/v1/models' },
  'models.get': { method: 'GET', path: '/v1/models/:provider/:model' },
  'models.schema': { method: 'GET', path: '/v1/models/schema' },
  'routes.list': { method: 'GET', path: '/v1/routes' },
  'pricing.list': { method: 'GET', path: '/v1/pricing' },
  'pricing.estimate': { method: 'POST', path: '/v1/pricing/estimate' },
  'pricing.estimateBatch': { method: 'POST', path: '/v1/pricing/estimate/batch' },
  'metrics.list': { method: 'GET', path: '/v1/metrics' },
  'media.generate': { method: 'POST', path: '/v1/generations' },
  'media.inspect': { method: 'POST', path: '/v1/media/inspect' },
  'media.prepareClip': { method: 'POST', path: '/v1/media/prepare-clip' },
  'media.render': { method: 'POST', path: '/v1/media/render' },
  'media.diff': { method: 'POST', path: '/v1/media/diff' },
  'media.checkScript': { method: 'POST', path: '/v1/media/check-script' },
  'media.lookupTask': { method: 'GET', path: '/v1/media/tasks/lookup' },
  'media.getTask': { method: 'GET', path: '/v1/media/tasks/:id' },
  'assets.create': { method: 'POST', path: '/v1/assets' },
  'assets.complete': { method: 'POST', path: '/v1/assets/complete' },
  'assets.get': { method: 'GET', path: '/v1/assets' },
  'assets.delete': { method: 'DELETE', path: '/v1/assets' },
  'analytics.get': { method: 'GET', path: '/v1/analytics' },
  'activity.list': { method: 'GET', path: '/v1/activity' },
  'activity.analytics': { method: 'GET', path: '/v1/activity/analytics' },
  'notifications.list': { method: 'GET', path: '/v1/notifications' },
  'notifications.preferences.get': { method: 'GET', path: '/v1/notifications/preferences' },
  'notifications.preferences.put': { method: 'PUT', path: '/v1/notifications/preferences' },
  'notifications.read': { method: 'POST', path: '/v1/notifications/:id/read' },
  'jobs.list': { method: 'GET', path: '/v1/generations' },
  'jobs.lookup': { method: 'GET', path: '/v1/generations/lookup' },
  'jobs.status': { method: 'GET', path: '/v1/generations/:id/status' },
  'jobs.get': { method: 'GET', path: '/v1/generations/:id' },
  'jobs.cancel': { method: 'POST', path: '/v1/generations/:id/cancel' },
  'jobs.purgeOutputs': { method: 'DELETE', path: '/v1/generations/:id/outputs' },
  'worldSessions.create': { method: 'POST', path: '/v1/world-sessions' },
  'worldSessions.list': { method: 'GET', path: '/v1/world-sessions' },
  'worldSessions.lookup': { method: 'GET', path: '/v1/world-sessions/lookup' },
  'worldSessions.get': { method: 'GET', path: '/v1/world-sessions/:id' },
  'worldSessions.signal': { method: 'POST', path: '/v1/world-sessions/:id/signal' },
  'worldSessions.heartbeat': { method: 'POST', path: '/v1/world-sessions/:id/heartbeat' },
  'worldSessions.end': { method: 'POST', path: '/v1/world-sessions/:id/end' },
  'comparisons.list': { method: 'GET', path: '/v1/comparisons' },
  'comparisons.create': { method: 'POST', path: '/v1/comparisons' },
  'comparisons.lookup': { method: 'GET', path: '/v1/comparisons/lookup' },
  'comparisons.get': { method: 'GET', path: '/v1/comparisons/:id' },
  'doctor.get': { method: 'GET', path: '/v1/doctor' },
  'balance.get': { method: 'GET', path: '/v1/balance' },
  'ledger.list': { method: 'GET', path: '/v1/ledger' },
  'ledger.export': { method: 'GET', path: '/v1/ledger/export' },
  'operator.inspect': { method: 'GET', path: '/v1/workspaces/:workspaceId/generations/:id' },
  'operator.reconcile': {
    method: 'POST',
    path: '/v1/workspaces/:workspaceId/generations/:id/reconcile',
  },
  'operator.reconciliations': {
    method: 'GET',
    path: '/v1/workspaces/:workspaceId/generations/:id/reconciliations',
  },
  'operator.workerDrain.get': {
    method: 'GET',
    path: '/v1/operator/worker/drain',
  },
  'operator.workerDrain.set': {
    method: 'POST',
    path: '/v1/operator/worker/drain',
  },
  'keys.governance': { method: 'GET', path: '/v1/governance/keys' },
  'keys.update': { method: 'PATCH', path: '/v1/keys/:id' },
  'keys.rotate': { method: 'POST', path: '/v1/keys/:id/rotate' },
  'policies.governance': { method: 'GET', path: '/v1/governance/policies' },
  'policies.update': { method: 'PATCH', path: '/v1/policies/:id' },
  'policies.archive': { method: 'POST', path: '/v1/policies/:id/archive' },
  'keys.list': { method: 'GET', path: '/v1/keys' },
  'keys.create': { method: 'POST', path: '/v1/keys' },
  'keys.revoke': { method: 'DELETE', path: '/v1/keys/:id' },
  'policies.list': { method: 'GET', path: '/v1/policies' },
  'policies.create': { method: 'POST', path: '/v1/policies' },
  'connections.list': { method: 'GET', path: '/v1/connections' },
  'connections.put': { method: 'PUT', path: '/v1/connections/:deploymentId' },
  'connections.delete': { method: 'DELETE', path: '/v1/connections/:deploymentId' },
  'alerts.list': { method: 'GET', path: '/v1/alerts' },
  'alerts.settings.get': { method: 'GET', path: '/v1/alerts/settings' },
  'alerts.settings.put': { method: 'PUT', path: '/v1/alerts/settings' },
  'workspaces.list': { method: 'GET', path: '/v1/workspaces' },
  'workspaces.create': { method: 'POST', path: '/v1/workspaces' },
  'workspaces.credit': { method: 'POST', path: '/v1/workspaces/:id/credits' },
} as const;

export type OperationId = keyof typeof operationTargets;

export function operationRequest(operationId: OperationId, input: unknown) {
  if (!Object.hasOwn(operationTargets, operationId))
    throw new TypeError('Unknown registered operation.');
  const target = operationTargets[operationId];
  let path: string = target.path;
  const payload: Record<string, unknown> | unknown[] = Array.isArray(input)
    ? input
    : { ...(input as Record<string, unknown>) };
  if (!Array.isArray(payload)) {
    const fields = payload as Record<string, unknown>;
    path = path.replace(/:([a-zA-Z]+)/g, (_token, field: string) => {
      const value = fields[field];
      delete fields[field];
      return encodeURIComponent(String(value));
    });
    if (target.method === 'GET') {
      const query = new URLSearchParams();
      for (const [field, value] of Object.entries(fields))
        if (value !== undefined) query.set(field, String(value));
      if (query.size) path += '?' + query.toString();
    }
  }
  return { method: target.method, path, payload: target.method === 'GET' ? undefined : payload };
}
