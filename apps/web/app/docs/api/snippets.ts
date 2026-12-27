import type { CodeTabItem } from '@media-router/docs';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ExplorerParameter {
  name: string;
  in: string;
  required: boolean;
  description?: string;
  schemaType?: string;
}

export interface ExplorerResponse {
  status: string;
  description: string;
  contentTypes: string[];
  schemaSummary?: string;
}

export interface ExplorerEndpoint {
  id: string;
  method: HttpMethod;
  path: string;
  operationId?: string;
  summary: string;
  description?: string;
  tags: string[];
  publicAccess: boolean;
  requiresIdempotencyKey: boolean;
  parameters: ExplorerParameter[];
  requestContentTypes: string[];
  requestSchemaJson?: string;
  responses: ExplorerResponse[];
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveRef(node: unknown, components: JsonObject, seen: Set<string> = new Set()): unknown {
  if (!isObject(node)) return node;
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#/components/')) {
    const refPath = node.$ref;
    if (seen.has(refPath)) return { $ref: refPath };
    const [, , group, name] = refPath.split('/');
    const targetGroup =
      group && isObject(components[group]) ? (components[group] as JsonObject) : null;
    const resolved = targetGroup && name ? targetGroup[name] : undefined;
    if (resolved !== undefined) {
      const nextSeen = new Set(seen);
      nextSeen.add(refPath);
      return resolveRef(resolved, components, nextSeen);
    }
  }
  return node;
}

function summarizeSchema(
  schema: unknown,
  components: JsonObject,
  depth = 0,
  seen: Set<string> = new Set(),
): unknown {
  if (!isObject(schema) || depth > 2) return schema;
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.split('/').at(-1) ?? schema.$ref;
    if (depth >= 2 || seen.has(schema.$ref)) return { $ref: name };
    const resolved = resolveRef(schema, components, seen);
    const nextSeen = new Set(seen);
    nextSeen.add(schema.$ref);
    return summarizeSchema(resolved, components, depth + 1, nextSeen);
  }
  const out: JsonObject = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'properties' && isObject(value)) {
      const props: JsonObject = {};
      for (const [propName, propSchema] of Object.entries(value)) {
        props[propName] = summarizeSchema(propSchema, components, depth + 1, seen);
      }
      out.properties = props;
    } else if (key === 'items' && isObject(value)) {
      out.items = summarizeSchema(value, components, depth + 1, seen);
    } else if ((key === 'oneOf' || key === 'anyOf' || key === 'allOf') && Array.isArray(value)) {
      out[key] = value.map((branch) => summarizeSchema(branch, components, depth + 1, seen));
    } else {
      out[key] = value;
    }
  }
  return out;
}

function schemaTypeLabel(schema: unknown): string {
  if (!isObject(schema)) return 'any';
  if (typeof schema.$ref === 'string') return schema.$ref.split('/').at(-1) ?? 'object';
  if (Array.isArray(schema.enum))
    return `enum(${schema.enum.slice(0, 4).join(' | ')}${schema.enum.length > 4 ? ' | …' : ''})`;
  if (Array.isArray(schema.type)) return schema.type.join(' | ');
  if (typeof schema.type === 'string') {
    return schema.format ? `${schema.type} (${String(schema.format)})` : schema.type;
  }
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  return 'object';
}

