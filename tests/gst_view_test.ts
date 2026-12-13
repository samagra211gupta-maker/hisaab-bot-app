// =====================================================================
// tests/gst_view_test.ts: the Purchases table with GST, the GST input credit (dashboard + WhatsApp report),
// the first-try metric and the nightly report's grouping. Fake DB, no AI.
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { gstCreditOf, purchaseRows, purchaseTotals } from "../supabase/functions/whatsapp-webhook/purchases_view.ts";
import { firstTryWeeks, groupSignals, weekOf } from "../supabase/functions/whatsapp-webhook/founder.ts";
import { reportText } from "../supabase/functions/whatsapp-webhook/report.ts";

globalThis.fetch = (async () => new Response(JSON.stringify({ messages: [{ id: "w" }] }))) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const name = (_v: number, i: number) => ({ 1: "White Mug", 4: "Keychain", 6: "Pen" } as Record<number, string>)[i] ?? `#${i}`;

// Prakash PC/131 (GST registered) + KDS (courier, no GST) + an old Yash-style bill saved before the fix
const BILLS = [
  { id: 10, bill_date: "2026-12-11", supplier_name: "PRAKASH CREATIONS", total: 42525,
    breakdown: { items: 40500, tax: 2025, gst_input_credit: true, taxes: [{ name: "CGST", rate: 2.5, amount: 1012.5 }, { name: "SGST", rate: 2.5, amount: 1012.5 }] } },
  { id: 11, bill_date: "2026-12-05", supplier_name: "KDS", total: 14400, breakdown: { items: 14000, tax: 0, charges: [{ words: "Courier Charge", amount: 400 }] } },
  { id: 12, bill_date: "2026-12-01", supplier_name: "Yash Enterprises", total: 22695, breakdown: null },
];
const LINES = [
  { purchase_id: 10, item_id: 1, variant_id: 1, quantity: 900, unit_cost: 45, line_total: 40500 },
  { purchase_id: 11, item_id: 4, variant_id: 4, quantity: 500, unit_cost: 15, line_total: 7500 },
  { purchase_id: 11, item_id: 6, variant_id: 6, quantity: 500, unit_cost: 13, line_total: 6500 },
  { purchase_id: 12, item_id: 9, variant_id: 9, quantity: 100, unit_cost: 115, line_total: 11500 },
  { purchase_id: 12, item_id: 10, variant_id: 10, quantity: 1, unit_cost: 9000, line_total: 9000 },
];
const CHARGES = [{ purchase_id: 11, amount: 400, notes: "Courier Charge", category: "courier_transport" }];

Deno.test("Purchases rows: one per line, GST amount + rate, courier its own row, '—' without GST, old bills noted; totals", () => {
  const rows = purchaseRows(BILLS, LINES, CHARGES, name);
  const mug = rows.find((x) => x.item === "White Mug")!;
  check(mug.amount === 40500 && mug.gst === 2025 && mug.gstRate === 5 && mug.total === 42525 && mug.qty === 900 && mug.rate === 45, JSON.stringify(mug));
  check(!mug.gstSplit, "one line: not a split");
  const courier = rows.find((x) => x.kind === "charge")!;
  check(courier.item === "Courier Charge" && courier.amount === 400 && courier.gst === null && courier.total === 400, JSON.stringify(courier));
  check(rows.filter((x) => x.billId === 11 && x.kind === "item").every((x) => x.gst === null), "KDS: GST —");
  check(rows.find((x) => x.billId === 12)!.note === "old_bill:22695", "old bill noted with its own total");
  check(rows[0].billId === 10, "newest bill first");
  const tot = purchaseTotals(rows);
  check(tot.amount === 40500 + 14000 + 400 + 20500 && tot.gst === 2025 && tot.total === tot.amount + 2025, JSON.stringify(tot));
  check(gstCreditOf(BILLS) === 2025, "GST input credit");
});

