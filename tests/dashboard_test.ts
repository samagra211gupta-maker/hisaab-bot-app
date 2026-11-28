// =====================================================================
// tests/dashboard_test.ts: the owner dashboard's login and data (fake DB, fake WhatsApp, NO Gemini).
// Run: ./tests/run-quick-tests.sh
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { handle, sha256 } from "../supabase/functions/dashboard-api/index.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";

Deno.env.set("DASHBOARD_URL", "https://dash.example/");
const sent: string[] = [];
globalThis.fetch = (async (_i: any, init?: any) => {
  const b = JSON.parse(init.body);
  sent.push(b.text?.body ?? b.interactive?.body?.text ?? "");
  return new Response(JSON.stringify({ messages: [{ id: "w" }] }));
}) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const API = "https://x/functions/v1/dashboard-api";
async function say(phone: string, text: string) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null } }, phone, { id: `w${Math.random()}`, type: "text", text: { body: text } });
}
const tokenFromLink = () => sent.at(-1)!.match(/#t=([A-Za-z0-9_-]+)/)?.[1] ?? "";
const login = (token: string) => handle(new Request(API + "/login", { method: "POST", body: JSON.stringify({ token }) }));
const data = (session: string, q = "") => handle(new Request(API + "/data" + q, { headers: { Authorization: "Bearer " + session } }));

function setup() {
  resetDb();
  sent.length = 0;
  T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null });
  T.businesses.push({ id: 2, name: "Sharma Sweets", short_description: null, whatsapp_phone_number_id: null, active: true });
  T.users.push({ id: 3, business_id: 2, name: "Sharma", role: "owner", phone: "910000000009", active: true, language: "hinglish", language_chosen: true, held_message: null });
  T.items.push({ id: 50, business_id: 2, name: "Ladoo Box", category: "sweets" });
  T.variants.push({ id: 60, business_id: 2, item_id: 50, name: "General", is_general: true, stock_qty: 0, active: true });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  T.sales.push({ id: 900, business_id: 1, date: today, item_id: 3, variant_id: 13, quantity: 10, total: 2000, amount_paid: 2000, balance_due: 0, status: "active", sold_by_user_id: 1, cost_price_at_sale: 120 });
  T.sales.push({ id: 901, business_id: 2, date: today, item_id: 50, variant_id: 60, quantity: 3, total: 999, amount_paid: 999, balance_due: 0, status: "active", sold_by_user_id: 3 });
}

Deno.test("owner: 'dashboard' -> link -> login once -> this business's data only", async () => {
  setup();
  await say("910000000000", "dashboard");
  check(/https:\/\/dash\.example\/#t=/.test(sent.at(-1)!), "link sent: " + sent.at(-1));
  check(T.dashboard_tokens.length === 1 && T.dashboard_tokens[0].token_hash !== tokenFromLink(), "only the hash is stored");
  const tok = tokenFromLink();
  const r = await login(tok);
  check(r.status === 200, "login " + r.status);
  const { session } = await r.json();
  check((await login(tok)).status === 401, "a link works only once");
  const d = await (await data(session)).json();
  check(d.cards.sales === 2000 && d.cards.salesCount === 1, "only business 1's sales: " + JSON.stringify(d.cards));
  check(d.cards.profit === 800, "profit (owner): " + d.cards.profit);
  check(d.cards.purchases === 0, "purchases in the period: " + d.cards.purchases);
  T.variants.find((v: any) => v.id === 13).stock_qty = 190; T.variants.find((v: any) => v.id === 13).cost_price = 80; T.variants.find((v: any) => v.id === 13).stock_set_at = "x";
  T.purchases.push({ id: 950, business_id: 1, supplier_name: "Sharma Traders", bill_date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }), total: 8000 });
  const d2 = await (await data(session)).json();
  check(d2.cards.stockValue === 15200, "stock value 190 × ₹80: " + d2.cards.stockValue);
  check(d2.cards.purchases === 8000, "purchases ₹8,000: " + d2.cards.purchases);
  check(d2.stock.find((x: any) => x.item === "Bottle").value === 15200, "Value column");
  check(!JSON.stringify(d).includes("Ladoo"), "nothing from business 2");
  check(T.dashboard_sessions[0].session_hash === await sha256(session), "only the session hash is stored");
});

Deno.test("staff get no link; a removed / demoted owner loses access; bad or expired tokens refused", async () => {
  setup();
  await say("910000000002", "dashboard");
  check(/sirf owner/.test(sent.at(-1)!) && T.dashboard_tokens.length === 0, "staff refused");
  await say("910000000000", "dashboard");
  const { session } = await (await login(tokenFromLink())).json();
  check((await data(session)).status === 200, "works");
  T.users[0].role = "sales_stock";
  check((await data(session)).status === 401, "demoted owner loses access at once");
  T.users[0].role = "owner";
  check((await data("not-a-session")).status === 401, "bad session");
  await say("910000000000", "dashboard");
  T.dashboard_tokens.at(-1).expires_at = new Date(Date.now() - 1000).toISOString();
  check((await login(tokenFromLink())).status === 401, "expired link refused");
});

Deno.test("each business sees only its own dashboard", async () => {
  setup();
  await say("910000000009", "dashboard");
  const { session } = await (await login(tokenFromLink())).json();
  const d = await (await data(session)).json();
  check(d.cards.sales === 999 && d.business === "Sharma Sweets", "business 2 sees its own: " + JSON.stringify(d.cards));
  check(!JSON.stringify(d.recentSales).includes("Bottle"), "no Print Guru sales");
});
