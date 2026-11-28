// =====================================================================
// records.ts (Stage 4): what happens to REAL records.
//
//   saveEntry       "✅ Save": one database transaction (save_sale) writes the sales,
//                   reduces stock, creates dues, marks the entry confirmed; then the
//                   reply's stock line and messages to the owner(s) (stock below zero,
//                   sale below cost price)
//   saleWarnings    lines on the confirmation BEFORE Save: low stock, unusual rate, loss
//   matchCustomer   "Sharmaji" / "sharma" vs an existing "Sharma ji": same customer?
//   setup           owner messages "stock: ...", "rate: ...", "cost: ...", "naya item: ..."
//   fix             correcting / deleting a saved sale ("sale badlo", "sale delete")
//
// Cost prices and losses are shown ONLY to owners.
// =====================================================================

import { forBusiness } from "./tenant.ts";
import { sendButtons, sendList, sendText } from "./whatsapp.ts";
import { itemForWords, type Item, round2, type Sale, soundKey, todayIST } from "./extract.ts";
import { data, type Lang, lines, type Localized, type MsgKey, rupees, saleLine, shortLine, t } from "./messages.ts";
import type { User } from "./conversation.ts";

const db = (u: User) => forBusiness(u.business_id);
const isOwner = (u: User) => u.role === "owner";
export interface Warning { key: MsgKey; params: Record<string, string | number> }

// A sale's rate per piece: the stated rate, or total ÷ quantity (only for comparisons)
const rateOf = (s: Sale) => s.unit_price ?? (s.total != null && s.quantity ? s.total / s.quantity : null);

// ---------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------
export type SaveResult = { status: "ok"; stock: Localized | "" } | { status: "already" } | { status: "error" };

export async function saveEntry(user: User, lang: Lang, rowId: number,
  state: { sales: Sale[]; source_message_ids?: string[]; replaces_sale_id?: number | null }, items: Item[]): Promise<SaveResult> {
  const payload = state.sales.map((s) => ({
    item_id: s.item_id, quantity: s.quantity, unit_price: s.unit_price, total: s.total,
    amount_paid: s.amount_paid ?? 0, balance_due: s.balance_due ?? 0, due_date: s.due_date, sale_date: s.sale_date,
    customer_name: s.customer_name, customer_phone: s.customer_phone, channel: s.channel, notes: s.notes,
  }));
  const { data: res, error } = await db(user).rpc("save_sale", {
    p_pending_id: rowId, p_user_id: user.id, p_sales: payload,
    p_source_message_id: state.source_message_ids?.[0] ?? null, p_replaces: state.replaces_sale_id ?? null,
  });
  if (error) {
    console.error("save_sale failed:", error);
    return { status: "error" };
  }
  if (!res) return { status: "already" };
  console.log("Saved:", JSON.stringify(res));

  // Stock left per item (the last result for each item counts)
  const after = new Map<number, { stock: number; set: boolean }>();
  for (const r of res.sales ?? []) after.set(r.item_id, { stock: r.stock_after, set: r.stock_set });
  const parts: string[] = [];
  for (const [itemId, a] of after) {
    const name = items.find((i) => i.id === itemId)?.name ?? "?";
    parts.push(!a.set ? t(lang, "stockNotSet", { item: name })
      : a.stock < 0 ? t(lang, "stockNegative", { item: name, n: a.stock, owner: isOwner(user) ? 1 : 0 })
      : t(lang, "stockLeft", { item: name, n: a.stock }));
  }
  const stock = parts.length ? t(lang, "stockAfter", { list: parts.join(", ") }) : "";

  // Staff sales: tell the owner(s) about stock below zero and sales below cost
  if (!isOwner(user)) {
    const alerts: { key: MsgKey; params: Record<string, string | number> }[] = [];
    for (const [itemId, a] of after) {
      if (a.set && a.stock < 0) {
        const s = state.sales.find((x) => x.item_id === itemId)!;
        alerts.push({ key: "ownerAlertNegative", params: { item: s.item_name ?? "?", n: a.stock, who: user.name, line: "" } });
      }
    }
    for (const s of state.sales) {
      const cost = items.find((i) => i.id === s.item_id)?.cost_price;
      const rate = rateOf(s);
      if (cost != null && rate != null && rate < cost) {
        alerts.push({ key: "ownerAlertLoss", params: { item: s.item_name ?? "?", cost: rupees(cost), who: user.name, line: "" } });
      }
    }
    if (alerts.length) await tellOwners(user, (ol) => lines(...alerts.map((a) => t(ol, a.key, { ...a.params, line: state.sales.map((s) => shortLine(ol, s)).join("; ") }))));
  }
  return { status: "ok", stock };
}

