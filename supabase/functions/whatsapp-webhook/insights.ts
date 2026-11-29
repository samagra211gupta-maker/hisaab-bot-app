// =====================================================================
// insights.ts: "Ask anything" + the "insights" / "sawaal" list + the nudge after every 10 saves.
//
// SAFETY: the AI only MAPS a question to one of the fixed queries below (plus a period and the
// customer / item / person words). Every number is computed HERE from the database, and every
// answer is a fixed text from messages.ts: the AI never writes the answer or any number.
// Staff never get cost, profit, margin, stock value, expenses or other people's sales.
// =====================================================================

import { forBusiness } from "./tenant.ts";
import { sendButtons, sendList, sendText } from "./whatsapp.ts";
import { generateJson } from "./gemini.ts";
import { type Item, itemForWords, todayIST } from "./extract.ts";
import { data, type Lang, lines, type Localized, rupees, shortDate, t } from "./messages.ts";
import { customerCandidates, customerKey, loadCustomers, sendCustomerChoice, sourceLabel, stockAnswer } from "./records.ts";
import { sendLedger } from "./ledger.ts";
import { reportText } from "./report.ts";
import type { User } from "./conversation.ts";

// deno-lint-ignore no-explicit-any
type Row = any;
const db = (u: User) => forBusiness(u.business_id);
const isOwner = (u: User) => u.role === "owner";
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------
// The fixed queries and periods
// ---------------------------------------------------------------------
export const QUERIES = [
  "sales", "profit", "expenses", "top_items", "top_profit_items", "top_customers", "customer_summary",
  "customer_ledger", "dues", "stock", "stock_runout", "stock_value", "compare_sales", "lead_sources",
  "sales_by_person", "report", "unsupported",
] as const;
export type Query = typeof QUERIES[number];
const OWNER_ONLY = new Set<Query>(["profit", "top_profit_items", "expenses", "stock_value", "sales_by_person", "customer_ledger"]);
export const PERIODS = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_year", "all_time"] as const;
export type Period = typeof PERIODS[number];
const DEFAULT_PERIOD: Partial<Record<Query, Period>> = { customer_summary: "all_time", compare_sales: "this_week", report: "today" };

export interface Ask { query: Query; period: Period | null; customer: string | null; item: string | null; person: string | null }

export function rangeOf(p: Period, today = todayIST().date): { from: string; to: string } {
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const first = `${today.slice(0, 8)}01`;
  switch (p) {
    case "today": return { from: today, to: today };
    case "yesterday": { const y = addDays(today, -1); return { from: y, to: y }; }
    case "this_week": return { from: monday, to: today };
    case "last_week": return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case "this_month": return { from: first, to: today };
    case "last_month": { const end = addDays(first, -1); return { from: `${end.slice(0, 8)}01`, to: end }; }
    case "this_year": return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "all_time": return { from: "2000-01-01", to: today };
  }
}
function whenText(lang: Lang, p: Period, r: { from: string; to: string }): Localized {
  const dates = p === "all_time" || p === "today" || p === "yesterday" ? ""
    : r.from === r.to ? shortDate(lang, r.from) : `${shortDate(lang, r.from)} – ${shortDate(lang, r.to)}`;
  return t(lang, "ans_when", { p, dates });
}

// ---------------------------------------------------------------------
// Data (only this business's rows)
// ---------------------------------------------------------------------
async function salesIn(user: User, r: { from: string; to: string }): Promise<Row[]> {
  const { data: rows } = await db(user).from("sales")
    .select("id, date, item_id, variant_id, quantity, total, amount_paid, cost_price_at_sale, customer_name, sold_by_user_id, lead_source, status")
    .eq("status", "active").gte("date", r.from).lte("date", r.to);
  return (rows ?? []) as Row[];
}
const sum = (a: Row[], f: (r: Row) => number) => a.reduce((x, r) => x + (Number(f(r)) || 0), 0);
const costOf = (s: Row) => s.cost_price_at_sale != null ? Number(s.cost_price_at_sale) * s.quantity : null;
const itemNameOf = (items: Item[], id: number) => items.find((i) => i.id === id)?.name ?? "?";
const pct = (a: number, b: number) => b ? Math.round(a / b * 1000) / 10 : 0;

