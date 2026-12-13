// =====================================================================
// expenses.ts (Step 3): "200 chai, 500 transport", "bijli bill 1500 diya", or a bill photo.
//
// Each expense: an amount the person said (only numbers in the message) and a category
// from the business's list. A NEW category is only created if the OWNER says yes
// ("Nayi category 'packing' banayein?"); staff expenses go to the closest existing one or
// "other". Shown first, saved on ✅ Save (save_expense: one transaction).
// Staff can log expenses; only the owner sees totals (here: the "Kul" line).
// Buttons: x:<row>:0:save | cancel | newcat | other
// =====================================================================

import { maybeNudge } from "./insights.ts";
import { askEntryType } from "./entrytype.ts";
import { logSignal } from "./learning.ts";
import { forBusiness } from "./tenant.ts";
import { sendButtons, sendText } from "./whatsapp.ts";
import { numbersIn, type RawEntry, todayIST } from "./extract.ts";
import { data, type Lang, type Localized, rupees, t } from "./messages.ts";
import type { User } from "./conversation.ts";

const db = (u: User) => forBusiness(u.business_id);
const isOwner = (u: User) => u.role === "owner";
const BUILT_IN = ["raw_material", "courier_transport", "rent", "salary", "electricity", "marketing", "other"];
// Common words -> a category (when the AI's suggestion isn't one of the business's)
const WORDS: [RegExp, string][] = [
  [/courier|auto|petrol|diesel|transport|delivery|kiraya gaadi|parcel|porter|tempo/i, "courier_transport"],
  [/bijli|electric|light bill|बिजली/i, "electricity"],
  [/rent|kiraya|किराया/i, "rent"],
  [/salary|tankhwah|पगार|वेतन/i, "salary"],
  [/ink|paper|sublimation|blank|raw|cartridge/i, "raw_material"],
  [/ads?\b|advert|marketing|banner|flex|instagram|facebook/i, "marketing"],
];

interface Line { amount: number; notes: string | null; category: string }
interface ExpState { expense: true; lines: Line[]; newCats: string[]; asking: string | null; source_message_id: string }

// mayAskType: an expense with numbers but no amount ("Dtf 15pc") asks "Yeh kya hai?" instead (not
// when the user already chose "Kharcha")
export async function startExpense(user: User, lang: Lang, from: string, text: string, waId: string, entries: RawEntry[], prefix: Localized | "" = "", mayAskType = true) {
  const said = numbersIn(text);
  const { data: cats } = await db(user).from("expense_categories").select("name");
  const known = new Set<string>((cats ?? []).map((c: { name: string }) => c.name));
  const lines0: Line[] = [];
  const unknownCats: string[] = [];
  for (const e of entries.filter((x) => x.entry_type === "expense")) {
    const amount = [e.total, e.amount_paid, e.unit_price].find((n) => n != null && n > 0 && said.has(n)) ?? null;
    if (amount == null) continue;
    const suggestion = String(e.expense_category ?? "").trim().toLowerCase().replace(/\s+/g, "_");
    const byWords = WORDS.find(([re]) => re.test(`${e.notes ?? ""} ${e.item_words ?? ""}`))?.[1];
    let category = known.has(suggestion) ? suggestion : byWords && known.has(byWords) ? byWords : "other";
    // A new category word from the AI: only the owner may create it (asked first)
    if (!known.has(suggestion) && suggestion && !BUILT_IN.includes(suggestion) && !byWords && isOwner(user) && /^[a-z_]{3,20}$/.test(suggestion)) {
      category = suggestion;
      if (!unknownCats.includes(suggestion)) unknownCats.push(suggestion);
    }
    lines0.push({ amount, notes: e.notes ?? e.item_words ?? null, category });
  }
  if (prefix) await sendText(from, prefix, user);
  if (!lines0.length) {
    if (mayAskType && said.size) return await askEntryType(user, lang, from, waId, text);
    return await sendText(from, t(lang, "expenseNothing"), user);
  }
  const state: ExpState = { expense: true, lines: lines0, newCats: [], asking: unknownCats[0] ?? null, source_message_id: waId };
  const { data: row, error } = await db(user).from("pending_entries")
    .insert({ user_id: user.id, entry_type: "expense", extracted_json: { ...state, pendingCats: unknownCats }, status: "awaiting" }).select("id").single();
  if (error || !row) return await sendText(from, t(lang, "sorry"), user);
  return await next(user, lang, from, row.id, { ...state, pendingCats: unknownCats } as ExpState & { pendingCats: string[] });
}

