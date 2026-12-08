// The message field under the chat. It follows the send gate the bridge reports in `meta`:
//   gate open, idle      Send (arrow)
//   gate open, working   "Queue": Claude reads it after its current step; Stop interrupts
//   gate closed          the field is off and the reason shows; "Clear the draft" only when the
//                        reason is text in Claude's own input box (double Esc on an empty box
//                        would open Claude's rewind menu instead)
//   sending              spinner
// The draft is kept per terminal while the app runs. A send shows as a "Sending"/"Queued" row
// in the feed until the transcript has the message.
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, TextInput, View } from "react-native";

import type { Gate } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { useConnection } from "@/state/connect";
import { getSession } from "@/state/stores";
import { useColors, useTypeScale } from "@/theme/appearance";
import { fonts } from "@/theme/tokens";
import { Icon, Icons, Text } from "@/ui";
import { ChatIcons } from "./chatIcons";
import { BOTTOM_WIDTH } from "./layout";
import { addPending, setDraft, updatePending, useDraft } from "./chatStore";
import { countUserText } from "./feed";

const MAX_LINES = 6;

/** The gate's reason says Claude's input box holds text (after an interrupt, or a typed draft). */
export const isDraftReason = (reason: string) => /input box/i.test(reason);

let sendSeq = 0;

export function Composer({ terminal, gate }: { terminal: string; gate: Gate | null }) {
  const connection = useConnection();
  const colors = useColors();
  const type = useTypeScale();
  const text = useDraft(terminal);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const closed = gate && !gate.ok ? gate.reason : null;
  const working = !!gate?.ok && gate.working;
  const offline = !connection || !gate;
  const canSend = !!text.trim() && !closed && !offline && !sending;

  const send = async () => {
    if (!connection || !canSend) return;
    const body = text.trim();
    const id = `s${++sendSeq}`;
    addPending(terminal, { id, text: body, state: "sending", baseline: countUserText(getSession(terminal).blocks, body) });
    setDraft(terminal, "");
    setSending(true);
    setError(null);
    try {
      const g = await connection.send(terminal, body);
      if (g.ok) {
        updatePending(terminal, id, { state: g.working ? "queued" : "sent" });
        haptic("success");
      } else {
        updatePending(terminal, id, null);
        setDraft(terminal, body);
        setError(g.reason);
        haptic("warning");
      }
    } catch (e) {
      updatePending(terminal, id, null);
      setDraft(terminal, body);
      setError(e instanceof Error ? e.message : String(e));
      haptic("error");
    } finally {
      setSending(false);
    }
  };

  const stop = () => {
    haptic("warning");
    Alert.alert("Stop Claude?", "Claude stops the current step. The prompt it was working on goes back into its input box.", [
      { text: "Keep working", style: "cancel" },
      {
        text: "Stop",
        style: "destructive",
        onPress: async () => {
          if (!connection) return;
          setStopping(true);
          setError(null);
          try {
            const r = await connection.interrupt(terminal);
            if (r.ok) haptic("success");
            else {
              setError(r.reason);
              haptic("error");
            }
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            haptic("error");
          } finally {
            setStopping(false);
          }
        },
      },
    ]);
  };

  const clearDraft = async () => {
    if (!connection) return;
    setClearing(true);
    setError(null);
    try {
      const r = await connection.keys(terminal, ["esc", "esc"]);
      if (!r.ok) setError(r.reason);
      else haptic("tap");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setClearing(false);
    }
  };

  const note = error ?? closed;
  const lineHeight = type.body.line;

  return (
    <View className="border-t border-border bg-screen px-3 pb-2 pt-2">
      <View className="w-full gap-2 self-center" style={{ maxWidth: BOTTOM_WIDTH }}>
        {!!note && (
          <View className="min-h-8 flex-row items-center gap-2 px-1">
            <Icon icon={error ? Icons.AlertCircle : Icons.Info} size={14} tone={error ? "error-text" : "fg-muted"} />
            <Text variant="label" tone={error ? "error" : "muted"} className="flex-1" numberOfLines={3}>
              {note}
            </Text>
            {!error && closed && isDraftReason(closed) && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear the draft in Claude's input box"
                disabled={clearing}
                hitSlop={6}
                onPress={clearDraft}
                className="h-8 flex-row items-center gap-1.5 rounded-full bg-surface-2 px-3 active:bg-surface-3"
              >
                {clearing ? <ActivityIndicator size={12} color={colors["fg-muted"]} /> : <Icon icon={ChatIcons.Eraser} size={14} tone="fg-muted" />}
                <Text variant="label" weight="medium">
                  Clear the draft
                </Text>
              </Pressable>
            )}
            {!!error && (
              <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={10} onPress={() => setError(null)} className="size-8 items-center justify-center">
                <Icon icon={Icons.X} size={14} tone="fg-subtle" />
              </Pressable>
            )}
          </View>
        )}
        <View className="flex-row items-end gap-2">
          <View className={cn("min-h-11 flex-1 flex-row items-end rounded-[22px] border border-border bg-surface-2 pl-4 pr-1", closed && "opacity-60")}>
            <TextInput
              value={text}
              onChangeText={(t) => {
                setDraft(terminal, t);
                if (error) setError(null);
              }}
              editable={!closed && !offline}
              multiline
              placeholder={closed ? "Can't send right now" : offline ? "Connecting…" : working ? "Queue a message for Claude" : "Message Claude"}
              placeholderTextColor={colors["fg-subtle"]}
              selectionColor={colors.accent}
              cursorColor={colors.accent}
              accessibilityLabel="Message"
              textAlignVertical="center"
              maxFontSizeMultiplier={1.6}
              style={{
                flex: 1,
                color: colors.fg,
                fontFamily: fonts.regular,
                fontSize: type.body.size,
                lineHeight,
                paddingTop: 10,
                paddingBottom: 10,
                maxHeight: lineHeight * MAX_LINES + 20,
              }}
            />
            <SendButton working={working} sending={sending} enabled={canSend} onPress={send} />
          </View>
          {working && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop Claude"
              disabled={stopping}
              onPress={stop}
              className="size-11 items-center justify-center rounded-full border border-border bg-surface-2 active:bg-surface-3"
            >
              {stopping ? <ActivityIndicator size={16} color={colors.fg} /> : <View className="size-3.5 rounded-[3px] bg-fg" />}
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

function SendButton({ working, sending, enabled, onPress }: { working: boolean; sending: boolean; enabled: boolean; onPress: () => void }) {
  const colors = useColors();
  const label = working ? "Queue the message" : "Send";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled, busy: sending }}
      disabled={!enabled}
      onPress={onPress}
      hitSlop={4}
      className="mb-1 h-9 items-center justify-center"
    >
      <View className={cn("h-9 flex-row items-center justify-center gap-1.5 rounded-full", working ? "px-3.5" : "w-9", enabled || sending ? "bg-accent" : "bg-surface-3")}>
        {sending ? (
          <ActivityIndicator size={16} color={colors["accent-fg"]} />
        ) : (
          <>
            <Icon icon={Icons.ArrowUp} size={18} tone={enabled ? "accent-fg" : "fg-subtle"} strokeWidth={2.4} />
            {working && (
              <Text variant="label" weight="semibold" tone={enabled ? "on-accent" : "subtle"}>
                Queue
              </Text>
            )}
          </>
        )}
      </View>
    </Pressable>
  );
}
