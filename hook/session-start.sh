#!/usr/bin/env bash
# Claude Code SessionStart hook: remember which Claude session runs in which Herdr terminal, as
# $HERDR_CLAUDE_VIEW_STATE/terminals/<terminal>.json (default ~/.local/state/herdr-claude-view).
# SessionStart fires on startup, resume, /clear and compaction, so the file follows the session.
# It must never disturb Claude: nothing on stdout (Claude would read it as context), always exit 0,
# and outside Herdr (no $HC_TERMINAL_ID) it does nothing.

[ -n "${HC_TERMINAL_ID:-}" ] || exit 0
case "$HC_TERMINAL_ID" in *[!A-Za-z0-9_-]*) exit 0 ;; esac
{
  dir="${HERDR_CLAUDE_VIEW_STATE:-$HOME/.local/state/herdr-claude-view}/terminals"
  mkdir -p "$dir" &&
    tmp="$(mktemp "$dir/.tmp.XXXXXX")" &&
    if jq -ce --arg t "$HC_TERMINAL_ID" \
      'select(.transcript_path) | {terminal: $t, session_id, transcript_path, cwd, source, updated_at: (now | todate)}' >"$tmp"; then
      mv "$tmp" "$dir/$HC_TERMINAL_ID.json"
    else
      rm -f "$tmp"
    fi
} >/dev/null 2>&1
exit 0
