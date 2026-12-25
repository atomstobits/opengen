import {
  catalog as defaultCatalog,
  generationProfiles,
  getModel,
  getModelRoutes,
  getSeriesForModel,
  seriesHref,
} from '@media-router/catalog';
import {
  canonicalModelId,
  operationLabel,
  sortOperations,
  unreleasedOperations,
  type Catalog,
  type GenerateInput,
  type Model,
  type Operation,
} from '@media-router/contracts';
import { mcpGeneration } from './generation-request';
import { stripTrailingSlashes } from './parser';
import type {
  CodeTabItem,
  DocPage,
  ModelConnectDocLink,
  ModelConnectGuide,
  ModelConnectStep,
} from './schema';

const VIDEO_INPUT_OPERATIONS = new Set<Operation>(['video-edit', 'video-extend']);

function resolveOriginToken(origin?: string): string {
  if (!origin || origin === '{{ORIGIN}}') return '{{ORIGIN}}';
  return stripTrailingSlashes(origin);
}

function encodeModelPath(modelId: string): string {
  return modelId
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function toPythonLiteral(value: unknown, indent = 0): string {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'None';
  if (typeof value === 'string') return JSON.stringify(value);
  const pad = ' '.repeat(indent);
  const childPad = ' '.repeat(indent + 4);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((entry) => `${childPad}${toPythonLiteral(entry, indent + 4)}`);
    return `[\n${items.join(',\n')},\n${pad}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, entry]) => entry !== undefined,
  );
  if (entries.length === 0) return '{}';
  const lines = entries.map(
    ([key, entry]) => `${childPad}${JSON.stringify(key)}: ${toPythonLiteral(entry, indent + 4)}`,
  );
  return `{\n${lines.join(',\n')},\n${pad}}`;
}

function requireDocPage(pages: readonly DocPage[], slug: string): DocPage {
  const page = pages.find(
    (entry) => entry.frontmatter.section !== 'guides' && entry.frontmatter.slug === slug,
  );
  if (!page) {
    throw new Error(`Missing required documentation page for slug "${slug}".`);
  }
  return page;
}

function requireOperationGuide(pages: readonly DocPage[], operation: Operation): DocPage {
  const guide = pages.find((entry) => entry.frontmatter.supportedOperation === operation);
  // Its guide is added when the operation is released.
  if (!guide && unreleasedOperations.includes(operation)) {
    return requireDocPage(pages, 'generations');
  }
  if (!guide) {
    throw new Error(`Missing required operation guide for "${operation}".`);
  }
  return guide;
}

export function buildOperationGuideLinksFromPages(
  pages: readonly DocPage[],
  operations: readonly Operation[],
): ModelConnectDocLink[] {
  return sortOperations(operations).map((op): ModelConnectDocLink => {
    const opGuide = requireOperationGuide(pages, op);
    return {
      label: `${operationLabel(op)} guide`,
      path: opGuide.frontmatter.path,
      markdownPath: `${opGuide.frontmatter.path}.md`,
      kind: 'guide',
      operation: op,
      description: opGuide.frontmatter.h1,
    };
  });
}

function buildCurlCode(params: {
  originToken: string;
  modelId: string;
  operation: Operation;
  modality: Model['modality'];
  apiDetailPath: string;
  sampleRequestJson: string;
  requiresAssetUpload: boolean;
  assetMediaType?: 'image/png' | 'video/mp4' | 'audio/wav';
}): string {
  const {
    originToken,
    operation,
    modality,
    apiDetailPath,
    sampleRequestJson,
    requiresAssetUpload,
    assetMediaType,
  } = params;
  const assetExt =
    assetMediaType === 'video/mp4' ? 'mp4' : assetMediaType === 'audio/wav' ? 'wav' : 'png';
  const preferLine = modality === 'video' ? '' : '  -H "Prefer: wait=20" \\\n';
  const lines: string[] = [
    `export OPENGEN_API_URL="\${OPENGEN_API_URL:-${originToken}}"`,
    '',
    `# 1. Inspect exact schema, regional routes, privacy disclosures, and published pricing (zero auth)`,
    `curl --fail-with-body "\${OPENGEN_API_URL}${apiDetailPath}"`,
    '',
  ];

  if (requiresAssetUpload) {
    lines.push(
      `# 2. Upload private input media (<= 4 MiB single-step; use presigned PUT + /v1/assets/complete up to 100 MiB)`,
      `curl --fail-with-body -X POST "\${OPENGEN_API_URL}/v1/assets" \\`,
      `  -H "Authorization: Bearer \${OPENGEN_API_KEY:?Set OPENGEN_API_KEY}" \\`,
      `  -H "Idempotency-Key: asset-$(uuidgen | tr '[:upper:]' '[:lower:]')" \\`,
      `  -F "file=@./owned-input.${assetExt};type=${assetMediaType ?? 'image/png'}"`,
      '',
    );
  }

  const requestStep = requiresAssetUpload ? 3 : 2;
  const submitStep = requestStep + 1;
  const pollStep = submitStep + 1;

  lines.push(
    `# ${requestStep}. Save the canonical ${operation} payload${requiresAssetUpload ? ' (then replace REPLACE_WITH_OWNED_ASSET_KEY with the assetKey returned above)' : ''} and run a dry-run cost estimate`,
    `cat <<'JSON' > request.json`,
    sampleRequestJson,
    'JSON',
    ...(requiresAssetUpload
      ? ['# Edit request.json to substitute the returned assetKey before estimating or submitting.']
      : []),
    '',
    `curl --fail-with-body -X POST "\${OPENGEN_API_URL}/v1/pricing/estimate" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  --data-binary @request.json`,
    '',
    `# ${submitStep}. After reviewing route & budget, generate and persist a fresh unique Idempotency-Key for this request and submit once`,
    `export OPENGEN_IDEMPOTENCY_KEY="req-$(uuidgen | tr '[:upper:]' '[:lower:]')"`,
    `curl --fail-with-body -X POST "\${OPENGEN_API_URL}/v1/generations" \\`,
    `  -H "Authorization: Bearer \${OPENGEN_API_KEY:?Set OPENGEN_API_KEY}" \\`,
    `  -H "Idempotency-Key: \${OPENGEN_IDEMPOTENCY_KEY}" \\`,
    `${preferLine}  -H "Content-Type: application/json" \\`.trimEnd(),
    `  --data-binary @request.json > submission.json`,
    '',
    `# ${pollStep}. Long-poll /status with afterRevision until terminal and private delivery is ready, then fetch signed outputs`,
    `OPENGEN_JOB_ID="$(jq -r '.id' submission.json)"`,
    `STATUS="$(jq -r '.status' submission.json)"`,
    `DELIVERY="$(jq -r '.deliveryStatus // ""' submission.json)"`,
    `REVISION="$(jq -r '.revision // ""' submission.json)"`,
    `while [ "$STATUS" = "queued" ] || [ "$STATUS" = "submitting" ] || [ "$STATUS" = "running" ] || { [ "$STATUS" = "succeeded" ] && [ "$DELIVERY" = "pending" ]; }; do`,
    `  QS="waitMs=25000"`,
    `  [ -n "$REVISION" ] && QS="\${QS}&afterRevision=\${REVISION}"`,
    `  curl --fail-with-body "\${OPENGEN_API_URL}/v1/generations/\${OPENGEN_JOB_ID}/status?\${QS}" \\`,
    `    -H "Authorization: Bearer \${OPENGEN_API_KEY:?Set OPENGEN_API_KEY}" > status.json`,
    `  STATUS="$(jq -r '.job.status' status.json)"`,
    `  DELIVERY="$(jq -r '.job.deliveryStatus // ""' status.json)"`,
    `  REVISION="$(jq -r '.job.revision // ""' status.json)"`,
    `done`,
    `curl --fail-with-body "\${OPENGEN_API_URL}/v1/generations/\${OPENGEN_JOB_ID}" \\`,
    `  -H "Authorization: Bearer \${OPENGEN_API_KEY:?Set OPENGEN_API_KEY}"`,
    '',
    `# On network timeout, recover read-only instead of generating a second Idempotency-Key:`,
    `# curl --fail-with-body "\${OPENGEN_API_URL}/v1/generations/lookup?idempotencyKey=\${OPENGEN_IDEMPOTENCY_KEY}" \\`,
    `#   -H "Authorization: Bearer \${OPENGEN_API_KEY}"`,
  );

  return lines.join('\n');
}

