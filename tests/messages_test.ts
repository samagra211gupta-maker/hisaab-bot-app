// =====================================================================
// tests/messages_test.ts: checks every bot text in all 3 languages (no Gemini).
// Run: deno test tests/messages_test.ts
// =====================================================================

import { ALL_KEYS, LANGS, type MsgKey, rupees, t } from "../supabase/functions/whatsapp-webhook/messages.ts";

// Worst-case values: the biggest realistic amount and the longest names
const WORST = {
  amount: rupees(1000000), total: rupees(1000000), paid: rupees(999999), balance: rupees(999999),
  rate: rupees(99999), calc: rupees(1000000), qty: 9999, label: "Transport", tax: rupees(99999), diff: rupees(99999), first: 9999, saved: 9999, n: 1000000, item: "Magic Mug", words: "steel bottle",
  names: "White Mug ya Magic Mug", old: "9999 Magic Mug @ ₹99,999 = ₹10,00,000", line: "9999 Magic Mug @ ₹99,999 = ₹10,00,000",
  summary: "…", ex: "…", what: "…", hint: "…", text: "das bottle do hazaar poora payment", date: "30 नवंबर", guess: "Keychain", biz: "Gupta Gifts", plan: "starter", status: "active", people: 2, started: 1, last: "29 Nov", where: "Lucknow", entries: 5, active: 3, msgs: 40, ai: 60, per: "0 1 2", unit: "peti", pct: 20, profit: "₹2,000", filter: " · Bottle", i: 1, na: 2, nb: 1, a: "₹4,000", b: "₹800", cur: "Is hafte", prev: "Pichle hafte", change: "📈 400% zyada", margin: 50, expenses: "₹400", p: "this_week", dates: "23 Nov – 29 Nov", others: "Shivam bhaiya", example: "Shivam Aminabad", rows: "…", sold: "₹3,000", bal: "₹1,500", days: 3, source: "IndiaMART", link: "https://dash.example/#t=abc", when: "28 नवंबर", body: "…", sales: "₹3,150", dues: "₹500", gross: "₹800", net: "₹600", pending: "₹1,000", cat: "packing", before: "₹1,600", after: "₹700", head: " (Sharma Traders, 28 नवंबर)", extra: "Bill total: ₹8,650", sum: "₹8,650", new: "₹85", alias: "magic cup", moved: 200, left: 0, typed: "Sharmaji", name: "Sharma ji", due: "₹1,500", who: "Dhruv", cost: "₹120", usual: "₹200", lines: "• pen 5", stock: "📦 Stock: Bottle 190 bache", list: "1. 3 Thermos = ₹1,200, poora mila", date_iso: "2026-11-30", owner: 1, no: "YE/25-26/29", more: 2, free: 40,
};

// WhatsApp limits: reply-button titles and the list's menu button <= 20, list rows <= 24
const BUTTON_KEYS = ALL_KEYS.filter((k) => k.startsWith("btn") || k.startsWith("menu") || k.startsWith("lang") && /^lang(English|Hinglish|Hindi)$/.test(k));
const ROW_KEYS = ALL_KEYS.filter((k) => k.startsWith("field") || k === "saleRow");

Deno.test("every message renders in every language (no missing values)", () => {
  for (const k of ALL_KEYS) for (const l of LANGS) {
    const s = t(l, k, WORST);
    if (!s.trim() || /undefined|NaN|\[object|\$\{/.test(s)) throw new Error(`${k} (${l}) renders badly: ${s}`);
  }
});

Deno.test("button titles are at most 20 characters, in every language", () => {
  const bad: string[] = [];
  for (const k of BUTTON_KEYS) for (const l of LANGS) {
    const s = t(l, k, WORST);
    if (s.length > 20) bad.push(`${k} (${l}) = "${s}" (${s.length})`);
  }
  if (bad.length) throw new Error("Too long:\n" + bad.join("\n"));
});

Deno.test("list rows are at most 24 characters, in every language", () => {
  const bad: string[] = [];
  for (const k of ROW_KEYS) for (const l of LANGS) {
    const s = t(l, k, { ...WORST, n: 9 });
    if (s.length > 24) bad.push(`${k} (${l}) = "${s}" (${s.length})`);
  }
  if (bad.length) throw new Error("Too long:\n" + bad.join("\n"));
});

Deno.test("Hindi is simple spoken Hindi (no formal / Sanskritised words)", () => {
  const FORMAL = ["भुगतान", "प्राप्त", "शेष", "इकाई", "विक्रय", "कृपया", "धनराशि", "राशि", "उत्पाद", "ग्राहक", "संख्या", "मूल्य", "कृत", "सुनिश्चित"];
  const bad: string[] = [];
  for (const k of ALL_KEYS) {
    const s = t("hindi", k, WORST);
    for (const w of FORMAL) if (s.includes(w)) bad.push(`${k}: "${w}" in "${s}"`);
  }
  if (bad.length) throw new Error("Formal words found:\n" + bad.join("\n"));
});

Deno.test("Hindi texts are written in Devanagari (not left in Hinglish)", () => {
  const LATIN_OK = new Set<MsgKey>(["unregistered", "langAsk", "langAskFallback", "langEnglish", "langHinglish", "langHindi", "btnSave"]);
  const bad = ALL_KEYS.filter((k) => !LATIN_OK.has(k) && !/[ऀ-ॿ]/.test(t("hindi", k, WORST).replace(/30 नवंबर|…/g, "")));
  // Keys whose Hindi is only values/symbols are fine:
  const valuesOnly = new Set<MsgKey>(["saleNo", "btnKeepRate", "btnYesTotal"]);
  const real = bad.filter((k) => !valuesOnly.has(k) && !/^[\s\d₹,.:@=…"()/+-]*$/.test(t("hindi", k, WORST)));
  if (real.length) throw new Error("Not in Devanagari: " + real.join(", "));
});

Deno.test("the bot never gives itself a gender (noun agreement is fine)", () => {
  // Bot-as-subject verbs: "karunga/karungi", "main … raha/rahi hoon", "padh nahi paya/payi" (I couldn't read)
  const GENDERED = /\b(karunga|karungi|karoonga|karoongi|dunga|dungi|sakta hoon|sakti hoon|raha hoon|rahi hoon|padh nahi paya|padh nahi payi)\b|करूँगा|करूँगी|दूँगा|दूँगी|सकता हूँ|सकती हूँ|रहा हूँ|रही हूँ|पढ़ नहीं पाया|पढ़ नहीं पाई/u;
  const bad: string[] = [];
  for (const k of ALL_KEYS) for (const l of LANGS) { const s = t(l, k, WORST); if (GENDERED.test(s)) bad.push(`${k} (${l}): ${s.slice(0, 80)}`); }
  if (bad.length) throw new Error("Gendered:\n" + bad.join("\n"));
});
