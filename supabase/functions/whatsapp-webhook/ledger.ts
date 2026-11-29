// =====================================================================
// ledger.ts: a customer's full history (khata), and the owner reminders.
//
// customerLedger(): every saved sale and every payment of ONE customer (Sharma ji / Sharmaji /
//   शर्मा जी are the same: name matching, see records.customerKey), oldest first, with a running
//   balance; totals: sold, paid, due now. Used by WhatsApp ("Shivam ka khata", owners only) and
//   by the dashboard (click a customer).
// duesReminder(): the morning owner message (dues due today + overdue).
// deliverToOwner(): WhatsApp allows a free message only within 24 hours of the person's last
//   message; otherwise the text waits in alerts_log and goes out with the bot's next reply.
// =====================================================================

import { forBusiness } from "./tenant.ts";
import { sendText } from "./whatsapp.ts";
import { todayIST } from "./extract.ts";
import { data, type Lang, type Localized, rupees, shortDate, t } from "./messages.ts";
import { customerCandidates, customerKey, loadCustomers, sendCustomerChoice } from "./records.ts";
import type { User } from "./conversation.ts";

// deno-lint-ignore no-explicit-any
type Row = any;
export interface LedgerLine { date: string; kind: "sale" | "payment"; text: string; debit: number; credit: number; balance: number }
export interface Ledger { name: string; lines: LedgerLine[]; sold: number; paid: number; due: number; sales: number; source: string | null }

// ONE customer = one name key (Sharma ji / Sharmaji). Never a similar-sounding other customer:
// which customer is meant is settled before (sendLedger asks "Kaunse Shivam?").
const sameCustomer = (a: string, b: string) => customerKey(a) === customerKey(b);

export async function customerLedger(businessId: number, words: string): Promise<Ledger | null> {
  const db = forBusiness(businessId);
  const [{ data: sales }, { data: recs }, { data: pays }, { data: items }, { data: variants }] = await Promise.all([
    db.from("sales").select("id, date, item_id, variant_id, quantity, unit_price, total, amount_paid, customer_name, lead_source, status, created_at").eq("status", "active").order("id", { ascending: true }),
    db.from("receivables").select("id, sale_id, customer_name, status"),
    db.from("payments").select("id, receivable_id, amount, date, created_at").order("id", { ascending: true }),
    db.from("items").select("id, name"),
    db.from("variants").select("id, item_id, name, active"),
  ]);
  const mine = ((sales ?? []) as Row[]).filter((s) => s.customer_name && sameCustomer(s.customer_name, words));
  if (!mine.length) return null;
  // The name most used for this customer
  const counts = new Map<string, number>();
  for (const s of mine) counts.set(s.customer_name, (counts.get(s.customer_name) ?? 0) + 1);
  const name = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const saleIds = new Set(mine.map((s) => s.id));
  const recIds = new Set(((recs ?? []) as Row[]).filter((r) => saleIds.has(r.sale_id) && r.status !== "cancelled").map((r) => r.id));
  const V = (variants ?? []) as Row[], I = (items ?? []) as Row[];
  const itemName = (s: Row) => {
    const it = I.find((i) => i.id === s.item_id);
    const vs = V.filter((v) => v.item_id === s.item_id && v.active !== false);
    const v = V.find((x) => x.id === s.variant_id);
    return it ? (vs.length > 1 && v ? `${it.name} ${v.name}` : it.name) : "?";
  };
  const events: (LedgerLine & { order: string })[] = [];
  for (const s of mine) {
    const rate = s.unit_price != null ? ` @ ${rupees(Number(s.unit_price))}` : "";
    events.push({ date: s.date, order: `${s.date}|${s.created_at}|a`, kind: "sale", text: `${s.quantity} ${itemName(s)}${rate}`,
      debit: Number(s.total), credit: Number(s.amount_paid ?? 0), balance: 0 });
  }
  for (const p of (pays ?? []) as Row[]) {
    if (!recIds.has(p.receivable_id)) continue;
    events.push({ date: p.date, order: `${p.date}|${p.created_at}|b`, kind: "payment", text: "payment", debit: 0, credit: Number(p.amount), balance: 0 });
  }
  events.sort((a, b) => a.order.localeCompare(b.order));
  let bal = 0;
  const lines = events.map(({ order: _o, ...e }) => { bal += e.debit - e.credit; return { ...e, balance: bal }; });
  const sold = lines.reduce((a, l) => a + l.debit, 0), paid = lines.reduce((a, l) => a + l.credit, 0);
  const source = [...mine].reverse().find((s) => s.lead_source)?.lead_source ?? null;
  return { name, lines, sold, paid, due: sold - paid, sales: mine.length, source };
}

export function ledgerText(lang: Lang, l: Ledger): Localized {
  const shown = l.lines.slice(-15);
  const rows = shown.map((x) => x.kind === "sale"
    ? t(lang, "ledgerSale", { date: shortDate(lang, x.date), what: data(x.text), total: rupees(x.debit), paid: rupees(x.credit), bal: rupees(x.balance) })
    : t(lang, "ledgerPayment", { date: shortDate(lang, x.date), amount: rupees(x.credit), bal: rupees(x.balance) })).join("\n");
  const more = l.lines.length > shown.length ? `\n${t(lang, "ledgerMore", { n: l.lines.length - shown.length })}` : "";
  return t(lang, "ledgerText", { name: data(l.name), rows: data(rows + more), sold: rupees(l.sold), paid: rupees(l.paid), due: rupees(l.due) });
}

