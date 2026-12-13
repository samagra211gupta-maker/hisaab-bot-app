// =====================================================================
// payments.ts (Step 2): money received against dues, and the dues list.
//
// "Sharma ji ne 600 de diye" (any phrasing, voice): the customer is matched (Sharma ji /
// Sharmaji / sharma; a similar name is ASKED), the amount must be a number the person said
// (asked if missing), never more than is due (asked), and it is shown first:
//   "💰 Sharma ji ne ₹600 diye. Baaki ₹1,500 → ₹900" [✅ Save] [❌ Cancel]
// Save = receive_payment (one transaction): spread over the dues OLDEST FIRST.
// "kaun kitna dena hai" / "baaki list": all pending dues by customer, oldest first.
// Buttons: y:<row>:0:save | cancel | cap | cust:<n>   (n = index in the state's customer list)
// =====================================================================

import { maybeNudge } from "./insights.ts";
import { logSignal } from "./learning.ts";
import { forBusiness } from "./tenant.ts";
import { type Choice, sendButtons, sendList, sendText } from "./whatsapp.ts";
import { soundKey } from "./extract.ts";
import { data, type Lang, lines, type Localized, rupees, shortDate, t } from "./messages.ts";
import { couldBe, customerKey } from "./records.ts";
import type { User } from "./conversation.ts";

const db = (u: User) => forBusiness(u.business_id);

// deno-lint-ignore no-explicit-any
type Due = any; // a receivables row
export interface CustomerDues { name: string; key: string; total: number; dues: Due[]; oldest: string; nextDue: string | null }

// Open dues grouped by customer (Sharma ji / Sharmaji / sharma = one customer), oldest first
export async function openDues(user: User): Promise<CustomerDues[]> {
  const { data: rows } = await db(user).from("receivables").select("*").in("status", ["pending", "partial"]).order("id", { ascending: true });
  const map = new Map<string, CustomerDues>();
  for (const r of (rows ?? []) as Due[]) {
    const left = Number(r.amount) - Number(r.amount_received ?? 0);
    if (left <= 0) continue;
    const key = customerKey(r.customer_name ?? "") || String(r.customer_name);
    const c: CustomerDues = map.get(key) ?? { name: r.customer_name, key, total: 0, dues: [], oldest: String(r.created_at ?? ""), nextDue: null };
    c.total += left;
    c.dues.push(r);
    if (r.due_date && (!c.nextDue || r.due_date < c.nextDue)) c.nextDue = r.due_date;
    map.set(key, c);
  }
  return [...map.values()].sort((a, b) => a.oldest.localeCompare(b.oldest));
}

// The customer a name means. Several customers with dues could be meant ("Shivam" -> Shivam bhaiya,
// Shivam (2)): ask, even when one of them matches exactly. One: the same key is used, a similar
// name ("Sharmaji" ~ "Sharma ji") is asked about.
function findCustomer(words: string | null, all: CustomerDues[]): { exact?: CustomerDues; similar?: CustomerDues; several?: CustomerDues[] } {
  if (!words) return {};
  const cands = all.filter((c) => couldBe(words, c.key));
  if (cands.length > 1) return { several: cands };
  if (!cands.length) return {};
  return cands[0].key === customerKey(words) ? { exact: cands[0] } : { similar: cands[0] };
}

interface PayState { payment: true; typed: string | null; customer: string | null; amount: number | null; source_message_id: string; asked: "customer" | "amount" | "confirm" | "cap"; names: string[]; pick?: number[] }

