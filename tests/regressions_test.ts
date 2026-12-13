// =====================================================================
// tests/regressions_test.ts: every case in tests/regressions/*.json is replayed through the REAL bot code.
// Fake DB; the AI's answer is the one recorded in the case ("ai"), so this tests OUR code, fast, no key.
// A case: { name, source, as: "owner"|"staff", gst_registered, costs: {item: cost}, items: [{name, cost}],
//           text, photo_supplier, ai, taps: [button titles, in order], expect: { contains: [], not_contains: [] } }
// Make one from a logged failure: deno run -A scripts/signal_to_test.ts <signal id>
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { rememberPhotoBill } from "../supabase/functions/whatsapp-webhook/extract.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";

const sent: { body: string; ids: string[]; titles: string[] }[] = [];
let aiAnswer: unknown = null;
globalThis.fetch = (async (input: any, init?: any) => {
  if (String(input).includes("generativelanguage")) {
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(aiAnswer) }] } }], usageMetadata: {} }));
  }
  const b = JSON.parse(init.body);
  const choices = b.interactive?.action?.buttons?.map((x: any) => x.reply) ?? b.interactive?.action?.sections?.[0]?.rows ?? [];
  sent.push({ body: b.text?.body ?? b.interactive?.body?.text ?? "", ids: choices.map((c: any) => c.id), titles: choices.map((c: any) => c.title) });
  return new Response(JSON.stringify({ messages: [{ id: `w${sent.length}` }] }));
}) as typeof fetch;
const PHONES = { owner: "910000000000", staff: "910000000002" };
async function send(phone: string, msg: Record<string, unknown>) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null, gst_registered: business!.gst_registered ?? null } } as any, phone, { id: `w${Math.random()}`, ...msg });
}

const dir = new URL("./regressions/", import.meta.url);
const cases = [...Deno.readDirSync(dir)].filter((f) => f.name.endsWith(".json")).map((f) => f.name).sort();

for (const file of cases) {
  const c = JSON.parse(Deno.readTextFileSync(new URL(file, dir)));
  Deno.test(`regression ${file}: ${c.name}`, async () => {
    if (!c.ai) throw new Error(`${file}: no recorded AI answer ("ai"): fill it in (see the script's notes)`);
    if (!c.expect?.contains?.length) throw new Error(`${file}: no expectations yet ("expect.contains"): write what the right reply must show`);
    resetDb(); sent.length = 0;
    T.businesses[0].gst_registered = c.gst_registered ?? true;
    if (c.as === "staff") T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: PHONES.staff, active: true, language: "hinglish", language_chosen: true, held_message: null });
    let id = 100;
    for (const it of c.items ?? []) {
      id++;
      T.items.push({ id, business_id: 1, name: it.name, category: it.name.toLowerCase(), stock_qty: 0, aliases: [] });
      T.variants.push({ id: id + 100, business_id: 1, item_id: id, name: "General", is_general: true, cost_price: it.cost ?? null, stock_qty: 0, stock_set_at: null, active: true });
    }
    for (const [name, cost] of Object.entries(c.costs ?? {})) {
      const it = T.items.find((x) => x.name === name);
      if (!it) throw new Error(`${file}: no item ${name}`);
      T.variants.find((v) => v.item_id === it.id)!.cost_price = cost;
    }
    aiAnswer = c.ai;
    const phone = PHONES[c.as === "staff" ? "staff" : "owner"];
    const msgId = `wreg-${file}`;
    if (c.photo_supplier !== undefined) rememberPhotoBill(msgId, { supplier: c.photo_supplier, bill_no: null, bill_date: null, lines: [] });
    await send(phone, { id: msgId, type: "text", text: { body: c.text } });
    for (const title of c.taps ?? []) {
      const m = [...sent].reverse().find((x) => x.titles.includes(title));
      if (!m) throw new Error(`${file}: no button "${title}" (last reply: ${sent.at(-1)?.body})`);
      await send(phone, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: m.ids[m.titles.indexOf(title)], title } } });
    }
    const reply = sent.at(-1)!.body;
    const bad = [
      ...(c.expect.contains ?? []).filter((x: string) => !reply.includes(x)).map((x: string) => `missing: ${x}`),
      ...(c.expect.not_contains ?? []).filter((x: string) => reply.includes(x)).map((x: string) => `should not show: ${x}`),
    ];
    if (bad.length) throw new Error(`${file}\n${bad.join("\n")}\n--- last reply:\n${reply}`);
  });
}