async function next(user: User, lang: Lang, from: string, rowId: number, s: ExpState & { pendingCats: string[] }) {
  await db(user).from("pending_entries").update({ extracted_json: s }).eq("id", rowId);
  const ask = s.pendingCats.find((c) => !s.newCats.includes(c) && s.lines.some((l) => l.category === c));
  if (ask) {
    const body = t(lang, "expenseNewCat", { cat: data(ask) });
    return await sendButtons(from, body, [
      { id: `x:${rowId}:0:newcat`, title: t(lang, "btnGeneralOk") },
      { id: `x:${rowId}:0:other`, title: t(lang, "btnPutInOther") },
    ], user, body, t(lang, "allCorrect"));
  }
  const list = s.lines.map((l) => `• ${rupees(l.amount)}${l.notes ? ` ${l.notes}` : ""} (${catLabel(lang, l.category)})`).join("\n");
  const total = isOwner(user) && s.lines.length > 1 ? `\n${t(lang, "expenseTotal", { total: rupees(s.lines.reduce((a, l) => a + l.amount, 0)) })}` : "";
  const body = t(lang, "expenseAsk", { list: data(list + total) });
  return await sendButtons(from, body, [
    { id: `x:${rowId}:0:save`, title: t(lang, "btnSave") },
    { id: `x:${rowId}:0:cancel`, title: t(lang, "btnCancel") },
  ], user, body, t(lang, "allCorrect"));
}

export function catLabel(lang: Lang, c: string): string {
  const key = `cat_${c}`;
  try { return t(lang, key as never); } catch { return c.replace(/_/g, " "); }
}

export async function handleExpenseChoice(user: User, lang: Lang, from: string, rowId: number, value: string) {
  const { data: row } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json").eq("id", rowId).eq("user_id", user.id).maybeSingle();
  if (!row || row.entry_type !== "expense") return await sendText(from, t(lang, "sorry"), user);
  if (row.status !== "awaiting") return await sendText(from, t(lang, row.status === "confirmed" ? "alreadySaved" : "oldButton"), user);
  const s = row.extracted_json as ExpState & { pendingCats: string[] };
  const ask = s.pendingCats.find((c) => !s.newCats.includes(c) && s.lines.some((l) => l.category === c));
  if (value === "cancel") {
    await db(user).from("pending_entries").update({ status: "expired" }).eq("id", rowId).eq("status", "awaiting");
    await logSignal(user, "cancel", { entry_type: "expense", pending_entry_id: rowId, reading: row.extracted_json });
    return await sendText(from, t(lang, "setupCancelled"), user);
  }
  if (value === "newcat" && ask) {
    if (!isOwner(user)) return await sendText(from, t(lang, "ownerOnly"), user);
    s.newCats.push(ask);
    return await next(user, lang, from, rowId, s);
  }
  if (value === "other" && ask) {
    for (const l of s.lines) if (l.category === ask) l.category = "other";
    return await next(user, lang, from, rowId, s);
  }
  if (value === "save") {
    if (ask) return await next(user, lang, from, rowId, s);
    const { data: res, error } = await db(user).rpc("save_expense", {
      p_pending_id: rowId, p_user_id: user.id, p_source_message_id: s.source_message_id, p_new_categories: s.newCats,
      p_expenses: s.lines.map((l) => ({ amount: l.amount, category: l.category, notes: l.notes, date: todayIST().date })),
    });
    if (error) { console.error("save_expense failed:", error); return await sendText(from, t(lang, "pendingSaveFailed"), user); }
    if (!res) return await sendText(from, t(lang, "alreadySaved"), user);
    await sendText(from, t(lang, "expenseSaved", { n: s.lines.length }), user);
    await maybeNudge(user, lang, from);
    return;
  }
  return await sendText(from, t(lang, "sorry"), user);
}
