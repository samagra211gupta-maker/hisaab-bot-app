// =====================================================================
// report.ts (Step 4): "aaj ka hisaab" / "kal ka" / "is hafte ka" / "is mahine ka".
//
// computeReport(): the numbers for a date range (also used by the web dashboard):
//   sales (count, total, top items), money collected (paid at sale + dues paid), expenses,
//   net cash, new dues, total pending dues, gross profit (sales - cost at sale), low stock
//   (under 20, or under 10% of the opening count), entries left unsaved.
// formatReport(): the WhatsApp text. OWNERS see everything incl. cost/profit/expenses;
//   staff see only sales and stock.
// =====================================================================

import { gstCreditOf } from "./purchases_view.ts";
import { forBusiness } from "./tenant.ts";
import { todayIST } from "./extract.ts";
import { data, type Lang, type Localized, rupees, shortDate, t } from "./messages.ts";
import type { User } from "./conversation.ts";

// deno-lint-ignore no-explicit-any
type Row = any;
const db = (businessId: number) => forBusiness(businessId);
const istDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export type Period = "today" | "yesterday" | "week" | "month";
export function periodRange(p: Period, today = todayIST().date): { from: string; to: string } {
  if (p === "yesterday") { const y = addDays(today, -1); return { from: y, to: y }; }
  if (p === "week") { const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; return { from: addDays(today, -dow), to: today }; } // Monday-start
  if (p === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: today, to: today };
}

export interface ReportData {
  from: string; to: string;
  sales: { count: number; total: number; collected: number };
  duesPaid: number; collected: number; expenses: number; netCash: number;
  newDues: number; pendingDues: number; pendingCustomers: number;
  grossProfit: number | null; costMissing: number; netProfit: number | null;
  topItems: { name: string; qty: number; total: number }[];
  lowStock: { name: string; stock: number }[];
  unsaved: { count: number; lines: string[] };
  daily: { date: string; total: number }[];
  stockValue: number;            // owner-only: stock × cost price (cost known, stock above 0)
  stockValueMissingCost: number; // items in stock without a cost price (not counted)
  purchases: number;             // owner-only: money spent on stock (supplier bills) in the period
  gstCredit: number;             // owner-only: GST on the period's supplier bills (input credit, GST-registered)
  expensesByCategory: { category: string; amount: number }[];
}