// ---------------------------------------------------------------------
// Answer one query (all numbers computed here)
// ---------------------------------------------------------------------
export async function answer(user: User, lang: Lang, from: string, ask: Ask, items: Item[]): Promise<unknown> {
  const q = ask.query;
  if (q === "unsupported") return await sendText(from, lines(t(lang, "ans_unsupported"), suggestionsText(user, lang)), user);
  if (!isOwner(user) && OWNER_ONLY.has(q)) return await sendText(from, lines(t(lang, "ans_ownerOnly"), suggestionsText(user, lang)), user);
  const period: Period = ask.period ?? DEFAULT_PERIOD[q] ?? "this_month";
  const r = rangeOf(period);
  const when = whenText(lang, period, r);

  // Names the user said, matched in code (never by the AI)
  let item: Item | null = null;
  if (ask.item) {
    item = itemForWords(ask.item, items);
    if (!item) return await sendText(from, t(lang, "ans_noItem", { name: data(ask.item) }), user);
  }
  let customer: string | null = null;
  if (ask.customer && (q === "customer_summary" || q === "sales" || q === "profit" || q === "customer_ledger")) {
    if (q === "customer_ledger") return await sendLedger(user, lang, from, ask.customer);
    const cands = customerCandidates(ask.customer, await loadCustomers(user));
    if (!cands.length) return await sendText(from, t(lang, "ledgerNone", { name: data(ask.customer) }), user);
    if (cands.length > 1) {
      // "Kaunse Shivam?": the answer follows the tap
      return await sendCustomerChoice(user, from, t(lang, "q_which_customer", { typed: data(ask.customer) }), cands,
        (c) => `j:0:0:q|${q === "profit" ? "profit" : "customer_summary"}|${period}|${ask.item ?? ""}|${c.name}`);
    }
    customer = cands[0].name;
  }
  let personId: number | null = null, personName = "";
  if (ask.person && q === "sales_by_person") {
    const { data: us } = await db(user).from("users").select("id, name, active");
    const p = ((us ?? []) as Row[]).find((u) => u.name.toLowerCase().split(/\s+/)[0] === ask.person!.toLowerCase().trim().split(/\s+/)[0]);
    if (!p) return await sendText(from, t(lang, "ans_noPerson", { name: data(ask.person) }), user);
    personId = p.id; personName = p.name;
  }
  if (customer && q === "sales") return await answer(user, lang, from, { ...ask, query: "customer_summary", customer, period }, items);

  const text = await compute(user, lang, q, period, r, when, item, customer, personId, personName, items);
  return await sendText(from, text, user);
}

