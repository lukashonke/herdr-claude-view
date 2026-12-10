// Where a space's tab should go in the navigation stack. No React Native here (vitest covers it).

/** The stack route that shows an agent's own page (its chat, or its screen when it has none). */
export const AGENT_ROUTE = "t/[terminal]/index";

export interface StackRoute {
  name: string;
  params?: object;
}

/**
 * How many screens to close so that an agent's page already lower in the stack shows again, or
 * null when none does (the tab then switches the current page in place). Without this, a page
 * reached by a tab and another opened on top (a notification) could end up showing the same
 * agent, and Back would land on it again. Only routes up to the focused one count: preloaded
 * routes come after it.
 */
export function pagesAbove(routes: readonly StackRoute[], index: number, terminal: string): number | null {
  for (let i = Math.min(index, routes.length - 1) - 1; i >= 0; i--) {
    const r = routes[i]!;
    if (r.name === AGENT_ROUTE && (r.params as { terminal?: unknown } | undefined)?.terminal === terminal) return index - i;
  }
  return null;
}
