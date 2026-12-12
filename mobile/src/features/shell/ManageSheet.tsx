// Rename or close a space or a tab on the computer. A menu first (with what the long press used
// to do on top: a new terminal, or opening beside), then a name field or a confirmation: closing
// ends the terminals inside, and the desktop doesn't ask again. The list and the tabs follow on
// their own once the computer reports the change.
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { View } from "react-native";

import type { ManageBody } from "@/client/protocol";
import { agentReference, isShell } from "@/features/inbox/model";
import { SpaceAvatar } from "@/features/inbox/SpaceRows";
import { haptic } from "@/lib/haptics";
import { getConnection } from "@/state/connect";
import { useAgents } from "@/state/hooks";
import { Banner, Button, Icon, Icons, ListRow, Sheet, Text, TextField } from "@/ui";
import { goHome } from "@/navigation";
import { firstTerminalNow } from "./pane";
import { usePanes } from "./paneStore";
import { closeWarning, MANAGE_NAME_MAX, manageName } from "./manage";
import { useManage, type ManageMode, type ManageTarget } from "./manageStore";

export function ManageSheet() {
  const live = useManage((s) => s.target);
  const close = useManage((s) => s.close);
  // Keep the last target while the sheet slides away.
  const [target, setTarget] = useState<ManageTarget | null>(null);
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (!live) return;
    setTarget(live);
    setOpened((n) => n + 1);
  }, [live]);
  return (
    <Sheet open={!!live} onClose={close}>
      {target && <Body key={opened} target={target} onClose={close} />}
    </Sheet>
  );
}

/** The panes that showed a closed terminal let go of it: the second pane closes, the first goes
 *  back to the list. */
function leaveClosed(terminals: string[]) {
  const { second, setSecond } = usePanes.getState();
  if (second && terminals.includes(second.terminal)) setSecond(null);
  const first = firstTerminalNow();
  if (first && terminals.includes(first)) goHome();
}

function Body({ target, onClose }: { target: ManageTarget; onClose: () => void }) {
  const { list, byTerminal } = useAgents();
  const [mode, setMode] = useState<ManageMode>(target.mode ?? "menu");
  const agent = target.kind === "tab" ? byTerminal[target.terminal] : undefined;
  const [copied, setCopied] = useState(false);
  const inside = target.kind === "space" ? list.filter((a) => a.spaceId === target.space.key) : agent ? [agent] : [];
  const working = inside.filter((a) => a.state === "working").length;
  const what = target.kind === "space" ? "space" : "tab";
  // As they were when the sheet opened: the tab's agent may leave the list while it is up.
  const [title] = useState(target.kind === "space" ? target.space.name : (agent?.title ?? "This tab"));
  const [current] = useState(target.kind === "space" ? target.space.name : (agent?.tab ?? ""));
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (body: ManageBody) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const conn = getConnection();
      const r = !conn ? { ok: false as const, reason: "Not connected to the computer" } : target.kind === "space" ? await conn.manageSpace(target.space.key, body) : await conn.manageTab(target.terminal, body);
      if (r.ok) {
        haptic("success");
        onClose();
        if (body.op === "close") leaveClosed(inside.map((a) => a.terminal));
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
  const go = (m: ManageMode) => {
    setError(null);
    setMode(m);
  };
  const then = (act: () => void) => () => {
    onClose();
    act();
  };

  return (
    <View className="pb-1">
      <View className="flex-row items-center gap-2.5 pb-3">
        {target.kind === "space" && <SpaceAvatar space={target.space} size={24} outlined={false} />}
        <Text variant="headline" numberOfLines={2} className="shrink">
          {title}
        </Text>
      </View>

      {mode === "menu" && (
        <View className="-mx-5">
          {target.kind === "space" && target.newTerminal && (
            <ListRow title="New terminal" subtitle="A shell in a new tab of this space" leading={<Icon icon={Icons.Plus} tone="fg-muted" />} className="px-5" onPress={then(target.newTerminal)} />
          )}
          {target.kind === "tab" && target.beside && (
            <ListRow title="Open beside" subtitle="Next to the agent on screen" leading={<Icon icon={Icons.Columns2} tone="fg-muted" />} className="px-5" onPress={then(target.beside)} />
          )}
          {agent && !isShell(agent) && (
            <ListRow
              title={copied ? "Copied" : "Copy reference"}
              subtitle="Paste it into a message to point another agent at this one"
              leading={<Icon icon={copied ? Icons.Check : Icons.AtSign} tone={copied ? "done-text" : "fg-muted"} />}
              className="px-5"
              onPress={async () => {
                await Clipboard.setStringAsync(agentReference(agent));
                haptic("success");
                setCopied(true);
                setTimeout(onClose, 650);
              }}
            />
          )}
          <ListRow title={`Rename ${what}…`} leading={<Icon icon={Icons.Pencil} tone="fg-muted" />} className="px-5" onPress={() => go("rename")} />
          <ListRow
            title={`Close ${what}…`}
            destructive
            leading={<Icon icon={Icons.X} tone="error-text" />}
            className="px-5"
            onPress={() => {
              haptic("warning");
              go("close");
            }}
          />
        </View>
      )}

      {mode === "rename" && (
        <View className="gap-4 pt-1">
          <View className="gap-1.5">
            <TextField
              label="Name"
              value={name}
              onChangeText={setName}
              placeholder={target.kind === "space" ? "Its folder's name" : "Its number"}
              autoFocus
              autoCorrect={false}
              spellCheck={false}
              maxLength={MANAGE_NAME_MAX}
              returnKeyType="done"
              submitBehavior="blurAndSubmit"
              onSubmitEditing={() => void run({ op: "rename", name: manageName(name) })}
              editable={!busy}
            />
            <Text variant="label" tone="muted">
              {target.kind === "space" ? "Renamed on the computer too. Left empty, it is called after its folder again." : "Renamed on the computer too. Left empty, the tab goes by its number again."}
            </Text>
          </View>
          {!!error && <Banner tone="error" title={`Couldn't rename the ${what}`} message={error} />}
          <View className="flex-row justify-end gap-2">
            <Button label="Cancel" variant="secondary" onPress={onClose} />
            <Button label="Rename" variant="primary" loading={busy} disabled={manageName(name) === current} onPress={() => void run({ op: "rename", name: manageName(name) })} />
          </View>
        </View>
      )}

      {mode === "close" && (
        <View className="gap-3 pt-1">
          <Text weight="medium">{`Close this ${what}?`}</Text>
          <Text tone="muted">{closeWarning(what, inside.length, working)}</Text>
          {!!error && <Banner tone="error" title={`Couldn't close the ${what}`} message={error} />}
          <View className="flex-row justify-end gap-2 pt-1">
            <Button label="Cancel" variant="secondary" onPress={onClose} />
            <Button label={`Close ${what}`} variant="danger" icon={Icons.X} loading={busy} onPress={() => void run({ op: "close" })} />
          </View>
        </View>
      )}
    </View>
  );
}
