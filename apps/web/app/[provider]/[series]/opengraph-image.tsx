import { ImageResponse } from 'next/og';
import { notFound } from 'next/navigation';
import {
  catalog,
  getSeries,
  getSeriesDetail,
  listRoutePricing,
  modelSeries,
} from '@media-router/catalog';
import type { Rate } from '@media-router/contracts';
import { formatRouteUnitPrice } from '../../route-pricing-comparison';

export const revalidate = 3600;
export const alt = 'OpenGen model series — providers, variants & source-linked API pricing';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export function generateStaticParams() {
  return modelSeries.map((series) => {
    const [provider, slug] = series.id.split('/');
    return { provider, series: slug };
  });
}

function resolveSeriesLowestPriceLabel(modelIds: readonly string[]): string | null {
  const candidates: Array<{
    usdMicros: number;
    unit: Rate['unit'];
    approximate: boolean;
  }> = [];

  for (const modelId of modelIds) {
    for (const pricing of listRoutePricing({ modelId }, catalog)) {
      for (const rate of pricing.rates) {
        if (Number.isSafeInteger(rate.usdMicros) && rate.usdMicros > 0) {
          candidates.push({ usdMicros: rate.usdMicros, unit: rate.unit, approximate: false });
        }
      }
      for (const rate of pricing.publishedPricing?.outputRates ?? []) {
        if (Number.isSafeInteger(rate.usdMicros) && rate.usdMicros > 0) {
          candidates.push({
            usdMicros: rate.usdMicros,
            unit: rate.unit,
            approximate: Boolean(rate.approximate),
          });
        }
      }
    }
  }

  if (candidates.length === 0) return null;
  const units = new Set(candidates.map((item) => item.unit));
  if (units.size !== 1) return null;

  let best = candidates[0]!;
  for (const candidate of candidates.slice(1)) {
    if (
      candidate.usdMicros < best.usdMicros ||
      (candidate.usdMicros === best.usdMicros && !candidate.approximate && best.approximate)
    ) {
      best = candidate;
    }
  }
  return `From ${formatRouteUnitPrice(best.usdMicros, best.unit, best.approximate)}`;
}

function modalityTheme(modality: 'image' | 'video' | 'audio'): {
  label: string;
  accent: string;
  ink: string;
} {
  if (modality === 'video') {
    return { label: 'VIDEO API', accent: '#8ee5ea', ink: '#071e16' };
  }
  if (modality === 'audio') {
    return { label: 'AUDIO API', accent: '#cebdf7', ink: '#071e16' };
  }
  return { label: 'IMAGE API', accent: '#ffbe98', ink: '#071e16' };
}