async function compute(user: User, lang: Lang, q: Query, period: Period, r: { from: string; to: string }, when: Localized,
  item: Item | null, customer: string | null, personId: number | null, personName: string, items: Item[]): Promise<Localized> {
  const owner = isOwner(user);
  const filterName = [item?.name, customer].filter(Boolean).join(", ");
  const filter = filterName ? ` · ${filterName}` : "";

  if (q === "report") {
    const map: Record<string, "today" | "yesterday" | "week" | "month"> = { today: "today", yesterday: "yesterday", this_week: "week", this_month: "month" };
    return await reportText(user, lang, map[period] ?? "month");
  }
  if (q === "stock") return stockAnswer(lang, items, item?.name ?? null);

  if (q === "sales" || q === "profit") {
    let S = await salesIn(user, r);
    if (item) S = S.filter((s) => s.item_id === item.id);
    if (customer) S = S.filter((s) => s.customer_name && customerKey(s.customer_name) === customerKey(customer));
    if (!S.length) return t(lang, "ans_noSales", { when, filter: data(filter) });
    const total = sum(S, (s) => s.total);
    if (q === "sales") return t(lang, "ans_sales", { when, filter: data(filter), total: rupees(total), n: S.length, qty: sum(S, (s) => s.quantity) });
    const withCost = S.filter((s) => costOf(s) != null);
    const sales = sum(withCost, (s) => s.total), cost = sum(withCost, (s) => costOf(s)!);
    let net: Localized | "" = "";
    if (!item && !customer) {
      const { data: ex } = await db(user).from("expenses").select("amount, date").gte("date", r.from).lte("date", r.to);
      const exp = sum((ex ?? []) as Row[], (e) => e.amount);
      net = t(lang, "ans_net", { expenses: rupees(exp), net: rupees(Math.round(sales - cost - exp)) });
    }
    const missing = S.length - withCost.length;
    if (!withCost.length) return t(lang, "ans_noCost", { when, filter: data(filter) });
    return lines(t(lang, "ans_profit", { when, filter: data(filter), sales: rupees(sales), cost: rupees(Math.round(cost)), profit: rupees(Math.round(sales - cost)), margin: pct(sales - cost, sales) }),
      net, missing ? t(lang, "ans_costMissing", { n: missing }) : "");
  }

  if (q === "expenses") {
    const { data: ex } = await db(user).from("expenses").select("amount, category, date").gte("date", r.from).lte("date", r.to);
    const E = (ex ?? []) as Row[];
    if (!E.length) return t(lang, "ans_noExpenses", { when });
    const by = new Map<string, number>();
    for (const e of E) by.set(e.category, (by.get(e.category) ?? 0) + Number(e.amount));
    const list = [...by.entries()].sort((a, b) => b[1] - a[1]).map(([c, a], i) => `${i + 1}. ${catName(lang, c)}: ${rupees(a)}`).join("\n");
    return t(lang, "ans_expenses", { when, total: rupees(sum(E, (e) => e.amount)), n: E.length, list: data(list) });
  }

  if (q === "top_items" || q === "top_profit_items") {
    const S = await salesIn(user, r);
    if (!S.length) return t(lang, "ans_noSales", { when, filter: "" });
    const by = new Map<number, { qty: number; total: number; cost: number; known: boolean }>();
    for (const s of S) {
      const x = by.get(s.item_id) ?? { qty: 0, total: 0, cost: 0, known: true };
      x.qty += s.quantity; x.total += Number(s.total);
      const c = costOf(s); if (c == null) x.known = false; else x.cost += c;
      by.set(s.item_id, x);
    }
    if (q === "top_items") {
      const list = [...by.entries()].sort((a, b) => b[1].qty - a[1].qty).slice(0, 5)
        .map(([id, x], i) => t(lang, "ans_rowItem", { i: i + 1, name: data(itemNameOf(items, id)), qty: x.qty, total: rupees(x.total) })).join("\n");
      return t(lang, "ans_topItems", { when, list: data(list) });
    }
    const known = [...by.entries()].filter(([, x]) => x.known);
    if (!known.length) return t(lang, "ans_noCost", { when, filter: "" });
    const list = known.sort((a, b) => (b[1].total - b[1].cost) - (a[1].total - a[1].cost)).slice(0, 5)
      .map(([id, x], i) => t(lang, "ans_rowProfit", { i: i + 1, name: data(itemNameOf(items, id)), profit: rupees(Math.round(x.total - x.cost)), margin: pct(x.total - x.cost, x.total) })).join("\n");
    const skipped = by.size - known.length;
    return lines(t(lang, "ans_topProfit", { when, list: data(list) }), skipped ? t(lang, "ans_itemsNoCost", { n: skipped }) : "");
  }

  if (q === "top_customers") {
    const S = (await salesIn(user, r)).filter((s) => s.customer_name);
    if (!S.length) return t(lang, "ans_noCustomers", { when });
    const by = new Map<string, { name: string; total: number; n: number }>();
    for (const s of S) {
      const k = customerKey(s.customer_name);
      const x = by.get(k) ?? { name: s.customer_name, total: 0, n: 0 };
      x.total += Number(s.total); x.n++; by.set(k, x);
    }
    const list = [...by.values()].sort((a, b) => b.total - a.total).slice(0, 5)
      .map((x, i) => t(lang, "ans_rowCustomer", { i: i + 1, name: data(x.name), total: rupees(x.total), n: x.n })).join("\n");
    return t(lang, "ans_topCustomers", { when, list: data(list) });
  }

  if (q === "customer_summary" && customer) {
    const S = (await salesIn(user, r)).filter((s) => s.customer_name && customerKey(s.customer_name) === customerKey(customer));
    const { data: recs } = await db(user).from("receivables").select("customer_name, amount, amount_received, status");
    const due = sum(((recs ?? []) as Row[]).filter((x) => x.customer_name && customerKey(x.customer_name) === customerKey(customer) && (x.status === "pending" || x.status === "partial")),
      (x) => Number(x.amount) - Number(x.amount_received ?? 0));
    if (!S.length) return lines(t(lang, "ans_noSales", { when, filter: data(` · ${customer}`) }), t(lang, "ans_dueNow", { due: rupees(due) }));
    const byItem = new Map<number, number>();
    for (const s of S) byItem.set(s.item_id, (byItem.get(s.item_id) ?? 0) + s.quantity);
    const what = [...byItem.entries()].map(([id, n]) => `${n} ${itemNameOf(items, id)}`).join(", ");
    const withCost = S.filter((s) => costOf(s) != null);
    const profit = owner && withCost.length === S.length
      ? t(lang, "ans_customerProfit", { profit: rupees(Math.round(sum(S, (s) => s.total) - sum(S, (s) => costOf(s)!))) }) : "";
    return lines(t(lang, "ans_customer", { name: data(customer), when, n: S.length, total: rupees(sum(S, (s) => s.total)), what: data(what) }),
      t(lang, "ans_dueNow", { due: rupees(due) }), profit);
  }

  if (q === "dues") {
    const { data: recs } = await db(user).from("receivables").select("customer_name, amount, amount_received, status, due_date").in("status", ["pending", "partial"]);
    const by = new Map<string, { name: string; due: number }>();
    for (const x of (recs ?? []) as Row[]) {
      const left = Number(x.amount) - Number(x.amount_received ?? 0);
      if (left <= 0 || !x.customer_name) continue;
      const k = customerKey(x.customer_name);
      const c = by.get(k) ?? { name: x.customer_name, due: 0 };
      c.due += left; by.set(k, c);
    }
    if (!by.size) return t(lang, "duesNone");
    const all = [...by.values()].sort((a, b) => b.due - a.due);
    const list = all.slice(0, 5).map((x, i) => `${i + 1}. ${x.name}: ${rupees(x.due)}`).join("\n");
    return t(lang, "ans_dues", { list: data(list), total: rupees(sum(all, (x) => x.due)), n: all.length });
  }

  if (q === "stock_runout") {
    // Sales rate over the last 14 days (including today); days left = stock ÷ daily rate
    const today = todayIST().date;
    const S = await salesIn(user, { from: addDays(today, -13), to: today });
    const sold = new Map<number, number>();
    for (const s of S) sold.set(s.item_id, (sold.get(s.item_id) ?? 0) + s.quantity);
    const rows = items.filter((i) => sold.get(i.id) && (i.variants ?? []).some((v) => v.stock_set_at && v.active !== false)).map((i) => {
      const stock = (i.variants ?? []).filter((v) => v.stock_set_at && v.active !== false).reduce((a, v) => a + Number(v.stock_qty ?? 0), 0);
      const rate = sold.get(i.id)! / 14;
      return { name: i.name, stock, rate, days: stock <= 0 ? 0 : Math.floor(stock / rate) };
    }).sort((a, b) => a.days - b.days).slice(0, 5);
    if (!rows.length) return t(lang, "ans_noRunout");
    const list = rows.map((x) => t(lang, "ans_rowRunout", { name: data(x.name), stock: x.stock, days: x.days, rate: x.rate >= 10 ? Math.round(x.rate) : Math.round(x.rate * 10) / 10 })).join("\n");
    return t(lang, "ans_runout", { list: data(list) });
  }

  if (q === "stock_value") {
    const value = items.flatMap((i) => i.variants ?? []).filter((v) => v.active !== false && Number(v.stock_qty) > 0 && v.cost_price != null)
      .reduce((a, v) => a + Number(v.stock_qty) * Number(v.cost_price), 0);
    return t(lang, "ans_stockValue", { total: rupees(Math.round(value)) });
  }

  if (q === "compare_sales") {
    // The same number of days in the period before ("is hafte" Mon–Fri vs "pichle hafte" Mon–Fri)
    const month = period === "this_month" || period === "last_month";
    const cur = month ? rangeOf("this_month") : rangeOf("this_week");
    let prev: { from: string; to: string };
    if (month) {
      const p = rangeOf("last_month");
      const day = Number(cur.to.slice(8));
      prev = { from: p.from, to: Number(p.to.slice(8)) < day ? p.to : `${p.from.slice(0, 8)}${String(day).padStart(2, "0")}` };
    } else prev = { from: addDays(cur.from, -7), to: addDays(cur.to, -7) };
    const [a, b] = await Promise.all([salesIn(user, cur), salesIn(user, prev)]);
    const ta = sum(a, (s) => s.total), tb = sum(b, (s) => s.total);
    const change = tb ? t(lang, ta >= tb ? "ans_up" : "ans_down", { pct: Math.abs(pct(ta - tb, tb)) }) : t(lang, "ans_noBefore");
    return t(lang, "ans_compare", {
      cur: whenText(lang, month ? "this_month" : "this_week", cur), prev: whenText(lang, month ? "last_month" : "last_week", prev),
      a: rupees(ta), na: a.length, b: rupees(tb), nb: b.length, change,
    });
  }

  if (q === "lead_sources") {
    const S = await salesIn(user, r);
    if (!S.length) return t(lang, "ans_noSales", { when, filter: "" });
    const by = new Map<string, { total: number; cost: number; known: boolean; customers: Set<string> }>();
    for (const s of S) {
      const k = s.lead_source ?? "";
      const x = by.get(k) ?? { total: 0, cost: 0, known: true, customers: new Set<string>() };
      x.total += Number(s.total);
      const c = costOf(s); if (c == null) x.known = false; else x.cost += c;
      if (s.customer_name) x.customers.add(customerKey(s.customer_name));
      by.set(k, x);
    }
    const list = [...by.entries()].sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : b[1].total - a[1].total)).map(([k, x], i) =>
      t(lang, "ans_rowSource", { i: i + 1, source: data(sourceLabel(k || null)), total: rupees(x.total), n: x.customers.size }) +
      (owner && x.known ? ` · ${t(lang, "ans_profitWord", { profit: rupees(Math.round(x.total - x.cost)) })}` : "")).join("\n");
    return t(lang, "ans_sources", { when, list: data(list) });
  }

  if (q === "sales_by_person") {
    const S = await salesIn(user, r);
    const { data: us } = await db(user).from("users").select("id, name");
    const nameOf = (id: number) => ((us ?? []) as Row[]).find((u) => u.id === id)?.name ?? "?";
    const mine = personId ? S.filter((s) => s.sold_by_user_id === personId) : S;
    if (!mine.length) return t(lang, "ans_noSales", { when, filter: data(personName ? ` · ${personName}` : "") });
    const by = new Map<number, { total: number; n: number }>();
    for (const s of mine) { const x = by.get(s.sold_by_user_id) ?? { total: 0, n: 0 }; x.total += Number(s.total); x.n++; by.set(s.sold_by_user_id, x); }
    const list = [...by.entries()].sort((a, b) => b[1].total - a[1].total).map(([id, x]) => `• ${nameOf(id)}: ${rupees(x.total)} (${x.n})`).join("\n");
    return t(lang, "ans_byPerson", { when, list: data(list) });
  }
  return t(lang, "ans_unsupported");
}
const CATS: Record<string, string> = { raw_material: "cat_raw_material", courier_transport: "cat_courier_transport", rent: "cat_rent", salary: "cat_salary", electricity: "cat_electricity", marketing: "cat_marketing", other: "cat_other" };
function catName(lang: Lang, c: string): string {
  // deno-lint-ignore no-explicit-any
  return CATS[c] ? String(t(lang, CATS[c] as any)) : c.replace(/_/g, " ");
}

