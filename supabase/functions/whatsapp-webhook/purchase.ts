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
// Buttons: g:<row>:<line>:item:<itemId> | pick | new | skip | var:<variantId> | save | cancel
// =====================================================================

import { maybeNudge } from "./insights.ts";
import { forBusiness } from "./tenant.ts";
import { type Choice, sendButtons, sendList, sendText } from "./whatsapp.ts";
import { type BillInfo, type Item, matchItem, matchVariant, numbersIn, type RawEntry, resolveSaleDate, round2, todayIST } from "./extract.ts";
import { data, type Lang, lines, type Localized, rupees, shortDate, t } from "./messages.ts";
import { addItem, titleCase } from "./records.ts";
import type { User } from "./conversation.ts";

const db = (u: User) => forBusiness(u.business_id);
const isOwner = (u: User) => u.role === "owner";

interface Line {
  words: string; variant_words: string | null; quantity: number; unit_cost: number | null;
  item_id: number | null; variant_id: number | null;
  status: "ok" | "guess" | "unknown" | "variant" | "skip";
  guess_item_id?: number;
}
interface PurchaseState {
  purchase: true; lines: Line[]; supplier_name: string | null; bill_total: number | null; bill_date: string | null;
  source_message_id: string; dropped: string[];
}
interface Row { id: number; status: string; entry_type: string; extracted_json: PurchaseState; created_at?: string }

// ---------- Start: from the understood message ----------
export async function startPurchase(user: User, lang: Lang, from: string, text: string, waId: string,
  entries: RawEntry[], bill: BillInfo, items: Item[], prefix: Localized | "" = "") {
  const said = numbersIn(text);
  const stated = (n: number | null | undefined) => (n != null && said.has(n) ? n : null); // only numbers written
  const lines0: Line[] = [];
  const dropped: string[] = [];
  for (const e of entries) {
    if (!e.item_words) continue;
    const qty = stated(e.quantity);
    if (!qty || qty <= 0) { dropped.push(e.item_words); continue; }
    const lineTotal = stated(e.total);
    const unit = stated(e.unit_price) ?? (lineTotal != null ? round2(lineTotal / qty) : null);
    lines0.push(resolve({ words: e.item_words, variant_words: e.variant_words ?? null, quantity: qty, unit_cost: unit, item_id: null, variant_id: null, status: "ok" }, e, items));
  }
  if (!lines0.length) return await sendText(from, lines(prefix || ("" as Localized), t(lang, "purchaseNothing")), user);
  // One line without its own cost: the bill total is that line's amount ("100 bottle aaye 8000 ka bill")
  const billTotal = stated(bill.bill_total);
  if (lines0.length === 1 && lines0[0].unit_cost == null && billTotal != null) lines0[0].unit_cost = round2(billTotal / lines0[0].quantity);
  const billDate = bill.bill_day ? resolveSaleDate({ sale_day: bill.bill_day, sale_month: bill.bill_month } as RawEntry, todayIST().date).sale_date ?? null : null;
  const state: PurchaseState = {
    purchase: true, lines: lines0, supplier_name: bill.supplier_name, bill_total: billTotal, bill_date: billDate,
    source_message_id: waId, dropped,
  };
  const { data: row, error } = await db(user).from("pending_entries")
    .insert({ user_id: user.id, entry_type: "purchase", extracted_json: state, status: "awaiting" }).select("id").single();
  if (error || !row) return await sendText(from, t(lang, "sorry"), user);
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
  const i = s.lines.findIndex((l) => l.status !== "ok" && l.status !== "skip");
  const g = (line: number, v: string) => `g:${rowId}:${line}:${v}`;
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
  const body = summary(user, lang, s, items);
  return await sendButtons(from, body, [
    { id: g(0, "save"), title: t(lang, "btnSave") },
    { id: g(0, "cancel"), title: t(lang, "btnCancel") },
  ], user, body, t(lang, "allCorrect"));
}