function buildTypeScriptCode(params: {
  originToken: string;
  modality: Model['modality'];
  apiDetailPath: string;
  sampleRequestJson: string;
  requiresAssetUpload: boolean;
}): string {
  const { originToken, modality, apiDetailPath, sampleRequestJson, requiresAssetUpload } = params;
  const preferHeader = modality === 'video' ? '' : "\n      Prefer: 'wait=20',";
  const uploadNote = requiresAssetUpload
    ? `\n// Upload private input media first via POST /v1/assets (or presigned PUT + POST /v1/assets/complete)\n// and replace REPLACE_WITH_OWNED_ASSET_KEY in payload.input with the returned assetKey.\n`
    : '\n';

  return `const baseUrl = (process.env.OPENGEN_API_URL ?? '${originToken}').replace(/\\/+$/, '');
const payload = ${sampleRequestJson};

// 1. Inspect exact schema, regional routes, privacy disclosures, and published pricing (zero auth)
const detailRes = await fetch(\`\${baseUrl}${apiDetailPath}\`);
if (!detailRes.ok) throw new Error(\`Model inspect failed: \${detailRes.status}\`);
const detail = await detailRes.json();
console.log('Routes:', detail.routes.length);

// 2. Stateless dry-run cost estimate
const estimateRes = await fetch(\`\${baseUrl}/v1/pricing/estimate\`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});
if (!estimateRes.ok) throw new Error(\`Estimate failed: \${estimateRes.status}\`);
const estimate = await estimateRes.json();
const selectedCandidate = estimate.candidates?.find(
  (candidate: { routeId: string }) => candidate.routeId === estimate.selectedRouteId,
);
const estimatedMicros =
  selectedCandidate?.estimatedCostMicros ?? estimate.lowestEstimatedCostMicros ?? null;
console.log(
  'Selected route:',
  estimate.selectedRouteId ?? 'none',
  'Estimate micros:',
  estimatedMicros ?? 'unknown',
  'Recommended cap:',
  estimate.recommendedMaxCostMicros ?? 'unknown',
);
${uploadNote}// 3. Submit once after explicit approval with a persisted Idempotency-Key
const apiKey = process.env.OPENGEN_API_KEY;
const idempotencyKey = process.env.OPENGEN_IDEMPOTENCY_KEY;
if (!apiKey || !idempotencyKey) {
  throw new Error('Set OPENGEN_API_KEY and a persisted OPENGEN_IDEMPOTENCY_KEY before submitting.');
}

const submitRes = await fetch(\`\${baseUrl}/v1/generations\`, {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${apiKey}\`,
    'Idempotency-Key': idempotencyKey,${preferHeader}
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(payload),
});
if (!submitRes.ok) throw new Error(\`Submit failed: \${submitRes.status}\`);
const job = await submitRes.json();

// 4. Long-poll /status until terminal and private output delivery is ready
let current = job;
while (
  ['queued', 'submitting', 'running'].includes(current.status) ||
  (current.status === 'succeeded' && current.deliveryStatus === 'pending')
) {
  const qs = new URLSearchParams({ waitMs: '25000' });
  if (current.revision) qs.set('afterRevision', current.revision);
  const statusRes = await fetch(
    \`\${baseUrl}/v1/generations/\${encodeURIComponent(job.id)}/status?\${qs}\`,
    { headers: { Authorization: \`Bearer \${apiKey}\` } },
  );
  if (!statusRes.ok) throw new Error(\`Status poll failed: \${statusRes.status}\`);
  const poll = await statusRes.json();
  current = poll.job ?? poll;
}

const finalRes = await fetch(\`\${baseUrl}/v1/generations/\${encodeURIComponent(job.id)}\`, {
  headers: { Authorization: \`Bearer \${apiKey}\` },
});
if (!finalRes.ok) throw new Error(\`Result fetch failed: \${finalRes.status}\`);
const completed = await finalRes.json();
console.log(completed.id, completed.status, completed.outputs);`;
}

