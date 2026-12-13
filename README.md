# herdr-claude-view

A read-only, chat-style view of a Claude Code session running in a Herdr terminal. The terminal
stays as it is. The view reads the session's transcript file and shows it in a Herdr webview
pane, with a proportional font, a centered column, real tables and highlighted code. Tool calls
are folded into one line per run.

![Demo session](docs/screenshots/demo-1400.png)

## Set up with Claude

The quickest way: clone the repository, start Claude Code in a Herdr terminal inside it, and paste:

```text
Connect this repository to my Herdr. Follow README.md ("Install") and mobile/README.md
("Install on your phone"):
1. Check that bun, jq, hc and webview are installed; tell me what is missing.
2. Run bun install and link bin/herdr-claude-view into ~/.local/bin.
3. Add the SessionStart hook to ~/.claude/settings.json with this clone's real path. Show me the
   change before you write it and keep every hook that is already there.
4. Ask me whether I want the ⌘I / ⌘⇧I keys; if so, install the two mods from herdr-mod/ and
   add the keys to ~/.config/herdr-app/keys.json.
5. Start the server (herdr-claude-view restart) and check it with herdr-claude-view status.
6. Ask me whether I want the phone app. If so: turn on the Tailscale listener, build the APK
   (mobile/README.md, "Release signing" first: I need my own signing key), and show me the
   pairing QR code. Never print the pairing token or link anywhere else.
Stop and ask before anything that changes files outside this repository.
```

The steps below are the same setup by hand.

## Install

Needs Bun, `jq`, and Herdr's `hc` and `webview` commands.

```sh
cd ~/adhoc-projects/herdr-claude-view && bun install
ln -sf "$PWD/bin/herdr-claude-view" ~/.local/bin/herdr-claude-view
```

Then add the hook to `~/.claude/settings.json` under `hooks.SessionStart`:

```json
{ "hooks": [{ "type": "command", "command": "~/adhoc-projects/herdr-claude-view/hook/session-start.sh", "timeout": 5 }] }
```

### Herdr keys (optional)

`herdr-mod/` holds two Herdr mods. Copy them into Herdr and bind two keys:

```sh
cp -R herdr-mod/claude-view herdr-mod/claude-view-split ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/claude-view && herdr-app check ~/.config/herdr-app/mods/claude-view-split
```

In `~/.config/herdr-app/keys.json`, under `global`:

```json
"cmd-i": "mod.open:claude-view-split",
"cmd-shift-i": "mod.open:claude-view"
```

- **⌘I (split):** opens the view in a pane to the right of the focused Claude terminal, and keeps
  the keyboard on the terminal. Pressing ⌘I again closes the view pane in that tab.
- **⌘⇧I (popup):** opens the view of the focused Claude terminal as a dialog over the window. Esc
  or ⌘⇧I closes it. The terminal stays as it is.

Both keys show "No Claude session here" when the focused terminal doesn't run Claude Code. Both
start the server if it isn't running. Herdr has no web view of its own: the page is drawn by the
helper of the `webview` mod that ships with Herdr. That mod paints a marker color, and the helper
keeps a WebKit window over it. `claude-view` uses the same protocol, so `webview` must be
installed.

## Use

```sh
herdr-claude-view open [terminal-id]   # this terminal by default ($HC_TERMINAL_ID)
herdr-claude-view status               # is the server up, which terminals are mapped
herdr-claude-view serve                # run the server in the foreground
herdr-claude-view restart              # stop it and start it again in the background
```

`open` starts the server in the background if it isn't running, then calls
`webview open http://127.0.0.1:7841/t/<terminal>`. The pane opens next to the terminal that runs
the command. Opening the view for another terminal from a key in Herdr is not built yet.
`http://127.0.0.1:7841/` lists the Claude agents running in Herdr.

## Messaging Claude from the view

