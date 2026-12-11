// New terminal: a plain shell in a new desktop tab of a space, with an optional line typed into it
// (the last one comes back). Start asks the bridge, then waits for the terminal in the agents list
// and opens it where the person asked, however long that takes; past ARRIVE_MS it says it is slow.
// Once the bridge has started it, Start is not offered again (a retry would start a second
// shell); only a refusal or a request that didn't get through offers it, with the reason.
import { useEffect, useState } from "react";
import { View } from "react-native";

import { SpaceAvatar } from "@/features/inbox/SpaceRows";
import { haptic } from "@/lib/haptics";
import { getConnection } from "@/state/connect";
import { useAgents } from "@/state/hooks";
import { useTypeScale } from "@/theme/appearance";
import { Banner, Button, Icons, Sheet, Text, TextField } from "@/ui";
import { RunPresets } from "./RunPresets";
import { answered, canStart, check, IDLE, RUN_MAX, runLine, started, type Launch } from "./newTerminal";
import { useNewTerminal, type NewTerminalTarget } from "./newTerminalStore";

export function NewTerminalSheet() {
  const live = useNewTerminal((s) => s.target);
  const close = useNewTerminal((s) => s.close);
  // Keep the last target while the sheet slides away.
  const [target, setTarget] = useState<NewTerminalTarget | null>(null);
  useEffect(() => {
    if (live) setTarget(live);
  }, [live]);
  return (
    <Sheet open={!!live} onClose={close} title="New terminal">
      {target && <Body key={target.space.key + String(!!live)} target={target} onClose={close} />}
    </Sheet>
  );
}

function Body({ target, onClose }: { target: NewTerminalTarget; onClose: () => void }) {
  const lastRun = useNewTerminal((s) => s.lastRun);
  const setLastRun = useNewTerminal((s) => s.setLastRun);
  const [run, setRun] = useState(lastRun);
  const [launch, setLaunch] = useState<Launch>(IDLE);
  const { byTerminal } = useAgents();
  const type = useTypeScale();
  const busy = !canStart(launch) && launch.phase !== "arrived";
  const slow = (launch.phase === "starting" || launch.phase === "waiting") && launch.slow;

  const start = async () => {
    if (!canStart(launch)) return;
    const line = runLine(run);
    setLastRun(line ?? "");
    setLaunch(started(Date.now()));
    const conn = getConnection();
    const r = conn ? await conn.newTerminal(target.space.key, line ? { run: line } : undefined) : { ok: false as const, reason: "Not connected to the computer" };
    setLaunch((l) => answered(l, r.ok ? { ok: true, id: r.terminal } : r));
  };

  // Arrived once the agents list has it; a clock tick says when it takes longer than usual.
  useEffect(() => {
    setLaunch((l) => check(l, (id) => !!byTerminal[id], Date.now()));
  }, [byTerminal]);
  useEffect(() => {
    if (!busy) return;
    const tick = setInterval(() => setLaunch((l) => check(l, (id) => !!byTerminal[id], Date.now())), 1000);
    return () => clearInterval(tick);
  }, [busy, byTerminal]);
  useEffect(() => {
    if (launch.phase === "failed") haptic("error");
    if (launch.phase !== "arrived") return;
    haptic("success");
    onClose();
    target.go(launch.id);
  }, [launch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Progress takes the help line's place, so nothing moves while it starts.
  const line = slow
    ? "Taking longer than usual. It opens here when it shows up in Herdr."
    : launch.phase === "starting"
      ? "Starting the terminal…"
      : launch.phase === "waiting"
        ? "Waiting for it to show up in Herdr…"
        : "Typed into the terminal once it is ready, such as claude.";
  return (
    <View className="gap-4 pb-1 pt-2">
      <View className="flex-row items-center gap-2.5" accessible accessibilityLabel={`In ${target.space.name}`}>
        <SpaceAvatar space={target.space} size={24} outlined={false} />
        <Text weight="medium" numberOfLines={1} className="shrink">
          {target.space.name}
        </Text>
      </View>
      <View className="gap-1.5">
        <TextField
          label="Run"
          value={run}
          onChangeText={setRun}
          placeholder="Nothing, just a shell"
          mono
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          maxLength={RUN_MAX}
          returnKeyType="go"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={start}
          editable={!busy}
          accessibilityHint="Typed into the terminal once it is ready, such as claude"
        />
        <RunPresets value={run} onPick={setRun} disabled={busy} />
        {/* Two lines tall whatever it says, so the sheet keeps its height. */}
        <Text variant="label" tone="muted" numberOfLines={2} accessibilityLiveRegion="polite" style={{ minHeight: type.label.line * 2 }}>
          {line}
        </Text>
      </View>
      {launch.phase === "failed" && <Banner tone="error" title="Couldn't open the terminal" message={launch.reason} />}
      <View className="flex-row justify-end gap-2">
        {/* Closing while it starts stops nothing: the terminal still shows up in the list. */}
        <Button label={slow ? "Close" : "Cancel"} variant="secondary" onPress={onClose} />
        <Button label="Start" variant="primary" icon={Icons.Terminal} loading={busy} onPress={start} />
      </View>
    </View>
  );
}
