// The lead button of an agent page's header, and the hooks that say what the wide layout shows.
// Kept apart from ListPane, which renders the agent pages, so the pages can import these.

import { router } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";
import { useSafeAreaFrame } from "react-native-safe-area-context";

import { useInboxPrefs } from "@/features/inbox/prefs";
import { needYouElsewhere } from "@/features/inbox/spaceTabs";
import { useAgents, useAgentsSelect } from "@/state/hooks";
import { useMachines } from "@/state/machines";
import { IconButton, Icons, Text, useIsWide } from "@/ui";
import { useFirstTerminal, usePane } from "./pane";
import { usePanes } from "./paneStore";
import { checkRemembered, computerOf, listFitsBesideTwo, twoPanesFit } from "./panes";

/** An agent (its chat or its screen) is open in the first pane, so the list may be put away. */
export function useAgentOpen(): boolean {
  return useFirstTerminal() !== null;
}

/** The second pane is on screen: wide enough for two, an agent beside an agent, and a remembered
 *  one only once it has been checked against the list (or would pass the check now). */
export function useSecondShown(): boolean {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const second = usePanes((s) => s.second);
  const agentOpen = useAgentOpen();
  const check = useRememberedCheck();
  return wide && twoPanesFit(window) && !!second && agentOpen && check === "keep";
}

/** The computer the app follows, as the panes remember it. */
export function useComputer(): string | null {
  return useMachines((s) => computerOf(s.active));
}

/** checkRemembered for the panes as saved, against the list now; "keep" once checked. Worked out
 *  in render, so a pane that passes shows in the same frame that makes room for it. */
export function useRememberedCheck(): "keep" | "restore" | "close" | null {
  const checked = usePanes((s) => s.checked);
  const first = usePanes((s) => s.first);
  const second = usePanes((s) => s.second);
  const computer = usePanes((s) => s.computer);
  const firstMark = usePanes((s) => s.firstMark);
  const secondMark = usePanes((s) => s.secondMark);
  const open = useFirstTerminal();
  const now = useComputer();
  return useAgentsSelect((s) =>
    checked ? "keep" : checkRemembered({ first, second, split: null, computer, firstMark, secondMark }, { received: s.received, find: (t) => s.byTerminal[t] }, open, now),
  );
}

/** Why the list is put away, if it is: the person hid it, or two panes leave it no room. */
export function useListHidden(): "hidden" | "no-room" | null {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const hidden = useInboxPrefs((s) => s.listHidden);
  const agentOpen = useAgentOpen();
  const two = useSecondShown();
  if (!wide || !agentOpen) return null;
  if (two && !listFitsBesideTwo(window)) return "no-room";
  return hidden ? "hidden" : null;
}

/**
 * Left of an open agent's header. In the second pane: close the pane. Narrow: back to the list.
 * Wide: shows or hides the list; while hidden it carries the number of agents that need the
 * person, except those on screen.
 */
export function PaneLead({ terminal }: { terminal: string }) {
  const wide = useIsWide();
  const pane = usePane().pane;
  if (pane === "second") return <IconButton icon={Icons.X} label="Close this agent" onPress={() => usePanes.getState().setSecond(null)} />;
  if (!wide) return <IconButton icon={Icons.ChevronLeft} size={24} label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />;
  return <ListToggle terminal={terminal} />;
}

function ListToggle({ terminal }: { terminal: string }) {
  const why = useListHidden();
  const hidden = why !== null;
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const second = usePanes((s) => s.second?.terminal);
  const { list } = useAgents();
  const waiting = useMemo(() => (hidden ? needYouElsewhere(list, terminal, second) : 0), [hidden, list, terminal, second]);
  const label = hidden ? `Show the list${waiting > 0 ? `, ${waiting} ${waiting === 1 ? "agent needs" : "agents need"} you` : ""}` : "Hide the list";
  const toggle = () => {
    if (!hidden) return setListHidden(true);
    // Two agents leave the list no room: it comes back in the second agent's place.
    if (why === "no-room") usePanes.getState().setSecond(null);
    setListHidden(false);
  };
  return (
    <View>
      <IconButton
        icon={Icons.PanelLeft}
        label={label}
        hint={why === "no-room" ? "Closes the agent on the right" : undefined}
        tone={hidden ? "fg" : "fg-muted"}
        onPress={toggle}
      />
      {waiting > 0 && (
        <View pointerEvents="none" className="absolute right-0.5 top-1 h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-screen bg-blocked px-1">
          <Text variant="micro" weight="semibold" tone="on-blocked" maxFontSizeMultiplier={1.2} className="tabular-nums">
            {waiting > 99 ? "99+" : waiting}
          </Text>
        </View>
      )}
    </View>
  );
}
