import { OpenGen } from '@media-router/sdk';

// Read-only. Supply a gateway key only if this installation requires one for discovery.
const client = new OpenGen({
  baseUrl: process.env.MEDIA_ROUTER_URL ?? 'http://127.0.0.1:4310',
  apiKey: process.env.MEDIA_ROUTER_TOKEN,
});
const models = await client.search(process.argv.slice(2).join(' ') || 'wan 3.0');
console.table(models.map(({ id, name, modality, openness }) => ({ id, name, modality, openness })));
const pricing = await client.pricing({ modelId: 'minimax/h3-max' });
console.table(
  pricing.map(({ modelId, routeId, endpointRegion, status }) => ({
    model: modelId,
    route: routeId,
    endpointRegion,
    status,
  })),
);