// ---------------------------------------------------------------------
// Suggested questions ("insights" / "sawaal"): answered at once, no AI
// ---------------------------------------------------------------------
interface Suggestion { code: string; key: "sq_profit" | "sq_topItems" | "sq_topProfit" | "sq_dues" | "sq_compare" | "sq_sources" | "sq_runout" | "sq_expenses" | "sq_topCustomer"; asks: Ask[] }
const A = (query: Query, period: Period | null = null): Ask => ({ query, period, customer: null, item: null, person: null });
const SUGGESTIONS: Suggestion[] = [
  { code: "profit", key: "sq_profit", asks: [A("profit", "today"), A("profit", "this_week")] },
  { code: "top_items", key: "sq_topItems", asks: [A("top_items", "this_month")] },
  { code: "top_profit", key: "sq_topProfit", asks: [A("top_profit_items", "this_month")] },
  { code: "dues", key: "sq_dues", asks: [A("dues")] },
  { code: "compare", key: "sq_compare", asks: [A("compare_sales", "this_week")] },
  { code: "sources", key: "sq_sources", asks: [A("lead_sources", "this_month")] },
  { code: "runout", key: "sq_runout", asks: [A("stock_runout")] },
  { code: "expenses", key: "sq_expenses", asks: [A("expenses", "this_month")] },
  { code: "top_customer", key: "sq_topCustomer", asks: [A("top_customers", "this_month")] },
];
const STAFF_CODES = ["top_items", "dues", "compare", "runout", "top_customer"];
const suggestionsFor = (user: User) => isOwner(user) ? SUGGESTIONS : SUGGESTIONS.filter((s) => STAFF_CODES.includes(s.code));
function suggestionsText(user: User, lang: Lang): Localized {
  return t(lang, "ans_tryThese", { list: data(suggestionsFor(user).slice(0, 5).map((s) => `• ${t(lang, s.key)}`).join("\n")) });
}

