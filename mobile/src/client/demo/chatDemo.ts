// Invented demo sessions that exercise the chat view (demo.ts merges them with data.ts):
//   t20  blocked on a plan approval
//   t21  idle, but its gate is closed by text typed in Claude's input box (an interrupted prompt)
//   (t8 from data.ts shows a grey suggestion in its input box)
//   t22  a long finished session (50 turns, 300+ blocks, 3 history pages of 20 turns) ending in a
//        long reply with a wide table and code in several languages
// Nothing here comes from a real session.
import type { AgentSummary, Prompt } from "../protocol";
import { turn, type TurnBuilder, type Turn } from "./build";
import { DEMO_PICTURE } from "./pictures";

const MIN = 60_000;

/** Turns per history page for sessions that want more than the demo's default of 2. */
export const CHAT_PAGE_TURNS: Readonly<Record<string, number>> = { t22: 20 };

/** Text in Claude's input box. `suggestion`: Claude's grey suggestion, which clearing leaves
 *  and a send replaces; else typed text, which clearing removes and a send is appended to. */
export interface DemoDraft {
  text: string;
  suggestion: boolean;
  /** A picture message pasted but not submitted (the bridge's lost Enter): Enter sends it. */
  unsent?: { text: string; attachments: string[] };
}

/** Terminals whose gate starts closed by text in Claude's input box (t21: the interrupted
 *  prompt, which Claude Code puts back into the box; t8: a suggestion after a finished turn). */
export const CHAT_DRAFTS: Readonly<Record<string, DemoDraft>> = {
  t21: { text: "Also make it accept semicolons as the separator, and add tests for both.", suggestion: false },
  t8: { text: "Commit the benchmark results", suggestion: true },
};

export const DRAFT_REASON = "There's text in Claude's input box in the terminal (a draft, or Claude's grey suggestion)";
/** The bridge's answer when a picture message was pasted but Claude Code lost the Enter. */
export const UNSENT_REASON = "The message is in Claude's input box in the terminal but wasn't sent; press Enter to send it";
/** The bridge's answer when it couldn't tell whether a pasted message went. */
export const UNCONFIRMED_REASON = "Couldn't confirm the message was sent: Claude's input box changed in the terminal; check it there";

export function chatDemoAgents(now: number): AgentSummary[] {
  const base = { program: "claude-code", chat: true, kind: null, msg: null, parent: null, unread: false, pinned: false } as const;
  return [
    {
      ...base,
      terminal: "t20",
      title: "Rewrite the search ranking",
      state: "blocked",
      kind: "permission",
      msg: "Waiting for plan approval",
      space: "docs",
      spaceId: "sp-docs",
      tab: "ranking",
      cwd: "/Users/demo/docs",
      since: now - 3 * MIN,
      unread: true,
      preview: "Here is the plan for the ranking rewrite. Approve it and I'll start with the scorer.",
    },
    {
      ...base,
      terminal: "t21",
      title: "Tidy the CSV importer",
      state: "idle",
      space: "core",
      spaceId: "sp-core",
      tab: "import",
      cwd: "/Users/demo/core",
      since: now - 11 * MIN,
      preview: "Interrupted",
    },
    {
      ...base,
      terminal: "t22",
      title: "Audit the API error codes",
      state: "done",
      space: "api",
      spaceId: "sp-api",
      tab: "errors",
      cwd: "/Users/demo/api",
      since: now - 26 * MIN,
      preview: "Here is the audit: 14 endpoints return the wrong status, grouped by fix.",
    },
  ];
}

const PLAN = `Search ranking rewrite

1. Replace the TF-IDF scorer with BM25 (k1 = 1.2, b = 0.75)
2. Boost exact title matches ×3 and heading matches ×1.5
3. Keep the old scorer behind ?ranker=legacy for two weeks
4. Add a fixture of 40 queries with expected top-3 results
5. Compare old and new on the fixture and post the diff`;

