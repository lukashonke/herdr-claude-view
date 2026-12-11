// A demo dialog with several questions, as the bridge reads Claude Code's: one step at a time,
// multiple choice with its Next row, a free-text option on each question, and a review at the end.
// Pure: `prompt()` is what the bridge would send for the step on screen, `apply()` what an answer
// does to it.
import type { AnswerBody, Prompt, PromptOption } from "../protocol";

export interface DemoQuestion {
  /** The step's short name. */
  label: string;
  title: string;
  multi?: boolean;
  options: { label: string; description?: string }[];
}

interface StepState {
  /** Indexes of the options chosen (one at most unless multi). */
  picked: Set<number>;
  /** The free-text answer; "" when none. */
  text: string;
}

export const REVIEW_TITLE = "Review your answers";
const FREE_TEXT = "Type something else";

export type Applied = { ok: true; end?: "submit" | "cancel" } | { ok: false; reason: string };

export class DemoDialog {
  private step = 0;
  private version = 0;
  private state: StepState[];

  constructor(private questions: readonly DemoQuestion[]) {
    this.state = questions.map(() => ({ picked: new Set(), text: "" }));
  }

  private answer(i: number): string[] {
    const s = this.state[i]!;
    return [...[...s.picked].sort((a, b) => a - b).map((n) => this.questions[i]!.options[n]!.label), ...(s.text ? [s.text] : [])];
  }

  /** The answers so far, one line per question. */
  summary(): string {
    return this.questions.map((q, i) => `${q.label}:  ${this.answer(i).join(", ")}`).join("\n");
  }

  prompt(): Prompt {
    const id = (n: number) => `${n}.d${this.step}v${this.version}`;
    const steps = [...this.questions.map((q, i) => ({ label: q.label, done: this.answer(i).length > 0 })), { label: "Submit", done: false }];
    if (this.step >= this.questions.length)
      return {
        kind: "question",
        title: REVIEW_TITLE,
        detail: this.summary(),
        steps,
        options: [
          { id: id(1), label: "Submit answers", selected: true },
          { id: id(2), label: "Cancel", selected: false },
        ],
      };
    const q = this.questions[this.step]!;
    const s = this.state[this.step]!;
    const options: PromptOption[] = q.options.map((o, n) => ({
      id: id(n + 1),
      label: o.label,
      ...(o.description ? { description: o.description } : {}),
      selected: n === 0,
      ...(q.multi ? { checked: s.picked.has(n) } : {}),
    }));
    options.push({ id: id(q.options.length + 1), label: FREE_TEXT, selected: false, input: true, ...(q.multi ? { checked: !!s.text } : {}), ...(q.multi && s.text ? { value: s.text } : {}) });
    return { kind: "question", title: q.title, detail: "", steps, options, ...(q.multi ? { confirm: "Next" as const } : {}) };
  }

  apply(a: AnswerBody): Applied {
    const last = this.questions.length;
    const go = (to: number): Applied => {
      this.step = Math.max(0, Math.min(last, to));
      this.version++;
      return { ok: true };
    };
    if ("move" in a) return go(this.step + (a.move === "next" ? 1 : -1));
    const now = this.prompt();
    const at = now.options.findIndex((o) => o.id === a.option);
    if (at < 0) return { ok: false, reason: "The dialog changed; look at it again" };
    if (this.step >= last) return { ok: true, end: at === 0 ? "submit" : "cancel" };
    const q = this.questions[this.step]!;
    const s = this.state[this.step]!;
    if (now.options[at]!.input) {
      if (a.text === undefined) return { ok: false, reason: "This option takes text" };
      if (!a.text && !s.text) return { ok: false, reason: "No text to send" };
      s.text = a.text;
      if (q.multi) return go(this.step);
      s.picked.clear();
      return go(this.step + 1);
    }
    if (a.text !== undefined) return { ok: false, reason: "This option takes no text" };
    if (q.multi) {
      if (!s.picked.delete(at)) s.picked.add(at);
      return go(this.step);
    }
    s.picked = new Set([at]);
    s.text = "";
    return go(this.step + 1);
  }
}
