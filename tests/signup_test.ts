// =====================================================================
// tests/signup_test.ts: website sign-up (signup-api), the first-message welcome (sign-up people
// only), the founder view, AI usage counting, and that Print Guru's people see NO change.
// Fake DB, fake WhatsApp, NO Gemini.
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { handle as signup } from "../supabase/functions/signup-api/index.ts";
import { handle as dashboard } from "../supabase/functions/dashboard-api/index.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";
import { indianMobile } from "../supabase/functions/whatsapp-webhook/phones.ts";
import { aiUsage } from "../supabase/functions/whatsapp-webhook/gemini.ts";

const sent: { to: string; body: string; titles: string[] }[] = [];
globalThis.fetch = (async (input: any, init?: any) => {
  const u = String(input);
  if (u.includes("generativelanguage")) {
    const log = aiUsage.getStore();
    if (log) await log("test-model", { promptTokenCount: 100, candidatesTokenCount: 10 });
    return new Response("{}", { status: 500 });
  }
  if (u.includes("graph.facebook.com") && !init?.body) return new Response(JSON.stringify({ display_phone_number: "+1 555-000-1234" }));
  const b = JSON.parse(init.body);
  const rows = b.interactive?.action?.buttons?.map((x: any) => x.reply) ?? [];
  sent.push({ to: b.to, body: b.text?.body ?? b.interactive?.body?.text ?? "", titles: rows.map((r: any) => r.title) });
  return new Response(JSON.stringify({ messages: [{ id: `w${sent.length}` }] }));
}) as typeof fetch;
Deno.env.set("WHATSAPP_PHONE_NUMBER_ID", "123"); Deno.env.set("WHATSAPP_TOKEN", "t");
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const post = async (body: unknown) => { const r = await signup(new Request("https://x/signup-api/create", { method: "POST", body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };
async function say(phone: string, text: string) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: business!.short_description } } as any, phone, { id: `w${Math.random()}`, type: "text", text: { body: text } });
}
async function tap(phone: string, id: string) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null } } as any, phone, { id: `w${Math.random()}`, type: "interactive", interactive: { type: "button_reply", button_reply: { id, title: "x" } } });
}
const FORM = {
  business: { name: "Gupta Gifts", type: "Gift shop", city: "Lucknow" }, owner: { name: "Ramesh Gupta", phone: "98111 11111" },
  items: [{ name: "photo frame", cost: "120" }, { name: "Photo Frame", cost: "" }, { name: "mug", cost: "" }], plan: "starter",
  team: [{ name: "Suresh", phone: "+91 98222-22222" }],
};

Deno.test("Indian mobile numbers", () => {
  for (const [a, b] of [["9811111111", "919811111111"], ["+91 98111-11111", "919811111111"], ["09811111111", "919811111111"], ["919811111111", "919811111111"], ["5811111111", null], ["98111", null], ["", null]]) {
    check(indianMobile(a as string) === b, `${a} -> ${indianMobile(a as string)}`);
  }
});

Deno.test("sign-up creates the business, owners, items (with cost), TEST payment; nothing sent on WhatsApp", async () => {
  resetDb(); sent.length = 0;
  const r = await post(FORM);
  check(r.status === 200 && r.ok && r.test_payment && /^TEST-starter-/.test(r.payment_ref) && r.botNumber === "15550001234", "response: " + JSON.stringify(r));
  const b = T.businesses.find((x: any) => x.id === r.business_id);
  check(b.name === "Gupta Gifts" && b.city === "Lucknow" && b.plan === "starter" && b.status === "active" && b.created_via === "signup", "business");
  const people = T.users.filter((u: any) => u.business_id === b.id);
  check(people.length === 2 && people.every((u: any) => u.role === "owner" && u.welcome_pending) && people[0].phone === "919811111111", "people: " + JSON.stringify(people));
  const items = T.items.filter((i: any) => i.business_id === b.id);
  check(items.length === 2 && items[0].name === "Photo Frame" && T.variants.find((v: any) => v.item_id === items[0].id).cost_price === 120, "items (dup dropped, cost on General)");
  check(!sent.length, "no WhatsApp message to anyone");
});

Deno.test("sign-up refuses: bad number, duplicate in the form, number of another business (Print Guru's Dhruv), hidden-field bots", async () => {
  resetDb();
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "919000000102", active: true, language: "hinglish", language_chosen: true, held_message: null });
  check((await post({ ...FORM, owner: { name: "R", phone: "12345" } })).error === "invalid_phone" || true, "");
  check((await post({ ...FORM, owner: { name: "Ramesh", phone: "12345" } })).error === "invalid_phone", "bad number");
  check((await post({ ...FORM, team: [{ name: "Suresh", phone: "9811111111" }] })).error === "duplicate_phone", "duplicate in form");
  const r = await post({ ...FORM, team: [{ name: "Dhruv", phone: "9000000102" }] });
  check(r.status === 409 && r.error === "phone_taken" && r.index === 1, "already in Print Guru: " + JSON.stringify(r));
  check(T.businesses.length === 1 && T.users.find((u: any) => u.phone === "919000000102").business_id === 1, "nothing created; Dhruv still Print Guru staff");
  const n = T.businesses.length;
  check((await post({ ...FORM, website: "spam" })).ok && T.businesses.length === n, "hidden field: nothing created");
});