// Send a message to every active owner of the business (except the sender), in their language
async function tellOwners(user: User, text: (lang: Lang) => Localized) {
  const { data: owners } = await db(user).from("users").select("id, business_id, phone, language").eq("role", "owner").eq("active", true);
  for (const o of owners ?? []) {
    if (o.id === user.id) continue;
    await sendText(o.phone, text((o.language ?? "hinglish") as Lang), { id: o.id, business_id: o.business_id });
  }
}

// ---------------------------------------------------------------------
// Warnings on the confirmation (before Save)
// ---------------------------------------------------------------------
export async function saleWarnings(user: User, sales: Sale[], items: Item[]): Promise<Warning[]> {
  const out: Warning[] = [];
  const qtyByItem = new Map<number, number>();
  for (const s of sales) if (s.item_id) qtyByItem.set(s.item_id, (qtyByItem.get(s.item_id) ?? 0) + (s.quantity ?? 0));
  // Low stock (only once opening stock was set)
  for (const [itemId, qty] of qtyByItem) {
    const it = items.find((i) => i.id === itemId);
    if (it?.stock_set_at && qty > (it.stock_qty ?? 0)) out.push({ key: "warnStock", params: { item: it.name, n: it.stock_qty ?? 0 } });
  }
  for (const s of sales) {
    const it = items.find((i) => i.id === s.item_id);
    const rate = rateOf(s);
    if (!it || rate == null) continue;
    // Unusual rate: under half or over double the usual (set price, else the last 10 sales' average)
    const usual = it.default_sell_price ?? await recentAverageRate(user, it.id);
    if (usual && (rate < usual / 2 || rate > usual * 2)) {
      out.push({ key: "warnPrice", params: { item: it.name, usual: rupees(Math.round(usual)), rate: rupees(Math.round(rate)) } });
    }
    // Below cost (a loss): shown only to owners; staff sales are reported to the owner after Save
    if (isOwner(user) && it.cost_price != null && rate < it.cost_price) {
      out.push({ key: "warnLoss", params: { item: it.name, rate: rupees(round2(rate)), cost: rupees(it.cost_price) } });
    }
  }
  return out;
}

async function recentAverageRate(user: User, itemId: number): Promise<number | null> {
  const { data: rows } = await db(user).from("sales").select("id, unit_price, total, quantity")
    .eq("item_id", itemId).eq("status", "active").order("id", { ascending: false });
  // deno-lint-ignore no-explicit-any
  const rates: number[] = ((rows ?? []) as any[]).slice(0, 10)
    .map((r) => r.unit_price != null ? Number(r.unit_price) : r.quantity ? Number(r.total) / r.quantity : null)
    .filter((x): x is number => x != null);
  return rates.length ? rates.reduce((a: number, b: number) => a + b, 0) / rates.length : null;
}

