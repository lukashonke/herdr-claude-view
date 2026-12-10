// Owns the one live Connection: builds it for the active machine (or the demo), restarts it when
// the active machine changes, and wakes it when the app returns to the foreground or the network
// comes back. Screens get it with useConnection().
import * as Application from "expo-application";
import * as Network from "expo-network";
import { useEffect } from "react";
import { AppState } from "react-native";
import { create } from "zustand";

import { BridgeConnection } from "@/client/bridge";
import type { Connection } from "@/client/connection";
import { DemoConnection } from "@/client/demo/demo";
import { demoPictures } from "@/features/chat/demoPictures";
import { uploadFile } from "@/lib/pictureIo";
import { connectionKey } from "./connectionKey";
import { getToken, useMachines, type Active } from "./machines";
import { resetLiveData, storeSink } from "./stores";

interface ConnectState {
  connection: Connection | null;
  /** The `active` value the connection was built for. */
  for: Active;
}

const useConnectState = create<ConnectState>(() => ({ connection: null, for: null }));

export const clientInfo = () => ({ name: "Herdr Chat", version: Application.nativeApplicationVersion ?? "dev" });

let building = 0;

/** Replace the live connection with one for `active` (null: none). */
export async function connectTo(active: Active): Promise<void> {
  const ticket = ++building;
  useConnectState.getState().connection?.stop();
  resetLiveData();
  useConnectState.setState({ connection: null, for: active });
  if (!active) return;
  let connection: Connection;
  if (active.kind === "demo") connection = new DemoConnection(storeSink, { pictures: demoPictures() });
  else {
    const machine = useMachines.getState().machines.find((m) => m.id === active.id);
    const token = machine ? await getToken(machine.id) : null;
    if (ticket !== building) return; // superseded while reading the token
    if (!machine || !token) {
      storeSink.status({ kind: "denied", reason: "This computer's pairing is missing. Pair it again." });
      return;
    }
    connection = new BridgeConnection({ url: machine.url, token, client: clientInfo(), sink: storeSink, deps: { upload: uploadFile } });
  }
  useConnectState.setState({ connection });
  connection.start();
}

export function useConnection(): Connection | null {
  return useConnectState((s) => s.connection);
}

export function getConnection(): Connection | null {
  return useConnectState.getState().connection;
}

/** Mount once at the root: follows the active machine and wakes the link on foreground/network. */
export function useConnectionLifecycle() {
  const loaded = useMachines((s) => s.loaded);
  const key = useMachines((s) => connectionKey(s.active, s.machines));

  useEffect(() => {
    if (!loaded) return;
    connectTo(useMachines.getState().active);
  }, [loaded, key]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") getConnection()?.reconnectNow();
    });
    let wasOnline: boolean | null = null;
    const net = Network.addNetworkStateListener((s) => {
      const online = !!s.isConnected && s.isInternetReachable !== false;
      if (online && wasOnline === false) getConnection()?.reconnectNow();
      wasOnline = online;
    });
    return () => {
      sub.remove();
      net.remove();
    };
  }, []);
}
