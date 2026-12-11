# Herdr Chat: a T3-style phone app for Herdr agents

Plan for the `mobile-app` branch. Written 2026-12-08. Delete this file once the work is merged and
the README covers it.

## Goal

A phone app (Android first, iOS from the same code) that shows the coding agents running in Herdr
as a chat, the way the desktop ⌘I view does, with the visual quality of the T3 Code mobile app.
What the official Herdr phone app lacks and this one must have: a chat view of Claude Code
sessions, buttons for a blocked agent's dialog, and a polished UI.

The owner's phone is a Samsung Galaxy Z Fold (a foldable): the app must look right both on a
narrow phone screen and on a wide, nearly square unfolded screen.

## Shape

```
phone app (mobile/, Expo)  ──HTTP + WebSocket, bearer token, over Tailscale──▶  bridge (src/, Bun)
                                                                                  ├─ hc (herdr-core): agents, status, events, send, keys
                                                                                  └─ Claude Code transcripts (~/.claude*/projects/**.jsonl)
```

- **Bridge**: this repo's existing server grows a second API under `/m/` for the phone. The desktop
  page and its `/api/` routes stay exactly as they are (same Host/Origin/token rules).
- **App**: a new Expo app in `mobile/`. It talks only to the bridge. It never speaks SSH or
  herdr-core's protocol itself.
- **Contract**: `src/protocol.ts` (types only). Both sides import it. It is the source of truth;
  change it only in a commit that updates both sides, and tell the orchestrator.

## Hard rules for everyone working on this

1. **Never type into, press keys in, interrupt, kill or rename the owner's real terminals.** His
   Herdr runs real work, some of it for his employer. Reading (`hc ls`, `hc get`, `hc read`,
   `hc events`) is fine. For anything that writes, start your own throwaway terminal in a temp
   folder (`hc run --bg --no-notify --name hcv-test-<you> -- claude` or a plain shell), use only
   that, and kill and remove it when you are done.