The view has an input field at the bottom. Enter sends and Shift+Enter adds a line. The server types
the message into the real terminal with `hc send`, which pastes it as one bracketed paste and then
presses Enter. While Claude is working, the message is queued, and the view marks it "Queued" until
the transcript has it.

Sending is off, with the reason shown under the field, when:

- Claude waits for you: a permission prompt, a question or a menu is on the screen (agent status
  `blocked`, or no input box on the screen). Typed text would pick an option.
- Claude's input box in the terminal already has text. The view never adds to your draft or clears
  it (the phone app can, when you ask it to). Claude Code's grey prompt suggestion is not a
  draft: the first key replaces it, and the view tells it from typed text by its style.
- The state can't be read, or the terminal isn't running Claude.

The write path accepts only requests from the view's own page. It checks that `Host` is
`127.0.0.1:7841` or `localhost:7841` and that `Origin`, when present, is one of those. It requires
`application/json` and a random token. The server makes a new token each time it starts and hands it
to the page over the WebSocket, which checks the Origin. A message can be at most 20,000
characters. Slash commands are sent as plain text, without autocomplete, and images are not
supported.

## Phone app bridge

The same server has a second API under `/m/` for the phone app in `mobile/` (Herdr Chat). The
contract is `src/protocol.ts`. It gives the app the agents running in Herdr (an inbox), a Claude
session as display blocks with history paging, the agent's blocked dialog as buttons, and writes:
send a message, interrupt, press keys, answer the dialog, mark seen.

**What a paired phone can do on this computer** (anyone holding the pairing token can do the same):

- Read every agent's chat and every local terminal's screen.
- Type messages and press a fixed set of keys in any live terminal, and answer Claude's dialogs.
- Send pictures to Claude Code. They are stored in the bridge's state folder for 7 days and
  pasted into Claude as attached images.
- **Start a new terminal**: a plain shell (your login shell) in a new tab of any open Herdr space,
  in that space's folder, optionally with one command line typed into it. Together with typing,
  this means a paired phone can run any command as you. Treat the token like an SSH key:
  `herdr-claude-view pair --rotate` revokes it.
- **Make a new space**: see the names of the folders on this computer (hidden ones left out) to
  pick one, and open a Herdr space in it with a plain shell, optionally with one command line
  typed into it.
- Download the phone app's own Android build, when `mobile/dist` has one (see below).

<p>
  <img src="docs/screenshots/mobile/light-inbox.png" width="200" alt="The agent list grouped by space like the desktop sidebar, with a Default / Personal switch">
  <img src="docs/screenshots/mobile/light-blocked-card.png" width="200" alt="A chat with a permission dialog answered from the phone">
  <img src="docs/screenshots/mobile/dark-tool-diff.png" width="200" alt="An opened edit showing its diff, in dark mode">
  <img src="docs/screenshots/mobile/light-screen.png" width="200" alt="The Screen view: the terminal's own screen with keys">
</p>

All from the app's demo mode (invented data); more in
[`docs/screenshots/mobile/`](docs/screenshots/mobile/), light and dark, including the wide layout
on an unfolded phone. The app itself is described in [`mobile/README.md`](mobile/README.md).

### Listening and pairing

The server listens on `127.0.0.1` only. To reach it from the phone over Tailscale, save extra
addresses and restart it:

```sh
herdr-claude-view listen tailscale   # or: 100.101.102.103,::1   (off: 127.0.0.1 only again)
herdr-claude-view restart
herdr-claude-view pair            # QR code and herdrchat://pair link for the app
herdr-claude-view pair --rotate   # a new token: every paired phone must pair again
```

