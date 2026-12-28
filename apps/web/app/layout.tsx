import type { Metadata } from 'next';
import './globals.css';
import { fontVariableClassName } from './fonts';
import { JsonLd, SITE_DESCRIPTION, canonicalUrl, siteOrigin, siteStructuredData } from './seo';
import { PublicOriginProvider } from './public-origin';
import { LegalPresentationProvider } from './legal/presentation';
import { EarlyClicks } from './early-clicks';
import { EditionAnalyticsProvider } from './edition-analytics-provider';
import { webEdition } from '@opengen/web-edition';

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  applicationName: 'OpenGen',
  title: 'OpenGen — image, video, audio, 3D & world generation APIs',
  description: SITE_DESCRIPTION,
  alternates: {
    types: {
      'application/atom+xml': canonicalUrl('/feed.xml'),
    },
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={fontVariableClassName}>
      <body>
        <EarlyClicks />
        <JsonLd data={siteStructuredData()} />
        <PublicOriginProvider origin={siteOrigin()}>
          <LegalPresentationProvider presentation={webEdition.readLegalPresentation()}>
            <EditionAnalyticsProvider>{children}</EditionAnalyticsProvider>
          </LegalPresentationProvider>
        </PublicOriginProvider>
      </body>
    </html>
  );
}
