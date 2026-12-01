// =====================================================================
// tests/demo_test.ts: Demo Shop (fake DB, NO Gemini, nothing sent to WhatsApp)
//  * dashboard "Try demo" / demo login opens ONLY the Demo Shop, read-only; wrong password refused
//  * the web "Try the bot" chat runs the same bot logic, collects the replies (no WhatsApp call),
//    makes each browser its own visitor in the Demo Shop, and stops at the limits
// Run: ./tests/run-quick-tests.sh
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { handle as dash } from "../supabase/functions/dashboard-api/index.ts";
import { handle as tryBot, LIMITS } from "../supabase/functions/try-bot/index.ts";

let whatsappCalls = 0;
globalThis.fetch = (async (u: any) => {
  // The AI is out (free quota used and paid credits empty) in these tests
  if (String(u).includes("generativelanguage")) return new Response(JSON.stringify({ error: { code: 402, status: "RESOURCE_EXHAUSTED", message: "Your prepayment credits are depleted" } }), { status: 402 });
  whatsappCalls++; return new Response(JSON.stringify({ messages: [{ id: "w" }] }));
}) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

function setup() {
  resetDb();
  whatsappCalls = 0;
  T.businesses.push({ id: 7, name: "Demo Shop", short_description: "Fictional gifting shop", whatsapp_phone_number_id: null, active: false, is_demo: true });
  T.users.push({ id: 70, business_id: 7, name: "Rohit", role: "owner", phone: "demo:owner", active: true, language: "hinglish", language_chosen: true, held_message: null });
  T.items.push({ id: 71, business_id: 7, name: "Steel Jug", category: "x", aliases: [] });
  T.variants.push({ id: 72, business_id: 7, item_id: 71, name: "General", is_general: true, stock_qty: 40, stock_set_at: "x", cost_price: 50, active: true });
  T.sales.push({ id: 900, business_id: 1, date: today, item_id: 3, variant_id: 13, quantity: 10, total: 2000, amount_paid: 2000, balance_due: 0, status: "active", sold_by_user_id: 1 });
  T.sales.push({ id: 901, business_id: 7, date: today, item_id: 71, variant_id: 72, quantity: 2, total: 300, amount_paid: 300, balance_due: 0, status: "active", sold_by_user_id: 70, cost_price_at_sale: 50 });
}
const post = (path: string, body: unknown, api = "https://x/functions/v1/dashboard-api") =>
  dash(new Request(`${api}/${path}`, { method: "POST", body: JSON.stringify(body) }));
const say = (visitor: string, body: Record<string, unknown>) =>
  tryBot(new Request("https://x/functions/v1/try-bot", { method: "POST", headers: { "x-forwarded-for": "1.2.3.4" }, body: JSON.stringify({ visitor, ...body }) }));

Deno.test("dashboard demo: Try demo + demo123 open only the Demo Shop; wrong password and admin refused", async () => {
  setup();
  const r = await post("demo", {});
  check(r.status === 200, "try demo " + r.status);
  const { session, business } = await r.json();
  check(business === "Demo Shop", business);
  const d = await (await dash(new Request("https://x/functions/v1/dashboard-api/data", { headers: { Authorization: "Bearer " + session } }))).json();
  check(d.business === "Demo Shop" && d.cards.sales === 300, "demo data only: " + JSON.stringify(d.cards));
  check(!JSON.stringify(d).includes("Bottle"), "nothing from Print Guru");
  const admin = await dash(new Request("https://x/functions/v1/dashboard-api/admin", { headers: { Authorization: "Bearer " + session } }));
  check(admin.status === 403, "admin refused " + admin.status);
  check((await post("demo", { username: "demo", password: "demo123" })).status === 200, "demo login");
  check((await post("demo", { username: "demo", password: "nope" })).status === 401, "wrong password");
  check(T.dashboard_sessions.every((s: any) => s.business_id === 7), "sessions only for the Demo Shop");
  T.businesses.find((b: any) => b.id === 7).is_demo = false;
  check((await post("demo", {})).status === 503, "no demo business -> closed (never another business)");
});

