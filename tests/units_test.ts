// =====================================================================
// tests/units_test.ts: Indian quantity words (code, not AI), packs (peti/box/... asked once,
// remembered per item; owner can set), and no "?" for a missing value. Fake DB, NO Gemini.
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { expandUnits, wordsToDigits } from "../supabase/functions/whatsapp-webhook/numbers.ts";
import { applyPacks, packSetting } from "../supabase/functions/whatsapp-webhook/packs.ts";
import { shortLine } from "../supabase/functions/whatsapp-webhook/messages.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";

const sent: { to: string; body: string }[] = [];
globalThis.fetch = (async (input: any, init?: any) => {
  if (String(input).includes("generativelanguage")) return new Response("{}", { status: 500 }); // no AI here
  const b = JSON.parse(init.body);
  sent.push({ to: b.to, body: b.text?.body ?? b.interactive?.body?.text ?? "" });
  return new Response(JSON.stringify({ messages: [{ id: `w${sent.length}` }] }));
}) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
async function say(phone: string, text: string) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null } } as any, phone, { id: `w${Math.random()}`, type: "text", text: { body: text } });
}

Deno.test("units: darjan/dozen 12, aadha 6, jodi/pair 2, gross 144, sau 100 (founder's test sentence)", () => {
  const cases: [string, string][] = [
    ["sharma ji ko 1 darjan mug diye 1800 ke, 1000 jama, baki udhar", "sharma ji ko 12 mug diye 1800 ke, 1000 jama, baki udhar"],
    ["शर्मा जी को 1 दर्जन मग दिया 1800 के", "शर्मा जी को 12 मग दिया 1800 के"],
    ["aadha darjan keychain", "6 keychain"], ["ek dozen", "12"], ["2 jodi bottle", "4 bottle"], ["ek pair thermos", "2 thermos"],
    ["1 gross pen", "144 pen"], ["do sau mug", "200 mug"], ["dhai sau", "250"], ["3 dozen", "36"],
    ["500 rupees", "500 rupees"], ["Dozenwala ko 5 mug", "Dozenwala ko 5 mug"],
  ];
  for (const [a, b] of cases) check(expandUnits(a) === b, `${a} -> ${expandUnits(a)} (want ${b})`);
});

Deno.test("'sau' inside a bigger spoken number stays one number ('saat thermos teen hazaar paanch sau' = 3500)", () => {
  const cases: [string, string][] = [
    ["saat thermos teen hazaar paanch sau mein pura payment", "7 thermos 3500 mein pura payment"],
    ["do hazaar paanch sau", "2500"], ["3 hazaar paanch sau", "3500"], ["ek lakh do sau", "100200"], ["दो हज़ार पांच सौ", "2500"],
    ["saadhe teen sau", "350"], ["paune do sau", "175"], ["sawa sau", "125"], ["dhai sau", "250"], ["do sau mug", "200 mug"],
  ];
  for (const [a, b] of cases) { const got = wordsToDigits(expandUnits(a)).text; check(got === b, `${a} -> ${got} (want ${b})`); }
});

Deno.test("packs: converted when known; asked when not; item before or after; unclear item left alone", () => {
  const items: any[] = [{ id: 3, name: "Bottle", category: "bottle", aliases: [], pack_sizes: { peti: 24 } }, { id: 1, name: "White Mug", category: "mug", aliases: [], pack_sizes: {} }];
  check(JSON.stringify(applyPacks("2 peti bottle 4800", items)) === JSON.stringify({ text: "48 bottle 4800" }), "2 peti bottle");
  check(JSON.stringify(applyPacks("bottle 3 peti bheji", items)) === JSON.stringify({ text: "bottle 72 bheji" }), "bottle 3 peti");
  const r: any = applyPacks("2 box white mug 1000", items);
  check(r.ask?.item.id === 1 && r.ask.unit === "box", "unknown box size -> ask: " + JSON.stringify(r));
  check(JSON.stringify(applyPacks("2 peti aaye", items)) === JSON.stringify({ text: "2 peti aaye" }), "no item -> unchanged");
  check(JSON.stringify(packSetting("bottle 1 peti = 24")) === JSON.stringify({ words: "bottle", unit: "peti", n: 24 }), "set A");
  check(JSON.stringify(packSetting("1 carton white mug = 36")) === JSON.stringify({ words: "white mug", unit: "carton", n: 36 }), "set B");
  check(JSON.stringify(packSetting("mug ki 1 dabba mein 12")) === JSON.stringify({ words: "mug", unit: "box", n: 12 }), "set C");
  check(packSetting("2 peti bottle 4800") === null, "a sale is not a setting");
});

Deno.test("pack question asked once, answer remembered for the item; owner can set; staff can't set", async () => {
  resetDb(); sent.length = 0;
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null });
  await say("910000000000", "2 peti bottle 4800 Sharma ji");
  check(/1 peti mein kitne Bottle\?/.test(sent.at(-1)!.body), "asks: " + sent.at(-1)!.body);
  check(T.users[0].pack_ask?.unit === "peti" && T.users[0].pack_ask?.item_id === 3, "waiting message kept");
  await say("910000000000", "24");
  check(sent.some((x) => /Bottle: 1 peti = 24/.test(x.body)), "remembered: " + sent.map((x) => x.body).join(" | "));
  check(T.items.find((i: any) => i.id === 3).pack_sizes.peti === 24 && !T.users[0].pack_ask, "saved on the item, question cleared");
  sent.length = 0;
  await say("910000000000", "white mug 1 carton = 36");
  check(/White Mug: 1 carton = 36/.test(sent.at(-1)!.body) && T.items.find((i: any) => i.id === 1).pack_sizes.carton === 36, "owner sets: " + sent.at(-1)!.body);
  await say("910000000002", "bottle 1 box = 10");
  check(/sirf owner/.test(sent.at(-1)!.body) && !T.items.find((i: any) => i.id === 3).pack_sizes.box, "staff can't set");
  // Asked once: a non-number reply drops the question
  await say("910000000000", "3 box white mug 900");
  check(/1 box mein kitne White Mug/.test(sent.at(-1)!.body), "asks for box");
  await say("910000000000", "chhodo");
  check(!T.users[0].pack_ask, "not asked again after a non-number reply");
});

Deno.test("no '?' for a missing value in a summary line", () => {
  const line = shortLine("hinglish", { item_id: 1, item_name: "White Mug", variant_id: 11, quantity: null, unit_price: null, total: 1800, amount_paid: null, customer_name: null } as any);
  check(!/\?/.test(line) && /^White Mug = ₹1,800/.test(line), line);
});