export function parseOpenApiDocument(doc: unknown): {
  version: string;
  specVersion: string;
  description?: string;
  endpoints: ExplorerEndpoint[];
} | null {
  if (!isObject(doc) || typeof doc.openapi !== 'string' || !isObject(doc.paths)) return null;
  const info = isObject(doc.info) ? doc.info : {};
  const components = isObject(doc.components) ? doc.components : {};
  const endpoints: ExplorerEndpoint[] = [];
  const validMethods = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

  for (const [path, pathItem] of Object.entries(doc.paths)) {
    if (!isObject(pathItem)) continue;
    const sharedParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];
    for (const [rawMethod, operation] of Object.entries(pathItem)) {
      const method = rawMethod.toUpperCase() as HttpMethod;
      if (!validMethods.has(method) || !isObject(operation)) continue;
      const rawParams = [
        ...sharedParams,
        ...(Array.isArray(operation.parameters) ? operation.parameters : []),
      ];
      const parameters: ExplorerParameter[] = [];
      let requiresIdempotencyKey = false;
      for (const rawParam of rawParams) {
        const resolved = resolveRef(rawParam, components);
        if (!isObject(resolved) || typeof resolved.name !== 'string') continue;
        if (resolved.name.toLowerCase() === 'idempotency-key' && resolved.required) {
          requiresIdempotencyKey = true;
        }
        parameters.push({
          name: resolved.name,
          in: typeof resolved.in === 'string' ? resolved.in : 'query',
          required: Boolean(resolved.required),
          description: typeof resolved.description === 'string' ? resolved.description : undefined,
          schemaType: schemaTypeLabel(resolved.schema),
        });
      }

      const requestBody = isObject(operation.requestBody) ? operation.requestBody : null;
      const requestContent =
        requestBody && isObject(requestBody.content) ? requestBody.content : null;
      const requestContentTypes = requestContent ? Object.keys(requestContent) : [];
      let requestSchemaJson: string | undefined;
      if (requestContent) {
        const primaryType =
          requestContent['application/json'] ?? requestContent[requestContentTypes[0] ?? ''];
        if (isObject(primaryType) && primaryType.schema) {
          requestSchemaJson = JSON.stringify(
            summarizeSchema(primaryType.schema, components, 0),
            null,
            2,
          );
        }
      }

      const responsesObj = isObject(operation.responses) ? operation.responses : {};
      const responses: ExplorerResponse[] = Object.entries(responsesObj).map(([status, detail]) => {
        const entry = isObject(detail) ? detail : {};
        const content = isObject(entry.content) ? entry.content : null;
        const contentTypes = content ? Object.keys(content) : [];
        let schemaSummary: string | undefined;
        if (content && contentTypes.length > 0) {
          const media = content[contentTypes[0]!];
          if (isObject(media) && media.schema) schemaSummary = schemaTypeLabel(media.schema);
        }
        return {
          status,
          description: typeof entry.description === 'string' ? entry.description : '',
          contentTypes,
          schemaSummary,
        };
      });

      const security = operation.security;
      const publicAccess = Array.isArray(security) && security.length === 0;
      const tags =
        Array.isArray(operation.tags) && operation.tags.length > 0
          ? operation.tags.filter((tag): tag is string => typeof tag === 'string')
          : ['general'];

      const operationId =
        typeof operation.operationId === 'string' ? operation.operationId : undefined;
      endpoints.push({
        id: `${method} ${path}`,
        method,
        path,
        operationId,
        summary:
          typeof operation.summary === 'string'
            ? operation.summary
            : (operationId ?? `${method} ${path}`),
        description: typeof operation.description === 'string' ? operation.description : undefined,
        tags,
        publicAccess,
        requiresIdempotencyKey,
        parameters,
        requestContentTypes,
        requestSchemaJson,
        responses,
      });
    }
  }

  return {
    version: typeof info.version === 'string' ? info.version : '0.1.6',
    specVersion: doc.openapi,
    description: typeof info.description === 'string' ? info.description : undefined,
    endpoints,
  };
}

function samplePathForEndpoint(endpoint: ExplorerEndpoint): string {
  return endpoint.path.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, param: string) => {
    if (param === 'provider') return 'openai';
    if (param === 'model') return 'gpt-image-2.5-flare';
    if (param === 'slug') return 'fast-image';
    if (param === 'id')
      return endpoint.path.includes('/generations') ? '$OPENGEN_JOB_ID' : 'item_id';
    return `<${param}>`;
  });
}

function sampleUrlPathForCode(endpoint: ExplorerEndpoint): string {
  return endpoint.path.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, param: string) => {
    if (param === 'provider') return 'openai';
    if (param === 'model') return 'gpt-image-2.5-flare';
    if (param === 'slug') return 'fast-image';
    if (param === 'id') return endpoint.path.includes('/generations') ? '${jobId}' : 'item_id';
    return `<${param}>`;
  });
}

function sampleUrlPathForPython(endpoint: ExplorerEndpoint): string {
  return endpoint.path.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, param: string) => {
    if (param === 'provider') return 'openai';
    if (param === 'model') return 'gpt-image-2.5-flare';
    if (param === 'slug') return 'fast-image';
    if (param === 'id') return endpoint.path.includes('/generations') ? '{job_id}' : 'item_id';
    return `<${param}>`;
  });
}

function hasJsonBody(endpoint: ExplorerEndpoint): boolean {
  return (
    ['POST', 'PUT', 'PATCH'].includes(endpoint.method) &&
    endpoint.requestContentTypes.includes('application/json')
  );
}

