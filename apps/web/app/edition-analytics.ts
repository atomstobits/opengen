'use client';

import { webEditionClient } from '@opengen/web-edition/client';
import type { WebAnalyticsProperties } from './edition-contract';

/** Fault-isolated client telemetry helper so edition analytics failures never break UI flows. */
export function trackClientEvent(name: string, properties?: WebAnalyticsProperties): void {
  try {
    void Promise.resolve(webEditionClient.trackEvent(name, properties)).catch(() => {
      // Async client telemetry errors must never surface as unhandled rejections.
    });
  } catch {
    // Synchronous client telemetry errors must never disrupt user interactions.
  }
}
