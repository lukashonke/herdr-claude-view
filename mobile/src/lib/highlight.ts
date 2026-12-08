// Syntax colors for code blocks: highlight.js (pure JS, the same engine as the desktop page) with
// the languages Claude writes most, flattened into lines of colored runs that React Native
// <Text> can render. Pure; tested in highlight.test.ts.
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import csharp from "highlight.js/lib/languages/csharp";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import ini from "highlight.js/lib/languages/ini";
import shell from "highlight.js/lib/languages/shell";

const LANGUAGES = { bash, css, diff, go, java, javascript, json, kotlin, markdown, python, rust, sql, swift, typescript, xml, yaml, csharp, dockerfile, ini, shell };
for (const [name, lang] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, lang);
hljs.registerAliases(["sh", "zsh", "console"], { languageName: "bash" });
hljs.registerAliases(["toml"], { languageName: "ini" });

/** The color roles of the theme (`hl-*` tokens); null is the code's own color. */
export type Hl = "keyword" | "string" | "number" | "title" | "attr" | "comment" | "meta" | null;

export interface Run {
  text: string;
  hl: Hl;
}

/** One code line as colored runs. */
export type CodeLine = Run[];

// highlight.js scope -> theme role, matching web/style.css.
const ROLE: Record<string, Hl> = {
  keyword: "keyword",
  "selector-tag": "keyword",
  built_in: "keyword",
  type: "keyword",
  literal: "keyword",
  string: "string",
  regexp: "string",
  addition: "string",
  symbol: "string",
  number: "number",
  bullet: "number",
  title: "title",
  section: "title",
  name: "title",
  attr: "attr",
  attribute: "attr",
  property: "attr",
  "selector-class": "attr",
  "selector-id": "attr",
  variable: "attr",
  "template-variable": "attr",
  params: "attr",
  comment: "comment",
  quote: "comment",
  deletion: "comment",
  meta: "meta",
  tag: "meta",
  punctuation: "meta",
};

function roleOf(cls: string): Hl {
  // "hljs-title function_" -> title; "hljs-variable constant_" -> number
  const names = cls.split(/\s+/).map((c) => c.replace(/^hljs-/, ""));
  if (names[0] === "variable" && names.includes("constant_")) return "number";
  return ROLE[names[0] ?? ""] ?? null;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'" };
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (m) => ENTITIES[m] ?? m);

/** Turn highlight.js HTML (only <span class> tags, escaped text) into colored lines. */
export function htmlToLines(html: string): CodeLine[] {
  const lines: CodeLine[] = [[]];
  const stack: Hl[] = [];
  const re = /<span class="([^"]*)">|<\/span>|([^<]+)/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1] !== undefined) stack.push(roleOf(m[1]) ?? stack.at(-1) ?? null);
    else if (m[2] !== undefined) {
      const hl = stack.at(-1) ?? null;
      const parts = unescape(m[2]).split("\n");
      parts.forEach((p, i) => {
        if (i > 0) lines.push([]);
        if (!p) return;
        const line = lines.at(-1)!;
        const prev = line.at(-1);
        if (prev && prev.hl === hl) prev.text += p;
        else line.push({ text: p, hl });
      });
    } else stack.pop();
  }
  return lines;
}

const MAX_HIGHLIGHT = 20_000;

/** Normalize a fence's info string to a known language, or null. */
export function languageOf(lang: string | undefined | null): string | null {
  const l = (lang ?? "").trim().split(/\s+/)[0]!.toLowerCase();
  if (!l) return null;
  const alias: Record<string, string> = { ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", py: "python", rs: "rust", yml: "yaml", html: "xml", kt: "kotlin", cs: "csharp" };
  const name = alias[l] ?? l;
  return hljs.getLanguage(name) ? name : null;
}

/** Highlight code as lines of colored runs. Unknown languages and very long code stay plain. */
export function highlight(code: string, lang: string | null | undefined): CodeLine[] {
  const name = languageOf(lang);
  if (name && code.length <= MAX_HIGHLIGHT) {
    try {
      return htmlToLines(hljs.highlight(code, { language: name, ignoreIllegals: true }).value);
    } catch {
      // fall through to plain
    }
  }
  return code.split("\n").map((text) => (text ? [{ text, hl: null }] : []));
}
