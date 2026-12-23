import { describe, expect, it } from 'vitest';
import { DOC_PAGES, searchDocPages } from '@media-router/docs';

/** The pages search_docs returns with its default settings, best first. */
const ask = (query: string) =>
  searchDocPages({ query, limit: 3, fullContent: false, publicOrigin: 'https://opengen.dev' }).docs;
const pages = (query: string) =>
  ask(query).map((doc) => new URL(doc.url).pathname.replace('/docs/', ''));

const AUTH = 'authentication';
const PRICING = 'pricing-and-analytics';

/** What people ask, and the page that answers it. A list means any of them may come first. */
const QUESTIONS: Array<[question: string, first: string | string[]]> = [
  ['What is OpenGen?', 'quickstart'],
  ['How do I get an API key?', AUTH],
  ['where do I find my API key', AUTH],
  ['how do I log in', [AUTH, 'quickstart']],
  ['How do I sign up?', 'quickstart'],
  ['how do I start', 'quickstart'],
  ['free images', 'quickstart'],
  ['Do you have a free trial?', 'quickstart'],
  ['How do I add credit?', PRICING],
  ['how do I pay', PRICING],
  ['How do I top up my balance?', PRICING],
  ['how much does it cost', PRICING],
  ['What does an image cost?', [PRICING, 'guides/text-to-image']],
  ['Is there a subscription?', [PRICING, 'faq']],
  ['How much have I spent?', PRICING],
  ['Can I set a spending limit?', PRICING],
  ['How do I make a video?', 'guides/text-to-video'],
  ['How do I generate an image?', 'guides/text-to-image'],
  ['How do I turn a photo into a video?', 'guides/image-to-video'],
  ['How do I remove the background from a picture?', 'guides/background-remove'],
  ['Can you make an image bigger?', 'guides/image-upscale'],
  ['How do I extend a video?', 'guides/video-extend'],
  ['How do I translate a video into Spanish?', 'guides/video-translation'],
  ['How do I make music?', 'guides/text-to-audio'],
  ['Can I clone my voice?', 'guides/voice-cloning'],
  ['Which models are supported?', 'models-and-catalog'],
  ['Can I use it with Claude?', 'mcp'],
  ['How do I connect ChatGPT?', 'mcp'],
  ['How do I upload a file?', 'assets'],
  ['Can I delete my files?', 'assets'],
  ['How do I cancel a job?', 'generations'],
  ['How do I get notified when a job is done?', 'webhooks'],
  ['My request timed out', 'errors'],
  ['What do the error codes mean?', 'errors'],
  ['Can I get a refund?', 'faq'],
  ['How is this different from fal.ai?', 'faq'],
  ['Are my images private?', ['faq', 'regional-routing']],
  ['Where is my data stored?', 'regional-routing'],
  ['Can I run it on my own server?', 'guides/self-hosting'],
  ['Is it open source?', ['guides/self-hosting', 'faq']],
  ['python example', 'quickstart'],
  ['curl example', 'quickstart'],
  ['install the CLI', 'quickstart'],
  ['compare prices', PRICING],
  ['how long are my videos kept', 'generations'],
  ['make a song', 'guides/text-to-audio'],
  ['avoid paying twice', 'errors'],
  ['can I retry safely', 'errors'],
  ['what payment methods do you accept', PRICING],
  ['trim a video', 'media-processing'],
  ['join two videos together', 'media-processing'],
  ['cut out a person from a photo', 'guides/background-remove'],
  ['make a video longer', 'guides/video-extend'],
  ['typescript client', 'faq'],
  ['is there a public gallery', 'faq'],
  ['can other people see what I make', 'faq'],
];

