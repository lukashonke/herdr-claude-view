// Paired machines, kept in the platform's secure storage (Keychain / Android Keystore): the list
// under one key, each token under its own key. Also which one is active ("demo" for the demo).
import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

export interface Machine {
  id: string;
  name: string;
  /** Bridge base URL, e.g. http://100.76.1.2:7841 */
  url: string;
  addedAt: number;
  /** When its current token was stored. Pairing again (after `pair --rotate`) moves it, which
   *  rebuilds the connection. Absent on machines stored before it existed. */
  pairedAt?: number;
}

export type Active = { kind: "demo" } | { kind: "machine"; id: string } | null;

const LIST_KEY = "machines.v1";
const ACTIVE_KEY = "active-machine.v1";
const tokenKey = (id: string) => `machine-token.${id}`;

interface MachinesState {
  /** False until secure storage has been read at start-up. */
  loaded: boolean;
  machines: Machine[];
  active: Active;
}

export const useMachines = create<MachinesState>(() => ({ loaded: false, machines: [], active: null }));

export async function loadMachines(): Promise<void> {
  const [list, active] = await Promise.all([SecureStore.getItemAsync(LIST_KEY), SecureStore.getItemAsync(ACTIVE_KEY)]);
  let machines: Machine[] = [];
  try {
    machines = list ? (JSON.parse(list) as Machine[]) : [];
  } catch {
    machines = [];
  }
  useMachines.setState({ loaded: true, machines, active: parseActive(active, machines) });
}

function parseActive(raw: string | null, machines: Machine[]): Active {
  if (raw === "demo") return { kind: "demo" };
  if (raw && machines.some((m) => m.id === raw)) return { kind: "machine", id: raw };
  return null;
}

export function getToken(id: string): Promise<string | null> {
  return SecureStore.getItemAsync(tokenKey(id));
}

/** Add a machine, or update the one with the same URL (a re-pair after `pair --rotate`). */
export async function saveMachine(input: { name: string; url: string; token: string }): Promise<Machine> {
  const { machines } = useMachines.getState();
  const existing = machines.find((m) => m.url === input.url);
  const now = Date.now();
  const machine: Machine = existing
    ? { ...existing, name: input.name, pairedAt: now }
    : { id: `m${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: input.name, url: input.url, addedAt: now, pairedAt: now };
  const next = existing ? machines.map((m) => (m.id === machine.id ? machine : m)) : [...machines, machine];
  await SecureStore.setItemAsync(tokenKey(machine.id), input.token);
  await SecureStore.setItemAsync(LIST_KEY, JSON.stringify(next));
  useMachines.setState({ machines: next });
  return machine;
}

export async function removeMachine(id: string): Promise<void> {
  const { machines, active } = useMachines.getState();
  const next = machines.filter((m) => m.id !== id);
  await SecureStore.deleteItemAsync(tokenKey(id));
  await SecureStore.setItemAsync(LIST_KEY, JSON.stringify(next));
  const stillActive = active?.kind === "machine" && active.id === id ? null : active;
  if (stillActive !== active) await setActive(null);
  useMachines.setState({ machines: next });
}

export async function setActive(active: Active): Promise<void> {
  const raw = active === null ? "" : active.kind === "demo" ? "demo" : active.id;
  await SecureStore.setItemAsync(ACTIVE_KEY, raw);
  useMachines.setState({ active });
}
