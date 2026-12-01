// =====================================================================
// tests/reset_test.ts: the owner's "RESET EVERYTHING" (fake DB, fake WhatsApp, NO Gemini)
//   staff refused · [Nahi] cancels · wrong confirmation text cancels · after 10 minutes cancelled ·
//   the exact "RESET <name>" deletes only this business, after a backup · Demo Shop refused ·
//   dashboard: same rules · all 3 languages
// Run: ./tests/run-quick-tests.sh
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";
import { handle as dash, sha256 } from "../supabase/functions/dashboard-api/index.ts";
import { handle as tryBot } from "../supabase/functions/try-bot/index.ts";

const sent: { body: string; buttons: string[] }[] = [];
globalThis.fetch = (async (_i: any, init?: any) => {
  const b = JSON.parse(init.body);
  sent.push({ body: b.text?.body ?? b.interactive?.body?.text ?? "", buttons: (b.interactive?.action?.buttons ?? []).map((x: any) => x.reply.id) });
  return new Response(JSON.stringify({ messages: [{ id: "w" }] }));
}) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const last = () => sent.at(-1)!.body;
async function say(phone: string, text: string) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null } } as any, phone, { id: `w${Math.random()}`, type: "text", text: { body: text } });
}
async function tap(phone: string, id: string) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null } } as any, phone, { id: `w${Math.random()}`, type: "interactive", interactive: { button_reply: { id, title: "x" } } });
}
const OWNER = "910000000000", STAFF = "910000000002", OTHER = "910000000009";
function setup() {
  resetDb();
  sent.length = 0;
  T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: STAFF, active: true, language: "hinglish", language_chosen: true, held_message: null });
  T.businesses.push({ id: 2, name: "Sharma Sweets", short_description: null, whatsapp_phone_number_id: null, active: true });
  T.users.push({ id: 3, business_id: 2, name: "Sharma", role: "owner", phone: OTHER, active: true, language: "english", language_chosen: true, held_message: null });
  T.items.push({ id: 50, business_id: 2, name: "Ladoo Box", category: "sweets", aliases: [] });
  T.sales.push({ id: 900, business_id: 1, date: "2026-12-01", item_id: 3, variant_id: 13, quantity: 10, total: 2000, amount_paid: 500, balance_due: 1500, status: "active", sold_by_user_id: 1 });
  T.receivables.push({ id: 901, business_id: 1, sale_id: 900, customer_name: "Sharma ji", amount: 1500, amount_received: 0, status: "pending" });
  T.expenses.push({ id: 902, business_id: 1, amount: 200, category: "other" });
  T.sales.push({ id: 910, business_id: 2, date: "2026-12-01", item_id: 50, variant_id: 60, quantity: 3, total: 999, amount_paid: 999, balance_due: 0, status: "active", sold_by_user_id: 3 });
}
const biz1Rows = () => ["sales", "receivables", "expenses", "items", "variants"].map((t) => T[t].filter((r: any) => r.business_id === 1).length);

Deno.test("reset: staff refused; owner gets the warning with two buttons", async () => {
  setup();
  await say(STAFF, "reset sab");
  check(/sirf owner/.test(last()), "staff: " + last());
  check(biz1Rows().every((n) => n > 0), "nothing deleted");
  await say(OWNER, "sab data delete karo");
  check(/SAARA data/.test(last()) && /Rahega/.test(last()), "warning: " + last());
  check(JSON.stringify(sent.at(-1)!.buttons) === JSON.stringify(["q:0:0:no", "q:0:0:yes"]), "buttons");
  await tap(STAFF, "q:0:0:yes");
  check(/sirf owner/.test(last()) && !T.users.find((u: any) => u.id === 2).reset_ask, "staff tapping the button refused");
});

Deno.test("reset: [Nahi] cancels; wrong text cancels; nothing deleted", async () => {
  setup();
  await say(OWNER, "reset sab");
  await tap(OWNER, "q:0:0:no");
  check(/Reset cancel/.test(last()), "no: " + last());
  await say(OWNER, "reset sab");
  await tap(OWNER, "q:0:0:yes");
  check(/RESET Print Guru/.test(last()), "asks to type: " + last());
  await say(OWNER, "RESET Print");
  check(/Reset cancel/.test(last()), "wrong text cancels: " + last());
  await say(OWNER, "RESET Print Guru");
  check(/pehle "reset sab"/.test(last()), "after a cancel the text alone does nothing: " + last());
  check(biz1Rows().every((n) => n > 0) && !(T.business_backups ?? []).length, "nothing deleted, no backup");
});

