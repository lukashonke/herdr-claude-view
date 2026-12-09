// The growing demo session (t2, "Migrate billing to the new ledger"). Every tick adds one step:
// a prompt, a thought, a tool call or a reply. The scripted turns tell one plausible story; after
// them, generated turns walk through more tables, so no prompt or reply ever repeats.
import type { TurnBuilder } from "./build";

export type LiveStep = (t: TurnBuilder) => unknown;

const ROOT = "/Users/demo/billing";

const SCRIPTED: LiveStep[][] = [
  // Continues the turn the session opens with ("I'll start with a dry run…"): no prompt.
  [
    (t) => t.thinking(1800),
    (t) => t.tool("Bash", { command: "npm run migrate:dry -- --table invoices --batch 5000", description: "Dry run: invoices" }, "batch 1/257 ok (5000 rows, 212 ms)\nbatch 2/257 ok (5000 rows, 198 ms)\n…\nbatch 257/257 ok (4113 rows, 171 ms)"),
    (t) => t.tool("Bash", { command: "npm run migrate:dry -- --table credit_notes --batch 5000", description: "Dry run: credit notes" }, "batch 1/10 ok\n…\nbatch 10/10 ok"),
    (t) => t.tool("Read", { file_path: `${ROOT}/src/ledger/migrate.ts` }, "export async function migrate(table: string, batch: number) {\n  // …\n}"),
    (t) => t.tool("Edit", { file_path: `${ROOT}/src/ledger/migrate.ts`, old_string: "  // …", new_string: "  for await (const rows of batches(table, batch)) {\n    await db.tx((tx) => insertEntries(tx, rows));\n  }" }, "The file has been updated."),
    (t) => t.tool("Bash", { command: "npm test -- ledger", description: "Run the ledger tests" }, "✓ migrates invoices in batches (41 ms)\n✓ rerun skips existing source ids (12 ms)\n✓ balances match the old table (88 ms)"),
    (t) => t.text("The dry run is clean: **1,332,815 rows** in 267 batches, and a rerun inserts nothing. Balances match the old table to the cent.\n\nNext I'll run it for real on staging."),
    (t) => t.done(160_000),
  ],
  [
    (t) => t.user("Go ahead on staging. Stop if any batch takes longer than a second."),
    (t) => t.thinking(1200),
    (t) => t.tool("Bash", { command: "npm run migrate -- --env staging --table invoices --max-batch-ms 1000", description: "Migrate invoices on staging" }, "257/257 batches ok · slowest 412 ms (batch 88)"),
    (t) => t.tool("Bash", { command: "npm run migrate -- --env staging --table credit_notes --max-batch-ms 1000", description: "Migrate credit notes on staging" }, "10/10 batches ok · slowest 96 ms"),
    (t) => t.tool("Bash", { command: "npm run migrate -- --env staging --table balances --max-batch-ms 1000", description: "Migrate balances on staging" }, { error: "batch 41/92 took 1,318 ms (limit 1,000 ms)\nStopped. 40 batches committed, nothing partial.\nExit code 3" }),
    (t) => t.text("Invoices and credit notes are on the ledger. **Balances stopped at batch 41**: it took 1.3 s, because staging has no index on `balances.account_id` and every batch scans the table.\n\nShall I add the index and resume from batch 41?"),
    (t) => t.done(95_000),
  ],
  [
    (t) => t.user("Yes, add the index and resume."),
    (t) => t.tool("Grep", { pattern: "CREATE INDEX", path: `${ROOT}/migrations` }, "migrations/0041_ledger.sql:12: CREATE INDEX ledger_entries_source ON ledger_entries (source_id);"),
    (t) => t.tool("Write", { file_path: `${ROOT}/migrations/0042_balances_account_idx.sql`, content: "CREATE INDEX CONCURRENTLY balances_account_id ON balances (account_id);\n" }, "File created successfully."),
    (t) => t.tool("Bash", { command: "npm run db:migrate -- --env staging", description: "Apply the new index on staging" }, "0042_balances_account_idx … done (38 s)"),
    (t) => t.tool("Bash", { command: "npm run migrate -- --env staging --table balances --from 41 --max-batch-ms 1000", description: "Resume balances from batch 41" }, "batches 41–92 ok · slowest 188 ms (batch 77)"),
    (t) => t.text("Done. With the index the slowest balances batch takes **188 ms**, and all three tables are on the ledger in staging."),
    (t) => t.done(130_000),
  ],
  [
    (t) => t.user("Compare totals per currency between the old table and the ledger."),
    (t) => t.thinking(900),
    (t) => t.tool("Bash", { command: "psql $STAGING_URL -f scripts/compare_totals.sql", description: "Totals per currency, old vs ledger" }, " currency |     old      |    ledger    | diff\n----------+--------------+--------------+------\n CZK      | 48 211 904.10 | 48 211 904.10 | 0.00\n EUR      |  1 902 377.42 |  1 902 377.42 | 0.00\n USD      |    311 045.90 |    311 045.90 | 0.00"),
    (t) => t.text("Every currency matches to the cent:\n\n| Currency | Old table | Ledger | Diff |\n|---|--:|--:|--:|\n| CZK | 48,211,904.10 | 48,211,904.10 | 0.00 |\n| EUR | 1,902,377.42 | 1,902,377.42 | 0.00 |\n| USD | 311,045.90 | 311,045.90 | 0.00 |"),
    (t) => t.done(48_000),
  ],
  [
    (t) => t.user("Check that the nightly export still reads the right table."),
    (t) => t.tool("Grep", { pattern: "from\\(balances\\)", path: `${ROOT}/src/export` }, "src/export/nightly.ts:18:  const rows = await db.select().from(balances);"),
    (t) => t.tool("Read", { file_path: `${ROOT}/src/export/nightly.ts` }, "export async function nightly() {\n  const rows = await db.select().from(balances);\n  return toCsv(rows);\n}"),
    (t) => t.tool("Edit", { file_path: `${ROOT}/src/export/nightly.ts`, old_string: "from(balances)", new_string: "from(ledgerBalances)" }, "The file has been updated."),
    (t) => t.tool("Bash", { command: "npm test -- export", description: "Run the export tests" }, { error: "✗ nightly export includes credit notes\n  expected 1,284,113 rows, got 1,235,411\nExit code 1" }),
    (t) => t.tool("Edit", { file_path: `${ROOT}/src/export/nightly.ts`, old_string: "from(ledgerBalances)", new_string: "from(ledgerBalances).unionAll(creditNoteRows)" }, "The file has been updated."),
    (t) => t.tool("Bash", { command: "npm test -- export", description: "Run the export tests again" }, "✓ nightly export includes credit notes (66 ms)\n✓ nightly export rows match the ledger (140 ms)"),
    (t) => t.text("The nightly export still read the old `balances` table. It now reads the ledger, credit notes included, and both export tests pass."),
    (t) => t.done(150_000),
  ],
  [
    (t) => t.user("Write a short runbook for running this on production."),
    (t) => t.thinking(700),
    (t) => t.tool("Write", { file_path: `${ROOT}/docs/runbooks/ledger-migration.md`, content: "# Ledger migration\n\n1. Apply 0042 (index on balances.account_id).\n2. Migrate invoices, credit notes, balances with --max-batch-ms 1000.\n3. Compare totals per currency.\n4. Deploy the export change.\n" }, "File created successfully."),
    (t) => t.text("The runbook is in `docs/runbooks/ledger-migration.md`: apply the index first, migrate each table with the 1 s stop, compare totals per currency, then deploy the export change."),
    (t) => t.done(70_000),
  ],
];

