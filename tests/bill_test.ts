// =====================================================================
// tests/bill_test.ts: supplier bills use EVERY line, not only the goods (2026-12-13).
// Fake DB; the AI's answer is scripted (what Gemini returns for these bills), so these test OUR code:
//   Bill A (PDF, PRAKASH CREATIONS PC/131): 900 MUG @45 + CGST 2.5% + SGST 2.5% = ₹42,525
//   Bill B (handwritten, KDS, 5 Dec): 500 keychain @15 + 500 pen @13 + Courier 400 = ₹14,400;
//          "M/s Surya Art" is the BUYER, the supplier is KDS (header)
//   a plain bill: "100 bottle aaye 8000 ka bill" (nothing new shown)
// Texts are the real bills' read text (contact details removed).
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { billLine, chargeOf, isBuyerName, pickSupplier } from "../supabase/functions/whatsapp-webhook/purchase.ts";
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
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what + "\n--- sent:\n" + sent.map((x) => x.body + (x.titles.length ? ` [${x.titles.join(" | ")}]` : "")).join("\n---\n")); };
const OWNER = "910000000000", DHRUV = "910000000002";
async function send(phone: string, msg: Record<string, unknown>) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null, gst_registered: business!.gst_registered ?? null } } as any, phone, { id: `w${Math.random()}`, ...msg });
}
const say = (phone: string, text: string, id?: string) => send(phone, { type: "text", text: { body: text }, ...(id ? { id } : {}) });
const tap = (phone: string, title: string) => {
  const m = [...sent].reverse().find((x) => x.titles.includes(title));
  if (!m) throw new Error(`no button "${title}"`);
  return send(phone, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: m.ids[m.titles.indexOf(title)], title } } });
};
const answer = (bill: Record<string, unknown>, entries: Record<string, unknown>[]) => ({
  intent: "stock_received",
  target: { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null, question_kind: null, period: null },
  bill: { supplier_name: null, bill_total: null, bill_day: null, bill_month: null, ...bill },
  taken_back: [],
  entries: entries.map((e) => ({ entry_type: "stock_received", item_words: null, item_candidates: [], variant_words: null, quantity: null, unit_price: null, total: null,
    amount_paid: null, fully_paid: null, customer_name: null, due_day: null, due_month: null, due_in_days: null, sale_day: null, sale_month: null, expense_category: null, notes: null, ...e })),
});
const setCost = (itemId: number, cost: number) => { T.variants.find((v) => v.item_id === itemId)!.cost_price = cost; };
const last = () => sent.at(-1)!;

const BILL_A = `GSTIN : 09AAAAA0000A1Z5 Original Copy
 TAX INVOICE
 PRAKASH CREATIONS
Invoice No. : PC/131
Dated : 11-06-2026
Billed to : Shipped to :
PRINT GURU PRINT GURU
S.N. Description of Goods HSN/SAC Qty. Unit Price CGST CGST SGST SGST Amount
 1. MUG 6911 900.00 Pcs. 45.00 2.50 % 1,012.50 2.50 % 1,012.50 42,525.00
 Grand Total 900.00 Pcs. 42,525.00
Tax Rate Taxable Amt. CGST Amt. SGST Amt. Total Tax
5% 40,500.00 1,012.50 1,012.50 2,025.00`;

const BILL_B = `KDS
Date 5/Dec/26
M/s Surya Art
Lucknow
Particular Qty. Rate Amount
Metal keychain 500 15 7,500/-
Metal pen 500 13 6,500/-
Courier Charge 1 400/- 400/-
14,400`;

Deno.test("bill lines are sorted in code: goods / charge / tax / discount / round-off", () => {
  for (const w of ["Courier Charge", "Transport", "Freight", "Packing charges", "Loading", "bhada", "कूरियर"]) check(billLine(w) === "charge", w);
  for (const w of ["CGST", "SGST 2.5%", "IGST", "GST", "Total Tax"]) check(billLine(w) === "tax", w);
  check(billLine("Discount") === "discount" && billLine("Less: discount") === "discount", "discount");
  check(billLine("Round Off") === "round_off" && billLine("R/O") === "round_off", "round off");
  for (const w of ["MUG", "Metal keychain", "Metal pen", "T-SHIRTS", "HEAT PRESS MACHINE COMBO", "Water Bottle"]) check(billLine(w) === "item", w);
  check(chargeOf("Courier Charge").category === "courier_transport" && chargeOf("Courier Charge").label === "Courier", "courier");
  check(chargeOf("Packing charges").category === "packing", "packing");
});

