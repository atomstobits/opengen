'use client';

import { useId, useState } from 'react';
import type { GenerateInput } from '@media-router/contracts';
import { CopyButton } from './ui';
import styles from './private-playground.module.css';

export type CodeTabId = 'curl' | 'javascript' | 'python' | 'mcp' | 'json';
export type PythonClient = 'urllib' | 'httpx';

const tabs: readonly { id: CodeTabId; label: string }[] = [
  { id: 'curl', label: 'cURL' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'python', label: 'Python' },
  { id: 'mcp', label: 'Agent / MCP' },
  { id: 'json', label: 'Request JSON' },
];

function heredocDelimiter(content: string): string {
  let delimiter = 'OPENGEN_REQUEST';
  let suffix = 1;
  while (content.includes(delimiter)) {
    delimiter = `OPENGEN_REQUEST_${suffix++}`;
  }
  return delimiter;
}

function toPythonLiteral(value: unknown, depth = 0): string {
  const indent = '  '.repeat(depth);
  const childIndent = '  '.repeat(depth + 1);
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'None';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => `${childIndent}${toPythonLiteral(item, depth + 1)}`);
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, entry]) => entry !== undefined,
    );
    if (entries.length === 0) return '{}';
    const lines = entries.map(
      ([key, entry]) =>
        `${childIndent}${JSON.stringify(key)}: ${toPythonLiteral(entry, depth + 1)}`,
    );
    return `{\n${lines.join(',\n')}\n${indent}}`;
  }
  return 'None';
}

function trimTrailingSlash(origin: string): string {
  return origin.replace(/\/+$/, '');
}

export function buildCurlSnippet(gatewayOrigin: string, request: GenerateInput): string {
  const origin = trimTrailingSlash(gatewayOrigin);
  const json = JSON.stringify(request, null, 2);
  const eof = heredocDelimiter(json);
  const isWorld = request.operation === 'world-session';
  const endpointPath = isWorld ? '/v1/world-sessions' : '/v1/generations';
  const idVar = isWorld ? 'OPENGEN_SESSION_ID' : 'OPENGEN_JOB_ID';
  const resourceLabel = isWorld ? 'world session' : 'job';
  return [
    `export OPENGEN_API_URL="\${OPENGEN_API_URL:-${origin}}"`,
    '',
    '# 1. Save the canonical request body without shell expansion',
    `cat <<'${eof}' > request.json`,
    json,
    eof,
    '',
    `# 2. ${isWorld ? 'Create a bounded world session (deferred start — save OPENGEN_REQUEST_ID)' : 'Submit when ready (billable — save OPENGEN_REQUEST_ID for retries)'}`,
    `curl -sS "\${OPENGEN_API_URL}${endpointPath}" \\`,
    '  -H "Authorization: Bearer ${OPENGEN_API_KEY:?Set OPENGEN_API_KEY privately}" \\',
    '  -H "Idempotency-Key: ${OPENGEN_REQUEST_ID:?Set and save a unique ID}" \\',
    "  -H 'Content-Type: application/json' \\",
    '  --data-binary @request.json',
    '',
    `# 3. Inspect the returned ${resourceLabel} ID`,
    `curl -sS "\${OPENGEN_API_URL}${endpointPath}/\${${idVar}:?Set the returned ${resourceLabel} ID}" \\`,
    '  -H "Authorization: Bearer ${OPENGEN_API_KEY:?Set OPENGEN_API_KEY privately}"',
  ].join('\n');
}

