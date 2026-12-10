// Which pane an agent page is in, and how it navigates there. An agent page (chat, screen, their
// space bar) never calls the router itself for these: the first pane is the router's stack, the
// second pane (wide layout, beside the first) keeps its agent in the pane store instead.
import { router, useNavigation, usePathname } from "expo-router";
import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import { useSafeAreaFrame } from "react-native-safe-area-context";

import { switchingTab } from "@/features/chat/chatStore";
import { routes } from "@/navigation";
import { useIsWide } from "@/ui";
import { usePanes } from "./paneStore";
import { openSecond, twoPanesFit } from "./panes";
import { pagesAbove } from "./stack";

export interface PaneNav {
  pane: "first" | "second";
  /** Show `terminal`'s terminal screen: the first pane pushes the Screen page, the second swaps
   *  its chat for the screen in place. */
  showScreen(terminal: string): void;
  /** Leave the Screen view, back to the chat. */
  closeScreen(): void;
  /** One of this pane's space tabs, from `current` to `target`. */
  openTab(current: string, target: string): void;
}

const PaneContext = createContext<PaneNav | null>(null);

/** The pane this agent page is in. Outside any (the first pane's routes): the first pane. */
export function usePane(): PaneNav {
  const second = useContext(PaneContext);
  const first = useFirstPaneNav();
  return second ?? first;
}

export function SecondPaneProvider({ children }: { children: ReactNode }) {
  const nav = useMemo<PaneNav>(
    () => ({
      pane: "second",
      showScreen: () => usePanes.getState().setSecondScreen(true),
      closeScreen: () => usePanes.getState().setSecondScreen(false),
      openTab: (_current, target) => openBeside(target),
    }),
    [],
  );
  return <PaneContext.Provider value={nav}>{children}</PaneContext.Provider>;
}

/**
 * Open `target` in the second pane ("Open beside", a tab in the second pane). Opening the first
 * pane's agent there swaps the two panes, and both chats keep their places.
 */
export function openBeside(target: string) {
  const { second, setSecond } = usePanes.getState();
  const first = firstTerminalNow();
  const next = openSecond(first, second, target);
  switchingTab(next.first && next.first !== first ? [target, next.first] : target);
  setSecond(next.second);
  if (next.first && next.first !== first) router.setParams({ terminal: next.first });
}

/** Whether "Open beside" can be offered: wide enough for two panes, an agent in the first. */
export function useCanOpenBeside(): boolean {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const first = useFirstTerminal();
  return wide && twoPanesFit(window) && first !== null;
}

function useFirstPaneNav(): PaneNav {
  const navigation = useNavigation();
  return useMemo<PaneNav>(
    () => ({
      pane: "first",
      showScreen: (terminal) => router.push(routes.screen(terminal)),
      closeScreen: () => (router.canGoBack() ? router.back() : router.replace("/")),
      openTab: (current, target) => {
        // The agent's page is already lower in the stack (this page was opened over it): go back
        // to it rather than show the same agent twice.
        const stack = navigation.getState();
        const above = stack ? pagesAbove(stack.routes, stack.index, target) : null;
        if (above) return router.dismiss(above);
        // Opening the second pane's agent here swaps the panes (the frame moves `current` over),
        // and both chats keep their places.
        const second = usePanes.getState().second?.terminal;
        switchingTab(second === target ? [target, current] : target);
        router.setParams({ terminal: target });
      },
    }),
    [navigation],
  );
}

// ------------------------------------------------------------------ the first pane's agent

let firstNow: string | null = null;
/** The first pane's agent right now, for actions run outside React. */
export const firstTerminalNow = () => firstNow;

/** The agent the first pane shows (its chat or its screen), or null on the empty pane. Settings
 *  and Pair float over the panes and don't count: the agent under them stays open. */
export function useFirstTerminal(): string | null {
  const path = usePathname();
  const last = useRef<string | null>(agentOf(path) ?? null);
  const found = agentOf(path);
  if (found !== undefined) last.current = found;
  firstNow = last.current;
  return last.current;
}

/** The agent of a main-stack path, null for the empty pane, undefined for any other route. */
function agentOf(path: string): string | null | undefined {
  if (path === "/") return null;
  const m = /^\/t\/([^/]+)(?:\/screen)?$/.exec(path);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return m[1]!;
  }
}