// ---------------------------------------------------------------------
// Same customer? ("Sharma ji" = "Sharmaji" = "sharma")
// ---------------------------------------------------------------------
const HONORIFICS = /\b(ji|jee|bhai|bhaiya|bhaiyya|sir|sahab|saab|sahib|madam|didi|uncle|aunty|seth|shri|sri|mr|mrs)\b|जी|भाई|साहब|सर/giu;
// The name without honorifics, spaces or punctuation ("Sharma ji" / "Sharmaji" / "sharma" -> "sharma")
export function customerKey(name: string): string {
  return name.toLowerCase().replace(/([a-z])(ji|jee)\b/g, "$1").replace(HONORIFICS, " ").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}
const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

export interface Customer { name: string; due: number }
// Existing customers: names on saved sales and dues, with what they still owe
export async function loadCustomers(user: User): Promise<Customer[]> {
  const [{ data: rec }, { data: sl }] = await Promise.all([
    db(user).from("receivables").select("customer_name, amount, amount_received, status"),
    db(user).from("sales").select("customer_name, status").eq("status", "active"),
  ]);
  const map = new Map<string, Customer>();
  for (const r of rec ?? []) {
    if (!r.customer_name) continue;
    const c = map.get(r.customer_name) ?? { name: r.customer_name, due: 0 };
    if (r.status === "pending" || r.status === "partial") c.due += Number(r.amount) - Number(r.amount_received ?? 0);
    map.set(r.customer_name, c);
  }
  for (const s of sl ?? []) if (s.customer_name && !map.has(s.customer_name)) map.set(s.customer_name, { name: s.customer_name, due: 0 });
  return [...map.values()];
}

// The existing customer a typed name looks like: "exact" (same name, maybe other capitals: use
// the existing spelling silently), "similar" (ask), or none (a new customer)
export function matchCustomer(typed: string, customers: Customer[]): { kind: "exact" | "similar"; customer: Customer } | null {
  const exact = customers.find((c) => sameName(c.name, typed));
  if (exact) return { kind: "exact", customer: exact };
  const k = customerKey(typed);
  if (!k) return null;
  const similar = customers.filter((c) => customerKey(c.name) === k || (soundKey(k).length >= 2 && soundKey(customerKey(c.name)) === soundKey(k)))
    .sort((a, b) => b.due - a.due);
  return similar.length ? { kind: "similar", customer: similar[0] } : null;
}

// ---------------------------------------------------------------------
// Owner setup: "stock: white mug 550, bottle 200" / "rate: bottle 200" / "cost: bottle 120" /
// "naya item: steel bottle 350". Shown back for ✅ Save first (nothing changes before that).
// ---------------------------------------------------------------------
const SETUP_RE = /^\s*(opening\s+stock|stock|rates?|usual\s+rates?|cost|cost\s+price|costs|naya\s+item|new\s+item)\s*[:\-]\s*([\s\S]+)$/iu;
type SetupKind = "stock" | "rate" | "cost" | "item";
export const isSetupMessage = (text: string) => SETUP_RE.test(text);
const kindOf = (w: string): SetupKind => /stock/i.test(w) ? "stock" : /rate/i.test(w) ? "rate" : /cost/i.test(w) ? "cost" : "item";
const EXAMPLE: Record<SetupKind, string> = {
  stock: "stock: white mug 550, bottle 200", rate: "rate: bottle 200, white mug 150", cost: "cost: bottle 120", item: "naya item: steel bottle 350",
};

