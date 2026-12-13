// =====================================================================
// scripts/signal_to_test.ts: turn a logged learning signal (a real case where the bot needed help)
// into a regression test case in tests/regressions/. READ-ONLY on the live database.
//
//   deno run -A scripts/signal_to_test.ts <signal id>
//
// The case gets the original message, the AI's recorded reading (so the test needs no AI key) and what
// was finally saved, as a note. You then write "expect" (what the RIGHT reply must show) and run:
//   ./tests/run-quick-tests.sh   (tests/regressions_test.ts replays every case)
// Phone numbers, e-mails and GSTINs are hidden; long digit runs are masked. Never put real numbers in tests:
// the repo is public.
// =====================================================================
const REF = "bblczmjfeocphnmdjtzu";
const id = Number(Deno.args[0]);
if (!Number.isInteger(id) || id <= 0) { console.error("Usage: deno run -A scripts/signal_to_test.ts <signal id>"); Deno.exit(1); }

// deno-lint-ignore no-explicit-any
async function query(sql: string): Promise<any[]> {
  const r = await new Deno.Command("supabase", { args: ["db", "query", `--remote=${REF}`, "--read-only", sql], stdout: "piped", stderr: "piped" }).output();
  if (!r.success) throw new Error("query failed: " + new TextDecoder().decode(r.stderr).slice(-300));
  return JSON.parse(new TextDecoder().decode(r.stdout)).rows;
}
// Contact details out (the same rules as the bot's hideContacts, plus any long number)
const clean = (s: string) => s
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "…")
  .replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/gi, "09AAAAA0000A1Z5")
  .replace(/(\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, "…")
  .replace(/\b\d{11,}\b/g, "…");
// deno-lint-ignore no-explicit-any
const deep = (v: any): any => typeof v === "string" ? clean(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v;

const [sig] = await query(`select s.id, s.kind, s.entry_type, s.original, s.reading, s.details, s.created_at::text, u.role,
  b.name as business, b.gst_registered, p.status as pending_status, p.extracted_json as final
  from learning_signals s join businesses b on b.id = s.business_id left join users u on u.id = s.user_id
  left join pending_entries p on p.id = s.pending_entry_id where s.id = ${id}`);
if (!sig) { console.error(`No signal #${id}`); Deno.exit(1); }

// The AI's answer, in the shape the bot gets it: purchases keep {bill, entries}; AI retries keep the whole raw answer
const EMPTY_TARGET = { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null, question_kind: null, period: null };
// deno-lint-ignore no-explicit-any
let ai: any = null;
if (sig.reading?.intent) ai = sig.reading;
else if (sig.reading?.bill && sig.reading?.entries) ai = { intent: "stock_received", target: EMPTY_TARGET, bill: sig.reading.bill, taken_back: [], entries: sig.reading.entries };

const day = String(sig.created_at).slice(0, 10);
const kase = deep({
  name: `${sig.kind} (${sig.entry_type ?? "message"}) from ${sig.business}: WRITE what was wrong`,
  source: `learning signal #${sig.id}, ${sig.created_at}`,
  as: sig.role === "owner" ? "owner" : "staff",
  gst_registered: sig.gst_registered ?? true,
  text: sig.original ?? "",
  ai,
  taps: [],
  expect: { contains: [], not_contains: [] },
  notes: {
    todo: [
      ...(ai ? [] : ["'ai' is empty: this signal has no raw AI answer; copy one from the function logs or write it by hand."]),
      "Write expect.contains: what the RIGHT reply must show (e.g. 'Items ₹14,000 + Courier ₹400 = ₹14,400 ✓').",
      "Add items/costs the case needs (\"items\": [{\"name\": \"Pen\", \"cost\": 13}], \"costs\": {\"White Mug\": 100}).",
      "Add button taps in order (\"taps\": [\"Doosra item\", \"White Mug\"]) if the bot asks questions first.",
    ],
    details: sig.details,
    final_saved: sig.pending_status === "confirmed" ? sig.final : `(not saved: ${sig.pending_status ?? "no entry"})`,
  },
});
const file = new URL(`../tests/regressions/${day}_signal-${sig.id}-${sig.kind}.json`, import.meta.url);
await Deno.writeTextFile(file, JSON.stringify(kase, null, 1) + "\n");
console.log(`Written ${file.pathname}\nNext: fill "expect" (and "notes.todo"), then ./tests/run-quick-tests.sh`);
