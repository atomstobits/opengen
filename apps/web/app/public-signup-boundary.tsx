import type { ReactNode } from 'react';
import { webEdition } from '@opengen/web-edition';
import { PublicSignupProvider } from './signup-offer';

// Used only on prerendered pages. Never put a session, a workspace balance
// or a personalized quote in the shared static HTML.
export async function PublicSignupBoundary({ children }: { children: ReactNode }) {
  if (!webEdition.getPublicSignup) return children;
  const initial = await webEdition.getPublicSignup();
  return <PublicSignupProvider value={initial}>{children}</PublicSignupProvider>;
}
