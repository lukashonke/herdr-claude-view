// The card above the composer while Claude waits on a dialog: the question, what it is about,
// and one button per option. The bridge presses the option's key after herdr's quiet wait
// (about 3 s), so a pressed option shows progress and every button stays off until the next
// `meta` arrives. A refusal (409: "already answered", "The dialog changed") shows its reason and
// keeps the buttons off until the next `meta`: the bridge takes one answer per dialog screen.
//
// A dialog with several questions comes a step at a time: each answer brings the next `meta` with
// the next step (or the same one with a box ticked), the names of all steps stay on top, and the
// row under the options goes back and on. A free-text option is a text field with its own send
// button. When the dialog could not be read (`prompt: null`), the card offers the terminal screen
// instead.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";

import type { AnswerBody, Prompt, SessionMeta } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { agentName } from "@/features/inbox/model";
import { useConnection } from "@/state/connect";
import { useAgent } from "@/state/hooks";
import { useColors } from "@/theme/appearance";
import { Button, Icon, IconButton, Icons, Text, TextField } from "@/ui";
import { detailParts, isStepwise, PLAN_TITLE, stepActions } from "./prompt";

const LONG_DETAIL_LINES = 6;
const LONG_DETAIL_CHARS = 420;
/** A step that didn't change this long after an answer (going back from the first one, a key the
 *  dialog ignored) can be answered again. */
const STEP_WAIT_MS = 10_000;
const ANSWER_MAX = 2000;

/** `stale`: the meta is from before the current watch; the card stays (no layout jump) but its
 *  options wait for a fresh meta, since the dialog may have been answered at the desktop. */
export function BlockedCard({ terminal, meta, stale = false, onShowScreen, maxHeight }: { terminal: string; meta: SessionMeta; stale?: boolean; onShowScreen: () => void; maxHeight: number }) {
  const p = meta.prompt;
  const who = agentName(useAgent(terminal)?.program).replace(/^t/, "T");
  if (!p)
    return (
      <View className="mx-3 my-2 flex-row items-center gap-3 rounded-lg border border-blocked/30 bg-blocked-soft px-3.5 py-3">
        <Icon icon={Icons.AlertTriangle} size={18} tone="blocked-text" />
        <View className="min-w-0 flex-1">
          <Text variant="label" weight="semibold" tone="blocked">
            {who} is waiting in the terminal
          </Text>
          <Text variant="label" tone="blocked" className="opacity-90">
            This dialog can't be answered here. Answer it on the screen.
          </Text>
        </View>
        <Button label="Screen" icon={Icons.Terminal} size="sm" variant="secondary" onPress={onShowScreen} />
      </View>
    );
  return <PromptCard terminal={terminal} meta={meta} prompt={p} stale={stale} maxHeight={maxHeight} />;
}