export const PLAN_PROMPT: Prompt = {
  kind: "permission",
  title: "Would you like to proceed?",
  detail: PLAN,
  options: [
    { id: "auto", label: "Yes, and auto-accept edits", selected: true },
    { id: "manual", label: "Yes, and manually approve edits", selected: false },
    { id: "no", label: "No, keep planning", selected: false },
    { id: "change", label: "Tell Claude what to change", selected: false, input: true },
  ],
};

export const CHAT_PROMPTS: Readonly<Record<string, Prompt>> = { t20: PLAN_PROMPT };

const AUDIT_REPLY = `Here is the audit: **14 endpoints** return the wrong status. Grouped by fix:

| Endpoint | Method | Today | Should be | Why | Clients affected | Fix |
|---|---|---:|---:|---|---|---|
| \`/v2/orders/{id}\` | GET | 500 | 404 | Missing order throws \`NotFound\` that the handler doesn't map | web, ios, partner-api | Map \`NotFound\` in the shared error middleware |
| \`/v2/orders\` | POST | 400 | 422 | Validation errors use the generic bad-request path | web, ios | Return 422 with the field list |
| \`/v2/carts/{id}/items\` | PATCH | 200 | 409 | A stale version silently overwrites the cart | web | Check \`If-Match\` and return 409 |
| \`/v2/coupons/{code}\` | GET | 500 | 404 | Unknown code hits a null dereference | web, ios, android | Guard and return 404 |
| \`/v2/auth/token\` | POST | 401 | 429 | Rate limit returns the auth error | all | Return 429 with \`Retry-After\` |

> The partner API pins status codes in its contract tests, so the \`/v2/orders/{id}\` change needs a heads-up to partners first.

## The middleware change

\`\`\`ts
export function mapError(e: unknown): Response {
  if (e instanceof NotFound) return json({ error: e.message }, 404);
  if (e instanceof Conflict) return json({ error: e.message, version: e.current }, 409);
  if (e instanceof RateLimited) return json({ error: "Too many requests" }, 429, { "Retry-After": String(e.retryAfter) });
  return json({ error: "Internal error" }, 500);
}
\`\`\`

The contract test, in Python because the partner suite is:

\`\`\`python
def test_missing_order_is_404(client):
    r = client.get("/v2/orders/does-not-exist")
    assert r.status_code == 404
    assert r.json() == {"error": "Order does-not-exist not found"}
\`\`\`

The error body every endpoint returns after the change:

\`\`\`json
{
  "error": "Order 8812 not found",
  "code": "order_not_found",
  "requestId": "req_7f2c91"
}
\`\`\`

To find handlers that still throw plain errors:

\`\`\`sql
SELECT route, count(*) AS plain_500s
FROM request_log
WHERE status = 500 AND error_class = 'Error'
  AND created_at > now() - interval '7 days'
GROUP BY route
ORDER BY plain_500s DESC
LIMIT 20;
\`\`\`

The config switch for the rollout:

\`\`\`yaml
errors:
  strict_status_codes: true   # off for partner-api until 2027-01-15
  legacy_clients:
    - partner-api
\`\`\`

\`\`\`diff
- if (!order) throw new Error("not found");
+ if (!order) throw new NotFound(\`Order \${id} not found\`);
\`\`\`

### Next steps

- [x] List every endpoint and its status codes
- [x] Write the middleware change
- [ ] Tell partners about the 404 change
- [ ] Turn on \`strict_status_codes\` for web and mobile

Should I open the PR with the middleware change and the five fixes in the table?`;

const AREAS = ["orders", "carts", "coupons", "auth", "payments", "search", "users", "webhooks", "exports", "admin"];

