// =====================================================================
// dashboard-api: the data behind the owner's web dashboard (read-only JSON).
//
//   POST /dashboard-api/login  {token}   one-time token from the bot's link -> a session (7 days)
//   POST /dashboard-api/demo   {} or {username: "demo", password: "demo123"}  -> a READ-ONLY session
//        for the fictional Demo Shop (is_demo) only, 1 day. Never Print Guru or any real business.
//   GET  /dashboard-api/data?from=YYYY-MM-DD&to=YYYY-MM-DD   (Authorization: Bearer <session>)
//
// Only OWNERS: every request checks the session AND that the user is still an active owner.
//   POST /dashboard-api/reset  {confirm: "RESET <business name>"}  the owner's "Reset all data"
//        (backup first, then delete; never the Demo Shop; database function reset_business)
// Only that business's data: every query goes through forBusiness (tenant.ts).
// Nothing else here changes data.
// =====================================================================
import { businessName, demoDashboardSession, isDemoBusiness, findDashboardSession, forBusiness, isFounder, useDashboardToken } from "../whatsapp-webhook/tenant.ts";
import { computeReport } from "../whatsapp-webhook/report.ts";
import { customerLedger } from "../whatsapp-webhook/ledger.ts";
import { adminData } from "../whatsapp-webhook/founder.ts";
import { purchaseRows, purchaseTotals } from "../whatsapp-webhook/purchases_view.ts";
import { customerKey, sourceLabel } from "../whatsapp-webhook/records.ts";
import { todayIST } from "../whatsapp-webhook/extract.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Public demo login (shown on the login page and in the README): opens only the fictional Demo Shop
export const DEMO_USER = "demo", DEMO_PASSWORD = "demo123";

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const path = url.pathname.split("/").pop();

  if (req.method === "POST" && path === "login") {
    const { token } = await req.json().catch(() => ({}));
    if (typeof token !== "string" || token.length < 20) return json({ error: "bad_token" }, 400);
    const session = crypto.randomUUID() + crypto.randomUUID();
    const ok = await useDashboardToken(await sha256(token), await sha256(session));
    if (!ok) return json({ error: "link_expired" }, 401);
    return json({ session, name: ok.name, business: ok.business });
  }

  // "Try demo" / demo username + password: the Demo Shop only (the page holds no other data)
  if (req.method === "POST" && path === "demo") {
    const b = await req.json().catch(() => ({}));
    if ((b.username != null || b.password != null) && !(String(b.username).trim().toLowerCase() === DEMO_USER && String(b.password) === DEMO_PASSWORD)) {
      return json({ error: "wrong_password" }, 401);
    }
    const session = crypto.randomUUID() + crypto.randomUUID();
    const ok = await demoDashboardSession(await sha256(session));
    if (!ok) return json({ error: "demo_closed" }, 503);
    return json({ session, name: ok.name, business: ok.business, demo: true });
  }

  // "Reset all data" (danger zone): an active owner, not the Demo Shop, and the exact "RESET <business name>"
  if (req.method === "POST" && path === "reset") {
    const auth = req.headers.get("authorization") ?? "";
    const s = await findDashboardSession(await sha256(auth.replace(/^Bearer\s+/i, "")));
    if (!s) return json({ error: "login" }, 401);
    const db = forBusiness(s.business_id);
    const { data: u } = await db.from("users").select("id, role, active").eq("id", s.user_id).maybeSingle();
    if (!u || !u.active || u.role !== "owner") return json({ error: "login" }, 401);
    if (await isDemoBusiness(s.business_id)) return json({ error: "demo" }, 403);
    const { confirm } = await req.json().catch(() => ({}));
    const name = await businessName(s.business_id);
    const norm = (x: string) => String(x ?? "").toLowerCase().trim().replace(/\s+/g, " ");
    if (!name || norm(confirm) !== norm(`RESET ${name}`)) return json({ error: "confirm_text" }, 400);
    const { data: r, error } = await db.rpc("reset_business", { p_user_id: s.user_id, p_reason: "reset_dashboard" });
    if (error) { console.error("reset_business failed:", error); return json({ error: "failed" }, 500); }
    console.log(`Business ${s.business_id} reset by user ${s.user_id} (dashboard)`);
    return json({ ok: true, counts: r?.counts ?? {} });
  }

  // Founder only: every business (the admin page)
  if (req.method === "GET" && path === "admin") {
    const auth = req.headers.get("authorization") ?? "";
    const s = await findDashboardSession(await sha256(auth.replace(/^Bearer\s+/i, "")));
    if (!s) return json({ error: "login" }, 401);
    if (!await isFounder(s.business_id, s.user_id)) return json({ error: "forbidden" }, 403);
    return json(await adminData(Number(url.searchParams.get("days")) || 14));
  }
  if (req.method === "GET" && (path === "data" || path === "customer")) {
    const auth = req.headers.get("authorization") ?? "";
    const s = await findDashboardSession(await sha256(auth.replace(/^Bearer\s+/i, "")));
    if (!s) return json({ error: "login" }, 401);
    const db = forBusiness(s.business_id);
    // Still an active OWNER? (someone removed or made staff loses access at once)
    const { data: u } = await db.from("users").select("id, role, active, name").eq("id", s.user_id).maybeSingle();
    if (!u || !u.active || u.role !== "owner") return json({ error: "login" }, 401);
    // One customer's full history (ledger)
    if (path === "customer") {
      const name = (url.searchParams.get("name") ?? "").slice(0, 80);
      const l = name ? await customerLedger(s.business_id, name) : null;
      return l ? json({ ...l, sourceLabel: sourceLabel(l.source) }) : json({ error: "not_found" }, 404);
    }
    const today = todayIST().date;
    const from = DATE.test(url.searchParams.get("from") ?? "") ? url.searchParams.get("from")! : today;
    const to = DATE.test(url.searchParams.get("to") ?? "") ? url.searchParams.get("to")! : today;
    if (from > to || Date.parse(to) - Date.parse(from) > 400 * 86400000) return json({ error: "bad_range" }, 400);

    // The chart always shows the last 30 days; the cards follow the chosen range
    const last30 = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
    const [report, chart, { data: sales }, { data: items }, { data: variants }, { data: users }, { data: purchases }, { data: recs }, business] = await Promise.all([
      computeReport(s.business_id, from, to),
      computeReport(s.business_id, last30, today),
      db.from("sales").select("id, date, item_id, variant_id, quantity, total, amount_paid, balance_due, customer_name, sold_by_user_id, channel, status, cost_price_at_sale, lead_source")
        .eq("status", "active").gte("date", from).lte("date", to).order("id", { ascending: false }),
      db.from("items").select("id, name"),
      db.from("variants").select("id, item_id, name, is_general, stock_qty, stock_set_at, cost_price, active").order("id"),
      db.from("users").select("id, name"),
      db.from("purchases").select("id, supplier_name, bill_date, total, created_at, breakdown").order("id", { ascending: false }),
      db.from("receivables").select("sale_id, customer_name, amount, amount_received, status, due_date, created_at"),
      businessName(s.business_id),
    ]);
    // deno-lint-ignore no-explicit-any
    type R = any;
    const V = (variants ?? []) as R[], I = (items ?? []) as R[];
    const billsInRange = ((purchases ?? []) as R[]).filter((p) => p.bill_date >= from && p.bill_date <= to);
    const billIds = billsInRange.map((p) => p.id);
    const [{ data: pLines }, { data: pCharges }] = billIds.length
      ? await Promise.all([
        db.from("purchase_items").select("purchase_id, item_id, variant_id, quantity, unit_cost, line_total").in("purchase_id", billIds),
        db.from("expenses").select("purchase_id, amount, notes, category").in("purchase_id", billIds),
      ])
      : [{ data: [] }, { data: [] }];
    const nameOf = (variantId: number, itemId: number) => {
      const item = I.find((i) => i.id === itemId);
      const vs = V.filter((v) => v.item_id === itemId && v.active !== false);
      const v = V.find((x) => x.id === variantId);
      return item ? (vs.length > 1 && v ? `${item.name} ${v.name}` : item.name) : "?";
    };
    const userName = (id: number) => ((users ?? []) as R[]).find((x) => x.id === id)?.name ?? "";
    const low = new Set(report.lowStock.map((x) => x.name));
    const RECS = (recs ?? []) as R[];
    const openRecs = RECS.filter((r) => r.status === "pending" || r.status === "partial");
    // A sale's due NOW (after later payments), not at the time of the sale
    const dueNowOf = (saleId: number) => RECS.filter((r) => r.sale_id === saleId && r.status !== "cancelled")
      .reduce((a, r) => a + Math.max(0, Number(r.amount) - Number(r.amount_received ?? 0)), 0);
    const S = (sales ?? []) as R[];
    const costOf = (x: R) => x.cost_price_at_sale != null ? Number(x.cost_price_at_sale) * x.quantity : null;
    // Dues by customer (Sharma ji / Sharmaji together), oldest first
    const dues = new Map<string, { customer: string; due: number; oldest: string; nextDue: string | null; count: number }>();
    for (const r of openRecs) {
      const key = String(r.customer_name ?? "").toLowerCase().replace(/([a-z])ji\b/g, "$1").replace(/\b(ji|jee)\b/g, "").replace(/[^\p{L}\p{N}]/gu, "");
      const d = dues.get(key) ?? { customer: r.customer_name, due: 0, oldest: r.created_at, nextDue: null, count: 0 };
      d.due += Number(r.amount) - Number(r.amount_received ?? 0);
      d.count++;
      if (r.created_at < d.oldest) d.oldest = r.created_at;
      if (r.due_date && (!d.nextDue || r.due_date < d.nextDue)) d.nextDue = r.due_date;
      dues.set(key, d);
    }
    const pRows = purchaseRows(billsInRange, (pLines ?? []) as R[], (pCharges ?? []) as R[], nameOf);
    return json({
      business, owner: u.name, from, to, today, demo: await isDemoBusiness(s.business_id),
      cards: {
        sales: report.sales.total, salesCount: report.sales.count, collected: report.collected, expenses: report.expenses,
        profit: report.grossProfit, netProfit: report.netProfit, costMissing: report.costMissing, pendingDues: report.pendingDues,
        pendingCustomers: report.pendingCustomers, netCash: report.netCash, newDues: report.newDues,
        stockValue: report.stockValue, stockValueMissingCost: report.stockValueMissingCost, purchases: report.purchases,
        gstCredit: report.gstCredit,
      },
      daily: chart.daily,
      topItems: report.topItems,
      expensesByCategory: report.expensesByCategory,
      recentSales: S.slice(0, 50).map((x) => {
        const due = dueNowOf(x.id);
        return { date: x.date, item: nameOf(x.variant_id, x.item_id), qty: x.quantity, total: Number(x.total),
          paid: Number(x.total) - due, due, customer: x.customer_name, by: userName(x.sold_by_user_id) };
      }),
      // Due today / overdue (oldest first)
      dueNow: openRecs.filter((r) => r.due_date && r.due_date <= today && Number(r.amount) - Number(r.amount_received ?? 0) > 0)
        .sort((a, b) => a.due_date.localeCompare(b.due_date))
        .map((r) => ({ customer: r.customer_name, amount: Number(r.amount) - Number(r.amount_received ?? 0), dueDate: r.due_date,
          daysOverdue: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.due_date}T00:00:00Z`)) / 86400000) })),
      topCustomers: (() => {
        const m = new Map<string, { customer: string; sales: number; count: number; due: number }>();
        for (const x of S) {
          if (!x.customer_name) continue;
          const k = customerKey(x.customer_name);
          const c = m.get(k) ?? { customer: x.customer_name, sales: 0, count: 0, due: 0 };
          c.sales += Number(x.total); c.count++; c.due += dueNowOf(x.id);
          m.set(k, c);
        }
        return [...m.values()].sort((a, b) => b.sales - a.sales).slice(0, 10);
      })(),
      profitByItem: (() => {
        const m = new Map<string, { item: string; qty: number; sales: number; cost: number; costKnown: boolean }>();
        for (const x of S) {
          const name = nameOf(x.variant_id, x.item_id);
          const c = m.get(name) ?? { item: name, qty: 0, sales: 0, cost: 0, costKnown: true };
          c.qty += x.quantity; c.sales += Number(x.total);
          const k = costOf(x);
          if (k == null) c.costKnown = false; else c.cost += k;
          m.set(name, c);
        }
        return [...m.values()].sort((a, b) => b.sales - a.sales).map((c) => ({
          ...c, profit: c.costKnown ? c.sales - c.cost : null, margin: c.costKnown && c.sales ? Math.round((c.sales - c.cost) / c.sales * 1000) / 10 : null,
        }));
      })(),
      sources: (() => {
        const m = new Map<string, { source: string; sales: number; profit: number; profitKnown: boolean; customers: Set<string>; count: number }>();
        for (const x of S) {
          const key = x.lead_source ?? "";
          const c = m.get(key) ?? { source: sourceLabel(x.lead_source), sales: 0, profit: 0, profitKnown: true, customers: new Set<string>(), count: 0 };
          c.sales += Number(x.total); c.count++;
          const k = costOf(x);
          if (k == null) c.profitKnown = false; else c.profit += Number(x.total) - k;
          if (x.customer_name) c.customers.add(customerKey(x.customer_name));
          m.set(key, c);
        }
        return [...m.entries()].sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : b[1].sales - a[1].sales))
          .map(([key, c]) => ({ source: c.source, notSet: key === "", sales: c.sales, profit: c.profitKnown ? c.profit : null, customers: c.customers.size, count: c.count }));
      })(),
      dues: [...dues.values()].filter((d) => d.due > 0).sort((a, b) => a.oldest.localeCompare(b.oldest)),
      stock: V.filter((v) => v.active !== false && (v.stock_set_at || v.stock_qty !== 0 || !v.is_general || V.filter((x) => x.item_id === v.item_id).length === 1))
        .map((v) => {
          const cost = v.cost_price != null ? Number(v.cost_price) : null;
          return { item: nameOf(v.id, v.item_id), stock: v.stock_qty, set: !!v.stock_set_at, cost,
            value: cost != null && v.stock_qty > 0 ? v.stock_qty * cost : null, low: low.has(nameOf(v.id, v.item_id)) };
        }),
      purchases: ((purchases ?? []) as R[]).slice(0, 20).map((p) => ({ supplier: p.supplier_name, date: p.bill_date, total: p.total != null ? Number(p.total) : null })),
      // Supplier bills line by line with GST, in the chosen dates (owner dashboard only)
      purchaseRows: pRows, purchaseTotals: purchaseTotals(pRows),
      unsaved: report.unsaved,
    });
  }
  return json({ error: "not_found" }, 404);
}

if (import.meta.main) Deno.serve(handle);