export async function startPayment(user: User, lang: Lang, from: string, customerWords: string | null, amount: number | null, waId: string, prefix: Localized | "" = "") {
  const all = await openDues(user);
  if (prefix) await sendText(from, prefix, user);
  if (!all.length) return await sendText(from, t(lang, "duesNone"), user);
  const state: PayState = { payment: true, typed: customerWords, customer: null, amount, source_message_id: waId, asked: "customer", names: all.map((c) => c.name) };
  const m = findCustomer(customerWords, all);
  if (m.exact) state.customer = m.exact.name;
  const { data: row, error } = await db(user).from("pending_entries")
    .insert({ user_id: user.id, entry_type: "payment", extracted_json: state, status: "awaiting" }).select("id").single();
  if (error || !row) return await sendText(from, t(lang, "sorry"), user);
  if (m.several) {
    // "Kaunse Shivam?  1. Shivam bhaiya (₹5,500 baaki)  2. Shivam (2) (₹1,500 baaki)"
    state.pick = m.several.map((c) => all.indexOf(c)); // a typed "1" / "2" picks from these
    await save(user, row.id, state);
    const list = m.several.map((c, j) => `${j + 1}. ${c.name} (${rupees(c.total)} ${t(lang, "dueWord")})`).join("\n");
    const body = t(lang, "q_which_customer", { typed: data(customerWords ?? ""), list: data(list) });
    const choices: Choice[] = m.several.map((c) => ({ id: `y:${row.id}:0:cust:${all.indexOf(c)}`, title: data(`${c.name} ${rupees(c.total)}`.slice(0, m.several!.length <= 2 ? 20 : 24)) }));
    choices.push({ id: `y:${row.id}:0:cancel`, title: t(lang, "btnCancel") });
    if (choices.length <= 3) return await sendButtons(from, body, choices, user, lines(body, t(lang, "fbWhichCustomer")), t(lang, "allCorrect"));
    return await sendList(from, body, t(lang, "menuPick"), choices, user, lines(body, t(lang, "fbWhichCustomer")));
  }
  if (!state.customer && m.similar) {
    // "Sharmaji": is it the existing Sharma ji (₹X baaki)?
    const i = all.indexOf(m.similar);
    const body = t(lang, "q_customer_same", { typed: data(customerWords ?? ""), name: data(m.similar.name), due: rupees(m.similar.total) });
    return await sendButtons(from, body, [
      { id: `y:${row.id}:0:cust:${i}`, title: t(lang, "btnSameCustomer", { name: data(m.similar.name.slice(0, 14)) }) },
      { id: `y:${row.id}:0:pick`, title: t(lang, "btnOtherCustomer") },
      { id: `y:${row.id}:0:cancel`, title: t(lang, "btnCancel") },
    ], user, body, t(lang, "allCorrect"));
  }
  return await next(user, lang, from, row.id, state, all);
}

async function next(user: User, lang: Lang, from: string, rowId: number, s: PayState, all: CustomerDues[]) {
  const c = all.find((x) => x.name === s.customer);
  if (!c) {
    // No due for this name: ask whose payment it is (customers with dues, oldest first)
    s.asked = "customer";
    await save(user, rowId, s);
    const choices: Choice[] = all.slice(0, 9).map((x, i) => ({ id: `y:${rowId}:0:cust:${i}`, title: data(`${x.name} ${rupees(x.total)}`.slice(0, 24)) }));
    choices.push({ id: `y:${rowId}:0:cancel`, title: t(lang, "btnCancel") });
    const body = s.typed ? t(lang, "payNoDue", { name: data(s.typed) }) : t(lang, "payWho");
    return await sendList(from, body, t(lang, "menuPick"), choices, user, lines(body, data(all.map((x) => `${x.name} ${rupees(x.total)}`).join(", "))));
  }
  if (s.amount == null) {
    s.asked = "amount";
    await save(user, rowId, s);
    return await sendText(from, t(lang, "payHowMuch", { name: data(c.name), due: rupees(c.total) }), user);
  }
  if (s.amount > c.total) {
    // Never more than is due
    s.asked = "cap";
    await save(user, rowId, s);
    const body = t(lang, "payTooMuch", { name: data(c.name), amount: rupees(s.amount), due: rupees(c.total) });
    return await sendButtons(from, body, [
      { id: `y:${rowId}:0:cap`, title: t(lang, "btnOnlyIs", { amount: rupees(c.total) }) },
      { id: `y:${rowId}:0:cancel`, title: t(lang, "btnCancel") },
    ], user, body, t(lang, "allCorrect"));
  }
  s.asked = "confirm";
  await save(user, rowId, s);
  const body = t(lang, "payConfirm", { name: data(c.name), amount: rupees(s.amount), before: rupees(c.total), after: rupees(c.total - s.amount) });
  return await sendButtons(from, body, [
    { id: `y:${rowId}:0:save`, title: t(lang, "btnSave") },
    { id: `y:${rowId}:0:cancel`, title: t(lang, "btnCancel") },
  ], user, body, t(lang, "allCorrect"));
}
async function save(user: User, rowId: number, s: PayState) {
  await db(user).from("pending_entries").update({ extracted_json: s }).eq("id", rowId);
}
// deno-lint-ignore no-explicit-any
async function loadRow(user: User, rowId: number): Promise<any> {
  const { data: row } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json").eq("id", rowId).eq("user_id", user.id).maybeSingle();
  return row;
}

