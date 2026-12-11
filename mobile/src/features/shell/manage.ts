// Renaming and closing a space or a tab: the words the sheet uses. Pure.

/** The longest name the bridge takes. */
export const MANAGE_NAME_MAX = 60;

/** A name as sent: one line, trimmed. "" asks for the automatic name. */
export function manageName(text: string): string {
  return text.replace(/[\r\n]+/g, " ").trim().slice(0, MANAGE_NAME_MAX);
}

/** What closing ends, said before it happens. */
export function closeWarning(kind: "space" | "tab", terminals: number, working: number): string {
  const what =
    kind === "tab"
      ? "Its terminal ends on the computer"
      : terminals === 0
        ? "It has no terminals from this list, but anything else open in it ends too"
        : terminals === 1
          ? "Its terminal ends on the computer"
          : `Its ${terminals} terminals end on the computer`;
  const busy = working === 0 ? "" : kind === "tab" || terminals === 1 ? " The agent in it is working and stops." : working === 1 ? " One agent in it is working and stops." : ` ${working} agents in it are working and stop.`;
  return `${what}, as when you close it there.${busy} This can't be undone.`;
}