2. **Dev bridges run on their own port and state**, never on 7841 (the owner's live ⌘I server):
   `HERDR_CLAUDE_VIEW_PORT=7842` (bridge agent) or `7843` (app agents), bound to `127.0.0.1` only,
   with `HERDR_CLAUDE_VIEW_WRITE_ALLOW=<your test terminal>` so write calls for any other terminal
   are refused. Stop it when you are done.
3. **No real session content in the repo.** Fixtures, tests, screenshots and docs use invented
   data only (`test/fixtures/demo.jsonl` is the model). Screenshots of real sessions may be taken
   for checking but stay in the scratchpad.
4. **Disk is tight (about 22 GB free).** No iOS build, no extra system images, no second copy of
   node_modules. Check `df -h ~` before a native build; if under 8 GB free, stop and report.
5. **Commit your own work only**, in small commits, on branch `mobile-app` in this worktree. Other
   agents work here at the same time in other folders. Never `git add -A`; add your paths. Never
   push. End commit messages with the attribution lines the orchestrator gives you.
6. Nothing may use the names, logos or icons of T3 (their trademark policy). T3's code is MIT:
   copying a pattern or a small piece is fine; add it to `mobile/NOTICE.md` when you do.
7. Use Context7 (or the package's own docs) before using a library API you are not sure of.

## The bridge (`src/`)

Listening
- Default stays `127.0.0.1` only. The saved `listen` setting or `HERDR_CLAUDE_VIEW_LISTEN` adds addresses (comma-separated);
  the word `tailscale` means this machine's Tailscale IPv4. Never `0.0.0.0` unless asked by name.
- `/api/*` and the page keep their Host and Origin checks on every address.
- `/m/*` needs the pairing token (constant-time compare) and refuses requests with an `Origin`
  header. The token is 32 random bytes, kept in `$STATE/mobile-token` (mode 0600), made on first use.
- `herdr-claude-view pair` prints the pairing link and a QR code in the terminal; `pair --rotate`
  makes a new token (open sockets with the old one are closed).

Inbox (`agents` frame)
- One shared `hc events --json` follower (restart with backoff if it ends), plus `hc ls`/`hc get`
  for the snapshot. No per-client polling. Coalesce bursts (send at most every ~250 ms).
- Lists live terminals that run a coding agent (status.app set), newest need first is the app's job.
- `unread`/`pinned` come from herdr's own labels (`herdr.seen`, `herdr.pinned`; find the exact
  semantics in `hc schema` and in ~/adhoc-projects/herdr-ios, which implements the same rule).
- `preview` and `title` come from the transcript when one resolves; keep a small cache keyed by
  transcript path + mtime so the inbox doesn't re-read big files.

Sessions (`watch`)
- Same resolution as today (`src/resolve.ts`), fixed to look in **every** Claude config folder:
  `~/.claude` and `~/.claude-*` (the owner has `~/.claude-personal`), and `$CLAUDE_CONFIG_DIR` of
  the process if it can be read. The hook's mapping still wins.
- Send the last N turns first (`turns`, default 20) with an `earlier` cursor, then live ops.
  `GET /m/t/:id/history` pages backwards. A turn starts at a human prompt.
- `meta` carries the send gate (existing `src/input.ts` rules, unchanged) and, when the agent is
  blocked, a `Prompt` read off the screen: only when the dialog is recognized for sure (Claude
  Code's permission dialog, its question menu, plan approval). Anything else: `prompt: null`, and
  the app falls back to the raw screen plus keys. Study how herdr-ios reads dialogs
  (`~/adhoc-projects/herdr-ios`, look for the blocked/dialog parsing) before writing this.
  Unit-test the parser on invented screens.
- `answer` re-reads the screen, checks the same dialog is still there with the same options, then
  presses the keys for that option. If anything differs: refuse with a reason.

Writes
- `send` (existing rules), `interrupt` (`hc interrupt`), `keys` (allowlist in `KeyName`),
  `answer`, `seen`. All refuse terminals outside `HERDR_CLAUDE_VIEW_WRITE_ALLOW` when it is set.
- Every write is logged to the server log with time, terminal and action (not the text).

Tests: `bun test` covers auth (token, Origin, wrong address), the prompt parser, paging, the
config-folder search, and the write allowlist. `bun run typecheck` stays clean.

## The app (`mobile/`)

Stack (confirm current versions with Context7; these follow what T3 ships)
- Expo (latest SDK, New Architecture, dev client; no Expo Go), TypeScript strict.
- Expo Router or React Navigation native-stack. Uniwind (Tailwind v4 for RN) for styling, with
  design tokens as CSS variables; light and dark themes; Material You accent on Android if cheap.
- `@legendapp/list` for the feed, `react-native-keyboard-controller` for the sticky composer,
  Reanimated + Gesture Handler, `expo-haptics`, `expo-secure-store` (token), `expo-camera` (QR).
- Markdown: a native renderer if one handles tables, code blocks and streaming-free static text
  well (T3 uses a fork of `react-native-enriched-markdown`); else a JS renderer. Tables are a
  must: Claude writes many. Code blocks: horizontal scroll, copy button, syntax colors.
- State: something small (zustand or plain stores). No Effect.
- Android package `dev.honke.herdrchat`, name "Herdr Chat", URL scheme `herdrchat`.

Screens
1. **Pair** (first run, and Settings → Machines): scan the QR, or paste the link. Stores URL +
   token per machine in secure storage. Shows connection state and errors plainly.
2. **Inbox**: by default grouped by space, like the desktop sidebar (`sidebar` frame): a header
   per space with its colored letter avatar, name, `repo · branch` and ahead/behind (no count
   or priority label; priority shows only as the tint); two-line agent rows under it (state dot, title,
   status or preview, time, unread dot). A tap on a space's header opens the space on the agent
   that most needs you. Worktree spaces sit under their checkout. A Default / Personal switch under
   the header follows the desktop's workspace; an amber dot marks the other one when an agent
   there needs you. **List options** (sliders button): match the Mac's sidebar (its order and
   priority styling, and its workspace) or not; workspace Default / Personal / Both; view
   Agents or *Spaces* (0.4.2: a row per open space, with what its agents are doing, and no agent
   rows; a tap opens the space); group by
   Space / *State* (*Needs you* / *Done* / *Working* / *Idle*, the space avatar in place of the
   program icon) / None; sort by Priority or Recent; density; and toggles for avatars, git,
   previews, nested helpers, idle agents, low-priority spaces, a read-only Hibernated row and
   the All / Needs you / Unread filter chips (off by default; while off the list shows all).
   Without a sidebar (an older bridge) the list groups by space name with a color from the name.
   Helper agents nest under their parent. Swipe to mark read; pull to refresh; search (across
   both workspaces). A connection banner when offline, with automatic reconnect (backoff, and at
   once when the app comes to the foreground).
3. **Chat**: the session as turns.
   - User prompt: bubble. Assistant text: full-width markdown.
   - Consecutive tool calls fold into one group row with a summary ("Read 4 files, ran 2
     commands"); it opens to one line per call; a call opens to its input and result. Failed
     calls are tinted. The live group shimmers while the agent works.
   - A finished turn's calls fold behind "Worked for 5m 18s · 12 steps"; everything Claude wrote stays in view, also between the calls (0.5.1). Work after a duration notice gets its own fold.
   - Thinking rows, notices (compaction, errors), slash commands.
   - "Show earlier" pages history. Opens at the bottom; stays at the bottom only if already there;
     a jump-to-bottom button otherwise.
   - Header: inside a known space, the space bar (avatar, name, branch) with a tab per agent of
     the space in a fixed order; a tab switches the agent in place (Back still returns to the
     list) and each chat keeps its draft and place. Outside a known space: title, state chip and
     "space · tab". Both have a button to the Screen view.
   - **Composer**: grows to 6 lines; send; while working the send button queues (label says so)
     and a stop button interrupts (with a confirm). When the gate is closed, the field is off
     and the reason shows.
   - **Blocked**: a card above the composer with the prompt's title, detail and option buttons.
     If `prompt` is null: "Claude is waiting in the terminal" with a button to the Screen view.
4. **Screen**: the terminal's screen as monospace text (pinch or buttons to zoom, both scroll
   directions), refreshed every second while open, with a key bar (esc, enter, arrows, tab, 1-3,
   y/n, ^C). This is also the whole view for agents where `chat` is false.
5. **Settings**: machines, theme (system/light/dark), text size, haptics, about.

Wide screens (unfolded Fold, tablets): at ≥ 700 dp wide, inbox on the left and chat on the right.
The line between them can be dragged (the list 280 dp at least, the chat 360 dp at least; a double
tap restores 380 dp), and the list can be hidden for a full-width agent (the toggle at the top
left of the agent's header, or letting go of the line under 200 dp). Both are remembered.

Two agents side by side (0.4.0, from 720 dp): a second pane right of the first, a whole agent page
with its own space bar, tabs, chat or screen and composer. It opens from the split button in the
space bar (the space's most urgent other agent), Open beside in the agent sheet, or a long press
on a tab; its X closes it. Each pane keeps 360 dp; the line between them drags like the list's
(double tap: halves). The list narrows to fit beside both (280 dp at least), else steps aside
while the second pane is open; its toggle then closes the second pane. The list, links and
notifications open in the first pane. One agent is never in both: opening the other pane's agent
swaps the two. Back closes the second pane's screen, then the second pane, then goes back in the
first. Both agents and the split come back after a restart; a remembered second pane shows again
(launch, unfold, another computer) only beside the agent it was remembered with, both still the
same agents in that computer's list, and closes quietly otherwise.

New terminal (0.4.0, when the bridge lists `"terminals"`): a + at the end of an agent's tabs, or a
long press on a space's header in the list, opens a sheet with an optional Run line (the last one
comes back). Start waits for the terminal in the agents list, then opens it where it was asked
for (that pane, in place of the tab; from the list, the first pane); past 15 s it says it is slow
and keeps waiting. Start comes back only after a refusal or a failed request, never once the
bridge has started one. A shell that runs
no agent shows a terminal glyph instead of the state dot, and "No agent running".

New space (0.4.1, when the bridge lists `"spaces"`): "New space" as the agent list's last row
(and the empty list's button) opens a sheet in two steps. First the folder: the computer's
folders one level at a time (it opens where the last space's folder was, else in the home folder),
an Up button, the home folder and the bridge's `places` as chips, a field that filters the folder
shown, and "Use <folder>". Then an optional name (the folder's name otherwise) and the same Run
line as a new terminal. Create waits for the space's shell in the agents list and opens it, with
the new terminal's rules (never offered again once the bridge made the space). The space lands in
the desktop's Default workspace.

Demo mode: with no machine paired, "Try the demo" runs the whole app on bundled invented data
(a fake connection that implements the same client interface). This is also how screens are
developed and screenshotted without the real bridge, and how the two sides are built in parallel.

Design: study, don't copy wholesale. Reference: `~/adhoc-projects/t3code/apps/mobile`
(`global.css` tokens, `src/components/ui/*`, `src/features/home/HomeScreen.tsx`,
`src/features/threads/thread-work-log.tsx`, `ThreadComposer.tsx`, `ComposerSurface.tsx`,
`PendingApprovalCard.tsx`) and the desktop page here (`web/style.css`) for how Claude's blocks
are presented. Calm, dense, typographic; one accent color; real dark theme; 44 dp touch targets;
no layout jumps when rows fold. `mobile/DESIGN.md` records the tokens and rules everyone follows.

## Phases

| # | Who | What | Done when |
|---|-----|------|-----------|
| 1a | bridge agent | Everything under "The bridge" | tests + typecheck green; a scripted WS client shows agents, a watched session, and a send/answer/interrupt round trip on a throwaway terminal |
| 1b | app foundation agent | Toolchain, Expo scaffold, design system, navigation shell, client + demo connection, Pair and Settings screens, phone AVD | debug build runs on the emulator; demo mode shows a placeholder inbox; screenshots; `mobile/README.md` says how to build and run |
| 2a | chat agent | Chat + Screen screens, composer, blocked card | all of "Chat" and "Screen" above work in demo mode on the phone AVD, with screenshots |
| 2b | inbox agent | Inbox, search, swipe, wide layout | all of "Inbox" above works in demo mode, phone and tablet AVD, with screenshots |
| 3 | integration agent | App against the real bridge end to end; fix what breaks; release APK | pairing, inbox, chat, send, answer and interrupt verified on the emulator against a throwaway Claude terminal; `mobile/` builds a standalone APK |
| 4 | reviewer + fixer | Independent review of the branch (security of `/m/`, correctness, UI polish) and fixes | no open major findings |

## Bridge behavior the app must handle (from the bridge agent, phase 1a done)

- **Emulator**: `adb reverse tcp:<port> tcp:<port>` and connect to `http://127.0.0.1:<port>`.
  `10.0.2.2` is refused (Host must be a listen address). Never set an Origin on the WebSocket
  yourself; React Native's own `http://<host>:<port>` is what the bridge accepts.
- **Denied socket**: a `denied` frame, then close code 4001. Don't reconnect in a loop on 4001:
  show "pairing no longer valid" and offer to pair again.
- The first `agents` frame takes about 1 s on a cold bridge: show a skeleton, not "no agents".
- **Turns**: a turn starts at a `user` block (including messages from other agents) or a `command` block.
- A page can begin with a `result` op whose tool block is on the previous page: ignore results
  that can't be attached.
- **History cursors** live in memory per session generation. `history` answers 409 "The session
  changed" after a bridge restart, `/clear`, a rewind, or 2 minutes with nobody watching: send
  `watch` again and take the reset batch.
- **Unavailable**: agents that aren't Claude Code, or have no session, answer `unavailable`.
  Use the Screen view with keys for those (`chat: false` in the inbox says so up front).
- **Answering a dialog**: option ids are `N.<fingerprint>` over the title, detail and labels. A
  stale answer gets 409 "The dialog changed": show the reason and wait for the next `meta`. The
  bridge presses the option's digit after herdr's ~3 s quiet wait, so disable the buttons and
  show progress until the next `meta` arrives.
- Recognized dialogs: permission requests, questions (one or several, single or multiple
  choice), plan approval. Options can carry `description`. Everything else is `prompt: null`:
  show the Screen fallback.
- From 0.5.0 a dialog with several questions comes a step at a time: `steps` lists them, each
  answer brings the next `meta` with the next step (new option ids every time), `checked` and
  `confirm` describe a multiple-choice list, an `input` option takes `{ option, text }`, and
  `{ move: "back" | "next" }` goes between steps (and presses Next/Submit). The terminal marks
  the current step by color only, so the bridge can't say which one it is.
- **Interrupt** answers 409 unless the agent is working. After an interrupt, Claude Code puts the
  interrupted prompt back into its input box, so the gate closes with "There's text in Claude's
  input box". Offer "Clear the draft" (keys `esc`, `esc`) ONLY when the gate reports a draft:
  on an empty box double Esc opens Claude's rewind menu.
- **Unread**: `POST /m/t/:id/seen` when a chat is opened and when new content arrives while it
  is open and the app is in the foreground.
- Dev bridge: `HERDR_CLAUDE_VIEW_PORT=7843 HERDR_CLAUDE_VIEW_STATE=<scratch> HERDR_CLAUDE_VIEW_WRITE_ALLOW=<test terminal> bun src/cli.ts serve`,
  then `... bun src/cli.ts pair --url` for the link. To resolve older sessions, link
  `<scratch>/terminals` to `~/.local/state/herdr-claude-view/terminals`. `scripts/mobile-smoke.ts`
  is a scripted phone for checking a bridge.

## 0.4.0: pictures, new terminals, the app's own update (bridge side)

The shapes are in `src/protocol.ts` (`SendBody.attachments`, `Attachment`, `UserBlock`,
`NewTerminalBody`, `NewTerminal`, `AppBuild`, the HTTP comment block). Behavior the app must handle:

**Which bridge can do what**: `hello.features` and `Health.features` list `"pictures"`,
`"terminals"` and `"app"`. Show a feature's controls only when it is listed; an older bridge sends
no `features` (treat it as `[]`). An unknown `/m/` path stays a plain-text 404.

**Pictures**
- Upload each picture with `POST /m/t/:id/attach` (raw bytes, at most 10 MiB, PNG/JPEG/WebP/GIF
  whose header parses and whose file decodes on the computer, at most 8000 px on a side; 413 /
  415 / 422 otherwise, each with a reason to show as is; the decode can take a few seconds), then `send` with `attachments: [id, ...]` (at most 4;
  `text` may be empty then). Only Claude Code terminals take pictures (409 elsewhere).
- How Claude gets them: the bridge keeps each picture in its own state folder
  (`~/.local/state/herdr-claude-view/attachments/<id>.<ext>`, never in a project) and pastes the
  files' paths, alone on the first line, above the text. Claude Code turns a pasted line of image
  paths into attached images (`[Image #1]`), the same as a picture pasted at the desktop: no
  permission prompt and no Read tool, also in manual mode (checked on Claude Code 2.1.345).
- Claude Code can lose the Enter while it shrinks a big picture. The bridge presses Enter again,
  only while the input box holds exactly what it pasted and Claude is idle or done (so a send
  with pictures can take some seconds longer). Two 409s can follow; don't resend after either
  (it would paste a second copy):
  - `unsent: true`, "The message is in Claude's input box in the terminal but wasn't sent; press
    Enter to send it": offer the Enter key (`POST /m/t/:id/keys`).
  - `unconfirmed: true`, "Couldn't confirm the message was sent: Claude's input box changed in the
    terminal; check it there": someone typed into or cleared the box, or nothing showed Claude
    taking the message. Show it as is.
  Every other refusal of a send means nothing was pasted: the message can go back into the draft.
- Any send, also text only: when typing in times out, the answer is 409 `unconfirmed: true`,
  "Timed out typing into the terminal; the message may be there already, so check Claude's input
  box before sending it again" (for other programs: "check the terminal"). Don't put it back
  into the draft either.
- In the chat, that turn's `user` block has `images` (all pictures) and `attachments` (the ids of
  the phone's ones, in order); thumbnails from `GET /m/attachments/:aid` with the token header.
  Pictures pasted at the desktop are counted in `images` only: draw a plain placeholder.
  Claude Code records which file a picture came from one transcript line after the prompt, so a
  live user block can arrive a second time with the same id and `attachments` set: replace it.
- Pictures are deleted 7 days after upload, or earlier when the 500 MB store needs room (oldest
  first); an old chat then shows a broken thumbnail (404).

**New terminal in a space**
- `POST /m/terminals { space, run?, name? }` → `{ terminal }`. A plain shell in a new desktop tab of
  that space, in the space's folder, without switching the desktop's view; it outlives the bridge.
- It is in the `agents` frame at once (`program: "shell"`, `chat: false`, `state: "idle"`,
  `spaceId` set) for as long as it lives: open it in the Screen view; `send` and `keys` work on it.
  Its title is its `name` when it has one. When Claude Code starts in it, the same row becomes a
  normal agent (`program: "claude-code"`); like any new Claude session, `chat` turns true once the
  first message has made a transcript.
- `run` is typed once the shell shows its prompt (about a second after the response).
- At most 10 terminals started from the phone may be open at once: the 11th gets 429 with a reason
  to show as is ("… close some on the computer first").
- A dev bridge with `HERDR_CLAUDE_VIEW_WRITE_ALLOW` set refuses new terminals (403) except in
  spaces listed as `space:<id>`; name the test terminal (`hcv-test-…`) and list that name too, so
  `send` and `keys` reach it.

**The app's own update**
- `GET /m/app` → `AppBuild` (`{ version, versionCode, bytes, sha256, md5 }`) or 404
  `{ ok: false, reason }`; `GET /m/app/apk` → the file with Content-Length.
- Source: `mobile/dist/herdr-chat.apk` next to the bridge's code (override with
  `HERDR_CLAUDE_VIEW_APP_DIR`), offered only while it matches its sidecar
  `mobile/dist/herdr-chat.json`, which the release build writes with exactly the `AppBuild` shape:
  `{ "version": "0.4.0", "versionCode": 5, "bytes": 45123456, "sha256": "<64 hex>", "md5": "<32 hex>" }`.
  Write the sidecar after the APK (a rename into place), so the bridge never pairs a new APK with
  an old sidecar for long; a mismatch only means "no build" until both agree.

## 0.4.1: new spaces (bridge side)

- `hello.features` / `Health.features` gain `"spaces"`.
- `GET /m/folders?path=<absolute>` → `Folders` (`{ path, parent, home, folders, more?, places }`);
  no `path`: the home folder. Names only, sorted with numbers in order, hidden folders left out,
  links to folders included, at most 500 (`more: true` beyond). `places`: the folders holding the
  open spaces' folders, the ones holding most first, at most 8, never the home folder or the top.
  400 not absolute, 404 no such folder, 403 unreadable.
- `POST /m/spaces` `{ folder, name?, run? }` → `{ space, terminal }`. The Herdr app makes the space
  (`space.new`, `focus: false`); its shell gets the `hcv.phone` label and so shows as a "shell"
  row, titled after its folder, and counts toward the 10 phone-started terminals (429 beyond).
  `name`: one line of at most 60 characters. `run` as for a new terminal. 404 no such folder,
  502 Herdr couldn't make it (its own reason when it gave one).
- The new space is in the `sidebar` frame within about 3 s, in the Default workspace: the bridge
  doesn't write the desktop's own state, where the Personal list lives.
- A dev bridge with `HERDR_CLAUDE_VIEW_WRITE_ALLOW` set refuses new spaces (403) unless
  `space:new` is listed. Reading folders is never held back by it.

## 0.5.0: every dialog, closing and renaming (bridge side)

- `POST /m/t/:id/answer` takes `{ option }`, `{ option, text }` or `{ move }` (see `Prompt` in
  `src/protocol.ts`). 409 with a reason when the dialog changed, the answer doesn't fit the
  option, or that screen was answered already.
- Feature `"manage"`: `POST /m/spaces/:id` and `POST /m/t/:id/tab` with `{ op: "close" }` or
  `{ op: "rename", name }` (one line, at most 60 characters, "" for the automatic name) → Action.
  404 not open any more, 502 Herdr refused. The app confirms a close itself; the `agents` and
  `sidebar` frames show the result.
- A dev bridge with `HERDR_CLAUDE_VIEW_WRITE_ALLOW` set needs `space:<id>` for a space, and the
  terminal itself for its tab.