export async function handlePaymentChoice(user: User, lang: Lang, from: string, rowId: number, value: string) {
  const row = await loadRow(user, rowId);
  if (!row || row.entry_type !== "payment") return await sendText(from, t(lang, "sorry"), user);
  if (row.status !== "awaiting") return await sendText(from, t(lang, row.status === "confirmed" ? "alreadySaved" : "oldButton"), user);
  const s = row.extracted_json as PayState;
  const all = await openDues(user);
  if (value === "cancel") {
    await db(user).from("pending_entries").update({ status: "expired" }).eq("id", rowId).eq("status", "awaiting");
    await logSignal(user, "cancel", { entry_type: "payment", pending_entry_id: rowId, reading: row.extracted_json });
    return await sendText(from, t(lang, "setupCancelled"), user);
  }
  if (value === "pick") { s.customer = null; s.typed = null; return await next(user, lang, from, rowId, s, all); }
  if (value.startsWith("cust:")) {
    const name = s.names[Number(value.slice(5))];
    s.customer = name ?? null;
    return await next(user, lang, from, rowId, s, all);
  }
  if (value === "cap") {
    const c = all.find((x) => x.name === s.customer);
    if (c) s.amount = c.total;
    return await next(user, lang, from, rowId, s, all);
  }
  if (value === "save") {
    const c = all.find((x) => x.name === s.customer);
    if (!c || s.amount == null || s.amount <= 0 || s.amount > c.total) return await next(user, lang, from, rowId, s, all);
    const { data: res, error } = await db(user).rpc("receive_payment", {
      p_pending_id: rowId, p_user_id: user.id,
      p_payment: { amount: s.amount, source_message_id: s.source_message_id, receivable_ids: c.dues.map((d: Due) => d.id) },
    });
    if (error) { console.error("receive_payment failed:", error); return await sendText(from, t(lang, "pendingSaveFailed"), user); }
    if (!res) return await sendText(from, t(lang, "alreadySaved"), user);
    await sendText(from, t(lang, "paySaved", { name: data(c.name), amount: rupees(s.amount), after: rupees(c.total - s.amount) }), user);
    await maybeNudge(user, lang, from);
    return;
  }
  return await sendText(from, t(lang, "sorry"), user);
}

// A typed amount after "Kitne mile?" (only while a payment waits for it)
export async function handlePaymentAmount(user: User, lang: Lang, from: string, num: number): Promise<boolean> {
  const { data: rows } = await db(user).from("pending_entries").select("id, status, entry_type, extracted_json")
    .eq("user_id", user.id).eq("status", "awaiting").eq("entry_type", "payment");
  // deno-lint-ignore no-explicit-any
  const latest = ((rows ?? []) as any[]).sort((a, b) => b.id - a.id)[0];
  // "Kaunse Shivam?" answered by typing "1" / "2"
  const pick = latest?.extracted_json?.asked === "customer" ? latest.extracted_json.pick as number[] | undefined : undefined;
  if (pick && Number.isInteger(num) && num >= 1 && num <= pick.length) {
    const s = latest.extracted_json as PayState;
    s.customer = s.names[pick[num - 1]] ?? null;
    s.pick = undefined;
    await next(user, lang, from, latest.id, s, await openDues(user));
    return true;
  }
  const row = ((rows ?? []) as any[]).filter((r) => r.extracted_json?.asked === "amount").sort((a, b) => b.id - a.id)[0];
  if (!row) return false;
  const s = row.extracted_json as PayState;
  s.amount = num;
  await next(user, lang, from, row.id, s, await openDues(user));
  return true;
}

// "kaun kitna dena hai" / "baaki list"
export async function duesList(user: User, lang: Lang): Promise<Localized> {
  const all = await openDues(user);
  if (!all.length) return t(lang, "duesNone");
  const list = all.map((c, i) => {
    const since = c.oldest ? shortDate(lang, c.oldest.slice(0, 10)) : "";
    const due = c.nextDue ? `, ${t(lang, "duesBy", { date: shortDate(lang, c.nextDue) })}` : "";
    return `${i + 1}. ${c.name}: ${rupees(c.total)} (${t(lang, "duesSince", { date: since })}${due})`;
  }).join("\n");
  return t(lang, "duesList", { list: data(list), total: rupees(all.reduce((a, c) => a + c.total, 0)) });
}
