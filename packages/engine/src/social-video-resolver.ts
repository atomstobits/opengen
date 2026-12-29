import type { QuotaExceededDetails } from '@media-router/contracts';

/**
 * Vendor-neutral contract for resolving public social-platform webpage URLs into
 * direct HTTPS video media URLs before OpenGen's SSRF-safe input downloader ingests
 * them into private workspace storage.
 *
 * OpenGen Core defines only the platform allowlist, types, and error contract; concrete
 * hosted or self-hosted resolvers are injected via `EngineOptions.socialVideoResolver`.
 */

export const SOCIAL_VIDEO_PLATFORMS = ['youtube', 'tiktok', 'instagram', 'x', 'linkedin'] as const;
export type SocialVideoPlatform = (typeof SOCIAL_VIDEO_PLATFORMS)[number];

const SOCIAL_HOST_PLATFORM_MAP: Readonly<Record<string, SocialVideoPlatform>> = {
  'youtube.com': 'youtube',
  'www.youtube.com': 'youtube',
  'm.youtube.com': 'youtube',
  'youtu.be': 'youtube',
  'tiktok.com': 'tiktok',
  'www.tiktok.com': 'tiktok',
  'm.tiktok.com': 'tiktok',
  'vm.tiktok.com': 'tiktok',
  'vt.tiktok.com': 'tiktok',
  'instagram.com': 'instagram',
  'www.instagram.com': 'instagram',
  'x.com': 'x',
  'www.x.com': 'x',
  'mobile.x.com': 'x',
  'twitter.com': 'x',
  'www.twitter.com': 'x',
  'mobile.twitter.com': 'x',
  'linkedin.com': 'linkedin',
  'www.linkedin.com': 'linkedin',
  'm.linkedin.com': 'linkedin',
};

const DIRECT_MEDIA_PATH_RE = /\.(?:mp4|webm|mov|m4v|mp3|wav|ogg|flac|m4a|png|jpe?g|webp|pdf)$/i;

/**
 * Identifies whether a public HTTPS URL points to a supported social-video webpage
 * (rather than a direct binary media URL). Returns `null` for non-HTTPS, credentialed,
 * malformed, or non-allowlisted URLs.
 */
export function detectSocialVideoPlatform(rawUrl: string): SocialVideoPlatform | null {
  if (typeof rawUrl !== 'string' || !rawUrl.length || rawUrl.length > 8192) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    (parsed.port && parsed.port !== '443')
  ) {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  const platform = SOCIAL_HOST_PLATFORM_MAP[hostname];
  if (!platform) return null;
  if (DIRECT_MEDIA_PATH_RE.test(parsed.pathname)) return null;
  if (!parsed.pathname || parsed.pathname === '/') return null;
  return platform;
}

export function isSocialVideoUrl(rawUrl: string): boolean {
  return detectSocialVideoPlatform(rawUrl) !== null;
}

export interface SocialVideoResolveRequest {
  url: string;
  platform: SocialVideoPlatform;
  workspaceId: string;
  signal?: AbortSignal;
}

export interface ResolvedSocialVideo {
  /** Direct HTTPS media stream URL to ingest through OpenGen's pinned-DNS downloader. */
  mediaUrl: string;
  platform: SocialVideoPlatform;
  /** Optional declared MIME hint when known by the resolver (bytes are still magic-byte checked). */
  mediaType?: string;
  /** Optional separate audio stream URL when upstream only offers split video+audio DASH streams. */
  audioUrl?: string;
  title?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
}

export interface SocialVideoResolver {
  resolve(request: SocialVideoResolveRequest): Promise<ResolvedSocialVideo>;
}

export class SocialVideoResolutionError extends Error {
  readonly retryAfterSeconds?: number;
  readonly quota?: QuotaExceededDetails;
  /** The message also names a way that costs nothing, so adding credit is only one of two. */
  readonly freeAlternative?: true;

  constructor(
    readonly code:
      | 'social_url_resolver_not_configured'
      | 'funded_workspace_required'
      | 'billing_hold'
      | 'unsupported_social_platform'
      | 'social_video_not_found'
      | 'social_video_unavailable'
      | 'social_video_quota_exceeded'
      | 'social_video_resolution_failed',
    message: string,
    readonly statusCode = 422,
    details?: { retryAfterSeconds?: number; quota?: QuotaExceededDetails; freeAlternative?: true },
  ) {
    super(message);
    this.name = 'SocialVideoResolutionError';
    this.retryAfterSeconds = details?.retryAfterSeconds;
    this.quota = details?.quota;
    this.freeAlternative = details?.freeAlternative;
  }
}
