import { useSyncExternalStore } from 'react';
import { nextScheduledPriceAt, startedScheduledPrices } from '@media-router/catalog';

// Timers stop while a computer sleeps, so look at the clock again at least this often.
const LONGEST_WAIT_MS = 60_000;

/** Calls `onChange` at the moment a scheduled supplier price starts. Sets no timer if none is left. */
export function watchScheduledPrices(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = startedScheduledPrices();
  const wait = () => {
    const next = nextScheduledPriceAt();
    if (next === null) return;
    timer = setTimeout(
      () => {
        if (startedScheduledPrices() !== started) {
          started = startedScheduledPrices();
          onChange();
        }
        wait();
      },
      Math.min(next - Date.now(), LONGEST_WAIT_MS),
    );
  };
  wait();
  return () => clearTimeout(timer);
}

/**
 * Renders an open page again when a scheduled supplier price starts. Add the returned number to
 * the dependencies of a memo that keeps a price.
 */
export function useScheduledPrices(): number {
  return useSyncExternalStore(watchScheduledPrices, startedScheduledPrices, startedScheduledPrices);
}