/** Exact names people and assistants paste. These pages came first before the ranking changed. */
const EXACT_TERMS: Array<[term: string, first: string]> = [
  ['search_docs', 'mcp'],
  ['find_models', 'mcp'],
  ['estimate_cost', PRICING],
  ['upload_asset', 'assets'],
  ['render_composition', 'media-processing'],
  ['inspect_video', 'media-processing'],
  ['submission-unknown', 'errors'],
  ['budget_exceeded', 'errors'],
  ['idempotency_conflict', 'errors'],
  ['insufficient_balance', 'errors'],
  ['insufficient_scope', AUTH],
  ['rate limit', 'errors'],
  ['retry-after', 'errors'],
  ['Idempotency-Key', 'quickstart'],
  ['webhook signature', 'webhooks'],
  ['ed25519', 'webhooks'],
  ['jwks', 'webhooks'],
  ['webhookUrl', 'webhooks'],
  ['previousJobId', 'guides/video-extend'],
  ['privacyDisclosure', 'regional-routing'],
  ['assetKey', 'assets'],
  ['Prefer: wait', 'generations'],
  ['PKCE', AUTH],
  ['rfc 9728', AUTH],
  ['og_sk_', AUTH],
  ['api key', AUTH],
  ['oauth mcp', 'mcp'],
  ['docker compose', 'guides/self-hosting'],
  ['MR_API_TOKEN', 'guides/self-hosting'],
  ['image-edit', 'guides/image-edit'],
  ['text-to-video', 'guides/text-to-video'],
  ['image-upscale', 'guides/image-upscale'],
  ['voice-cloning', 'guides/voice-cloning'],
  ['kling/kling-image-4.0', 'models-and-catalog'],
];

describe('docs search', () => {
  it.each(QUESTIONS)('answers "%s" with the right page first', (question, first) => {
    expect([first].flat()).toContain(pages(question)[0]);
  });

  it.each(EXACT_TERMS)('still finds the exact term %s', (term, first) => {
    expect(pages(term)[0]).toBe(first);
  });

  it('quotes the part of the page that answers the question', () => {
    expect(ask('How do I get an API key?')[0]!.content).toContain('/app/keys');
    expect(ask('How do I add credit?')[0]!.content).toContain('/billing');
    expect(ask('how do I pay')[0]!.content).toContain('/billing');
    expect(ask('free images')[0]!.content).toContain('kling/kling-image-4.0');
  });

  it('ignores filler words, and answers nothing rather than guess from them', () => {
    expect(pages('API key')).toEqual(pages('How do I get the API key?'));
    expect(pages('zxqv')).toEqual([]);
    expect(pages('how do I zxqv')).toEqual([]);
  });

  it('matches whole words, singular or plural', () => {
    expect(pages('webhooks')).toEqual(pages('webhook'));
    // "art" is part of "start" and "chart", which no page about art explains.
    expect(pages('art')).toEqual([]);
  });

  /** Whether a search finds a page that has nothing but this title. */
  const found = (query: string, title: string) =>
    searchDocPages({
      query,
      publicOrigin: 'https://opengen.dev',
      pages: [
        {
          ...DOC_PAGES[0]!,
          frontmatter: {
            ...DOC_PAGES[0]!.frontmatter,
            slug: 'x1',
            path: '/docs/x1',
            h1: title,
            title,
            summary: '',
            agentPrompt: '',
            keywords: [],
          },
          headings: [],
          bodyMarkdown: '',
        },
      ],
    }).docs.length === 1;

  it.each([
    ['status', 'statuses'],
    ['address', 'addresses'],
    ['movie', 'movies'],
    ['query', 'queries'],
    ['image', 'images'],
    ['box', 'boxes'],
    ['api', 'apis'],
  ])('takes %s and %s as one word', (one, many) => {
    expect([found(one, one), found(one, many), found(many, one), found(many, many)]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it('keeps words apart that only look like a plural of each other', () => {
    expect(found('status', 'Statues')).toBe(false);
    expect(found('statuses', 'Statues')).toBe(false);
    expect(found('uses', 'Us')).toBe(false);
  });
});