interface SampleQueryParam {
  name: string;
  curlLiteral?: string;
  curlEnvVar?: string;
  tsExpr: string;
  pyExpr: string;
}

function sampleQueryParamForName(name: string): SampleQueryParam {
  if (name === 'modelId') {
    return {
      name,
      curlLiteral: 'openai/gpt-image-2.5-flare',
      tsExpr: "'openai/gpt-image-2.5-flare'",
      pyExpr: '"openai/gpt-image-2.5-flare"',
    };
  }
  if (name === 'operation') {
    return {
      name,
      curlLiteral: 'text-to-image',
      tsExpr: "'text-to-image'",
      pyExpr: '"text-to-image"',
    };
  }
  if (name === 'idempotencyKey') {
    return {
      name,
      curlEnvVar: 'OPENGEN_IDEMPOTENCY_KEY',
      tsExpr: 'process.env.OPENGEN_IDEMPOTENCY_KEY!',
      pyExpr: 'os.environ["OPENGEN_IDEMPOTENCY_KEY"]',
    };
  }
  if (name === 'key') {
    return {
      name,
      curlEnvVar: 'OPENGEN_ASSET_KEY',
      tsExpr: 'process.env.OPENGEN_ASSET_KEY!',
      pyExpr: 'os.environ["OPENGEN_ASSET_KEY"]',
    };
  }
  return {
    name,
    curlLiteral: `<${name}>`,
    tsExpr: `'<${name}>'`,
    pyExpr: `"<${name}>"`,
  };
}

function sampleQueryParamsForEndpoint(endpoint: ExplorerEndpoint): SampleQueryParam[] {
  const requiredQuery = endpoint.parameters.filter((p) => p.in === 'query' && p.required);
  const selected = [...requiredQuery];
  // DELETE /v1/assets accepts either ?key= or JSON { key }; emit ?key= cleanly across all examples.
  if (
    endpoint.method === 'DELETE' &&
    endpoint.path === '/v1/assets' &&
    !selected.some((p) => p.name === 'key')
  ) {
    const keyParam = endpoint.parameters.find((p) => p.in === 'query' && p.name === 'key');
    if (keyParam) selected.push(keyParam);
  }
  return selected.map((param) => sampleQueryParamForName(param.name));
}

export function buildCurlSnippet(endpoint: ExplorerEndpoint, origin: string): string {
  const samplePath = samplePathForEndpoint(endpoint);
  const queryParams = sampleQueryParamsForEndpoint(endpoint);
  const lines = [`export OPENGEN_API_URL="${origin.replace(/\/$/, '')}"`];
  const methodFlag = endpoint.method === 'GET' ? '' : ` -X ${endpoint.method}`;
  const getFlag = queryParams.length > 0 ? ' -G' : '';
  lines.push(`curl --fail-with-body${methodFlag}${getFlag} "$OPENGEN_API_URL${samplePath}" \\`);
  for (const param of queryParams) {
    if (param.curlEnvVar) {
      lines.push(`  --data-urlencode "${param.name}=$${param.curlEnvVar}" \\`);
    } else {
      lines.push(`  --data-urlencode "${param.name}=${param.curlLiteral ?? ''}" \\`);
    }
  }
  if (!endpoint.publicAccess) {
    lines.push('  -H "Authorization: Bearer $OPENGEN_API_KEY" \\');
  }
  if (endpoint.requiresIdempotencyKey) {
    lines.push('  -H "Idempotency-Key: $OPENGEN_IDEMPOTENCY_KEY" \\');
  }
  if (hasJsonBody(endpoint)) {
    lines.push("  -H 'Content-Type: application/json' \\");
    lines.push('  --data-binary @request.json');
  } else {
    const lastIndex = lines.length - 1;
    lines[lastIndex] = lines[lastIndex]!.replace(/ \\$/, '');
  }
  return lines.join('\n');
}

