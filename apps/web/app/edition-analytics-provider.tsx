'use client';

import type { ReactNode } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';

export function EditionAnalyticsProvider({ children }: { children: ReactNode }) {
  const Provider = webEditionClient.AnalyticsProvider;
  if (!Provider) return <>{children}</>;
  return <Provider>{children}</Provider>;
}