const TABLES = ["payouts", "refunds", "fees", "adjustments", "disputes", "tax_lines", "chargebacks", "vouchers"];

/** A small, stable number for invented figures (no randomness: screenshots repeat). */
const figure = (n: number, min: number, span: number) => min + ((n * 7919 + 104_729) % span);

const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Turn `n` of the live session; turns past the script cover one more table each. */
export function ledgerTurn(n: number): LiveStep[] {
  const scripted = SCRIPTED[n];
  if (scripted) return scripted;
  const k = n - SCRIPTED.length;
  const table = TABLES[k % TABLES.length]!;
  const pass = Math.floor(k / TABLES.length) + 1;
  const rows = figure(k, 1_200, 90_000);
  const batches = Math.ceil(rows / 5000);
  const slowest = figure(k + 3, 90, 600);
  const prompt =
    pass === 1 ? `Move the ${table} table to the ledger the same way.` : `Check the ${table} table against the ledger again (pass ${pass}) and tell me if anything drifted.`;
  const reply =
    pass === 1
      ? `**${table}** is on the ledger: ${grouped(rows)} rows in ${batches} batches, slowest ${slowest} ms. Totals match.`
      : `Pass ${pass} on **${table}**: ${grouped(rows)} rows, no drift since pass ${pass - 1}.`;
  return [
    (t) => t.user(prompt),
    (t) => t.thinking(figure(k, 600, 1500)),
    (t) =>
      t.tool(
        "Bash",
        { command: `npm run ${pass === 1 ? "migrate" : "compare"} -- --env staging --table ${table}`, description: `${pass === 1 ? "Migrate" : "Compare"} ${table} on staging` },
        `${batches}/${batches} batches ok · slowest ${slowest} ms`,
      ),
    (t) => t.text(reply),
    (t) => t.done(figure(k, 20_000, 90_000)),
  ];
}
