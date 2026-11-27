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

import { datesIn, numbersIn, resolveSaleDate, unusedNumbers } from "../supabase/functions/whatsapp-webhook/extract.ts";

const SALE: [string, Partial<RawEntry>, string, string | null][] = [
  ["no date written -> today", {}, "2026-11-28", null],
  ["28/11 on 28 Nov -> today", { sale_day: 28, sale_month: 11 }, "2026-11-28", null],
  ["27/11 on 28 Nov -> yesterday", { sale_day: 27, sale_month: 11 }, "2026-11-28", "2026-11-27"],
  ["30/11 on 28 Nov -> LAST year (never future)", { sale_day: 30, sale_month: 11 }, "2026-11-28", "2025-11-30"],
  ["day 30 only, on 28 Nov -> 30 Oct", { sale_day: 30 }, "2026-11-28", "2026-10-30"],
  ["day 31/12 on 2 Jan -> last year", { sale_day: 31, sale_month: 12 }, "2027-01-02", "2026-12-31"],
];
Deno.test("sale date from a register: most recent such date, never in the future", () => {
  const bad = SALE.filter(([, f, today, want]) => resolveSaleDate({ ...base, ...f }, today).sale_date !== want)
    .map(([n, f, today, want]) => `${n}: got ${resolveSaleDate({ ...base, ...f }, today).sale_date}, expected ${want}`);
  if (bad.length) throw new Error(bad.join("\n"));
});

Deno.test("dates on a page are dates, not amounts", () => {
  const text = "28/11   10 bottle   Sharma ji   2000   paid\n28-11-2026 cash memo";
  const nums = [...numbersIn(text)].sort((a, b) => a - b);
  if (JSON.stringify(nums) !== JSON.stringify([10, 2000])) throw new Error(`numbers: ${JSON.stringify(nums)}`);
  const dates = datesIn(text);
  if (dates.length !== 2 || dates[0].day !== 28 || dates[0].month !== 11) throw new Error(`dates: ${JSON.stringify(dates)}`);
  const e = { ...base, quantity: 10, total: 2000, fully_paid: true } as RawEntry;
  const unused = unusedNumbers(text, [e]);
  if (unused.length) throw new Error(`dates wrongly asked about: ${JSON.stringify(unused)}`);
  if (!numbersIn("2.5 lakh").has(250000)) throw new Error("2.5 lakh must stay an amount");
  if (!numbersIn("₹2,000 mila").has(2000)) throw new Error("2,000 must stay an amount");
});
