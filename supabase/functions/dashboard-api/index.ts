// =====================================================================
// dashboard-api: the data behind the owner's web dashboard (read-only JSON).
//
//   POST /dashboard-api/login  {token}   one-time token from the bot's link -> a session (7 days)
//   GET  /dashboard-api/data?from=YYYY-MM-DD&to=YYYY-MM-DD   (Authorization: Bearer <session>)
//
// Only OWNERS: every request checks the session AND that the user is still an active owner.
// Only that business's data: every query goes through forBusiness (tenant.ts).
// Nothing here can change data.
// =====================================================================
import { businessName, findDashboardSession, forBusiness, useDashboardToken } from "../whatsapp-webhook/tenant.ts";
import { computeReport } from "../whatsapp-webhook/report.ts";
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

  if (req.method === "GET" && path === "data") {
    const auth = req.headers.get("authorization") ?? "";
    const s = await findDashboardSession(await sha256(auth.replace(/^Bearer\s+/i, "")));
    if (!s) return json({ error: "login" }, 401);
    const db = forBusiness(s.business_id);
    // Still an active OWNER? (someone removed or made staff loses access at once)
    const { data: u } = await db.from("users").select("id, role, active, name").eq("id", s.user_id).maybeSingle();
    if (!u || !u.active || u.role !== "owner") return json({ error: "login" }, 401);
    const today = todayIST().date;
    const from = DATE.test(url.searchParams.get("from") ?? "") ? url.searchParams.get("from")! : today;
    const to = DATE.test(url.searchParams.get("to") ?? "") ? url.searchParams.get("to")! : today;
    if (from > to || Date.parse(to) - Date.parse(from) > 400 * 86400000) return json({ error: "bad_range" }, 400);

    // The chart always shows the last 30 days; the cards follow the chosen range
    const last30 = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
    const [report, chart, { data: sales }, { data: items }, { data: variants }, { data: users }, { data: purchases }, { data: recs }, business] = await Promise.all([
      computeReport(s.business_id, from, to),
      computeReport(s.business_id, last30, today),
      db.from("sales").select("id, date, item_id, variant_id, quantity, total, amount_paid, balance_due, customer_name, sold_by_user_id, channel, status")
        .eq("status", "active").gte("date", from).lte("date", to).order("id", { ascending: false }),
      db.from("items").select("id, name"),
      db.from("variants").select("id, item_id, name, is_general, stock_qty, stock_set_at, cost_price, active").order("id"),
      db.from("users").select("id, name"),
      db.from("purchases").select("id, supplier_name, bill_date, total, created_at").order("id", { ascending: false }),
      db.from("receivables").select("customer_name, amount, amount_received, status, due_date, created_at").in("status", ["pending", "partial"]),
      businessName(s.business_id),
    ]);
    // deno-lint-ignore no-explicit-any
    type R = any;
    const V = (variants ?? []) as R[], I = (items ?? []) as R[];
    const nameOf = (variantId: number, itemId: number) => {
      const item = I.find((i) => i.id === itemId);
      const vs = V.filter((v) => v.item_id === itemId && v.active !== false);
      const v = V.find((x) => x.id === variantId);
      return item ? (vs.length > 1 && v ? `${item.name} ${v.name}` : item.name) : "?";
    };
    const userName = (id: number) => ((users ?? []) as R[]).find((x) => x.id === id)?.name ?? "";
    const low = new Set(report.lowStock.map((x) => x.name));
    // Dues by customer (Sharma ji / Sharmaji together), oldest first
    const dues = new Map<string, { customer: string; due: number; oldest: string; nextDue: string | null; count: number }>();
    for (const r of (recs ?? []) as R[]) {
      const key = String(r.customer_name ?? "").toLowerCase().replace(/([a-z])ji\b/g, "$1").replace(/\b(ji|jee)\b/g, "").replace(/[^\p{L}\p{N}]/gu, "");
      const d = dues.get(key) ?? { customer: r.customer_name, due: 0, oldest: r.created_at, nextDue: null, count: 0 };
      d.due += Number(r.amount) - Number(r.amount_received ?? 0);
      d.count++;
      if (r.created_at < d.oldest) d.oldest = r.created_at;
      if (r.due_date && (!d.nextDue || r.due_date < d.nextDue)) d.nextDue = r.due_date;
      dues.set(key, d);
    }
    return json({
      business, owner: u.name, from, to, today,
      cards: {
        sales: report.sales.total, salesCount: report.sales.count, collected: report.collected, expenses: report.expenses,
        profit: report.grossProfit, netProfit: report.netProfit, costMissing: report.costMissing, pendingDues: report.pendingDues,
        pendingCustomers: report.pendingCustomers, netCash: report.netCash, newDues: report.newDues,
        stockValue: report.stockValue, stockValueMissingCost: report.stockValueMissingCost, purchases: report.purchases,
      },
      daily: chart.daily,
      topItems: report.topItems,
      expensesByCategory: report.expensesByCategory,
      recentSales: ((sales ?? []) as R[]).slice(0, 50).map((x) => ({
        date: x.date, item: nameOf(x.variant_id, x.item_id), qty: x.quantity, total: Number(x.total), paid: Number(x.amount_paid),
        due: Number(x.balance_due), customer: x.customer_name, by: userName(x.sold_by_user_id),
      })),
      dues: [...dues.values()].filter((d) => d.due > 0).sort((a, b) => a.oldest.localeCompare(b.oldest)),
      stock: V.filter((v) => v.active !== false && (v.stock_set_at || v.stock_qty !== 0 || !v.is_general || V.filter((x) => x.item_id === v.item_id).length === 1))
        .map((v) => {
          const cost = v.cost_price != null ? Number(v.cost_price) : null;
          return { item: nameOf(v.id, v.item_id), stock: v.stock_qty, set: !!v.stock_set_at, cost,
            value: cost != null && v.stock_qty > 0 ? v.stock_qty * cost : null, low: low.has(nameOf(v.id, v.item_id)) };
        }),
      purchases: ((purchases ?? []) as R[]).slice(0, 20).map((p) => ({ supplier: p.supplier_name, date: p.bill_date, total: p.total != null ? Number(p.total) : null })),
      unsaved: report.unsaved,
    });
  }
  return json({ error: "not_found" }, 404);
}

if (import.meta.main) Deno.serve(handle);