function buildPythonCode(params: {
  originToken: string;
  modality: Model['modality'];
  apiDetailPath: string;
  sampleRequestPython: string;
  requiresAssetUpload: boolean;
}): string {
  const { originToken, modality, apiDetailPath, sampleRequestPython, requiresAssetUpload } = params;
  const preferLine = modality === 'video' ? '' : '\n            "Prefer": "wait=20",';
  const uploadNote = requiresAssetUpload
    ? `\n    # Upload private input media first via POST /v1/assets (or presigned PUT + POST /v1/assets/complete)\n    # and replace REPLACE_WITH_OWNED_ASSET_KEY in payload["input"] with the returned assetKey.\n`
    : '\n';

  return `import os
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "${originToken}").rstrip("/")
payload = ${sampleRequestPython}

with httpx.Client(base_url=base_url, timeout=45.0) as client:
    # 1. Inspect exact schema, regional routes, privacy disclosures, and published pricing (zero auth)
    detail = client.get("${apiDetailPath}").raise_for_status().json()
    print("Routes:", len(detail["routes"]))

    # 2. Stateless dry-run cost estimate
    estimate = client.post("/v1/pricing/estimate", json=payload).raise_for_status().json()
    selected_candidate = next(
        (
            candidate
            for candidate in estimate.get("candidates", [])
            if candidate.get("routeId") == estimate.get("selectedRouteId")
        ),
        None,
    )
    estimated_micros = (
        selected_candidate.get("estimatedCostMicros") if selected_candidate else None
    )
    if estimated_micros is None:
        estimated_micros = estimate.get("lowestEstimatedCostMicros")
    recommended_cap = estimate.get("recommendedMaxCostMicros")
    print(
        "Selected route:",
        estimate.get("selectedRouteId") or "none",
        "Estimate micros:",
        estimated_micros if estimated_micros is not None else "unknown",
        "Recommended cap:",
        recommended_cap if recommended_cap is not None else "unknown",
    )
${uploadNote}    # 3. Submit once after explicit approval with a persisted Idempotency-Key
    auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
    job = client.post(
        "/v1/generations",
        headers={
            **auth,
            "Idempotency-Key": os.environ["OPENGEN_IDEMPOTENCY_KEY"],${preferLine}
        },
        json=payload,
    ).raise_for_status().json()

    # 4. Long-poll /status until terminal and private output delivery is ready
    current = job
    while current.get("status") in {"queued", "submitting", "running"} or (
        current.get("status") == "succeeded" and current.get("deliveryStatus") == "pending"
    ):
        params = {"waitMs": 25000}
        if current.get("revision"):
            params["afterRevision"] = current["revision"]
        snap = (
            client.get(
                f"/v1/generations/{job['id']}/status",
                headers=auth,
                params=params,
            )
            .raise_for_status()
            .json()
        )
        current = snap.get("job", snap)

    completed = client.get(f"/v1/generations/{job['id']}", headers=auth).raise_for_status().json()
    print(completed["id"], completed["status"], completed.get("outputs", []))`;
}

