// =====================================================================
// tests/insights_test.ts: the fixed insight answers (numbers from code), the "insights" list,
// staff restrictions, and the nudge (every 10th save, max once a day). Fake DB, NO Gemini.
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";
import { answer, maybeNudge, rangeOf } from "../supabase/functions/whatsapp-webhook/insights.ts";

const sent: { to: string; body: string; kind: string; titles: string[]; ids: string[] }[] = [];
globalThis.fetch = (async (_i: any, init?: any) => {
  const b = JSON.parse(init.body);
  const i = b.interactive;
  const rows = i?.action?.buttons?.map((x: any) => x.reply) ?? i?.action?.sections?.flatMap((s: any) => s.rows) ?? [];
  sent.push({ to: b.to, body: b.text?.body ?? i?.body?.text ?? "", kind: i?.type ?? "text", titles: rows.map((r: any) => r.title), ids: rows.map((r: any) => r.id) });
  return new Response(JSON.stringify({ messages: [{ id: `w${sent.length}` }] }));
}) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const OWNER = "910000000000", STAFF = "910000000002";
async function who(phone: string) {
  const { user, business } = await findUserByPhone(phone, null);
  return { ...user, biz: { name: business!.name, description: null } } as any;
}
async function say(phone: string, text: string) { await handleUserMessage(await who(phone), phone, { id: `w${Math.random()}`, type: "text", text: { body: text } }); }
async function tapId(phone: string, id: string) { await handleUserMessage(await who(phone), phone, { id: `w${Math.random()}`, type: "interactive", interactive: { type: "list_reply", list_reply: { id, title: "x" } } }); }
const last = () => sent.at(-1)!.body;

function setup() {
  resetDb(); sent.length = 0;
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: STAFF, active: true, language: "hinglish", language_chosen: true, held_message: null });
  T.variants.find((v: any) => v.id === 13).cost_price = 120;
  Object.assign(T.variants.find((v: any) => v.id === 13), { stock_qty: 30, stock_set_at: daysAgo(20) }); // Bottle: 30 left
  Object.assign(T.variants.find((v: any) => v.id === 11), { stock_qty: 500, stock_set_at: daysAgo(20), cost_price: 40 }); // White Mug
  let id = 500;
  const sale = (date: string, item: number, variant: number, qty: number, price: number, cost: number | null, customer: string | null, by = 1, lead: string | null = null) =>
    T.sales.push({ id: id++, business_id: 1, date, item_id: item, variant_id: variant, quantity: qty, unit_price: price, total: qty * price, amount_paid: qty * price, cost_price_at_sale: cost, customer_name: customer, sold_by_user_id: by, lead_source: lead, status: "active" });
  sale(today(), 3, 13, 10, 200, 120, "Shivam bhaiya", 1, "indiamart");   // ₹2,000, profit ₹800
  sale(today(), 1, 11, 20, 100, 40, "Gupta ji", 3);                       // ₹2,000, profit ₹1,200
  sale(daysAgo(7), 3, 13, 4, 200, 120, "Gupta ji", 3);                    // a week ago: ₹800
  T.expenses.push({ id: 1, business_id: 1, date: today(), amount: 300, category: "courier_transport" }, { id: 2, business_id: 1, date: today(), amount: 100, category: "other" });
  T.receivables.push({ id: 1, business_id: 1, sale_id: 500, customer_name: "Shivam bhaiya", amount: 5500, amount_received: 0, status: "pending" },
    { id: 2, business_id: 1, sale_id: 501, customer_name: "Gupta ji", amount: 700, amount_received: 200, status: "partial" });
}
const ask = (query: any, period: any = null, extra: any = {}) => ({ query, period, customer: null, item: null, person: null, ...extra });
const items = async () => (await import("../supabase/functions/whatsapp-webhook/conversation.ts") as any).loadItemsForTest?.() ?? [];

Deno.test("periods: week starts Monday; last month; all time", () => {
  check(rangeOf("this_week", "2026-11-29").from === "2026-11-23", "this week from Monday 23 Nov");
  check(JSON.stringify(rangeOf("last_week", "2026-11-29")) === JSON.stringify({ from: "2026-11-16", to: "2026-11-22" }), "last week");
  check(JSON.stringify(rangeOf("last_month", "2026-03-15")) === JSON.stringify({ from: "2026-02-01", to: "2026-02-28" }), "last month");
});

