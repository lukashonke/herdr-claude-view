// Claude's markdown as React Native views: paragraphs and headings as selectable text, lists and
// task lists, quotes, code blocks (language label, copy button, sideways scroll, syntax colors)
// and tables that keep their columns readable and scroll sideways when wider than the chat.
// Parsing lives in src/lib/markdown.ts; this file only draws the tree.
import * as Clipboard from "expo-clipboard";
import { createContext, memo, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Linking, Pressable, ScrollView, Text as RNText, View } from "react-native";

import { haptic } from "@/lib/haptics";
import { highlight, type Hl } from "@/lib/highlight";
import { deceptiveHost, inlineText, parseMarkdown, type Align, type Inline, type MdBlock } from "@/lib/markdown";
import { cn } from "@/lib/cn";
import { withAlpha } from "@/lib/color";
import { useColors, useTypeScale } from "@/theme/appearance";
import { Icon, Icons, Text } from "@/ui";
import { GUTTER } from "./layout";

/** The width the chat's content has (the list's width minus its gutters), and the gutter. */
export const ContentWidth = createContext<{ width: number; gutter: number }>({ width: 360, gutter: 16 });

export const Markdown = memo(function Markdown({ text, tone = "default" }: { text: string; tone?: "default" | "muted" }) {
  const tree = useMemo(() => parseMarkdown(text), [text]);
  return <Blocks blocks={tree} tone={tone} />;
});

function Blocks({ blocks, tone, tight }: { blocks: readonly MdBlock[]; tone: "default" | "muted"; tight?: boolean }) {
  return (
    <View className={tight ? "gap-1.5" : "gap-3"}>
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} tone={tone} />
      ))}
    </View>
  );
}

function BlockView({ block: b, tone }: { block: MdBlock; tone: "default" | "muted" }) {
  switch (b.t) {
    case "p":
      return (
        <Text selectable tone={tone}>
          <Spans c={b.c} />
        </Text>
      );
    case "h":
      return (
        <Text selectable variant={b.level === 1 ? "title" : b.level === 2 ? "headline" : "body"} weight="semibold" tone={tone} className={b.level <= 2 ? "mt-1" : undefined}>
          <Spans c={b.c} />
        </Text>
      );
    case "code":
      return <CodeBlock code={b.text} lang={b.lang} />;
    case "quote":
      return (
        <View className="border-l-[3px] border-border-strong pl-3">
          <Blocks blocks={b.c} tone="muted" />
        </View>
      );
    case "list":
      return <List block={b} tone={tone} />;
    case "table":
      return <Table block={b} />;
    case "hr":
      return <View className="my-1 h-px bg-separator" />;
    case "plain":
      return (
        <Text selectable tone={tone}>
          {b.text}
        </Text>
      );
  }
}

