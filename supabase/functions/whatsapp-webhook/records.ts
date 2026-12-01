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
import { itemForWords, type Item, leadSourceIn, matchVariant, round2, type Sale, soundKey, todayIST, type Variant } from "./extract.ts";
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
  // A customer whose source is known already (from an earlier sale): this sale gets the same
  const known = await knownSources(user, state.sales.filter((s) => !s.lead_source && s.customer_name).map((s) => s.customer_name!));
  const payload = state.sales.map((s) => ({
    lead_source: s.lead_source ?? (s.customer_name ? known.get(customerKey(s.customer_name)) ?? null : null),
    item_id: s.item_id, variant_id: s.variant_id, quantity: s.quantity, unit_price: s.unit_price, total: s.total,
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

  // Stock left per variant (the last result for each variant counts)
  const after = new Map<number, { stock: number; set: boolean }>();
  for (const r of res.sales ?? []) after.set(r.variant_id, { stock: r.stock_after, set: r.stock_set });
  const nameOf = (variantId: number) => state.sales.find((x) => x.variant_id === variantId)?.item_name ?? "?";
  const parts: string[] = [];
  for (const [variantId, a] of after) {
    const name = nameOf(variantId);
    parts.push(!a.set ? t(lang, "stockNotSet", { item: name })
      : a.stock < 0 ? t(lang, "stockNegative", { item: name, n: a.stock, owner: isOwner(user) ? 1 : 0 })
      : t(lang, "stockLeft", { item: name, n: a.stock }));
  }
  const stock = parts.length ? t(lang, "stockAfter", { list: parts.join(", ") }) : "";

  // Staff sales: tell the owner(s) about stock below zero and sales below cost
  if (!isOwner(user)) {
    const alerts: { key: MsgKey; params: Record<string, string | number> }[] = [];
    for (const [variantId, a] of after) {
      if (a.set && a.stock < 0) alerts.push({ key: "ownerAlertNegative", params: { item: nameOf(variantId), n: a.stock, who: user.name, line: "" } });
    }
    for (const s of state.sales) {
      const cost = variantOf(items, s)?.cost_price;
      const rate = rateOf(s);
      if (cost != null && rate != null && rate < cost) {
        alerts.push({ key: "ownerAlertLoss", params: { item: s.item_name ?? "?", cost: rupees(cost), who: user.name, line: "" } });
      }
    }
    if (alerts.length) await tellOwners(user, (ol) => lines(...alerts.map((a) => t(ol, a.key, { ...a.params, line: state.sales.map((s) => shortLine(ol, s)).join("; ") }))));
  }
  return { status: "ok", stock };
}

// The latest known lead source per customer (by name key: Sharma ji = Sharmaji)
async function knownSources(user: User, names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!names.length) return out;
  const { data: rows } = await db(user).from("sales").select("id, customer_name, lead_source, status").eq("status", "active").order("id", { ascending: false });
  const want = new Set(names.map(customerKey));
  for (const r of rows ?? []) {
    const k = customerKey(r.customer_name ?? "");
    if (r.lead_source && want.has(k) && !out.has(k)) out.set(k, r.lead_source);
  }
  return out;
}

// Owner: "Shivam ka source IndiaMART" -> that customer's sales get that source (and new ones too)
const SOURCE_SET_RE = /^\s*(.+?)\s+(?:ka|ki|ke|का|की|के)\s+(?:source|lead source|सोर्स)\s*(?:hai|है|:|=|-)?\s*(.+?)\s*(?:hai|है)?\s*$/iu;
export const isSourceSetting = (text: string) => SOURCE_SET_RE.test(text);
export async function setCustomerSource(user: User, lang: Lang, from: string, text: string) {
  if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
  const m = text.match(SOURCE_SET_RE)!;
  const source = leadSourceIn(m[2], null) ?? (/^(other|any|baaki|अन्य)$/i.test(m[2].trim()) ? "other" : null);
  if (!source) return await sendText(from, t(lang, "sourceUnknown", { list: data(SOURCE_LABELS.join(", ")) }), user);
  const cands = customerCandidates(m[1], await loadCustomers(user));
  if (!cands.length) return await sendText(from, t(lang, "sourceNoSales", { name: data(m[1].trim()) }), user);
  if (cands.length > 1) {
    // "Kaunse Shivam?": never set it on two customers at once
    const body = t(lang, "q_which_customer", { typed: data(m[1].trim()) });
    return await sendCustomerChoice(user, from, body, cands, (c) => `o:0:0:${source}:${c.name}`);
  }
  return await applySource(user, lang, from, cands[0].name, source);
}
// Set the source on every sale of exactly this customer (same name key)
export async function applySource(user: User, lang: Lang, from: string, name: string, source: string) {
  if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
  const key = customerKey(name);
  const { data: rows } = await db(user).from("sales").select("id, customer_name, status").eq("status", "active");
  const ids = (rows ?? []).filter((r: { customer_name: string | null }) => r.customer_name && customerKey(r.customer_name) === key).map((r: { id: number }) => r.id);
  if (!ids.length) return await sendText(from, t(lang, "sourceNoSales", { name: data(name) }), user);
  const { error } = await db(user).from("sales").update({ lead_source: source }).in("id", ids);
  if (error) { console.error("lead source update failed:", error); return await sendText(from, t(lang, "sorry"), user); }
  return await sendText(from, t(lang, "sourceSet", { name: data(name), n: ids.length, source: data(sourceLabel(source)) }), user);
}
// "Kaunse Shivam?": one button per customer (name + what they owe), a list if more than 3
export async function sendCustomerChoice(user: User, from: string, body: Localized, cands: Customer[], idOf: (c: Customer) => string) {
  const lang = (user as { language?: Lang }).language ?? "hinglish";
  const label = (c: Customer) => `${c.name}${c.due > 0 ? ` ${rupees(c.due)}` : ""}`;
  const fallback = lines(body, data(cands.map((c, i) => `${i + 1}. ${label(c)}`).join("\n")));
  const choices = cands.slice(0, 10).map((c) => ({ id: idOf(c).slice(0, 200), title: data(label(c).slice(0, cands.length <= 3 ? 20 : 24)) }));
  if (choices.length <= 3) return await sendButtons(from, body, choices, user, fallback, t(lang, "allCorrect"));
  return await sendList(from, body, t(lang, "menuPick"), choices, user, fallback);
}
export const SOURCE_LABELS = ["IndiaMART", "JustDial", "BNI", "IEA", "Walk-in", "Google", "Referral", "Repeat", "Other"];
export const sourceLabel = (k: string | null) => k ? SOURCE_LABELS[["indiamart", "justdial", "bni", "iea", "walkin", "google", "referral", "repeat", "other"].indexOf(k)] ?? k : "Not set";

// Send a message to every active owner of the business (except the sender), in their language
async function tellOwners(user: User, text: (lang: Lang) => Localized) {
  const { data: owners } = await db(user).from("users").select("id, business_id, phone, language").eq("role", "owner").eq("active", true);
  for (const o of owners ?? []) {
    if (o.id === user.id) continue;
    await sendText(o.phone, text((o.language ?? "hinglish") as Lang), { id: o.id, business_id: o.business_id });
  }
}

const variantOf = (items: Item[], s: Sale): Variant | undefined =>
  items.find((i) => i.id === s.item_id)?.variants?.find((v) => v.id === s.variant_id);

// ---------------------------------------------------------------------
// Warnings on the confirmation (before Save)
// ---------------------------------------------------------------------
export async function saleWarnings(user: User, sales: Sale[], items: Item[]): Promise<Warning[]> {
  const out: Warning[] = [];
  // More sold than in stock (only once the variant's count was set). Information only: never asked.
  const qtyByVariant = new Map<number, number>();
  for (const s of sales) if (s.variant_id) qtyByVariant.set(s.variant_id, (qtyByVariant.get(s.variant_id) ?? 0) + (s.quantity ?? 0));
  for (const [variantId, qty] of qtyByVariant) {
    const s = sales.find((x) => x.variant_id === variantId)!;
    const v = variantOf(items, s);
    if (v?.stock_set_at && qty > v.stock_qty) out.push({ key: "warnStock", params: { item: s.item_name ?? "?", n: v.stock_qty } });
  }
  for (const s of sales) {
    const v = variantOf(items, s);
    const rate = rateOf(s);
    if (!v || rate == null) continue;
    // Unusual rate: under half or over double the average of this variant's last 10 sales
    // (only once it has at least 5; prices vary, no fixed "usual rate")
    const usual = await recentAverageRate(user, v.id);
    if (usual && (rate < usual / 2 || rate > usual * 2)) {
      out.push({ key: "warnPrice", params: { item: s.item_name ?? "?", usual: rupees(Math.round(usual)), rate: rupees(Math.round(rate)) } });
    }
    // Below the variant's cost (a loss): owners only; staff sales are reported to the owner after Save
    if (isOwner(user) && v.cost_price != null && rate < v.cost_price) {
      out.push({ key: "warnLoss", params: { item: s.item_name ?? "?", rate: rupees(round2(rate)), cost: rupees(v.cost_price) } });
    }
  }
  return out;
}

const MIN_SALES_FOR_PRICE_WARNING = 5;
async function recentAverageRate(user: User, variantId: number): Promise<number | null> {
  const { data: rows } = await db(user).from("sales").select("id, unit_price, total, quantity")
    .eq("variant_id", variantId).eq("status", "active").order("id", { ascending: false });
  // deno-lint-ignore no-explicit-any
  const rates: number[] = ((rows ?? []) as any[]).slice(0, 10)
    .map((r) => r.unit_price != null ? Number(r.unit_price) : r.quantity ? Number(r.total) / r.quantity : null)
    .filter((x): x is number => x != null);
  if (rates.length < MIN_SALES_FOR_PRICE_WARNING) return null;
  return rates.reduce((a: number, b: number) => a + b, 0) / rates.length;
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

// A CUSTOMER = one name key (Sharma ji / Sharmaji / शर्मा जी share the key "sharma").
// Two people the user said are different ALWAYS have different keys: a "Naya customer" whose name
// clashes gets a distinguishing name first ("Shivam Aminabad", or "Shivam (2)").
export interface Customer { name: string; key: string; due: number; names: string[] }
// Existing customers: names on saved sales and dues, grouped by key, with what they still owe
export async function loadCustomers(user: User): Promise<Customer[]> {
  const [{ data: rec }, { data: sl }] = await Promise.all([
    db(user).from("receivables").select("customer_name, amount, amount_received, status"),
    db(user).from("sales").select("customer_name, status").eq("status", "active"),
  ]);
  const map = new Map<string, Customer>();
  const add = (name: string) => {
    const key = customerKey(name) || name.toLowerCase();
    const c = map.get(key) ?? { name, key, due: 0, names: [] };
    if (!c.names.includes(name)) c.names.push(name);
    map.set(key, c);
    return c;
  };
  for (const s of sl ?? []) if (s.customer_name) add(s.customer_name);
  for (const r of rec ?? []) {
    if (!r.customer_name) continue;
    const c = add(r.customer_name);
    if (r.status === "pending" || r.status === "partial") c.due += Number(r.amount) - Number(r.amount_received ?? 0);
  }
  return [...map.values()];
}

// Could the typed name mean this customer? Same key, same sound, or one name starts with the
// other ("Shivam" -> "Shivam bhaiya", "Shivam (2)", "Shivam Aminabad"). Used to ASK, never to merge.
export function couldBe(typed: string, key: string): boolean {
  const k = customerKey(typed);
  if (!k || !key) return false;
  if (k === key) return true;
  const sk = soundKey(k), so = soundKey(key);
  if (sk.length >= 2 && (sk === so || (sk.length >= 3 && so.startsWith(sk)) || (so.length >= 3 && sk.startsWith(so)))) return true;
  return k.length >= 3 && key.length >= 3 && (key.startsWith(k) || k.startsWith(key));
}
export const customerCandidates = (typed: string, customers: Customer[]) =>
  customers.filter((c) => couldBe(typed, c.key)).sort((a, b) => b.due - a.due);

// The existing customer a typed name means:
//   "exact": the only possible customer, and the same name (maybe other capitals): used silently
//   "similar": the only possible customer, written differently ("Sharmaji"): ask "same?"
//   "several": more than one customer could be meant: ask "Kaunse Shivam?" (even on an exact match)
export function matchCustomer(typed: string, customers: Customer[]):
  { kind: "exact" | "similar"; customer: Customer } | { kind: "several"; options: Customer[] } | null {
  const cands = customerCandidates(typed, customers);
  if (!cands.length) return null;
  if (cands.length > 1) return { kind: "several", options: cands };
  const c = cands[0];
  const same = c.names.find((n) => sameName(n, typed));
  return same ? { kind: "exact", customer: { ...c, name: same } } : { kind: "similar", customer: c };
}

// A new customer whose name has the same key as an existing customer ("Shivam" / "Shivam bhai" vs
// "Shivam bhaiya") needs a distinguishing name: customers are kept apart by their key
export function nameClashes(name: string, customers: Customer[]): boolean {
  const k = customerKey(name);
  return !!k && customers.some((c) => c.key === k);
}
// "Shivam (2)", "Shivam (3)"...: the first one not used yet
export function freeCustomerName(base: string, customers: Customer[]): string {
  const b = base.trim().replace(/\s*\(\d+\)\s*$/, "");
  for (let n = 2; ; n++) {
    const name = `${b} (${n})`;
    if (!customers.some((c) => c.key === customerKey(name))) return name;
  }
}

// ---------------------------------------------------------------------
// Owner setup (shown back for ✅ Save first; nothing changes before that):
//   stock: white mug 600, bottle 500ml 285      (sets the count; also any later correction)
//   cost: white mug 38, bottle 500ml 95         (owner-only)
//   naya item: pen                               (new item, with its "General" variant)
//   naam: magic cup = magic mug                  (another name for an item)
//   variant: bottle 200ml, 300ml, 500ml          (new variants; their count + cost asked ONCE)
// ---------------------------------------------------------------------
const SETUP_RE = /^\s*(opening\s+stock|stock|cost|cost\s+price|costs|naya\s+item|new\s+item|naam|name|alias|variants?)\s*[:\-]\s*([\s\S]+)$/iu;
type SetupKind = "stock" | "cost" | "item" | "alias" | "variant";
export const isSetupMessage = (text: string) => SETUP_RE.test(text);
const kindOf = (w: string): SetupKind => /stock/i.test(w) ? "stock" : /cost/i.test(w) ? "cost" : /item/i.test(w) ? "item" : /variant/i.test(w) ? "variant" : "alias";
const EXAMPLE: Record<SetupKind, string> = {
  stock: "stock: white mug 600, bottle 500ml 285", cost: "cost: white mug 38, bottle 500ml 95", item: "naya item: pen",
  alias: "naam: magic cup = magic mug", variant: "variant: bottle 200ml, 300ml, 500ml",
};
const activeVariants = (i: Item) => (i.variants ?? []).filter((v) => v.active !== false);
const variantLabel = (i: Item, v: Variant) => activeVariants(i).length > 1 ? `${i.name} ${v.name}` : i.name;

// "bottle 500ml" -> Bottle + its 500ml variant; "pen" -> Pen + its only variant.
// prev: the item of the previous part, for "stock: bottle 200ml 50, 300ml 80".
function itemAndVariant(words: string, items: Item[], prev: Item | null): { item: Item; variant: Variant } | { problem: string } {
  const tokens = words.trim().split(/\s+/);
  let problem: string | null = null;
  // Shortest item name first ("bottle" + "200ml"), then longer ("white mug" + nothing)
  for (let n = 1; n <= tokens.length; n++) {
    const item = itemForWords(tokens.slice(0, n).join(" "), items);
    if (!item) continue;
    const rest = tokens.slice(n).join(" ");
    const vs = activeVariants(item);
    if (!rest) {
      if (vs.length === 1) return { item, variant: vs[0] };
      problem ??= `${item.name}: ${vs.map((v) => v.name).join(", ")}`;
      continue;
    }
    const v = matchVariant([rest], vs) ?? (/^(general|mixed|mix)$/i.test(rest) ? vs.find((x) => x.is_general) ?? null : null);
    if (v) return { item, variant: v };
    problem ??= `${item.name} "${rest}": ${vs.map((x) => x.name).join(", ")}`;
  }
  if (prev) {
    const v = matchVariant([words], activeVariants(prev));
    if (v) return { item: prev, variant: v };
  }
  return { problem: problem ?? words };
}

export async function handleSetup(user: User, lang: Lang, from: string, text: string, items: Item[], waId: string) {
  if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
  const m = text.match(SETUP_RE)!;
  const kind = kindOf(m[1]);
  const body = m[2].trim();
  const problem = (lines0: string) => sendText(from, t(lang, "setupProblem", { lines: data(lines0), names: data(items.map((i) => i.name).join(", ")), ex: data(EXAMPLE[kind]) }), user);
  let setup: Record<string, unknown>;
  let msg: Localized;

  if (kind === "item") {
    const name = titleCase(body.replace(/[\d₹,.;]+/g, " ").trim());
    if (!name) return await problem(body);
    if (items.some((i) => sameName(i.name, name) || (i.aliases ?? []).some((a) => sameName(a, name)))) return await sendText(from, t(lang, "setupItemExists", { name: data(name) }), user);
    setup = { kind, name, category: categoryFor(name, items) };
    msg = t(lang, "setupItemAsk", { list: data(`• ${name}`) });
  } else if (kind === "alias") {
    const p = body.split(/\s*(?:=|ko|matlab|means)\s*/iu);
    const item = p.length === 2 ? itemForWords(p[1], items) : null;
    const alias = (p[0] ?? "").trim().toLowerCase();
    if (!item || !alias) return await problem(body);
    setup = { kind, item_id: item.id, alias };
    msg = t(lang, "setupAliasAsk", { alias: data(alias), item: data(item.name) });
  } else if (kind === "variant") {
    // "bottle 200ml, 300ml, 500ml": the item first, then the variant names
    const parts = body.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
    let item: Item | null = null, firstName = "";
    const tokens = (parts[0] ?? "").split(/\s+/);
    for (let n = tokens.length - 1; n >= 1 && !item; n--) {
      item = itemForWords(tokens.slice(0, n).join(" "), items);
      if (item) firstName = tokens.slice(n).join(" ");
    }
    if (!item) return await problem(body);
    const names = [firstName, ...parts.slice(1)].map((x) => x.trim()).filter(Boolean);
    const existing = activeVariants(item).map((v) => v.name.toLowerCase());
    const fresh = [...new Set(names)].filter((x) => !existing.includes(x.toLowerCase()));
    if (!fresh.length) return await sendText(from, t(lang, "setupItemExists", { name: data(`${item.name} ${names.join(", ")}`) }), user);
    setup = { kind, item_id: item.id, item_name: item.name, names: fresh };
    msg = t(lang, "setupVariantAsk", { item: data(item.name), list: data(fresh.map((x) => `• ${x}`).join("\n")) });
  } else {
    const rows: { variant_id: number; item_id: number; name: string; value: number }[] = [];
    const bad: string[] = [];
    let prev: Item | null = null;
    for (const part of body.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)) {
      const p = part.match(/^(.+?)\s*[:=\-]?\s*(?:₹|rs\.?\s*)?([\d,]+)\s*(?:pcs|pc|piece|nag|rs|rupaye|rupees)?\.?$/iu);
      const found: { item: Item; variant: Variant } | { problem: string } = p ? itemAndVariant(p[1], items, prev) : { problem: part };
      if ("problem" in found) { bad.push(`• ${found.problem}`); continue; }
      prev = found.item;
      rows.push({ variant_id: found.variant.id, item_id: found.item.id, name: variantLabel(found.item, found.variant), value: Number(p![2].replace(/,/g, "")) });
    }
    if (bad.length || !rows.length) return await problem(bad.join("\n") || body);
    // Stock for NEW variants of an item whose General still holds stock: never count it twice.
    // Suggest General = old General - what went into the new variants (at least 0); the owner confirms.
    let general: Record<string, unknown> | null = null;
    if (kind === "stock") {
      for (const itemId of new Set(rows.map((r) => r.item_id))) {
        const item = items.find((i) => i.id === itemId)!;
        const g = activeVariants(item).find((v) => v.is_general);
        const newRows = rows.filter((r) => r.item_id === itemId && r.variant_id !== g?.id &&
          !activeVariants(item).find((v) => v.id === r.variant_id)?.stock_set_at);
        if (g && g.stock_qty > 0 && newRows.length && !rows.some((r) => r.variant_id === g.id)) {
          const moved = newRows.reduce((a, r) => a + r.value, 0);
          general = { variant_id: g.id, item_id: itemId, item: item.name, old: g.stock_qty, moved, left: Math.max(g.stock_qty - moved, 0) };
          break; // one item at a time
        }
      }
    }
    setup = { kind, rows, general };
    const list = data(rows.map((r) => `• ${r.name}: ${kind === "stock" ? r.value : rupees(r.value)}`).join("\n"));
    msg = t(lang, kind === "stock" ? "setupStockAsk" : "setupCostAsk", { list });
    if (general) msg = lines(msg, t(lang, "setupGeneralSplit", general as Record<string, string | number>));
  }
  const { data: row, error } = await db(user).from("pending_entries")
    .insert({ user_id: user.id, entry_type: "setup", extracted_json: { setup, source_message_id: waId }, status: "awaiting" })
    .select("id").single();
  if (error || !row) return await sendText(from, t(lang, "sorry"), user);
  const general = (setup as { general?: unknown }).general;
  await sendButtons(from, msg, general ? [
    { id: `u:${row.id}:0:save`, title: t(lang, "btnGeneralOk") },
    { id: `u:${row.id}:0:general`, title: t(lang, "btnGeneralOther") },
    { id: `u:${row.id}:0:cancel`, title: t(lang, "btnCancel") },
  ] : [
    { id: `u:${row.id}:0:save`, title: t(lang, "btnSave") },
    { id: `u:${row.id}:0:cancel`, title: t(lang, "btnCancel") },
  ], user, msg, t(lang, "allCorrect"));
}

// u:<row>:0:save|general|cancel
export async function handleSetupChoice(user: User, lang: Lang, from: string, rowId: number, action: string) {
  const { data: row } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json")
    .eq("id", rowId).eq("user_id", user.id).maybeSingle();
  if (!row || row.entry_type !== "setup") return await sendText(from, t(lang, "sorry"), user);
  if (row.status !== "awaiting") return await sendText(from, t(lang, row.status === "confirmed" ? "alreadySaved" : "oldButton"), user);
  if (action === "cancel") {
    await db(user).from("pending_entries").update({ status: "expired" }).eq("id", rowId).eq("status", "awaiting");
    return await sendText(from, t(lang, "setupCancelled"), user);
  }
  const setup = row.extracted_json.setup;
  // "General mein kitne?": the next typed number is General's count (see handleGeneralCount)
  if (action === "general" && setup.general) {
    await db(user).from("pending_entries").update({ extracted_json: { ...row.extracted_json, waiting_general_count: true } }).eq("id", rowId);
    return await sendText(from, t(lang, "askGeneralCount", { item: data(setup.general.item) }), user);
  }
  return await applySetup(user, lang, from, rowId, row.extracted_json, setup.general ? setup.general.left : null);
}

// The owner's typed number after "General mein kitne?" (only while such a setup waits)
export async function handleGeneralCount(user: User, lang: Lang, from: string, num: number): Promise<boolean> {
  const { data: rows } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json")
    .eq("user_id", user.id).eq("status", "awaiting").eq("entry_type", "setup");
  // deno-lint-ignore no-explicit-any
  const row = ((rows ?? []) as any[]).filter((r) => r.extracted_json?.waiting_general_count).sort((a, b) => b.id - a.id)[0];
  if (!row) return false;
  await applySetup(user, lang, from, row.id, row.extracted_json, Math.max(0, Math.round(num)));
  return true;
}

// deno-lint-ignore no-explicit-any
async function applySetup(user: User, lang: Lang, from: string, rowId: number, json: any, generalCount: number | null) {
  const setup = json.setup;
  // Only once: mark confirmed first (a double tap does nothing twice)
  const { data: claimed } = await db(user).from("pending_entries").update({ status: "confirmed" }).eq("id", rowId).eq("status", "awaiting").select("id");
  if (!claimed?.length) return await sendText(from, t(lang, "alreadySaved"), user);
  const rows = (setup.rows ?? []) as { variant_id: number; item_id: number; name: string; value: number }[];
  let done: string;
  if (setup.kind === "stock") {
    const counts = rows.map((r) => ({ variant_id: r.variant_id, qty: r.value }));
    if (setup.general && generalCount != null) counts.push({ variant_id: setup.general.variant_id, qty: generalCount });
    const { error } = await db(user).rpc("set_stock", { p_user_id: user.id, p_items: counts, p_source_message_id: json.source_message_id ?? null });
    if (error) { console.error("set_stock failed:", error); return await undoClaim(user, lang, from, rowId); }
    done = rows.map((r) => `• ${r.name}: ${r.value}`).join("\n") + (setup.general && generalCount != null ? `\n• ${setup.general.item} General: ${generalCount}` : "");
  } else if (setup.kind === "cost") {
    for (const r of rows) {
      const { error } = await db(user).from("variants").update({ cost_price: r.value }).eq("id", r.variant_id);
      if (error) { console.error("cost update failed:", error); return await undoClaim(user, lang, from, rowId); }
    }
    done = rows.map((r) => `• ${r.name}: ${rupees(r.value)}`).join("\n");
  } else if (setup.kind === "alias") {
    const { data: it } = await db(user).from("items").select("id, aliases").eq("id", setup.item_id).maybeSingle();
    const aliases = [...new Set([...(it?.aliases ?? []), setup.alias])];
    const { error } = await db(user).from("items").update({ aliases }).eq("id", setup.item_id);
    if (error) { console.error("alias update failed:", error); return await undoClaim(user, lang, from, rowId); }
    done = `• "${setup.alias}" = ${it ? "✓" : ""}`;
  } else if (setup.kind === "variant") {
    for (const name of setup.names as string[]) {
      const { error } = await db(user).from("variants").insert({ item_id: setup.item_id, name, is_general: false });
      if (error) { console.error("add variant failed:", error); return await undoClaim(user, lang, from, rowId); }
    }
    const names = setup.names as string[];
    const item = String(setup.item_name).toLowerCase();
    await sendText(from, t(lang, "setupDone", { list: data(names.map((x) => `• ${setup.item_name} ${x}`).join("\n")) }), user);
    // The ONE time the bot asks about stock: the new variants' current count (and cost)
    return await sendText(from, t(lang, "setupVariantNext", {
      stock: data(`stock: ${item} ${names.map((x, i) => `${x} ${i === 0 ? "50" : "…"}`).join(", ")}`),
      cost: data(`cost: ${item} ${names.map((x, i) => `${x} ${i === 0 ? "60" : "…"}`).join(", ")}`),
    }), user);
  } else {
    const added = await addItem(user, setup.name, []);
    if (!added) return await undoClaim(user, lang, from, rowId);
    done = `• ${setup.name}`;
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
  // Every item has its "General" variant (its stock and cost live there)
  const { data: v, error: vErr } = await db(user).from("variants").insert({ item_id: row.id, name: "General", is_general: true }).select("id").single();
  if (vErr || !v) { console.error("add General variant failed:", vErr); return null; }
  const general: Variant = { id: v.id, item_id: row.id, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true };
  return { id: row.id, name, category: categoryFor(name, items), variants: [general] };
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
const rowSale = (s: SaleRow, items: Item[]): Sale => {
  const item = items.find((i) => i.id === s.item_id);
  const v = item?.variants?.find((x) => x.id === s.variant_id);
  return {
  item_id: s.item_id, item_name: item && v ? variantLabel(item, v) : item?.name ?? "?", variant_id: s.variant_id, quantity: s.quantity,
  unit_price: s.unit_price != null ? Number(s.unit_price) : null, total: Number(s.total), amount_paid: Number(s.amount_paid),
  balance_due: Number(s.balance_due), due_date: s.due_date, sale_date: s.date === todayIST().date ? null : s.date,
  customer_name: s.customer_name, customer_phone: s.customer_phone, channel: s.channel, notes: s.notes,
  };
};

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
    const v = items.find((i) => i.id === s.item_id)?.variants?.find((x) => x.id === s.variant_id);
    const stock = v?.stock_set_at ? t(lang, "stockAfter", { list: t(lang, "stockLeft", { item: sale.item_name ?? "?", n: r.stock_after }) }) : "";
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

// ---------------------------------------------------------------------
// Delete / correct in plain words: which SAVED sale(s) does the message mean?
// Only what the message says is used (a quantity / amount must be a number the person said).
// Owner: recent sales of the business; staff: their own sales from today.
// ---------------------------------------------------------------------
export interface TargetWords {
  customer_words: string | null; item_words: string | null; variant_words: string | null;
  quantity: number | null; amount: number | null;
}
export async function findSales(user: User, target: TargetWords, said: Set<number>, items: Item[]): Promise<{ rows: SaleRow[]; anyCriteria: boolean }> {
  let q = db(user).from("sales").select("*").eq("status", "active");
  if (!isOwner(user)) q = q.eq("sold_by_user_id", user.id);
  const { data: rows0 } = await q.order("id", { ascending: false });
  let rows: SaleRow[] = (rows0 ?? []).filter((s: SaleRow) => isOwner(user) || s.date === todayIST().date).slice(0, 300);
  const qty = target.quantity != null && said.has(target.quantity) ? target.quantity : null;
  const amount = target.amount != null && said.has(target.amount) ? target.amount : null;
  const item = target.item_words ? itemForWords(target.item_words, items) : null;
  const variant = item && target.variant_words ? matchVariant([target.variant_words], item.variants ?? []) : null;
  const ck = target.customer_words ? customerKey(target.customer_words) : "";
  const anyCriteria = !!(ck || item || qty != null || amount != null);
  // Every customer the name could mean ("Shivam": Shivam bhaiya AND Shivam (2)): with sales of more
  // than one customer, the person picks the sale from a list that shows each customer's name
  if (ck) rows = rows.filter((s) => s.customer_name && couldBe(target.customer_words!, customerKey(s.customer_name)));
  if (item) rows = rows.filter((s) => s.item_id === item.id);
  if (variant) rows = rows.filter((s) => s.variant_id === variant.id);
  // The numbers may be the NEW values in a correction ("5 bottle the, 4 nahi"): if they match
  // nothing, search by customer / item alone (a delete still asks "Yeh sale hatani hai?" first)
  let exact = rows;
  if (qty != null) exact = exact.filter((s) => s.quantity === qty);
  if (amount != null) exact = exact.filter((s) => [s.total, s.balance_due, s.amount_paid, s.unit_price].some((v) => v != null && Number(v) === amount));
  if (exact.length || !(ck || item)) rows = exact;
  return { rows: rows.slice(0, 10), anyCriteria };
}

// One match: "Yeh sale hatani hai? …" [🗑 Delete] [Nahi]
export async function askDeleteSale(user: User, lang: Lang, from: string, row: SaleRow, items: Item[]) {
  const body = t(lang, "fixConfirmDelete", { line: shortLine(lang, rowSale(row, items)) });
  return await sendButtons(from, body, [
    { id: `d:${row.id}:0:delete`, title: t(lang, "btnFixDelete") },
    { id: `d:${row.id}:0:keep`, title: t(lang, "btnNo") },
  ], user, body, t(lang, "allCorrect"));
}
// Several matches (or none): a list to choose from
// fix: the correction already in the message ("rate 35 tha"), carried in the button so it is applied
// right after the sale is chosen (bug 1 Dec: it was lost and the Delete/Badlo menu was shown)
export async function listSales(user: User, lang: Lang, from: string, rows: SaleRow[], items: Item[], key: MsgKey, fix = "") {
  const choices = rows.map((s) => {
    const sale = rowSale(s, items);
    const action = fix && `d:${s.id}:0:fix:${fix}`.length <= 256 ? `fix:${fix}` : "pick";
    return { id: `d:${s.id}:0:${action}`, title: data(`${sale.quantity} ${sale.item_name} ${rupees(sale.total ?? 0)}`.slice(0, 24)) };
  });
  const list = data(rows.map((s, i) => `${i + 1}. ${shortLine(lang, rowSale(s, items))}`).join("\n"));
  const body = lines(t(lang, key), list);
  return await sendList(from, body, t(lang, "menuPick"), choices, user, body);
}
export { rowSale };

// ---------------------------------------------------------------------
// "kitne bottle bache?": stock per variant (stock is not secret; cost/profit are never shown here)
// ---------------------------------------------------------------------
export function stockAnswer(lang: Lang, items: Item[], itemWords: string | null): Localized {
  const item = itemWords ? itemForWords(itemWords, items) : null;
  const show = item ? [item] : items;
  const lineFor = (i: Item) => {
    const vs = activeVariants(i);
    const set = vs.filter((v) => v.stock_set_at);
    if (!set.length) return `• ${i.name}: ${t(lang, "stockNotSetShort")}`;
    if (vs.length === 1) return `• ${i.name}: ${vs[0].stock_qty}`;
    const parts = vs.filter((v) => v.stock_set_at || v.stock_qty !== 0).map((v) => `${v.is_general ? "General" : v.name} ${v.stock_qty}`);
    return `• ${i.name}: ${parts.join(", ")} (${t(lang, "stockTotal")} ${vs.reduce((a, v) => a + v.stock_qty, 0)})`;
  };
  return t(lang, "stockAnswer", { list: data(show.map(lineFor).join("\n")) });
}
