// New space: a folder on the computer becomes a Herdr space with a plain shell in it. Two steps
// in one sheet: walk the computer's folders to the one the space is for (it opens where the last
// space's folder was, with the places the open spaces live in one tap away), then an optional
// name and a line to run. Create asks the bridge, then waits for the shell in the agents list and
// opens it, as a new terminal does (newTerminal.ts): once the bridge has made the space, Create
// is not offered again.
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, ScrollView, useWindowDimensions, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Folders } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { getConnection } from "@/state/connect";
import { useAgents } from "@/state/hooks";
import { useColors, useTypeScale } from "@/theme/appearance";
import { Banner, Button, Chip, Icon, IconButton, Icons, Sheet, Text, TextField } from "@/ui";
import { childPath, folderName, matchFolders, NAME_MAX, nameLine, parentPath, placeLabel, tilde } from "./newSpace";
import { useNewSpace, type NewSpaceTarget } from "./newSpaceStore";
import { RunPresets } from "./RunPresets";
import { answered, canStart, check, IDLE, RUN_MAX, runLine, started, type Launch } from "./newTerminal";
import { useNewTerminal } from "./newTerminalStore";

const ROW = 48;
/** The folder list's height: five rows and half of a sixth, so more below shows. */
const LIST = ROW * 5.5;
/** Everything in the picker but the list: the sheet's handle and title, the path, the places, the
 *  field, the buttons and the gaps between them. */
const PICKER_CHROME = 316;

export function NewSpaceSheet() {
  const live = useNewSpace((s) => s.target);
  const close = useNewSpace((s) => s.close);
  // Keep the last target while the sheet slides away.
  const [target, setTarget] = useState<NewSpaceTarget | null>(null);
  useEffect(() => {
    if (live) setTarget(live);
  }, [live]);
  return (
    <Sheet open={!!live} onClose={close} title="New space">
      {target && <Body key={String(!!live)} target={target} onClose={close} />}
    </Sheet>
  );
}

function Body({ target, onClose }: { target: NewSpaceTarget; onClose: () => void }) {
  const [folder, setFolder] = useState<{ path: string; home: string } | null>(null);
  // The picker stays mounted under the details, so "Change" comes back to where it was.
  return (
    <>
      <View style={folder ? { display: "none" } : undefined}>
        <FolderPicker onPick={(path, home) => setFolder({ path, home })} onClose={onClose} />
      </View>
      {folder && <Details folder={folder.path} home={folder.home} target={target} onChange={() => setFolder(null)} onClose={onClose} />}
    </>
  );
}

function useKeyboardHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