export const INSIGHTS_RE = /^(insights?|sawaal|sawal|sawaal list|सवाल|इनसाइट्स?|business insights|questions)$/iu;
export async function sendInsights(user: User, lang: Lang, from: string) {
  const rows = suggestionsFor(user).map((s) => ({ id: `j:0:0:${s.code}`, title: t(lang, s.key) }));
  rows.push({ id: "j:0:0:ask", title: t(lang, "sq_ask") });
  const body = t(lang, "insightsBody");
  const fallback = lines(body, data(suggestionsFor(user).map((s, i) => `${i + 1}. ${t(lang, s.key)}`).join("\n")));
  return await sendList(from, body, t(lang, "insightsButton"), rows, user, fallback);
}

// A tap: a suggested question, "Apna sawaal", or a query after "Kaunse Shivam?"
export async function handleInsightChoice(user: User, lang: Lang, from: string, value: string, items: Item[]) {
  if (value === "ask") return await sendText(from, t(lang, "askOwnHint"), user);
  if (value.startsWith("q|")) {
    const [, query, period, item, ...name] = value.split("|");
    if (!QUERIES.includes(query as Query) || !PERIODS.includes(period as Period)) return await sendText(from, t(lang, "oldButtonShort"), user);
    const ask: Ask = { query: query as Query, period: period as Period, customer: null, item: item || null, person: null };
    if (!isOwner(user) && OWNER_ONLY.has(ask.query)) return await sendText(from, lines(t(lang, "ans_ownerOnly"), suggestionsText(user, lang)), user);
    const r = rangeOf(ask.period!);
    const it = ask.item ? itemForWords(ask.item, items) : null;
    return await sendText(from, await compute(user, lang, ask.query, ask.period!, r, whenText(lang, ask.period!, r), it, name.join("|"), null, "", items), user);
  }
  const s = suggestionsFor(user).find((x) => x.code === value);
  if (!s) return await sendText(from, lines(t(lang, "ans_ownerOnly"), suggestionsText(user, lang)), user);
  const parts: Localized[] = [];
  for (const a of s.asks) {
    const period = a.period ?? DEFAULT_PERIOD[a.query] ?? "this_month";
    const r = rangeOf(period);
    parts.push(await compute(user, lang, a.query, period, r, whenText(lang, period, r), null, null, null, "", items));
  }
  return await sendText(from, lines(...parts), user);
}

