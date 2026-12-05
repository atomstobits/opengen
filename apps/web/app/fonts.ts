import { Inter, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import localFont from 'next/font/local';

export const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-heading',
  adjustFontFallback: true,
});

export const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
  adjustFontFallback: true,
});

export const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-mono',
  adjustFontFallback: true,
});

export const geistPixel = localFont({
  src: '../../../node_modules/@fontsource/geist-pixel/files/geist-pixel-latin-400-normal.woff2',
  weight: '400',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  variable: '--font-display',
});

export const fontVariableClassName = [
  plusJakartaSans.variable,
  inter.variable,
  jetbrainsMono.variable,
  geistPixel.variable,
].join(' ');