function FolderPicker({ onPick, onClose }: { onPick: (path: string, home: string) => void; onClose: () => void }) {
  const colors = useColors();
  const lastPlace = useNewSpace((s) => s.lastPlace);
  const [listing, setListing] = useState<Folders | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const asked = useRef(0);
  const scroll = useRef<ScrollViewInstance>(null);

  // The last answer asked for wins; an earlier one that comes late is dropped.
  const load = useCallback(async (path?: string, orHome = false) => {
    const id = ++asked.current;
    setLoading(true);
    setError(null);
    const conn = getConnection();
    const down = { ok: false as const, reason: "Not connected to the computer" };
    let r = conn ? await conn.folders(path) : down;
    // The remembered place may be gone, or belong to another computer.
    if (!r.ok && orHome && conn) r = await conn.folders();
    if (id !== asked.current) return;
    setLoading(false);
    if (!r.ok) return setError(r.reason);
    setListing(r.folders);
    setQuery("");
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  useEffect(() => {
    void load(lastPlace ?? undefined, !!lastPlace);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (path: string) => {
    haptic("select");
    void load(path);
  };

  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const listHeight = Math.max(ROW * 2, Math.min(LIST, height - insets.top - 24 - keyboard - PICKER_CHROME));

  const home = listing?.home ?? "";
  const shown = listing ? matchFolders(listing.folders, query) : [];
  const places = listing ? [listing.home, ...listing.places] : [];
  return (
    <View className="gap-3 pb-1 pt-1">
      <View className="-ml-2.5 flex-row items-center gap-1">
        <IconButton
          icon={Icons.CornerLeftUp}
          label={listing?.parent ? `Up to ${folderName(listing.parent)}` : "Up"}
          disabled={!listing?.parent || loading}
          onPress={() => listing?.parent && void load(listing.parent)}
        />
        <Text mono numberOfLines={1} ellipsizeMode="head" className="min-w-0 flex-1" accessibilityLabel={listing ? `In ${tilde(listing.path, home)}` : undefined}>
          {listing ? tilde(listing.path, home) : " "}
        </Text>
        {loading && <ActivityIndicator size="small" color={colors["fg-subtle"]} />}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" className="-mx-5 grow-0" contentContainerClassName="gap-2 px-5" style={{ minHeight: 32 }}>
        {places.map((p) => (
          <Chip key={p} label={placeLabel(p, home)} icon={p === home ? Icons.House : Icons.Folder} selected={listing?.path === p} onPress={() => go(p)} />
        ))}
      </ScrollView>
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder="Find a folder here"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        returnKeyType="search"
        accessibilityLabel="Find a folder here"
        trailing={query ? <IconButton icon={Icons.X} label="Clear" size={18} onPress={() => setQuery("")} /> : undefined}
      />
      <View style={{ height: listHeight }} className="-mx-5 border-y border-border">
        {error ? (
          <View className="flex-1 justify-center px-5">
            <Banner tone="error" title="Couldn't list the folders" message={error} action={{ label: "Try again", onPress: () => void load(listing?.path) }} />
          </View>
        ) : !listing ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={colors["fg-subtle"]} />
          </View>
        ) : shown.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-1 px-8">
            <Text tone="muted" className="text-center">
              {query.trim() ? "No folder here matches that" : "No folders in here"}
            </Text>
            {!query.trim() && (
              <Text variant="label" tone="subtle" className="text-center">
                The space can still go in this one.
              </Text>
            )}
          </View>
        ) : (
          <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {shown.map((name) => (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityLabel={name}
                accessibilityHint="Opens the folder"
                onPress={() => go(childPath(listing.path, name))}
                android_ripple={{ color: colors["surface-3"] }}
                style={{ minHeight: ROW }}
                className="flex-row items-center gap-3 px-5"
              >
                <Icon icon={Icons.Folder} size={18} tone="fg-muted" />
                <Text numberOfLines={1} className="min-w-0 flex-1">
                  {name}
                </Text>
                <Icon icon={Icons.ChevronRight} size={16} tone="fg-subtle" />
              </Pressable>
            ))}
            {listing.more && (
              <Text variant="label" tone="subtle" className="px-5 py-3">
                Only the first {listing.folders.length} folders are listed.
              </Text>
            )}
          </ScrollView>
        )}
      </View>
      <View className="flex-row justify-end gap-2">
        <Button label="Cancel" variant="secondary" onPress={onClose} />
        <Button label={listing ? `Use ${placeLabel(listing.path, home)}` : "Use this folder"} variant="primary" disabled={!listing || loading} onPress={() => listing && onPick(listing.path, listing.home)} />
      </View>
    </View>
  );
}

function Details({ folder, home, target, onChange, onClose }: { folder: string; home: string; target: NewSpaceTarget; onChange: () => void; onClose: () => void }) {
  const lastRun = useNewTerminal((s) => s.lastRun);
  const setLastRun = useNewTerminal((s) => s.setLastRun);
  const setLastPlace = useNewSpace((s) => s.setLastPlace);
  const [name, setName] = useState("");
  const [run, setRun] = useState(lastRun);
  const [launch, setLaunch] = useState<Launch>(IDLE);
  const { byTerminal } = useAgents();
  const type = useTypeScale();
  const busy = !canStart(launch) && launch.phase !== "arrived";
  const slow = (launch.phase === "starting" || launch.phase === "waiting") && launch.slow;

  const create = async () => {
    if (!canStart(launch)) return;
    Keyboard.dismiss();
    const line = runLine(run);
    const called = nameLine(name);
    setLastRun(line ?? "");
    setLaunch(started(Date.now()));
    const conn = getConnection();
    const r = conn ? await conn.newSpace(folder, { ...(called ? { name: called } : {}), ...(line ? { run: line } : {}) }) : { ok: false as const, reason: "Not connected to the computer" };
    if (r.ok) setLastPlace(parentPath(folder) ?? folder);
    setLaunch((l) => answered(l, r.ok ? { ok: true, id: r.terminal } : { ok: false, reason: r.reason || "Herdr didn't make the space." }));
  };

  // Arrived once the agents list has the space's shell; a clock tick says when it takes long.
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
      ? "Making the space…"
      : launch.phase === "waiting"
        ? "Waiting for it to show up in Herdr…"
        : "Typed into the space's terminal once it is ready, such as claude.";
  return (
    <View className="gap-4 pb-1 pt-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`In ${tilde(folder, home)}. Change folder`}
        disabled={busy}
        onPress={() => {
          haptic("tap");
          onChange();
        }}
        className="min-h-14 flex-row items-center gap-3 rounded-lg bg-surface-2 px-3.5 py-2 active:opacity-75"
      >
        <Icon icon={Icons.Folder} size={18} tone="fg-muted" />
        <View className="min-w-0 flex-1">
          <Text weight="medium" numberOfLines={1}>
            {folderName(folder)}
          </Text>
          <Text variant="label" tone="muted" mono numberOfLines={1} ellipsizeMode="head">
            {tilde(folder, home)}
          </Text>
        </View>
        {!busy && (
          <Text variant="label" weight="medium" tone="accent">
            Change
          </Text>
        )}
      </Pressable>
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder={folderName(folder)}
        autoCorrect={false}
        spellCheck={false}
        maxLength={NAME_MAX}
        returnKeyType="next"
        editable={!busy}
        accessibilityHint="Called after its folder when left empty"
      />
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
          onSubmitEditing={create}
          editable={!busy}
          accessibilityHint="Typed into the space's terminal once it is ready, such as claude"
        />
        <RunPresets value={run} onPick={setRun} disabled={busy} />
        {/* Two lines tall whatever it says, so the sheet keeps its height. */}
        <Text variant="label" tone="muted" numberOfLines={2} accessibilityLiveRegion="polite" style={{ minHeight: type.label.line * 2 }}>
          {line}
        </Text>
      </View>
      {launch.phase === "failed" && <Banner tone="error" title="Couldn't make the space" message={launch.reason} />}
      <View className="flex-row justify-end gap-2">
        {/* Closing while it starts stops nothing: the space still shows up in the list. */}
        <Button label={slow ? "Close" : "Cancel"} variant="secondary" onPress={onClose} />
        <Button label="Create" variant="primary" icon={Icons.FolderPlus} loading={busy} onPress={create} />
      </View>
    </View>
  );
}
