// =====================================================================
// tests/tenant_test.ts: two businesses must never see or change each other's data.
// Fake database (tests/fake_db.ts), fake WhatsApp, NO Gemini.
// Run: ./tests/run-quick-tests.sh   (needs the import map that swaps db.ts for the fake)
// =====================================================================
// deno-lint-ignore-file no-explicit-any

import { resetDb, T } from "./fake_db.ts";
import { findUserByPhone, forBusiness } from "../supabase/functions/whatsapp-webhook/tenant.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";

const FN_DIR = new URL("../supabase/functions/whatsapp-webhook/", import.meta.url).pathname;

// Fake WhatsApp: capture what the bot would send
const sent: { to: string; body: string }[] = [];
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes("graph.facebook.com")) throw new Error("unexpected network call: " + url);
  const b = JSON.parse(init.body);
  sent.push({ to: b.to, body: b.text?.body ?? b.interactive?.body?.text ?? "" });
  return new Response(JSON.stringify({ messages: [{ id: `wamid.out${sent.length}` }] }));
}) as typeof fetch;

const A_PHONE = "910000000000", B_PHONE = "910000000099";

// Two businesses, each with a user, an item called "Bottle", and a sale waiting for "Save"
function setupTwoBusinesses() {
  resetDb();
  sent.length = 0;
  T.businesses.push({ id: 2, name: "Sharma Sweets", short_description: "a sweet shop in Jaipur", whatsapp_phone_number_id: null, active: true });
  T.users.push({ id: 2, business_id: 2, name: "Sharma", role: "owner", phone: B_PHONE, active: true,
    language: "hinglish", language_chosen: true, held_message: null, default_channel: "owner_direct" });
  T.items.push({ id: 50, business_id: 2, name: "Ladoo Box", category: "sweets" }, { id: 51, business_id: 2, name: "Bottle", category: "bottle" });
  T.variants.push({ id: 60, business_id: 2, item_id: 50, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
  const waiting = (id: number, business_id: number, user_id: number, item: string) => ({
    id, business_id, user_id, entry_type: "sale", status: "awaiting", created_at: new Date().toISOString(),
    extracted_json: {
      entries: [], question: null, asked: { kind: "confirm", index: -1 }, shown: "", original_text: "", replies: [],
      source_message_ids: [], previous_id: null,
      sales: [{ item_id: business_id === 1 ? 1 : 50, variant_id: business_id === 1 ? 11 : 60, item_name: item, quantity: 10, unit_price: 200, total: 2000, amount_paid: 2000, balance_due: 0,
        due_date: null, sale_date: null, customer_name: null, customer_phone: null, channel: "owner_direct", notes: null }],
    },
  });
  T.pending_entries.push(waiting(10, 1, 1, "Bottle"), waiting(20, 2, 2, "Ladoo Box"));
}
async function userFor(phone: string) {
  const { user, business } = await findUserByPhone(phone, null);
  if (!user || !business) throw new Error("not registered: " + phone);
  return { ...user, biz: { name: business.name, description: business.short_description } };
}
const tap = async (phone: string, id: string) =>
  await handleUserMessage(await userFor(phone), phone, { id: `wamid.in${Math.random()}`, type: "interactive", interactive: { type: "button_reply", button_reply: { id, title: "✅ Save" } } });
const status = (id: number) => T.pending_entries.find((p) => p.id === id)?.status;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };

Deno.test("code check: only tenant.ts talks to the database directly", async () => {
  const bad: string[] = [];
  for await (const f of Deno.readDir(FN_DIR)) {
    if (!f.name.endsWith(".ts") || f.name === "tenant.ts" || f.name === "db.ts") continue;
    const src = await Deno.readTextFile(FN_DIR + f.name);
    if (/supabase\s*\.\s*from\s*\(/.test(src)) bad.push(`${f.name}: calls supabase.from(...)`);
    if (/from\s+["']\.\/db\.ts["']/.test(src)) bad.push(`${f.name}: imports db.ts`);
  }
  check(!bad.length, "Queries that skip the business filter:\n" + bad.join("\n"));
});

Deno.test("forBusiness: reads only its own rows", async () => {
  setupTwoBusinesses();
  const { data: a } = await forBusiness(1).from("items").select("id, name");
  const { data: b } = await forBusiness(2).from("items").select("id, name");
  check(a.length === 5 && a.every((r: any) => r.id < 50), "business 1 sees: " + JSON.stringify(a));
  check(b.length === 2 && b.every((r: any) => r.id >= 50), "business 2 sees: " + JSON.stringify(b));
  // Even asking for the other business's row by its id returns nothing
  const { data: peek } = await forBusiness(1).from("pending_entries").select("id").eq("id", 20).maybeSingle();
  check(peek === null, "business 1 could read business 2's pending entry");
});

Deno.test("forBusiness: can't change or delete another business's rows", async () => {
  setupTwoBusinesses();
  const { data: changed } = await forBusiness(1).from("pending_entries").update({ status: "expired" }).eq("id", 20).select("id");
  check(changed.length === 0 && status(20) === "awaiting", "business 1 changed business 2's entry");
  await forBusiness(1).from("items").delete().eq("id", 50);
  check(T.items.some((i) => i.id === 50), "business 1 deleted business 2's item");
});

Deno.test("forBusiness: inserts are stamped with the business; writing for another business is refused", async () => {
  setupTwoBusinesses();
  const { data: row } = await forBusiness(2).from("messages_log").insert({ user_id: 2, direction: "in", type: "text" }).select("id").single();
  check(T.messages_log.find((r) => r.id === row.id)?.business_id === 2, "insert not stamped with business 2");
  let refused = false;
  try { forBusiness(1).from("items").insert({ business_id: 2, name: "Hack" }); } catch { refused = true; }
  check(refused, "business 1 could insert a row for business 2");
  // And the database rule: business 1 can't write a log line for business 2's user
  const { error } = await forBusiness(1).from("messages_log").insert({ user_id: 2, direction: "in", type: "text" });
  check(!!error, "a business 1 row pointing at business 2's user was accepted");
});

Deno.test("phone -> user + business; inactive business or wrong WhatsApp number = not registered", async () => {
  setupTwoBusinesses();
  const a = await findUserByPhone(A_PHONE, null), b = await findUserByPhone(B_PHONE, null);
  check(a.user?.business_id === 1 && a.business?.name === "Print Guru", "A: " + JSON.stringify(a));
  check(b.user?.business_id === 2 && b.business?.name === "Sharma Sweets", "B: " + JSON.stringify(b));
  check((await findUserByPhone("919999999999", null)).user === null, "unknown phone found");
  T.businesses[1].whatsapp_phone_number_id = "222";
  check((await findUserByPhone(B_PHONE, "111")).user === null, "B accepted on another business's WhatsApp number");
  check((await findUserByPhone(B_PHONE, "222")).user?.id === 2, "B refused on its own WhatsApp number");
  T.businesses[1].active = false;
  check((await findUserByPhone(B_PHONE, "222")).user === null, "user of an inactive business accepted");
});

Deno.test("conversation: tapping Save with another business's entry id does nothing to it", async () => {
  setupTwoBusinesses();
  await tap(B_PHONE, "s:10"); // business 2's user tries business 1's entry
  check(status(10) === "awaiting", "business 2's tap changed business 1's entry");
  check(status(20) === "awaiting", "business 2's own entry changed");
  check(sent.at(-1)?.to === B_PHONE && !/Confirm ho gaya/.test(sent.at(-1)!.body), "B was told: " + sent.at(-1)?.body);
  await tap(A_PHONE, "s:10"); // the real owner saves it
  check(status(10) === "confirmed" && status(20) === "awaiting", "A's save went wrong");
  // Every logged message belongs to its own business
  const wrong = T.messages_log.filter((m) => m.business_id !== T.users.find((u) => u.id === m.user_id)?.business_id);
  check(wrong.length === 0, "log rows under the wrong business: " + JSON.stringify(wrong));
  check(T.messages_log.some((m) => m.business_id === 2) && T.messages_log.some((m) => m.business_id === 1), "both businesses should have log rows");
});
