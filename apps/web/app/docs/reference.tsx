import { ToolDetails } from './disclosures';
import { seriesPriceModels } from '../home-price-data';
import { cheapest } from '../series-estimates';
import { McpIcon } from '../brand-icons';
import { CodeSample } from './code-sample';
import { CodeTabs } from './code-tabs';
import { MCP_TOOLS } from './docs-search-index';
import { languages, estimateExample } from './estimate-example';
import { apiTools } from './tool-links';
import styles from './resources.module.css';

export function EstimateCall({ origin, mcp = false }: { origin: string; mcp?: boolean }) {
  const [model] = seriesPriceModels(['openai/gpt-image-2']);
  const quote = model && cheapest(model);
  if (!quote) return null;
  const example = estimateExample(origin, quote, true, 'cURL');
  return (
    <section className={styles.resource} aria-label="Public estimate example">
      <div className={styles.line}>
        <h2 className={styles.toolName}>
          {mcp ? (
            <>
              <McpIcon />
              estimate_cost
            </>
          ) : (
            'POST /v1/pricing/estimate'
          )}
        </h2>
        <span className={styles.badge}>Public · No key</span>
      </div>
      <p>
        Estimate one image from a published rate. This request does not reserve credit or generate
        media.
      </p>
      {mcp ? (
        <CodeSample code={example.prompt} title="MCP prompt" />
      ) : (
        <CodeTabs
          ariaLabel="Free estimate example"
          tabs={languages.map((label, i) => ({
            label,
            language: ['bash', 'ts', 'python'][i]!,
            code: estimateExample(origin, quote, true, label).code,
          }))}
        />
      )}
      <details>
        <summary>Example response · selected fields</summary>
        <CodeSample title="Example response" code={example.result} />
        <p>
          Check route eligibility and notices in the full response. The recommended cap is a
          spending limit, separate from the estimated cost.
        </p>
      </details>
      <div className={styles.line}>
        <a href={mcp ? '/docs/api#pricing.estimate' : '/docs/mcp#estimate_cost'}>
          {mcp ? 'API · pricing.estimate' : 'MCP · estimate_cost'} →
        </a>
        <a href="/docs/pricing-and-analytics">Compare prices →</a>
      </div>
    </section>
  );
}

export function McpReference({ origin }: { origin: string }) {
  return (
    <>
      <EstimateCall origin={origin} mcp />
      <section className={styles.tools} aria-label="Tool directory">
        <h2>All MCP tools</h2>
        {MCP_TOOLS.map((t) => {
          const endpoints = Object.entries(apiTools).filter(([, value]) => value === t.name);
          return (
            <ToolDetails name={t.name} key={t.name}>
              <summary>
                {t.name}
                <small>{t.access.replace('MCP Tool · ', '')}</small>
              </summary>
              <p>{t.summary}</p>
              <div className={styles.line}>
                {endpoints.map(([id]) => (
                  <a href={'/docs/api#' + id} key={id}>
                    API · {id} →
                  </a>
                ))}
                <a href="#complete-mcp-tool-reference-16-tools">Tool arguments ↓</a>
              </div>
            </ToolDetails>
          );
        })}
      </section>
    </>
  );
}