Deno.test("GST split across lines by amount; a shop NOT claiming credit: amount before GST worked back", () => {
  const bills = [{ id: 20, bill_date: "2026-12-10", supplier_name: "X", total: 10500, breakdown: { items: 10000, tax: 500, gst_input_credit: false, taxes: [] } }];
  // costs were saved WITH GST (₹45 -> ₹47.25 style): stored line totals add up to 10,500
  const lines = [{ purchase_id: 20, item_id: 1, variant_id: 1, quantity: 100, line_total: 6300 }, { purchase_id: 20, item_id: 4, variant_id: 4, quantity: 100, line_total: 4200 }];
  const rows = purchaseRows(bills, lines, [], name);
  check(rows[0].amount === 6000 && rows[0].gst === 300 && rows[0].gstSplit === true && rows[0].gstRate === 5, JSON.stringify(rows[0]));
  check(rows[1].amount === 4000 && rows[1].gst === 200 && rows[1].total === 4200, JSON.stringify(rows[1]));
  check(gstCreditOf(bills) === 0, "no input credit for a shop that doesn't claim it");
});

Deno.test("WhatsApp report: 'GST input credit' line for the owner only, never staff", async () => {
  resetDb();
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  T.purchases.push({ id: 50, business_id: 1, supplier_name: "PRAKASH CREATIONS", bill_date: today, total: 42525, breakdown: BILLS[0].breakdown });
  const owner = await reportText({ id: 1, business_id: 1, role: "owner", name: "Samagra" } as any, "hinglish", "month");
  const staff = await reportText({ id: 3, business_id: 1, role: "sales_stock", name: "Dhruv" } as any, "hinglish", "month");
  check(owner.includes("🧾 GST input credit (supplier bills): ₹2,025"), owner);
  check(!staff.includes("GST") && !staff.includes("2,025"), staff);
});

Deno.test("first try %: an edit / correction / unknown line / mismatch on an entry or its earlier version counts against it; per week", () => {
  const w = weekOf("2026-12-14T06:00:00Z"); // Monday 14 Dec
  check(w === "2026-12-14" && weekOf("2026-12-20T10:00:00Z") === "2026-12-14" && weekOf("2026-12-13T10:00:00Z") === "2026-12-07", "weeks start Monday (IST)");
  const at = "2026-12-15T06:00:00Z";
  const entries = [
    { id: 1, business_id: 1, status: "confirmed", created_at: at, previous_id: null },  // clean
    { id: 2, business_id: 1, status: "edited", created_at: at, previous_id: null },     // Badlo tapped on this one...
    { id: 3, business_id: 1, status: "confirmed", created_at: at, previous_id: 2 },     // ...then saved: NOT first try
    { id: 4, business_id: 1, status: "confirmed", created_at: at, previous_id: null },  // a bill with a total question
    { id: 5, business_id: 1, status: "expired", created_at: at, previous_id: null },    // cancelled: not counted
    { id: 6, business_id: 2, status: "confirmed", created_at: at, previous_id: null },
  ];
  const signals = [{ kind: "edit", pending_entry_id: 2 }, { kind: "total_mismatch", pending_entry_id: 4 }, { kind: "cancel", pending_entry_id: 5 }, { kind: "ai_retry", pending_entry_id: null }];
  const r = firstTryWeeks(signals, entries, [1, 2], [w]);
  check(JSON.stringify(r[1][0]) === JSON.stringify({ week: w, saved: 3, firstTry: 1, pct: 33 }), JSON.stringify(r[1]));
  check(r[2][0].pct === 100, "other business separate");
});

Deno.test("nightly report groups by business + type with up to 3 examples, contact details hidden", () => {
  const names = new Map([[1, "Print Guru"], [2, "Raj General Store"]]);
  const sig = (business_id: number, kind: string, original: string) => ({ business_id, kind, original, details: null });
  const g = groupSignals([sig(1, "edit", "10 bottle 2000"), sig(1, "edit", "5 mug 500 call 9876543210"), sig(1, "edit", "a"), sig(1, "edit", "b"), sig(2, "unknown_line", "Hamali 200")], names);
  check(g[0].business === "Print Guru" && g[0].kind === "edit" && g[0].count === 4 && g[0].examples.length === 3, JSON.stringify(g[0]));
  check(!g[0].examples.join(" ").includes("9876543210"), "phone hidden");
  check(g[1].business === "Raj General Store" && g[1].count === 1, JSON.stringify(g[1]));
});