export async function computeReport(businessId: number, from: string, to: string): Promise<ReportData> {
  const b = db(businessId);
  const [{ data: sales }, { data: pays }, { data: exps }, { data: recs }, { data: items }, { data: variants }, { data: moves }, { data: pend }] = await Promise.all([
    b.from("sales").select("id, date, item_id, variant_id, quantity, total, amount_paid, cost_price_at_sale, status").eq("status", "active").gte("date", from).lte("date", to),
    b.from("payments").select("amount, date").gte("date", from).lte("date", to),
    b.from("expenses").select("amount, category, date").gte("date", from).lte("date", to),
    b.from("receivables").select("amount, amount_received, status, created_at, customer_name"),
    b.from("items").select("id, name"),
    b.from("variants").select("id, item_id, name, is_general, stock_qty, stock_set_at, active, cost_price"),
    b.from("stock_movements").select("variant_id, change_qty, type, sale_id, id").order("id", { ascending: true }),
    b.from("pending_entries").select("id, status, entry_type, extracted_json, created_at").eq("status", "expired"),
  ]);
  const [{ data: purch }, { data: purchLines }] = await Promise.all([
    b.from("purchases").select("id, total, bill_date, breakdown").gte("bill_date", from).lte("bill_date", to),
    b.from("purchase_items").select("purchase_id, line_total"),
  ]);
  const S = (sales ?? []) as Row[];
  const sum = (a: Row[], f: (r: Row) => number) => a.reduce((x, r) => x + (Number(f(r)) || 0), 0);
  const salesTotal = sum(S, (r) => r.total);
  const salesCollected = sum(S, (r) => r.amount_paid);
  const duesPaid = sum(pays ?? [], (r) => r.amount);
  const expenses = sum(exps ?? [], (r) => r.amount);
  const R = (recs ?? []) as Row[];
  const inRange = (iso: string) => { const d = istDate(iso); return d >= from && d <= to; };
  const newDues = sum(R.filter((r) => r.status !== "cancelled" && r.created_at && inRange(r.created_at)), (r) => r.amount);
  const open = R.filter((r) => r.status === "pending" || r.status === "partial");
  const pendingDues = sum(open, (r) => Number(r.amount) - Number(r.amount_received ?? 0));
  const pendingCustomers = new Set(open.map((r) => String(r.customer_name ?? "").toLowerCase())).size;
  // Gross profit: only sales whose cost is known
  const withCost = S.filter((r) => r.cost_price_at_sale != null);
  const grossProfit = withCost.length ? sum(withCost, (r) => Number(r.total) - Number(r.cost_price_at_sale) * r.quantity) : null;
  // Names: "Bottle 500ml" when the item has several variants
  const V = (variants ?? []) as Row[];
  const I = (items ?? []) as Row[];
  const nameOf = (variantId: number, itemId: number) => {
    const item = I.find((i) => i.id === itemId);
    const vs = V.filter((v) => v.item_id === itemId && v.active !== false);
    const v = V.find((x) => x.id === variantId);
    return item ? (vs.length > 1 && v ? `${item.name} ${v.name}` : item.name) : "?";
  };
  const top = new Map<string, { name: string; qty: number; total: number }>();
  for (const r of S) {
    const name = nameOf(r.variant_id, r.item_id);
    const x = top.get(name) ?? { name, qty: 0, total: 0 };
    x.qty += r.quantity; x.total += Number(r.total);
    top.set(name, x);
  }
  // Low stock: stock set, and under 20 or under 10% of the opening count (the first count set)
  const opening = new Map<number, number>();
  const running = new Map<number, number>();
  for (const m of (moves ?? []) as Row[]) {
    if (!m.variant_id) continue;
    const now = (running.get(m.variant_id) ?? 0) + m.change_qty;
    running.set(m.variant_id, now);
    if (m.type === "correction" && !m.sale_id && !opening.has(m.variant_id)) opening.set(m.variant_id, now);
  }
  const lowStock = V.filter((v) => v.stock_set_at && v.active !== false && (v.stock_qty < 20 || v.stock_qty < 0.1 * (opening.get(v.id) ?? 0)))
    .map((v) => ({ name: nameOf(v.id, v.item_id), stock: v.stock_qty })).sort((a, b) => a.stock - b.stock);
  // Entries left unsaved in the period (set aside / cancelled / expired), never test entries
  const unsavedRows = ((pend ?? []) as Row[]).filter((p) => p.entry_type === "sale" && !p.extracted_json?.voided && inRange(p.created_at) && (p.extracted_json?.sales ?? []).length);
  const lines = unsavedRows.slice(0, 5).map((p) => (p.extracted_json.sales as Row[]).map((s) => `${[s.quantity, s.item_name].filter((x) => x != null).join(" ")}${s.total != null ? ` ${rupees(Number(s.total))}` : ""}${s.customer_name ? `, ${s.customer_name}` : ""}`).join("; "));
  // Daily sales and expenses by category (dashboard charts)
  const daily: { date: string; total: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) daily.push({ date: d, total: sum(S.filter((r) => r.date === d), (r) => r.total) });
  const byCat = new Map<string, number>();
  for (const e of (exps ?? []) as Row[]) byCat.set(e.category, (byCat.get(e.category) ?? 0) + Number(e.amount));
  const collected = salesCollected + duesPaid;
  // Stock value at cost (what the stock in hand cost to buy); only positive stock with a known cost
  const inStock = V.filter((v) => v.active !== false && Number(v.stock_qty) > 0);
  const stockValue = inStock.filter((v) => v.cost_price != null).reduce((a, v) => a + Number(v.stock_qty) * Number(v.cost_price), 0);
  // Money spent on stock: each bill's total, or the sum of its lines if the total wasn't written
  const purchases = ((purch ?? []) as Row[]).reduce((a, p) => a + (p.total != null ? Number(p.total)
    : ((purchLines ?? []) as Row[]).filter((l) => l.purchase_id === p.id).reduce((x, l) => x + Number(l.line_total ?? 0), 0)), 0);
  return {
    from, to, sales: { count: S.length, total: salesTotal, collected: salesCollected },
    duesPaid, collected, expenses, netCash: collected - expenses, newDues, pendingDues, pendingCustomers,
    grossProfit, costMissing: S.length - withCost.length, netProfit: grossProfit == null ? null : grossProfit - expenses,
    topItems: [...top.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
    lowStock,
    unsaved: { count: unsavedRows.length, lines },
    stockValue, stockValueMissingCost: inStock.filter((v) => v.cost_price == null).length, purchases,
    gstCredit: gstCreditOf((purch ?? []) as Row[]),
    daily, expensesByCategory: [...byCat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
  };
}

export async function reportText(user: User, lang: Lang, period: Period): Promise<Localized> {
  const { from, to } = periodRange(period);
  const r = await computeReport(user.business_id, from, to);
  const owner = user.role === "owner";
  const when = from === to ? shortDate(lang, from) : `${shortDate(lang, from)} – ${shortDate(lang, to)}`;
  const L: string[] = [];
  L.push(t(lang, "repSales", { n: r.sales.count, total: rupees(r.sales.total) }));
  if (r.topItems.length) L.push(t(lang, "repTop", { list: data(r.topItems.slice(0, 3).map((x) => `${x.name} ${x.qty}`).join(", ")) }));
  if (owner) {
    L.push(t(lang, "repCollected", { total: rupees(r.collected), sales: rupees(r.sales.collected), dues: rupees(r.duesPaid) }));
    L.push(t(lang, "repExpenses", { total: rupees(r.expenses) }));
    L.push(t(lang, "repPurchases", { total: rupees(r.purchases) }));
    if (r.gstCredit > 0) L.push(t(lang, "repGstCredit", { total: rupees(r.gstCredit) }));
    L.push(t(lang, "repNetCash", { total: rupees(r.netCash) }));
    L.push(t(lang, "repDues", { new: rupees(r.newDues), pending: rupees(r.pendingDues), n: r.pendingCustomers }));
    if (r.grossProfit != null) L.push(t(lang, "repProfit", { gross: rupees(Math.round(r.grossProfit)), net: rupees(Math.round(r.netProfit ?? 0)) }) + (r.costMissing ? ` ${t(lang, "repCostMissing", { n: r.costMissing })}` : ""));
  }
  if (owner) L.push(t(lang, "repStockValue", { total: rupees(Math.round(r.stockValue)) }) + (r.stockValueMissingCost ? ` ${t(lang, "repStockValueMissing", { n: r.stockValueMissingCost })}` : ""));
  L.push(r.lowStock.length ? t(lang, "repLowStock", { list: data(r.lowStock.slice(0, 6).map((x) => `${x.name} ${x.stock}`).join(", ")) }) : t(lang, "repStockOk"));
  if (owner && r.unsaved.count) L.push(t(lang, "repUnsaved", { n: r.unsaved.count, list: data(r.unsaved.lines.map((x) => `  • ${x}`).join("\n")) }));
  return t(lang, "repTitle", { when: data(when), body: data(L.join("\n")) });
}