The setting is kept in the state folder, so every later start uses it, also the one `open` does.
`$HERDR_CLAUDE_VIEW_LISTEN`, when set (even to nothing), wins over it. `pair` reads the same
setting, refuses to print a code that carries `127.0.0.1` (a phone can't reach it), and warns when
nothing answers on the address it prints.

`tailscale` stands for this machine's Tailscale IPv4. Only `/m/` is served on the extra addresses;
any other path there is 404, and the page and `/api/` stay on `127.0.0.1`. Extra addresses must be
IP addresses on loopback or in Tailscale's ranges (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`). Any
other address (a LAN) needs `HERDR_CLAUDE_VIEW_LISTEN_INSECURE=1`, since everyone on that network
could then reach the port. `0.0.0.0` and `::` are always refused, and a wrong setting stops the
server with a message rather than being skipped.
`pair` makes the token on first use (two runs at once agree on it). Its link carries the server's
address (the Tailscale one first, never a wildcard; or `--url http://host:port`), the token, and
the machine's name.

### Security model

- **One token.** 32 random bytes in `$HERDR_CLAUDE_VIEW_STATE/mobile-token` (mode 0600). Every
  `/m/` request carries it as `Authorization: Bearer <token>`; the WebSocket sends it in its first
  frame. It is compared in constant time. A running server sees a rotated token within 5 s and
  closes the sockets opened with the old one (code 4001).
- **Little to hold before auth.** A socket that sends no auth frame within 5 s is closed (code
  4002). Frames are at most 64 KiB, cut off by Bun before they are buffered. At most 16 sockets
  wait for auth (a new one closes the oldest) and 16 are authenticated (code 4003). A phone
  watches at most 8 sessions, and the bridge follows at most 32 at once.
- **Only our own addresses.** Every `/m/` request's `Host` must be an address the server listens
  on, with its port, or `localhost:<port>`. A page that rebinds its domain name to this machine
  still sends its own name, so it gets 421. The Android emulator reaches a development bridge
  through `adb reverse tcp:<port> tcp:<port>` at 127.0.0.1, not through 10.0.2.2.
- **No browsers.** `/m/` HTTP requests with any `Origin` header are refused (browsers send one, the
  app's fetch doesn't). The WebSocket upgrade accepts no `Origin` or exactly `http://<Host>`,
  which React Native's WebSocket always sends; any other is refused.
- **Writes stay narrow.** Everything goes to live terminals on this machine only: a name that
  herdr resolves to another machine's terminal is refused, and those never show in the inbox.
  Every `hc` call puts `--` before the terminal and the text, and a terminal id can't start with
  `-`, so a text such as `-h` is typed, never read as an option. Interrupt, answer and seen only
  go to terminals that run a coding agent; send, keys and the screen work for any live terminal,
  for the app's Screen view. Sending
  to Claude Code uses the same gate as the desktop view. Sending to anything else (codex, other
  agents, a shell) relies on herdr's own guards: `hc send` waits for the person's unsent draft
  there (up to 60 s) and refuses a program that reports itself blocked. Keys are limited to a
  fixed list (`KeyName`). Interrupt works only while the agent is working.
- **An agent's pictures show in the chat.** The bridge adds them to the conversation as it reads
  it (`src/pictures.ts`): a reply carries the picture files its text names (absolute, `~/`, or
  relative to the session's folder); an image the agent read (Claude's and Antigravity's `Read`,
  Codex's image view) and one it generated (Codex's image generation, Antigravity's
  `generate_image`, by the saved path in the result) follow their call as a block of pictures
  alone. A picture's id is a hash of its real path, served by `GET /m/attachments/:id` next to
  the phone's own uploads: only files a conversation named, only while their first bytes are a
  PNG, JPEG, WebP or GIF, and at most 30 MB. The desktop page doesn't show them.
- **A new agent opens as a chat at once.** Claude Code, Codex and Antigravity all start their
  conversation file with the first message. Until one is found the bridge serves an empty chat
  (a session with no id) that takes that first message; the real conversation replaces it when
  it appears.
- **A new terminal starts where the space works.** The folder is the one most of the space's
  live terminals are in, each by its program's folder (`hc get`'s `foreground.cwd`) or else its
  shell's; the first on a tie. The Herdr app's own folder for a space follows whichever terminal
  last moved, so it is only the fallback, and the home folder after it.
