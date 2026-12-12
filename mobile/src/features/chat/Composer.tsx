// The message field under the chat. It follows the send gate the bridge reports in `meta`:
//   gate open, idle      Send (arrow)
//   gate open, working   "Queue": Claude reads it after its current step; Stop interrupts
//   gate closed          the field is off and the reason shows
//   text in the box      (Gate.draft: the only obstacle) the field stays on and a notice quotes the
//                        text, with "Clear it". Sending first clears the box through the bridge
//                        (typed text goes, a grey suggestion stays), then sends over whatever is
//                        left, which replaces a suggestion. Text the notice hasn't shown yet is
//                        never cleared: that tap shows it instead (draft.ts).
//   sending              spinner
//   unsent               (the bridge pasted the message but couldn't submit it) the notice offers
//                        Enter or Clear, and Send waits for that choice: a send would paste over it
//   kept                 (the bridge couldn't confirm the send, or the owner cleared an unsent one)
//                        a notice keeps the message and puts it back into the field on a tap
// Pictures (photos or the camera, at most 4) sit above the field while they upload; Send waits
// for all of them and says why, and a message may be pictures alone. Attaching follows the gate.
// The draft (text and pictures) and an unsent or kept message are kept per terminal while the app
// runs. A send shows as a "Sending"/"Queued" row in the feed until the transcript has the message.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, TextInput, View } from "react-native";

import type { Background, Gate } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { pickFromPhotos, pictureWork, takePhoto } from "@/lib/pictureIo";
import { useConnection } from "@/state/connect";
import { agentName, takesPictures } from "@/features/inbox/model";
import { useAgent, useConnectionStatus, useFeature } from "@/state/hooks";
import { getSession } from "@/state/stores";
import { useColors, useTypeScale } from "@/theme/appearance";
import { fonts } from "@/theme/tokens";
import { Button, Icon, Icons, Text } from "@/ui";
import { BOTTOM_WIDTH } from "./layout";
import {
  addPending,
  getPictures,
  getUnfinished,
  putBackUnfinished,
  removePicture,
  restorePictures,
  setDraft,
  setUnfinished,
  takePictures,
  updatePending,
  useDraft,
  usePictures,
  useUnfinished,
  type UnfinishedSend,
} from "./chatStore";
import { AttachButton, AttachSheet, PictureStrip, type PictureSourceKind } from "./ComposerPictures";
import { attachAllowed, attachmentIds, hasMessage, MAX_PICTURES, pictureHold, roomFor } from "./pictures";
import { attachPictures, retryPicture } from "./uploads";
import { useChatKey } from "./useChatKey";
import { countUserText } from "./feed";
import { clearedUnsent, deliver, gateDraft, quoteDraft, quoteMessage, sendFailure, sendStep, unfinishedAfter, unsentSettled } from "./draft";
import { ChatIcons } from "./chatIcons";

const MAX_LINES = 6;

let sendSeq = 0;

/**
 * `gate`: the input box's state from the session's meta, also a stale one (from before the chat
 * was covered): the composer keeps showing it, and only `fresh` lets a send go.
 */
/** "6 background tasks · 12 agents": Claude Code's own counts, as its terminal words them. */
export const backgroundText = (background: readonly Background[]) => background.map((b) => `${b.count} ${b.label}`).join(" · ");