export function buildTypeScriptSnippet(endpoint: ExplorerEndpoint, origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const urlPath = sampleUrlPathForCode(endpoint);
  const queryParams = sampleQueryParamsForEndpoint(endpoint);
  const needsJobId = urlPath.includes('${jobId}');
  const jsonBody = hasJsonBody(endpoint);
  const headers: string[] = [];
  if (!endpoint.publicAccess) {
    headers.push('    Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,');
  }
  if (endpoint.requiresIdempotencyKey) {
    headers.push("    'Idempotency-Key': process.env.OPENGEN_IDEMPOTENCY_KEY!,");
  }
  if (jsonBody) {
    headers.push("    'Content-Type': 'application/json',");
  }

  const lines: string[] = [];
  if (jsonBody) {
    lines.push("import { readFile } from 'node:fs/promises';", '');
  }
  lines.push(`const baseUrl = process.env.OPENGEN_API_URL ?? '${cleanOrigin}';`);
  if (needsJobId) {
    lines.push("const jobId = process.env.OPENGEN_JOB_ID ?? '<job-id>';");
  }
  if (jsonBody) {
    lines.push("const payload = JSON.parse(await readFile('request.json', 'utf8'));");
  }
  if (queryParams.length > 0) {
    lines.push('const params = new URLSearchParams({');
    for (const param of queryParams) {
      lines.push(`  ${param.name}: ${param.tsExpr},`);
    }
    lines.push('});');
  }
  const fullUrlExpr =
    queryParams.length > 0 ? `\`\${baseUrl}${urlPath}?\${params}\`` : `\`\${baseUrl}${urlPath}\``;
  lines.push(`const response = await fetch(${fullUrlExpr}, {`);
  if (endpoint.method !== 'GET') {
    lines.push(`  method: '${endpoint.method}',`);
  }
  if (headers.length > 0) {
    lines.push('  headers: {');
    lines.push(...headers);
    lines.push('  },');
  }
  if (jsonBody) {
    lines.push('  body: JSON.stringify(payload),');
  }
  lines.push('});');
  lines.push(
    'if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);',
  );
  if (endpoint.path.endsWith('/events')) {
    lines.push('console.log(await response.text());');
  } else {
    lines.push('const data = await response.json();');
    lines.push('console.log(data);');
  }
  return lines.join('\n');
}

export function buildPythonSnippet(endpoint: ExplorerEndpoint, origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const urlPath = sampleUrlPathForPython(endpoint);
  const queryParams = sampleQueryParamsForEndpoint(endpoint);
  const needsJobId = urlPath.includes('{job_id}');
  const jsonBody = hasJsonBody(endpoint);
  const headers: string[] = [];
  if (!endpoint.publicAccess) {
    headers.push('    "Authorization": f"Bearer {os.environ[\'OPENGEN_API_KEY\']}",');
  }
  if (endpoint.requiresIdempotencyKey) {
    headers.push('    "Idempotency-Key": os.environ["OPENGEN_IDEMPOTENCY_KEY"],');
  }

  const lines = [
    ...(jsonBody ? ['import json'] : []),
    'import os',
    'import httpx',
    '',
    `base_url = os.environ.get("OPENGEN_API_URL", "${cleanOrigin}").rstrip("/")`,
  ];
  if (needsJobId) {
    lines.push('job_id = os.environ["OPENGEN_JOB_ID"]');
  }
  if (jsonBody) {
    lines.push('with open("request.json", "r", encoding="utf-8") as handle:');
    lines.push('    payload = json.load(handle)');
  }
  if (queryParams.length > 0) {
    lines.push('params = {');
    for (const param of queryParams) {
      lines.push(`    "${param.name}": ${param.pyExpr},`);
    }
    lines.push('}');
  }
  if (headers.length > 0) {
    lines.push('headers = {');
    lines.push(...headers);
    lines.push('}');
  }

  const callArgs = [`f"{base_url}${urlPath}"`];
  if (queryParams.length > 0) callArgs.push('params=params');
  if (headers.length > 0) callArgs.push('headers=headers');
  if (jsonBody) callArgs.push('json=payload');
  callArgs.push('timeout=30.0');

  lines.push(`response = httpx.${endpoint.method.toLowerCase()}(`);
  lines.push(`    ${callArgs.join(',\n    ')},`);
  lines.push(')');
  lines.push('response.raise_for_status()');
  if (endpoint.path.endsWith('/events')) {
    lines.push('print(response.text)');
  } else {
    lines.push('print(response.json())');
  }
  return lines.join('\n');
}

export function buildEndpointTabs(endpoint: ExplorerEndpoint, origin: string): CodeTabItem[] {
  return [
    { label: 'cURL', language: 'bash', code: buildCurlSnippet(endpoint, origin) },
    { label: 'TypeScript', language: 'ts', code: buildTypeScriptSnippet(endpoint, origin) },
    { label: 'Python', language: 'python', code: buildPythonSnippet(endpoint, origin) },
  ];
}