- **Codex has a chat too.** Codex keeps each conversation in
  `~/.codex/sessions/<y>/<m>/<d>/rollout-….jsonl`, written by its background app server from the
  first message on, so nothing ties the terminal's process to the file. The bridge finds the
  Codex program under the terminal's shell (`ps`), its folder (`lsof`), and takes the thread
  made in that folder since the program started (the newest one, so `/new` is followed), or the
  thread written since when it resumed an older one (`src/codex.ts`). Two Codex programs in one
  folder are told apart by their start times, and the session is then marked a guess. The file's
  `event_msg` items become the same display ops as Claude's: messages, commands with their
  output, file changes as edits, "Worked for …", "Interrupted". Sending and interrupting use
  herdr's own guards; a blocked Codex (an approval) is answered on the screen view, and pictures
  stay Claude-only.
- **So does Antigravity (`agy`).** agy writes a readable log of each conversation, one finished
  step per line: `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl`.
  Which conversation a terminal holds comes from the agy process itself (`lsof`): the
  `conversations/<id>.db` it holds open while it works, else the conversation its own log file
  (`log/cli-….log`, open all its life) named last (`src/antigravity.ts`). Its steps become the
  same ops: the prompt, thinking, replies, tool calls named like Claude's where they match
  (commands, reads, edits, searches) with their results in order, background-task results as
  notices. Sending, interrupting and pictures: as for Codex. Its permission request ("Run this
  command?") and its folder trust question are read off the screen as buttons
  (`src/agyprompt.ts`); agy's lists take no digits, so an answer moves the cursor to the option
  and presses Enter.
- **A grey suggestion is not a draft.** `hc read` gives plain text, where Claude's prompt
  suggestion reads like typing. When the box holds text, the bridge looks once more through a
  watch-only attach (`hc attach --observe`: it never types or resizes), which paints the screen
  with its styles, and takes a box whose every character is drawn dim for empty
  (`src/ghost.ts`). One look stands for the same text for 10 s in the live feed; a send always
  looks again. A box it can't judge counts as a draft.
- **Text in Claude's input box is the person's call.** A draft refuses a send, and the gate then
  carries the box's text as `draft`. The app may send anyway (`overDraft`): a suggestion is replaced by the message;
  typed text stays, and the message is appended right after it, with no space, and both are
  submitted. Or it may clear the box (`clear-draft`), only while Claude isn't working, since Esc
  would interrupt it. Clearing types one `x` first: if the box then shows only `x`, nothing was
  typed (a suggestion vanishes under typing and returns when the box is empty), and backspace
  restores it. Otherwise `esc esc` clears the text, several lines and any cursor position too,
  and the same `x` test proves the box is empty. It never presses `esc esc` on an empty box,
  which opens Claude's Rewind menu, or `ctrl+c`, which arms "ctrl+c again to exit"; a menu that
  opens anyway is closed with one `esc` and reported. It takes about a second.
- **One answer per dialog screen.** An option id is the option's number and 64 bits of SHA-256
  over the dialog (its kind, question, the command or plan, its steps, every option and its
  tick) and the blocked state it was read in (herdr's `status_ms` and `turn`). An answer re-reads
  the screen and presses keys only if Claude is still blocked, the dialog parses to the same id,
  and that screen wasn't answered yet. A double tap or a retry gets 409, also when the next
  dialog looks the same. A dialog with several steps changes with every answer, so each step
  takes one; a step that didn't change can be tried again after 8 s. The keys are planned from
  where the cursor is: a digit picks or ticks an option only from a plain option (in a text
  field it would be typed), so the cursor is moved first when needed; free text is pasted into
  the option's field with `hc send --force`. A dialog whose top (or the plan's frame) scrolled
  off the screen isn't read at all: what would be approved can't be shown, and the app shows the
  screen instead. **One race remains:** the person can answer on the computer between the
  bridge's read and herdr's key press (`hc keys` waits for about 3 s of quiet first). The keys
  then land in whatever is on the screen: as stray characters in Claude's input box, or as a
  choice in a dialog that opened meanwhile.
- **Errors don't stop the server.** A transcript that vanishes or can't be read mid-read gives
  nothing rather than an exception; timer and promise callbacks log their errors, and the process
  logs any uncaught error and keeps serving the page and the phone. Every write is logged to the server log with
  time, terminal, action and outcome, but never the text.
- **Pictures.** `POST /m/t/:id/attach` takes the raw file, at most 10 MiB, only for terminals
  running Claude Code. Its header must parse as a PNG, JPEG, WebP or GIF to its end marker (the
  Content-Type header is ignored), at most 8000 pixels on a side, and the file must then decode:
  a PNG is checked to its last byte (chunk CRCs, image data inflating to exactly the promised
  size, since macOS shows a cut-short PNG that Claude's API refuses), and every picture is
  converted once by macOS's own decoder (`sips`, killed after 15 s) before it is kept. Lossless
  and arithmetic-coded JPEGs are refused. A picture Claude's API can't process would break every
  later call of that session until `/clear`. Where `sips` is missing, the header and PNG checks
  decide alone. It is kept as
  `<random id>.<ext>` (128 random bits) in `$HERDR_CLAUDE_VIEW_STATE/attachments` (folder 0700,
  files 0600), never in a project, so git never sees it, and deleted 7 days after upload; when
  the 500 MB store is full, the oldest pictures make room. The listeners take request bodies up
  to 20 MiB, so a picture somewhat over its limit still gets a reason; every route also caps what it reads itself (a chunked body has no length
  for the listener to check), JSON requests at 256 KiB. A send that names
  pictures pastes their paths alone on one line before the text: Claude Code turns such a line
  into attached images, as if they were pasted at the desktop, with no permission prompt and no
  Read tool. Claude Code can lose the Enter while it shrinks a big picture (seen with a noisy
  4.4 MB PNG, not with a smoother 5.1 MB one), leaving the message whole in its input box; `hc`
  can't paste without pressing Enter, so the bridge checks afterwards. It presses Enter again
  (at most 3 times in about 10 s) only while the box holds exactly what it pasted (the draft
  that was there, this send's picture tokens, then the text or its paste token; spaces and line
  breaks aside, as the box wraps), and only when herdr says Claude is idle or done, reading the
  box once more right before the press: an idle Claude can't open a dialog by itself. If the box
  shows another picture-token text in two reads in a row (someone typed or pasted into it) it
  stops and answers 409 "Couldn't confirm the message was sent…"; if the message is still there
  untouched, 409 "The message is in Claude's input box … press Enter to send it". When Claude was
  idle at the send, an emptied box counts as sent only with evidence from herdr (the send saw
  Claude start, or it is working, or its turn count moved on); without it, for example when the
  owner cleared the box, the answer is the "couldn't confirm" 409. Any send whose typing times out
  (15 s, 75 s over a draft) may have pasted already, so it is reported as unconfirmed too. Picture sends to one terminal go
  one at a time. The write log notes each extra Enter. In the chat, the prompt's user block lists the phone's pictures by id
  (`GET /m/attachments/:id` loads one), learned from the line in which Claude Code records each
  picture's source file; the picture data in the transcript never goes to the phone. The log
  records time, terminal, size and type, never content.
- **New terminals.** `POST /m/terminals` checks that the space is one of this machine's open
  spaces (`herdr-app ls`), then runs `hc run --bg --no-parent` with no program (the login shell)
  in the space's folder and Herdr's `herdr.space` and a new `herdr.tab` label; the Herdr app
  adopts that as a new tab in the space without switching the desktop's view. With no parent it
  outlives the bridge. A `name` also names the tab (`herdr-app do tab.rename`, besides
  `space.new` the only command the bridge sends the app). A `run` line (one line, no control characters) is typed once the
  shell shows its prompt. The terminal carries the `hcv.phone` label, which keeps it in the inbox
  as a `shell` row while no agent runs in it. At most 10 of them may be open at once (counted by
  that label, one start at a time); more get 429 until some are closed. Every start is logged
  with its space, never the `run` text.
- **New spaces.** `GET /m/folders?path=…` lists one folder's subfolders by name (no files, no
  hidden folders, at most 500), with the folders that hold the open spaces' folders as places to
  start from. `POST /m/spaces` checks that the folder exists, then asks the Herdr app for the
  space (`herdr-app do space.new` with `focus: false`, so the desktop keeps showing what it
  shows) and gives its shell the `hcv.phone` label (`hc label`), so it counts toward the same 10
  and shows in the inbox. A `run` line is typed as for a new terminal. Every one is logged
  without its folder, name or `run` text.
- **Closing and renaming.** `POST /m/spaces/:id` and `POST /m/t/:id/tab` (the tab that holds
  that terminal) take `{ op: "close" }` or `{ op: "rename", name }`. The bridge checks in
  `herdr-app ls` that the space or the tab is open on this machine, then runs the Herdr app's own
  command (`space.close`, `tab.close` with `confirmed: true`, `space.rename`, `tab.rename`).
  Closing ends the terminals inside without a question on the computer: the app asks first.
  Hibernating, waking and priorities are not here: the Herdr app has no commands for them.
  Logged with the space id or the terminal, never the name.
- **The app's update.** `GET /m/app` describes `mobile/dist/herdr-chat.apk` (next to the bridge's
  code; `HERDR_CLAUDE_VIEW_APP_DIR` overrides the folder) from its sidecar `herdr-chat.json`, and
  `GET /m/app/apk` serves the file. A build is offered only while the APK's size, SHA-256 and MD5
  match the sidecar; they are checked again only when either file's size or mtime changes.
