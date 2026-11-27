// tests/dates_test.ts: due dates are worked out in code (no Gemini)
// Run: deno test tests/dates_test.ts
import { resolveDueDate, type RawEntry } from "../supabase/functions/whatsapp-webhook/extract.ts";

const base = { entry_type: "sale", item_words: null, item_candidates: [], quantity: null, unit_price: null, total: null,
  amount_paid: null, fully_paid: null, due_date: null, customer_name: null, customer_phone: null, channel: null, notes: null } as RawEntry;
const CASES: [string, Partial<RawEntry>, string, string | null][] = [
  // [what was said, fields, today, expected due date]
  ["30 tarikh (today 28 Nov)", { due_day: 30 }, "2026-11-28", "2026-11-30"],
  ["28 tarikh (today 28 Nov)", { due_day: 28 }, "2026-11-28", "2026-11-28"],
  ["5 tarikh (today 28 Nov)", { due_day: 5 }, "2026-11-28", "2026-12-05"],
  ["31 tarikh (today 28 Nov; Nov has 30)", { due_day: 31 }, "2026-11-28", "2026-11-30"],
  ["5 tarikh (today 28 Dec)", { due_day: 5 }, "2026-12-28", "2027-01-05"],
  ["5 December (today 28 Nov)", { due_day: 5, due_month: 12 }, "2026-11-28", "2026-12-05"],
  ["5 November (today 28 Nov)", { due_day: 5, due_month: 11 }, "2026-11-28", "2027-11-05"],
  ["kal", { due_in_days: 1 }, "2026-11-28", "2026-11-29"],
  ["5 din baad (crosses month)", { due_in_days: 5 }, "2026-11-28", "2026-12-03"],
  ["Gemini date within a year kept", { due_date: "2026-12-07" }, "2026-11-28", "2026-12-07"],
  ["Gemini date in the past dropped", { due_date: "2026-10-30" }, "2026-11-28", null],
  ["Gemini wrong date replaced by the said day", { due_day: 30, due_date: "2026-12-30" }, "2026-11-28", "2026-11-30"],
];
Deno.test("due dates are calculated in code from what was said", () => {
  const bad = CASES.filter(([, f, today, want]) => resolveDueDate({ ...base, ...f }, today).due_date !== want)
    .map(([name, f, today, want]) => `${name}: got ${resolveDueDate({ ...base, ...f }, today).due_date}, expected ${want}`);
  if (bad.length) throw new Error(bad.join("\n"));
});
