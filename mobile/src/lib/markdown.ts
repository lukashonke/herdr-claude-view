// Markdown as a small tree the chat renders with React Native components. The marked lexer does
// the parsing (GitHub flavor: tables, task lists, strikethrough, autolinks); this file reduces its
// tokens to what the app draws. Raw HTML is kept as plain text, never interpreted, and links that
// are not http(s) lose their target. Pure; tested in markdown.test.ts.
import { Lexer, type Token, type Tokens } from "marked";

export type Inline =
  | { t: "text"; text: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "del"; c: Inline[] }
  | { t: "code"; text: string }
  /** `href` is null when the target is not an http(s) URL: show the text, don't open anything. */
  | { t: "link"; href: string | null; c: Inline[] }
  | { t: "br" };

export type Align = "left" | "right" | "center" | null;

export interface ListItem {
  /** null: not a task; else whether it is checked. */
  task: boolean | null;
  c: MdBlock[];
}

export type MdBlock =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: number; c: Inline[] }
  | { t: "code"; lang: string | null; text: string }
  | { t: "quote"; c: MdBlock[] }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "table"; align: Align[]; header: Inline[][]; rows: Inline[][][] }
  | { t: "hr" }
  /** Text shown as it is, unparsed: too long to parse safely (see MAX_MARKDOWN_CHARS). */
  | { t: "plain"; text: string };

/**
 * Longer text is not parsed. marked's inline parsing is quadratic on some input ("a*" repeated:
 * 280 ms for 48k characters in V8, several times that in Hermes), and the parse runs on the JS
 * thread, which would freeze the app. Real replies stay far below this.
 */
export const MAX_MARKDOWN_CHARS = 20_000;
/** Quotes and lists nested deeper than this are shown as their source text: each level is a
 *  nested view, and a hostile "> > > …" would otherwise build thousands. */
const MAX_DEPTH = 8;

/** The host of an http(s) URL, lowercased ("" when there is none). */
export function hostOf(url: string): string {
  return (/^https?:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(url.trim())?.[1] ?? "").toLowerCase();
}

const FILE_EXT = /\.(md|mdx|txt|json|jsonl|ya?ml|toml|lock|ini|cfg|env|log|csv|tsv|xml|html?|css|scss|less|[cm]?[jt]sx?|py|pyi|rb|rs|go|java|kt|kts|swift|c|cc|cpp|h|hpp|cs|php|sh|bash|zsh|fish|ps1|sql|proto|gradle|tf|vue|svelte|lua|dart|ex|exs|zig|nix|pdf|png|jpe?g|gif|svg|webp)$/i;

/**
 * When a link's text looks like an address on another host than the one it opens
 * ("[bank.com](https://evil.example)"), the host it really opens; else null.
 */
