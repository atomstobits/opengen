import { ImageResponse } from 'next/og';
import { notFound } from 'next/navigation';
import { featureSkillSlugs } from '@media-router/contracts';
import { findPublishedMcpSkill } from '../skill-catalog-ui';

export const revalidate = 3600;
export const alt = 'OpenGen MCP Skill — zero-local-install multi-step AI workflow';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export function generateStaticParams() {
  return featureSkillSlugs.map((slug) => ({ slug }));
}

function truncateText(text: string, maxLength: number): string {
  const clean = text.trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

export default async function SkillOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const skill = findPublishedMcpSkill(slug);
  if (!skill) notFound();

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
        borderTop: '10px solid #e6f598',
        padding: '48px 56px 44px',
      }}
    >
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
            ZERO LOCAL INSTALLS
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '8px 16px',
              borderRadius: '999px',
              backgroundColor: '#e6f598',
              color: '#071e16',
              fontSize: '18px',
              fontWeight: 700,
              letterSpacing: '0.06em',
            }}
          >
            MCP-ONLY SKILL
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
        <div
          style={{
            display: 'flex',
            fontSize: '68px',
            fontWeight: 700,
            letterSpacing: '-0.03em',
            lineHeight: 1.05,
            color: '#faf8f2',
          }}
        >
          {skill.title}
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
          {truncateText(skill.tagline, 130)}
        </div>
      </div>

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
              minWidth: '185px',
            }}
          >
            <span style={{ fontSize: '30px', fontWeight: 700, color: '#faf8f2' }}>
              {skill.tools.length} tools
            </span>
            <span style={{ fontSize: '16px', color: '#b8c9bf', marginTop: '2px' }}>
              MCP pipeline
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
              minWidth: '215px',
            }}
          >
            <span style={{ fontSize: '30px', fontWeight: 700, color: '#faf8f2' }}>Server-side</span>
            <span style={{ fontSize: '16px', color: '#b8c9bf', marginTop: '2px' }}>
              FFmpeg + HTML/CSS/SVG
            </span>
          </div>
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
            <span style={{ fontSize: '28px', fontWeight: 700 }}>$0 LLM markup</span>
            <span style={{ fontSize: '16px', color: '#193c30', marginTop: '4px' }}>
              Run in Claude, ChatGPT, Cursor, Claude Code &amp; Codex
            </span>
          </div>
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
          <span style={{ fontSize: '18px', color: '#b8c9bf' }}>
            {skill.resourceUri} · Pay-as-you-go model execution
          </span>
          <span style={{ fontSize: '20px', color: '#e6f598', fontWeight: 600 }}>
            opengen.dev/skills/{skill.slug}
          </span>
        </div>
      </div>
    </div>,
    { ...size },
  );
}
