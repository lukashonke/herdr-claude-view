// Every route in one place. Screens navigate through these instead of writing paths.
//   /                         inbox (on wide screens: the empty detail pane; the list is beside it)
//   /t/<terminal>             chat
//   /t/<terminal>/screen      the terminal's screen and key bar
//   /pair                     pair a computer (also herdrchat://pair?url=&token=&name=)
//   /settings
import { router } from "expo-router";

export const routes = {
  inbox: "/",
  chat: (terminal: string) => `/t/${encodeURIComponent(terminal)}`,
  screen: (terminal: string) => `/t/${encodeURIComponent(terminal)}/screen`,
  pair: "/pair",
  settings: "/settings",
} as const;

/**
 * Open an agent from the inbox. Narrow: push the chat (back returns to the inbox). Wide: the
 * inbox stays on the left, so replace the detail pane instead of stacking chats.
 */
export function openAgent(terminal: string, opts: { wide: boolean; chat: boolean }) {
  const href = opts.chat ? routes.chat(terminal) : routes.screen(terminal);
  if (opts.wide) router.replace(href);
  else router.push(href);
}

/** Back to the inbox from anywhere (after pairing, after switching computers), without leaving
 *  old screens of the previous computer in the stack. */
export function goHome() {
  if (router.canGoBack()) router.dismissTo(routes.inbox);
  else router.replace(routes.inbox);
}