// "Shivam bhaiya ka hisaab" / "Shivam ka khata" (but not "aaj ka hisaab", "is hafte ka hisaab"...)
const LEDGER_RE = /^\s*(.+?)\s+(?:ka|ki|ke|का|की|के)\s+(?:hisaab|hisab|khata|khaata|ledger|account|खाता|हिसाब)\s*(?:batao|bhejo|dikhao|do|chahiye|kya hai|bata do)?\s*\??\s*$/iu;
const NOT_A_NAME = /^(aaj|aj|kal|parso|is hafte|iss hafte|hafte|is mahine|iss mahine|mahine|week|month|today|yesterday|pichle hafte|pichle mahine|aaj ke din|आज|कल|इस हफ्ते|इस महीने|sab|sabka|poore|pure|dukan|business)$/iu;
export function ledgerRequest(text: string): string | null {
  const m = text.match(LEDGER_RE);
  if (!m || NOT_A_NAME.test(m[1].trim())) return null;
  return m[1].trim();
}

// exact: the name came from a "Kaunse Shivam?" button (no more asking)
export async function sendLedger(user: User, lang: Lang, from: string, words: string, exact = false) {
  if (user.role !== "owner") return await sendText(from, t(lang, "ownerOnly"), user);
  if (!exact) {
    const cands = customerCandidates(words, await loadCustomers(user));
    if (cands.length > 1) {
      return await sendCustomerChoice(user, from, t(lang, "q_which_customer", { typed: data(words) }), cands, (c) => `h:0:0:${c.name}`);
    }
    if (cands.length === 1) words = cands[0].name;
  }
  const l = await customerLedger(user.business_id, words);
  if (!l) return await sendText(from, t(lang, "ledgerNone", { name: data(words) }), user);
  return await sendText(from, ledgerText(lang, l), user);
}

// ---------------------------------------------------------------------
// Owner reminders
// ---------------------------------------------------------------------
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

export async function duesReminder(businessId: number, lang: Lang): Promise<Localized | null> {
  const today = todayIST().date;
  const { data: recs } = await forBusiness(businessId).from("receivables").select("customer_name, amount, amount_received, due_date, status").in("status", ["pending", "partial"]);
  const due = ((recs ?? []) as Row[]).filter((r) => r.due_date && r.due_date <= today && Number(r.amount) - Number(r.amount_received ?? 0) > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  if (!due.length) return null;
  const rows = due.map((r) => {
    const left = rupees(Number(r.amount) - Number(r.amount_received ?? 0));
    const late = daysBetween(r.due_date, today);
    return late > 0 ? t(lang, "remindOverdue", { name: data(r.customer_name), amount: left, days: late, date: shortDate(lang, r.due_date) })
      : t(lang, "remindToday", { name: data(r.customer_name), amount: left });
  }).join("\n");
  return t(lang, "remindDues", { rows: data(rows) });
}

// Send now if the owner wrote within the last 24 hours (WhatsApp's rule); otherwise keep it for the
// bot's next reply to them. Never to customers: only to the business's own owners.
export async function deliverToOwner(owner: User & { phone: string }, type: string, body: Localized): Promise<"sent" | "waiting"> {
  const db = forBusiness(owner.business_id);
  const { data: last } = await db.from("messages_log").select("created_at, direction, user_id").eq("user_id", owner.id).eq("direction", "in").order("id", { ascending: false }).limit(1);
  const lastIn = (last ?? [])[0]?.created_at;
  const open = !!lastIn && Date.now() - Date.parse(lastIn) < 24 * 3600 * 1000 - 10 * 60 * 1000;
  if (open && await sendText(owner.phone, body, owner)) {
    await db.from("alerts_log").insert({ type, user_id: owner.id, body, delivered_at: new Date().toISOString() });
    return "sent";
  }
  await db.from("alerts_log").insert({ type, user_id: owner.id, body, delivered_at: null });
  return "waiting";
}

// With the bot's next reply: the latest waiting message of each kind (older ones are out of date)
export async function deliverWaiting(user: User, from: string) {
  const db = forBusiness(user.business_id);
  const { data: rows } = await db.from("alerts_log").select("id, type, body, delivered_at, sent_at").eq("user_id", user.id).is("delivered_at", null).order("id", { ascending: false });
  const waiting = (rows ?? []) as Row[];
  if (!waiting.length) return;
  const latest = new Map<string, Row>();
  for (const r of waiting) if (!latest.has(r.type) && r.body) latest.set(r.type, r);
  for (const r of latest.values()) await sendText(from, data(r.body), user);
  const now = new Date().toISOString();
  for (const r of waiting) await db.from("alerts_log").update({ delivered_at: now }).eq("id", r.id);
}