- **Write allowlist for development.** With `HERDR_CLAUDE_VIEW_WRITE_ALLOW=t7,my-test` (addresses
  or names), every write to any other terminal is refused. New terminals are refused too, except
  in spaces listed as `space:<id>`, and new spaces unless `space:new` is listed.

### What the bridge reads

- **Inbox.** One `hc events --json` follower for all phones (restarted with backoff when it ends,
  stopped a minute after the last phone leaves). Bursts are sent at most every 250 ms. `unread`
  is Herdr's own rule: the terminal's `turn` is above its `herdr.seen` label, and it isn't
  working. `pinned` is the `herdr.pinned` label. Titles and previews come from the end of the
  transcript (the last 1 MB at first, then only what was appended; never more than 1 MB at once).
- **The desktop sidebar.** The phone groups its agents the way the Herdr app's sidebar does, and
  the bridge only reads; it never writes the app's files.
  - **Data.** The app's spaces, in the sidebar's order, come from `herdr-app ls` (this machine's
    only). Workspaces (Default and Personal), colors, priorities and hibernated spaces come from
    `$HERDR_APP_HOME/shared.json` (default `~/.config/herdr-app`), read by the same rules as the
    sidebar mod `honke-spaces`:
    - A color name becomes the hex color the mod draws.
    - A priority for today is 0 after its `until`.
    - The Personal switch shows only when a space really is in it.
  - **Space of each agent.** Taken from `herdr-app ls`, else the terminal's `herdr.space` label.
  - **Git.** Read from where a space's first terminal is. It runs
    `git --no-optional-locks status --porcelain=v2 --branch`, with a 3 s timeout and at most two at
    once. It runs again only when its answer could have changed: a new place, a space that moved,
    an agent in it that stopped working, or once a minute.
  - **Worktrees.** As in the mod, a git worktree's space is listed right after its checkout's
    space in the same workspace, with `worktreeOf` naming that space. `git.repo` carries the
    repo's name only where the desktop shows it.
  - **Updates.** The rest is read every 3 s and on herdr events, only while a phone is connected.
    A `sidebar` frame goes out after the first `agents` frame and again only when something
    changed.
  - **Failures.** A Herdr app that isn't running or hangs, or a shared.json that is missing,
    broken or over 8 MB, gives `sidebar: null`; the frame comes back once the state can be read.
