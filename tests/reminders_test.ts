// =====================================================================
// tests/reminders_test.ts: owner reminders (24-hour rule), the ledger, "help", lead source
// setting, and the dashboard's new data. Fake DB, fake WhatsApp, NO Gemini.
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { run } from "../supabase/functions/scheduler/index.ts";
import { handle } from "../supabase/functions/dashboard-api/index.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";
import { customerLedger } from "../supabase/functions/whatsapp-webhook/ledger.ts";

Deno.env.set("DASHBOARD_URL", "https://dash.example/");
const sent: { to: string; body: string }[] = [];
globalThis.fetch = (async (_i: any, init?: any) => {
  const b = JSON.parse(init.body);
  sent.push({ to: b.to, body: b.text?.body ?? b.interactive?.body?.text ?? "" });
  return new Response(JSON.stringify({ messages: [{ id: `w${sent.length}` }] }));
}) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
async function say(phone: string, text: string) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null } }, phone, { id: `w${Math.random()}`, type: "text", text: { body: text } });
}
function setup() {
  resetDb();
  sent.length = 0;
  T.users.push({ id: 2, business_id: 1, name: "Surya Prakash", role: "owner", phone: "910000000005", active: true, language: "hinglish", language_chosen: true, held_message: null });
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null });
  // Two sales to Sharma ji (one as "Sharmaji"), one paid off partly; a sale to Gupta ji
  const sale = (id: number, date: string, total: number, paid: number, customer: string, lead: string | null = null) => {
    T.sales.push({ id, business_id: 1, date, item_id: 3, variant_id: 13, quantity: total / 200, unit_price: 200, total, amount_paid: paid, balance_due: total - paid, customer_name: customer, status: "active", sold_by_user_id: 1, cost_price_at_sale: 120, lead_source: lead, created_at: `${date}T10:00:00Z` });
    if (total > paid) T.receivables.push({ id: id + 1000, business_id: 1, sale_id: id, customer_name: customer, amount: total - paid, amount_received: 0, due_date: date === today() ? daysAgo(-15) : daysAgo(3), status: "pending", created_at: `${date}T10:00:00Z` });
  };
  sale(500, daysAgo(10), 2000, 500, "Sharma ji", "indiamart");
  sale(501, daysAgo(5), 1000, 0, "Sharmaji");
  sale(502, today(), 15500, 0, "Gupta ji");
  T.receivables.find((r: any) => r.sale_id === 500).amount_received = 1000; T.receivables.find((r: any) => r.sale_id === 500).status = "partial";
  T.payments.push({ id: 700, business_id: 1, receivable_id: 1500, amount: 1000, date: daysAgo(4), created_at: `${daysAgo(4)}T09:00:00Z` });
  T.receivables.find((r: any) => r.sale_id === 502).amount_received = 10000; T.receivables.find((r: any) => r.sale_id === 502).status = "partial";
}

Deno.test("ledger: Sharma ji = Sharmaji; every sale and payment with a running balance", async () => {
  setup();
  const l = (await customerLedger(1, "sharma"))!;
  check(l.sales === 2 && l.sold === 3000 && l.paid === 1500 && l.due === 1500, "totals: " + JSON.stringify({ s: l.sales, sold: l.sold, paid: l.paid, due: l.due }));
  check(l.lines.map((x) => x.balance).join(",") === "1500,2500,1500", "running balance: " + l.lines.map((x) => x.balance).join(","));
  await say("910000000000", "Sharma ji ka khata");
  check(/Sharma ji ka khata/.test(sent.at(-1)!.body) && /Abhi baaki: ₹1,500/.test(sent.at(-1)!.body), "WhatsApp ledger: " + sent.at(-1)!.body);
  await say("910000000002", "Sharma ji ka khata");
  check(/sirf owner/.test(sent.at(-1)!.body), "staff: owner only");
  await say("910000000000", "aaj ka hisaab".replace("aaj ka hisaab", "help"));
  check(/Khata: "Sharma ji ka khata"/.test(sent.at(-1)!.body) && /Dashboard/.test(sent.at(-1)!.body), "owner help");
  await say("910000000002", "madad");
  check(/Kharcha/.test(sent.at(-1)!.body) && !/Khata|Dashboard|cost:/.test(sent.at(-1)!.body), "staff help: " + sent.at(-1)!.body);
});