Deno.test("try-bot: same bot logic, replies collected (never WhatsApp), visitor in Demo Shop only", async () => {
  setup();
  const before = JSON.stringify([T.sales.filter((s: any) => s.business_id === 1), T.users.filter((u: any) => u.business_id === 1)]);
  const r = await (await say("visitor-aaaaaaaaaaaa", { text: "help" })).json();
  check(r.replies.length >= 1 && /10 bottle 2000/.test(r.replies[0].body), "help reply: " + JSON.stringify(r).slice(0, 300));
  check(whatsappCalls === 0, "nothing sent to WhatsApp");
  const v = T.users.filter((u: any) => String(u.phone).startsWith("web:"));
  check(v.length === 1 && v[0].business_id === 7 && v[0].role === "owner", "visitor is a Demo Shop owner");
  check(T.messages_log.every((m: any) => m.business_id === 7), "logged in the Demo Shop only");
  const en = await (await say("visitor-aaaaaaaaaaaa", { text: "help", lang: "english" })).json();
  check(/fully paid/.test(en.replies[0].body), "English after switching: " + en.replies[0].body.slice(0, 80));
  check(T.users.filter((u: any) => String(u.phone).startsWith("web:")).length === 1, "same browser = same visitor");
  await say("visitor-bbbbbbbbbbbb", { text: "help" });
  check(T.users.filter((u: any) => String(u.phone).startsWith("web:")).length === 2, "another browser = another visitor");
  check(JSON.stringify([T.sales.filter((s: any) => s.business_id === 1), T.users.filter((u: any) => u.business_id === 1)]) === before, "Print Guru untouched");
  check((await say("x", { text: "help" })).status === 400, "bad visitor id refused");
});

Deno.test("try-bot: limits per visitor, per network, per day and AI calls", async () => {
  setup();
  await say("visitor-cccccccccccc", { text: "help" });
  const me = T.users.find((u: any) => String(u.phone).startsWith("web:"));
  for (let i = 0; i < LIMITS.perVisitor; i++) T.messages_log.push({ id: 5000 + i, business_id: 7, user_id: me.id, direction: "in", created_at: new Date().toISOString() });
  const r = await (await say("visitor-cccccccccccc", { text: "help" })).json();
  check(/limit/.test(r.replies[0].body), "visitor limit: " + r.replies[0].body);
  // AI calls of the Demo Shop today
  setup();
  (T.ai_usage ??= []).push({ business_id: 7, day: today, model: "m", calls: LIMITS.aiCallsPerDay });
  const a = await (await say("visitor-dddddddddddd", { text: "help" })).json();
  check(/limit/.test(a.replies[0].body), "AI cap: " + a.replies[0].body);
  // Per network
  setup();
  T.demo_hits = [];
  for (let i = 0; i < LIMITS.perNetwork; i++) await say(`visitor-${String(i).padStart(12, "e")}`, { text: "help" });
  const n = await (await say("visitor-ffffffffffff", { text: "help" })).json();
  check(/limit/.test(n.replies[0].body), "network limit: " + n.replies[0].body);
  check(whatsappCalls === 0, "nothing sent to WhatsApp");
});

Deno.test("try-bot: AI out -> example messages get a marked SAMPLE reply (nothing saved); other text keeps the limit message", async () => {
  setup();
  const r = await (await say("visitor-offline-00001", { text: "10 bottle 2000 poora paid" })).json();
  check(/SAMPLE/.test(r.replies[0].body) && /10 Bottle/.test(r.replies[1].body) && r.replies[1].buttons[0].id === "offline:save", "sample: " + JSON.stringify(r).slice(0, 300));
  const s2 = await (await say("visitor-offline-00001", { tap: { id: "offline:save", title: "✅ Save" } })).json();
  check(/Sample/.test(s2.replies[0].body), "sample save: " + s2.replies[0].body);
  check(!T.sales.some((x: any) => x.business_id === 7 && x.id !== 901), "nothing saved");
  const o = await (await say("visitor-offline-00001", { text: "5 mug 600 paid" })).json();
  check(/limit|credits/i.test(o.replies[0].body) && /example buttons/.test(o.replies.at(-1).body), "other text: " + JSON.stringify(o.replies));
  check(whatsappCalls === 0, "nothing sent to WhatsApp");
});
