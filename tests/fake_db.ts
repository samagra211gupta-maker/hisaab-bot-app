// =====================================================================
// tests/fake_db.ts: an in-memory stand-in for the Supabase database.
//
// The bot code imports "./db.ts"; for tests, tests/import_map.json swaps that
// file for this one. It supports only the few query shapes the bot uses
// (select / insert / update with eq, in, order, single, maybeSingle).
// Every scenario calls resetDb() so it starts from a clean state.
// =====================================================================

// deno-lint-ignore-file no-explicit-any

// Business #1 = Print Guru (as after the multi-business migration)
const STARTING_BUSINESSES = [
  { id: 1, name: "Print Guru", short_description: "a small trading business in India selling printed mugs, magic mugs, bottles, keychains and thermos",
    whatsapp_phone_number_id: null, active: true, is_demo: false, gst_registered: true },
];
const STARTING_ITEMS = [
  { id: 1, business_id: 1, name: "White Mug", category: "mug", stock_qty: 0 },
  { id: 2, business_id: 1, name: "Magic Mug", category: "mug", stock_qty: 0 },
  { id: 3, business_id: 1, name: "Bottle", category: "bottle", stock_qty: 0 },
  { id: 4, business_id: 1, name: "Keychain", category: "keychain", stock_qty: 0 },
  { id: 5, business_id: 1, name: "Thermos", category: "thermos", stock_qty: 0 },
];
// Like the real database: these tables need a business_id (NOT NULL), and a user_id must be a
// user of the SAME business (composite foreign key)
// Every item has a "General" variant (stock + cost live on variants), ids 11-15
const STARTING_VARIANTS = STARTING_ITEMS.map((i) => ({ id: 10 + i.id, business_id: 1, item_id: i.id, name: "General", is_general: true,
  cost_price: null, stock_qty: 0, stock_set_at: null, active: true }));
const BUSINESS_TABLES = ["dashboard_tokens", "dashboard_sessions", "payments", "purchases", "purchase_items", "ai_calls", "misunderstood_messages", "variants", "users", "items", "sales", "stock_movements", "receivables", "payments",
  "expense_categories", "expenses", "pending_entries", "messages_log", "alerts_log", "learning_signals", "bill_line_memory"];

export const T: Record<string, any[]> = {};
let nextId = 1;

export function resetDb() {
  for (const k of Object.keys(T)) delete T[k];
  T.businesses = structuredClone(STARTING_BUSINESSES);
  T.items = structuredClone(STARTING_ITEMS).map((i) => ({ ...i, aliases: [] }));
  T.variants = structuredClone(STARTING_VARIANTS);
  // The test user: owner, Hinglish already chosen (scenarios can change this)
  T.users = [{ id: 1, business_id: 1, name: "Samagra", role: "owner", phone: "910000000000", active: true,
    language: "hinglish", language_chosen: true, held_message: null, default_channel: "owner_direct" }];
  T.pending_entries = [];
  T.messages_log = [];
  T.sales = [];
  T.stock_movements = [];
  T.receivables = [];
  T.ai_calls = [];
  T.purchases = [];
  T.payments = [];
  T.dashboard_tokens = [];
  T.alerts_log = [];
  T.dashboard_sessions = [];
  T.expenses = [];
  T.expense_categories = ["raw_material", "courier_transport", "rent", "salary", "electricity", "marketing", "other"].map((name) => ({ business_id: 1, name }));
  T.purchase_items = [];
  T.learning_signals = []; T.bill_line_memory = []; T.learning_reports = [];
  T.misunderstood_messages = [];
  nextId = 100;
}
resetDb();

