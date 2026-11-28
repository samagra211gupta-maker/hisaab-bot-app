// tests/spoken_test.ts: spoken-number spellings and self-corrections, with the founder's EXACT
// transcripts from the 28 Nov phone test (no Gemini: Gemini's part is written out by hand).
// Run: deno test tests/spoken_test.ts
import {
  numbersIn, type RawEntry, readSpokenNumbers, takenBackNumbers, unusedNumbers,
} from "../supabase/functions/whatsapp-webhook/extract.ts";

// The founder's two voice notes, exactly as transcribed on 28 Nov
const NOTE_1 = "Sharma ji ko pachbees white mug paanch hazaar mein do hazaar mile baaki tees hazaar baaki tees tarikh tak";
const NOTE_2 = "tees hazaar galti se maine bol diya tees tarikh bolna tha ki do hazaar mila baki tees tarikh tak milega";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
};
const sale = (p: Partial<RawEntry>) => ({
  entry_type: "sale", item_words: "white mug", item_candidates: ["White Mug"], quantity: null, unit_price: null, total: null,
  amount_paid: null, fully_paid: null, due_date: null, customer_name: null, customer_phone: null, channel: null, notes: null, ...p,
}) as RawEntry;

Deno.test("'pachbees' (unknown spelling): Gemini's 25 is used, and shown next to the words", () => {
  const r = readSpokenNumbers(NOTE_1, [
    { words: "pachbees", value: 25 }, { words: "paanch hazaar", value: 5000 }, { words: "do hazaar", value: 2000 },
    { words: "tees hazaar", value: 30000 }, { words: "tees", value: 30 },
  ]);
  if (!r.text.includes("ko 25 white mug")) throw new Error("bot text: " + r.text);
  if (!r.shown.includes("pachbees (25) white mug")) throw new Error("shown: " + r.shown);
  eq([...numbersIn(r.text)].sort((a, b) => a - b), [25, 30, 2000, 5000, 30000], "numbers the bot reads");
  // Words our reader knows are left alone (no "(5000)" clutter)
  if (r.shown.includes("(5000)") || r.shown.includes("(30)")) throw new Error("shown has extra digits: " + r.shown);
});

Deno.test("words our reader understands: OUR value counts, even if Gemini says something else", () => {
  const r = readSpokenNumbers("das bottle do hazaar", [{ words: "do hazaar", value: 200 }]);
  eq(r.text, "das bottle do hazaar", "text");
  eq([...numbersIn(r.text)], [10, 2000], "numbers");
});

Deno.test("Gemini's number words that are NOT in the transcript are ignored", () => {
  const r = readSpokenNumbers("Sharma ji ko white mug", [{ words: "pachbees", value: 25 }]);
  eq(r.text, "Sharma ji ko white mug", "text");
  eq(r.shown, "Sharma ji ko white mug", "shown");
});

Deno.test("'pachbees hazaar' and a repeated unknown word", () => {
  const r = readSpokenNumbers("pachbees bottle pachbees hazaar mein", [
    { words: "pachbees", value: 25 }, { words: "pachbees hazaar", value: 25000 },
  ]);
  eq(r.text, "25 bottle 25000 mein", "text");
  eq(r.shown, "pachbees (25) bottle pachbees hazaar (25000) mein", "shown");
});

Deno.test("'tees tarikh' given as the words: left alone (already read as 30)", () => {
  const r = readSpokenNumbers("baaki tees tarikh tak", [{ words: "tees tarikh", value: 30 }]);
  eq(r.text, "baaki tees tarikh tak", "text");
});

Deno.test("self-correction: note 2 takes back 30000 ('galti se ... bolna tha')", () => {
  eq(takenBackNumbers(NOTE_2, [30000]), [30000], "taken back");
  // ... and then nothing in note 2 is left to ask about
  const after = sale({ quantity: 25, total: 5000, amount_paid: 2000, fully_paid: false, customer_name: "Sharma ji", due_day: 30, due_date: "2026-11-30" });
  eq(unusedNumbers(NOTE_2, [after], [30000]), [], "unused numbers in note 2");
  // Without the take-back, 30000 would still be asked about (the old bug)
  eq(unusedNumbers(NOTE_2, [after]), [30000], "unused without take-back");
});

Deno.test("no correction words: Gemini cannot take a number back (note 1 still asks about 30000)", () => {
  eq(takenBackNumbers(NOTE_1, [30000]), [], "note 1");
  const s = sale({ quantity: 25, total: 5000, amount_paid: 2000, fully_paid: false, customer_name: "Sharma ji", due_day: 30, due_date: "2026-11-30" });
  eq(unusedNumbers(NOTE_1, [s]), [30000], "unused in note 1");
});

Deno.test("correction words in other forms; a number not in the message can't be taken back", () => {
  eq(takenBackNumbers("do hazaar nahi nahi dhai hazaar", [2000]), [2000], "nahi nahi");
  eq(takenBackNumbers("sorry 300 nahi 250 ka ek", [300]), [300], "sorry");
  eq(takenBackNumbers("matlab 5 nahi 6 bottle", [5]), [5], "matlab");
  eq(takenBackNumbers("दो हज़ार गलती से बोला", [2000]), [2000], "Hindi");
  eq(takenBackNumbers("galti se bola", [4000]), [], "4000 never said");
});
