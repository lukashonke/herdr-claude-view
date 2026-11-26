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

## How it works

- **Hook.** On every SessionStart (startup, resume, `/clear`, compaction),
  `hook/session-start.sh` writes `~/.local/state/herdr-claude-view/terminals/<terminal>.json`
  with the session id and transcript path. The hook prints nothing, always exits 0, and does
  nothing outside Herdr.
- **Server** (`src/server.ts`, Bun, `127.0.0.1:7841`). For each open page it follows the mapping.
  After a `/clear`, the page switches to the new session. It reads new transcript lines every
  400 ms (`src/tail.ts`) and turns them into display blocks (`src/parse.ts`). It sends the blocks
  over a WebSocket, along with the agent's status from `hc` every 3 s.
- **Page** (`web/`). It renders the last 30 turns, with older turns behind a button, then adds
  new blocks as they arrive. It scrolls to the bottom only when you are already at the bottom.
  Mermaid loads from jsDelivr the first time a diagram appears.

Set `HERDR_CLAUDE_VIEW_PORT` or `HERDR_CLAUDE_VIEW_STATE` to override the port or the state folder.

## Known limits

- **Sessions started before the hook** have no mapping yet. For those, the view guesses: it shows
  the newest transcript in the terminal's project folder, marked "guessed session". If other
  agents work in the same folder, the guess can be wrong. A restart or `/clear` makes it exact.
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