function buildMcpCode(params: {
  originToken: string;
  modelId: string;
  operation: Operation;
  modality: Model['modality'];
  sampleRequest: GenerateInput;
  requiresAssetUpload: boolean;
  assetMediaType?: 'image/png' | 'video/mp4' | 'audio/wav';
}): string {
  const {
    originToken,
    modelId,
    operation,
    modality,
    sampleRequest,
    requiresAssetUpload,
    assetMediaType,
  } = params;

  const workflow: Record<string, unknown> = {
    endpoints: {
      readonly: `${originToken}/mcp/readonly`,
      authenticated: `${originToken}/mcp`,
    },
    discover: {
      tool: 'get_model',
      arguments: {
        id: modelId,
        operation,
        detail: 'full',
      },
    },
    estimate: {
      tool: 'estimate_cost',
      arguments: sampleRequest,
    },
    ...(requiresAssetUpload
      ? {
          upload: {
            tool: 'upload_asset',
            note: 'Replace size with the exact local file byte length before calling presign_prepare; presign_complete rejects mismatched byte lengths.',
            arguments: {
              source: 'presign_prepare',
              mediaType: assetMediaType ?? 'image/png',
              size: 102400,
            },
          },
          uploadPut: {
            method: 'PUT',
            url: 'REPLACE_WITH_UPLOAD_URL_FROM_PRESIGN_PREPARE',
            note: 'Upload local file bytes with the headers returned by presign_prepare; never send your OpenGen Authorization header to storage.',
          },
          uploadComplete: {
            tool: 'upload_asset',
            arguments: {
              source: 'presign_complete',
              key: 'REPLACE_WITH_UPLOAD_KEY',
            },
          },
        }
      : {}),
    generate: mcpGeneration(
      sampleRequest,
      'REPLACE_WITH_SAVED_IDEMPOTENCY_KEY',
      modality === 'video' ? undefined : 20000,
    ),
    poll: {
      tool: 'job_get',
      arguments: {
        id: 'REPLACE_WITH_JOB_ID',
        waitMs: 25000,
      },
    },
  };

  return JSON.stringify(workflow, null, 2);
}

function buildCliCode(params: {
  originToken: string;
  modelId: string;
  operation: Operation;
  modality: Model['modality'];
  sampleRequestJson: string;
  requiresAssetUpload: boolean;
  assetMediaType?: 'image/png' | 'video/mp4' | 'audio/wav';
}): string {
  const {
    originToken,
    modelId,
    operation,
    modality,
    sampleRequestJson,
    requiresAssetUpload,
    assetMediaType,
  } = params;
  const assetExt =
    assetMediaType === 'video/mp4' ? 'mp4' : assetMediaType === 'audio/wav' ? 'wav' : 'png';
  const waitFlag = modality === 'video' ? '' : ' --wait 20';

  const lines: string[] = [
    `export OPENGEN_API_URL="\${OPENGEN_API_URL:-${originToken}}"`,
    '',
    `# 1. Inspect exact model schema, routes, and published pricing (zero auth)`,
    `opengen catalog get ${modelId}`,
    `opengen pricing --model ${modelId} --operation ${operation}`,
    '',
  ];

  if (requiresAssetUpload) {
    lines.push(
      `# 2. Upload private input media and note the returned assetKey`,
      `opengen upload ./owned-input.${assetExt}`,
      '',
    );
  }

  const estStep = requiresAssetUpload ? 3 : 2;
  const submitStep = estStep + 1;
  const waitStep = submitStep + 1;

  lines.push(
    `# ${estStep}. Save canonical request JSON${requiresAssetUpload ? ', replace REPLACE_WITH_OWNED_ASSET_KEY with the returned assetKey,' : ''} and run a dry-run estimate`,
    `cat <<'JSON' > request.json`,
    sampleRequestJson,
    'JSON',
    ...(requiresAssetUpload
      ? ['# Edit request.json to substitute the returned assetKey before estimating or submitting.']
      : []),
    `opengen pricing estimate --input request.json`,
    '',
    `# ${submitStep}. Generate and persist a fresh unique Idempotency-Key for this request and submit once after approval`,
    `export OPENGEN_IDEMPOTENCY_KEY="req-$(uuidgen | tr '[:upper:]' '[:lower:]')"`,
    `opengen generate --input request.json --idempotency-key "\${OPENGEN_IDEMPOTENCY_KEY}"${waitFlag}`,
    '',
    `# ${waitStep}. Wait for completion or recover read-only on timeout`,
    `opengen job wait "\${OPENGEN_JOB_ID:?Set returned job id}"`,
    `# opengen job recover --idempotency-key "\${OPENGEN_IDEMPOTENCY_KEY}"`,
  );

  return lines.join('\n');
}

