// The message field under the chat. It follows the send gate the bridge reports in `meta`:
//   gate open, idle      Send (arrow)
//   gate open, working   "Queue": Claude reads it after its current step; Stop interrupts
//   gate closed          the field is off and the reason shows
//   text in the box      (Gate.draft: the only obstacle) the field stays on and the note quotes the
//                        text; sending first clears the box through the bridge (typed text goes,
//                        a grey suggestion stays), then sends over whatever is left, which
//                        replaces a suggestion. The person sees the text before they send.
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
import { BOTTOM_WIDTH } from "./layout";
import { addPending, setDraft, updatePending, useDraft } from "./chatStore";
import { useChatKey } from "./useChatKey";
import { countUserText } from "./feed";

const MAX_LINES = 6;

let sendSeq = 0;

export function Composer({ terminal, gate }: { terminal: string; gate: Gate | null }) {
  const connection = useConnection();
  const colors = useColors();
  const type = useTypeScale();
  const key = useChatKey(terminal);
  const text = useDraft(key);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Text in Claude's input box (a grey suggestion or typed text) when that is all that's in the way.
  const draft = gate && !gate.ok && gate.draft ? gate.draft : null;
  const closed = gate && !gate.ok && !draft ? gate.reason : null;
  const working = !!gate?.ok && gate.working;
  const offline = !connection || !gate;
  const canSend = !!text.trim() && !closed && !offline && !sending;

  const send = async () => {
    if (!connection || !canSend) return;
    const body = text.trim();
    const id = `s${++sendSeq}`;
    addPending(key, { id, text: body, state: "sending", baseline: countUserText(getSession(terminal).blocks, body) });
    setDraft(key, "");
    setSending(true);
    setError(null);
    try {
      if (draft) {
        // Clear first, so typed text is not joined to the message; a suggestion survives the
        // clear and the send over it replaces it.
        const c = await connection.clearDraft(terminal);
        if (!c.ok) throw new Error(c.reason);
      }
      const g = await connection.send(terminal, body, draft ? { overDraft: true } : undefined);
      if (g.ok) {
        updatePending(key, id, { state: g.working ? "queued" : "sent" });
        haptic("success");
      } else {
        updatePending(key, id, null);
        setDraft(key, body);
        setError(g.reason);
        haptic("warning");
      }
    } catch (e) {
      updatePending(key, id, null);
      setDraft(key, body);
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

  const note = error ?? closed ?? (draft ? `Claude's input box shows “${oneLine(draft)}” (its suggestion, or typed text). Sending replaces it.` : null);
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
                setDraft(key, t);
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

/** The input box's text on one line, cut to fit a note. */
function oneLine(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
