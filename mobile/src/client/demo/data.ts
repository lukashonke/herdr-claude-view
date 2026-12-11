// Invented demo data: agents, sessions and screens. Nothing here comes from a real session.
// Covers every agent state, helper nesting, unread and pinned rows, and sessions with long
// markdown (tables, code), many tool calls (one failed), thinking, compaction, a slash command,
// a blocked agent with a readable prompt and one without, and a live session (see liveLedger.ts).
import type { AgentSummary, Prompt, Screen, Sidebar } from "../protocol";
import { turn, type Turn } from "./build";
import type { DemoQuestion } from "./dialog";
import { DEMO_PICTURE } from "./pictures";

export const DEMO_MACHINE = "demo-mac";

const MIN = 60_000;

/** Agent rows, relative to `now`. */
export function demoAgents(now: number): AgentSummary[] {
  const a = (p: Partial<AgentSummary> & Pick<AgentSummary, "terminal" | "title" | "state">): AgentSummary => ({
    program: "claude-code",
    chat: true,
    space: null,
    spaceId: demoSpaceId(p.space),
    tab: null,
    cwd: null,
    kind: null,
    msg: null,
    since: now - 5 * MIN,
    parent: null,
    unread: false,
    pinned: false,
    preview: null,
    ...p,
  });
  return [
    a({
      terminal: "t1",
      title: "Fix the checkout discount",
      state: "blocked",
      kind: "permission",
      msg: "Wants to run npm test",
      space: "shop",
      tab: "api",
      cwd: "/Users/demo/shop",
      since: now - 2 * MIN,
      unread: true,
      preview: "The fix is in. I want to run the checkout tests to make sure nothing else depended on the old total.",
    }),
    a({
      terminal: "t2",
      title: "Migrate billing to the new ledger",
      state: "working",
      msg: "Editing src/ledger/migrate.ts",
      space: "billing",
      tab: "main",
      cwd: "/Users/demo/billing",
      since: now - 14 * MIN,
      pinned: true,
      preview: "Moving invoices first, then credit notes. Each batch runs in its own transaction.",
    }),
    a({
      terminal: "t2a",
      title: "Explore ledger schema",
      state: "working",
      msg: "Reading db/schema.sql",
      space: "billing",
      tab: "main",
      cwd: "/Users/demo/billing",
      since: now - 3 * MIN,
      parent: "t2",
      preview: null,
    }),
    a({
      terminal: "t2b",
      title: "Review migration SQL",
      state: "done",
      space: "billing",
      tab: "main",
      cwd: "/Users/demo/billing",
      since: now - 6 * MIN,
      parent: "t2",
      unread: true,
      preview: "Two issues: the credit-note insert misses ON CONFLICT, and the batch size of 50k will hold locks too long.",
    }),
    a({
      terminal: "t2c",
      title: "Check migration lock timeouts",
      state: "blocked",
      kind: "permission",
      msg: "Wants to run psql -f bench/locks.sql",
      space: "billing",
      tab: "main",
      cwd: "/Users/demo/billing",
      since: now - 1 * MIN,
      parent: "t2",
      unread: true,
      preview: "I'd like to measure how long the batch holds row locks on a copy of the invoices table.",
    }),
    a({
      terminal: "t12",
      program: "codex",
      chat: false,
      title: "Find out why the nightly export writes duplicate rows into the analytics warehouse after a daylight saving change",
      state: "blocked",
      kind: "auth",
      msg: "Sign in to continue",
      space: "data-platform-warehouse",
      tab: "nightly-export-investigation",
      cwd: "/Users/demo/data/warehouse",
      since: now - 12 * MIN,
      unread: true,
      preview: null,
    }),
    a({
      terminal: "t3",
      title: "Release notes for 4.2",
      state: "done",
      space: "shop",
      tab: "release",
      cwd: "/Users/demo/shop",
      since: now - 9 * MIN,
      unread: true,
      preview: "Here are the release notes for 4.2, grouped by area, with the two breaking changes called out first.",
    }),
    a({
      terminal: "t4",
      title: "Flaky e2e on Safari",
      state: "error",
      msg: "API error: the model is overloaded",
      space: "web",
      tab: "e2e",
      cwd: "/Users/demo/web",
      since: now - 21 * MIN,
      unread: true,
      preview: "The flake comes from the cookie banner animating over the checkout button.",
    }),
    a({
      terminal: "t5",
      title: "Upgrade to Postgres 17",
      state: "blocked",
      kind: "question",
      msg: "Waiting for your input",
      space: "infra",
      tab: "db",
      cwd: "/Users/demo/infra",
      since: now - 4 * MIN,
      unread: true,
      preview: "Before I touch the replica, which maintenance window should I plan for?",
    }),
    a({
      terminal: "t11",
      title: "Cache session lookups",
      state: "blocked",
      kind: "question",
      msg: "Asking which cache to use",
      space: "api",
      tab: "perf",
      cwd: "/Users/demo/api",
      since: now - 6 * MIN,
      unread: true,
      preview: "Session lookups take 38 ms at p95. Which cache should I add?",
    }),
    a({
      terminal: "t6",
      program: "codex",
      chat: false,
      title: "Refactor auth middleware",
      state: "idle",
      space: "auth-refactor",
      tab: "auth",
      cwd: "/Users/demo/web-auth-refactor",
      since: now - 47 * MIN,
      preview: null,
    }),
    a({
      terminal: "t7",
      title: "Docs site search",
      state: "idle",
      space: "docs",
      tab: "search",
      cwd: "/Users/demo/docs",
      since: now - 3 * 60 * MIN,
      pinned: true,
      preview: "Search now indexes code blocks too. The index grew from 1.2 MB to 1.9 MB.",
    }),
    a({
      terminal: "t8",
      title: "Benchmark the parser",
      state: "done",
      space: "core",
      tab: "bench",
      cwd: "/Users/demo/core",
      since: now - 95 * MIN,
      preview: "The streaming parser is 3.4x faster on files over 10 MB and the same on small ones.",
    }),
    a({
      terminal: "t9",
      title: "Terraform drift check",
      state: "working",
      msg: "Running terraform plan",
      space: "infra",
      tab: "tf",
      cwd: "/Users/demo/infra",
      since: now - 1 * MIN,
      preview: null,
    }),
    a({
      terminal: "t10",
      program: "opencode",
      chat: false,
      title: "scratch",
      state: "unknown",
      space: "core",
      tab: "scratch",
      cwd: "/Users/demo/core",
      since: 0,
    }),
  ];
}