Deno.test("owner sets a lead source: 'Sharmaji ka source JustDial'", async () => {
  setup();
  await say("910000000000", "Sharmaji ka source JustDial");
  check(T.sales.filter((x: any) => x.lead_source === "justdial").length === 2, "both Sharma ji sales");
  check(/2 sale ka source: JustDial/.test(sent.at(-1)!.body), sent.at(-1)!.body);
  await say("910000000002", "Gupta ji ka source Google");
  check(/sirf owner/.test(sent.at(-1)!.body) && !T.sales.some((x: any) => x.lead_source === "google"), "staff can't");
});

Deno.test("morning reminder: sent within 24 h; otherwise waits and goes with the next reply; never to customers", async () => {
  setup();
  T.messages_log.push({ id: 1, business_id: 1, user_id: 1, direction: "in", created_at: new Date(Date.now() - 3600e3).toISOString() }); // owner 1 wrote 1 h ago
  T.messages_log.push({ id: 2, business_id: 1, user_id: 2, direction: "in", created_at: new Date(Date.now() - 30 * 3600e3).toISOString() }); // owner 2: 30 h ago
  const r = await run("morning");
  check(r.sent === 1 && r.waiting === 1, "1 sent, 1 waiting: " + JSON.stringify(r));
  const msg = sent.find((x) => x.to === "910000000000")!.body;
  check(/Aaj ka baaki/.test(msg) && /Sharma ji: ₹500/.test(msg) && /Sharmaji: ₹1,000/.test(msg) && /3 din upar/.test(msg) && /warna maangein/.test(msg), "morning text: " + msg);
  check(!sent.some((x) => x.to === "910000000005") && !sent.some((x) => !["910000000000"].includes(x.to)), "nothing to owner 2 yet, nothing to anyone else");
  await say("910000000005", "help");
  const toOwner2 = sent.filter((x) => x.to === "910000000005").map((x) => x.body);
  check(/Aaj ka baaki/.test(toOwner2[0] ?? "") && /Aap yeh sab/.test(toOwner2[1] ?? ""), "waiting reminder first, then the reply: " + JSON.stringify(toOwner2));
  check(T.alerts_log.every((a: any) => a.delivered_at), "all delivered");
  // (the webhook logs every incoming message; this test calls the conversation directly, so log owner 2's "help")
  T.messages_log.push({ id: 3, business_id: 1, user_id: 2, direction: "in", created_at: new Date().toISOString() });
  const n = await run("nightly");
  check(n.sent === 2, "nightly to both owners now (both wrote recently): " + JSON.stringify(n));
});

Deno.test("dashboard: due now / overdue, current due on recent sales, top customers, profit by item, sources, ledger", async () => {
  setup();
  T.dashboard_tokens.push({ id: 1, business_id: 1, user_id: 1, token_hash: await sha("tok_abcdefghijklmnopqrstuv"), expires_at: new Date(Date.now() + 6e5).toISOString(), used_at: null });
  const { session } = await (await handle(new Request("https://x/dashboard-api/login", { method: "POST", body: JSON.stringify({ token: "tok_abcdefghijklmnopqrstuv" }) }))).json();
  const get = async (q: string) => await (await handle(new Request("https://x/dashboard-api/" + q, { headers: { Authorization: "Bearer " + session } }))).json();
  const d = await get(`data?from=${daysAgo(30)}&to=${today()}`);
  const gupta = d.recentSales.find((x: any) => x.customer === "Gupta ji");
  check(gupta.due === 5500 && gupta.paid === 10000, "current due after payments (not ₹15,500): " + JSON.stringify(gupta));
  check(d.dueNow.length === 2 && d.dueNow.every((x: any) => x.daysOverdue === 3), "2 overdue: " + JSON.stringify(d.dueNow));
  check(d.topCustomers[0].customer === "Gupta ji" && d.topCustomers.length === 2, "Sharma ji + Sharmaji grouped: " + JSON.stringify(d.topCustomers));
  const pi = d.profitByItem[0];
  check(pi.sales === 18500 && pi.profit === 18500 - 120 * 92.5 && pi.margin === 40, "profit by item: " + JSON.stringify(pi));
  check(d.sources.some((x: any) => x.source === "IndiaMART" && x.sales === 2000) && d.sources.at(-1).notSet, "sources, Not set last: " + JSON.stringify(d.sources));
  const l = await get("customer?name=" + encodeURIComponent("Sharma ji"));
  check(l.due === 1500 && l.lines.length === 3 && l.sourceLabel === "IndiaMART", "ledger endpoint: " + JSON.stringify(l).slice(0, 200));
});
async function sha(s: string) { const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
