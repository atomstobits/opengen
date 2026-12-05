import type { Metadata } from 'next';
import './globals.css';
import { fontVariableClassName } from './fonts';
import { JsonLd, SITE_DESCRIPTION, siteOrigin, siteStructuredData } from './seo';
import { PublicOriginProvider } from './public-origin';
import { LegalPresentationProvider } from './legal/presentation';
import { webEdition } from '@opengen/web-edition';

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  applicationName: 'OpenGen',
  title: 'OpenGen — image, video & audio generation API providers',
  description: SITE_DESCRIPTION,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={fontVariableClassName}>
      <body>
        <JsonLd data={siteStructuredData()} />
        <PublicOriginProvider origin={siteOrigin()}>
          <LegalPresentationProvider presentation={webEdition.readLegalPresentation()}>
            {children}
          </LegalPresentationProvider>
        </PublicOriginProvider>
      </body>
    </html>
  );
}