const CROWD_TITLES = ["Tidy the logging", "Bump dependencies", "Speed up CI", "Fix a typo in the docs", "Retry flaky upload", "Profile the startup", "Add an index", "Split the big module"];
const CROWD_STATES = ["idle", "working", "done", "idle", "blocked", "idle", "working", "done"] as const;

/** `n` extra invented agents, to check that a long inbox scrolls smoothly (demo controls). */
export function crowdAgents(now: number, n: number): AgentSummary[] {
  return Array.from({ length: n }, (_, i) => {
    const state = CROWD_STATES[i % CROWD_STATES.length]!;
    return {
      terminal: `c${i}`,
      program: i % 5 === 0 ? "codex" : "claude-code",
      chat: i % 5 !== 0,
      title: `${CROWD_TITLES[i % CROWD_TITLES.length]} #${i + 1}`,
      space: `space-${i % 12}`,
      // Unknown to the sidebar: the list falls back to the space's name and a color from it.
      spaceId: null,
      tab: `tab-${i % 7}`,
      cwd: `/Users/demo/crowd/${i}`,
      state,
      kind: state === "blocked" ? "permission" : null,
      msg: state === "working" ? "Running the tests" : state === "blocked" ? "Wants to run make" : null,
      since: now - (i + 1) * 3 * MIN,
      parent: i % 9 === 4 ? `c${i - 1}` : null,
      unread: state === "done" || state === "blocked",
      pinned: false,
      preview: state === "working" ? null : "Finished the change and checked it with the tests.",
    };
  });
}