function builder(table: string) {
  let op = "select", vals: any = null, single = false, maybe = false, ascending = true, lim = Infinity, counting = false;
  const filters: [string, string, any][] = [];
  const b: any = {
    select: (_cols?: string, opts?: { count?: string }) => { if (opts?.count) counting = true; return b; },
    like: (k: string, v: string) => { filters.push(["like", k, v]); return b; },
    order: (_col: string, opts?: { ascending?: boolean }) => { ascending = opts?.ascending ?? true; return b; },
    insert: (v: any) => { op = "insert"; vals = v; return b; },
    update: (v: any) => { op = "update"; vals = v; return b; },
    upsert: (v: any) => { op = "insert"; vals = v; return b; },
    delete: () => { op = "delete"; return b; },
    eq: (k: string, v: any) => { filters.push(["eq", k, v]); return b; },
    in: (k: string, v: any[]) => { filters.push(["in", k, v]); return b; },
    lt: (k: string, v: any) => { filters.push(["lt", k, v]); return b; },
    gte: (k: string, v: any) => { filters.push(["gte", k, v]); return b; },
    is: (k: string, v: any) => { filters.push(["eq", k, v]); return b; },
    lte: (k: string, v: any) => { filters.push(["lte", k, v]); return b; },
    limit: (n: number) => { lim = n; return b; },
    single: () => { single = true; return b; },
    maybeSingle: () => { maybe = true; return b; },
    then: (res: any, rej: any) => Promise.resolve().then(() => {
      const rows = (T[table] ??= []);
      const match = (r: any) => filters.every(([f, k, v]) =>
        f === "eq" ? (v === null ? r[k] == null : r[k] === v) : f === "lt" ? String(r[k] ?? "") < String(v)
          : f === "gte" ? String(r[k] ?? "") >= String(v) : f === "lte" ? String(r[k] ?? "") <= String(v)
          : f === "like" ? new RegExp("^" + String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$").test(String(r[k] ?? "")) : v.includes(r[k]));
      let out: any[];
      if (op === "insert") {
        // Column defaults, like the real database
        const DEFAULTS: Record<string, any> = {
          variants: { is_general: false, cost_price: null, stock_qty: 0, stock_set_at: null, active: true },
          items: { aliases: [], stock_qty: 0 },
        };
        const row = { id: nextId++, created_at: new Date().toISOString(), ...(DEFAULTS[table] ?? {}), ...structuredClone(vals) };
        const err = checkRow(table, row);
        if (err) return { data: null, error: { message: err } };
        rows.push(row);
        out = [row];
      } else if (op === "delete") {
        out = rows.filter(match);
        T[table] = rows.filter((r) => !match(r));
      } else if (op === "update") {
        out = rows.filter(match);
        out.forEach((r) => Object.assign(r, structuredClone(vals)));
      } else {
        out = rows.filter(match).sort((a, b) => (ascending ? a.id - b.id : b.id - a.id)).slice(0, lim);
      }
      if (counting) return { data: null, count: out.length, error: null };
      const data = single || maybe ? (out[0] ? structuredClone(out[0]) : null) : structuredClone(out);
      return { data, error: null };
    }).then(res, rej),
  };
  return b;
}

// The database's own rules for business data (see the multi-business migration)
function checkRow(table: string, row: any): string | null {
  if (!BUSINESS_TABLES.includes(table)) return null;
  if (row.business_id == null) return `null value in column "business_id" of relation "${table}"`;
  if (row.user_id != null) {
    const u = (T.users ?? []).find((x) => x.id === row.user_id);
    if (!u || u.business_id !== row.business_id) return `${table}: user ${row.user_id} is not in business ${row.business_id}`;
  }
  return null;
}

// ---------- The Stage 4 database functions, mirrored in JS (the SQL versions are tested on a real
// Postgres in tests/sql_functions_test.ts; these must behave the same) ----------
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
function variantOf(b: number, id: number, itemId?: number) {
  const v = T.variants.find((x) => x.id === id && x.business_id === b && (itemId == null || x.item_id === itemId));
  if (!v) throw new Error(`variant ${id} is not a variant of item ${itemId} in business ${b}`);
  return v;
}
function deleteSale(b: number, saleId: number, userId: number, force = false, as = "deleted") {
  const sale = T.sales.find((x) => x.id === saleId && x.business_id === b);
  if (!sale) return { error: "not_found" };
  if (sale.status !== "active") return { error: "already_" + sale.status };
  const received = T.receivables.filter((r) => r.sale_id === saleId && r.status !== "cancelled").reduce((a, r) => a + (r.amount_received ?? 0), 0);
  if (received > 0 && !force) return { needs_owner: true, received };
  T.receivables.filter((r) => r.sale_id === saleId).forEach((r) => (r.status = "cancelled"));
  T.stock_movements.push({ id: nextId++, business_id: b, item_id: sale.item_id, variant_id: sale.variant_id, change_qty: sale.quantity, type: "correction", user_id: userId, sale_id: saleId });
  const v = variantOf(b, sale.variant_id);
  v.stock_qty += sale.quantity;
  Object.assign(sale, { status: as, deleted_at: new Date().toISOString(), deleted_by: userId });
  return { deleted: saleId, item_id: sale.item_id, variant_id: sale.variant_id, stock_after: v.stock_qty };
}
const RPC: Record<string, (a: any) => any> = {
  // Mirrors supabase/migrations/20261129000013_signup.sql
  create_business(a) {
    const p = a.p;
    const taken = (p.people ?? []).find((x: any) => T.users.some((u) => u.phone === x.phone));
    if (taken) throw new Error(`phone_taken:${taken.phone}`);
    if (T.businesses.filter((b) => b.created_via === "signup").length >= 20) throw new Error("signup_cap");
    const id = Math.max(...T.businesses.map((b) => b.id)) + 1;
    T.businesses.push({ id, name: p.name, short_description: p.description ?? null, business_type: p.business_type || null, city: p.city || null, plan: p.plan,
      status: "active", paid_at: new Date().toISOString(), payment_ref: p.payment_ref, created_via: "signup", active: true, whatsapp_phone_number_id: null, created_at: new Date().toISOString() });
    for (const x of p.people) T.users.push({ id: nextId++, business_id: id, name: x.name, phone: x.phone, role: "owner", active: true, language: "hinglish", language_chosen: false, held_message: null, default_channel: "owner_direct", welcome_pending: true, is_founder: false });
    for (const c of ["raw_material", "courier_transport", "rent", "salary", "electricity", "marketing", "other"]) T.expense_categories.push({ business_id: id, name: c });
    for (const it of p.items ?? []) {
      const iid = nextId++;
      T.items.push({ id: iid, business_id: id, name: it.name, category: it.category || null, aliases: [], pack_sizes: {} });
      T.variants.push({ id: nextId++, business_id: id, item_id: iid, name: "General", is_general: true, cost_price: it.cost ?? null, stock_qty: 0, stock_set_at: null, active: true });
    }
    return { business_id: id, people: p.people.length, items: (p.items ?? []).length };
  },
  log_ai_usage(a) {
    T.ai_usage ??= [];
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const r = T.ai_usage.find((x) => x.business_id === a.p_business_id && x.day === day && x.model === a.p_model);
    const free = a.p_key === "free" ? 1 : 0;
    if (r) { r.calls++; r.input_tokens += a.p_input; r.output_tokens += a.p_output; r.free_calls += free; r.paid_calls += 1 - free; }
    else T.ai_usage.push({ business_id: a.p_business_id, day, model: a.p_model, calls: 1, input_tokens: a.p_input, output_tokens: a.p_output, free_calls: free, paid_calls: 1 - free });
    return null;
  },
  save_sale(a) {
    const b = a.p_business_id;
    const pe = T.pending_entries.find((p) => p.id === a.p_pending_id && p.business_id === b && p.user_id === a.p_user_id && ["awaiting", "expired"].includes(p.status));
    if (!pe) return null;
    for (const s of a.p_sales) variantOf(b, s.variant_id, s.item_id); // all-or-nothing: check every variant first
    pe.status = "confirmed";
    if (a.p_replaces) deleteSale(b, a.p_replaces, a.p_user_id, true, "replaced");
    const out: any[] = [];
    for (const s of a.p_sales) {
      const v = variantOf(b, s.variant_id, s.item_id);
      const sale = { id: nextId++, business_id: b, date: s.sale_date ?? today(), item_id: s.item_id, variant_id: s.variant_id, quantity: s.quantity, unit_price: s.unit_price,
        total: s.total, amount_paid: s.amount_paid ?? 0, balance_due: s.balance_due ?? 0, due_date: s.due_date, customer_name: s.customer_name || null,
        customer_phone: s.customer_phone || null, sold_by_user_id: a.p_user_id, channel: s.channel, cost_price_at_sale: v.cost_price ?? null,
        notes: s.notes || null, source: "whatsapp", source_message_id: a.p_source_message_id, pending_entry_id: a.p_pending_id, status: "active", lead_source: s.lead_source || null,
        created_at: new Date().toISOString() };
      T.sales.push(sale);
      T.stock_movements.push({ id: nextId++, business_id: b, item_id: s.item_id, variant_id: s.variant_id, change_qty: -s.quantity, type: "sold", user_id: a.p_user_id, sale_id: sale.id });
      v.stock_qty -= s.quantity;
      if ((s.balance_due ?? 0) > 0) {
        T.receivables.push({ id: nextId++, business_id: b, sale_id: sale.id, customer_name: s.customer_name || "unknown", amount: s.balance_due,
          amount_received: 0, due_date: s.due_date, status: "pending", created_by: a.p_user_id, created_at: new Date().toISOString() });
      }
      out.push({ sale_id: sale.id, item_id: s.item_id, variant_id: s.variant_id, stock_after: v.stock_qty, stock_set: !!v.stock_set_at });
    }
    if (a.p_replaces) { const old = T.sales.find((x) => x.id === a.p_replaces); if (old) old.replaced_by_sale_id = out[0]?.sale_id; }
    return { sales: out };
  },
  receive_stock(a) {
    const b = a.p_business_id, p = a.p_purchase;
    const pe = T.pending_entries.find((x) => x.id === a.p_pending_id && x.business_id === b && x.user_id === a.p_user_id && x.status === "awaiting");
    if (!pe) return null;
    for (const l of p.lines) variantOf(b, l.variant_id, l.item_id); // all-or-nothing
    pe.status = "confirmed";
    const purchase = { id: nextId++, business_id: b, supplier_name: p.supplier_name || null, bill_date: p.bill_date ?? today(), total: p.total ?? null,
      pending_entry_id: a.p_pending_id, source_message_id: p.source_message_id, created_by: a.p_user_id, breakdown: p.breakdown ?? null };
    T.purchases.push(purchase);
    const out = p.lines.map((l: any) => {
      const v = variantOf(b, l.variant_id, l.item_id);
      const old = v.cost_price;
      T.purchase_items.push({ id: nextId++, business_id: b, purchase_id: purchase.id, item_id: l.item_id, variant_id: l.variant_id, quantity: l.quantity, unit_cost: l.unit_cost, line_total: l.unit_cost != null ? l.quantity * l.unit_cost : null });
      T.stock_movements.push({ id: nextId++, business_id: b, item_id: l.item_id, variant_id: l.variant_id, change_qty: l.quantity, type: "received", user_id: a.p_user_id });
      v.stock_qty += l.quantity;
      v.stock_set_at ??= new Date().toISOString(); // stock from a bill is a known count
      if (p.update_costs && l.unit_cost != null && !l.keep_cost) v.cost_price = l.unit_cost;
      return { variant_id: l.variant_id, stock_after: v.stock_qty, old_cost: old, new_cost: l.unit_cost };
    });
    // The bill's charges: expenses linked to the bill (category must exist, else 'other')
    const cats = new Set(T.expense_categories.filter((c) => c.business_id === b).map((c) => c.name));
    const ids = (p.charges ?? []).map((c: any) => {
      if (!(c.amount > 0)) throw new Error("charge amount must be positive");
      const e = { id: nextId++, business_id: b, date: p.bill_date ?? today(), amount: c.amount, category: cats.has(c.category) ? c.category : "other",
        paid_by_user_id: a.p_user_id, notes: c.notes ?? null, source_message_id: p.source_message_id, purchase_id: purchase.id };
      T.expenses.push(e);
      return e.id;
    });
    return { purchase_id: purchase.id, lines: out, expense_ids: ids };
  },
  save_expense(a) {
    const b = a.p_business_id;
    const pe = T.pending_entries.find((x) => x.id === a.p_pending_id && x.business_id === b && x.user_id === a.p_user_id && x.status === "awaiting");
    if (!pe) return null;
    const cats = new Set([...T.expense_categories.filter((c) => c.business_id === b).map((c) => c.name), ...(a.p_new_categories ?? [])]);
    for (const e of a.p_expenses) {
      if (!(e.amount > 0)) throw new Error("expense amount must be positive");
      if (!cats.has(e.category ?? "other")) throw new Error(`no category ${e.category}`);
    }
    pe.status = "confirmed";
    for (const c of a.p_new_categories ?? []) if (!T.expense_categories.some((x) => x.business_id === b && x.name === c)) T.expense_categories.push({ business_id: b, name: c });
    const ids = a.p_expenses.map((e: any) => {
      const row = { id: nextId++, business_id: b, date: e.date ?? today(), amount: e.amount, category: e.category ?? "other", paid_by_user_id: a.p_user_id, notes: e.notes ?? null, source_message_id: a.p_source_message_id };
      T.expenses.push(row);
      return row.id;
    });
    return { ids };
  },
  receive_payment(a) {
    const b = a.p_business_id, p = a.p_payment;
    if (!(p.amount > 0)) throw new Error("payment amount must be positive");
    const pe = T.pending_entries.find((x) => x.id === a.p_pending_id && x.business_id === b && x.user_id === a.p_user_id && x.status === "awaiting");
    if (!pe) return null;
    for (const id of p.receivable_ids) if (!T.receivables.some((r) => r.id === id && r.business_id === b)) throw new Error(`due ${id} is not a due of business ${b}`);
    pe.status = "confirmed";
    let left = p.amount;
    const parts: any[] = [];
    for (const id of p.receivable_ids) {
      if (left <= 0) break;
      const r = T.receivables.find((x) => x.id === id);
      if (!["pending", "partial"].includes(r.status)) continue;
      const pay = Math.min(left, r.amount - (r.amount_received ?? 0));
      if (pay <= 0) continue;
      r.amount_received = (r.amount_received ?? 0) + pay;
      r.status = r.amount_received >= r.amount ? "paid" : "partial";
      T.payments.push({ id: nextId++, business_id: b, receivable_id: id, amount: pay, received_by_user_id: a.p_user_id, date: today() });
      left -= pay;
      parts.push({ receivable_id: id, paid: pay, left: r.amount - r.amount_received });
    }
    return { parts, unallocated: left };
  },
  claim_strong_call(a) {
    const used = T.ai_calls.filter((r) => r.business_id === a.p_business_id && r.ist_date === today()).length;
    if (used >= a.p_limit) return null;
    const row = { id: nextId++, business_id: a.p_business_id, user_id: a.p_user_id, ist_date: today(), model: a.p_model, purpose: a.p_purpose, message_id: a.p_message_id, outcome: null };
    T.ai_calls.push(row);
    return row.id;
  },
  delete_sale: (a) => deleteSale(a.p_business_id, a.p_sale_id, a.p_user_id, !!a.p_force, a.p_as ?? "deleted"),
  set_stock(a) {
    const b = a.p_business_id;
    for (const s of a.p_items) variantOf(b, s.variant_id);
    const out = a.p_items.map((s: any) => {
      const v = variantOf(b, s.variant_id);
      const old = v.stock_qty;
      T.stock_movements.push({ id: nextId++, business_id: b, item_id: v.item_id, variant_id: v.id, change_qty: s.qty - old, type: "correction", user_id: a.p_user_id });
      v.stock_qty = s.qty; v.stock_set_at = new Date().toISOString();
      return { variant_id: v.id, old, new: s.qty };
    });
    return { items: out };
  },
};
// Mirrors public.reset_business (tested on Postgres in sql_functions_test.ts)
RPC.reset_business = (a: any) => {
  const b = a.p_business_id;
  if (T.businesses.find((x: any) => x.id === b)?.is_demo) throw new Error("reset_business: the Demo Shop resets itself every night");
  const u = T.users.find((x: any) => x.id === a.p_user_id && x.business_id === b && x.role === "owner" && x.active !== false);
  if (!u) throw new Error("reset_business: only an active owner of this business can reset it");
  const tbls = ["payments", "stock_movements", "receivables", "purchase_items", "purchases", "sales", "expenses", "pending_entries", "alerts_log", "variants", "items"];
  const data: any = {}, counts: any = {};
  for (const t of tbls) { data[t] = structuredClone((T[t] ?? []).filter((r: any) => r.business_id === b)); counts[t] = data[t].length; }
  const backup = { id: nextId++, business_id: b, created_by: a.p_user_id, reason: a.p_reason, counts, data, created_at: new Date().toISOString() };
  (T.business_backups ??= []).push(backup);
  for (const t of tbls) T[t] = (T[t] ?? []).filter((r: any) => r.business_id !== b);
  T.users.filter((x: any) => x.business_id === b).forEach((x: any) => { x.held_message = null; x.pack_ask = null; x.reset_ask = null; });
  return { backup_id: backup.id, counts };
};
RPC.demo_hit = (a: any) => {
  const row = (T.demo_hits ??= []).find((r: any) => r.ip_hash === a.p_ip_hash) ?? (T.demo_hits.push({ ip_hash: a.p_ip_hash, hits: 0 }), T.demo_hits.at(-1));
  return ++row.hits;
};
async function rpc(fn: string, args: any) {
  await Promise.resolve();
  try {
    if (!RPC[fn]) return { data: null, error: { message: `no function ${fn}` } };
    return { data: structuredClone(RPC[fn](structuredClone(args))), error: null };
  } catch (e) {
    return { data: null, error: { message: String(e) } };
  }
}

export const supabase = { from: (t: string) => builder(t), rpc };