export function buildJavaScriptSnippet(gatewayOrigin: string, request: GenerateInput): string {
  const origin = trimTrailingSlash(gatewayOrigin);
  const payload = JSON.stringify(request, null, 2);
  const isWorld = request.operation === 'world-session';
  const endpointPath = isWorld ? '/v1/world-sessions' : '/v1/generations';
  return [
    `const apiUrl = (process.env.OPENGEN_API_URL ?? ${JSON.stringify(origin)}).replace(/\\/+$/, '');`,
    'const apiKey = process.env.OPENGEN_API_KEY;',
    "if (!apiKey) throw new Error('Set OPENGEN_API_KEY privately.');",
    '',
    `const request = ${payload};`,
    '',
    '// Submit when ready (billable — generate and persist OPENGEN_REQUEST_ID before running)',
    'const idempotencyKey = process.env.OPENGEN_REQUEST_ID?.trim();',
    "if (!idempotencyKey) throw new Error('Set and save a unique OPENGEN_REQUEST_ID before submitting.');",
    `const response = await fetch(\`\${apiUrl}${endpointPath}\`, {`,
    "  method: 'POST',",
    '  headers: {',
    '    Authorization: `Bearer ${apiKey}`,',
    "    'Content-Type': 'application/json',",
    "    'Idempotency-Key': idempotencyKey,",
    '  },',
    '  body: JSON.stringify(request),',
    '});',
    'if (!response.ok) throw new Error(`Submit failed: ${response.status}`);',
    'const result = await response.json();',
    isWorld
      ? "console.log('World session:', result.id, result.status, result.playgroundUrl);"
      : "console.log('Job:', result.id, result.status);",
  ].join('\n');
}

export function buildPythonSnippet(
  gatewayOrigin: string,
  request: GenerateInput,
  client: PythonClient = 'urllib',
): string {
  const origin = trimTrailingSlash(gatewayOrigin);
  const payload = toPythonLiteral(request);
  const isWorld = request.operation === 'world-session';
  const endpointPath = isWorld ? '/v1/world-sessions' : '/v1/generations';
  const printLine = isWorld
    ? 'print("World session:", result["id"], result["status"], result.get("playgroundUrl"))'
    : 'print("Job:", result["id"], result["status"])';
  if (client === 'httpx') {
    return [
      'import os',
      'import httpx',
      '',
      `api_url = os.environ.get("OPENGEN_API_URL", ${JSON.stringify(origin)}).rstrip("/")`,
      'api_key = os.environ["OPENGEN_API_KEY"]',
      'headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}',
      '',
      `payload = ${payload}`,
      '',
      'with httpx.Client(timeout=60.0) as client:',
      '    # Submit when ready (billable — generate and persist OPENGEN_REQUEST_ID before running)',
      '    idempotency_key = os.environ.get("OPENGEN_REQUEST_ID", "").strip()',
      '    if not idempotency_key:',
      '        raise SystemExit("Set and save a unique OPENGEN_REQUEST_ID before submitting.")',
      '    res = client.post(',
      `        f"{api_url}${endpointPath}",`,
      '        headers={**headers, "Idempotency-Key": idempotency_key},',
      '        json=payload,',
      '    )',
      '    res.raise_for_status()',
      '    result = res.json()',
      `    ${printLine}`,
    ].join('\n');
  }
  return [
    'import json',
    'import os',
    'import urllib.request',
    '',
    `api_url = os.environ.get("OPENGEN_API_URL", ${JSON.stringify(origin)}).rstrip("/")`,
    'api_key = os.environ["OPENGEN_API_KEY"]',
    '',
    `payload = ${payload}`,
    'body = json.dumps(payload).encode("utf-8")',
    '',
    '# Submit when ready (billable — generate and persist OPENGEN_REQUEST_ID before running)',
    'idempotency_key = os.environ.get("OPENGEN_REQUEST_ID", "").strip()',
    'if not idempotency_key:',
    '    raise SystemExit("Set and save a unique OPENGEN_REQUEST_ID before submitting.")',
    'req = urllib.request.Request(',
    `    f"{api_url}${endpointPath}",`,
    '    data=body,',
    '    method="POST",',
    '    headers={',
    '        "Authorization": f"Bearer {api_key}",',
    '        "Content-Type": "application/json",',
    '        "Idempotency-Key": idempotency_key,',
    '    },',
    ')',
    'with urllib.request.urlopen(req, timeout=60) as response:',
    '    result = json.loads(response.read().decode("utf-8"))',
    `    ${printLine}`,
  ].join('\n');
}

