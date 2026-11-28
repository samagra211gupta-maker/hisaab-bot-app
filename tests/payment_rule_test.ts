// tests/payment_rule_test.ts: "poora" together with a smaller amount must be ASKED, never picked
// (no Gemini: Gemini's possible readings are written out by hand).
// Run: ./tests/run-quick-tests.sh
import { checkSale, dropTakenBack, guardCorrection, keepStatedNumbers, type RawEntry } from "../supabase/functions/whatsapp-webhook/extract.ts";

const ITEMS = [{ id: 3, name: "Bottle", category: "bottle" }];
const raw = (p: Partial<RawEntry>) => ({
  entry_type: "sale", item_words: "bottle", item_candidates: ["Bottle"], quantity: 10, unit_price: null, total: 2000,
  amount_paid: null, fully_paid: null, due_date: null, customer_name: null, customer_phone: null, channel: null, notes: null, ...p,
}) as RawEntry;
const ask = (text: string, gemini: Partial<RawEntry>) => checkSale(keepStatedNumbers([raw(gemini)], text)[0], ITEMS, "owner_direct", true).question?.kind ?? "none";
const eq = (got: unknown, want: unknown, what: string) => { if (got !== want) throw new Error(`${what}: got ${got}, expected ${want}`); };

Deno.test("'poora paid 300': asked whichever way Gemini reads it", () => {
  const text = "10 bottle 2000 poora paid 300";
  eq(ask(text, { amount_paid: 300, fully_paid: false }), "full_or_part", "Gemini: ₹300 received");
  eq(ask(text, { amount_paid: 300, fully_paid: true }), "full_or_part", "Gemini: fully paid AND ₹300");
});
Deno.test("Hindi and other wording", () => {
  eq(ask("10 बोतल 2000, पूरा पेमेंट, 1500 मिले", { amount_paid: 1500, fully_paid: false }), "full_or_part", "Hindi");
  eq(ask("10 bottle 2000 full payment 1500 cash", { amount_paid: 1500, fully_paid: true }), "full_or_part", "English");
});
Deno.test("clear cases are NOT asked", () => {
  eq(ask("10 bottle 2000 poora paid", { fully_paid: true }), "none", "plain poora");
  eq(ask("10 bottle 2000 poora 2000 mila", { amount_paid: 2000, fully_paid: true }), "none", "poora + the full amount");
  eq(ask("10 bottle 2000, 1500 mila, Sharma ji", { amount_paid: 1500, fully_paid: false, customer_name: "Sharma ji" }), "none", "part payment, no poora");
  eq(ask("10 bottle 2000 udhaar Sharma ji", { amount_paid: 0, fully_paid: false, customer_name: "Sharma ji" }), "none", "udhaar");
});
Deno.test("a reply: plain 'poora' settles it; 'poora 300' in the reply itself is asked", () => {
  const before = keepStatedNumbers([raw({ amount_paid: 300, fully_paid: false })], "10 bottle 2000 300 mila");
  const plain = guardCorrection(before, [raw({ amount_paid: 300, fully_paid: true })], "poora")[0];
  eq(checkSale(plain, ITEMS, "owner_direct").question?.kind ?? "none", "none", "reply 'poora'");
  const mixed = guardCorrection(before, [raw({ amount_paid: 300, fully_paid: true })], "poora mila 300")[0];
  eq(checkSale(mixed, ITEMS, "owner_direct").question?.kind, "full_or_part", "reply 'poora mila 300'");
});

// ---------- 28 Nov photo-test lines (founder) ----------
const ITEMS2 = [...ITEMS, { id: 4, name: "Keychain", category: "keychain" }];
const run = (text: string, gemini: Partial<RawEntry>) => checkSale(keepStatedNumbers([raw(gemini)], text)[0], ITEMS2, "owner_direct", true);

Deno.test("'20 keychain 500 paid 500 baaki': total = paid + baaki = ₹1,000, worked out in code", () => {
  const r = run("20 keychain 500 paid 500 baaki", { item_words: "keychain", item_candidates: ["Keychain"], quantity: 20, total: null, amount_paid: 500, fully_paid: false, balance: 500 });
  eq(r.sale.total, 1000, "total"); eq(r.sale.unit_price, 50, "rate"); eq(r.sale.amount_paid, 500, "paid"); eq(r.sale.balance_due, 500, "baaki");
  eq(r.question?.kind, "customer", "next question (whose due?), not 'was ₹500 the total?'");
});
Deno.test("'30 pen 2000 advance': ₹2,000 is a PART payment; only the rate/total is asked", () => {
  // Gemini may even call it the total: code knows "advance" is never the total
  for (const g of [{ amount_paid: 2000, fully_paid: false }, { total: 2000, amount_paid: 2000, fully_paid: true }, { total: 2000 }]) {
    const r = run("30 keychain 2000 advance", { item_words: "keychain", item_candidates: ["Keychain"], quantity: 30, total: null, ...g });
    eq(r.question?.kind, "price", `reading ${JSON.stringify(g)}: question`);
    eq(r.sale.amount_paid, 2000, `reading ${JSON.stringify(g)}: paid`);
  }
  for (const w of ["token", "booking amount", "pehle diye", "एडवांस"]) {
    eq(run(`30 keychain 2000 ${w}`, { item_words: "keychain", item_candidates: ["Keychain"], quantity: 30, total: null, amount_paid: 2000, fully_paid: false }).question?.kind, "price", w);
  }
});
Deno.test("baaki only: paid = total - baaki; numbers that don't add up are asked", () => {
  const r = run("10 bottle 2000, 500 baaki, Sharma ji", { total: 2000, balance: 500, customer_name: "Sharma ji" });
  eq(r.sale.amount_paid, 1500, "paid"); eq(r.question, null, "no question");
  eq(run("10 bottle 2000, 1500 mila 300 baaki", { total: 2000, amount_paid: 1500, fully_paid: false, balance: 300 }).question?.kind, "balance_mismatch", "1500 + 300 ≠ 2000");
  eq(run("10 bottle 2000, 2500 baaki", { total: 2000, balance: 2500 }).question?.kind, "balance_mismatch", "baaki more than the total");
});
Deno.test("a number taken back is removed from the note too", () => {
  const e = raw({ amount_paid: 2000, fully_paid: true, notes: "300 discount" });
  eq(dropTakenBack([e], "300 galti se likha", [300])[0].notes, null, "'300 discount'");
  eq(dropTakenBack([raw({ notes: "red colour, 300 discount" })], "300 galti se likha", [300])[0].notes, "red colour", "other note kept");
});

