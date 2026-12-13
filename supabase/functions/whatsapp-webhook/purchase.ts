// =====================================================================
// purchase.ts (Step 1): stock received, from a supplier bill PHOTO or text
// ("100 bottle aaye 8000 ka bill").
//
//  1. Each bill line is matched to an item IN CODE (name, other names, sound).
//     Unsure (only the AI thinks so) -> asked. Unknown -> asked BEFORE creating any
//     new item (owner only), or put into another item, or left out.
//     Several variants and none named -> "Kaunsi Bottle?".
//  2. Then ONE summary: "📦 Stock aaya (Sharma Traders, 28 Nov): +100 Bottle (₹80) ..."
//     [✅ Save] [❌ Cancel]. Nothing changes before Save.
//  3. Save = one database transaction (receive_stock): purchase + lines, stock up,
//     and (owner only) the cost price updated from the bill.
// Only numbers written in the message are used. Staff never see or change costs.
//
// 2026-12-13: every line of the bill counts, not only the goods:
//  - each line is a stock item, a charge (courier, transport, freight, packing, loading), a tax
//    (CGST/SGST/IGST), a discount or a round-off (billLine() checks the words IN CODE too)
//  - charges become expenses linked to the bill ("🚚 Courier ₹400 → kharcha")
//  - GST: businesses.gst_registered (asked once): yes = cost before GST, no = cost includes GST
//  - owed to the supplier = the full bill total; the summary shows
//    "Items ₹14,000 + Courier ₹400 = ₹14,400 ✓" (a warning only if it still doesn't add up)
//  - supplier = whoever ISSUED the bill (header/logo), never the "M/s" / "Billed to" buyer or our own
//    name; unclear -> "Yeh bill kis supplier ka hai?"
//  - a new cost very different from the old one (₹100 -> ₹45) is pointed out: [Purana cost rakho]
// Buttons: g:<row>:<line>:item:<itemId> | pick | new | skip | var:<variantId> | save | cancel
//          | gst:yes | gst:no | nosupplier | keepcost
//          | u:item | u:charge | u:tax | u:discount | u:ignore   (a line the bot couldn't sort; owner's answer remembered)
//          | mm:charge | mm:discount | mm:sum                    (lines ≠ bill total: never guessed, asked)
// =====================================================================

import { maybeNudge } from "./insights.ts";
import { forBusiness, setGstRegistered } from "./tenant.ts";
import { type Choice, sendButtons, sendList, sendText } from "./whatsapp.ts";
import { type BillInfo, type Item, matchItem, matchVariant, numbersIn, photoBillFor, type RawEntry, resolveSaleDate, round2, todayIST } from "./extract.ts";
import { data, type Lang, lines, type Localized, rupees, shortDate, t } from "./messages.ts";
import { addItem, titleCase } from "./records.ts";
import { lineWords, loadLineMemory, logSignal, rememberAlias, rememberLine } from "./learning.ts";
import type { User } from "./conversation.ts";

const db = (u: User) => forBusiness(u.business_id);
const isOwner = (u: User) => u.role === "owner";

interface Line {
  words: string; variant_words: string | null; quantity: number; unit_cost: number | null;
  item_id: number | null; variant_id: number | null;
  status: "ok" | "guess" | "unknown" | "variant" | "skip";
  guess_item_id?: number;
}
interface Charge { words: string; label: string; amount: number; category: string }
interface Tax { name: string; amount: number; rate?: number | null }
// A bill line that is not clearly goods, a charge, a tax, a discount or a round-off: the user is asked
interface Unknown { words: string; amount: number | null; quantity: number | null; unit: number | null; done?: boolean }
interface PurchaseState {
  purchase: true; lines: Line[]; supplier_name: string | null; bill_total: number | null; bill_date: string | null;
  source_message_id: string; dropped: string[];
  // 2026-12-13 (older waiting rows have none of these: treated as empty)
  charges?: Charge[]; taxes?: Tax[]; discount?: number | null; round_off?: number | null;
  gst?: boolean | null;          // GST registered? (from the business, or the owner's answer)
  supplier_ask?: boolean;        // waiting for "Yeh bill kis supplier ka hai?"
  keep_cost?: boolean;           // the owner tapped "Purana cost rakho" (big cost changes stay as they were)
  unknowns?: Unknown[];          // lines to ask about ("Hamali 200": Item / Kharcha / Tax / Discount / Ignore)
  mismatch_ok?: boolean;         // lines ≠ bill total and the owner said what the difference is
  original?: string;             // the message as sent / read (learning signals)
  reading?: unknown;             // what the AI understood (learning signals, regression tests)
}

