type Pane = 'input' | 'result' | 'history';

/** The width at which the Playground stylesheets change to one column. */
export const isNarrowScreen = () => window.matchMedia('(max-width: 960px)').matches;

/**
 * The pane a narrow screen opens, and whether there is another one to switch to. A result or the
 * history can go away while it is open (sign-out, another model). The form then comes back
 * instead of a blank screen.
 */
export function mobilePane({
  chosen,
  hasOutput,
  hasHistory,
}: {
  chosen: Pane;
  /** A job or a world session. */
  hasOutput: boolean;
  /** The history view is open for a workspace this visitor can read. */
  hasHistory: boolean;
}): { tabs: boolean; pane: Pane } {
  const tabs = hasOutput || hasHistory;
  if (chosen === 'history' && hasHistory) return { tabs, pane: 'history' };
  if (chosen !== 'input' && hasOutput) return { tabs, pane: 'result' };
  return { tabs, pane: 'input' };
}
