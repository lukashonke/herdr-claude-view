// Running herdr-core's `hc` CLI.

export interface HcResult {
  code: number | null;
  out: string;
  err: string;
}

/** Runs hc without this process's own terminal identity, so a send arrives as the person's text
 *  (from a terminal, hc wraps it as <hc from="t…">) and helpers aren't parented to the server's terminal. */
export function hcEnv(): Record<string, string | undefined> {
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  delete env.HC_TERMINAL_SOCKET;
  return env;
}

export async function hc(args: string[], timeoutMs = 4000): Promise<HcResult> {
  try {
    const p = Bun.spawn(["hc", ...args], { stdout: "pipe", stderr: "pipe", env: hcEnv() });
    const timer = setTimeout(() => p.kill(), timeoutMs);
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    clearTimeout(timer);
    return { code, out, err };
  } catch (err) {
    return { code: null, out: "", err: String(err) };
  }
}

/** `hc <cmd> --json -- <terminal> <rest…>`: after "--", a terminal or a text that starts with "-"
 *  is taken as itself, never as an option. */
export const hcOn = (cmd: string, terminal: string, rest: string[] = [], timeoutMs?: number) =>
  hc([cmd, "--json", "--", terminal, ...rest], timeoutMs);

/** A terminal on this machine: herdr names other machines' terminals `machine/t7`. */
export const isLocal = (address: unknown): address is string => typeof address === "string" && !!address && !address.includes("/");

export const json = (s: string): any => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** hc's own error message from a failed call, for showing to a person. */
export const hcError = (r: HcResult, fallback: string): string =>
  json(r.err)?.error?.message ?? (r.code === 143 || r.code === null ? `${fallback} (timed out)` : fallback);