Deno.test("supplier = who issued the bill; never 'M/s', 'Billed to', 'Party' or our own name", () => {
  check(isBuyerName("Surya Art", BILL_B, "Print Guru"), "M/s Surya Art is the buyer");
  check(!isBuyerName("KDS", BILL_B, "Print Guru"), "KDS is the supplier");
  check(isBuyerName("PRINT GURU", BILL_A, "Print Guru"), "our own name");
  check(isBuyerName("Raju Traders", "Billed to :\nRaju Traders\nAmount 500", "Print Guru"), "name on the line after 'Billed to :'");
  check(isBuyerName("Sharma Store", "Party : Sharma Store", "Print Guru"), "Party");
  check(pickSupplier(["Surya Art", "KDS"], BILL_B, "Print Guru") === "KDS", "first real candidate");
  check(pickSupplier(["Surya Art"], BILL_B, "Print Guru") === null, "only the buyer: none");
});

Deno.test("Bill B (KDS): courier -> expense, supplier KDS (not M/s Surya Art), Items ₹14,000 + Courier ₹400 = ₹14,400 ✓", async () => {
  resetDb(); sent.length = 0;
  T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] });
  T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: 13, stock_qty: 480, stock_set_at: null, active: true });
  setCost(4, 15);
  // The AI made the same mistakes as on 13 Dec: the buyer as supplier, the courier line as a goods line
  aiAnswer = answer({ supplier_name: "Surya Art", bill_total: 14400, bill_day: 5, bill_month: 12 }, [
    { item_words: "Metal keychain", item_candidates: ["Keychain"], quantity: 500, unit_price: 15, total: 7500 },
    { item_words: "Metal pen", item_candidates: ["Pen"], quantity: 500, unit_price: 13, total: 6500 },
    { item_words: "Courier Charge", quantity: 1, unit_price: 400, total: 400 },
  ]);
  rememberPhotoBill("wB", { supplier: "KDS", bill_no: null, bill_date: "5/Dec/26", lines: [] });
  await say(OWNER, BILL_B, "wB");
  const s = last().body;
  check(s.startsWith("📦 Stock aaya (KDS, 5 Dec):"), "supplier KDS");
  check(s.includes("+500 Keychain (₹15)") && s.includes("+500 Pen (₹13)") && !/Courier \(₹|\+1 Courier/.test(s), "two goods lines, courier not stock");
  check(s.includes("🚚 Courier ₹400 → kharcha"), "courier shown as expense");
  check(s.includes("Items ₹14,000 + Courier ₹400 = ₹14,400 ✓"), "breakdown adds up");
  check(!s.includes("⚠️"), "no warning");
  await tap(OWNER, "✅ Save");
  check(last().body.includes("🚚 Courier ₹400 kharche mein jud gaya"), "saved message mentions the expense");
  const p = T.purchases.at(-1)!;
  check(p.supplier_name === "KDS" && p.total === 14400, "purchase: KDS, owed 14,400");
  const e = T.expenses.find((x) => x.purchase_id === p.id);
  check(e?.amount === 400 && e.category === "courier_transport" && e.date === p.bill_date, "courier expense linked to the bill");
  check(T.purchase_items.length === 2, "only goods in stock");
});