// ------------------------------------------------------------------ sidebar

/** The demo sidebar's id for a space name. */
export function demoSpaceId(space: string | null | undefined): string | null {
  return space ? `sp-${space}` : null;
}

/**
 * An invented desktop sidebar: two workspaces, all six avatar colors, every priority, git ahead
 * and behind, a space without agents, a long space name and branch, and hibernated spaces.
 */
export function demoSidebar(now: number): Sidebar {
  const space = (name: string, workspace: "default" | "personal", color: string, priority: -2 | -1 | 0 | 1, git: [string, number, number, string?] | null, worktreeOf: string | null = null) => ({
    id: demoSpaceId(name)!,
    name,
    workspace,
    color,
    priority,
    git: git && { branch: git[0], ahead: git[1], behind: git[2], repo: git[3] ?? null },
    worktreeOf: worktreeOf && demoSpaceId(worktreeOf),
  });
  return {
    spaces: [
      space("docs", "default", "#8B7CF6", 1, ["ranking", 0, 0]),
      space("shop", "default", "#E3814F", 0, ["main", 2, 0]),
      space("billing", "default", "#22A99A", 0, ["ledger-v2", 2, 1]),
      space("web", "default", "#3FAE6A", 0, ["fix/safari-e2e", 0, 3]),
      space("auth-refactor", "default", "#3FAE6A", 0, ["auth-refactor", 1, 0], "web"),
      space("release-train", "default", "#5B8DEF", 0, ["main", 0, 0]),
      space("infra", "default", "#5B8DEF", -1, ["pg17", 0, 0]),
      space("api", "default", "#D9649A", -2, null),
      space("core", "personal", "#5B8DEF", 0, ["parser-bench", 1, 0, "parsekit"]),
      space("data-platform-warehouse", "personal", "#D9649A", 0, ["investigate/nightly-export-duplicate-rows-after-dst", 12, 4]),
    ],
    hibernated: [
      { id: "sp-onboarding", name: "onboarding", workspace: "default", color: "#E3814F", reason: "Waiting for the design review", at: now - 3 * 60 * MIN },
      { id: "sp-mobile-push", name: "mobile-push", workspace: "default", color: "#22A99A", reason: "", at: now - 2 * 24 * 60 * MIN },
      { id: "sp-garden", name: "garden-planner", workspace: "personal", color: "#3FAE6A", reason: "Back to it in spring", at: now - 9 * 24 * 60 * MIN },
      { id: "sp-legacy-export", name: "legacy-export", workspace: "default", color: "#8B7CF6", reason: "Blocked on the vendor's new API keys", at: now - 30 * 24 * 60 * MIN },
    ],
    current: "default",
    workspaces: true,
  };
}

// ------------------------------------------------------------------ prompts

export const CHECKOUT_PROMPT: Prompt = {
  kind: "permission",
  title: "Do you want to proceed?",
  // The shape the bridge reads off Claude Code's dialog: heading, description, blank line, command.
  detail: "Bash command\nRun the checkout unit tests\n\nnpm test -- src/checkout",
  options: [
    { id: "yes", label: "Yes", selected: true },
    { id: "always", label: "Yes, and don't ask again for npm test in this folder", selected: false },
    { id: "no", label: "No, and tell Claude what to do differently", selected: false },
  ],
};

