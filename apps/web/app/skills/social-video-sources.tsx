import { useId } from 'react';
import styles from './social-video-sources.module.css';

// Brand glyphs from Simple Icons 11.15.0 (CC0), https://github.com/simple-icons/simple-icons/tree/11.15.0/icons
// Inline so the two link fields never request third-party assets.
const glyphs = {
  TikTok: (
    <path
      fill="currentColor"
      d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"
    />
  ),
  Instagram: null,
  YouTube: (
    <>
      <rect x="4" y="7" width="16" height="10" fill="white" />
      <path
        fill="#ff0033"
        d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"
      />
    </>
  ),
  X: (
    <path
      fill="currentColor"
      d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"
    />
  ),
  LinkedIn: (
    <>
      <rect x="2" y="2" width="20" height="20" fill="white" />
      <path
        fill="#1475c4"
        d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"
      />
    </>
  ),
};

export function SocialVideoSources({ id }: { id: string }) {
  const gradient = useId();
  return (
    <div className={styles.sources} id={id}>
      <span className="sr-only">
        Public video posts on TikTok, Instagram, YouTube, X or LinkedIn, or direct video links.
      </span>
      <span className={styles.icons} aria-hidden="true">
        {Object.entries(glyphs).map(([name, glyph]) => (
          <svg
            key={name}
            viewBox="0 0 24 24"
            width={name === 'YouTube' ? 21 : 16}
            height={name === 'YouTube' ? 21 : 16}
            focusable="false"
          >
            <title>{name}</title>
            {glyph ?? (
              <>
                <defs>
                  <linearGradient id={gradient} x1="0" y1="1" x2=".8" y2="0">
                    <stop stopColor="#ffcd54" />
                    <stop offset=".46" stopColor="#ff4769" />
                    <stop offset="1" stopColor="#c779ff" />
                  </linearGradient>
                </defs>
                <g fill="none" stroke={'url(#' + gradient + ')'} strokeWidth="2.4">
                  <rect x="1.5" y="1.5" width="21" height="21" rx="6" />
                  <circle cx="12" cy="12" r="5" />
                </g>
                <circle cx="18.3" cy="5.8" r="1.4" fill="#f063ce" />
              </>
            )}
          </svg>
        ))}
      </span>
      <span className={styles.direct}>MP4, MOV or WebM</span>
    </div>
  );
}