- **Sessions.** The same resolution as the desktop view, in every Claude config folder (`~/.claude`,
  each `~/.claude-*`, and the process's own `$CLAUDE_CONFIG_DIR`). A watched session is kept in
  memory, once for all phones, and paged backwards by turns. A turn starts at a prompt or a command.
  A long transcript is read in 4 MB slices, at most 40 ms per 400 ms tick, so the server keeps
  answering while it loads; watchers get the session once it has been read to its end. The config
  folder of a running Claude comes from its environment (`ps eww`, after the command line), cached
  per pid and process start time.
- **Background counts.** The same screen read gives `meta.background`: the counts on Claude
  Code's mode line ("6 background tasks · 12 agents"), in its own words. Only the last lines of
  the screen are searched, and only for the words Claude uses there (`src/footer.ts`).
- **Dialogs.** When the agent is blocked, the screen is read and turned into a `Prompt` only for
  dialogs known for sure: a permission request ("Do you want to …?"), questions from
  AskUserQuestion, and plan approval. A dialog with several questions is read a step at a time
  (`steps` names them all; the last step reviews the answers), multiple choice carries each
  option's tick and its Next/Submit row, and an option that opens a text field ("Type something
  else", "Tell Claude what to change") is an `input` option that takes typed text. Footers are
  matched in any case: Claude Code 2.1 writes them in lower case. Amending a permission ("tab
  to amend") and any other dialog are not read: `prompt: null`, and the app shows the screen
  with a key bar.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `HERDR_CLAUDE_VIEW_PORT` | `7841` | Port on every address. |
| `HERDR_CLAUDE_VIEW_LISTEN` | the saved `listen` setting | Extra addresses for `/m/`, comma-separated IPs on loopback or Tailscale; `tailscale` for the Tailscale IPv4. |
| `HERDR_CLAUDE_VIEW_LISTEN_INSECURE` | (none) | `1` also allows other IP addresses (a LAN). Never `0.0.0.0` or `::`. |
| `HERDR_CLAUDE_VIEW_STATE` | `~/.local/state/herdr-claude-view` | Hook mappings, the token, the server log. |
| `HERDR_APP_HOME` | `~/.config/herdr-app` | Where the Herdr app keeps shared.json (read for the phone's sidebar). |
| `HERDR_CLAUDE_VIEW_WRITE_ALLOW` | (none) | Only these terminals (addresses or names) accept writes, new terminals start only in spaces listed as `space:<id>`, and new spaces are made only with `space:new` listed. |
| `HERDR_CLAUDE_VIEW_APP_DIR` | `mobile/dist` next to the code | Where the phone app's release build and its sidecar are. |

A development bridge, beside the real server, that can only write to one throwaway terminal:

```sh
HERDR_CLAUDE_VIEW_PORT=7842 HERDR_CLAUDE_VIEW_STATE=/tmp/hcv-dev HERDR_CLAUDE_VIEW_WRITE_ALLOW=hcv-test \
  bun src/cli.ts serve
HERDR_CLAUDE_VIEW_PORT=7842 HERDR_CLAUDE_VIEW_STATE=/tmp/hcv-dev bun src/cli.ts pair --url http://127.0.0.1:7842
HERDR_CLAUDE_VIEW_STATE=/tmp/hcv-dev bun scripts/mobile-smoke.ts --url http://127.0.0.1:7842
```

`scripts/mobile-smoke.ts` is a scripted phone: it prints the inbox and the desktop sidebar,
watches a session and pages its history back to the start. It only reads. It takes the token from `$HERDR_CLAUDE_VIEW_TOKEN`
or the state folder, never from the command line. `--origin` makes its WebSocket send the Origin that
React Native's does (`--origin <value>` sends any other, to see it refused). To resolve sessions started before the hook wrote
into the development state folder, link its `terminals` folder to the real one.

`scripts/mobile-roundtrip.ts` does the writes of a phone, one round trip per command, and checks
the result: `picture` uploads a picture to a Claude terminal, sends it and waits for Claude's
reply; `terminal` starts a shell in a space, waits for it in `agents`, types a line and re-runs it
with keys; `app` downloads the offered build and checks its size and hashes. Point it only at
terminals and spaces you use for testing, and remove the terminals it starts.

## How it works

- **Finding the session.** On every SessionStart (startup, resume, `/clear`, compaction),
  `hook/session-start.sh` writes `~/.local/state/herdr-claude-view/terminals/<terminal>.json`
  with the session id and transcript path. The hook prints nothing, always exits 0, and does
  nothing outside Herdr. Sessions that started before the hook was installed have no such file.
  For those, the server asks `hc` for the terminal's foreground process and reads the file
  Claude Code keeps for each running process, `~/.claude/sessions/<pid>.json`. The hook's file
  wins when it was written after that process started, because it follows `/clear`.
- **Server** (`src/server.ts`, Bun, `127.0.0.1:7841`). For each open page it follows the mapping.
  After a `/clear`, the page switches to the new session. It reads new transcript lines every
  400 ms (`src/tail.ts`) and turns them into display blocks (`src/parse.ts`). It sends the blocks
  over a WebSocket, along with the agent's status from `hc` every 3 s.
- **Page** (`web/`). It renders the last 30 turns, with older turns behind a button, then adds
  new blocks as they arrive. It scrolls to the bottom only when you are already at the bottom.
  Mermaid loads from jsDelivr the first time a diagram appears.

Set `HERDR_CLAUDE_VIEW_PORT` or `HERDR_CLAUDE_VIEW_STATE` to override the port or the state folder.

## Known limits

- **A guess is the last resort.** When neither the hook's file nor the process's file is found,
  the view shows the newest transcript in the terminal's folder, marked "guessed session". If
  other agents work in the same folder, the guess can be wrong.
- **Local terminals only.** Terminals on other machines (`vps/t7`) are not supported.
- **The popup and the split are drawn by a separate native window.** A Herdr window frame grab
  (`herdr-app shot`) shows only a flat area where the page is.
- **The transcript format** is internal to Claude Code. Unknown content blocks show up as a red
  "Unrecognized transcript content" line instead of disappearing.
- **Thinking text** is usually empty in the transcript, so most thoughts show only their duration.
- **Subagent transcripts** are not rendered. A subagent call shows its description, prompt and
  final report.
- **Rewinds** are detected when a typed prompt has a sibling prompt on the newest branch. The
  rewound branch is hidden.
- **Pictures rely on Claude Code's paste.** It turns a pasted line of image paths into attached
  images (checked on Claude Code 2.1.345). If a later version stops doing that, Claude gets the
  paths as text and may ask to read the files. Paths are split at spaces, so a state folder whose
  path has a space can't take pictures (the send says so).
- **The server doesn't reload code.** After you pull changes, stop the server (`kill <pid>` from
  `status`) so that the next `open` restarts it.

## Development

```sh
bun test            # parser and tail tests on invented fixtures in test/fixtures
bun run typecheck
HERDR_CLAUDE_VIEW_STATE=/tmp/hcv bun src/cli.ts serve
```

To view any transcript, write a mapping file by hand, such as
`/tmp/hcv/terminals/demo.json` with `{"transcript_path": ".../test/fixtures/demo.jsonl", "cwd": "/Users/demo/shop"}`.
Then open `/t/demo`.