export function deceptiveHost(text: string, href: string): string | null {
  const t = text.trim();
  const m = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#]\S*)?$/i.exec(t);
  if (!m) return null;
  // "README.md" or "app.json" is a file name, not a host (unless written as a URL).
  if (!/^https?:\/\//i.test(t) && FILE_EXT.test(m[1]!)) return null;
  const real = hostOf(href);
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
  return bare(m[1]!) === bare(real) ? null : real;
}

export function safeHref(href: string | null | undefined): string | null {
  const h = (href ?? "").trim();
  return /^https?:\/\//i.test(h) ? h : null;
}

function inline(tokens: readonly Token[] | undefined, depth = 0): Inline[] {
  if (depth > MAX_DEPTH) return [{ t: "text", text: (tokens ?? []).map((t) => t.raw).join("") }];
  const out: Inline[] = [];
  const text = (s: string) => {
    if (!s) return;
    const prev = out.at(-1);
    if (prev?.t === "text") prev.text += s;
    else out.push({ t: "text", text: s });
  };
  for (const tok of tokens ?? []) {
    switch (tok.type) {
      case "text": {
        const tt = tok as Tokens.Text;
        if (tt.tokens?.length) out.push(...inline(tt.tokens, depth + 1));
        else text(tt.text);
        break;
      }
      case "escape":
        text((tok as Tokens.Escape).text);
        break;
      case "strong":
        out.push({ t: "strong", c: inline((tok as Tokens.Strong).tokens, depth + 1) });
        break;
      case "em":
        out.push({ t: "em", c: inline((tok as Tokens.Em).tokens, depth + 1) });
        break;
      case "del":
        out.push({ t: "del", c: inline((tok as Tokens.Del).tokens, depth + 1) });
        break;
      case "codespan":
        out.push({ t: "code", text: (tok as Tokens.Codespan).text });
        break;
      case "br":
        out.push({ t: "br" });
        break;
      case "link": {
        const l = tok as Tokens.Link;
        out.push({ t: "link", href: safeHref(l.href), c: inline(l.tokens, depth + 1) });
        break;
      }
      case "image": {
        const im = tok as Tokens.Image;
        const href = safeHref(im.href);
        out.push(href ? { t: "link", href, c: [{ t: "text", text: im.text || href }] } : { t: "text", text: im.text });
        break;
      }
      case "html":
        text((tok as Tokens.HTML).text);
        break;
      default:
        if ("text" in tok && typeof tok.text === "string") text(tok.text);
    }
  }
  return out;
}

function blocks(tokens: readonly Token[], depth = 0): MdBlock[] {
  if (depth > MAX_DEPTH) return [{ t: "plain", text: tokens.map((t) => t.raw).join("").trim() }];
  const out: MdBlock[] = [];
  for (const tok of tokens) {
    switch (tok.type) {
      case "space":
      case "def":
      case "checkbox":
        break;
      case "paragraph":
        out.push({ t: "p", c: inline((tok as Tokens.Paragraph).tokens) });
        break;
      case "text": {
        // Block-level text: the body of a tight list item.
        const tt = tok as Tokens.Text;
        out.push({ t: "p", c: tt.tokens?.length ? inline(tt.tokens) : [{ t: "text", text: tt.text }] });
        break;
      }
      case "heading": {
        const h = tok as Tokens.Heading;
        out.push({ t: "h", level: h.depth, c: inline(h.tokens) });
        break;
      }
      case "code": {
        const c = tok as Tokens.Code;
        out.push({ t: "code", lang: (c.lang ?? "").trim().split(/\s+/)[0] || null, text: c.text });
        break;
      }
      case "blockquote":
        out.push({ t: "quote", c: blocks((tok as Tokens.Blockquote).tokens, depth + 1) });
        break;
      case "list": {
        const l = tok as Tokens.List;
        out.push({
          t: "list",
          ordered: l.ordered,
          start: typeof l.start === "number" ? l.start : 1,
          items: l.items.map((it) => ({ task: it.task ? !!it.checked : null, c: blocks(it.tokens, depth + 1) })),
        });
        break;
      }
      case "table": {
        const tb = tok as Tokens.Table;
        out.push({
          t: "table",
          align: tb.align.map((a) => a ?? null),
          header: tb.header.map((cell) => inline(cell.tokens)),
          rows: tb.rows.map((r) => r.map((cell) => inline(cell.tokens))),
        });
        break;
      }
      case "hr":
        out.push({ t: "hr" });
        break;
      case "html": {
        const h = (tok as Tokens.HTML).text.trim();
        if (h) out.push({ t: "p", c: [{ t: "text", text: h }] });
        break;
      }
      default:
        if ("text" in tok && typeof tok.text === "string" && tok.text.trim()) out.push({ t: "p", c: [{ t: "text", text: tok.text }] });
    }
  }
  return out;
}

export function parseMarkdown(src: string): MdBlock[] {
  if (src.length > MAX_MARKDOWN_CHARS) return [{ t: "plain", text: src }];
  try {
    return blocks(Lexer.lex(src, { gfm: true }));
  } catch {
    return [{ t: "p", c: [{ t: "text", text: src }] }];
  }
}

/** The plain text of inline content (table sizing, accessibility labels). */
export function inlineText(c: readonly Inline[]): string {
  return c.map((i) => (i.t === "text" || i.t === "code" ? i.text : i.t === "br" ? "\n" : "c" in i ? inlineText(i.c) : "")).join("");
}