function nameOf(items: Item[], l: Line): string {
  const item = items.find((x) => x.id === l.item_id);
  const vs = (item?.variants ?? []).filter((v) => v.active !== false);
  const v = vs.find((x) => x.id === l.variant_id);
  return item ? (vs.length > 1 && v ? `${item.name} ${v.name}` : item.name) : l.words;
}
// "📦 Stock aaya (Sharma Traders, 28 Nov): +100 Bottle (₹80) …" (costs only for owners)
function summary(user: User, lang: Lang, s: PurchaseState, items: Item[]): Localized {
  const owner = isOwner(user);
  const rows = s.lines.filter((l) => l.status === "ok").map((l) => {
    const v = items.find((x) => x.id === l.item_id)?.variants?.find((x) => x.id === l.variant_id);
    let line = `+${l.quantity} ${nameOf(items, l)}`;
    if (owner && l.unit_cost != null) {
      line += ` (${rupees(l.unit_cost)})`;
      if (v?.cost_price != null && Number(v.cost_price) !== l.unit_cost) line += ` ${t(lang, "costChange", { old: rupees(Number(v.cost_price)), new: rupees(l.unit_cost) })}`;
    }
    return line;
  });
  const sum = s.lines.filter((l) => l.status === "ok" && l.unit_cost != null).reduce((a, l) => a + l.quantity * (l.unit_cost ?? 0), 0);
  const head = [s.supplier_name, s.bill_date ? shortDate(lang, s.bill_date) : null].filter(Boolean).join(", ");
  const extra: string[] = [];
  if (owner && s.bill_total != null) extra.push(t(lang, "purchaseTotal", { total: rupees(s.bill_total) }));
  if (owner && s.bill_total != null && sum > 0 && Math.abs(sum - s.bill_total) > 1) extra.push(t(lang, "purchaseTotalMismatch", { sum: rupees(sum), total: rupees(s.bill_total) }));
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
    return await sendText(from, t(lang, "setupCancelled"), user);
  }
  if (value === "save") return await savePurchase(user, lang, from, row, items);
  const l = s.lines[lineIdx];
  if (!l) return await sendText(from, t(lang, "sorry"), user);
  if (value === "skip") l.status = "skip";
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
    await sendText(from, t(lang, "newItemAdded", { name: data(added.name) }), user);
  } else if (value.startsWith("item:")) {
    s.lines[lineIdx] = withVariant({ ...l, item_id: Number(value.slice(5)) }, items);
  } else if (value.startsWith("var:")) {
    s.lines[lineIdx] = { ...l, variant_id: Number(value.slice(4)), status: "ok" };
  }
  return await nextStep(user, lang, from, rowId, s, items);
}

async function savePurchase(user: User, lang: Lang, from: string, row: Row, items: Item[]) {
  const s = row.extracted_json;
  const ok = s.lines.filter((l) => l.status === "ok" && l.item_id && l.variant_id);
  if (ok.length !== s.lines.filter((l) => l.status !== "skip").length) return await nextStep(user, lang, from, row.id, s, items);
  const { data: res, error } = await db(user).rpc("receive_stock", {
    p_pending_id: row.id, p_user_id: user.id,
    p_purchase: {
      supplier_name: s.supplier_name, bill_date: s.bill_date, total: s.bill_total, source_message_id: s.source_message_id,
      update_costs: isOwner(user), // only the owner's bills change cost prices
      lines: ok.map((l) => ({ item_id: l.item_id, variant_id: l.variant_id, quantity: l.quantity, unit_cost: l.unit_cost })),
    },
  });
  if (error) { console.error("receive_stock failed:", error); return await sendText(from, t(lang, "pendingSaveFailed"), user); }
  if (!res) return await sendText(from, t(lang, "alreadySaved"), user);
  const after = new Map<number, number>();
  for (const r of res.lines ?? []) after.set(r.variant_id, r.stock_after);
  const list = ok.map((l) => `+${l.quantity} ${nameOf(items, l)} → ${after.get(l.variant_id!)}`).join("\n");
  await sendText(from, t(lang, "purchaseSaved", { list: data(list) }), user);
  await maybeNudge(user, lang, from);
  return;
}

export const isPurchaseRow = (r: { entry_type?: string }) => r.entry_type === "purchase";