/** One routine audit turn: a question, a few calls, a short answer. */
function auditTurn(t: TurnBuilder, i: number) {
  const area = AREAS[i % AREAS.length]!;
  t.user(`Check the ${area} handlers (${i + 1}/49): which status codes do they return on failure?`)
    .thinking(900 + (i % 5) * 400)
    .tool("Grep", { pattern: "throw new", path: `/Users/demo/api/src/${area}`, output_mode: "files_with_matches" }, `src/${area}/handler.ts\nsrc/${area}/service.ts`)
    .tool("Read", { file_path: `/Users/demo/api/src/${area}/handler.ts` }, `     1→export async function handle(req: Request) {\n     2→  const item = await find(req.params.id);\n     3→  if (!item) throw new Error("not found");\n     4→  return json(item);\n     5→}`);
  if (i % 4 === 1) t.tool("Bash", { command: `npm test -- ${area}`, description: `Run the ${area} tests` }, i % 8 === 1 ? { error: `FAIL src/${area}/handler.test.ts\n  ✕ returns 404 for a missing ${area.slice(0, -1)} (12 ms)\n\n  Expected: 404\n  Received: 500` } : `✓ ${area} handler (8 tests, 41 ms)`);
  if (i % 6 === 3) t.tool("Edit", { file_path: `/Users/demo/api/src/${area}/handler.ts`, old_string: '  if (!item) throw new Error("not found");', new_string: `  if (!item) throw new NotFound(\`${area} \${req.params.id} not found\`);` }, "The file has been updated.");
  t.text(i % 3 === 0 ? `The **${area}** handlers return 500 for a missing record (plain \`Error\`). Noted for the summary.` : `The **${area}** handlers map their errors correctly, except a missing record gives 500.`).done(20_000 + (i % 7) * 9_000);
}

export function chatDemoSessions(now: number): Record<string, { turns: Turn[] }> {
  const audit: Turn[] = [];
  for (let i = 0; i < 49; i++) audit.push(turn(now - (200 - i * 3) * MIN, (t) => auditTurn(t, i)));
  audit.push(
    turn(now - 30 * MIN, (t) =>
      t
        .user("Summarize the audit: a table of every endpoint that returns the wrong status, and the code for the fix.")
        .thinking(7400, "Group by fix. The partner API pins status codes in contract tests, call that out.")
        .tool("Task", { description: "Collect status codes from the request log", subagent_type: "general-purpose", prompt: "Query the request log for 5xx responses per route over the last 7 days and report the routes whose 500s come from plain Error throws." }, "Seven routes return 500 from plain `Error` throws. The worst is `/v2/orders/{id}` with 1,912 in 7 days, then `/v2/coupons/{code}` with 644.")
        .tool("Bash", { command: "rg -n \"throw new Error\" src/ | wc -l", description: "Count plain throws" }, "37")
        .text(AUDIT_REPLY)
        .done(6 * MIN + 41_000),
    ),
  );

  return {
    t20: {
      turns: [
        turn(now - 9 * MIN, (t) =>
          t
            .user("The docs search ranks changelog entries above the guides. Plan a better ranking, don't change code yet.")
            .thinking(4100)
            .tool("Read", { file_path: "/Users/demo/docs/search/rank.ts" }, "export function score(doc: Doc, q: Query) {\n  return tfidf(doc.body, q);\n}")
            .tool("Glob", { pattern: "search/**/*.test.ts" }, "search/rank.test.ts")
            .tool("Bash", { command: "npm run search:eval -- --queries fixtures/queries.txt", description: "Measure today's ranking" }, "top-1 hit rate: 41%\ntop-3 hit rate: 63%")
            .text("Today's ranking finds the right page first for **41%** of the sample queries. The plan is ready for your review."),
        ),
      ],
    },
    t21: {
      turns: [
        turn(now - 20 * MIN, (t) =>
          t
            .user("The CSV importer accepts files with a BOM but then reads the first column name wrong. Fix it.", undefined, { attachments: [DEMO_PICTURE.csv], pasted: 1 })
            .tool("Read", { file_path: "/Users/demo/core/import/csv.ts" }, "const header = lines[0].split(',');")
            .tool("Edit", { file_path: "/Users/demo/core/import/csv.ts", old_string: "const header = lines[0].split(',');", new_string: "const header = stripBom(lines[0]).split(',');" }, "The file has been updated.")
            .text("Fixed: the header line now has its BOM removed before it is split.")
            .done(64_000),
        ),
        turn(now - 12 * MIN, (t) =>
          t
            .user("Also make it accept semicolons as the separator, and add tests for both.")
            .thinking(2200)
            .tool("Bash", { command: "npm test -- import", description: "Run the import tests" })
            .notice("Interrupted"),
        ),
      ],
    },
    t22: { turns: audit },
  };
}