export function Composer({ terminal, gate, fresh, background }: { terminal: string; gate: Gate | null; fresh: boolean; background?: readonly Background[] }) {
  const connection = useConnection();
  const online = useConnectionStatus().kind === "online";
  const colors = useColors();
  const type = useTypeScale();
  const key = useChatKey(terminal);
  const text = useDraft(key);
  const pictures = usePictures(key);
  const [sheet, setSheet] = useState(false);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set by a send the bridge refused for text in the box that no meta had reported yet: the
  // notice shows it at once. Cleared by the next gate.
  const [refusedOver, setRefusedOver] = useState<string | null>(null);
  useEffect(() => setRefusedOver(null), [gate]);
  // A send the bridge couldn't finish (see UnfinishedSend), kept in the chat store so tab switches,
  // pane swaps and leaving the chat keep it. An unsent one ends when the box no longer holds it.
  const unfinished = useUnfinished(key);
  const unsent = unfinished?.kind === "unsent" ? unfinished : null;
  const kept = unfinished?.kind === "kept" ? unfinished : null;
  useEffect(() => {
    const u = getUnfinished(key);
    const s = getSession(terminal);
    if (u?.kind === "unsent" && unsentSettled(u, s.meta?.input ?? null, s.metaFresh)) setUnfinished(key, null);
  }, [key, terminal, gate, fresh, unfinished]);
  // A tap must not start a second send before React re-renders with `sending`.
  const inflight = useRef(false);

  // Text in Claude's input box (a grey suggestion or typed text) when that is all that's in the way.
  const draft = gateDraft(gate) ?? refusedOver;
  const closed = gate && !gate.ok && !draft ? gate.reason : null;
  const working = !!gate?.ok && gate.working;
  // Only a connection that isn't up reads as offline. A meta from before a re-watch keeps the
  // field as it was, and Send waits for the fresh one.
  const offline = !connection || !online;
  const hold = pictureHold(pictures);
  const canSend = hasMessage(text, pictures) && !closed && !offline && !!gate && fresh && !sending && !unsent;
  // A bridge from before 0.4.0 can't take pictures: no button at all, not a disabled one.
  const program = useAgent(terminal)?.program;
  const who = agentName(program);
  const picturesOn = useFeature("pictures") && takesPictures(program);
  const canAttach = attachAllowed({ feature: picturesOn, closed: !!closed, offline, pictures });
  // The text the notice shows, as of the last commit (what the person can have seen).
  const shown = useRef<string | null>(null);
  useEffect(() => {
    shown.current = draft;
  }, [draft]);

  const send = async () => {
    if (!connection || !canSend || inflight.current) return;
    const latest = getSession(terminal);
    const step = sendStep(latest.metaFresh ? gateDraft(latest.meta?.input ?? null) : draft, shown.current);
    if (step === "show-draft") {
      haptic("warning"); // the notice is rendering now; the next tap sends
      return;
    }
    inflight.current = true;
    const body = text.trim();
    const id = `s${++sendSeq}`;
    const sent = takePictures(key);
    const boxBefore = latest.meta?.input ?? null;
    const pending = { id, text: body, state: "sending" as const, baseline: countUserText(latest.blocks, body) };
    addPending(key, sent.length ? { ...pending, pictures: sent.map((p) => ({ uri: p.uri })) } : pending);
    setDraft(key, "");
    setSending(true);
    setError(null);
    const putBack = (picturesGone = false) => {
      updatePending(key, id, null);
      setDraft(key, body);
      // The bridge no longer has them (kept 7 days): failed, so a tap uploads them again.
      restorePictures(key, picturesGone ? sent.map((p) => ({ ...p, state: { kind: "failed", reason: "No longer on the computer" } as const })) : sent);
    };
    try {
      const g = await deliver(connection, terminal, body, step === "send-over-draft", attachmentIds(sent));
      // Unsent (it waits in the box: Enter sends it) or unconfirmed (it may have gone): kept
      // aside, never put back on its own, since a second send would paste it again.
      const now = getSession(terminal);
      const left = unfinishedAfter(g, { text: body, pictures: sent }, { before: boxBefore, now: now.meta?.input ?? null, fresh: now.metaFresh });
      if (g.ok) {
        setUnfinished(key, null);
        updatePending(key, id, { state: g.working ? "queued" : "sent" });
        haptic("success");
      } else if (left) {
        setUnfinished(key, left); // before the bubble goes, so its pictures' files stay
        updatePending(key, id, null);
        haptic("warning");
      } else {
        putBack();
        // Text appeared in the box after the tap: show it, don't report it as an error.
        if (g.draft) setRefusedOver(g.draft);
        else setError(g.reason);
        haptic("warning");
      }
    } catch (e) {
      const f = sendFailure(e, sent.length > 0);
      putBack(f.picturesGone);
      setError(f.reason);
      haptic("error");
    } finally {
      inflight.current = false;
      setSending(false);
    }
  };

  const pick = async (from: PictureSourceKind) => {
    setSheet(false);
    setError(null);
    const r = from === "photos" ? await pickFromPhotos(roomFor(getPictures(key))) : await takePhoto();
    if (!r.ok) {
      if (r.reason) setError(r.reason);
      return;
    }
    if (!connection) return;
    const added = attachPictures(connection, key, terminal, r.pictures, pictureWork);
    if (added < r.pictures.length) setError(`A message takes at most ${MAX_PICTURES} pictures`);
  };

  const stop = () => {
    haptic("warning");
    const Who = who.replace(/^t/, "T");
    Alert.alert(`Stop ${who}?`, program === "codex" || program === "antigravity" ? `${Who} stops the current step and waits for your next message.` : `${Who} stops the current step. The prompt it was working on goes back into its input box.`, [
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

  const note = error ?? closed ?? hold;
  const picturesFailed = pictures.some((p) => p.state.kind === "failed");
  const lineHeight = type.body.line;

  return (
    <View className="border-t border-border bg-screen px-3 pb-2 pt-2">
      <View className="w-full gap-2 self-center" style={{ maxWidth: BOTTOM_WIDTH }}>
        {fresh && !!background?.length && (
          <View accessible accessibilityLabel={`Running behind this chat: ${backgroundText(background)}`} className="flex-row items-center gap-1.5 px-1">
            <Icon icon={Icons.Layers} size={14} tone="fg-subtle" />
            <Text variant="label" tone="muted" numberOfLines={1} className="shrink">
              {backgroundText(background)}
            </Text>
          </View>
        )}
        {(!!draft || !!unsent) && !closed && (
          <DraftNotice
            terminal={terminal}
            draft={draft ?? unsent?.text ?? ""}
            unsent={unsent?.reason}
            onEntered={() => setUnfinished(key, null)}
            onClearing={() => {
              // Kept before the clear goes: the meta that shows the box empty can arrive before
              // the clear's answer, and would end the unsent message without a copy.
              const u = getUnfinished(key);
              if (u?.kind !== "unsent") return undefined;
              const kept = clearedUnsent(u);
              setUnfinished(key, kept);
              return () => {
                if (getUnfinished(key) === kept) setUnfinished(key, u);
              };
            }}
          />
        )}
        {!!kept && <KeptNotice kept={kept} onPutBack={() => putBackUnfinished(key)} onDismiss={() => setUnfinished(key, null)} />}
        {!!note && (
          <View className="min-h-8 flex-row items-center gap-2 px-1">
            {note === hold && !picturesFailed ? (
              <ActivityIndicator size={12} color={colors["fg-muted"]} />
            ) : (
              <Icon icon={error || note === hold ? Icons.AlertCircle : Icons.Info} size={14} tone={error || note === hold ? "error-text" : "fg-muted"} />
            )}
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
          <View className={cn("min-h-11 flex-1 rounded-[22px] border border-border bg-surface-2", closed && "opacity-60")}>
            {pictures.length > 0 && (
              <PictureStrip
                pictures={pictures}
                onRemove={(k) => removePicture(key, k)}
                onRetry={(k) => connection && retryPicture(connection, key, terminal, k, pictureWork)}
              />
            )}
            <View className="min-h-11 flex-row items-end pl-1 pr-1">
              {picturesOn && <AttachButton disabled={!canAttach} full={roomFor(pictures) === 0} onPress={() => setSheet(true)} />}
              <TextInput
                value={text}
                onChangeText={(t) => {
                  setDraft(key, t);
                  if (error) setError(null);
                }}
                editable={!closed && !offline}
                multiline
                placeholder={closed ? "Can't send right now" : offline ? "Connecting…" : pictures.length ? "Add a message" : working ? "Queue a message" : `Message ${who}`}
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
                  paddingLeft: picturesOn ? 4 : 12,
                  maxHeight: lineHeight * MAX_LINES + 20,
                }}
              />
              <SendButton working={working} sending={sending} enabled={canSend} onPress={send} />
            </View>
          </View>
          {working && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Stop ${who}`}
              disabled={stopping}
              onPress={stop}
              className="size-11 items-center justify-center rounded-full border border-border bg-surface-2 active:bg-surface-3"
            >
              {stopping ? <ActivityIndicator size={16} color={colors.fg} /> : <View className="size-3.5 rounded-[3px] bg-fg" />}
            </Pressable>
          )}
        </View>
      </View>
      <AttachSheet open={sheet} onClose={() => setSheet(false)} onPick={pick} />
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

const SUGGESTION_MS = 3500;

/** Quotes the text in Claude's input box, says a send clears it first, and offers to clear it now. */
/** `unsent`: the bridge's reason when the box holds a message it couldn't submit; the notice then
 *  offers Enter as well, and says Send waits. `onEntered`: Enter worked. `onClearing`: a clear
 *  starts; it returns what undoes it if the clear fails. */
function DraftNotice({
  terminal,
  draft,
  unsent,
  onEntered,
  onClearing,
}: {
  terminal: string;
  draft: string;
  unsent?: string;
  onEntered?: () => void;
  onClearing?: () => (() => void) | undefined;
}) {
  const connection = useConnection();
  const [clearing, setClearing] = useState(false);
  const [entering, setEntering] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // A clear that succeeded but left the text: it is Claude's grey suggestion, which an empty box
  // shows. The bridge reports a changed box within a meta tick (2 s) or so; text still there
  // after SUGGESTION_MS is taken for the suggestion.
  const [cleared, setCleared] = useState<string | null>(null);
  const [stayed, setStayed] = useState<string | null>(null);
  useEffect(() => {
    if (cleared === null) return;
    const t = setTimeout(() => setStayed(cleared), SUGGESTION_MS);
    return () => clearTimeout(t);
  }, [cleared]);
  const inflight = useRef(false);
  const suggestion = stayed === draft;

  const clear = async () => {
    if (!connection || inflight.current) return;
    inflight.current = true;
    setClearing(true);
    setFailed(null);
    const undo = onClearing?.();
    try {
      const r = await connection.clearDraft(terminal);
      if (r.ok) {
        haptic("success");
        setStayed(null);
        setCleared(draft);
      } else {
        undo?.();
        setFailed(r.reason);
        haptic("warning");
      }
    } catch (e) {
      undo?.();
      setFailed(e instanceof Error ? e.message : String(e));
      haptic("error");
    } finally {
      inflight.current = false;
      setClearing(false);
    }
  };

  const enter = async () => {
    if (!connection || inflight.current) return;
    inflight.current = true;
    setEntering(true);
    setFailed(null);
    try {
      const r = await connection.keys(terminal, ["enter"]);
      if (r.ok) {
        haptic("success");
        onEntered?.();
      } else {
        setFailed(r.reason);
        haptic("warning");
      }
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
      haptic("error");
    } finally {
      inflight.current = false;
      setEntering(false);
    }
  };

  return (
    <View className="gap-2 rounded-lg border border-border bg-surface px-3 py-2.5" accessibilityLiveRegion="polite">
      <View className="flex-row items-start gap-2">
        <View className="pt-0.5">
          <Icon icon={Icons.Info} size={14} tone="fg-muted" />
        </View>
        <Text variant="label" tone="muted" className="flex-1">
          {unsent ? `${unsent.replace(/\.$/, "")}. A new message can go once it's sent or cleared.` : (suggestion ? "That's Claude's grey suggestion: it stays in the box, and sending replaces it." : "Claude's input box has this text. Sending clears it first.")}
        </Text>
      </View>
      <View className="rounded-sm bg-surface-2 px-2.5 py-1.5">
        <Text variant="label" mono numberOfLines={2} accessibilityLabel={`Text in Claude's input box: ${draft}`}>
          {quoteDraft(draft)}
        </Text>
      </View>
      {!!failed && (
        <View className="flex-row items-start gap-2">
          <View className="pt-0.5">
            <Icon icon={Icons.AlertCircle} size={14} tone="error-text" />
          </View>
          <Text variant="label" tone="error" className="flex-1">
            {failed}
          </Text>
        </View>
      )}
      {unsent ? (
        <View className="flex-row flex-wrap gap-2">
          <Button label="Press Enter" size="sm" variant="primary" icon={ChatIcons.CornerDownLeft} loading={entering} disabled={!connection || clearing} onPress={enter} />
          <Button label="Clear it" size="sm" variant="secondary" icon={Icons.X} loading={clearing} disabled={!connection || entering} onPress={clear} />
        </View>
      ) : (
        !suggestion && <Button label="Clear it" size="sm" variant="secondary" icon={Icons.X} loading={clearing} disabled={!connection} onPress={clear} />
      )}
    </View>
  );
}

/** A send the bridge couldn't confirm, or an unsent one the owner cleared: the message is kept, and
 *  goes back into the field only on "Put back" (the owner checks the terminal first). */
function KeptNotice({ kept, onPutBack, onDismiss }: { kept: UnfinishedSend; onPutBack: () => { ok: true } | { ok: false; reason: string }; onDismiss: () => void }) {
  const [failed, setFailed] = useState<string | null>(null);
  const quote = quoteMessage(kept.text, kept.pictures.length);
  const putBack = () => {
    const r = onPutBack();
    if (r.ok) haptic("success");
    else {
      setFailed(r.reason);
      haptic("warning");
    }
  };
  return (
    <View className="gap-2 rounded-lg border border-border bg-surface py-2.5 pl-3 pr-1.5" accessibilityLiveRegion="polite">
      <View className="flex-row items-start gap-2">
        <View className="pt-0.5">
          <Icon icon={Icons.Info} size={14} tone="fg-muted" />
        </View>
        <Text variant="label" tone="muted" className="flex-1">
          {kept.reason}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={10} onPress={onDismiss} className="-my-1.5 size-8 items-center justify-center">
          <Icon icon={Icons.X} size={14} tone="fg-subtle" />
        </Pressable>
      </View>
      {!!quote && (
        <View className="mr-1.5 rounded-sm bg-surface-2 px-2.5 py-1.5">
          <Text variant="label" mono numberOfLines={2} accessibilityLabel={`The message: ${quote}`}>
            {quote}
          </Text>
        </View>
      )}
      {!!failed && (
        <View className="flex-row items-start gap-2 pr-1.5">
          <View className="pt-0.5">
            <Icon icon={Icons.AlertCircle} size={14} tone="error-text" />
          </View>
          <Text variant="label" tone="error" className="flex-1">
            {failed}
          </Text>
        </View>
      )}
      <View className="flex-row">
        <Button label="Put back" size="sm" variant="secondary" icon={ChatIcons.Undo2} onPress={putBack} />
      </View>
    </View>
  );
}
