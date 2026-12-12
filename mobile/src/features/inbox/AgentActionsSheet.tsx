// Quick actions for one agent (swipe left or long-press a row): open the chat or the screen, open
// it beside the agent on screen (wide), mark it read, interrupt it (with a confirm), copy its
// folder path, rename or close its tab (handed to the ManageSheet).
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { View } from "react-native";

import type { AgentSummary } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { getConnection } from "@/state/connect";
import { useAgent, useFeature } from "@/state/hooks";
import { Banner, Button, Icon, Icons, ListRow, Sheet, StatusChip, Text } from "@/ui";
import { openBeside, useCanOpenBeside, useFirstTerminal } from "../shell/pane";
import { useManage } from "../shell/manageStore";
import { usePanes } from "../shell/paneStore";
import { agentReference, isShell, placeLine } from "./model";

/** One sheet slides away before the next comes up. */
const HANDOFF_MS = 220;

export interface AgentActions {
  open(agent: AgentSummary, view: "chat" | "screen"): void;
  markRead(agent: AgentSummary): void;
}

export function AgentActionsSheet({ terminal, onClose, actions }: { terminal: string | null; onClose: () => void; actions: AgentActions }) {
  // Follow the live row while the sheet is open; keep the last one while it slides away.
  const live = useAgent(terminal ?? "");
  const [agent, setAgent] = useState<AgentSummary | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"reference" | "path" | null>(null);

  useEffect(() => {
    if (live) setAgent(live);
  }, [live]);
  useEffect(() => {
    if (!terminal) return;
    setConfirming(false);
    setBusy(false);
    setError(null);
    setCopied(null);
  }, [terminal]);

  const open = !!terminal && !!agent;
  const a = agent;
  // Wide enough for two agents, one open already, and this one isn't on screen.
  const canBeside = useCanOpenBeside();
  const first = useFirstTerminal();
  const second = usePanes((s) => s.second?.terminal);
  const beside = canBeside && !!a && a.terminal !== first && a.terminal !== second;
  const close = () => onClose();

  const canManage = useFeature("manage");
  // The rename and close sheet takes over once this one has slid away.
  const manage = (mode: "rename" | "close") => {
    if (!a) return;
    if (mode === "close") haptic("warning");
    close();
    setTimeout(() => useManage.getState().open({ kind: "tab", terminal: a.terminal, mode }), HANDOFF_MS);
  };

  const interrupt = async () => {
    if (!a) return;
    setBusy(true);
    setError(null);
    try {
      const r = await (getConnection()?.interrupt(a.terminal) ?? Promise.resolve({ ok: false as const, reason: "Not connected" }));
      if (r.ok) {
        haptic("success");
        close();
      } else {
        haptic("error");
        setError(r.reason);
      }
    } catch (e) {
      haptic("error");
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={close}>
      {a && (
        <View className="pb-1">
          <View className="gap-1.5 pb-3">
            <Text variant="headline" numberOfLines={2}>
              {a.title}
            </Text>
            <View className="flex-row items-center gap-2">
              <StatusChip state={a.state} size="sm" label={isShell(a) ? "No agent" : undefined} />
              {!!placeLine(a) && (
                <Text variant="label" tone="muted" numberOfLines={1} className="shrink">
                  {placeLine(a)}
                </Text>
              )}
            </View>
          </View>

          {confirming ? (
            <View className="gap-3 pb-1 pt-1">
              <Text weight="medium">Interrupt this agent?</Text>
              <Text tone="muted">
                It stops what it is doing, like pressing Esc in the terminal.{a.program === "claude-code" ? " Claude Code puts the last prompt back into its input box." : ""}
              </Text>
              {!!error && <Banner tone="error" title="Couldn't interrupt" message={error} />}
              <View className="flex-row justify-end gap-2 pt-1">
                <Button label="Cancel" variant="secondary" onPress={() => setConfirming(false)} />
                <Button label="Interrupt" variant="danger" icon={Icons.CircleStop} loading={busy} onPress={interrupt} />
              </View>
            </View>
          ) : (
            <View className="-mx-5">
              {a.chat && (
                <ListRow
                  title="Open chat"
                  leading={<Icon icon={Icons.MessageSquare} tone="fg-muted" />}
                  className="px-5"
                  onPress={() => {
                    close();
                    actions.open(a, "chat");
                  }}
                />
              )}
              {beside && (
                <ListRow
                  title="Open beside"
                  subtitle="Next to the agent on screen"
                  leading={<Icon icon={Icons.Columns2} tone="fg-muted" />}
                  className="px-5"
                  onPress={() => {
                    close();
                    openBeside(a.terminal);
                  }}
                />
              )}
              <ListRow
                title="Open screen"
                subtitle="The terminal as it looks now, with keys"
                leading={<Icon icon={Icons.Monitor} tone="fg-muted" />}
                className="px-5"
                onPress={() => {
                  close();
                  actions.open(a, "screen");
                }}
              />
              {a.unread && (
                <ListRow
                  title="Mark as read"
                  leading={<Icon icon={Icons.CheckCheck} tone="fg-muted" />}
                  className="px-5"
                  onPress={() => {
                    close();
                    actions.markRead(a);
                  }}
                />
              )}
              {a.state === "working" && (
                <ListRow
                  title="Interrupt…"
                  destructive
                  leading={<Icon icon={Icons.CircleStop} tone="error-text" />}
                  className="px-5"
                  onPress={() => {
                    haptic("warning");
                    setConfirming(true);
                  }}
                />
              )}
              {canManage && (
                <>
                  <ListRow title="Rename tab…" leading={<Icon icon={Icons.Pencil} tone="fg-muted" />} className="px-5" onPress={() => manage("rename")} />
                  <ListRow title="Close tab…" destructive leading={<Icon icon={Icons.X} tone="error-text" />} className="px-5" onPress={() => manage("close")} />
                </>
              )}
              {!isShell(a) && (
                <ListRow
                  title={copied === "reference" ? "Copied" : "Copy reference"}
                  subtitle="Paste it into a message to point another agent at this one"
                  leading={<Icon icon={copied === "reference" ? Icons.Check : Icons.AtSign} tone={copied === "reference" ? "done-text" : "fg-muted"} />}
                  className="px-5"
                  onPress={async () => {
                    await Clipboard.setStringAsync(agentReference(a));
                    haptic("success");
                    setCopied("reference");
                    setTimeout(close, 650);
                  }}
                />
              )}
              {!!a.cwd && (
                <ListRow
                  title={copied === "path" ? "Copied" : "Copy folder path"}
                  subtitle={a.cwd}
                  leading={<Icon icon={copied === "path" ? Icons.Check : Icons.Copy} tone={copied === "path" ? "done-text" : "fg-muted"} />}
                  className="px-5"
                  onPress={async () => {
                    await Clipboard.setStringAsync(a.cwd ?? "");
                    haptic("success");
                    setCopied("path");
                    setTimeout(close, 650);
                  }}
                />
              )}
            </View>
          )}
        </View>
      )}
    </Sheet>
  );
}
