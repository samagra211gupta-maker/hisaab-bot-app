// tests/payment_rule_test.ts: "poora" together with a smaller amount must be ASKED, never picked
// (no Gemini: Gemini's possible readings are written out by hand).
// Run: ./tests/run-quick-tests.sh
import { checkSale, guardCorrection, keepStatedNumbers, type RawEntry } from "../supabase/functions/whatsapp-webhook/extract.ts";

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