/** A dialog with two questions (t11): one choice with descriptions, then multiple choice. */
export const CACHE_QUESTIONS: readonly DemoQuestion[] = [
  {
    label: "Cache",
    title: "Which cache should I add for session lookups?",
    options: [
      { label: "In-process LRU", description: "Fastest, but each of the 6 pods keeps its own copy, so a logout takes up to 60 s to reach all of them." },
      { label: "Redis", description: "One shared cache. Adds about 1 ms per lookup and a dependency we already run." },
      { label: "No cache, add an index", description: "An index on sessions(token_hash) alone brings p95 to about 6 ms." },
    ],
  },
  {
    label: "Rollout",
    title: "Where should it go live first?",
    multi: true,
    options: [
      { label: "Staging", description: "Safe, but the traffic there is synthetic." },
      { label: "EU pods", description: "A third of real traffic." },
      { label: "Everywhere", description: "All six pods at once." },
    ],
  },
];

/** The dialog each blocked demo agent shows, unless it has questions (DEMO_QUESTIONS). A blocked
 *  agent in neither has an unreadable one. */
export const DEMO_PROMPTS: Readonly<Record<string, Prompt>> = { t1: CHECKOUT_PROMPT };
export const DEMO_QUESTIONS: Readonly<Record<string, readonly DemoQuestion[]>> = { t11: CACHE_QUESTIONS };

// ------------------------------------------------------------------ sessions

const RELEASE_NOTES = `Here are the release notes for **4.2**, grouped by area, with the two breaking changes called out first.

## Breaking changes

1. \`total()\` now takes the coupon as an option object: \`total(cart, { coupon })\`.
2. Prices are integers in **minor units** everywhere. \`formatPrice(1999)\` prints \`$19.99\`.

> If you call \`total()\` from a plugin, update it before you upgrade. The old signature throws.

## By area

| Area | Change | PR | Risk |
|---|---|---|---|
| Checkout | Coupons apply before shipping, as they did before 4.1 | #812 | Low |
| Checkout | Free-shipping threshold uses the discounted subtotal | #812 | Medium |
| Catalog | Search ranks exact SKU matches first | #799 | Low |
| Catalog | Image variants are generated lazily on first request | #803 | Medium |
| Accounts | Sessions expire after 30 days of inactivity instead of 90 | #790 | High |
| Payments | Retries use idempotency keys for every provider | #805 | Low |
| Admin | Bulk price edit accepts CSV with a header row | #808 | Low |

## Migrating a plugin

Before:

\`\`\`ts
import { total } from "@shop/checkout";

export function quote(cart: Cart, code?: string) {
  const coupon = code ? lookupCoupon(code) : undefined;
  return total(cart, coupon); // 4.1 signature
}
\`\`\`

After:

\`\`\`ts
import { total } from "@shop/checkout";

export function quote(cart: Cart, code?: string) {
  const coupon = code ? lookupCoupon(code) : undefined;
  return total(cart, { coupon });
}
\`\`\`

To find every call site in a plugin repository:

\`\`\`bash
rg --type ts -n "total\\(" src/ | grep -v "{ coupon"
\`\`\`

## Numbers

- 41 PRs merged, 6 from outside contributors
- Bundle size: **-38 kB** gzip (lazy image variants)
- p95 checkout latency: 212 ms → 168 ms

Want me to open a PR that adds these notes to \`CHANGELOG.md\` and bumps the version?`;

const LEDGER_PLAN = `Plan for the ledger migration:

1. **Invoices** – copy in batches of 5,000 ordered by \`id\`, one transaction per batch.
2. **Credit notes** – same, with \`ON CONFLICT (source_id) DO NOTHING\` so a rerun is safe.
3. **Balances** – recompute from the ledger, then compare with the old table.

| Table | Rows | Batches | Estimate |
|---|---:|---:|---:|
| invoices | 1,284,113 | 257 | 6 min |
| credit_notes | 48,702 | 10 | 15 s |
| balances | 91,377 | – | 40 s |

I'll start with a dry run against the staging snapshot.`;

