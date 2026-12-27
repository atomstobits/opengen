import { getDocBySlug } from '@media-router/docs';
import { seriesPriceModels } from '../home-price-data';
import { cheapest } from '../series-estimates';
import { CodeSample } from './code-sample';
import { CodeTabs } from './code-tabs';
import { MCP_TOOLS } from './docs-search-index';
import { languages, estimateExample } from './estimate-example';
import { apiTools } from './tool-links';
import { buildBaselineEndpoints } from './api/baseline';
import { McpDirectory } from './mcp-directory';
import { renderInlineMarkdown } from './markdown-article';
import styles from './resources.module.css';
import tools from './mcp-directory.module.css';

function defaultQuote() {
  const [model] = seriesPriceModels(['openai/gpt-image-2.5-flare']);
  return model && cheapest(model);
}

export function EstimateCall({ origin }: { origin: string }) {
  const quote = defaultQuote();
  if (!quote) return null;
  const example = estimateExample(origin, quote, true, 'cURL');
  return (
    <section className={styles.resource} aria-label="Public estimate example">
      <div className={styles.line}>
        <h2 className={styles.toolName}>POST /v1/pricing/estimate</h2>
        <span className={styles.badge}>Public · No key</span>
      </div>
      <p>
        Estimate one image from a published rate. This request does not reserve credit or generate
        media.
      </p>
      <CodeTabs
        ariaLabel="Free estimate example"
        tabs={languages.map((label, i) => ({
          label,
          language: ['bash', 'ts', 'python'][i]!,
          code: estimateExample(origin, quote, true, label).code,
        }))}
      />
      <details>
        <summary>Example response · selected fields</summary>
        <CodeSample title="Example response" code={example.result} />
        <p>
          Check route eligibility and notices in the full response. The recommended cap is a
          spending limit, separate from the estimated cost.
        </p>
      </details>
      <div className={styles.line}>
        <a href="/docs/mcp#estimate_cost">MCP · estimate_cost →</a>
        <a href="/docs/pricing-and-analytics">Compare prices →</a>
      </div>
    </section>
  );
}

const tasks: Record<string, string> = {
  find_models: 'Find models',
  get_model: 'Inspect a model',
  estimate_cost: 'Estimate a request',
  search_docs: 'Search documentation',
  balance: 'Check workspace credit',
  analytics: 'Review usage and spend',
  job_get: 'Get a job or recover it',
  job_preview: 'Preview an output',
  jobs_list: 'Browse recent jobs',
  assets_list: 'Find uploaded files',
  media_task_get: 'Check a media task',
  generate: 'Start a generation',
  job_cancel: 'Cancel a job',
  purge_job_outputs: 'Purge job outputs',
  upload_asset: 'Upload a file',
  upload_attachment: 'Save a chat attachment',
  delete_asset: 'Delete a file',
  inspect_video: 'Inspect a video',
  prepare_video_clip: 'Prepare a clip',
  render_composition: 'Assemble a video',
  diff_video: 'Compare two videos',
  check_blender_script: 'Check a Blender script',
};

export function McpReference({ origin }: { origin: string }) {
  const quote = defaultQuote();
  const example = quote && estimateExample(origin, quote, true, 'cURL');
  const base = origin.replace(/\/$/, '');
  const examples: Record<string, string | undefined> = {
    find_models: `Use ${base}/mcp/readonly to call find_models with {"operation":"text-to-video"}. List the exact model IDs and names.`,
    get_model: `Use ${base}/mcp/readonly to call get_model with {"id":"bytedance/seedance-2.5","operation":"text-to-video"}. Show supported resolutions and provider prices.`,
    estimate_cost: example?.prompt,
    search_docs: `Use ${base}/mcp/readonly to call search_docs with {"query":"429","limit":2}. Summarize the recovery steps.`,
  };
  // Keep argument names and scope in sync with the published Markdown and agent corpus.
  const rows = getDocBySlug('mcp')!.blocks.flatMap((b) =>
    b.type === 'table' && b.headers[0] === 'Tool' ? b.rows : [],
  );
  const endpoints = buildBaselineEndpoints();
  const entries = MCP_TOOLS.map((t) => {
    const row = rows.find((r) => r[0] === '`' + t.name + '`');
    const args = row?.[2] ?? '';
    const simpleArgs = /^`\w+\??`(, `\w+\??`)*$/.test(args);
    const task = tasks[t.name] ?? t.name;
    const examplePrompt = examples[t.name];
    const access = t.access.includes('Public')
      ? 'Public'
      : t.access.includes('Read-Only')
        ? 'Read'
        : t.access.includes('Destructive')
          ? 'Destructive'
          : t.name === 'generate'
            ? 'Billable'
            : 'Write';
    const links = endpoints.filter((ep) => ep.operationId && apiTools[ep.operationId] === t.name);
    return {
      name: t.name,
      task,
      access,
      keywords: [
        t.name,
        task,
        access,
        args,
        t.summary,
        ...t.keywords,
        ...links.map((ep) => ep.path),
      ]
        .join(' ')
        .toLowerCase(),
      content: (
        <>
          <div className={tools.scope}>
            <span className={tools.badge} data-access={access}>
              {access}
            </span>
            {access === 'Public' ? (
              <>
                No sign-in · <code>/mcp/readonly</code>
              </>
            ) : (
              <>
                Workspace · <code>{access === 'Read' ? 'read' : 'generate'}</code> scope
              </>
            )}
          </div>
          <p>{t.summary}</p>
          <h3>Arguments</h3>
          <div className={tools.args}>
            {args === '`{}`'
              ? 'No arguments required.'
              : renderInlineMarkdown(simpleArgs ? args.replaceAll(', ', ' ') : args, origin)}
          </div>
          {args.includes('?') && <small>Fields marked ? are optional.</small>}

          {examplePrompt && (
            <CodeSample title="MCP prompt" code={examplePrompt} copyLabel="Copy MCP prompt" />
          )}
          {t.name === 'estimate_cost' && example && (
            <details>
              <summary>Example response · selected fields</summary>
              <CodeSample title="Example response" code={example.result} />
            </details>
          )}
          {t.name === 'generate' ? (
            <a className={tools.start} href="/docs/quickstart#compare">
              Build a generation request →
            </a>
          ) : (
            access !== 'Public' && (
              <a className={tools.start} href="/docs/clients">
                Connect an agent →
              </a>
            )
          )}
          {links.length > 0 && (
            <>
              <h3>Related API endpoints</h3>
              <div className={tools.endpoints}>
                {links.map((ep) => (
                  <a key={ep.id} href={'/docs/api#' + ep.operationId}>
                    <b>{ep.method}</b>
                    <code>{ep.path}</code>
                    <span aria-hidden="true">→</span>
                  </a>
                ))}
              </div>
            </>
          )}
        </>
      ),
    };
  });
  return <McpDirectory entries={entries} />;
}
