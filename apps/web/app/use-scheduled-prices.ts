import { useSyncExternalStore } from 'react';
import { nextScheduledPriceAt, startedScheduledPrices } from '@media-router/catalog';

// Timers stop while a computer sleeps, so look at the clock again at least this often.
const LONGEST_WAIT_MS = 60_000;

/** Calls `onChange` at the moment a scheduled supplier price starts. Sets no timer if none is left. */
export function watchScheduledPrices(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = startedScheduledPrices();
  const look = () => {
    // Read the next moment first. If it passes before the next line, that line sees the change.
    const next = nextScheduledPriceAt();
    if (startedScheduledPrices() !== started) {
      started = startedScheduledPrices();
      onChange();
    }
    if (next !== null) timer = setTimeout(look, Math.min(next - Date.now(), LONGEST_WAIT_MS));
  };
  look();
  return () => clearTimeout(timer);
}

/**
 * Renders an open page again when a scheduled supplier price starts. Add the returned number to
 * the dependencies of a memo that keeps a price.
 */
export function useScheduledPrices(): number {
  return useSyncExternalStore(watchScheduledPrices, startedScheduledPrices, startedScheduledPrices);
}
