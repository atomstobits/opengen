import type { PublicSignup, WebPromotionBannerSummary } from './edition-contract';

export type PostCopySignupSurface =
  'home_hero' | 'series_connect' | 'docs_prompt' | 'docs_strip' | 'skills_prompt' | 'agent_dialog';

export interface PostCopySignupLabels {
  readonly signup: string;
  readonly generationSignup: string;
  readonly apiKey: string;
}

export interface PostCopySignupInput {
  readonly edition: 'oss' | 'ee';
  readonly authenticated: boolean;
  readonly checkingAuthority: boolean;
  readonly oidcDisabled: boolean;
  readonly surface: PostCopySignupSurface;
  readonly apiKeyHref: string;
  readonly defaultSignupHref: string;
  readonly explicitSignupHref?: string;
  readonly initialSignup?: PublicSignup;
  readonly promotionOffer?: WebPromotionBannerSummary | null;
  readonly labels: PostCopySignupLabels;
}

export interface PostCopySignupState {
  readonly visible: boolean;
  readonly headline: string;
  readonly detail: string;
  readonly ctaLabel: string;
  readonly href: string;
  readonly nofollow: boolean;
  readonly secondaryLabel?: string;
  readonly secondaryHref?: string;
  readonly secondaryNofollow?: boolean;
  readonly offer: WebPromotionBannerSummary | null;
}

function isActiveGenerationOffer(
  banner: WebPromotionBannerSummary | null | undefined,
): banner is WebPromotionBannerSummary & { freeQuotaLimit: number } {
  return Boolean(banner?.requiresSignUp && (banner.freeQuotaLimit ?? 0) > 0);
}

/**
 * Resolves the post-copy signup intercept shown immediately after a signed-out visitor
 * copies a setup prompt, MCP config, CLI/cURL snippet, or skill prompt.
 * Hidden for authenticated users and during auth resolution to prevent flash or layout noise.
 */
export function buildPostCopySignupState(input: PostCopySignupInput): PostCopySignupState {
  if (input.checkingAuthority || input.authenticated) {
    return {
      visible: false,
      headline: '',
      detail: '',
      ctaLabel: '',
      href: '',
      nofollow: false,
      offer: null,
    };
  }

  if (input.edition !== 'ee' || input.oidcDisabled) {
    const href = input.oidcDisabled ? '/app/keys' : input.apiKeyHref;
    return {
      visible: true,
      headline: 'Copied — ready to connect?',
      detail: input.oidcDisabled
        ? 'Open workspace API keys to finish setup on this gateway.'
        : 'Get a free API key or connect MCP on your gateway — no subscription.',
      ctaLabel: input.oidcDisabled ? 'Open API keys' : input.labels.apiKey,
      href,
      nofollow: href.startsWith('/auth/login'),
      offer: null,
    };
  }

  const offer = isActiveGenerationOffer(input.promotionOffer) ? input.promotionOffer : null;
  const href =
    input.explicitSignupHref ??
    offer?.ctaHref ??
    input.initialSignup?.href ??
    input.defaultSignupHref;
  const isSkill = input.surface === 'skills_prompt';
  const isApiSnippet = input.surface === 'series_connect';
  const detail = isSkill
    ? offer
      ? 'Your agent needs OpenGen MCP connected before pasting this prompt. Sign in free (Google, GitHub, or Email — no card) to inspect clips free, connect your MCP agent, and unlock free starter runs.'
      : 'Your agent needs OpenGen MCP connected before pasting this prompt. Sign in free (Google, GitHub, or Email — no card) to inspect clips free and connect your MCP agent in 20s.'
    : isApiSnippet
      ? offer
        ? 'Create your free account (Google 1-click, no card) to get your API key, connect MCP, and run free starter generations in 20s.'
        : 'Create your free account (Google 1-click, no card) to get your API key or connect Claude & ChatGPT web MCP in 20s.'
      : offer
        ? 'Create your free account (Google 1-click, no card) to activate Claude (Mobile & Desktop) or ChatGPT web MCP and claim free starter generations.'
        : 'Create your free account (Google 1-click, no card) to activate Claude (Mobile & Desktop) or ChatGPT web MCP in 20s.';

  return {
    visible: true,
    headline: isSkill
      ? 'Prompt copied — connect OpenGen first'
      : 'Copied — finish setup in 20s',
    detail,
    ctaLabel: offer ? input.labels.generationSignup : input.labels.signup,
    href,
    nofollow: href.startsWith('/auth/login'),
    secondaryLabel: isSkill ? 'Try in Playground' : 'Get free API key',
    secondaryHref: isSkill ? '/playground' : input.apiKeyHref,
    secondaryNofollow: !isSkill && input.apiKeyHref.startsWith('/auth/login'),
    offer,
  };
}