Deno.test("Bill A (Prakash, GST registered): cost before GST, Items ₹40,500 + GST ₹2,025 = ₹42,525 ✓; ₹100 -> ₹45 pointed out", async () => {
  resetDb(); sent.length = 0;
  setCost(1, 100);
  aiAnswer = answer({ supplier_name: "PRAKASH CREATIONS", bill_total: 42525, bill_day: 11, bill_month: 6,
    taxes: [{ name: "CGST", rate_percent: 2.5, amount: 1012.5 }, { name: "SGST", rate_percent: 2.5, amount: 1012.5 }, { name: "Total Tax", rate_percent: null, amount: 2025 }] }, [
    { item_words: "MUG", item_candidates: ["White Mug", "Magic Mug"], quantity: 900, unit_price: 45, total: 42525 },
  ]);
  await say(OWNER, BILL_A);
  // "MUG" could be White Mug or Magic Mug: asked first (unchanged behaviour); pick White Mug
  if (!last().body.startsWith("📦")) await tap(OWNER, last().titles.find((x) => /White Mug/.test(x)) ?? "Doosra item");
  if (last().titles.includes("White Mug")) await tap(OWNER, "White Mug");
  const s = last().body;
  check(s.startsWith("📦 Stock aaya (PRAKASH CREATIONS, 11 Jun):"), "header");
  check(s.includes("+900 White Mug (₹45) ⚠️ (cost ₹100 → ₹45, bahut alag)"), "cost before GST, big change pointed out");
  check(s.includes("Items ₹40,500 + GST ₹2,025 = ₹42,525 ✓"), "breakdown (Total Tax counted once)");
  check(s.includes("🧾 GST ₹2,025: input credit"), "GST as input credit");
  check(!s.includes("Lines ka jod"), "no mismatch warning");
  check(last().titles.join("|") === "✅ Save|Purana cost rakho|❌ Cancel", "keep-old-cost button: " + last().titles.join("|"));
  await tap(OWNER, "Purana cost rakho");
  check(last().body.includes("(cost ₹100 hi rahega)"), "kept");
  await tap(OWNER, "✅ Save");
  const v = T.variants.find((x) => x.item_id === 1)!;
  check(v.stock_qty === 900 && v.cost_price === 100, "stock added, cost kept at ₹100");
  const p = T.purchases.at(-1)!;
  check(p.total === 42525 && p.breakdown.tax === 2025 && p.breakdown.gst_input_credit === true, "owed 42,525; GST recorded as input credit");
  check(T.expenses.length === 0, "GST is not an expense");
});

Deno.test("GST not set: the owner is asked once; 'Nahi' -> cost includes GST (₹45 -> ₹47.25)", async () => {
  resetDb(); sent.length = 0;
  T.businesses[0].gst_registered = null;
  aiAnswer = answer({ supplier_name: "PRAKASH CREATIONS", bill_total: 42525, taxes: [{ name: "CGST", rate_percent: 2.5, amount: 1012.5 }, { name: "SGST", rate_percent: 2.5, amount: 1012.5 }] }, [
    { item_words: "White Mug", item_candidates: ["White Mug"], quantity: 900, unit_price: 45 },
  ]);
  await say(OWNER, BILL_A.replace("MUG 6911", "White Mug 6911"));
  check(last().body.includes("Kya aapka business GST registered hai") && last().titles.join("|") === "Haan, GST registered|Nahi", "asked");
  await tap(OWNER, "Nahi");
  check(T.businesses[0].gst_registered === false, "answer saved on the business");
  const s = last().body;
  check(s.includes("+900 White Mug (₹47.25)") && s.includes("GST ₹2,025 item ke cost mein joda"), "cost with GST: " + s);
  check(s.includes("= ₹42,525 ✓"), "still adds up");
  await tap(OWNER, "✅ Save");
  check(T.variants.find((x) => x.item_id === 1)!.cost_price === 47.25, "cost saved with GST");
  // Next bill with GST: not asked again
  sent.length = 0;
  await say(OWNER, BILL_A.replace("MUG 6911", "White Mug 6911"));
  check(!sent.some((x) => x.body.includes("GST registered hai")), "asked only once");
});

Deno.test("staff (Dhruv) with a GST bill: no GST question, no costs shown, courier still an expense", async () => {
  resetDb(); sent.length = 0;
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: DHRUV, active: true, language: "hinglish", language_chosen: true, held_message: null });
  T.businesses[0].gst_registered = null;
  aiAnswer = answer({ supplier_name: "KDS", bill_total: 14400 }, [
    { item_words: "Keychain", item_candidates: ["Keychain"], quantity: 500, unit_price: 15, total: 7500 },
    { item_words: "Courier Charge", quantity: 1, unit_price: 400, total: 400 },
  ]);
  await say(DHRUV, "KDS\nKeychain 500 15 7,500\nCourier Charge 1 400 400\nCGST 2.5% 187.50\n14,400");
  const s = last().body;
  check(s.includes("+500 Keychain") && !s.includes("₹15") && !s.includes("Items ₹") && !s.includes("GST registered"), "staff: no costs, no GST question");
  check(s.includes("🚚 Courier ₹400 → kharcha"), "courier shown");
});