export function buildMcpSnippet(gatewayOrigin: string, request: GenerateInput): string {
  const origin = trimTrailingSlash(gatewayOrigin);
  if (request.operation === 'world-session') {
    return JSON.stringify(
      {
        mcpEndpoint: `${origin}/mcp`,
        steps: [
          {
            tool: 'world_session_create',
            arguments: {
              idempotencyKey: '<save-unique-request-id>',
              modelId: request.modelId,
              input: request.input,
              ...(request.routeId ? { routeId: request.routeId } : {}),
              ...(request.maxCostMicros !== undefined
                ? { maxCostMicros: request.maxCostMicros }
                : {}),
            },
          },
        ],
      },
      null,
      2,
    );
  }
  return JSON.stringify(
    {
      mcpEndpoint: `${origin}/mcp`,
      steps: [
        {
          tool: 'call',
          arguments: {
            operationId: 'media.generate',
            idempotencyKey: '<save-unique-request-id>',
            input: request,
          },
        },
      ],
    },
    null,
    2,
  );
}

export function buildAgentBrief(gatewayOrigin: string, request: GenerateInput): string {
  const origin = trimTrailingSlash(gatewayOrigin);
  const requestJson = JSON.stringify(request, null, 2);
  if (request.operation === 'world-session') {
    return `Read ${origin}/llms.txt and connect to ${origin}/mcp using my authorized OpenGen workspace. Inspect the world model schema, session limits, and published per-second route pricing for this request. Show me the provider, endpoint region, maximum credit hold, and billing source, and ask before calling world_session_create. Return the session ID and playgroundUrl so I can connect interactively in my browser, and call world_session_end when finished.\n\n${requestJson}`;
  }
  return `Read ${origin}/llms.txt and connect to ${origin}/mcp using my authorized OpenGen workspace. Inspect the model schema and published route pricing for this request. Show me the provider, endpoint region, billing source and spend cap, and ask before submitting a billable generation. Keep the returned job ID and poll it; never blindly replace an unresolved submission.\n\n${requestJson}`;
}

// The visible copy button owns clipboard feedback and fallback behavior.
// Selecting part of a snippet should never replace the clipboard.
function Snippet({ text, wrap = false }: { text: string; wrap?: boolean }) {
  const copy = (element: HTMLElement) =>
    element.parentElement?.querySelector<HTMLButtonElement>('button.copy-button')?.click();
  return (
    <pre
      role="button"
      aria-label="Copy code block"
      tabIndex={0}
      title="Click to copy or drag to select text"
      className={wrap ? styles.codePreWrap : undefined}
      onClick={(event) => {
        if (!window.getSelection()?.toString()) copy(event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          copy(event.currentTarget);
        }
      }}
    >
      <code>{text}</code>
    </pre>
  );
}