// ---------- What kind of bill line is it? (in code, whatever the AI said) ----------
export type LineKind = "item" | "charge" | "tax" | "discount" | "round_off";
const CHARGE_RE = /\b(courier|curier|currier|transport|transportation|freight|frieght|cartage|packing|packaging|loading|unloading|delivery|shipping|postage|forwarding|hamali|bhada|bhaada|kiraya|bilty)\b|कूरियर|ट्रांसपोर्ट|भाड़ा|पैकिंग/iu;
const TAX_RE = /^\s*(c\.?\s*gst|s\.?\s*gst|i\.?\s*gst|u\.?\s*gst|gst|tax|total tax|vat|cess)\b|जीएसटी/iu;
const DISCOUNT_RE = /\b(discount|disc|less|chhoot|chhut|chut)\b|छूट/iu;
const ROUND_RE = /round\s*-?\s*(off|ing|ed)|\br\/o\b/iu;
export function billLine(words: string): LineKind {
  if (ROUND_RE.test(words)) return "round_off";
  if (TAX_RE.test(words)) return "tax";
  if (DISCOUNT_RE.test(words)) return "discount";
  if (CHARGE_RE.test(words)) return "charge";
  return "item";
}
// The expense category and a short label for a charge ("Courier Charge" -> courier_transport, "Courier")
export function chargeOf(words: string): { category: string; label: string } {
  const m = words.match(CHARGE_RE);
  if (!m) return { category: "other", label: words.trim().slice(0, 24) }; // "Labour", "Hamali charges" taught by the owner
  const w = (m[1] ?? m[0]).toLowerCase();
  const packing = /packing|packaging|पैकिंग/u.test(w);
  const label = /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w;
  return { category: packing ? "packing" : "courier_transport", label };
}