Deno.test("no supplier on a photo bill: 'Yeh bill kis supplier ka hai?', typed answer used", async () => {
  resetDb(); sent.length = 0;
  aiAnswer = answer({ supplier_name: "Surya Art", bill_total: 7500 }, [
    { item_words: "Keychain", item_candidates: ["Keychain"], quantity: 500, unit_price: 15, total: 7500 },
  ]);
  rememberPhotoBill("wC", { supplier: null, bill_no: null, bill_date: null, lines: [] });
  await say(OWNER, "M/s Surya Art\nKeychain 500 15 7,500\n7,500", "wC");
  check(last().body === "Yeh bill kis supplier ka hai? Naam likh kar bhejiye." && last().titles[0] === "Naam nahi pata", "asked");
  await say(OWNER, "KDS Lucknow");
  check(last().body.startsWith("📦 Stock aaya (KDS Lucknow"), "typed name used: " + last().body);
});

Deno.test("plain bill '100 bottle aaye 8000 ka bill': as before (no charges, no GST line)", async () => {
  resetDb(); sent.length = 0;
  aiAnswer = answer({ bill_total: 8000 }, [{ item_words: "bottle", item_candidates: ["Bottle"], quantity: 100 }]);
  await say(OWNER, "100 bottle aaye 8000 ka bill");
  const s = last().body;
  check(s === "📦 Stock aaya:\n+100 Bottle (₹80)\n\nBill total: ₹8,000 ✓\n\nSahi hai to ✅ Save dabaiye.", s);
  check(last().titles.join("|") === "✅ Save|❌ Cancel", "two buttons");
  await tap(OWNER, "✅ Save");
  check(T.purchases.at(-1)!.total === 8000 && T.expenses.length === 0, "saved, no expense");
});

Deno.test("doesn't add up: ASKED, never guessed ('Farak = kharcha' / 'Jod sahi' / Cancel); logged as a learning signal", async () => {
  resetDb(); sent.length = 0;
  aiAnswer = answer({ bill_total: 9000 }, [{ item_words: "bottle", item_candidates: ["Bottle"], quantity: 100, unit_price: 80 }]);
  await say(OWNER, "100 bottle 80 ke, bill 9000");
  check(last().body.startsWith("⚠️ Bill ki lines ka jod ₹8,000 aata hai, par bill total ₹9,000 likha hai (farak ₹1,000).") &&
    last().titles.join("|") === "Farak = kharcha|Jod ₹8,000 sahi|❌ Cancel", "asked: " + last().titles.join("|"));
  check(T.learning_signals.some((x) => x.kind === "total_mismatch" && x.details.diff === 1000), "mismatch logged");
  await tap(OWNER, "Farak = kharcha");
  check(last().body.includes("Items ₹8,000 + Farak ₹1,000 = ₹9,000 ✓") && !last().body.includes("⚠️"), last().body);
  // The other answer: the lines are right, the total was read wrong
  resetDb(); sent.length = 0;
  await say(OWNER, "100 bottle 80 ke, bill 9000");
  await tap(OWNER, "Jod ₹8,000 sahi");
  check(last().body.includes("Bill total: ₹8,000 ✓"), last().body);
  await tap(OWNER, "✅ Save");
  check(T.purchases.at(-1)!.total === 8000 && T.expenses.length === 0, "owed = the lines");
});

Deno.test("staff: a total that doesn't add up is logged, not asked (staff never see money)", async () => {
  resetDb(); sent.length = 0;
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: DHRUV, active: true, language: "hinglish", language_chosen: true, held_message: null });
  aiAnswer = answer({ bill_total: 9000 }, [{ item_words: "bottle", item_candidates: ["Bottle"], quantity: 100, unit_price: 80 }]);
  await say(DHRUV, "100 bottle 80 ke, bill 9000");
  check(last().body.startsWith("📦 Stock aaya:") && !last().body.includes("₹"), last().body);
  check(T.learning_signals.some((x) => x.kind === "total_mismatch"), "logged");
});