function PromptCard({ terminal, meta, prompt: p, stale, maxHeight }: { terminal: string; meta: SessionMeta; prompt: Prompt; stale: boolean; maxHeight: number }) {
  const who = agentName(useAgent(terminal)?.program).replace(/^t/, "T");
  const connection = useConnection();
  const colors = useColors();
  // The option being answered, and the meta it was answered against: a newer meta ends it.
  const [answering, setAnswering] = useState<{ what: string; meta: SessionMeta } | null>(null);
  // What is typed into the free-text options, by their place in the list (ids change every step).
  const [texts, setTexts] = useState<Record<number, string>>({});
  // The meta whose answer the bridge refused: retrying the same dialog only gets refused again.
  const [refused, setRefused] = useState<SessionMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  // Set synchronously, so a double tap can't send two answers before the next render.
  const sending = useRef(false);
  useEffect(() => {
    if (answering && answering.meta !== meta) setAnswering(null);
  }, [meta, answering]);
  useEffect(() => {
    setError(null);
    setExpanded(false);
    setTexts({});
  }, [p.title, p.detail]);
  const stepwise = isStepwise(p);
  useEffect(() => {
    if (!answering || !stepwise) return;
    const t = setTimeout(() => setAnswering((a) => (a === answering ? null : a)), STEP_WAIT_MS);
    return () => clearTimeout(t);
  }, [answering, stepwise]);

  const waiting = !!answering && answering.meta === meta;
  const busy = waiting || refused === meta;
  const { label, code, note } = detailParts(p);
  // The longer part collapses; a short command above a long plan stays whole.
  const isLong = (s: string | null) => !!s && (s.split("\n").length > LONG_DETAIL_LINES || s.length > LONG_DETAIL_CHARS);
  const long = isLong(code) || isLong(note);
  const clamp = (s: string | null) => (isLong(s) && !expanded ? LONG_DETAIL_LINES : undefined);

  const actions = stepActions(p);
  // The keyboard takes the room the card had: once it is up, the field (at the end of the card)
  // is scrolled back into view.
  const scroll = useRef<ScrollViewInstance>(null);
  const showField = () => {
    for (const ms of [120, 400]) setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), ms);
  };

  const answer = async (body: AnswerBody) => {
    if (!connection || busy || stale || sending.current) return;
    sending.current = true;
    haptic("tap");
    setError(null);
    setAnswering({ what: "move" in body ? body.move : body.option, meta });
    try {
      const r = await connection.answer(terminal, body);
      if (r.ok) haptic("success");
      else {
        setAnswering(null);
        setRefused(meta);
        setError(r.reason);
        haptic("error");
      }
    } catch (e) {
      // The request didn't get through (network, timeout): trying again is fine.
      setAnswering(null);
      setError(e instanceof Error ? e.message : String(e));
      haptic("error");
    } finally {
      sending.current = false;
    }
  };

  return (
    <View className="mx-3 my-2 shrink overflow-hidden rounded-lg border border-blocked/35 bg-surface" style={maxHeight > 0 ? { maxHeight } : undefined}>
      <View className="flex-row items-center gap-2 bg-blocked-soft px-3.5 py-2">
        <Icon icon={Icons.AlertTriangle} size={14} tone="blocked-text" />
        <Text variant="caption" weight="semibold" tone="blocked">
          {p.kind === "question" ? `${who} asks` : p.title === PLAN_TITLE ? "Plan ready" : "Needs your permission"}
        </Text>
      </View>
      <ScrollView ref={scroll} nestedScrollEnabled bounces={false} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-2.5 px-3.5 pb-3.5 pt-3">
        {!!p.steps && <Steps steps={p.steps} />}
        <Text weight="semibold">{p.title}</Text>
        {(!!code || !!note) && (
          <View className="gap-1.5">
            {(!!label || !!note) && (
              <View className="gap-0.5">
                {!!label && (
                  <Text variant="caption" weight="semibold" tone="subtle">
                    {label}
                  </Text>
                )}
                {!!note && (
                  <Text selectable variant="label" tone="muted" numberOfLines={clamp(note)}>
                    {note}
                  </Text>
                )}
              </View>
            )}
            {!!code && (
              <View className="rounded-md bg-code-bg px-3 py-2">
                <Text selectable variant="code" tone="muted" numberOfLines={clamp(code)}>
                  {code}
                </Text>
              </View>
            )}
            {long && (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setExpanded((x) => !x)} className="min-h-8 justify-center self-start">
                <Text variant="label" weight="medium" tone="accent">
                  {expanded ? "Show less" : "Show all"}
                </Text>
              </Pressable>
            )}
          </View>
        )}
        <View className="gap-2">
          {p.options.map((o, i) => {
            const pressed = answering?.what === o.id && waiting;
            if (o.input) {
              const text = texts[i] ?? o.value ?? "";
              const line = text.replace(/[\r\n]+/g, " ").trim();
              // Emptied: takes a typed answer back. Nothing typed and nothing to take back: off.
              const can = !busy && !stale && (!!line || !!o.value) && line !== (o.value ?? "");
              const submit = () => can && answer({ option: o.id, text: line });
              return (
                <TextField
                  key={i}
                  value={text}
                  onChangeText={(t) => setTexts((all) => ({ ...all, [i]: t }))}
                  placeholder={o.label}
                  accessibilityLabel={o.label}
                  maxLength={ANSWER_MAX}
                  editable={!busy && !stale}
                  returnKeyType="send"
                  submitBehavior="blurAndSubmit"
                  onSubmitEditing={submit}
                  onFocus={showField}
                  className={cn(busy && !pressed && "opacity-50")}
                  trailing={
                    pressed ? (
                      <View className="size-11 items-center justify-center">
                        <ActivityIndicator size={14} color={colors.fg} />
                      </View>
                    ) : (
                      <IconButton icon={o.checked !== undefined ? Icons.Check : Icons.ArrowUp} label={o.checked !== undefined ? "Add this answer" : "Send this answer"} size={18} disabled={!can} tone={can ? "accent-text" : "fg-subtle"} onPress={submit} />
                    )
                  }
                />
              );
            }
            const box = o.checked !== undefined;
            // In a list of boxes the tick says what is chosen; the cursor means nothing on a phone.
            const on = box ? !!o.checked : o.selected && !stepwise;
            return (
              <Pressable
                key={o.id}
                accessibilityRole={box ? "checkbox" : "button"}
                accessibilityLabel={o.description ? `${o.label}. ${o.description}` : o.label}
                accessibilityState={{ disabled: busy || stale, busy: pressed, ...(box ? { checked: !!o.checked } : { selected: on }) }}
                // Off, not dimmed, while stale: the fresh meta comes within a moment.
                disabled={busy || stale}
                onPress={() => answer({ option: o.id })}
                className={cn(
                  "min-h-11 flex-row items-center gap-3 rounded-md border px-3 py-2.5",
                  on ? "border-accent bg-accent-soft" : "border-border bg-surface-2",
                  busy && !pressed && "opacity-50",
                  "active:opacity-80",
                )}
              >
                <View className={cn("size-6 items-center justify-center", box ? "rounded-sm border" : "rounded-full", box ? (on ? "border-accent bg-accent" : "border-border-strong bg-surface") : on ? "bg-accent" : "bg-surface-3")}>
                  {pressed ? (
                    <ActivityIndicator size={12} color={on ? colors["accent-fg"] : colors.fg} />
                  ) : box ? (
                    on && <Icon icon={Icons.Check} size={14} tone="accent-fg" />
                  ) : (
                    <Text variant="caption" weight="semibold" tone={on ? "on-accent" : "muted"}>
                      {i + 1}
                    </Text>
                  )}
                </View>
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text variant="label" weight={on ? "semibold" : "medium"} tone={on ? "accent" : "default"}>
                    {o.label}
                  </Text>
                  {!!o.description && (
                    <Text variant="caption" tone="muted">
                      {o.description}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>
        {(actions.back || !!actions.next) && (
          <View className="flex-row items-center justify-between gap-2">
            {actions.back ? (
              <Button label="Back" icon={Icons.ChevronLeft} size="sm" variant="ghost" disabled={busy || stale} loading={answering?.what === "back" && waiting} onPress={() => answer({ move: "back" })} />
            ) : (
              <View />
            )}
            {!!actions.next && (
              <Button
                label={actions.next}
                size="sm"
                variant={actions.next === "Skip" ? "ghost" : "primary"}
                disabled={busy || stale}
                loading={answering?.what === "next" && waiting}
                onPress={() => answer({ move: "next" })}
              />
            )}
          </View>
        )}
        {waiting && (
          <Text variant="caption" tone="subtle">
            {stepwise ? "Answering… the next step comes in a few seconds." : `Answering… ${who} picks it up in a few seconds.`}
          </Text>
        )}
        {!!error && (
          <View className="flex-row items-center gap-2">
            <Icon icon={Icons.AlertCircle} size={14} tone="error-text" />
            <Text variant="label" tone="error" className="flex-1">
              {error}
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/** The names of a dialog's steps, the answered ones ticked. Which one is on screen the terminal
 *  shows by color only, so it isn't marked here. */
function Steps({ steps }: { steps: NonNullable<Prompt["steps"]> }) {
  return (
    <View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-1" accessibilityLabel={`Steps: ${steps.map((s) => (s.done ? `${s.label}, answered` : s.label)).join("; ")}`}>
      {steps.map((s, i) => (
        <View key={i} className="flex-row items-center gap-1.5">
          {i > 0 && <Icon icon={Icons.ChevronRight} size={12} tone="fg-subtle" />}
          <View className={cn("min-h-6 flex-row items-center gap-1 rounded-full px-2", s.done ? "bg-accent-soft" : "bg-surface-2")}>
            {s.done && <Icon icon={Icons.Check} size={11} tone="accent-text" />}
            <Text variant="caption" weight="medium" tone={s.done ? "accent" : "muted"} numberOfLines={1}>
              {s.label}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}