export function buildModelConnectGuideFromPages(
  pages: readonly DocPage[],
  options: {
    modelId: string;
    operation?: Operation;
    origin?: string;
    catalog?: Catalog;
  },
): ModelConnectGuide {
  const sourceCatalog = options.catalog ?? defaultCatalog;
  const canonicalId = canonicalModelId(options.modelId);
  const model =
    sourceCatalog === defaultCatalog
      ? getModel(canonicalId)
      : sourceCatalog.models.find((entry) => entry.id === canonicalId);
  if (!model) {
    throw new Error(`Unknown catalog model "${options.modelId}".`);
  }

  const series = getSeriesForModel(model.id);
  const seriesId = series?.id ?? model.id;
  const seriesName = series?.name ?? model.name;
  const seriesPath = series
    ? `/${series.id}`
    : (seriesHref(model.id)?.split('?')[0]?.split('#')[0] ?? '/models');
  const isDefaultSeriesVariant = !series || series.modelIds[0] === model.id;

  const activeRoutes = getModelRoutes(model.id, sourceCatalog).filter(
    (route) => route.status !== 'retired',
  );
  const activeRouteOps = new Set(activeRoutes.flatMap((route) => route.operations));
  const profiles = generationProfiles(model.id);
  const callableProfiles =
    activeRoutes.length > 0
      ? profiles.filter((profile) => activeRouteOps.has(profile.operation))
      : profiles;
  const resolvedProfiles = callableProfiles.length > 0 ? callableProfiles : profiles;

  const operations = sortOperations(resolvedProfiles.map((profile) => profile.operation));
  if (operations.length === 0) {
    throw new Error(`Model "${model.id}" has no registered generation profiles.`);
  }

  const operation =
    options.operation && operations.includes(options.operation)
      ? options.operation
      : operations[0]!;
  const queryParts: string[] = [];
  if (!isDefaultSeriesVariant) queryParts.push(`variant=${encodeURIComponent(model.id)}`);
  if (operation !== operations[0]) queryParts.push(`operation=${encodeURIComponent(operation)}`);
  const markdownPath =
    queryParts.length > 0 ? `${seriesPath}.md?${queryParts.join('&')}` : `${seriesPath}.md`;
  const profile = resolvedProfiles.find((entry) => entry.operation === operation)!;

  const originToken = resolveOriginToken(options.origin);
  const encodedModelPath = encodeModelPath(model.id);
  const apiDetailPath = `/v1/models/${encodedModelPath}?operation=${encodeURIComponent(operation)}`;
  const schemaPath = `/v1/models/schema?modelId=${encodeURIComponent(model.id)}&operation=${encodeURIComponent(operation)}`;

  const guidePage = requireOperationGuide(pages, operation);
  const quickstartDoc = requireDocPage(pages, 'quickstart');
  const modelsDoc = requireDocPage(pages, 'models-and-catalog');
  const authDoc = requireDocPage(pages, 'authentication');
  const generationsDoc = requireDocPage(pages, 'generations');
  const assetsDoc = requireDocPage(pages, 'assets');
  const pricingDoc = requireDocPage(pages, 'pricing-and-analytics');
  const routingDoc = requireDocPage(pages, 'regional-routing');
  const webhooksDoc = requireDocPage(pages, 'webhooks');
  const mcpDoc = requireDocPage(pages, 'mcp');

  const sampleRequest = profile.examples.request;
  const assetPlaceholders = [...profile.examples.placeholders];
  const requiresAssetUpload = assetPlaceholders.length > 0;
  const assetMediaType: 'image/png' | 'video/mp4' | 'audio/wav' | undefined = requiresAssetUpload
    ? sampleRequest.input.references?.[0]?.type === 'audio'
      ? 'audio/wav'
      : VIDEO_INPUT_OPERATIONS.has(operation) ||
          assetPlaceholders.some((path) => path.includes('sourceVideo'))
        ? 'video/mp4'
        : 'image/png'
    : undefined;

  const hasActiveRoutes = activeRoutes.length > 0;
  const siblingHint =
    !hasActiveRoutes && series ? series.modelIds.filter((id) => id !== model.id) : [];

  const promptSteps: string[] = [
    `Connect to OpenGen (${originToken}/llms.txt) to inspect exact variant "${model.id}" (${operation}) (series ${seriesId}; model docs: ${originToken}${markdownPath}, guide: ${originToken}${guidePage.frontmatter.path}.md):`,
    `1. Inspect exact JSON Schema, regional routes, privacy disclosures, and single-source published pricing with zero auth via GET ${originToken}${apiDetailPath} or MCP get_model({ id: "${model.id}", operation: "${operation}", detail: "full" }) on ${originToken}/mcp/readonly (omit detail for a compact summary).`,
  ];

  if (!hasActiveRoutes) {
    promptSteps.push(
      `2. Note: "${model.id}" currently has 0 active serving routes registered in this catalog${siblingHint.length ? ` (check sibling variants in series ${seriesId}: ${siblingHint.join(', ')})` : ''}. Verify live route availability via GET ${originToken}${apiDetailPath} before attempting execution.`,
    );
  } else {
    promptSteps.push(
      `2. Quick estimate uses sample settings. Pricing at a Glance on the Markdown page shows published unit rates. Run a stateless dry-run estimate via POST ${originToken}/v1/pricing/estimate or MCP estimate_cost using the exact canonical payload, and never assume unknown prices are $0.`,
    );
  }

  let stepNum = 3;
  if (requiresAssetUpload) {
    promptSteps.push(
      `${stepNum}. Upload private input media via POST ${originToken}/v1/assets (or MCP upload_asset / upload_attachment; see ${originToken}${assetsDoc.frontmatter.path}.md) and replace REPLACE_WITH_OWNED_ASSET_KEY with the returned assetKey.`,
    );
    stepNum += 1;
  }

  promptSteps.push(
    `${stepNum}. Present the exact modelId ("${model.id}"), selected regional routeId, published unit pricing, and maxCostMicros budget ceiling and wait for explicit user approval before spending.`,
    `${stepNum + 1}. Persist a unique Idempotency-Key before submitting POST ${originToken}/v1/generations (or MCP generate on ${originToken}/mcp). Never blind-retry on timeout—recover via GET ${originToken}/v1/generations/lookup?idempotencyKey=... or MCP job_get({ idempotencyKey }), poll until terminal, and return the job ID, private output links, and expiresAt. Client setup: ${originToken}${mcpDoc.frontmatter.path}.md and ${originToken}/docs/clients.md.`,
  );

  const agentPrompt = promptSteps.join('\n');

  const steps: ModelConnectStep[] = [];
  let displayStep = 1;
  steps.push({
    number: displayStep++,
    title: 'Inspect exact model schema, routes & pricing',
    summary: hasActiveRoutes
      ? `Fetch effective ${operation} arguments, ${activeRoutes.length} regional ${activeRoutes.length === 1 ? 'route' : 'routes'}, supplier privacy disclosures, and single-source pricing in one unauthenticated call.`
      : `Inspect the registered ${operation} JSON Schema and check route availability (currently 0 serving routes registered in this catalog for "${model.id}").`,
    endpoint: `GET ${apiDetailPath}`,
    mcpTool: 'get_model',
    docLabel: modelsDoc.frontmatter.h1,
    docPath: modelsDoc.frontmatter.path,
  });

  steps.push({
    number: displayStep++,
    title: 'Estimate cost without spending',
    summary:
      'Pricing at a Glance in Markdown shows catalog list rates. Validate your exact canonical payload and review selectedRouteId, published unit pricing, and recommendedMaxCostMicros before asking for approval.',
    endpoint: 'POST /v1/pricing/estimate',
    mcpTool: 'estimate_cost',
    docLabel: pricingDoc.frontmatter.h1,
    docPath: pricingDoc.frontmatter.path,
  });

  if (requiresAssetUpload) {
    steps.push({
      number: displayStep++,
      title: 'Upload private input media',
      summary: `Upload your owned ${assetMediaType === 'video/mp4' ? 'source video' : assetMediaType === 'audio/wav' ? 'audio sample' : 'source image'} privately (multipart <= 4 MiB or presigned PUT <= 100 MiB) and pass the returned assetKey instead of public URLs.`,
      endpoint: 'POST /v1/assets',
      mcpTool: 'upload_asset',
      docLabel: assetsDoc.frontmatter.h1,
      docPath: assetsDoc.frontmatter.path,
    });
  }

  steps.push({
    number: displayStep++,
    title: 'Submit once with a persisted Idempotency-Key',
    summary:
      'Authenticate with an OpenGen workspace key (read + generate scopes) or OAuth MCP token and persist your Idempotency-Key before calling /v1/generations.',
    endpoint: 'POST /v1/generations',
    mcpTool: 'generate',
    docLabel: `${operationLabel(operation)} guide`,
    docPath: guidePage.frontmatter.path,
  });

  steps.push({
    number: displayStep++,
    title: 'Poll, stream, or receive webhook & download privately',
    summary:
      'Long-poll /status until terminal and private deliveryStatus is no longer pending, recover read-only via /v1/generations/lookup on timeout, and download outputs via short-lived first-party signed URLs.',
    endpoint: 'GET /v1/generations/{id}/status',
    mcpTool: 'job_get',
    docLabel: generationsDoc.frontmatter.h1,
    docPath: generationsDoc.frontmatter.path,
  });

  const sampleRequestJson = JSON.stringify(sampleRequest, null, 2);
  const sampleRequestPython = toPythonLiteral(sampleRequest);

  const codeTabs: CodeTabItem[] = [
    {
      label: 'cURL',
      language: 'bash',
      code: buildCurlCode({
        originToken,
        modelId: model.id,
        operation,
        modality: model.modality,
        apiDetailPath,
        sampleRequestJson,
        requiresAssetUpload,
        assetMediaType,
      }),
    },
    {
      label: 'TypeScript',
      language: 'ts',
      code: buildTypeScriptCode({
        originToken,
        modality: model.modality,
        apiDetailPath,
        sampleRequestJson,
        requiresAssetUpload,
      }),
    },
    {
      label: 'Python',
      language: 'python',
      code: buildPythonCode({
        originToken,
        modality: model.modality,
        apiDetailPath,
        sampleRequestPython,
        requiresAssetUpload,
      }),
    },
    {
      label: 'MCP',
      language: 'json',
      code: buildMcpCode({
        originToken,
        modelId: model.id,
        operation,
        modality: model.modality,
        sampleRequest,
        requiresAssetUpload,
        assetMediaType,
      }),
    },
    {
      label: 'CLI',
      language: 'bash',
      code: buildCliCode({
        originToken,
        modelId: model.id,
        operation,
        modality: model.modality,
        sampleRequestJson,
        requiresAssetUpload,
        assetMediaType,
      }),
    },
  ];

  const docLinks: ModelConnectDocLink[] = [
    ...buildOperationGuideLinksFromPages(pages, operations),
    {
      label: quickstartDoc.frontmatter.h1,
      path: quickstartDoc.frontmatter.path,
      markdownPath: `${quickstartDoc.frontmatter.path}.md`,
      kind: 'doc',
      description: 'End-to-end 5-minute API, MCP, and CLI setup',
    },
    {
      label: mcpDoc.frontmatter.h1,
      path: mcpDoc.frontmatter.path,
      markdownPath: `${mcpDoc.frontmatter.path}.md`,
      kind: 'doc',
      description: 'Zero-auth /mcp/readonly, authenticated /mcp, and CLI workflow',
    },
    {
      label: 'Agent & MCP Clients',
      path: '/docs/clients',
      markdownPath: '/docs/clients.md',
      kind: 'doc',
      description: 'Copy-paste setup for Claude Code, Codex, Cursor, Windsurf, and more',
    },
    {
      label: authDoc.frontmatter.h1,
      path: authDoc.frontmatter.path,
      markdownPath: `${authDoc.frontmatter.path}.md`,
      kind: 'doc',
      description: 'Workspace API keys, OAuth 2.1 PKCE, and managed vs BYOK scopes',
    },
    {
      label: generationsDoc.frontmatter.h1,
      path: generationsDoc.frontmatter.path,
      markdownPath: `${generationsDoc.frontmatter.path}.md`,
      kind: 'doc',
      description: 'Idempotency-Key safety, status polling, SSE streaming, and recovery',
    },
    ...(requiresAssetUpload
      ? [
          {
            label: assetsDoc.frontmatter.h1,
            path: assetsDoc.frontmatter.path,
            markdownPath: `${assetsDoc.frontmatter.path}.md`,
            kind: 'doc' as const,
            description: 'Private multipart and presigned PUT uploads for input assets',
          },
        ]
      : []),
    {
      label: routingDoc.frontmatter.h1,
      path: routingDoc.frontmatter.path,
      markdownPath: `${routingDoc.frontmatter.path}.md`,
      kind: 'doc',
      description: 'Route pinning, regional constraints, and supplier privacy disclosures',
    },
    {
      label: pricingDoc.frontmatter.h1,
      path: pricingDoc.frontmatter.path,
      markdownPath: `${pricingDoc.frontmatter.path}.md`,
      kind: 'doc',
      description: 'Stateless cost estimation, maxCostMicros caps, and usage analytics',
    },
    {
      label: webhooksDoc.frontmatter.h1,
      path: webhooksDoc.frontmatter.path,
      markdownPath: `${webhooksDoc.frontmatter.path}.md`,
      kind: 'doc',
      description: 'Per-request Ed25519 webhooks and JWKS signature verification',
    },
    {
      label: 'Interactive API Reference',
      path: '/docs/api',
      markdownPath: '/docs/api.md',
      kind: 'api',
      description: 'All 31 public REST endpoints backed by /openapi.json',
    },
    {
      label: 'All Documentation',
      path: '/docs',
      markdownPath: '/docs.md',
      kind: 'doc',
      description: 'Browse all OpenGen developer docs and workflow guides',
    },
  ];

  return {
    modelId: model.id,
    modelName: model.name,
    modality: model.modality,
    seriesId,
    seriesName,
    seriesPath,
    markdownPath,
    operation,
    operations,
    apiDetailPath,
    schemaPath,
    guidePath: guidePage.frontmatter.path,
    guideTitle: guidePage.frontmatter.h1,
    requiresAssetUpload,
    assetPlaceholders,
    ...(assetMediaType ? { assetMediaType } : {}),
    routeCount: activeRoutes.length,
    hasActiveRoutes,
    sampleRequest,
    agentPrompt,
    steps,
    codeTabs,
    docLinks,
  };
}

