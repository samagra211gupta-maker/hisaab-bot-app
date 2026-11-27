// tests/numbers_test.ts: spoken / written number words -> digits (no Gemini)
// Run: deno test tests/numbers_test.ts
import { wordsToDigits } from "../supabase/functions/whatsapp-webhook/numbers.ts";

const CASES: [string, string][] = [
  // Hinglish
  ["10 bottle do hazaar", "10 bottle 2000"],
  ["das bottle do hazaar poora paid", "10 bottle 2000 poora paid"],
  ["dhai sau", "250"], ["dedh hazaar", "1500"], ["dedh lakh", "150000"],
  ["saadhe teen hazaar", "3500"], ["sawa sau", "125"], ["paune do sau", "175"],
  ["do hazaar paanch sau", "2500"], ["do hazaar aur paanch sau", "2500"], ["ek lakh bees hazaar", "120000"],
  ["pachees white mug", "25 white mug"], ["pachchis", "25"], ["chalis", "40"], ["nabbe", "90"],
  ["5 keychain dhai sau mein", "5 keychain 250 mein"],
  ["2 hazaar", "2000"], ["2.5 lakh", "250000"], ["hazaar rupaye", "1000 rupaye"],
  ["saath hazaar", "60000"],
  // spellings seen in voice transcripts
  ["sadhe teen hazaar", "3500"], ["saade teen hazaar", "3500"], ["sadhey do sau", "250"], ["dhaai sau", "250"],
  ["dhayi hazaar", "2500"], ["derh lakh", "150000"], ["sawaa sau", "125"], ["pauney do sau", "175"], ["do hazzar", "2000"],
  // must NOT change
  ["200 ka ek", "200 ka ek"], ["ek ka rate 200", "ek ka rate 200"], ["kar do", "kar do"], ["de do 2000", "de do 2000"],
  ["sharma ji ke saath", "sharma ji ke saath"], ["tera order", "tera order"], ["bara mug", "bara mug"], ["so 10 bottle", "so 10 bottle"],
  ["10 bottle 2000", "10 bottle 2000"], ["rate 250", "rate 250"],
  // Hindi
  ["दस बोतल दो हज़ार", "10 बोतल 2000"], ["ढाई सौ", "250"], ["डेढ़ हजार", "1500"], ["साढ़े तीन हज़ार", "3500"],
  ["पच्चीस white mug", "25 white mug"], ["दो लाख", "200000"], ["२००० मिले", "2000 मिले"], ["दे दो", "दे दो"],
  // English
  ["two thousand five hundred", "2500"], ["twenty five bottles", "25 bottles"], ["one lakh", "100000"], ["five hundred", "500"],
];

Deno.test("number words become digits; look-alike words are left alone", () => {
  const bad: string[] = [];
  for (const [input, want] of CASES) {
    const got = wordsToDigits(input).text;
    if (got !== want) bad.push(`"${input}" -> "${got}" (expected "${want}")`);
  }
  if (bad.length) throw new Error(`${bad.length} of ${CASES.length} wrong:\n` + bad.join("\n"));
});

Deno.test("a lone 'ek' is soft (never asked about on its own)", () => {
  if (!wordsToDigits("ek bottle 200").soft.has(1)) throw new Error("lone ek not marked soft");
  if (wordsToDigits("ek hazaar").soft.size) throw new Error("'ek hazaar' wrongly soft");
});