// ---------------------------------------------------------------------
// Ask anything: the AI picks the query (never the numbers)
// ---------------------------------------------------------------------
const ASK_SCHEMA = {
  type: "OBJECT",
  properties: {
    query: { type: "STRING", enum: [...QUERIES] },
    period: { type: "STRING", nullable: true, enum: [...PERIODS] },
    customer: { type: "STRING", nullable: true },
    item: { type: "STRING", nullable: true },
    person: { type: "STRING", nullable: true },
  },
  required: ["query", "period", "customer", "item", "person"],
};
const ASK_PROMPT = `You map ONE question about a small shop's business to ONE fixed query. You never answer the
question and never give or calculate any number: code computes everything. The question may be in
Hindi, Hinglish or English.

Queries:
- sales: how much was sold (total ₹ / count), optionally for one item or one customer. "kitni bikri hui", "white mug kitne bike"
- profit: profit / munafa / margin, optionally for one item or customer. "is mahine ka profit", "aaj kitna kamaya"
- expenses: expenses / kharcha, and where most money went. "pichle hafte kitna kharcha hua", "kharcha kahan zyada"
- top_items: best-selling items. "sabse zyada kya bikta hai"
- top_profit_items: which item gives the most profit / margin. "sabse zyada profit kis item pe"
- top_customers: biggest customers by sales. "sabse bada customer kaun", "top customer"
- customer_summary: what ONE named customer bought / paid / owes. "is mahine Shivam ne kitna kharida", "Gupta ji ka total"
- customer_ledger: ONE customer's full khata / every entry. "Sharma ji ka poora khata"
- dues: who owes the most / total dues. "sabse zyada baaki kiska", "kitna udhaar baaki hai"
- stock: stock in hand (optionally one item). "kitne bottle bache"
- stock_runout: which stock will finish soon. "kaunsa maal jaldi khatam hoga", "bottle kitne din chalegi"
- stock_value: value of stock at cost. "stock kitne ka pada hai"
- compare_sales: this week/month vs the previous one. "is hafte vs pichle hafte", "bikri badhi ya ghati"
- lead_sources: which source (IndiaMART, JustDial, BNI…) brings most sales. "sabse accha lead source"
- sales_by_person: sales by team member (person = the name). "Dhruv ne kitna becha"
- report: the day/week/month summary. "aaj ka hisaab", "summary"
- unsupported: anything else (GST, future predictions other than stock run-out, suppliers, salaries per person,
  specific calendar dates, advice). When unsure, choose unsupported.

period: only if the question says a time: aaj=today, kal=yesterday, is hafte=this_week, pichle hafte=last_week,
is mahine=this_month, pichle mahine=last_month, is saal=this_year, ab tak / total / kabhi bhi=all_time; else null.
customer / item / person: the words as said (e.g. "Shivam", "Sharma ji", "white mug", "Dhruv"), else null.`;