// ---------- 28 Nov phone test 2 ----------
import { soundKey } from "../supabase/functions/whatsapp-webhook/extract.ts";
const ALL = [{ id: 1, name: "White Mug", category: "mug" }, { id: 2, name: "Magic Mug", category: "mug" }, { id: 3, name: "Bottle", category: "bottle" },
  { id: 4, name: "Keychain", category: "keychain" }, { id: 5, name: "Thermos", category: "thermos" }];
const item = (words: string, ai: string[]) => checkSale(raw({ item_words: words, item_candidates: ai, fully_paid: true, payment_stated: true }), ALL, "owner_direct");

Deno.test("mishearings: 'ki chain' / 'botal' / 'thermas' match by sound; 'ki che' is a guess to confirm", () => {
  eq(soundKey("ki chain"), soundKey("Keychain"), "ki chain");
  eq(soundKey("botal"), soundKey("Bottle"), "botal");
  eq(soundKey("thermas"), soundKey("Thermos"), "thermas");
  for (const h of ["थर्मास", "थर्मस", "बोटल", "बोतल", "कीचैन"]) if (!item(h, []).sale.item_id) throw new Error(`Hindi spelling not matched: ${h}`);
  eq(item("ki chain", ["Keychain"]).sale.item_name, "Keychain", "ki chain -> Keychain");
  eq(item("botal", []).sale.item_name, "Bottle", "botal -> Bottle");
  const q = item("ki che", ["Keychain"]).question;
  eq(q?.key, "q_item_guess", "ki che: asked"); eq(q?.options?.[0].name, "Keychain", "Keychain offered first");
  eq(item("paanch", []).question?.key, "q_item_unknown", "'paanch' is not a product");
  eq(item("mug", ["White Mug"]).question?.key, "q_item_choice", "plain mug still asks which mug");
});

Deno.test("odd rate: ₹1,400 for 3 is saved as the total, never shown as ₹466.67, never asked", () => {
  const r = checkSale(raw({ item_words: "thermos", item_candidates: ["Thermos"], quantity: 3, total: 1400, fully_paid: true, payment_stated: true }), ALL, "owner_direct");
  eq(r.sale.unit_price, null, "no decimal rate"); eq(r.sale.total, 1400, "total kept"); eq(r.question, null, "nothing asked: finished");
  eq(checkSale(raw({ item_words: "thermos", item_candidates: ["Thermos"], quantity: 3, total: 1200, fully_paid: true, payment_stated: true }), ALL, "owner_direct").sale.unit_price, 400, "₹1,200 / 3 = ₹400");
});

Deno.test("'10 bottle 2000 paid' read as 'paid in full, no total': the paid amount IS the total (not with 'poora' + another amount)", () => {
  const r = checkSale(keepStatedNumbers([raw({ total: null, amount_paid: 2000, fully_paid: true })], "10 bottle 2000 paid")[0], ITEMS, "owner_direct");
  eq(r.sale.total, 2000, "total"); eq(r.question, null, "nothing asked");
  const c = checkSale(keepStatedNumbers([raw({ total: null, amount_paid: 1500, fully_paid: true })], "10 bottle 2000, poora payment, 1500 mile")[0], ITEMS, "owner_direct");
  eq(c.sale.total, null, "'poora' + 2000 + 1500: no total picked");
});

Deno.test("'poora payment, 1500 mile' read as total 1500 fully paid, with 2000 also said: the total is left open", () => {
  const e = keepStatedNumbers([raw({ total: 1500, amount_paid: 1500, fully_paid: true })], "10 bottle 2000, poora payment, 1500 mile")[0];
  eq(e.total, null, "total open");
  eq(unusedAfter(e), true, "2000 is still to be asked about");
});
import { unusedNumbers } from "../supabase/functions/whatsapp-webhook/extract.ts";
function unusedAfter(e: RawEntry) { return unusedNumbers("10 bottle 2000, poora payment, 1500 mile", [e]).includes(2000); }