export function renderModelConnectMarkdown(guide: ModelConnectGuide, origin?: string): string {
  const cleanOrigin = origin ? stripTrailingSlashes(origin) : '';
  const resolveUrl = (path: string) => (cleanOrigin ? `${cleanOrigin}${path}` : path);
  const resolveCode = (code: string) =>
    cleanOrigin ? code.replaceAll('{{ORIGIN}}', cleanOrigin) : code;

  const stepLines = guide.steps
    .map((step) => {
      const mcpPart = step.mcpTool ? ` / MCP \`${step.mcpTool}\`` : '';
      return `${step.number}. **${step.title}** (\`${step.endpoint}\`${mcpPart}): ${step.summary} See [${step.docLabel}](${resolveUrl(step.docPath)}) ([Markdown](${resolveUrl(`${step.docPath}.md`)})).`;
    })
    .join('\n');

  const docLinkLines = guide.docLinks
    .map(
      (link) =>
        `- [${link.label}](${resolveUrl(link.path)}) ([Markdown](${resolveUrl(link.markdownPath)})): ${link.description}`,
    )
    .join('\n');

  const tabHeading = (tab: CodeTabItem): string => {
    if (tab.label === 'cURL') return '### cURL';
    if (tab.label === 'TypeScript') return '### TypeScript (raw `fetch`)';
    if (tab.label === 'Python') return '### Python (`httpx`)';
    if (tab.label === 'MCP') {
      const readonlyUrl = resolveUrl('/mcp/readonly');
      const authUrl = resolveUrl('/mcp');
      return `### MCP (${readonlyUrl} & ${authUrl})`;
    }
    if (tab.label === 'CLI') return '### CLI (`@opengen-dev/cli`)';
    return `### ${tab.label}`;
  };

  const tabBlocks = guide.codeTabs
    .map((tab) => `${tabHeading(tab)}\n\n\`\`\`${tab.language}\n${resolveCode(tab.code)}\n\`\`\``)
    .join('\n\n');

  const noticeLines: string[] = [];
  if (!guide.hasActiveRoutes) {
    noticeLines.push(
      `> Note: \`${guide.modelId}\` currently has 0 active serving provider routes registered in this catalog. Inspect [\`GET ${guide.apiDetailPath}\`](${resolveUrl(guide.apiDetailPath)}) or switch to another variant in series \`${guide.seriesId}\` before submitting live traffic.`,
    );
  }
  noticeLines.push(
    guide.requiresAssetUpload
      ? `> Template only: Pricing at a Glance in Markdown shows catalog list rates. Estimate the exact request before generating. Upload private input media via \`POST /v1/assets\` and replace every \`REPLACE_WITH_OWNED_ASSET_KEY\` placeholder, set an explicit \`maxCostMicros\` cap after checking \`POST /v1/pricing/estimate\`, and persist a unique \`Idempotency-Key\` before submitting.`
      : `> Template only: Pricing at a Glance in Markdown shows catalog list rates. Estimate the exact request before generating. Set an explicit \`maxCostMicros\` cap after checking \`POST /v1/pricing/estimate\`, and persist a unique \`Idempotency-Key\` before submitting.`,
  );

  return [
    `## Connect & Call \`${guide.modelId}\` (\`${guide.operation}\`)`,
    '',
    stepLines,
    '',
    ...noticeLines,
    '',
    tabBlocks,
    '',
    '## Documentation & Related Guides',
    '',
    docLinkLines,
  ].join('\n');
}
