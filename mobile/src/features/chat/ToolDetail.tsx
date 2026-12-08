// What an opened tool call shows: its input (a Bash command, an edit as a small diff, a written
// file, else the raw input) and its result (monospace, cut to a few lines with "Show all", tinted
// when it failed). Subagents show their prompt and final report.
import { useContext, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { cn } from "@/lib/cn";
import type { ToolResult } from "@/state/session";
import { Text } from "@/ui";
import { FeedContext } from "./feedContext";
import { CodeBlock, CodeText, CopyButton, Markdown } from "./Markdown";
import { diffRows, editPairs, resultWorthShowing, splitPath, type ToolBlock } from "./tools";

const OUTPUT_LINES = 12;
const DIFF_LINES = 40;

export function ToolDetail({ block: b, result: r, live }: { block: ToolBlock; result: ToolResult | undefined; live: boolean }) {
  const { cwd } = useContext(FeedContext);
  const i = b.input as Record<string, unknown>;
  let input: React.ReactNode = null;
  switch (b.name) {
    case "Bash":
      input = (
        <View className="gap-1.5">
          {typeof i.description === "string" && !!i.description && (
            <Text variant="caption" tone="muted">
              {i.description}
            </Text>
          )}
          <CodeBlock code={String(i.command ?? "")} lang="bash" header={false} />
        </View>
      );
      break;
    case "Edit":
    case "MultiEdit":
    case "Write": {
      const pairs = editPairs(b);
      const path = splitPath(i.file_path, cwd);
      input = (
        <View className="gap-2">
          {pairs.map((p, k) => (
            <Diff key={k} id={`diff:${b.id}:${k}`} old={p.old} neu={p.new} path={k === 0 ? [path[1], path[0]].filter(Boolean).join("/") : undefined} lang={extOf(path[0])} />
          ))}
        </View>
      );
      break;
    }
    case "Read":
    case "Grep":
    case "Glob":
    case "LS":
      break;
    default:
      if (Object.keys(i).length) input = <CodeBlock code={JSON.stringify(i, null, 2)} lang="json" header={false} />;
  }
  return (
    <View className="gap-2">
      {input}
      {r ? (
        resultWorthShowing(b, r) ? (
          r.text.trim() ? (
            <Output id={`out:${b.id}`} text={r.text} isError={r.isError} />
          ) : (
            <Text variant="caption" tone="subtle">
              No output
            </Text>
          )
        ) : null
      ) : (
        <Text variant="caption" tone="subtle">
          {live ? "Waiting for the result…" : "No result"}
        </Text>
      )}
    </View>
  );
}

export function AgentDetail({ block: b, result: r, live }: { block: ToolBlock; result: ToolResult | undefined; live: boolean }) {
  const { toggle, isOpen } = useContext(FeedContext);
  const i = b.input as Record<string, unknown>;
  const promptId = `prompt:${b.id}`;
  const showPrompt = isOpen(promptId);
  return (
    <View className="gap-3">
      {typeof i.prompt === "string" && !!i.prompt && (
        <View className="gap-1.5">
          <Pressable accessibilityRole="button" hitSlop={6} onPress={() => toggle(promptId)} className="min-h-8 justify-center self-start">
            <Text variant="label" weight="medium" tone="accent">
              {showPrompt ? "Hide the prompt" : "Show the prompt"}
            </Text>
          </Pressable>
          {showPrompt && (
            <View className="rounded-md bg-surface-2 px-3 py-2.5">
              <Text selectable variant="label" tone="muted">
                {i.prompt}
              </Text>
            </View>
          )}
        </View>
      )}
      {r ? (
        r.isError ? (
          <Output id={`out:${b.id}`} text={r.text} isError />
        ) : (
          <View className="gap-1">
            <Text variant="caption" weight="medium" tone="subtle">
              Report
            </Text>
            <Markdown text={r.text || "No report"} />
          </View>
        )
      ) : (
        <Text variant="caption" tone="subtle">
          {live ? "Still running…" : "No report"}
        </Text>
      )}
    </View>
  );
}

/** Monospace output, cut to a few lines until "Show all"; tinted when it is an error. */
export function Output({ id, text, isError }: { id: string; text: string; isError: boolean }) {
  const { toggle, isOpen } = useContext(FeedContext);
  const lines = useMemo(() => text.replace(/\n+$/, "").split("\n"), [text]);
  const all = isOpen(id);
  const cut = lines.length > OUTPUT_LINES + 2 && !all;
  const shown = cut ? lines.slice(0, OUTPUT_LINES).join("\n") : lines.join("\n");
  return (
    <View className={cn("overflow-hidden rounded-md border", isError ? "border-error-soft bg-error-soft" : "border-border bg-code-bg")}>
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerClassName="px-3 py-2.5">
        <Text selectable variant="code" className={isError ? "text-error-text" : "text-code-fg"}>
          {shown}
        </Text>
      </ScrollView>
      {(cut || (all && lines.length > OUTPUT_LINES + 2)) && (
        <View className={cn("flex-row items-center justify-between border-t pl-3 pr-1.5", isError ? "border-error/20" : "border-border")}>
          <Pressable accessibilityRole="button" hitSlop={6} onPress={() => toggle(id)} className="h-9 justify-center">
            <Text variant="caption" weight="medium" tone={isError ? "error" : "accent"}>
              {all ? "Show less" : `Show all ${lines.length} lines`}
            </Text>
          </Pressable>
          <CopyButton text={text} />
        </View>
      )}
    </View>
  );
}

function extOf(name: string): string | null {
  const m = name.match(/\.([a-z0-9]+)$/i);
  return m ? m[1]!.toLowerCase() : null;
}

/** A small red/green line diff of one edit, long ones cut until "Show all". */
function Diff({ id, old, neu, path, lang }: { id: string; old: string; neu: string; path?: string; lang: string | null }) {
  const { toggle, isOpen } = useContext(FeedContext);
  const rows = useMemo(() => diffRows(old, neu), [old, neu]);
  const all = isOpen(id);
  const cut = rows.length > DIFF_LINES + 4 && !all;
  const shown = cut ? rows.slice(0, DIFF_LINES) : rows;
  return (
    <View className="overflow-hidden rounded-md border border-border bg-code-bg">
      {!!path && (
        <View className="h-8 justify-center border-b border-border px-3">
          <Text variant="caption" mono tone="subtle" numberOfLines={1} ellipsizeMode="head">
            {path}
          </Text>
        </View>
      )}
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View className="min-w-full py-1.5">
          {shown.map((row, k) =>
            row.sign === "gap" ? (
              <View key={k} className="h-7 justify-center px-3">
                <Text variant="caption" tone="subtle">
                  {row.count} unchanged {row.count === 1 ? "line" : "lines"}
                </Text>
              </View>
            ) : (
              <View key={k} className={cn("flex-row pr-3", row.sign === "+" ? "bg-diff-add-bg" : row.sign === "-" ? "bg-diff-del-bg" : undefined)}>
                <Text variant="code" className={cn("w-6 text-center", row.sign === "+" ? "text-diff-add-fg" : row.sign === "-" ? "text-diff-del-fg" : "text-fg-subtle")}>
                  {row.sign === " " ? "" : row.sign === "-" ? "−" : "+"}
                </Text>
                {row.sign === " " ? (
                  <CodeText code={row.text || " "} lang={lang} />
                ) : (
                  <Text variant="code" className={row.sign === "+" ? "text-diff-add-fg" : "text-diff-del-fg"}>
                    {row.text || " "}
                  </Text>
                )}
              </View>
            ),
          )}
        </View>
      </ScrollView>
      {(cut || all) && rows.length > DIFF_LINES + 4 && (
        <Pressable accessibilityRole="button" hitSlop={6} onPress={() => toggle(id)} className="h-9 justify-center border-t border-border px-3">
          <Text variant="caption" weight="medium" tone="accent">
            {all ? "Show less" : `Show all ${rows.length} lines`}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