function truncateText(text: string, maxLength: number): string {
  const clean = text.trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

export default async function SeriesOpenGraphImage({
  params,
}: {
  params: Promise<{ provider: string; series: string }>;
}) {
  const { provider: providerSlug, series: slug } = await params;
  const series = getSeries(`${providerSlug}/${slug}`);
  if (!series) notFound();
  const detail = getSeriesDetail(series.id);
  if (!detail) notFound();

  const primaryModality = detail.models[0]?.modality ?? 'image';
  const theme = modalityTheme(primaryModality);
  const lowestPrice = resolveSeriesLowestPriceLabel(series.modelIds);
  const servingProviders = detail.providers.map((provider) => provider.name);
  const visibleProviders = servingProviders.slice(0, 5);
  const extraProviders = Math.max(0, servingProviders.length - visibleProviders.length);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        backgroundColor: '#061c15',
        color: '#faf8f2',
        fontFamily: 'sans-serif',
        borderTop: `10px solid ${theme.accent}`,
        padding: '48px 56px 44px',
      }}
    >
      {/* Top bar: OpenGen mark + creator & modality */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <svg width="38" height="38" viewBox="0 0 24 24" fill="none">
            <path
              d="M4 2h16v2h2v16h-2v2H4v-2H2V4h2V2zm0 2v16h16V4H4z"
              fill="#faf8f2"
              fillRule="evenodd"
              clipRule="evenodd"
            />
            <path d="M8 6h10v10h-2v2H6V8h2V6z" fill="#d81757" />
          </svg>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span
              style={{
                fontSize: '26px',
                fontWeight: 700,
                letterSpacing: '-0.02em',
                color: '#faf8f2',
              }}
            >
              OpenGen
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '8px 16px',
              borderRadius: '999px',
              border: '1px solid rgba(246, 243, 236, 0.24)',
              backgroundColor: '#0c271e',
              color: '#e2dfd6',
              fontSize: '18px',
              fontWeight: 600,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
            }}
          >
            {detail.modelProvider.name}
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '8px 16px',
              borderRadius: '999px',
              backgroundColor: theme.accent,
              color: theme.ink,
              fontSize: '18px',
              fontWeight: 700,
              letterSpacing: '0.06em',
            }}
          >
            {theme.label}
          </div>
        </div>
      </div>

      {/* Center hero copy */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
        <div
          style={{
            display: 'flex',
            fontSize: series.name.length > 26 ? '56px' : '68px',
            fontWeight: 700,
            letterSpacing: '-0.03em',
            lineHeight: 1.05,
            color: '#faf8f2',
          }}
        >
          {series.name}
        </div>
        <div
          style={{
            display: 'flex',
            fontSize: '26px',
            lineHeight: 1.4,
            color: '#e2dfd6',
            maxWidth: '980px',
          }}
        >
          {truncateText(series.description, 128)}
        </div>
      </div>

      {/* Bottom stats + providers + canonical path */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
        <div style={{ display: 'flex', gap: '16px', alignItems: 'stretch' }}>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              padding: '16px 24px',
              borderRadius: '14px',
              backgroundColor: '#0c271e',
              border: '1px solid rgba(246, 243, 236, 0.2)',
              minWidth: '170px',
            }}
          >
            <span style={{ fontSize: '30px', fontWeight: 700, color: '#faf8f2' }}>
              {detail.models.length}
            </span>
            <span style={{ fontSize: '16px', color: '#b8c9bf', marginTop: '2px' }}>
              {detail.models.length === 1 ? 'Exact variant' : 'Exact variants'}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              padding: '16px 24px',
              borderRadius: '14px',
              backgroundColor: '#0c271e',
              border: '1px solid rgba(246, 243, 236, 0.2)',
              minWidth: '190px',
            }}
          >
            <span style={{ fontSize: '30px', fontWeight: 700, color: '#faf8f2' }}>
              {servingProviders.length}
            </span>
            <span style={{ fontSize: '16px', color: '#b8c9bf', marginTop: '2px' }}>
              {servingProviders.length === 1 ? 'Serving provider' : 'Serving providers'}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              padding: '16px 24px',
              borderRadius: '14px',
              backgroundColor: '#0c271e',
              border: '1px solid rgba(246, 243, 236, 0.2)',
              minWidth: '190px',
            }}
          >
            <span style={{ fontSize: '30px', fontWeight: 700, color: '#faf8f2' }}>
              {detail.routes.length}
            </span>
            <span style={{ fontSize: '16px', color: '#b8c9bf', marginTop: '2px' }}>
              {detail.routes.length === 1 ? 'Regional route' : 'Regional routes'}
            </span>
          </div>

          {lowestPrice && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                padding: '16px 26px',
                borderRadius: '14px',
                backgroundColor: '#e6f598',
                color: '#071e16',
                flexGrow: 1,
              }}
            >
              <span style={{ fontSize: '30px', fontWeight: 700 }}>{lowestPrice}</span>
              <span style={{ fontSize: '16px', color: '#193c30', marginTop: '2px' }}>
                Lowest documented rate · 0% markup
              </span>
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid rgba(246, 243, 236, 0.16)',
            paddingTop: '18px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {visibleProviders.map((name) => (
              <span
                key={name}
                style={{
                  display: 'flex',
                  padding: '6px 14px',
                  borderRadius: '999px',
                  backgroundColor: '#14372b',
                  color: '#e2dfd6',
                  fontSize: '16px',
                  fontWeight: 600,
                }}
              >
                {name}
              </span>
            ))}
            {extraProviders > 0 && (
              <span style={{ fontSize: '16px', color: '#b8c9bf', fontWeight: 600 }}>
                +{extraProviders} more
              </span>
            )}
          </div>

          <span style={{ fontSize: '20px', color: '#8ee5ea', fontWeight: 600 }}>
            opengen.dev/{series.id}
          </span>
        </div>
      </div>
    </div>,
    {
      ...size,
    },
  );
}