export async function handleSetup(user: User, lang: Lang, from: string, text: string, items: Item[], waId: string) {
  if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
  const m = text.match(SETUP_RE)!;
  const kind = kindOf(m[1]);
  const body = m[2].trim();
  let setup: Record<string, unknown>;
  let shown: string;
  if (kind === "item") {
    const p = body.match(/^(.+?)(?:\s+(?:₹|rs\.?\s*)?([\d,]+))?\s*$/iu);
    const name = titleCase((p?.[1] ?? "").replace(/[,.;]+$/, ""));
    const price = p?.[2] ? Number(p[2].replace(/,/g, "")) : null;
    if (!name) return await sendText(from, t(lang, "setupProblem", { lines: data(body), names: data(items.map((i) => i.name).join(", ")), ex: data(EXAMPLE.item) }), user);
    if (items.some((i) => sameName(i.name, name))) return await sendText(from, t(lang, "setupItemExists", { name: data(name) }), user);
    setup = { kind, name, category: categoryFor(name, items), price };
    shown = `${name}${price != null ? ` (${rupees(price)})` : ""}`;
  } else {
    const rows: { item_id: number; name: string; value: number }[] = [];
    const bad: string[] = [];
    for (const part of body.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)) {
      const p = part.match(/^(.+?)\s*[:=\-]?\s*(?:₹|rs\.?\s*)?([\d,]+)\s*(?:pcs|pc|piece|nag|rs|rupaye|rupees)?\.?$/iu);
      const item = p ? itemForWords(p[1], items) : null;
      if (!p || !item) { bad.push(`• ${part}`); continue; }
      rows.push({ item_id: item.id, name: item.name, value: Number(p[2].replace(/,/g, "")) });
    }
    if (bad.length || !rows.length) {
      return await sendText(from, t(lang, "setupProblem", { lines: data(bad.join("\n") || body), names: data(items.map((i) => i.name).join(", ")), ex: data(EXAMPLE[kind]) }), user);
    }
    setup = { kind, rows };
    shown = rows.map((r) => `• ${r.name}: ${kind === "stock" ? r.value : rupees(r.value)}`).join("\n");
  }
  const { data: row, error } = await db(user).from("pending_entries")
    .insert({ user_id: user.id, entry_type: "setup", extracted_json: { setup, source_message_id: waId }, status: "awaiting" })
    .select("id").single();
  if (error || !row) return await sendText(from, t(lang, "sorry"), user);
  const ask: MsgKey = kind === "stock" ? "setupStockAsk" : kind === "rate" ? "setupRateAsk" : kind === "cost" ? "setupCostAsk" : "setupItemAsk";
  const msg = t(lang, ask, { list: data(shown) });
  await sendButtons(from, msg, [
    { id: `u:${row.id}:0:save`, title: t(lang, "btnSave") },
    { id: `u:${row.id}:0:cancel`, title: t(lang, "btnCancel") },
  ], user, msg, t(lang, "allCorrect"));
}

export async function handleSetupChoice(user: User, lang: Lang, from: string, rowId: number, action: string) {
  const { data: row } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json")
    .eq("id", rowId).eq("user_id", user.id).maybeSingle();
  if (!row || row.entry_type !== "setup") return await sendText(from, t(lang, "sorry"), user);
  if (row.status !== "awaiting") return await sendText(from, t(lang, row.status === "confirmed" ? "alreadySaved" : "oldButton"), user);
  if (action === "cancel") {
    await db(user).from("pending_entries").update({ status: "expired" }).eq("id", rowId).eq("status", "awaiting");
    return await sendText(from, t(lang, "setupCancelled"), user);
  }
  // Only once: mark confirmed first (a double tap does nothing twice)
  const { data: claimed } = await db(user).from("pending_entries").update({ status: "confirmed" }).eq("id", rowId).eq("status", "awaiting").select("id");
  if (!claimed?.length) return await sendText(from, t(lang, "alreadySaved"), user);
  const setup = row.extracted_json.setup;
  const rows = (setup.rows ?? []) as { item_id: number; name: string; value: number }[];
  let done: string;
  if (setup.kind === "stock") {
    const { error } = await db(user).rpc("set_stock", { p_user_id: user.id, p_items: rows.map((r) => ({ item_id: r.item_id, qty: r.value })), p_source_message_id: row.extracted_json.source_message_id ?? null });
    if (error) { console.error("set_stock failed:", error); return await undoClaim(user, lang, from, rowId); }
    done = rows.map((r) => `• ${r.name}: ${r.value}`).join("\n");
  } else if (setup.kind === "rate" || setup.kind === "cost") {
    for (const r of rows) {
      const { error } = await db(user).from("items").update(setup.kind === "rate" ? { default_sell_price: r.value } : { cost_price: r.value }).eq("id", r.item_id);
      if (error) { console.error("price update failed:", error); return await undoClaim(user, lang, from, rowId); }
    }
    done = rows.map((r) => `• ${r.name}: ${rupees(r.value)}`).join("\n");
  } else {
    const { error } = await db(user).from("items").insert({ name: setup.name, category: setup.category, default_sell_price: setup.price });
    if (error) { console.error("add item failed:", error); return await undoClaim(user, lang, from, rowId); }
    done = `• ${setup.name}${setup.price != null ? ` (${rupees(setup.price)})` : ""}`;
  }
  return await sendText(from, t(lang, "setupDone", { list: data(done) }), user);
}
async function undoClaim(user: User, lang: Lang, from: string, rowId: number) {
  await db(user).from("pending_entries").update({ status: "awaiting" }).eq("id", rowId);
  return await sendText(from, t(lang, "sorry"), user);
}