Deno.test("owner answers: every number computed from the data", async () => {
  setup();
  const u = await who(OWNER);
  const { data: its } = { data: T.items.map((i: any) => ({ ...i, variants: T.variants.filter((v: any) => v.item_id === i.id) })) };
  await answer(u, "hinglish", OWNER, ask("profit", "today"), its);
  check(/Bikri ₹4,000 · Cost ₹2,000/.test(last()) && /Munafa ₹2,000 \(50%\)/.test(last()) && /Kharcha ₹400 · Asli munafa ₹1,600/.test(last()), "profit today: " + last());
  await answer(u, "hinglish", OWNER, ask("top_profit_items", "this_month"), its);
  check(/1\. White Mug: munafa ₹1,200 \(60%\)/.test(last()) && /2\. Bottle: munafa ₹1,280/.test(last()) === false, "ordering by profit: " + last());
  await answer(u, "hinglish", OWNER, ask("expenses", "today"), its);
  check(/kharcha ₹400 \(2 entries\)/.test(last()) && /1\. .*₹300/.test(last()), "expenses: " + last());
  await answer(u, "hinglish", OWNER, ask("dues"), its);
  check(/1\. Shivam bhaiya: ₹5,500/.test(last()) && /2\. Gupta ji: ₹500/.test(last()) && /Kul baaki: ₹6,000/.test(last()), "dues: " + last());
  await answer(u, "hinglish", OWNER, ask("stock_runout"), its);
  check(/Bottle: 30 bache, ~30 din \(roz ~1 bik rahe\)/.test(last()) && /White Mug: 500 bache, ~350 din/.test(last()), "runout: " + last());
  await answer(u, "hinglish", OWNER, ask("compare_sales", "this_week"), its);
  check(/Is hafte .*: ₹4,000 \(2 sale\)/.test(last()) && /Pichle hafte .*: ₹800 \(1 sale\)/.test(last()) && /400% zyada/.test(last()), "compare: " + last());
  await answer(u, "hinglish", OWNER, ask("lead_sources", "this_month"), its);
  check(/1\. IndiaMART: ₹2,000 \(1 customer\) · munafa ₹800/.test(last()) && /Not set/.test(last()), "sources: " + last());
  await answer(u, "hinglish", OWNER, ask("customer_summary", "all_time", { customer: "Gupta" }), its);
  check(/Gupta ji, Ab tak/.test(last()) && /2 sale, ₹2,800 ka maal/.test(last()) && /Abhi baaki: ₹500/.test(last()) && /Munafa: ₹1,520/.test(last()), "customer: " + last());
  await answer(u, "hinglish", OWNER, ask("sales", "this_month", { item: "bottle" }), its);
  // In the first week of a month the sale "a week ago" is in last month (failed on 1 Dec)
  const weekAgoSameMonth = daysAgo(7).slice(0, 7) === today().slice(0, 7);
  check(/Bottle/.test(last()) && (weekAgoSameMonth ? /Bikri ₹2,800 \(2 sale, 14 pcs\)/ : /Bikri ₹2,000 \(1 sale, 10 pcs\)/).test(last()), "sales of an item: " + last());
  await answer(u, "hinglish", OWNER, ask("stock_value"), its);
  check(/₹23,600/.test(last()), "stock value 30×120 + 500×40: " + last());
  await answer(u, "hinglish", OWNER, ask("sales_by_person", "this_month", { person: "Dhruv" }), its);
  check((daysAgo(7).slice(0, 7) === today().slice(0, 7) ? /Dhruv: ₹2,800 \(2\)/ : /Dhruv: ₹2,000 \(1\)/).test(last()), "by person: " + last());
  await answer(u, "hinglish", OWNER, ask("unsupported"), its);
  check(/Yeh abhi nahi bata sakte/.test(last()) && /Yeh pooch sakte hain/.test(last()), "unsupported + suggestions: " + last());
  await answer(u, "english", OWNER, ask("profit", "today"), its);
  check(/Profit ₹2,000 \(50%\)/.test(last()) && /Net profit ₹1,600/.test(last()), "English: " + last());
});

