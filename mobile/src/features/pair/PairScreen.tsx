// Pair a computer: scan the QR code that `herdr-claude-view pair` shows, paste its link, or open
// the link (herdrchat://pair?...) which lands here with the params. Nothing is saved until the
// bridge answers /m/health with that token AND the person confirms, so a stray link can't
// silently point the app at someone else's bridge. The confirmation leads with the address (a
// link's name is whatever its author typed), warns about addresses outside the local network or
// Tailscale and about a familiar name at a new address, and holds the Pair button for a moment
// whenever the link changes, so a link opened from elsewhere can't swap in under a tap.
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Image, View } from "react-native";

import { bridgeRequest, defaultDeps } from "@/client/bridge";
import { RequestError } from "@/client/connection";
import type { Health } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { hostPort, pairingWarnings, parsePairingLink, type PairingLink } from "@/lib/pairing";
import { goHome } from "@/navigation";
import { saveMachine, setActive, useMachines } from "@/state/machines";
import { Banner, Button, Card, Icon, IconButton, Icons, Screen, Text, TextField } from "@/ui";
import { QrScannerSheet } from "./QrScannerSheet";

type Check = { phase: "idle" } | { phase: "checking" } | { phase: "failed"; title: string; message: string };

/** How long the Pair button stays off after the link on screen changed. */
const ARM_MS = 900;

export function PairScreen() {
  const params = useLocalSearchParams<{ url?: string; token?: string; name?: string }>();
  const hasMachines = useMachines((s) => s.machines.length > 0 || s.active !== null);
  const machines = useMachines((s) => s.machines);
  const [text, setText] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [link, setLink] = useState<PairingLink | null>(null);
  const [check, setCheck] = useState<Check>({ phase: "idle" });
  const [scanning, setScanning] = useState(false);
  const handled = useRef("");
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    if (!link) return;
    const t = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(t);
  }, [link]);

  // A deep link (or a scan) fills in the link and asks for confirmation.
  useEffect(() => {
    if (!params.url && !params.token) return;
    const key = `${params.url}|${params.token}`;
    if (handled.current === key) return;
    handled.current = key;
    const r = parsePairingLink({ url: params.url, token: params.token, name: params.name });
    setCheck({ phase: "idle" });
    if (r.ok) setLink(r.link);
    else (setLink(null), setInputError(r.reason));
  }, [params.url, params.token, params.name]);

  const applyText = (value: string) => {
    const r = parsePairingLink(value);
    if (r.ok) {
      setInputError(null);
      setLink(r.link);
      setCheck({ phase: "idle" });
    } else setInputError(r.reason);
  };

  const paste = async () => {
    const value = (await Clipboard.getStringAsync()).trim();
    setText(value);
    if (value) applyText(value);
  };

  const pair = async (l: PairingLink) => {
    setCheck({ phase: "checking" });
    try {
      await bridgeRequest<Health>(defaultDeps(), l.url, l.token, "GET", "/m/health");
      // The name the person confirmed, not whatever the bridge says now.
      const machine = await saveMachine({ name: l.name, url: l.url, token: l.token });
      await setActive({ kind: "machine", id: machine.id });
      haptic("success");
      goHome();
    } catch (e) {
      haptic("error");
      setCheck(explain(e, l));
    }
  };

  const tryDemo = async () => {
    await setActive({ kind: "demo" });
    goHome();
  };

  return (
    <Screen scroll back={hasMachines} title={hasMachines ? "Pair a computer" : undefined} contentClassName="gap-6 pt-4">
      {!hasMachines && <Welcome />}

      {link ? (
        <Card className="gap-4">
          <View className="flex-row items-start gap-3">
            <View className="size-10 items-center justify-center rounded-full bg-accent-soft">
              <Icon icon={Icons.Monitor} size={20} tone="accent-text" />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text variant="label" tone="muted">
                Pair with the computer at
              </Text>
              <Text variant="headline" mono accessibilityLabel={`Address ${hostPort(link.url)}`}>
                {hostPort(link.url)}
              </Text>
              <Text variant="label" tone="muted">
                It calls itself “{link.name}”
              </Text>
            </View>
          </View>
          {pairingWarnings(link, machines).map((w) => (
            <Banner key={w.title} tone="warning" title={w.title} message={w.message} />
          ))}
          <Text variant="label" tone="muted">
            This computer will be able to show you its agents, and you will be able to type into them.
          </Text>
          {check.phase === "failed" && <Banner tone="error" title={check.title} message={check.message} />}
          <View className="flex-row gap-2">
            <Button label="Cancel" onPress={() => (setLink(null), setCheck({ phase: "idle" }))} />
            <Button
              label={check.phase === "failed" ? "Try again" : "Pair"}
              variant="primary"
              loading={check.phase === "checking"}
              disabled={!armed}
              onPress={() => pair(link)}
              className="flex-1"
            />
          </View>
        </Card>
      ) : (
        <View className="gap-4">
          <Button label="Scan the QR code" icon={Icons.QrCode} variant="primary" block onPress={() => setScanning(true)} />
          <TextField
            label="Or paste the pairing link"
            value={text}
            onChangeText={(v) => {
              setText(v);
              setInputError(null);
            }}
            onSubmitEditing={() => applyText(text)}
            placeholder="herdrchat://pair?url=…"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            mono
            error={inputError}
            trailing={<IconButton icon={Icons.ClipboardPaste} label="Paste from clipboard" tone="fg-muted" onPress={paste} />}
          />
          {!!text.trim() && <Button label="Continue" block onPress={() => applyText(text)} />}
        </View>
      )}

      <View className="gap-1.5">
        <Text variant="label" weight="medium" tone="muted">
          On your computer
        </Text>
        <Text variant="label" tone="muted">
          Run <Text variant="code">herdr-claude-view pair</Text> to show the QR code and the link. The phone must reach the computer, usually over Tailscale.
        </Text>
      </View>

      {!hasMachines && (
        <View className="items-center gap-2 pt-2">
          <Text variant="label" tone="subtle">
            No computer at hand?
          </Text>
          <Button label="Try the demo" icon={Icons.Sparkles} variant="ghost" onPress={tryDemo} className="self-center" />
        </View>
      )}

      <QrScannerSheet
        open={scanning}
        onClose={() => setScanning(false)}
        onScan={(data) => {
          setScanning(false);
          haptic("success");
          setText(data);
          applyText(data);
        }}
      />
    </Screen>
  );
}

function Welcome() {
  return (
    <View className="items-center gap-3 pt-10">
      <Image source={require("../../../assets/splash-icon.png")} style={{ width: 72, height: 72 }} accessibilityIgnoresInvertColors />
      <Text variant="display" className="text-center">
        Herdr Chat
      </Text>
      <Text tone="muted" className="max-w-80 text-center">
        Follow and answer the coding agents running in Herdr on your computer.
      </Text>
    </View>
  );
}

function explain(e: unknown, l: PairingLink): Extract<Check, { phase: "failed" }> {
  if (e instanceof RequestError) {
    if (e.status === 401 || e.status === 403)
      return { phase: "failed", title: "The token was refused", message: "The link is old or the token was rotated. Run `herdr-claude-view pair` again and use the new link." };
    if (e.status === null)
      return {
        phase: "failed",
        title: `Can't reach ${hostPort(l.url)}`,
        message: `${e.message}. Check that the bridge runs, listens on this address, and that the phone is on the same network or Tailscale.`,
      };
    return { phase: "failed", title: "The bridge answered with an error", message: e.message };
  }
  return { phase: "failed", title: "Pairing failed", message: e instanceof Error ? e.message : String(e) };
}