function List({ block: b, tone }: { block: Extract<MdBlock, { t: "list" }>; tone: "default" | "muted" }) {
  const wide = b.ordered && b.start + b.items.length > 10;
  return (
    <View className="gap-1.5">
      {b.items.map((it, i) => (
        <View key={i} className="flex-row">
          <View className={cn("items-end pr-2", wide ? "w-8" : "w-6")}>
            {it.task !== null ? (
              <View className={cn("mt-[3px] size-4 items-center justify-center rounded-xs border", it.task ? "border-accent bg-accent" : "border-border-strong")}>
                {it.task && <Icon icon={Icons.Check} size={12} tone="accent-fg" strokeWidth={3} />}
              </View>
            ) : b.ordered ? (
              <Text tone="muted">{`${b.start + i}.`}</Text>
            ) : (
              <Text tone="muted">•</Text>
            )}
          </View>
          <View className="min-w-0 flex-1">
            <Blocks blocks={it.c} tone={it.task ? "muted" : tone} tight />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Inline runs inside one <Text>: nested <Text> spans, so a paragraph stays one selectable unit. */
function Spans({ c, code }: { c: readonly Inline[]; code?: number }) {
  const colors = useColors();
  const scale = useTypeScale();
  const codeSize = code ?? scale.body.size * 0.88;
  return (
    <>
      {c.map((x, i) => {
        switch (x.t) {
          case "text":
            return x.text;
          case "br":
            return "\n";
          case "strong":
            return (
              <RNText key={i} className="font-ui-semibold">
                <Spans c={x.c} code={codeSize} />
              </RNText>
            );
          case "em":
            return (
              <RNText key={i} className="font-ui-italic">
                <Spans c={x.c} code={codeSize} />
              </RNText>
            );
          case "del":
            return (
              <RNText key={i} style={{ textDecorationLine: "line-through" }}>
                <Spans c={x.c} code={codeSize} />
              </RNText>
            );
          case "code":
            return (
              <RNText key={i} className="font-code text-fg" style={{ fontSize: codeSize, backgroundColor: colors["inline-code-bg"] }}>
                {` ${x.text} `}
              </RNText>
            );
          case "link": {
            const href = x.href;
            return (
              <RNText
                key={i}
                className={href ? "text-accent-text underline" : undefined}
                onPress={href ? () => openLink(inlineText(x.c), href) : undefined}
                accessibilityRole={href ? "link" : undefined}
              >
                <Spans c={x.c} code={codeSize} />
              </RNText>
            );
          }
        }
      })}
    </>
  );
}

/** Open a link; first confirm when its text names another host than the one it opens. */
function openLink(text: string, href: string) {
  const open = () => Linking.openURL(href).catch(() => haptic("error"));
  const real = deceptiveHost(text, href);
  if (!real) return void open();
  haptic("warning");
  Alert.alert("This link goes somewhere else", `The text says ${text.trim()}, but the link opens ${real || "another address"}:\n\n${href}`, [
    { text: "Cancel", style: "cancel" },
    { text: `Open ${real || "it"}`, onPress: open },
  ]);
}

// ------------------------------------------------------------------ code

const HL_CLASS: Record<Exclude<Hl, null>, string> = {
  keyword: "text-hl-keyword",
  string: "text-hl-string",
  number: "text-hl-number",
  title: "text-hl-title",
  attr: "text-hl-attr",
  comment: "text-hl-comment",
  meta: "text-hl-meta",
};

/** Copy text, with a short "Copied" state for the button that did it. */
export function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return [
    copied,
    (text: string) => {
      Clipboard.setStringAsync(text).then(
        () => {
          haptic("tap");
          setCopied(true);
        },
        () => haptic("error"),
      );
    },
  ];
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, copy] = useCopy();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? "Copied" : label}
      hitSlop={10}
      onPress={() => copy(text)}
      className="h-7 flex-row items-center gap-1 rounded-sm px-1.5 active:bg-surface-3"
    >
      <Icon icon={copied ? Icons.Check : Icons.Copy} size={13} tone={copied ? "done-text" : "fg-subtle"} />
      <Text variant="caption" tone={copied ? "done" : "subtle"}>
        {copied ? "Copied" : label}
      </Text>
    </Pressable>
  );
}

/** Highlighted code lines in one selectable <Text>. */
export function CodeText({ code, lang, className }: { code: string; lang: string | null; className?: string }) {
  const lines = useMemo(() => highlight(code, lang), [code, lang]);
  return (
    <Text selectable variant="code" className={cn("text-code-fg", className)}>
      {lines.map((line, i) => (
        <RNText key={i}>
          {line.map((r, k) =>
            r.hl ? (
              <RNText key={k} className={HL_CLASS[r.hl]}>
                {r.text}
              </RNText>
            ) : (
              r.text
            ),
          )}
          {i < lines.length - 1 ? "\n" : ""}
        </RNText>
      ))}
    </Text>
  );
}

export function CodeBlock({ code, lang, header = true }: { code: string; lang: string | null; header?: boolean }) {
  return (
    <View className="overflow-hidden rounded-md border border-border bg-code-bg">
      {header && (
        <View className="h-9 flex-row items-center justify-between border-b border-border pl-3 pr-1.5">
          <Text variant="caption" mono tone="subtle" numberOfLines={1}>
            {lang || "text"}
          </Text>
          <CopyButton text={code} />
        </View>
      )}
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerClassName="px-3 py-2.5">
        <CodeText code={code} lang={lang} />
      </ScrollView>
    </View>
  );
}

// ------------------------------------------------------------------ tables

const MIN_COL = 64;
const MAX_COL = 260;

function Table({ block: b }: { block: Extract<MdBlock, { t: "table" }> }) {
  const { width: avail, gutter } = useContext(ContentWidth);
  const scale = useTypeScale();
  const cols = b.header.length;
  const codeSize = scale.label.size * 0.92;
  const widths = useMemo(() => {
    // Size columns from their widest cell: average glyph widths of the cell font and of the
    // monospace inline code (with its padding spaces).
    const pad = 24 + 2;
    const raw = Array.from({ length: cols }, (_, c) => {
      const cells = [b.header[c] ?? [], ...b.rows.map((r) => r[c] ?? [])];
      // Header cells are semibold, so a little wider per glyph. Generous averages: a column that
      // comes out a few dp short breaks its widest word in two ("Banan|a").
      const widest = Math.max(...cells.map((cell, i) => cellWidth(cell, scale.label.size * (i === 0 ? 0.66 : 0.6), codeSize * 0.62)));
      return Math.min(MAX_COL, Math.max(MIN_COL, Math.ceil(widest + pad)));
    });
    const total = raw.reduce((s, w) => s + w, 0);
    // A table narrower than the chat stretches to fill it; a wider one scrolls.
    return total < avail ? raw.map((w) => (w * avail) / total) : raw;
  }, [b, cols, avail, scale.label.size, codeSize]);
  const total = widths.reduce((s, w) => s + w, 0);
  const scrolls = total > avail + 0.5;

  const grid = (
    <View style={{ width: total }} className="overflow-hidden rounded-md border border-border">
      <Row cells={b.header} widths={widths} align={b.align} code={codeSize} header />
      {b.rows.map((r, i) => (
        <Row key={i} cells={r} widths={widths} align={b.align} code={codeSize} last={i === b.rows.length - 1} />
      ))}
    </View>
  );
  if (!scrolls) return grid;
  return <ScrollingTable grid={grid} gutter={gutter} />;
}

/** Width of the fade that says a scrolling table goes on past an edge. */
const EDGE_FADE = 28;

/**
 * A table wider than the chat scrolls sideways. It reaches past the text into the chat's side
 * padding (at most a phone's gutter, so it stays with the column on wide screens), starts
 * aligned with the text, and fades out at an edge it continues past.
 */
function ScrollingTable({ grid, gutter }: { grid: ReactNode; gutter: number }) {
  const colors = useColors();
  const bleed = Math.min(gutter, GUTTER);
  const [box, setBox] = useState({ x: 0, view: 0, content: 0 });
  const more = { left: box.x > 2, right: box.x + box.view < box.content - 2 };
  const fade = (to: "left" | "right") =>
    `linear-gradient(to ${to}, ${withAlpha(colors.screen, 0)} 0%, ${withAlpha(colors.screen, 0.92)} 100%)`;
  return (
    <View style={{ marginHorizontal: -bleed }}>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: bleed }}
        accessibilityHint="Scrolls sideways"
        scrollEventThrottle={32}
        onLayout={(e) => {
          const view = e.nativeEvent.layout.width;
          setBox((b) => (b.view === view ? b : { ...b, view }));
        }}
        onContentSizeChange={(content) => setBox((b) => (b.content === content ? b : { ...b, content }))}
        onScroll={(e) => {
          const x = e.nativeEvent.contentOffset.x;
          setBox((b) => ((b.x > 2) === (x > 2) && (b.x + b.view < b.content - 2) === (x + b.view < b.content - 2) ? b : { ...b, x }));
        }}
      >
        {grid}
      </ScrollView>
      {more.left && <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: EDGE_FADE, backgroundImage: fade("left") }} />}
      {more.right && <View pointerEvents="none" style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: EDGE_FADE, backgroundImage: fade("right") }} />}
    </View>
  );
}

function Row({ cells, widths, align, code, header, last }: { cells: Inline[][]; widths: number[]; align: Align[]; code: number; header?: boolean; last?: boolean }) {
  return (
    <View className={cn("flex-row", header ? "bg-surface-2" : "bg-surface", !last && "border-b border-border")}>
      {widths.map((w, c) => (
        <View key={c} style={{ width: w }} className={cn("px-3 py-2", c > 0 && "border-l border-border")}>
          <Text
            selectable
            variant="label"
            weight={header ? "semibold" : "regular"}
            style={{ textAlign: align[c] === "right" ? "right" : align[c] === "center" ? "center" : "left" }}
          >
            <Spans c={cells[c] ?? []} code={code} />
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Estimated single-line width of a cell: prose glyphs plus monospace code runs. */
function cellWidth(cell: readonly Inline[], glyph: number, mono: number): number {
  let w = 0;
  for (const x of cell) {
    if (x.t === "code") w += (x.text.length + 2) * mono;
    else if (x.t === "text") w += x.text.length * glyph;
    else if (x.t !== "br") w += cellWidth(x.c, glyph, mono);
  }
  return w;
}