export async function mapQuestion(text: string): Promise<Ask> {
  const { json } = await generateJson(ASK_PROMPT, [{ text }], ASK_SCHEMA);
  const query: Query = QUERIES.includes(json?.query) ? json.query : "unsupported";
  const period: Period | null = PERIODS.includes(json?.period) ? json.period : null;
  const str = (v: unknown) => typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null;
  return { query, period, customer: str(json?.customer), item: str(json?.item), person: str(json?.person) };
}

// ---------------------------------------------------------------------
// Nudge: after every 10th saved entry (sale / stock / payment / expense), at most once a day
// ---------------------------------------------------------------------
export async function maybeNudge(user: User, lang: Lang, from: string) {
  const { data: rows } = await db(user).from("pending_entries").select("id, status, entry_type, user_id")
    .eq("user_id", user.id).eq("status", "confirmed").in("entry_type", ["sale", "purchase", "payment", "expense"]);
  const n = (rows ?? []).length;
  if (!n || n % 10 !== 0) return;
  const today = todayIST().date;
  const { data: sent } = await db(user).from("alerts_log").select("id, type, user_id, sent_at").eq("user_id", user.id).eq("type", "nudge");
  if (((sent ?? []) as Row[]).some((a) => new Date(a.sent_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) === today)) return;
  const pick = isOwner(user) ? ["profit", "top_profit", "dues"] : ["top_items", "runout", "compare"];
  const body = t(lang, "nudge", { n });
  await sendButtons(from, body, pick.map((c) => ({ id: `j:0:0:${c}`, title: t(lang, SUGGESTIONS.find((s) => s.code === c)!.key) })),
    user, lines(body, data(pick.map((c) => `• ${t(lang, SUGGESTIONS.find((s) => s.code === c)!.key)}`).join("\n"))), t(lang, "allCorrect"));
  await db(user).from("alerts_log").insert({ type: "nudge", user_id: user.id, ref_id: n, sent_at: new Date().toISOString(), delivered_at: new Date().toISOString() });
}