Deno.test("unknown line 'Misc 200': asked once (Item / Kharcha / Tax / Discount / Ignore); the owner's answer is REMEMBERED", async () => {
  resetDb(); sent.length = 0;
  aiAnswer = answer({ bill_total: 8200, other_lines: [{ words: "Misc", amount: 200 }] }, [{ item_words: "bottle", item_candidates: ["Bottle"], quantity: 100, unit_price: 80 }]);
  await say(OWNER, "100 bottle 80 ke\nMisc 200\nTotal 8200");
  check(last().body === 'Bill ki line "Misc" ₹200: yeh kya hai?' && last().titles.join("|") === "📦 Item (stock)|🚚 Kharcha|🧾 Tax / GST|🏷️ Discount|🚫 Ignore karo", "asked: " + last().titles.join("|"));
  check(T.learning_signals.some((x) => x.kind === "unknown_line"), "logged");
  await tap(OWNER, "🚚 Kharcha");
  check(last().body.includes("🚚 Misc ₹200 → kharcha") && last().body.includes("Items ₹8,000 + Misc ₹200 = ₹8,200 ✓"), last().body);
  await tap(OWNER, "✅ Save");
  check(T.expenses.some((e) => e.amount === 200 && e.category === "other" && e.notes === "Misc"), "saved as an expense");
  // Next bill: not asked again (even when the AI calls it a goods line)
  sent.length = 0;
  aiAnswer = answer({ bill_total: 4200 }, [{ item_words: "bottle", item_candidates: ["Bottle"], quantity: 50, unit_price: 80 }, { item_words: "Misc", total: 200 }]);
  await say(OWNER, "50 bottle 80 ke\nMisc 200\nTotal 4200");
  check(!sent.some((x) => x.body.includes("yeh kya hai")) && last().body.includes("🚚 Misc ₹200 → kharcha"), "remembered: " + last().body);
});

Deno.test("owner puts 'Gel Writer' under Pen once: next bill matches it by itself (per-business memory)", async () => {
  resetDb(); sent.length = 0;
  T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] });
  T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: 13, stock_qty: 0, stock_set_at: null, active: true });
  aiAnswer = answer({ bill_total: 6500 }, [{ item_words: "Gel Writer", item_candidates: [], quantity: 500, unit_price: 13 }]);
  await say(OWNER, "Gel Writer 500 13 6,500");
  check(last().body.includes('"Gel Writer" list mein nahi hai'), last().body);
  await tap(OWNER, "Doosra item");
  await tap(OWNER, "Pen");
  check(last().body.includes("+500 Pen (₹13)"), last().body);
  check(T.items.find((i) => i.id === 6)!.aliases.includes("Gel Writer"), "alias saved");
  await tap(OWNER, "✅ Save");
  sent.length = 0;
  await say(OWNER, "Gel Writer 500 13 6,500");
  check(sent.length === 1 && last().body.includes("+500 Pen (₹13)"), "matched by itself: " + sent.map((x) => x.body).join(" | "));
});

Deno.test("learning signals: ✏️ Badlo, 'cancel', 'galti ho gayi' are logged with the original message", async () => {
  resetDb(); sent.length = 0;
  aiAnswer = { intent: "sale", target: { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null, question_kind: null, period: null },
    bill: { supplier_name: null, bill_total: null, bill_day: null, bill_month: null }, taken_back: [],
    entries: [{ entry_type: "sale", item_words: "bottle", item_candidates: ["Bottle"], variant_words: null, quantity: 10, unit_price: null, total: 2000, amount_paid: 2000, fully_paid: true,
      customer_name: null, due_day: null, due_month: null, due_in_days: null, sale_day: null, sale_month: null, expense_category: null, notes: null }] };
  await say(OWNER, "10 bottle 2000 poora paid");
  await tap(OWNER, last().titles.find((x) => /Badlo|Change/.test(x))!);
  check(T.learning_signals.some((x) => x.kind === "edit" && x.original === "10 bottle 2000 poora paid" && x.pending_entry_id), "edit logged");
  await say(OWNER, "cancel");
  check(T.learning_signals.some((x) => x.kind === "cancel"), "cancel logged");
  await say(OWNER, "galti ho gayi");
  check(T.learning_signals.some((x) => x.kind === "correction" && x.original === "galti ho gayi"), "correction logged");
});