Deno.test("reset: after 10 minutes the confirmation is refused", async () => {
  setup();
  await say(OWNER, "reset sab");
  await tap(OWNER, "q:0:0:yes");
  T.users[0].reset_ask = new Date(Date.now() - 1000).toISOString();
  await say(OWNER, "RESET Print Guru");
  check(/10 minute ho gaye/.test(last()), "expired: " + last());
  check(biz1Rows().every((n) => n > 0), "nothing deleted");
});

Deno.test("reset: exact text (any capitals) -> backup, only this business deleted, people kept", async () => {
  setup();
  await say(OWNER, "reset everything");
  await tap(OWNER, "q:0:0:yes");
  await say(OWNER, "  reset   PRINT guru ");
  check(/Sab data hata diya/.test(last()), "done: " + last());
  check(biz1Rows().every((n) => n === 0), "business 1 empty: " + biz1Rows());
  check(T.users.filter((u: any) => u.business_id === 1).length === 2, "team kept");
  check(T.sales.some((s: any) => s.business_id === 2) && T.items.some((i: any) => i.business_id === 2), "business 2 untouched");
  const bk = T.business_backups?.[0];
  check(bk && bk.business_id === 1 && bk.created_by === 1 && bk.reason === "reset_whatsapp" && bk.data.sales.length === 1 && bk.data.receivables.length === 1, "backup: " + JSON.stringify(bk?.counts));
});

Deno.test("reset: English and Hindi; help lists it for owners only", async () => {
  setup();
  await say(OTHER, "reset everything");
  check(/ALL of your business's data/.test(last()), "English warning: " + last());
  await tap(OTHER, "q:0:0:yes");
  check(/RESET Sharma Sweets/.test(last()), "English ask");
  await say(OTHER, "RESET Sharma Sweets");
  check(/All data deleted/.test(last()) && !T.sales.some((s: any) => s.business_id === 2) && T.sales.some((s: any) => s.business_id === 1), "business 2 reset only");
  T.users[0].language = "hindi";
  await say(OWNER, "सारा डेटा हटाओ");
  check(/सारा डेटा हमेशा के लिए/.test(last()), "Hindi warning: " + last());
  await say(OWNER, "help");
  check(/reset sab/.test(last()), "owner help");
  await say(STAFF, "help");
  check(!/reset/.test(last()), "staff help has no reset");
});

Deno.test("reset: Demo Shop refused in the web chat; dashboard needs owner + exact text, never demo", async () => {
  setup();
  T.businesses.push({ id: 7, name: "Demo Shop", short_description: null, whatsapp_phone_number_id: null, active: false, is_demo: true });
  T.users.push({ id: 70, business_id: 7, name: "Rohit", role: "owner", phone: "demo:owner", active: true, language: "hinglish", language_chosen: true });
  T.items.push({ id: 71, business_id: 7, name: "Jug", category: "x", aliases: [] });
  const r = await (await tryBot(new Request("https://x/try-bot", { method: "POST", body: JSON.stringify({ visitor: "visitor-reset-000001", text: "reset sab" }) }))).json();
  check(/Demo Shop har raat/.test(r.replies[0].body), "demo refused: " + r.replies[0].body);
  check(T.items.some((i: any) => i.business_id === 7), "demo untouched");
  // Dashboard: a real owner session
  const sess = async (userId: number, biz: number) => { const s = crypto.randomUUID() + crypto.randomUUID(); T.dashboard_sessions.push({ id: Math.random(), business_id: biz, user_id: userId, session_hash: await sha256(s), expires_at: new Date(Date.now() + 1e7).toISOString() }); return s; };
  const reset = (s: string, confirm: string) => dash(new Request("https://x/dashboard-api/reset", { method: "POST", headers: { Authorization: "Bearer " + s }, body: JSON.stringify({ confirm }) }));
  const owner = await sess(1, 1);
  check((await reset(owner, "RESET Sharma Sweets")).status === 400, "another business's name refused");
  check(biz1Rows().every((n) => n > 0), "nothing deleted");
  check((await reset(await sess(70, 7), "RESET Demo Shop")).status === 403, "demo refused");
  T.users[1].role = "sales_stock";
  check((await reset(await sess(2, 1), "RESET Print Guru")).status === 401, "staff refused");
  const ok = await reset(owner, "reset print guru");
  check(ok.status === 200 && biz1Rows().every((n) => n === 0), "owner reset " + ok.status);
  check(T.sales.some((s: any) => s.business_id === 2) && T.items.some((i: any) => i.business_id === 7), "others untouched");
  check(T.business_backups.at(-1).reason === "reset_dashboard", "backup logged");
});