/** Turns of each chat session, oldest first. Built once per app run, timed relative to `now`. */
export function demoSessions(now: number): Record<string, { turns: Turn[]; pendingTool?: string }> {
  const sessions: Record<string, { turns: Turn[]; pendingTool?: string }> = {};

  // t1: blocked on a permission prompt, after many tool calls and a failed test run.
  let pending = "";
  sessions.t1 = {
    turns: [
      turn(now - 40 * MIN, (t) =>
        t
          .user("Can you add a coupon field to the cart page? Just the input and the apply button, no styling yet.")
          .thinking(2400)
          .tool("Read", { file_path: "/Users/demo/shop/src/cart/CartPage.tsx" }, "     1→export function CartPage() {\n     2→  const cart = useCart();\n     3→  return <CartTable cart={cart} />;\n     4→}")
          .tool("Edit", {
            file_path: "/Users/demo/shop/src/cart/CartPage.tsx",
            old_string: "  return <CartTable cart={cart} />;",
            new_string: "  return (\n    <>\n      <CartTable cart={cart} />\n      <CouponField onApply={cart.applyCoupon} />\n    </>\n  );",
          }, "The file has been updated.")
          .text("Added `CouponField` under the cart table. It calls `cart.applyCoupon(code)` and shows the error inline when the code is unknown.")
          .done(48_000),
      ),
      turn(now - 12 * MIN, (t) => {
        t.user("The checkout total ignores coupon codes since yesterday's release. Can you find out why and fix it?", undefined, { attachments: [DEMO_PICTURE.checkout] })
          .thinking(3800)
          .tool("Bash", { command: "git log --oneline -5 -- src/checkout", description: "Recent checkout commits" }, "a41c9e2 Move totals into a pure function\n7d02b11 Add free-shipping threshold\n19fe0aa Format prices with Intl")
          .tool("Grep", { pattern: "applyCoupon", path: "/Users/demo/shop/src" }, "src/checkout/totals.ts\nsrc/checkout/cart.ts")
          .tool("Read", { file_path: "/Users/demo/shop/src/checkout/totals.ts" }, "     1→export function total(cart: Cart, coupon?: Coupon) {\n     2→  const subtotal = sum(cart.items);\n     3→  const discount = 0;\n     4→  return subtotal - discount + shipping(subtotal);\n     5→}")
          .tool("Read", { file_path: "/Users/demo/shop/src/checkout/cart.ts" }, "     1→export function applyCoupon(subtotal: number, coupon: Coupon) {\n     2→  return Math.min(subtotal, coupon.percent ? (subtotal * coupon.percent) / 100 : coupon.amount);\n     3→}")
          .tool("Glob", { pattern: "src/checkout/**/*.test.ts" }, "src/checkout/totals.test.ts\nsrc/checkout/cart.test.ts")
          .thinking(2100)
          .text(
            "Found it. Commit `a41c9e2` moved the totals into a pure function and left the discount **hard-coded to 0**, so `applyCoupon` is never called.\n\n| Before `a41c9e2` | After `a41c9e2` |\n|---|---|\n| `total()` called `applyCoupon(cart, coupon)` | `total()` uses `const discount = 0` |\n| Free shipping used the discounted subtotal | Free shipping uses the full subtotal |\n\nI'll restore the call and add a test.",
          )
          .tool("Edit", {
            file_path: "/Users/demo/shop/src/checkout/totals.ts",
            old_string: "  const discount = 0;\n  return subtotal - discount + shipping(subtotal);",
            new_string: "  const discount = coupon ? applyCoupon(subtotal, coupon) : 0;\n  return subtotal - discount + shipping(subtotal - discount);",
          }, "The file has been updated.")
          .tool("Write", {
            file_path: "/Users/demo/shop/src/checkout/totals.test.ts",
            content: 'import { total } from "./totals";\n\ntest("applies a percent coupon before shipping", () => {\n  expect(total(cart(100), { percent: 10 })).toBe(90 + 4.99);\n});\n',
          }, "File created successfully.")
          .tool("Bash", { command: "npx tsc --noEmit -p .", description: "Typecheck" }, { error: "src/checkout/totals.ts(3,37): error TS2304: Cannot find name 'applyCoupon'.\nExit code 2" })
          .tool("Edit", {
            file_path: "/Users/demo/shop/src/checkout/totals.ts",
            old_string: "export function total(",
            new_string: 'import { applyCoupon } from "./cart";\n\nexport function total(',
          }, "The file has been updated.")
          .tool("Bash", { command: "npx tsc --noEmit -p .", description: "Typecheck" }, "")
          .text("The fix is in. I want to run the checkout tests to make sure nothing else depended on the old total.")
          .tool("Bash", { command: "npm test -- src/checkout", description: "Run the checkout unit tests" });
        pending = t.lastToolId;
      }),
    ],
  };
  sessions.t1.pendingTool = pending;

  // t3: a long markdown reply, a compaction, a slash command, and earlier turns to page through.
  sessions.t3 = {
    turns: [
      turn(now - 3 * 60 * MIN, (t) =>
        t
          .user("What changed in checkout since 4.1? Just a list of PR titles.")
          .tool("Bash", { command: "gh pr list --state merged --search 'checkout merged:>2026-10-01' --json number,title", description: "Merged checkout PRs" }, '[{"number":812,"title":"Restore coupon discount"},{"number":805,"title":"Idempotency keys for retries"}]')
          .text("- #812 Restore coupon discount\n- #805 Idempotency keys for retries")
          .done(21_000),
      ),
      turn(now - 2 * 60 * MIN, (t) =>
        t
          .user("And catalog?")
          .tool("Bash", { command: "gh pr list --state merged --search 'catalog merged:>2026-10-01' --json number,title", description: "Merged catalog PRs" }, '[{"number":799,"title":"Rank exact SKU matches first"},{"number":803,"title":"Lazy image variants"}]')
          .text("- #799 Rank exact SKU matches first\n- #803 Lazy image variants")
          .done(17_000),
      ),
      turn(now - 30 * MIN, (t) => t.command("/compact", "keep the PR numbers").notice("Context compacted", "compact")),
      turn(now - 20 * MIN, (t) =>
        t
          .user("Write the release notes for 4.2. Breaking changes first, then a table by area, and a short migration guide for plugin authors.")
          .thinking(6200, "The user wants release notes. Breaking changes: total() signature and minor units. Group the rest by area in a table.")
          .tool("Bash", { command: "git log v4.1.0..HEAD --oneline | wc -l", description: "Count commits since 4.1" }, "137")
          .tool("Bash", { command: "gh pr list --state merged --base main --search 'merged:>2026-10-01' --limit 100 --json number,title,labels", description: "Merged PRs since 4.1" }, "[… 41 pull requests …]")
          .tool("Read", { file_path: "/Users/demo/shop/CHANGELOG.md" }, "# Changelog\n\n## 4.1.0\n\n- Totals move into a pure function\n- Free-shipping threshold")
          .tool("Grep", { pattern: "BREAKING", path: "/Users/demo/shop", output_mode: "content" }, "src/checkout/totals.ts:1:// BREAKING: coupon moves into an options object\nsrc/money/format.ts:3:// BREAKING: prices are integers in minor units")
          .text(RELEASE_NOTES)
          .done(5 * MIN + 18_000),
      ),
    ],
  };

  // t2: the live session's opening; liveLedger.ts keeps adding to it.
  sessions.t2 = {
    turns: [
      turn(now - 14 * MIN, (t) =>
        t
          .user("Migrate billing from the old balances table to the new ledger. Do a dry run on the staging snapshot first and show me the plan before you write anything.")
          .thinking(5100)
          .tool("Task", { description: "Explore ledger schema", subagent_type: "Explore", prompt: "Map the ledger tables and their constraints" }, "ledger_entries(id, account_id, amount_minor, currency, source, source_id UNIQUE, created_at)")
          .tool("Read", { file_path: "/Users/demo/billing/db/schema.sql" }, "CREATE TABLE ledger_entries (\n  id bigserial PRIMARY KEY,\n  account_id bigint NOT NULL,\n  amount_minor bigint NOT NULL,\n  currency char(3) NOT NULL,\n  source text NOT NULL,\n  source_id text UNIQUE\n);")
          .tool("Bash", { command: "psql $STAGING -c 'select count(*) from invoices'", description: "Count invoices on staging" }, " count\n---------\n 1284113")
          .text(LEDGER_PLAN),
      ),
    ],
  };

  // t4: ended in an API error.
  sessions.t4 = {
    turns: [
      turn(now - 30 * MIN, (t) =>
        t
          .user("The Safari e2e run fails about one in five times on checkout. Find out why.")
          .tool("Bash", { command: "npx playwright test checkout --project=webkit --repeat-each=10", description: "Repeat the checkout test on WebKit" }, { error: "2 failed\n  checkout › pays with a saved card (timeout 30000ms)\n8 passed" })
          .tool("Read", { file_path: "/Users/demo/web/test-results/checkout-webkit/trace.txt" }, "… click intercepted by <div class=\"cookie-banner\"> …")
          .text("The flake comes from the cookie banner animating over the checkout button. Playwright clicks while the banner is still sliding in.")
          .notice("API Error: 529 the model is overloaded. Please try again.", "error"),
      ),
    ],
  };

  // t5: blocked, but the dialog could not be read (prompt null): the app falls back to the screen.
  sessions.t5 = {
    turns: [
      turn(now - 8 * MIN, (t) =>
        t
          .user("Plan the Postgres 17 upgrade for the primary and the replica.")
          .tool("Bash", { command: "psql $PRIMARY -c 'select version()'", description: "Current version" }, "PostgreSQL 15.8 on aarch64-unknown-linux-gnu")
          .text("Before I touch the replica, which maintenance window should I plan for?"),
      ),
    ],
  };

  // t11: blocked on a question with described options.
  sessions.t11 = {
    turns: [
      turn(now - 9 * MIN, (t) =>
        t
          .user("Session lookups show up in every slow trace. Can you speed them up?")
          .tool("Grep", { pattern: "findSession", path: "/Users/demo/api/src", output_mode: "files_with_matches" }, "src/auth/session.ts\nsrc/middleware/auth.ts")
          .tool("Bash", { command: "npm run trace:sessions", description: "Measure session lookups" }, "p50  21 ms\np95  38 ms\np99  71 ms\ncalls/min  18,400")
          .text("Session lookups take **38 ms at p95** and run on every request. There are three reasonable fixes."),
      ),
    ],
  };

  // t7, t8, t9, t2a, t2b, t2c: short sessions.
  sessions.t7 = { turns: [turn(now - 3 * 60 * MIN, (t) => t.user("Make the docs search index code blocks too.").tool("Edit", { file_path: "/Users/demo/docs/search/index.ts", old_string: "skip: ['code']", new_string: "skip: []" }, "The file has been updated.").text("Search now indexes code blocks too. The index grew from 1.2 MB to 1.9 MB.").done(2 * MIN))] };
  sessions.t8 = { turns: [turn(now - 100 * MIN, (t) => t.user("Benchmark the streaming parser against the old one on the fixtures folder.").tool("Bash", { command: "npm run bench -- fixtures/", description: "Run the parser benchmark" }, "old  10 MB: 812 ms\nnew  10 MB: 238 ms\nold  10 kB: 1.9 ms\nnew  10 kB: 1.8 ms").text("The streaming parser is **3.4x faster** on files over 10 MB and the same on small ones.").done(4 * MIN))] };
  sessions.t9 = { turns: [turn(now - 1 * MIN, (t) => t.user("Check the prod workspace for drift.").tool("Bash", { command: "terraform plan -detailed-exitcode", description: "Plan the prod workspace" }))] };
  sessions.t2a = { turns: [turn(now - 3 * MIN, (t) => t.user("Map the ledger tables and their constraints", "t2").tool("Read", { file_path: "/Users/demo/billing/db/schema.sql" }))] };
  sessions.t2c = { turns: [turn(now - 2 * MIN, (t) => t.user("Measure how long the migration batch holds row locks", "t2").text("I'd like to measure how long the batch holds row locks on a copy of the invoices table.").tool("Bash", { command: "psql -f bench/locks.sql", description: "Measure lock times on a copy" }))] };
  sessions.t2b = { turns: [turn(now - 7 * MIN, (t) => t.user("Review db/migrations/0042_ledger.sql for safety", "t2").tool("Read", { file_path: "/Users/demo/billing/db/migrations/0042_ledger.sql" }, "INSERT INTO ledger_entries …").text("Two issues: the credit-note insert misses `ON CONFLICT`, and the batch size of 50k will hold locks too long. Suggest 5k.").done(70_000))] };

  return sessions;
}

