# herdr-claude-view

A read-only, chat-style view of a Claude Code session running in a Herdr terminal. The terminal
stays as it is. The view reads the session's transcript file and shows it in a Herdr webview
pane, with a proportional font, a centered column, real tables and highlighted code. Tool calls
are folded into one line per run.

![Demo session](docs/screenshots/demo-1400.png)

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
  it. The terminal shows Claude Code's grey prompt suggestion as plain text too, so a suggestion
  also turns sending off. Setting `"promptSuggestionEnabled": false` in Claude Code's settings
  avoids that.
- The state can't be read, or the terminal isn't running Claude.

The write path accepts only requests from the view's own page. It checks that `Host` is
`127.0.0.1:7841` or `localhost:7841` and that `Origin`, when present, is one of those. It requires
`application/json` and a random token. The server makes a new token each time it starts and hands it
to the page over the WebSocket, which checks the Origin. A message can be at most 20,000
characters. Slash commands are sent as plain text, without autocomplete, and images are not
supported.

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