// ---------- The supplier: whoever ISSUED the bill, never the buyer ----------
const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const BUYER_LABEL = /^\s*(m\s*\/\s*s\.?|messrs\.?|billed?\s*to|bill\s*to|buyer'?s?|party|shipped\s*to|ship\s*to|consignee|customer|sold\s*to|to)\b\s*[:.\-]?/i;
/** true if this name is the BUYER on the bill (after "M/s", "Billed to", "Party"...) or our own business */
export function isBuyerName(name: string, text: string, ownName: string): boolean {
  const n = norm(name);
  if (!n) return true;
  const own = norm(ownName);
  if (own && (n === own || n.includes(own) || own.includes(n))) return true;
  const rows = text.split(/\n/);
  for (let i = 0; i < rows.length; i++) {
    if (!norm(rows[i]).includes(n)) continue;
    if (BUYER_LABEL.test(rows[i])) return true;                                 // "M/s Surya Art"
    if (i > 0 && BUYER_LABEL.test(rows[i - 1]) && norm(rows[i - 1].replace(BUYER_LABEL, "")) === "") return true; // "Billed to :" then the name
  }
  return false;
}
export function pickSupplier(candidates: (string | null | undefined)[], text: string, ownName: string): string | null {
  for (const c of candidates) if (c && c.trim() && !isBuyerName(c, text, ownName)) return c.trim();
  return null;
}

// ---------- Money on the bill ----------
const sumOf = (xs: number[]) => round2(xs.reduce((a, b) => a + b, 0));
function money(s: PurchaseState) {
  const ok = s.lines.filter((l) => l.status === "ok" || l.status === "guess" || l.status === "unknown" || l.status === "variant");
  const items = sumOf(ok.filter((l) => l.unit_cost != null).map((l) => l.quantity * (l.unit_cost ?? 0)));
  const allPriced = ok.length > 0 && ok.every((l) => l.unit_cost != null);
  const charges = sumOf((s.charges ?? []).map((c) => c.amount));
  const tax = sumOf((s.taxes ?? []).map((x) => x.amount));
  const discount = s.discount ?? 0, roundOff = s.round_off ?? 0;
  const computed = round2(items + charges + tax - discount + roundOff);
  return { items, allPriced, charges, tax, discount, roundOff, computed };
}
/** What we owe the supplier: the bill total as written, else what the lines add up to */
export function owedOf(s: PurchaseState): number | null {
  const m = money(s);
  return s.bill_total ?? (m.allPriced && m.computed > 0 ? m.computed : null);
}
/** An item's cost: before GST if the business claims input credit, else with its share of the GST */
export function costOf(s: PurchaseState, l: Line): number | null {
  if (l.unit_cost == null) return null;
  const m = money(s);
  if (s.gst !== false || m.tax <= 0 || m.items <= 0) return l.unit_cost;
  return round2(l.unit_cost * (m.items + m.tax) / m.items);
}
// "₹100 -> ₹45": more than 1.5x or less than 2/3 of the old cost
const bigChange = (oldCost: number, newCost: number) => oldCost > 0 && (newCost > oldCost * 1.5 || newCost < oldCost / 1.5);
interface Row { id: number; status: string; entry_type: string; extracted_json: PurchaseState; created_at?: string }

// ---------- Start: from the understood message ----------
export async function startPurchase(user: User, lang: Lang, from: string, text: string, waId: string,
  entries: RawEntry[], bill: BillInfo, items: Item[], prefix: Localized | "" = "") {
  const said = numbersIn(text);
  const stated = (n: number | null | undefined) => (n != null && said.has(n) ? n : null); // only numbers written
  const memory = await loadLineMemory(user.business_id); // what the owner taught ("hamali" = kharcha)
  const unknowns: Unknown[] = [];
  const lines0: Line[] = [];
  const dropped: string[] = [];
  const charges: Charge[] = [];
  const taxes: (Tax & { rate: number | null })[] = [];
  let discount: number | null = stated(bill.discount);
  let roundOff: number | null = bill.round_off != null && (said.has(bill.round_off) || said.has(-bill.round_off)) ? bill.round_off : null;
  const addCharge = (words: string, amount: number | null) => {
    if (amount == null || amount <= 0) { dropped.push(words); return; }
    if (charges.some((c) => c.amount === amount && chargeOf(c.words).category === chargeOf(words).category)) return; // listed twice
    charges.push({ words, amount, ...chargeOf(words) });
  };
  const addTax = (name: string, amount: number | null, rate: number | null) => {
    if (amount == null && rate == null) return;
    taxes.push({ name: name.trim().toUpperCase(), amount: amount ?? 0, rate });
  };
  // What the OWNER taught for these words wins; else the code's sorting; else the AI's
  const remembered = (words: string, amount: number | null, qty: number | null, unit: number | null, e: RawEntry | null): boolean => {
    const m = memory.get(lineWords(words));
    if (!m) return false;
    if (m.kind === "ignore") { dropped.push(words); return true; }
    if (m.kind === "charge") { if (amount != null && amount > 0) charges.push({ words, amount, ...chargeOf(words), ...(m.category ? { category: m.category } : {}) }); else dropped.push(words); return true; }
    if (m.kind === "tax") { addTax(words, amount, null); return true; }
    if (m.kind === "discount") { discount = round2((discount ?? 0) + (amount ?? 0)); return true; }
    if (m.kind === "round_off") { roundOff = amount; return true; }
    // item: as a goods line (the taught item if one was picked)
    const q = qty ?? 1;
    const base: Line = { words, variant_words: e?.variant_words ?? null, quantity: q, unit_cost: unit ?? (amount != null ? round2(amount / q) : null), item_id: null, variant_id: null, status: "ok" };
    lines0.push(m.item_id && items.some((x) => x.id === m.item_id) ? withVariant({ ...base, item_id: m.item_id }, items) : resolve(base, e, items));
    return true;
  };
  // The AI's sorting first: charges, taxes, lines it couldn't sort
  for (const c of bill.charges ?? []) { const a = stated(c.amount); if (!remembered(String(c.words ?? ""), a, null, null, null)) addCharge(String(c.words ?? "Charge"), a); }
  for (const x of bill.taxes ?? []) addTax(String(x.name ?? "GST"), stated(x.amount), stated(x.rate_percent));
  for (const o of bill.other_lines ?? []) {
    const a = stated(o.amount);
    if (!o.words || remembered(o.words, a, null, null, null)) continue;
    const k = billLine(o.words); // known words ("Hamali", "R/O"...) need no question
    if (k === "charge") addCharge(o.words, a);
    else if (k === "tax") addTax(o.words, a, null);
    else if (k === "discount") discount ??= a;
    else if (k === "round_off") roundOff ??= a;
    else unknowns.push({ words: o.words, amount: a, quantity: null, unit: null });
  }
  for (const e of entries) {
    if (!e.item_words) continue;
    const qty = stated(e.quantity);
    const lineTotal = stated(e.total);
    const unit = stated(e.unit_price) ?? (lineTotal != null && qty ? round2(lineTotal / qty) : null);
    const amount = lineTotal ?? (unit != null ? round2(unit * (qty ?? 1)) : null);
    if (remembered(e.item_words, amount, qty, unit, e)) continue;
    // A goods line by the AI that is really a charge / tax / discount / round-off: moved, never stock
    const kind = billLine(e.item_words);
    if (kind === "charge") { addCharge(e.item_words, amount); continue; }
    if (kind === "tax") { if (!taxes.some((x) => x.amount === amount)) addTax(e.item_words, amount, null); continue; }
    if (kind === "discount") { discount ??= amount; continue; }
    if (kind === "round_off") { roundOff ??= amount; continue; }
    // No quantity but an amount ("Hamali 200"): not clearly goods: asked (never guessed)
    if ((!qty || qty <= 0) && amount != null && amount > 0) { unknowns.push({ words: e.item_words, amount, quantity: null, unit }); continue; }
    if (!qty || qty <= 0) { dropped.push(e.item_words); continue; }
    lines0.push(resolve({ words: e.item_words, variant_words: e.variant_words ?? null, quantity: qty, unit_cost: unit, item_id: null, variant_id: null, status: "ok" }, e, items));
  }
  if (!lines0.length && !unknowns.length) return await sendText(from, lines(prefix || ("" as Localized), t(lang, "purchaseNothing")), user);
  const billTotal = stated(bill.bill_total);
  // A tax with only its rate written ("CGST 2.5%"): its amount from the goods lines
  const itemsSum = round2(lines0.reduce((a, l) => a + (l.unit_cost != null ? l.quantity * l.unit_cost : 0), 0));
  for (const x of taxes) if (!x.amount && x.rate && itemsSum > 0) x.amount = round2(itemsSum * x.rate / 100);
  // "Total Tax" listed next to its parts: counted once
  let taxList = taxes.filter((x) => x.amount > 0);
  if (taxList.length > 1) {
    // (only a "GST" / "Total Tax" line can be the sum: CGST and SGST are usually EQUAL, never drop one of them)
    const partName = /^(c|s|i|u)\.?\s*gst/i;
    const whole = taxList.find((x) => !partName.test(x.name) && Math.abs(x.amount - sumOf(taxList.filter((y) => y !== x).map((y) => y.amount))) <= 1);
    if (whole) taxList = taxList.filter((x) => x !== whole);
  }
  // One line without its own cost: the rest of the bill total is that line's amount ("100 bottle aaye 8000 ka bill")
  if (lines0.length === 1 && lines0[0].unit_cost == null && billTotal != null) {
    const rest = billTotal - sumOf(charges.map((c) => c.amount)) - sumOf(taxList.map((x) => x.amount)) + (discount ?? 0) - (roundOff ?? 0);
    lines0[0].unit_cost = round2((rest > 0 ? rest : billTotal) / lines0[0].quantity);
  }
  const billDate = bill.bill_day ? resolveSaleDate({ sale_day: bill.bill_day, sale_month: bill.bill_month } as RawEntry, todayIST().date).sale_date ?? null : null;
  // The supplier: the photo reader's header name, then the AI's; never the buyer / our own name
  const photo = photoBillFor(waId);
  const ownName = user.biz?.name ?? "";
  const supplier = pickSupplier([photo?.supplier, bill.supplier_name], text, ownName);
  const rejected = [photo?.supplier, bill.supplier_name].some((c) => c && c.trim()) && !supplier;
  const state: PurchaseState = {
    purchase: true, lines: lines0, supplier_name: supplier, bill_total: billTotal, bill_date: billDate,
    source_message_id: waId, dropped,
    charges, taxes: taxList.map(({ name, amount, rate }) => ({ name, amount, rate })), discount: discount && discount > 0 ? discount : null,
    round_off: roundOff || null, gst: user.biz?.gst_registered ?? null,
    ...(!supplier && (!!photo || rejected) ? { supplier_ask: true } : {}), // (false = "Naam nahi pata" tapped)
    unknowns, original: text.slice(0, 4000), reading: { bill, entries },
  };
  const { data: row, error } = await db(user).from("pending_entries")
    .insert({ user_id: user.id, entry_type: "purchase", extracted_json: state, status: "awaiting" }).select("id").single();
  if (error || !row) return await sendText(from, t(lang, "sorry"), user);
  if (unknowns.length) await logSignal(user, "unknown_line", { entry_type: "purchase", message_id: waId, original: text, reading: state.reading, pending_entry_id: row.id, details: { lines: unknowns.map((u) => u.words) } });
  if (prefix) await sendText(from, prefix, user);
  return await nextStep(user, lang, from, row.id, state, items);
}

// Match one line: sure (code), a guess (only the AI), unknown; then its variant
function resolve(l: Line, e: RawEntry | null, items: Item[]): Line {
  const m = matchItem({ item_words: l.words, item_candidates: e?.item_candidates ?? [] } as unknown as RawEntry, items);
  if (m.item) return withVariant({ ...l, item_id: m.item.id }, items);
  if (m.guess) return { ...l, status: "guess", guess_item_id: m.guess.id };
  return { ...l, status: "unknown" };
}
function withVariant(l: Line, items: Item[]): Line {
  const vs = (items.find((i) => i.id === l.item_id)?.variants ?? []).filter((v) => v.active !== false);
  if (vs.length === 1) return { ...l, variant_id: vs[0].id, status: "ok" };
  const v = matchVariant([l.variant_words, l.words], vs);
  return v ? { ...l, variant_id: v.id, status: "ok" } : { ...l, variant_id: null, status: "variant" };
}

// ---------- Ask about the first undecided line, or show the summary ----------
async function nextStep(user: User, lang: Lang, from: string, rowId: number, s: PurchaseState, items: Item[]) {
  await db(user).from("pending_entries").update({ extracted_json: s }).eq("id", rowId);
  const g = (line: number, v: string) => `g:${rowId}:${line}:${v}`;
  // A line the bot couldn't sort: Item / Kharcha / Tax / Discount / Ignore (asked once; the owner's answer is remembered)
  const ui = (s.unknowns ?? []).findIndex((u) => !u.done);
  if (ui >= 0) {
    const u = s.unknowns![ui];
    const line = data(`"${u.words}"${u.amount != null && isOwner(user) ? ` ${rupees(u.amount)}` : ""}`); // amounts: owners only
    const body = t(lang, "billLineAsk", { line });
    return await sendList(from, body, t(lang, "menuLineKind"), [
      { id: g(ui, "u:item"), title: t(lang, "lineItem") },
      { id: g(ui, "u:charge"), title: t(lang, "lineCharge") },
      { id: g(ui, "u:tax"), title: t(lang, "lineTax") },
      { id: g(ui, "u:discount"), title: t(lang, "lineDiscount") },
      { id: g(ui, "u:ignore"), title: t(lang, "lineIgnore") },
    ], user, body);
  }
  const i = s.lines.findIndex((l) => l.status !== "ok" && l.status !== "skip");
  if (i >= 0) {
    const l = s.lines[i];
    const head = data(`+${l.quantity} "${l.words}"`);
    if (l.status === "guess") {
      const guess = items.find((x) => x.id === l.guess_item_id)!;
      const body = t(lang, "purchaseGuess", { line: head, item: data(guess.name) });
      return await sendButtons(from, body, [
        { id: g(i, `item:${guess.id}`), title: t(lang, "btnSameCustomer", { name: data(guess.name.slice(0, 14)) }) },
        { id: g(i, "pick"), title: t(lang, "btnOtherItem") },
        { id: g(i, "skip"), title: t(lang, "btnSkipLine") },
      ], user, body, t(lang, "allCorrect"));
    }
    if (l.status === "unknown") {
      const body = t(lang, "purchaseUnknown", { line: head, words: data(l.words), owner: isOwner(user) ? 1 : 0 });
      const choices: Choice[] = [
        ...(isOwner(user) ? [{ id: g(i, "new"), title: t(lang, "btnNewItemShort") }] : []),
        { id: g(i, "pick"), title: t(lang, "btnOtherItem") },
        { id: g(i, "skip"), title: t(lang, "btnSkipLine") },
      ];
      return await sendButtons(from, body, choices, user, body, t(lang, "allCorrect"));
    }
    // variant
    const item = items.find((x) => x.id === l.item_id)!;
    const vs = (item.variants ?? []).filter((v) => v.active !== false).sort((a, b) => Number(a.is_general) - Number(b.is_general));
    const body = t(lang, "q_variant", { item: data(`${l.quantity} ${item.name}`) });
    const choices = vs.slice(0, 10).map((v) => ({ id: g(i, `var:${v.id}`), title: v.is_general ? t(lang, "variantGeneral") : data(v.name.slice(0, 24)) }));
    return choices.length <= 3
      ? await sendButtons(from, body, choices.map((c) => ({ ...c, title: data(c.title.slice(0, 20)) })), user, body, t(lang, "allCorrect"))
      : await sendList(from, body, t(lang, "menuVariants"), choices, user, body);
  }
  // Everything decided: ONE summary for Save
  const ok = s.lines.filter((l) => l.status === "ok");
  if (!ok.length) {
    await db(user).from("pending_entries").update({ status: "expired" }).eq("id", rowId).eq("status", "awaiting");
    return await sendText(from, t(lang, "purchaseNothing"), user);
  }
  // "Yeh bill kis supplier ka hai?" (typed answer: handleSupplierReply)
  if (s.supplier_ask) {
    const body = t(lang, "billSupplierAsk");
    return await sendButtons(from, body, [{ id: g(0, "nosupplier"), title: t(lang, "btnNoSupplier") }], user, body, t(lang, "allCorrect"));
  }
  // GST on the bill and the owner hasn't said yet whether the business claims input credit: asked once
  const m = money(s);
  if (m.tax > 0 && s.gst == null && isOwner(user)) {
    const body = t(lang, "gstAsk", { tax: rupees(m.tax) });
    return await sendButtons(from, body, [
      { id: g(0, "gst:yes"), title: t(lang, "btnGstYes") },
      { id: g(0, "gst:no"), title: t(lang, "btnGstNo") },
    ], user, body, t(lang, "allCorrect"));
  }
  // Universal check: items + charges + GST - discount ± round-off = bill total (±₹1). If not: asked, never guessed.
  const diff = m.allPriced && s.bill_total != null ? round2(s.bill_total - m.computed) : 0;
  if (Math.abs(diff) > 1 && !s.mismatch_ok) {
    if (!(s as { mismatch_logged?: boolean }).mismatch_logged) {
      (s as { mismatch_logged?: boolean }).mismatch_logged = true;
      await db(user).from("pending_entries").update({ extracted_json: s }).eq("id", rowId);
      await logSignal(user, "total_mismatch", { entry_type: "purchase", message_id: s.source_message_id, original: s.original, reading: s.reading, pending_entry_id: rowId,
        details: { lines_sum: m.computed, bill_total: s.bill_total, diff } });
    }
    if (isOwner(user)) {
      const body = t(lang, "billMismatchAsk", { sum: rupees(m.computed), total: rupees(s.bill_total!), diff: rupees(Math.abs(diff)) });
      return await sendButtons(from, body, [
        diff > 0 ? { id: g(0, "mm:charge"), title: t(lang, "btnDiffCharge") } : { id: g(0, "mm:discount"), title: t(lang, "btnDiffDiscount") },
        { id: g(0, "mm:sum"), title: t(lang, "btnSumRight", { sum: rupees(m.computed) }) },
        { id: g(0, "cancel"), title: t(lang, "btnCancel") },
      ], user, body, t(lang, "allCorrect"));
    }
  }
  const body = summary(user, lang, s, items);
  const big = isOwner(user) && !s.keep_cost && bigChanges(s, items).length > 0;
  return await sendButtons(from, body, [
    { id: g(0, "save"), title: t(lang, "btnSave") },
    ...(big ? [{ id: g(0, "keepcost"), title: t(lang, "btnKeepOldCost") }] : []),
    { id: g(0, "cancel"), title: t(lang, "btnCancel") },
  ], user, body, t(lang, "allCorrect"));
}

// Lines whose new cost is very different from the old one (₹100 -> ₹45)
function bigChanges(s: PurchaseState, items: Item[]): Line[] {
  return s.lines.filter((l) => {
    if (l.status !== "ok") return false;
    const old = items.find((x) => x.id === l.item_id)?.variants?.find((x) => x.id === l.variant_id)?.cost_price;
    const now = costOf(s, l);
    return old != null && now != null && bigChange(Number(old), now);
  });
}

/** A typed answer to "Yeh bill kis supplier ka hai?". Returns true when handled. */
export async function handleSupplierReply(user: User, lang: Lang, from: string, text: string, loadItems: () => Promise<Item[] | null>): Promise<boolean> {
  const name = text.trim();
  if (!name || name.length > 60 || /\d{4,}/.test(name)) return false; // not a name: handled as a normal message
  const { data: rows } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json, created_at")
    .eq("user_id", user.id).eq("status", "awaiting").eq("entry_type", "purchase").order("id", { ascending: false }).limit(1);
  const row = (rows?.[0] ?? null) as Row | null;
  if (!row?.extracted_json?.supplier_ask) return false;
  if (Date.now() - new Date(row.created_at ?? 0).getTime() > 24 * 60 * 60 * 1000) return false;
  const s = row.extracted_json;
  s.supplier_name = name.replace(/^(supplier|party|naam)\s*[:\-]?\s*/i, "").trim() || name;
  s.supplier_ask = false;
  await nextStep(user, lang, from, row.id, s, await loadItems() ?? []);
  return true;
}

function nameOf(items: Item[], l: Line): string {
  const item = items.find((x) => x.id === l.item_id);
  const vs = (item?.variants ?? []).filter((v) => v.active !== false);
  const v = vs.find((x) => x.id === l.variant_id);
  return item ? (vs.length > 1 && v ? `${item.name} ${v.name}` : item.name) : l.words;
}
// "📦 Stock aaya (Sharma Traders, 28 Nov): +100 Bottle (₹80) …" (costs only for owners)
export function summary(user: User, lang: Lang, s: PurchaseState, items: Item[]): Localized {
  const owner = isOwner(user);
  const big = new Set(bigChanges(s, items));
  const rows = s.lines.filter((l) => l.status === "ok").map((l) => {
    const v = items.find((x) => x.id === l.item_id)?.variants?.find((x) => x.id === l.variant_id);
    let line = `+${l.quantity} ${nameOf(items, l)}`;
    const cost = costOf(s, l);
    if (owner && cost != null) {
      line += ` (${rupees(cost)})`;
      if (v?.cost_price != null && Number(v.cost_price) !== cost) {
        const p = { old: rupees(Number(v.cost_price)), new: rupees(cost) };
        line += ` ${big.has(l) ? (s.keep_cost ? t(lang, "costKept", p) : t(lang, "costBigChange", p)) : t(lang, "costChange", p)}`;
      }
    }
    return line;
  });
  const m = money(s);
  const head = [s.supplier_name, s.bill_date ? shortDate(lang, s.bill_date) : null].filter(Boolean).join(", ");
  const extra: string[] = [];
  // Charges -> expenses (everyone can see expenses)
  for (const c of s.charges ?? []) extra.push(t(lang, "billChargeLine", { label: data(c.label), amount: rupees(c.amount) }));
  if (owner) {
    const hasExtras = m.charges > 0 || m.tax > 0 || m.discount > 0 || m.roundOff !== 0;
    const total = owedOf(s);
    const adds = total != null && m.allPriced && Math.abs(m.computed - total) <= 1;
    if (hasExtras && m.allPriced && total != null) {
      // "Items ₹14,000 + Courier ₹400 = ₹14,400 ✓"
      const parts = [`${t(lang, "billItems")} ${rupees(m.items)}`];
      for (const c of s.charges ?? []) parts.push(`+ ${c.label} ${rupees(c.amount)}`);
      if (m.tax > 0) parts.push(`+ GST ${rupees(m.tax)}`);
      if (m.discount > 0) parts.push(`− ${t(lang, "billDiscount")} ${rupees(m.discount)}`);
      if (m.roundOff !== 0) parts.push(`${m.roundOff > 0 ? "+" : "−"} ${t(lang, "billRoundOff")} ${rupees(Math.abs(m.roundOff))}`);
      extra.push(`${parts.join(" ")} = ${rupees(total)}${adds ? " ✓" : ""}`);
    } else if (s.bill_total != null) {
      extra.push(t(lang, "purchaseTotal", { total: rupees(s.bill_total) }) + (adds ? " ✓" : ""));
    }
    if (m.tax > 0) extra.push(t(lang, s.gst === false ? "billGstInCost" : "billGstCredit", { tax: rupees(m.tax) }));
    if (s.bill_total != null && m.allPriced && !adds) extra.push(t(lang, "purchaseTotalMismatch", { sum: rupees(m.computed), total: rupees(s.bill_total) }));
    if (big.size && !s.keep_cost) extra.push(t(lang, "costBigAsk"));
  }
  if (!s.supplier_name && s.supplier_ask === false && owner) extra.push(t(lang, "billNoSupplier"));
  const skipped = s.lines.filter((l) => l.status === "skip").map((l) => l.words);
  if (skipped.length || s.dropped.length) extra.push(t(lang, "purchaseSkipped", { list: data([...skipped, ...s.dropped].join(", ")) }));
  return t(lang, "purchaseAsk", { head: data(head ? ` (${head})` : ""), list: data(rows.join("\n")), extra: data(extra.join("\n")) });
}

// ---------- Buttons ----------
export async function handlePurchaseChoice(user: User, lang: Lang, from: string, rowId: number, lineIdx: number, value: string, items: Item[]) {
  const { data: row } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json, created_at")
    .eq("id", rowId).eq("user_id", user.id).maybeSingle() as { data: Row | null };
  if (!row || row.entry_type !== "purchase") return await sendText(from, t(lang, "sorry"), user);
  if (row.status !== "awaiting") return await sendText(from, t(lang, row.status === "confirmed" ? "alreadySaved" : "oldButton"), user);
  const s = row.extracted_json;
  if (value === "cancel") {
    await db(user).from("pending_entries").update({ status: "expired" }).eq("id", rowId).eq("status", "awaiting");
    await logSignal(user, "cancel", { entry_type: "purchase", message_id: s.source_message_id, original: s.original, reading: s.reading, pending_entry_id: rowId });
    return await sendText(from, t(lang, "setupCancelled"), user);
  }
  // A line the bot couldn't sort, answered
  if (value.startsWith("u:")) {
    const u = s.unknowns?.[lineIdx];
    if (!u || u.done) return await nextStep(user, lang, from, rowId, s, items);
    const kind = value.slice(2) as "item" | "charge" | "tax" | "discount" | "ignore";
    u.done = true;
    if (kind === "item") {
      const q = u.quantity ?? 1;
      s.lines.push(resolve({ words: u.words, variant_words: null, quantity: q, unit_cost: u.unit ?? (u.amount != null ? round2(u.amount / q) : null), item_id: null, variant_id: null, status: "ok" }, null, items));
    } else if (kind === "charge") {
      if (u.amount != null && u.amount > 0) (s.charges ??= []).push({ words: u.words, amount: u.amount, ...chargeOf(u.words) });
    } else if (kind === "tax") {
      if (u.amount != null && u.amount > 0) (s.taxes ??= []).push({ name: u.words.toUpperCase().slice(0, 20), amount: u.amount });
    } else if (kind === "discount") {
      if (u.amount != null && u.amount > 0) s.discount = round2((s.discount ?? 0) + u.amount);
    } else s.dropped.push(u.words);
    // The owner's answer is remembered for this business (an item: once the item is chosen)
    if (isOwner(user) && kind !== "item") await rememberLine(user, u.words, { kind, item_id: null, category: kind === "charge" ? chargeOf(u.words).category : null });
    return await nextStep(user, lang, from, rowId, s, items);
  }
  // Lines ≠ bill total: what is the difference?
  if (value === "mm:charge" || value === "mm:discount" || value === "mm:sum") {
    if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
    const m = money(s);
    const diff = s.bill_total != null ? round2(s.bill_total - m.computed) : 0;
    if (value === "mm:charge" && diff > 0) (s.charges ??= []).push({ words: t(lang, "billDiffWords"), label: t(lang, "billDiffLabel"), amount: diff, category: "other" });
    if (value === "mm:discount" && diff < 0) s.discount = round2((s.discount ?? 0) - diff);
    if (value === "mm:sum") s.bill_total = m.computed; // the total was read wrong: what the lines add up to is owed
    s.mismatch_ok = true;
    return await nextStep(user, lang, from, rowId, s, items);
  }
  if (value === "save") return await savePurchase(user, lang, from, row, items);
  if (value === "nosupplier") { s.supplier_ask = false; return await nextStep(user, lang, from, rowId, s, items); }
  if (value === "gst:yes" || value === "gst:no") {
    if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
    s.gst = value === "gst:yes";
    await setGstRegistered(user.business_id, s.gst);
    if (user.biz) user.biz.gst_registered = s.gst;
    await sendText(from, t(lang, s.gst ? "gstSavedYes" : "gstSavedNo"), user);
    return await nextStep(user, lang, from, rowId, s, items);
  }
  if (value === "keepcost") {
    if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
    s.keep_cost = true;
    return await nextStep(user, lang, from, rowId, s, items);
  }
  const l = s.lines[lineIdx];
  if (!l) return await sendText(from, t(lang, "sorry"), user);
  if (value === "skip") l.status = "skip"; // (a one-off choice: not remembered)
  else if (value === "pick") {
    const body = t(lang, "purchasePickItem", { words: data(l.words) });
    const choices = items.slice(0, 10).map((it) => ({ id: `g:${rowId}:${lineIdx}:item:${it.id}`, title: data(it.name.slice(0, 24)) }));
    return await sendList(from, body, t(lang, "menuItems"), choices, user, body);
  } else if (value === "new") {
    if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
    const added = await addItem(user, titleCase(l.words), items);
    if (!added) return await sendText(from, t(lang, "sorry"), user);
    items = [...items.filter((x) => x.id !== added.id), added];
    s.lines[lineIdx] = withVariant({ ...l, item_id: added.id }, items);
    await rememberLine(user, l.words, { kind: "item", item_id: added.id, category: null });
    await sendText(from, t(lang, "newItemAdded", { name: data(added.name) }), user);
  } else if (value.startsWith("item:")) {
    const itemId = Number(value.slice(5));
    // "Metal pen" put under Pen by the owner: remembered (next bill matches by itself)
    if (isOwner(user) && (l.status === "unknown" || l.status === "guess")) {
      await rememberAlias(user, itemId, l.words);
      await rememberLine(user, l.words, { kind: "item", item_id: itemId, category: null });
    }
    s.lines[lineIdx] = withVariant({ ...l, item_id: itemId }, items);
  } else if (value.startsWith("var:")) {
    s.lines[lineIdx] = { ...l, variant_id: Number(value.slice(4)), status: "ok" };
  }
  return await nextStep(user, lang, from, rowId, s, items);
}

async function savePurchase(user: User, lang: Lang, from: string, row: Row, items: Item[]) {
  const s = row.extracted_json;
  const ok = s.lines.filter((l) => l.status === "ok" && l.item_id && l.variant_id);
  if (ok.length !== s.lines.filter((l) => l.status !== "skip").length) return await nextStep(user, lang, from, row.id, s, items);
  if (s.supplier_ask) return await nextStep(user, lang, from, row.id, s, items);
  const keep = new Set(s.keep_cost ? bigChanges(s, items) : []);
  const m = money(s);
  const { data: res, error } = await db(user).rpc("receive_stock", {
    p_pending_id: row.id, p_user_id: user.id,
    p_purchase: {
      supplier_name: s.supplier_name, bill_date: s.bill_date, source_message_id: s.source_message_id,
      total: owedOf(s), // what we owe the supplier: the FULL bill (items + charges + GST - discount ± round-off)
      update_costs: isOwner(user), // only the owner's bills change cost prices
      lines: ok.map((l) => ({ item_id: l.item_id, variant_id: l.variant_id, quantity: l.quantity, unit_cost: costOf(s, l), keep_cost: keep.has(l) })),
      charges: (s.charges ?? []).map((c) => ({ amount: c.amount, category: c.category, notes: c.words })),
      breakdown: {
        items: m.items, charges: (s.charges ?? []).map((c) => ({ words: c.words, amount: c.amount, category: c.category })),
        taxes: s.taxes ?? [], tax: m.tax, gst_input_credit: m.tax > 0 ? s.gst !== false : null,
        discount: m.discount || null, round_off: m.roundOff || null, bill_total: s.bill_total,
      },
    },
  });
  if (error) { console.error("receive_stock failed:", error); return await sendText(from, t(lang, "pendingSaveFailed"), user); }
  if (!res) return await sendText(from, t(lang, "alreadySaved"), user);
  const after = new Map<number, number>();
  for (const r of res.lines ?? []) after.set(r.variant_id, r.stock_after);
  const list = [
    ...ok.map((l) => `+${l.quantity} ${nameOf(items, l)} → ${after.get(l.variant_id!)}`),
    ...(s.charges ?? []).map((c) => t(lang, "billChargeSaved", { label: data(c.label), amount: rupees(c.amount) })),
  ].join("\n");
  await sendText(from, t(lang, "purchaseSaved", { list: data(list) }), user);
  await maybeNudge(user, lang, from);
  return;
}

export const isPurchaseRow = (r: { entry_type?: string }) => r.entry_type === "purchase";