// ------------------------------------------------------------------ screens

/** A terminal's screen in the demo. `claude`: the terminal runs Claude Code, so the screen looks
 *  like its own (with the symbols it draws: ⏺ ⎿ ✻ ⏵⏵ ✓). */
export function demoScreen(terminal: string, title: string, claude = false): Screen {
  const rows: string[] = [];
  if (terminal === "t5") {
    rows.push(
      "╭──────────────────────────────────────────────────────────────╮",
      "│ Which maintenance window should I plan the replica for?       │",
      "│                                                              │",
      "│   Tonight 22:00–23:00 (low traffic)                          │",
      "│   Saturday 06:00–08:00                                       │",
      "│   Let me pick a custom time                                  │",
      "│                                                              │",
      "│ ↑/↓ to move · enter to choose · esc to cancel                │",
      "╰──────────────────────────────────────────────────────────────╯",
    );
  } else if (terminal === "t6") {
    rows.push(
      ">_ codex",
      "",
      "• Refactor the auth middleware so each route declares its scope.",
      "",
      "  Done. 6 files changed: src/auth/*.ts, src/routes/admin.ts",
      "  Tests: 48 passed",
      "",
      "▌ Ask codex to do anything",
    );
  } else if (claude) {
    const rule = "─".repeat(64);
    const work =
      terminal === "t1"
        ? [
            "⏺ Read(src/checkout/totals.ts)",
            "  ⎿  Read 42 lines",
            "",
            "⏺ Update(src/checkout/totals.ts)",
            "  ⎿  Updated src/checkout/totals.ts with 2 additions and 2 removals",
            "",
            "⏺ Bash(npm test -- src/checkout)",
            "  ⎿  ✓ totals applies the coupon before shipping",
            "     ✓ totals keeps free shipping on the full subtotal",
            "     Tests: 2 passed, 2 total",
            "",
            "⏺ Done. The discount applies again, and both tests pass.",
          ]
        : ["⏺ Read(README.md)", "  ⎿  Read 120 lines", "", "⏺ Bash(git status --short)", "  ⎿   M src/index.ts", "", `⏺ ${title}: see the chat for the details.`];
    rows.push(`> ${title}`, "", ...work, "", "✻ Worked for 1m 12s", "", rule, "❯ ", rule, "  ⏵⏵ accept edits on (shift+tab to cycle)");
  } else {
    rows.push(`  ${title}`, "", "  (demo screen)", "", "> ");
  }
  const cols = Math.max(...rows.map((r) => r.length), 64);
  while (rows.length < 24) rows.push("");
  return { text: rows.join("\n"), cols, rows: rows.length };
}
