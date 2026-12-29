import {
  catalog,
  listedModels,
  listedSeries,
  modelProviders,
  previewModelSeries,
} from '@media-router/catalog';
import { agentEntry, skillCatalog } from '@media-router/contracts';
import { listDocsBySection, renderWhenToUseOpenGenMarkdown } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import { mcpTools } from '../.well-known/discovery';
import { CLI_NPM_PACKAGE_URL } from '../agentic-markdown';
import { discoveryCacheHeaders } from '../discovery-cache';
import { agentClients } from '../docs/clients/clients';
import { seriesLifecycleLabel } from '../model-groups';
import { canonicalUrl, siteOrigin } from '../seo';

export const dynamic = 'force-dynamic';

export function GET() {
  const origin = siteOrigin();
  const gettingStarted = listDocsBySection('getting-started');
  const concepts = listDocsBySection('concepts');
  const guides = listDocsBySection('guides');
  const reference = listDocsBySection('reference');
  const compiledDocs = [...gettingStarted, ...concepts, ...reference];

  const keyDocLinks =
    compiledDocs.length > 0
      ? compiledDocs
          .map(
            (page) =>
              `- [${page.frontmatter.h1}](${canonicalUrl(`${page.frontmatter.path}.md`)}) — ${page.frontmatter.summary}`,
          )
          .join('\n')
      : [
          `- [Quickstart](${canonicalUrl('/docs/quickstart.md')})`,
          `- [Authentication](${canonicalUrl('/docs/authentication.md')})`,
          `- [MCP Integration](${canonicalUrl('/docs/mcp.md')})`,
          `- [Models & Catalog](${canonicalUrl('/docs/models-and-catalog.md')})`,
          `- [Regional Routing](${canonicalUrl('/docs/regional-routing.md')})`,
          `- [Generations](${canonicalUrl('/docs/generations.md')})`,
          `- [Private Assets](${canonicalUrl('/docs/assets.md')})`,
          `- [Ed25519 Webhooks](${canonicalUrl('/docs/webhooks.md')})`,
          `- [Pricing & Analytics](${canonicalUrl('/docs/pricing-and-analytics.md')})`,
          `- [Errors & Recovery](${canonicalUrl('/docs/errors.md')})`,
          `- [Versioning & Rate Limits](${canonicalUrl('/docs/versioning.md')})`,
          `- [FAQ](${canonicalUrl('/docs/faq.md')})`,
        ].join('\n');

  const guideLinks =
    guides.length > 0
      ? guides
          .map(
            (page) =>
              `- [${page.frontmatter.h1}](${canonicalUrl(`${page.frontmatter.path}.md`)}) ([HTML](${canonicalUrl(page.frontmatter.path)}))`,
          )
          .join('\n')
      : `- [Image-to-video walkthrough](${canonicalUrl('/docs/guides/image-to-video')}) ([Markdown](${canonicalUrl('/docs/guides/image-to-video.md')}))`;

  const pricingLine = webEdition.features.pricingPage
    ? `- [Pricing](${canonicalUrl('/pricing')}) ([Markdown](${canonicalUrl('/pricing.md')}))\n`
    : '';
  const billingLine = webEdition.features.billing
    ? `- [Billing and workspace credit](${canonicalUrl('/billing')})\n`
    : '';
  const extraCoreLines = (webEdition.extraLlmsCoreLinks?.(origin) ?? [])
    .map((item) => `- [${item.label}](${item.url})${item.note ? ` (${item.note})` : ''}\n`)
    .join('');
  const extraLlmsBlocks = (webEdition.extraLlmsSections ?? [])
    .filter((section) => section.links.length > 0)
    .map((section) => {
      const items = section.links
        .map((link) => {
          const href = link.href.startsWith('http')
            ? link.href
            : `${origin.replace(/\/$/, '')}${link.href.startsWith('/') ? link.href : `/${link.href}`}`;
          return `- [${link.label}](${href})${link.description ? ` — ${link.description}` : ''}`;
        })
        .join('\n');
      return `\n## ${section.title}\n\n${items}\n`;
    })
    .join('');

  const text = `# OpenGen

> Open-source, purely pay-as-you-go API and MCP gateway for image, video, and audio models (Seedance, GPT Image, Nano Banana, MiniMax, Gemini, Kling, Wan, Muse Video, Seedream, FLUX, ElevenLabs, and more) — no subscription, 0% markup on direct routes. Compare official providers (BytePlus, Google Gemini, OpenAI, Black Forest Labs / BFL, Alibaba Cloud, MiniMax, Kling AI, xAI, ElevenLabs, Meta) and multi-model aggregators (fal, Replicate, Runway, Pika, Atlas Cloud) on source-linked published pricing and observed latency and reliability (keeping unknown rates and unmeasured metrics explicit). Every docs, client, model catalog, provider${webEdition.features.pricingPage ? ', pricing,' : ','} and model series page also serves clean Markdown via \`.md\` URLs or \`Accept: text/markdown\`.

${renderWhenToUseOpenGenMarkdown(origin)}

## Start here

- [Connect an agent and verify pricing without spending](${canonicalUrl('/setup.md')})
- [Documentation Markdown index (docs/llms.txt)](${canonicalUrl('/docs/llms.txt')})
- [Full single-file documentation corpus (llms-full.txt)](${canonicalUrl('/llms-full.txt')})
- [Installable OpenGen skill (skill.md)](${canonicalUrl('/skill.md')})
${skillCatalog
  .filter((item) => item.slug !== 'opengen')
  .map(
    (item) =>
      `- [Workflow skill: ${item.name}](${canonicalUrl(`/skills/${item.slug}/SKILL.md`)}) — ${item.description}`,
  )
  .join('\n')}
- [Documentation hub](${canonicalUrl('/docs')}) ([Markdown](${canonicalUrl('/docs.md')}))
- [Image-to-video walkthrough](${canonicalUrl('/docs/guides/image-to-video')}) ([Markdown](${canonicalUrl('/docs/guides/image-to-video.md')}))
- [Agent setup and client support evidence](${canonicalUrl('/docs/clients')}) ([Markdown](${canonicalUrl('/docs/clients.md')}))
- [OpenGen CLI on npm](${CLI_NPM_PACKAGE_URL}) (\`@opengen-dev/cli@0.1.6\`)

${agentEntry(origin)}
## Core links

- [Home](${canonicalUrl('/')}) ([Markdown](${canonicalUrl('/index.md')}), supports \`Accept: text/markdown\`)
- [Model catalog](${canonicalUrl('/models')}) ([Markdown](${canonicalUrl('/models.md')}))
- [Curated examples & prompts](${canonicalUrl('/examples')}) ([Markdown](${canonicalUrl('/examples.md')})) — first-party curated video, image, and audio prompt examples with exact settings
- [Playground](${canonicalUrl('/playground')}) (Model Playground — single-model browser execution)
- [MCP Skills Playground](${canonicalUrl('/skills')}) ([Markdown](${canonicalUrl('/skills.md')})) — MCP-only playground for multi-step agent skills like [Reverse Video](${canonicalUrl('/skills/reverse-video')}) ([Markdown](${canonicalUrl('/skills/reverse-video.md')})) and [Blender Video](${canonicalUrl('/skills/blender-video')}) ([Markdown](${canonicalUrl('/skills/blender-video.md')}))
- [Model providers](${canonicalUrl('/providers')}) ([Markdown](${canonicalUrl('/providers.md')}))
- [Documentation hub](${canonicalUrl('/docs')}) ([Markdown](${canonicalUrl('/docs.md')}))
- [Interactive API explorer](${canonicalUrl('/docs/api')}) ([Markdown](${canonicalUrl('/docs/api.md')}))
- [OpenAPI 3.1 specification](${canonicalUrl('/openapi.json')})
- [API versioning & deprecation policy](${canonicalUrl('/docs/versioning')}) ([Markdown](${canonicalUrl('/docs/versioning.md')})) — \`/v1\` stability, RFC 8594 \`Sunset\` / RFC 9745 \`Deprecation\` headers, caching, CORS, and \`RateLimit\` headers
${pricingLine}${billingLine}${extraCoreLines}- [About OpenGen](${canonicalUrl('/about')}) ([Markdown](${canonicalUrl('/about.md')}))
- [Contact OpenGen](${canonicalUrl('/contact')}) ([Markdown](${canonicalUrl('/contact.md')}))
- [Sign in](${canonicalUrl('/auth/login')}) (self-serve workspace sign-in)
- [Workspace](${canonicalUrl('/app')})
- [API keys](${canonicalUrl('/app/keys')}) (self-serve scoped workspace API keys with spend caps and routing policies)
- [Models API](${canonicalUrl('/v1/models')}) (slim catalog by default; pass \`?expand=schemas\` for full input schemas via [expanded Models API](${canonicalUrl('/v1/models')}?expand=schemas), or inspect one variant via \`GET /v1/models/{provider}/{model}\`)
- [Pricing API](${canonicalUrl('/v1/pricing')}) and stateless [Cost Estimator](${canonicalUrl('/v1/pricing/estimate')}) (batch 1–20: \`POST /v1/pricing/estimate/batch\`)
- [Assets API](${canonicalUrl('/v1/assets')}) (\`POST /v1/assets\`, \`GET /v1/assets\`, \`DELETE /v1/assets?key=\`)
- [Workspace Analytics API](${canonicalUrl('/v1/analytics')}) (\`GET /v1/analytics\` — spend, usage, and latency cohorts; MCP \`analytics\`)
- [Zero-auth Read-Only MCP](${canonicalUrl('/mcp/readonly')}) (try read-only model/pricing discovery with zero login — 4 public tools when unauthenticated: \`find_models\`, \`get_model\`, \`estimate_cost\`, \`search_docs\`; supply \`read\` auth to unlock all 13 read-only tools including \`analytics\`, \`balance\`, \`job_get\`, \`job_preview\`, \`jobs_list\`, \`assets_list\`, \`media_task_get\`, \`world_session_get\`, \`world_session_list\`) or connect [Full MCP](${canonicalUrl('/mcp')}) with OAuth to generate (${mcpTools().length} tools)
- [Sitemap](${canonicalUrl('/sitemap.xml')})
- [Atom feed](${canonicalUrl('/feed.xml')})

## Documentation (.md twins)

${keyDocLinks}

## Guides (.md twins)

${guideLinks}
${extraLlmsBlocks}
## Agent clients

${agentClients
  .map(
    (client) =>
      `- [${client.name} setup](${canonicalUrl(`/docs/clients/${client.slug}`)}) ([Markdown](${canonicalUrl(`/docs/clients/${client.slug}.md`)}))`,
  )
  .join('\n')}

## Providers

${modelProviders
  .map(
    (provider) =>
      `- [${provider.name}](${canonicalUrl(`/${provider.id}`)}) ([Markdown](${canonicalUrl(`/${provider.id}.md`)}))`,
  )
  .join('\n')}

## Model series

${listedSeries()
  .map((series) => {
    const ending = seriesLifecycleLabel(series);
    return `- [${series.name}](${canonicalUrl(`/${series.id}`)}) ([Markdown](${canonicalUrl(`/${series.id}.md`)})): ${ending ? `[${ending}] ` : ''}${series.description}`;
  })
  .join('\n')}
${
  previewModelSeries.length > 0
    ? `\n## Preview models (API coming soon)\n\n${previewModelSeries
        .map(
          (preview) =>
            `- [${preview.name}](${canonicalUrl(`/${preview.id}`)}) ([Markdown](${canonicalUrl(`/${preview.id}.md`)})): [Preview — API coming soon, pricing TBA] ${preview.tagline}`,
        )
        .join('\n')}\n`
    : ''
}
## Evidence and execution

The catalog currently includes ${listedModels().length} exact variants and ${catalog.routes.filter((route) => route.status !== 'retired').length} documented routes. A listing does not mean a route is configured or live-verified. Original model and provider links, license notes and source-check dates are published on the series pages. Unknown prices and measurements remain unknown. Endpoint region, processing scope and data residency are different concepts.

Use the operator's configured gateway for REST or MCP. Discovery is read-only. Paid generation needs authorization, a supported route, an exact model ID, a budget and a stable idempotency key. Retain the job ID and resume it; never blindly resubmit a request whose upstream acceptance is unknown. Provider keys stay on the gateway.
`;
  return new Response(text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      ...discoveryCacheHeaders('static'),
    },
  });
}
