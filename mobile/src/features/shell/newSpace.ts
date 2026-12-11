// A new space from the phone: the folder picker's wording and filtering, and the fields as they
// are sent. Pure, so vitest covers it; NewSpaceSheet drives it. The steps from Create to the
// space's shell showing up are the new terminal's (newTerminal.ts).

/** The longest space name the bridge takes. */
export const NAME_MAX = 60;

/** A path as a person reads it: "~/code/shop" under the home folder, "~" for home itself. */
export function tilde(path: string, home: string): string {
  if (path === home) return "~";
  return home && home !== "/" && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** A folder's own name: "shop" for "/code/shop", "/" for the top. */
export function folderName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? "/";
}

/** The path of a folder inside another. */
export function childPath(path: string, name: string): string {
  return path.endsWith("/") ? `${path}${name}` : `${path}/${name}`;
}

/** The folder a folder is in; null for the top. */
export function parentPath(path: string): string | null {
  const parts = path.split("/").filter(Boolean);
  return parts.length === 0 ? null : `/${parts.slice(0, -1).join("/")}`;
}

/** The folders matching what was typed: names starting with it first, then names holding it,
 *  each group in its given order. Blank: all of them. */
export function matchFolders(names: readonly string[], query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...names];
  const starts: string[] = [];
  const holds: string[] = [];
  for (const n of names) {
    const at = n.toLowerCase().indexOf(q);
    if (at === 0) starts.push(n);
    else if (at > 0) holds.push(n);
  }
  return [...starts, ...holds];
}

/** A place's short label: "Home" for the home folder, else the folder's own name. */
export function placeLabel(path: string, home: string): string {
  return path === home ? "Home" : folderName(path);
}

/** The name as sent: one line, trimmed, nothing for blank (the desktop then calls the space after
 *  its folder). */
export function nameLine(text: string): string | undefined {
  const t = text.replace(/[\r\n]+/g, " ").trim().slice(0, NAME_MAX).trim();
  return t === "" ? undefined : t;
}

/** A remembered folder as a pref: an absolute path, else null. */
export function readPlace(v: unknown): string | null {
  return typeof v === "string" && v.startsWith("/") && v.length <= 1024 ? v : null;
}