export function PlaygroundCodeTabs({
  gatewayOrigin,
  buildRequest,
  onBackToPlayground,
}: {
  gatewayOrigin: string;
  buildRequest: () => GenerateInput;
  onBackToPlayground?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<CodeTabId>('curl');
  const [pythonClient, setPythonClient] = useState<PythonClient>('urllib');
  const baseId = useId();
  const origin = trimTrailingSlash(gatewayOrigin);

  let request: GenerateInput | null = null;
  let requestError = '';
  try {
    request = buildRequest();
  } catch (cause) {
    requestError = cause instanceof Error ? cause.message : 'Complete your inputs in Playground.';
  }

  let code = '';
  if (request) {
    if (activeTab === 'curl') code = buildCurlSnippet(gatewayOrigin, request);
    else if (activeTab === 'javascript') code = buildJavaScriptSnippet(gatewayOrigin, request);
    else if (activeTab === 'python')
      code = buildPythonSnippet(gatewayOrigin, request, pythonClient);
    else if (activeTab === 'mcp') code = buildMcpSnippet(gatewayOrigin, request);
    else code = JSON.stringify(request, null, 2);
  }

  const agentBrief = request ? buildAgentBrief(gatewayOrigin, request) : '';

  const copyLabel =
    activeTab === 'curl'
      ? 'Copy cURL'
      : activeTab === 'javascript'
        ? 'Copy JavaScript'
        : activeTab === 'python'
          ? `Copy Python (${pythonClient})`
          : activeTab === 'mcp'
            ? 'Copy MCP JSON'
            : 'Copy request JSON';

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex]!;
    setActiveTab(nextTab.id);
    document.getElementById(`${baseId}-tab-${nextTab.id}`)?.focus();
  }

  return (
    <section
      className={styles.codeTabs}
      aria-label="API and agent instructions"
      data-testid="playground-code-tabs"
    >
      <div className={styles.codeTabsHeader}>
        <div>
          <span className="eyebrow">RAW HTTP &amp; MCP · NO SDK REQUIRED</span>
          <h2>Run this exact request from code or an agent</h2>
        </div>
        <div className={styles.codeHeaderLinks}>
          <a className="text-link" href="/app/keys">
            Create API key ↗
          </a>
          <a className="text-link" href="/docs/clients">
            Agent guides ↗
          </a>
          <a className="text-link" href="/docs/generations">
            API docs ↗
          </a>
        </div>
      </div>
      <div className={styles.codeTabList} role="tablist" aria-label="Code language">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={`${baseId}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`${baseId}-panel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id={`${baseId}-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeTab}`}
        className={styles.codeTabPanel}
      >
        {activeTab === 'mcp' && (
          <div className={styles.mcpEndpointRow}>
            <div>
              <span className={styles.mcpEndpointLabel}>MCP endpoint</span>
              <code>{origin}/mcp</code>
            </div>
            <CopyButton text={`${origin}/mcp`} label="Copy MCP address" />
          </div>
        )}
        {activeTab === 'python' && (
          <div className={styles.codeSubBar} role="group" aria-label="Python HTTP client">
            <span>HTTP client:</span>
            {(['urllib', 'httpx'] as const).map((client) => (
              <button
                key={client}
                type="button"
                aria-pressed={pythonClient === client}
                onClick={() => setPythonClient(client)}
              >
                {client === 'urllib' ? 'urllib (stdlib)' : 'httpx'}
              </button>
            ))}
          </div>
        )}
        {requestError ? (
          <div className={styles.codePlaceholderBox}>
            <p className={styles.codePlaceholder}>
              {requestError} Complete your inputs in Playground to generate live raw-HTTP and MCP
              snippets.
            </p>
            {onBackToPlayground && (
              <button type="button" className="button button-outline" onClick={onBackToPlayground}>
                Back to Playground
              </button>
            )}
          </div>
        ) : activeTab === 'mcp' ? (
          <div className={styles.mcpGrid}>
            <div className={styles.codeBox}>
              <div className={styles.codeBoxBar}>
                <span>Agent brief · paste into Codex, Claude, Cursor or Muse</span>
                <CopyButton text={agentBrief} label="Copy agent brief" />
              </div>
              <Snippet text={agentBrief} wrap />
            </div>
            <div className={styles.codeBox}>
              <div className={styles.codeBoxBar}>
                <span>
                  {request?.operation === 'world-session'
                    ? 'MCP Streamable HTTP · world_session_create'
                    : 'MCP Streamable HTTP · call (media.generate)'}
                </span>
                <CopyButton text={code} label={copyLabel} />
              </div>
              <Snippet text={code} />
            </div>
          </div>
        ) : (
          <div className={styles.codeBox}>
            <div className={styles.codeBoxBar}>
              <span>
                {activeTab === 'json'
                  ? 'Canonical request body shared across Playground, REST, CLI and MCP'
                  : 'Uses OPENGEN_API_URL, OPENGEN_API_KEY, and saved OPENGEN_REQUEST_ID'}
              </span>
              <CopyButton text={code} label={copyLabel} />
            </div>
            <Snippet text={code} />
          </div>
        )}
      </div>
    </section>
  );
}