// A new item's name and category ("steel bottle" -> category of the existing Bottle: "bottle")
export function titleCase(s: string): string {
  return s.trim().replace(/\s+/g, " ").split(" ").map((w) => w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w).join(" ");
}
export function categoryFor(name: string, items: Item[]): string {
  const n = name.toLowerCase();
  const known = [...new Set(items.map((i) => (i.category ?? "").toLowerCase()).filter(Boolean))];
  return known.find((c) => n.split(" ").includes(c)) ?? n.split(" ").at(-1)!;
}

// The owner adds an unknown item from the "… list mein nahi hai" question
export async function addItem(user: User, words: string, items: Item[]): Promise<Item | null> {
  const name = titleCase(words);
  const existing = items.find((i) => sameName(i.name, name));
  if (existing) return existing;
  const { data: row, error } = await db(user).from("items").insert({ name, category: categoryFor(name, items) }).select("id").single();
  if (error || !row) { console.error("add item failed:", error); return null; }
  return { id: row.id, name, category: categoryFor(name, items) };
}

// ---------------------------------------------------------------------
// Correcting / deleting a saved sale
// ---------------------------------------------------------------------
const FIX_RE = /\b(sale|sales|bikri)\b[^\n]{0,40}\b(delete|del|hatao|hata|hatana|mitao|mita|badlo|badal|badalni|galat|edit|change|cancel|wapas)\b|\b(delete|hatao|badlo|galat)\b[^\n]{0,30}\b(sale|bikri)\b|सेल[^\n]{0,30}(हटा|बदल|गलत|डिलीट)/iu;
export const asksToFixSale = (text: string) => FIX_RE.test(text);

// deno-lint-ignore no-explicit-any
type SaleRow = any;
async function allowedSale(user: User, saleId: number): Promise<SaleRow | null> {
  const { data: s } = await db(user).from("sales").select("*").eq("id", saleId).maybeSingle();
  if (!s) return null;
  if (isOwner(user)) return s;
  return s.sold_by_user_id === user.id && s.date === todayIST().date ? s : null; // staff: own sales, same day
}
const rowSale = (s: SaleRow, items: Item[]): Sale => ({
  item_id: s.item_id, item_name: items.find((i) => i.id === s.item_id)?.name ?? "?", quantity: s.quantity,
  unit_price: s.unit_price != null ? Number(s.unit_price) : null, total: Number(s.total), amount_paid: Number(s.amount_paid),
  balance_due: Number(s.balance_due), due_date: s.due_date, sale_date: s.date === todayIST().date ? null : s.date,
  customer_name: s.customer_name, customer_phone: s.customer_phone, channel: s.channel, notes: s.notes,
});

