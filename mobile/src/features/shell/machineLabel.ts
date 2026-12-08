import type { ConnectionStatus } from "@/client/connection";
import type { Active, Machine } from "@/state/machines";

/** "studio · Connected", for the app bar under a title. */
export function connectionLine(active: Active, machines: Machine[], status: ConnectionStatus): string {
  const name = active?.kind === "demo" ? "Demo" : (machines.find((m) => active?.kind === "machine" && m.id === active.id)?.name ?? "No computer");
  const state =
    status.kind === "online"
      ? "Connected"
      : status.kind === "connecting"
        ? "Connecting…"
        : status.kind === "offline"
          ? "Offline"
          : status.kind === "denied"
            ? "Refused"
            : "Not connected";
  return `${name} · ${state}`;
}
