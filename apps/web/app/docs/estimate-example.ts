import { homePriceInput, priceSampleId } from '../home-price-input';
import type { HomeModel, HomePreset } from '../home-price-data';
import { generationLimit, type Estimate, unitLabel } from '../series-estimates';

export const languages = ['cURL', 'TypeScript', 'Python'] as const;
export type Language = (typeof languages)[number];

export function quoteAt(model: HomeModel, preset: HomePreset, index: number): Estimate | undefined {
  const row = preset.quotes[index];
  if (!row || row[1] === null || row[1] <= 0) return;
  return { model, preset, rate: model.rates[row[0]]!, cost: row[1] };
}

export function estimateExample(origin: string, quote: Estimate, pin: boolean, language: Language) {
  const { model, preset, rate, cost } = quote;
  const base = origin.replace(/\/$/, '');
  const input = homePriceInput(model.sample, preset);
  const request = {
    modelId: model.id,
    operation: model.operation,
    input,
    billing: 'managed',
    ...(pin ? { routeId: rate.id } : {}),
  };
  const endpoint = base + '/v1/pricing/estimate';
  // The only input here is the public catalog preset. No credentials or balance call.
  const body =
    '{\n' +
    Object.entries(request)
      .map(([key, value]) => {
        const literal =
          typeof value === 'object'
            ? '{ ' +
              Object.entries(value)
                .map(([k, v]) => JSON.stringify(k) + ': ' + JSON.stringify(v))
                .join(', ') +
              ' }'
            : JSON.stringify(value);
        return '  ' + JSON.stringify(key) + ': ' + literal;
      })
      .join(',\n') +
    '\n}';
  const prompt = `Use ${base}/mcp/readonly to call estimate_cost. ${pin ? 'Check this route' : 'Compare providers'} and show the estimate and spending cap. Do not generate.\n\n${body}`;
  const code =
    language === 'cURL'
      ? `curl -sS ${endpoint} \\
  -H 'Content-Type: application/json' \\
  --data-binary @- <<'JSON'
${body}
JSON`
      : language === 'TypeScript'
        ? `const response = await fetch("${endpoint}", {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(${body}),
});
if (!response.ok) throw new Error(await response.text());
console.log(await response.json());`
        : `import json
from urllib.request import Request, urlopen

request = Request(
    "${endpoint}",
    data=${JSON.stringify(body)}.encode(),
    headers={"Content-Type": "application/json"},
)
with urlopen(request, timeout=30) as response:
    print(json.load(response))`;
  const limit = generationLimit(quote);
  const result = JSON.stringify(
    {
      estimateOnly: true,
      modelId: model.id,
      operation: model.operation,
      selectedRouteId: rate.id,
      recommendedMaxCostMicros: limit,
      ...(unitLabel(model) === 'output second'
        ? {}
        : { candidates: [{ routeId: rate.id, estimatedCostMicros: cost }] }),
    },
    null,
    2,
  );
  const query = new URLSearchParams({
    variant: model.id,
    operation: model.operation,
    route: rate.id,
    sample: priceSampleId(preset),
  });
  return { prompt, code, result, limit, query: query.toString() };
}