Deno.test("staff: never cost / profit / margin / stock value / expenses; staff list without them", async () => {
  setup();
  const u = await who(STAFF);
  const its = T.items.map((i: any) => ({ ...i, variants: T.variants.filter((v: any) => v.item_id === i.id) }));
  for (const q of ["profit", "top_profit_items", "expenses", "stock_value", "sales_by_person", "customer_ledger"]) {
    await answer(u, "hinglish", STAFF, ask(q, "today", { customer: q === "customer_ledger" ? "Gupta" : null }), its);
    check(/sirf owner/.test(last()) && !/₹/.test(last()), `staff ${q}: ` + last());
  }
  await answer(u, "hinglish", STAFF, ask("customer_summary", "all_time", { customer: "Gupta" }), its);
  check(/₹2,800 ka maal/.test(last()) && !/Munafa/.test(last()), "staff customer summary without profit: " + last());
  await answer(u, "hinglish", STAFF, ask("lead_sources", "this_month"), its);
  check(/IndiaMART: ₹2,000/.test(last()) && !/munafa/.test(last()), "staff sources without profit: " + last());
  await say(STAFF, "insights");
  const list = sent.at(-1)!;
  check(list.kind === "list" && list.titles.length === 6 && !list.titles.some((x) => /munafa|Kharcha/i.test(x)), "staff list: " + list.titles.join(" | "));
  await tapId(STAFF, "j:0:0:profit");
  check(/sirf owner/.test(last()), "staff tapping an owner question id");
});

Deno.test("'insights' list (owner): 9 questions + 'Apna sawaal'; a tap answers at once", async () => {
  setup();
  await say(OWNER, "insights");
  const list = sent.at(-1)!;
  check(list.kind === "list" && list.titles.length === 10 && list.titles.at(-1) === "✍️ Apna sawaal likhiye" && list.titles.every((x) => x.length <= 24), "owner list: " + list.titles.join(" | "));
  await tapId(OWNER, "j:0:0:profit");
  check(/Aaj:/.test(last()) && /Is hafte/.test(last()) && /Munafa ₹2,000/.test(last()), "profit today + week: " + last());
  await tapId(OWNER, "j:0:0:top_customer");
  check(/1\. Gupta ji: ₹2,800|1\. (Gupta ji|Shivam bhaiya): ₹2,000/.test(last()), "top customer (a tie early in the month): " + last());
  await tapId(OWNER, "j:0:0:ask");
  check(/Apna sawaal likhiye ya bol kar/.test(last()), "ask your own hint");
  await say(OWNER, "sawaal");
  check(sent.at(-1)!.kind === "list", "'sawaal' also opens the list");
  await say(OWNER, "help");
  check(/Insights: "insights"/.test(last()), "help mentions insights");
});

Deno.test("nudge: on the 10th save only, at most once a day, owner vs staff buttons", async () => {
  setup();
  const u = await who(OWNER), s = await who(STAFF);
  const confirm = (user: number, n: number) => { for (let k = 0; k < n; k++) T.pending_entries.push({ id: 900 + T.pending_entries.length, business_id: 1, user_id: user, entry_type: ["sale", "payment", "expense", "purchase"][k % 4], status: "confirmed" }); };
  confirm(1, 9);
  await maybeNudge(u, "hinglish", OWNER);
  check(!sent.length, "9 saves: no nudge");
  confirm(1, 1);
  await maybeNudge(u, "hinglish", OWNER);
  check(/Aapne 10 entries save ki/.test(last()) && sent.at(-1)!.titles.length === 3 && sent.at(-1)!.titles.includes("Aaj/hafte ka munafa") && /"insights"/.test(last()), "10th save: nudge with owner buttons: " + JSON.stringify(sent.at(-1)));
  confirm(1, 10);
  const n = sent.length;
  await maybeNudge(u, "hinglish", OWNER);
  check(sent.length === n, "20th save the same day: no second nudge");
  T.pending_entries.push({ id: 5000, business_id: 1, user_id: 1, entry_type: "setup", status: "confirmed" });
  confirm(3, 10);
  await maybeNudge(s, "hinglish", STAFF);
  check(sent.at(-1)!.to === STAFF && !sent.at(-1)!.titles.some((x) => /munafa/i.test(x)) && sent.at(-1)!.titles.includes("Kya khatam hoga"), "staff nudge buttons: " + sent.at(-1)!.titles.join(" | "));
  // Yesterday's nudge doesn't block today's
  T.alerts_log.forEach((a: any) => { if (a.user_id === 3) a.sent_at = new Date(Date.now() - 86400000 * 1.5).toISOString(); });
  confirm(3, 10);
  const m = sent.length;
  await maybeNudge(s, "hinglish", STAFF);
  check(sent.length === m + 1, "a new day: nudge again");
});