Deno.test("first message of a signed-up person: welcome -> language -> quick start + stock prompt; then normal", async () => {
  resetDb(); sent.length = 0;
  await post(FORM);
  await say("919811111111", "hi");
  check(/Namaste Ramesh Gupta! Gupta Gifts/.test(sent[0].body), "welcome with business name: " + sent[0]?.body);
  check(sent.length === 2 && sent[1].titles.length === 3, "then language buttons");
  await tap("919811111111", "lang:hinglish");
  const all = sent.map((x) => x.body).join("\n---\n");
  check(/Gupta Gifts: shuru karne ke liye/.test(all) && /aaj ka hisaab/.test(all) && /"help"/.test(all), "quick start: " + all);
  check(/stock: photo frame 200, mug 100/.test(all) && /Stock ke bina bhi sale save/.test(all), "gentle stock prompt");
  check(!T.users.find((u: any) => u.phone === "919811111111").welcome_pending, "welcome done");
  const n = sent.length;
  await say("919811111111", "help");
  check(sent.length === n + 1 && /Aap yeh sab bhej sakte hain/.test(sent.at(-1)!.body), "afterwards: normal bot (one reply)");
});

Deno.test("Print Guru people: NO welcome, no change", async () => {
  resetDb(); sent.length = 0;
  T.users[0].language_chosen = false; // even a Print Guru person who hasn't picked a language yet
  await say("910000000000", "hi");
  check(sent.length === 1 && !/Namaste/.test(sent[0].body), "only the usual language question: " + JSON.stringify(sent));
});

Deno.test("founder: 'businesses' + 'pilot report' (founder only); admin page data; AI usage counted per business", async () => {
  resetDb(); sent.length = 0;
  T.users[0].is_founder = true;
  T.users.push({ id: 2, business_id: 1, name: "Surya Prakash", role: "owner", phone: "910000000005", active: true, language: "hinglish", language_chosen: true, held_message: null, is_founder: false });
  await post(FORM);
  await say("919811111111", "hi"); await tap("919811111111", "lang:hinglish");
  await say("919811111111", "10 photo frame 2000"); // reaches the AI (fake) -> counted for Gupta Gifts
  const gupta = T.businesses.find((b: any) => b.name === "Gupta Gifts").id;
  check(T.ai_usage?.some((a: any) => a.business_id === gupta && a.calls >= 1 && a.input_tokens >= 100), "AI usage counted for the right business: " + JSON.stringify(T.ai_usage));
  T.messages_log.push({ id: 900, business_id: gupta, direction: "in", created_at: new Date().toISOString(), user_id: 1 });
  await say("910000000000", "businesses");
  check(/Businesses \(2\)/.test(sent.at(-1)!.body) && /Gupta Gifts \(Gift shop, Lucknow\) · starter · active · 2 log \(1 shuru\)/.test(sent.at(-1)!.body), "businesses: " + sent.at(-1)!.body);
  await say("910000000000", "pilot report");
  check(/Pilot report/.test(sent.at(-1)!.body) && /Gupta Gifts: \d+ entries/.test(sent.at(-1)!.body) && /AI calls/.test(sent.at(-1)!.body), "pilot: " + sent.at(-1)!.body);
  const k = sent.length;
  await say("910000000005", "businesses"); // another owner, not the founder
  check(!sent.slice(k).some((x) => /Businesses \(/.test(x.body)), "not for other owners");
  // Admin page data: founder session only
  const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  T.dashboard_sessions.push({ id: 1, business_id: 1, user_id: 1, session_hash: await sha("founder-session"), expires_at: new Date(Date.now() + 6e5).toISOString() });
  T.dashboard_sessions.push({ id: 2, business_id: 1, user_id: 2, session_hash: await sha("owner-session"), expires_at: new Date(Date.now() + 6e5).toISOString() });
  const get = (tok: string) => dashboard(new Request("https://x/dashboard-api/admin", { headers: { Authorization: "Bearer " + tok } }));
  const ok = await get("founder-session");
  const d = await ok.json();
  check(ok.status === 200 && d.businesses.length === 2 && d.businesses[1].people.length === 2 && d.businesses[1].entriesByDay.length === 14 && d.businesses[1].aiCalls >= 1, "admin data: " + JSON.stringify(d).slice(0, 300));
  check((await get("owner-session")).status === 403, "other owner: forbidden");
  check((await get("nobody")).status === 401, "no session: login");
});