export async function startFix(user: User, lang: Lang, from: string, items: Item[]) {
  let q = db(user).from("sales").select("*").eq("status", "active");
  if (!isOwner(user)) q = q.eq("sold_by_user_id", user.id);
  const { data: rows0 } = await q.order("id", { ascending: false });
  const rows = (rows0 ?? []).filter((s: SaleRow) => isOwner(user) || s.date === todayIST().date).slice(0, 10);
  if (!rows.length) return await sendText(from, t(lang, isOwner(user) ? "fixNone" : "fixNoneStaff"), user);
  const choices = rows.map((s: SaleRow) => {
    const sale = rowSale(s, items);
    return { id: `d:${s.id}:0:pick`, title: data(`${sale.quantity} ${sale.item_name} ${rupees(sale.total ?? 0)}`.slice(0, 24)) };
  });
  const list = data(rows.map((s: SaleRow, i: number) => `${i + 1}. ${shortLine(lang, rowSale(s, items))}`).join("\n"));
  const body = lines(t(lang, "fixPick"), list);
  return await sendList(from, body, t(lang, "menuPick"), choices, user, body);
}

// d:<saleId>:0:pick|delete|force|keep  (edit is handled in conversation.ts: it needs a new entry)
export async function handleFixChoice(user: User, lang: Lang, from: string, saleId: number, action: string, items: Item[]) {
  if (action === "keep") return await sendText(from, t(lang, "fixKept"), user);
  const s = await allowedSale(user, saleId);
  if (!s) return await sendText(from, t(lang, "fixNotAllowed"), user);
  if (s.status !== "active") return await sendText(from, t(lang, "fixAlready"), user);
  const sale = rowSale(s, items);
  if (action === "pick") {
    const body = t(lang, "fixWhat", { line: shortLine(lang, sale) });
    return await sendButtons(from, body, [
      { id: `d:${saleId}:0:delete`, title: t(lang, "btnFixDelete") },
      { id: `d:${saleId}:0:edit`, title: t(lang, "btnFixEdit") },
      { id: `d:${saleId}:0:keep`, title: t(lang, "btnFixKeep") },
    ], user, body, t(lang, "allCorrect"));
  }
  if (action === "delete" || action === "force") {
    const force = action === "force" && isOwner(user);
    const { data: r, error } = await db(user).rpc("delete_sale", { p_sale_id: saleId, p_user_id: user.id, p_force: force, p_as: "deleted" });
    if (error) { console.error("delete_sale failed:", error); return await sendText(from, t(lang, "sorry"), user); }
    if (r?.error) return await sendText(from, t(lang, "fixAlready"), user);
    if (r?.needs_owner) {
      if (!isOwner(user)) return await sendText(from, t(lang, "fixNeedsOwner", { amount: rupees(r.received) }), user);
      const body = t(lang, "fixOwnerConfirm", { amount: rupees(r.received) });
      return await sendButtons(from, body, [
        { id: `d:${saleId}:0:force`, title: t(lang, "btnFixForce") },
        { id: `d:${saleId}:0:keep`, title: t(lang, "btnFixKeep") },
      ], user, body, t(lang, "allCorrect"));
    }
    const it = items.find((i) => i.id === s.item_id);
    const stock = it?.stock_set_at ? t(lang, "stockAfter", { list: t(lang, "stockLeft", { item: it.name, n: r.stock_after }) }) : "";
    return await sendText(from, t(lang, "fixDeleted", { line: shortLine(lang, sale), stock }), user);
  }
  return await sendText(from, t(lang, "sorry"), user);
}

// For "✏️ Badlo" on a saved sale: the sale as a new waiting entry (conversation.ts shows it)
export async function saleForEdit(user: User, saleId: number, items: Item[]): Promise<{ sale: Sale; row: SaleRow } | null> {
  const s = await allowedSale(user, saleId);
  if (!s || s.status !== "active") return null;
  return { sale: rowSale(s, items), row: s };
}
export { saleLine };
