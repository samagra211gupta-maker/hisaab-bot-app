// =====================================================================
// tests/bot_scenarios.ts: automated conversation tests with REAL Gemini.
//
// Run:  ./tests/run-bot-tests.sh            (summary table)
//       ./tests/run-bot-tests.sh --verbose  (also shows every message)
//       ./tests/run-bot-tests.sh pen        (only scenarios whose name contains "pen")
//
// Each scenario is one fresh conversation. Checks look at the MEANING of the
// reply (e.g. "payment buttons shown", "no invented ₹200"), not exact wording,
// so they keep working when texts move into messages.ts or change language.
// =====================================================================

import { Chat, geminiCallsByModel, report, requireKey, setFakeGemini } from "./harness.ts";
import { T } from "./fake_db.ts";

// "tees tarikh" = the next 30th: 30 Nov in November, 30 Dec from 1 Dec (tests failed on 1 Dec with a fixed "30 Nov")
const D30 = (() => {
  const [y, m, d] = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).split("-").map(Number);
  let mm = d > 30 ? m + 1 : m;
  if (((mm - 1) % 12) + 1 === 2) mm++; // February has no 30th
  return new Date(Date.UTC(y, mm - 1, 15)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
})();

requireKey();
const started = Date.now();
const only = Deno.args.find((a) => !a.startsWith("--"))?.toLowerCase();

type Scenario = [name: string, run: (c: Chat) => Promise<void>];
const has = (re: RegExp) => (t: string) => re.test(t);
const not = (re: RegExp) => (t: string) => !re.test(t);
const all = (...fs: ((t: string) => boolean)[]) => (t: string) => fs.every((f) => f(t));

const scenarios: Scenario[] = [
  // ---------------- The founder's retest table ----------------
  ["#1-2 No payment words -> buttons; 'Poora'", async (c) => {
    await c.say("10 bottle 2000");
    c.expect("'10 bottle 2000'", "payment buttons shown (no assumed payment)", (t, r) => c.isPaymentQuestion(t, r));
    await c.say("Poora");
    c.expect("typed 'Poora'", "10 Bottle, ₹2,000 total, poora mila + Save/Badlo",
      (t, r) => /10 Bottle/.test(t) && /₹2,000 total/.test(t) && /poora mila/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.tap("✅ Save");
    c.expect("tap Save", "confirmed", has(/Save ho gaya/));
  }],

  ["#3 Waiting 'poora paid', then new sale", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    c.expect("'200 ka ek poora paid'", "10 Bottle @ ₹200, ₹2,000, poora mila", all(has(/10 Bottle @ ₹200/), has(/₹2,000 total/), has(/poora mila/)));
    await c.say("10 bottle 2000");
    c.expect("'10 bottle 2000' (no save)", "finished old entry NOT cancelled: new payment buttons + 'Pichli entry … Save karein?'",
      (t) => /₹2,000 mein se kitna payment mila/.test(t) && /Pichli entry \(10 Bottle.*Save karein\?/.test(t) && !/cancel kar di/.test(t));
  }],

  ["#4-5 Rate given, quantity changed", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Quantity");
    await c.say("4");
    c.expect("Badlo > Quantity > '4'", "'✏️ Update: 4 Bottle @ ₹200 = ₹800', no rate question, payment buttons",
      (t, r) => /✏️ Update: 4 Bottle @ ₹200 = ₹800/.test(t) && !/Rate ₹200 hi hai/.test(t) && c.isPaymentQuestion(t, r));
    await c.tap("Poora mila");
    c.expect("tap Poora mila", "4 Bottle @ ₹200, ₹800 total, poora mila", all(has(/4 Bottle @ ₹200/), has(/₹800 total/), has(/poora mila/)));
  }],

  ["#6 Rate changed after 'poora paid'", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.say("rate 250");
    c.expect("Badlo -> typed 'rate 250'", "'✏️ Update: ... ₹250 = ₹2,500' + payment buttons",
      (t, r) => /✏️ Update: 10 Bottle @ ₹250 = ₹2,500/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["#7 Customer added, total unchanged", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.say("Verma ji");
    c.expect("Badlo -> typed 'Verma ji'", "'✏️ Update: ..., Verma ji', still poora mila",
      all(has(/✏️ Update: .*Verma ji/i), has(/poora mila/), not(/kitna payment/i)));
  }],

  ["#8 Udhaar", async (c) => {
    await c.say("10 bottle 2000 Gupta ji ko udhaar");
    c.expect("'...Gupta ji ko udhaar'", "Gupta ji, ₹2,000 baaki", all(has(/Gupta/i), has(/₹2,000 baaki/)));
  }],

  ["#8b Udhaar typed as the answer", async (c) => {
    await c.say("10 bottle 2000");
    await c.say("udhaar hai, Gupta ji ka");
    c.expect("typed 'udhaar hai, Gupta ji ka'", "Gupta ji, ₹2,000 baaki", all(has(/Gupta/i), has(/₹2,000 baaki/)));
    await c.say("10 bottle 1000");
    await c.say("kuch nahi mila");
    c.expect("typed 'kuch nahi mila'", "asks whose ₹1,000 baaki (customer)", all(has(/₹1,000 baaki/), has(/customer/i)));
  }],

  ["#9 Hindi, no payment words", async (c) => {
    await c.say("10 बोतल 2000");
    c.expect("'10 बोतल 2000'", "payment buttons shown", (t, r) => c.isPaymentQuestion(t, r));
  }],

  // ---------------- Voice notes (step 3.4): real audio, real Gemini ----------------
  ["VOICE simple sale (Hindi)", async (c) => {
    await c.voiceNote("sale_simple.ogg");
    c.expect("🎤 'das bottle do hazaar, poora payment'", "'Maine suna' + 10 Bottle @ ₹200, ₹2,000, poora mila",
      all(has(/🎤 Maine suna/), has(/10 Bottle @ ₹200/), has(/₹2,000 total/), has(/poora mila/)));
  }],
  ["VOICE PRD example (Hindi)", async (c) => {
    await c.voiceNote("prd.ogg");
    c.expect("🎤 PRD sentence", "25 White Mug, Sharma ji, ₹2,000 mila, ₹3,000 baaki (30 Nov)",
      all(has(/25 White Mug/), has(/Sharma|शर्मा/i), has(/₹2,000 mila/), has(/₹3,000 baaki/), has(new RegExp(String.raw`30 ${D30}`))));
  }],
  ["VOICE 'dhai sau'", async (c) => {
    await c.voiceNote("dhai_sau.ogg");
    c.expect("🎤 'paanch keychain dhai sau'", "5 Keychain @ ₹50, ₹250 total, poora mila",
      all(has(/5 Keychain @ ₹50/), has(/₹250 total/), has(/poora mila/)));
  }],
  ["VOICE 'saadhe teen hazaar'", async (c) => {
    await c.voiceNote("saadhe.ogg");
    c.expect("🎤 'saat thermos saadhe teen hazaar'", "7 Thermos @ ₹500, ₹3,500 total",
      all(has(/7 Thermos @ ₹500/), has(/₹3,500 total/)));
  }],
  ["VOICE no payment words", async (c) => {
    await c.voiceNote("no_payment.ogg");
    c.expect("🎤 'das bottle do hazaar'", "payment buttons (payment never assumed from voice either)", (t, r) => /Maine suna/.test(t) && c.isPaymentQuestion(t, r));
  }],
  ["VOICE as an answer", async (c) => {
    await c.say("10 bottle 2000");
    await c.voiceNote("answer_poora.ogg");
    c.expect("🎤 'poora mila' answering the payment question", "10 Bottle, ₹2,000, poora mila", all(has(/10 Bottle @ ₹200/), has(/poora mila/)));
  }],
  ["Unclear reply never wipes a waiting entry", async (c) => {
    await c.say("10 bottle 2000");
    await c.say("order mila");
    // Either reply is fine ("samajh nahi aaya, entry still waiting" OR the same question again);
    // what must never happen is the waiting sale being cancelled.
    c.expect("'order mila' at the payment question", "waiting sale NOT cancelled (still waiting, still asked/explained)",
      (t, r) => !/cancel kar di/.test(t) && c.pendingStatuses().includes("awaiting") && (/intezaar/.test(t) || c.isPaymentQuestion(t, r)));
    await c.tap("Poora mila");
    c.expect("tap the still-valid 'Poora mila'", "10 Bottle, ₹2,000, poora mila", all(has(/10 Bottle @ ₹200/), has(/poora mila/)));
  }],
  ["VOICE new sale while one waits", async (c) => {
    await c.say("10 bottle 2000");
    await c.voiceNote("dhai_sau.ogg");
    c.expect("🎤 new sale at the payment question", "old entry cancelled + 5 Keychain ₹250",
      all(has(/cancel kar di/), has(/5 Keychain @ ₹50/), has(/₹250 total/)));
  }],
  ["VOICE English speaker, English reply", async (c) => {
    c.setUser({ language: "english" });
    await c.voiceNote("english.ogg");
    c.expect("🎤 'Ten bottles, two thousand rupees, fully paid'", "'I heard' + 10 Bottle @ ₹200, ₹2,000, fully paid",
      all(has(/🎤 I heard/), has(/10 Bottle @ ₹200/), has(/₹2,000 total/), has(/fully paid/)));
  }],
  ["VOICE silence", async (c) => {
    await c.voiceNote("silence.ogg");
    c.expect("🎤 2 s of silence", "'Voice note samajh nahi aaya', nothing saved", (t) => /samajh nahi aaya/.test(t) && c.pendingStatuses().length === 0);
  }],
  ["VOICE background noise only", async (c) => {
    await c.voiceNote("noise.ogg");
    c.expect("🎤 3 s of noise, no speech", "'samajh nahi aaya', no made-up sale", (t) => /samajh nahi aaya/.test(t) && !/Maine suna/.test(t) && c.pendingStatuses().length === 0);
  }],
  ["VOICE held while choosing language", async (c) => {
    c.setUser({ language_chosen: false });
    await c.voiceNote("sale_simple.ogg");
    c.expect("first message is a voice note", "language buttons first", (_t, r) => !!r?.choices.some((x) => x.title === "हिंदी"));
    await c.tap("हिंदी");
    c.expect("tap हिंदी", "Hindi: 'मैंने सुना' + 10 Bottle, पूरा मिला", all(has(/मैंने सुना/), has(/10 Bottle @ ₹200/), has(/पूरा मिला ✅/)));
  }],

  // ---------------- Photos (step 3.5): generated phone-photo images, real Gemini ----------------
  ["PHOTO register page with 3 sales", async (c) => {
    await c.photo("register_3sales.jpg");
    c.expect("📷 handwritten register (3 lines, dates 28/11)", "'Maine padha' + all 3 sales, right amounts, no '28 kya hai'",
      all(has(/📷 Maine padha/), has(/3 sales/), has(/10 Bottle @ ₹200, Sharma ?ji/i), has(/5 Keychain @ ₹50/), has(/25 White Mug @ ₹200, Verma ?ji/i),
        has(/₹2,000 mila, ₹3,000 baaki \(30 Nov\)/), not(/kya hai/))); // the page is dated 28/11: "30 tarikh" = 30 Nov
  }],
  ["PHOTO register from yesterday", async (c) => {
    // The page says 27/11. Expected: the most recent 27 Nov on or before today, shown on the sale.
    const now = new Date(Date.now() + 5.5 * 3600e3);
    const y = now.getUTCMonth() + 1 > 11 || (now.getUTCMonth() + 1 === 11 && now.getUTCDate() >= 27) ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    const isToday = now.getUTCMonth() + 1 === 11 && now.getUTCDate() === 27;
    await c.photo("register_yesterday.jpg");
    c.expect(`📷 '27/11 4 thermos 1600 paid' (sale year ${y})`, isToday ? "no date shown (it is today)" : "'(27 Nov ki sale)' on the sale",
      all(has(/4 Thermos @ ₹400/), has(/poora mila/), (t) => isToday ? !/ki sale/.test(t) : /\(27 Nov ki sale\)/.test(t)));
  }],
  ["PHOTO Hindi note", async (c) => {
    await c.photo("hindi_note.jpg");
    c.expect("📷 'सिंह जी / 3 थर्मस 1200 रुपये / पूरा पेमेंट'", "3 Thermos @ ₹400, ₹1,200, poora mila",
      all(has(/3 Thermos @ ₹400/), has(/₹1,200 total/), has(/poora mila/)));
  }],
  ["PHOTO printed cash memo", async (c) => {
    await c.photo("bill_printed.jpg");
    c.expect("📷 cash memo: Bottle x 10 @ 200 = 2000, PAID 2000, 28-11-2026", "10 Bottle @ ₹200, Gupta Traders, poora mila, no '2026 kya hai'",
      all(has(/10 Bottle @ ₹200/), has(/Gupta Traders/i), has(/poora mila/), not(/kya hai/)));
  }],
  ["PHOTO no payment words", async (c) => {
    await c.photo("no_payment.jpg");
    c.expect("📷 '10 bottle 2000'", "payment buttons (never assumed from a photo either)", (t, r) => /Maine padha/.test(t) && c.isPaymentQuestion(t, r));
  }],
  ["PHOTO with no writing", async (c) => {
    await c.photo("blank_photo.jpg");
    c.expect("📷 a photo with no text", "'koi entry padhi nahi ja saki', nothing made up, nothing waiting",
      (t) => /padhi nahi ja saki/.test(t) && !/Maine padha/.test(t) && c.pendingStatuses().length === 0);
  }],
  ["PHOTO with a caption", async (c) => {
    await c.photo("caption_line.jpg", "poora paid");
    c.expect("📷 '7 thermos 3500' + caption 'poora paid'", "7 Thermos @ ₹500, ₹3,500, poora mila", all(has(/7 Thermos @ ₹500/), has(/₹3,500 total/), has(/poora mila/)));
  }],
  ["PHOTO new sale while one waits", async (c) => {
    await c.say("10 bottle 2000");
    await c.photo("hindi_note.jpg");
    c.expect("📷 at the payment question", "old entry cancelled + 3 Thermos", all(has(/cancel kar di/), has(/3 Thermos @ ₹400/)));
  }],
  ["PHOTO Hindi user", async (c) => {
    c.setUser({ language: "hindi" });
    await c.photo("hindi_note.jpg");
    c.expect("📷 Hindi user", "'मैंने पढ़ा' + Hindi confirmation", all(has(/📷 मैंने पढ़ा/), has(/3 Thermos @ ₹400/), has(/पूरा मिला ✅/)));
  }],

  // ---------------- Founder's 28 Nov phone test: EXACT transcripts (3.4 fixes) ----------------
  ["FOUNDER exact transcripts: pachbees + correction", async (c) => {
    await c.voiceSaid("Sharma ji ko pachbees white mug paanch hazaar mein do hazaar mile baaki tees hazaar baaki tees tarikh tak", [
      { words: "pachbees", value: 25 }, { words: "paanch hazaar", value: 5000 }, { words: "do hazaar", value: 2000 },
      { words: "tees hazaar", value: 30000 }, { words: "tees", value: 30 },
    ]);
    c.expect("🎤 note 1 ('pachbees', 'tees hazaar')", "'pachbees (25)' shown, 25 White Mug (no '?'), asks '30000 ... bola tha' (not likha)",
      all(has(/pachbees \(25\)/), has(/25 White Mug/), not(/\? White Mug/), has(/30000 bhi bola tha/), not(/likha/)));
    await c.voiceSaid("tees hazaar galti se maine bol diya tees tarikh bolna tha ki do hazaar mila baki tees tarikh tak milega", [
      { words: "tees hazaar", value: 30000 }, { words: "tees", value: 30 }, { words: "do hazaar", value: 2000 }, { words: "tees", value: 30 },
    ]);
    c.expect("🎤 note 2 ('tees hazaar galti se...')", "correction answers the question: 25 White Mug, ₹2,000 mila, ₹3,000 baaki (30 Nov), no 30000 question",
      all(has(/25 White Mug/), has(/₹2,000 mila/), has(new RegExp(String.raw`₹3,000 baaki \(30 ${D30}\)`)), not(/30000/), has(/Save/)));
  }],
  ["FOUNDER 'pachbees' with no digits from Gemini", async (c) => {
    await c.voiceSaid("Sharma ji ko pachbees white mug paanch hazaar mein do hazaar mile baaki tees tarikh tak", []);
    c.expect("🎤 'pachbees', Gemini gave no number list", "asks 'Kitne White Mug beche?', never shows '? White Mug'",
      all(has(/Kitne White Mug/), not(/\? White Mug/)));
    await c.say("25");
    c.expect("'25'", "25 White Mug, ₹3,000 baaki (30 Nov)", all(has(/25 White Mug/), has(new RegExp(String.raw`₹3,000 baaki \(30 ${D30}\)`))));
  }],
  ["FOUNDER real audio: note 1 then correction note 2", async (c) => {
    await c.voiceNote("founder_note1.ogg");
    // The robot voice is sometimes heard as "white mud": then the item is ASKED (never guessed) -> choose it
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title === "White Mug") && /list mein nahi/.test(c.stepReplies.map((r) => r.text).join(" "))) await c.tap("White Mug");
    c.expect("🎤 note 1 (real audio)", "25 White Mug (no '?'), and 30000 asked with 'bola'",
      all(has(/25 White Mug/), not(/\? White Mug/), has(/30000 bhi bola tha/)));
    await c.voiceNote("founder_note2.ogg");
    c.expect("🎤 note 2 (real audio)", "₹2,000 mila, ₹3,000 baaki (30 Nov), no 30000 question",
      all(has(/25 White Mug/), has(/₹2,000 mila/), has(new RegExp(String.raw`₹3,000 baaki \(30 ${D30}\)`)), not(/30000 (bhi )?(bola|likha)/)));
  }],
  ["SELF-CORRECTION inside one typed message", async (c) => {
    await c.say("10 bottle do hazaar, nahi nahi dhai hazaar, poora paid");
    c.expect("'do hazaar, nahi nahi dhai hazaar'", "later wins: 10 Bottle @ ₹250, ₹2,500, poora mila; no '2000 kya hai'",
      all(has(/10 Bottle @ ₹250/), has(/₹2,500 total/), has(/poora mila/), not(/2000/)));
  }],
  ["Unused number stays asked until answered", async (c) => {
    // "300 discount": 300 can only go into a note, and a note-only number is always asked about
    await c.say("10 bottle 2000 poora paid, 300 discount");
    const asked = c.stepReplies.map((r) => r.text).join("\n").match(/Aapne (\d+) bhi likha tha/)?.[1] ?? "";
    c.expect("'... poora paid, 300 discount'", "typed: '300 bhi likha tha'", () => asked === "300");
    await c.say("Verma ji");
    c.expect("'Verma ji' (doesn't explain it)", "the same number is still asked about (hard rule)",
      all(has(/Verma/), has(new RegExp(`${asked || "none"} bhi likha tha`))));
    await c.say(`${asked} galti se likha`);
    c.expect(`'${asked} galti se likha'`, "that number dropped everywhere: not asked, not in the note (phone test 6)",
      all(has(/10 Bottle/), not(new RegExp(`${asked || "none"} bhi likha tha`)), not(/300 discount|Note:.*300/)));
  }],

  // ---------------- Multi-business: a second business on the same bot ----------------
  ["MULTI-BUSINESS second business uses only its own items", async (c) => {
    T.businesses.push({ id: 2, name: "Sharma Sweets", short_description: "a sweet shop in Jaipur selling ladoo boxes and kaju katli", whatsapp_phone_number_id: null, active: true });
    T.users.push({ id: 2, business_id: 2, name: "Sharma", role: "owner", phone: "910000000099", active: true,
      language: "hinglish", language_chosen: true, held_message: null, default_channel: "owner_direct" });
    T.items.push({ id: 50, business_id: 2, name: "Ladoo Box", category: "sweets" }, { id: 51, business_id: 2, name: "Kaju Katli", category: "sweets" });
    c.from("910000000099");
    await c.say("10 ladoo box 3000 poora paid");
    c.expect("business 2: '10 ladoo box 3000 poora paid'", "10 Ladoo Box @ ₹300, ₹3,000, poora mila",
      all(has(/10 Ladoo Box @ ₹300/), has(/₹3,000 total/), has(/poora mila/)));
    await c.say("5 white mug 1000");
    c.expect("business 2: '5 white mug 1000' (a Print Guru item)", "not matched to Print Guru's White Mug; asks which product (its own items only)",
      (t, r) => !/5 White Mug/.test(t) && !(r?.choices ?? []).some((x) => /White Mug|Bottle|Thermos/.test(x.title)));
    c.from("910000000000");
    await c.say("5 white mug 1000 poora paid");
    c.expect("business 1 in the same run", "Print Guru still sees its own White Mug", all(has(/5 White Mug @ ₹200/), has(/poora mila/)));
    c.expect("database", "every row belongs to its own business", () =>
      T.pending_entries.every((p) => p.business_id === T.users.find((u) => u.id === p.user_id)?.business_id) &&
      T.pending_entries.some((p) => p.business_id === 2) && T.pending_entries.some((p) => p.business_id === 1));
  }],

  // ---------------- "poora" + a smaller amount: ask, never pick (founder's rule, 28 Nov) ----------------
  ["POORA with a smaller amount is asked", async (c) => {
    await c.say("10 bottle 2000 poora paid 300");
    c.expect("'10 bottle 2000 poora paid 300'", "asks (no Save button): never picks poora or ₹300 by itself",
      (_t, r) => !(r?.choices ?? []).some((x) => x.title === "✅ Save"));
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title.startsWith("Sirf"))) {
      await c.tap("Sirf");
      c.expect("tap 'Sirf ₹300'", "₹1,700 baaki: asks whose due it is", has(/₹1,700 baaki/));
      await c.say("Verma ji");
      c.expect("'Verma ji'", "₹300 mila, ₹1,700 baaki, Verma ji", all(has(/₹300 mila/), has(/₹1,700 baaki/), has(/Verma/)));
    }
  }],
  ["POORA Hindi, tap 'Poora'", async (c) => {
    await c.say("10 bottle 2000, poora payment, 1500 mile");
    // Gemini may leave the total empty: then "2000 kya hai?" offers [Total ₹2,000] first
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title === "Total ₹2,000")) await c.tap("Total ₹2,000");
    c.expect("'poora payment, 1500 mile'", "'Poora ₹2,000 mila, ya sirf ₹1,500?' with both buttons",
      (_t, r) => !!r?.choices.some((x) => x.title === "Poora ₹2,000") && !!r?.choices.some((x) => x.title === "Sirf ₹1,500"));
    await c.tap("Poora ₹2,000");
    c.expect("tap 'Poora ₹2,000'", "10 Bottle, ₹2,000, poora mila", all(has(/10 Bottle @ ₹200/), has(/poora mila/), not(/baaki/)));
  }],
  ["POORA clear sale is not asked", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    c.expect("'10 bottle 2000 poora paid'", "straight to confirmation, poora mila", all(has(/poora mila/), has(/Save/)));
  }],

  // ---------------- 28 Nov photo test: founder's exact lines ----------------
  ["PHOTO-TEST '500 paid 500 baaki'", async (c) => {
    await c.say("20 keychain 500 paid 500 baaki");
    c.expect("'20 keychain 500 paid 500 baaki'", "₹500 baaki: asks whose due (no 'poori sale ₹500?' question)",
      all(has(/₹500 baaki/), not(/poori sale|poora total/i)));
    await c.say("Sharma ji");
    c.expect("'Sharma ji'", "20 Keychain @ ₹50, ₹1,000 total worked out (500 + 500), ₹500 mila, ₹500 baaki",
      all(has(/20 Keychain @ ₹50/), has(/₹1,000 total/), has(/₹500 mila/), has(/₹500 baaki/)));
  }],
  ["PHOTO-TEST '2000 advance'", async (c) => {
    await c.say("30 pen 2000 advance");
    c.expect("'30 pen 2000 advance'", "pen is not a known item: asks the product; never asks if ₹2,000 was the total",
      all(has(/pen/i), not(/poori sale|poora total/i)));
    await c.tap("Bottle");
    c.expect("choose Bottle", "asks only the rate/total", all(has(/kis rate/), not(/poori sale|poora total/i)));
    await c.say("rate 100");
    c.expect("'rate 100'", "₹1,000 baaki (₹3,000 - ₹2,000 advance): asks whose due", has(/₹1,000 baaki/));
    await c.say("Verma ji");
    c.expect("'Verma ji'", "30 Bottle @ ₹100, ₹3,000 total, ₹2,000 mila, ₹1,000 baaki",
      all(has(/30 Bottle @ ₹100/), has(/₹3,000 total/), has(/₹2,000 mila/), has(/₹1,000 baaki/)));
  }],
  ["PHOTO-TEST 'token' and Hindi advance", async (c) => {
    await c.say("10 bottle 500 token, Gupta ji");
    c.expect("'10 bottle 500 token, Gupta ji'", "₹500 mila (part), asks rate/total only", all(has(/kis rate/), not(/poori sale|poora total/i)));
  }],
  ["PHOTO-TEST one paid amount: one clear question", async (c) => {
    await c.say("5 keychain 500 paid");
    c.expect("'5 keychain 500 paid'", "either ₹500 total, poora mila, or ONE question 'Kya poori sale ₹500 ki thi?' (never the old 2-in-1)",
      (t) => !/aur poora mila\)/.test(t) && (/₹500 total, poora mila/.test(t) || /Kya poori sale ₹500 ki thi/.test(t)));
  }],

  // ---------------- Forgot to tap Save (founder, 28 Nov): a finished entry is never lost ----------------
  ["FORGOT-SAVE founder's exact case", async (c) => {
    await c.say("30 pen 2000 advance");
    await c.tap("Bottle");
    await c.say("rate 100");
    await c.say("Verma ji");
    c.expect("setup: 30 Bottle, Verma ji waits for Save", "confirmation shown", all(has(/30 Bottle @ ₹100/), has(/Verma/), has(/Save/)));
    await c.say("10 keychain 500 poora paid");
    c.expect("new sale (Save forgotten)", "new sale shown AND 'Pichli entry (30 Bottle … Verma ji) save nahi hui thi. Save karein?'; not cancelled",
      (t, r) => /Sale: 10 Keychain @ ₹50/.test(t) && /Pichli entry \(30 Bottle.*Verma.*Save karein\?/s.test(t) && !/cancel kar di/.test(t) &&
        !!r?.choices.some((x) => x.title === "Haan, save"));
    await c.say("pichli save karna bhool gya tha, save kardo usse bhi");
    c.expect("'pichli save karna bhool gya tha, save kardo usse bhi'", "30 Bottle, Verma ji confirmed; the keychain sale still waits",
      (t) => /Pichli entry bhi save/.test(t) && /30 Bottle/.test(t) && /10 Keychain/.test(t) &&
        c.pendingStatuses().includes("confirmed") && c.pendingStatuses().includes("awaiting"));
    await c.tap("✅ Save");
    c.expect("tap Save on the keychain sale", "confirmed too", all(has(/Save ho gaya/), has(/10 Keychain/)));
  }],
  ["FORGOT-SAVE tap 'Haan, save', then 'haan' for the new one", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.say("5 thermos 2000 poora paid");
    await c.tap("Haan, save");
    c.expect("tap 'Haan, save'", "old 10 Bottle confirmed", all(has(/Pichli entry bhi save/), has(/10 Bottle/)));
    await c.say("haan");
    c.expect("then typed 'haan'", "saves the NEW 5 Thermos entry", all(has(/Save ho gaya/), has(/5 Thermos/)));
  }],
  ["FORGOT-SAVE typed 'haan' answers the question; Cancel keeps it cancelled", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.say("5 thermos 2000 poora paid");
    await c.say("haan");
    c.expect("typed 'haan' right after 'Save karein?'", "saves the OLD 10 Bottle (the question just asked), not the thermos",
      (t) => /Pichli entry bhi save/.test(t) && /10 Bottle/.test(t) && c.pendingStatuses().includes("awaiting"));
    await c.say("3 keychain 150 poora paid");
    await c.tap("Cancel");
    c.expect("tap 'Cancel' for the thermos", "stays cancelled", has(/cancel rahegi/));
    await c.say("pichli save kar do");
    c.expect("'pichli save kar do' after Cancel", "not restored (nothing to save)", all(has(/koi bina-save entry nahi mili/), not(/5 Thermos/)));
  }],

  // ---------------- 28 Nov phone test 2 (founder's exact transcripts) ----------------
  ["PHONE2 'paanch ki che' then 'aaj ki chain'", async (c) => {
    await c.voiceSaid("paanch ki che dhai sau mein poora payment", [{ words: "paanch", value: 5 }, { words: "che", value: 6 }, { words: "dhai sau", value: 250 }]);
    c.expect("🎤 'paanch ki che dhai sau mein poora payment'", "no 5000, no '(6)', 'paanch' not a product; Keychain matched or offered",
      (t, r) => !/5000|bola tha|\(6\)|"paanch" list/.test(t) && (/Keychain/.test(t) || !!r?.choices.some((x) => x.title === "Keychain")));
    await c.voiceSaid("aaj ki chain dhai sau me pura payment", []);
    // Gemini may not have taken "paanch" as the quantity: then the bot asks (never guesses)
    if (/Kitne Keychain/.test(c.stepReplies.map((r) => r.text).join(" "))) await c.say("5");
    c.expect("🎤 'aaj ki chain dhai sau me pura payment'", "5 Keychain @ ₹50, ₹250, poora mila; never 5000 or a decimal rate",
      (t) => /5 Keychain @ ₹50/.test(t) && /₹250 total/.test(t) && !/5000|\.\d\d/.test(c.replies.map((r) => r.text).join(" ")));
  }],
  ["PHONE2 'ki che' guess: tap Keychain", async (c) => {
    await c.voiceSaid("paanch ki che dhai sau mein poora payment", [{ words: "paanch", value: 5 }, { words: "che", value: 6 }, { words: "dhai sau", value: 250 }]);
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title === "Keychain")) await c.tap("Keychain");
    if (/Kitne Keychain/.test(c.stepReplies.map((r) => r.text).join(" "))) await c.say("5"); // asked (never guessed)
    c.expect("(confirm Keychain if asked)", "5 Keychain @ ₹50, ₹250, poora mila", all(has(/5 Keychain @ ₹50/), has(/₹250 total/), has(/poora mila/)));
  }],
  ["PHONE2 number buttons name the number; a tap + a typed number at once get ONE consistent reply each", async (c) => {
    await c.say("10 bottle 2000 poora paid, 300 discount");
    c.expect("'300 discount'", "buttons [Quantity 300] [Rate ₹300] [Payment ₹300]",
      (_t, r) => ["Quantity 300", "Rate ₹300", "Payment ₹300"].every((x) => r?.choices.some((ch) => ch.title === x)));
    const before = c.replies.length;
    await Promise.all([c.tap("Quantity 300"), c.say("10")]);
    const burst = c.replies.slice(before).map((r) => r.text).join("\n");
    c.expect("tap 'Quantity 300' + typed '10' at the same moment", "handled one after the other: no 'entry abhi badli' clash, exactly one waiting entry",
      () => !/badal gayi|badli|changed meanwhile/i.test(burst) && c.pendingStatuses().filter((s) => s === "awaiting").length === 1);
  }],
  ["PHONE2 a different number answers '300 kya hai?'", async (c) => {
    await c.say("5 keychain 250 poora paid 40");
    // Either number can be read as the total; the OTHER one is asked about
    const n = c.stepReplies.map((r) => r.text).join(" ").match(/Aapne (\d+) bhi likha tha/)?.[1] ?? "";
    c.expect("'... 40'", "the unused number (40 or 250) is asked about", () => n === "40" || n === "250");
    await c.say("quantity 5 hi hai");
    c.expect("'quantity 5 hi hai' (changes nothing)", "the same number is STILL asked about (never dropped silently)", has(new RegExp(`${n || "none"} bhi likha tha`)));
    await c.say(`${n} galti se likha`);
    c.expect(`'${n} galti se likha'`, "dropped; then the confirmation, or (if the total is now unknown) the rate is asked: never a guess",
      (t) => !/bhi likha/.test(t) && /5 Keychain/.test(t) && (/Save/.test(t) || /kis rate/.test(t)));
  }],
  // ---------------- 28 Nov phone test 3 (founder's exact cases) ----------------
  ["PHONE3 odd total is saved, rate not asked; it is FINISHED and set aside", async (c) => {
    await c.say("3 thermos 1400 poora paid");
    c.expect("'3 thermos 1400 poora paid'", "'3 Thermos = ₹1,400', poora mila, Save; no rate question, no ₹466.67",
      (t, r) => /3 Thermos/.test(t) && /₹1,400 total/.test(t) && /poora mila/.test(t) && !/rate kitna|466/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.say("3 thermos 1200");
    c.expect("'3 thermos 1200' while it waits for Save", "NOT cancelled: 'Pichli entry (3 Thermos = ₹1,400 …) save nahi hui thi. Save karein?'",
      all(not(/cancel kar di/), has(/Pichli entry \(3 Thermos = ₹1,400/), has(/Save karein\?/)));
    await c.tap("Haan, save");
    c.expect("tap 'Haan, save'", "the ₹1,400 entry is confirmed", all(has(/Pichli entry bhi save/), has(/₹1,400/)));
  }],
  ["PHONE3 a finished entry in the Badlo menu is set aside, not cancelled", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.say("5 keychain 250 poora paid");
    c.expect("new sale while the Badlo menu is open", "the finished 10 Bottle is set aside and asked about", all(not(/cancel kar di/), has(/Pichli entry \(10 Bottle/)));
  }],
  ["PHONE3 ONE prompt lists all unsaved entries", async (c) => {
    await c.say("3 thermos 1200 poora paid");
    await c.say("4 thermos 1600 poora paid");
    await c.say("5 bottle 1000 poora paid");
    const prompts = c.stepReplies.filter((r) => /save nahi hui/.test(r.text));
    c.expect("third sale while 2 wait for Save", "exactly ONE prompt: '2 pichli entries save nahi hui hain' listing both + [Sab save karo] [Dekho / chuniye]",
      () => prompts.length === 1 && /2 pichli entries/.test(prompts[0].text) && /3 Thermos/.test(prompts[0].text) && /4 Thermos/.test(prompts[0].text) &&
        ["Sab save karo", "Dekho / chuniye"].every((x) => prompts[0].choices.some((ch) => ch.title === x)));
    await c.tap("Dekho / chuniye");
    c.expect("tap 'Dekho / chuniye'", "list of both, each choosable, + 'Sab save karo'", (_t, r) => r?.kind === "list" && r.choices.length === 3);
    await c.tap("1. 4 Thermos");
    c.expect("choose '4 Thermos'", "only that one saved", (t) => /Pichli entry bhi save/.test(t) && /4 Thermos/.test(t) && !/3 Thermos @/.test(t));
    await c.say("pichli save kar do");
    c.expect("'pichli save kar do'", "the remaining 3 Thermos is saved", all(has(/Pichli entry bhi save/), has(/3 Thermos/)));
  }],
  ["PHONE3 typed 'haan' after the several-entries prompt saves them all", async (c) => {
    await c.say("3 thermos 1200 poora paid");
    await c.say("4 thermos 1600 poora paid");
    await c.say("5 bottle 1000 poora paid");
    await c.say("haan");
    c.expect("typed 'haan'", "both thermos entries saved; the bottle sale still waits",
      (t) => /3 Thermos/.test(t) && /4 Thermos/.test(t) && c.pendingStatuses().filter((x) => x === "confirmed").length === 2 && c.pendingStatuses().includes("awaiting"));
  }],

  // ---------------- Stage 4: real records (variants: stock + cost live on the variant) ----------------
  ["STAGE4 founder's real setup messages, then sell a 'magic cup'", async (c) => {
    await c.say("naya item: pen");
    await c.tap("✅ Save");
    c.expect("'naya item: pen' + Save", "Pen added with its General variant", () => T.items.some((i) => i.name === "Pen") && T.variants.some((v) => v.is_general && v.item_id === T.items.find((i) => i.name === "Pen").id));
    await c.say("naam: magic cup = magic mug");
    await c.tap("✅ Save");
    c.expect("'naam: magic cup = magic mug' + Save", "alias saved", () => T.items.find((i) => i.name === "Magic Mug").aliases.includes("magic cup"));
    await c.say("stock: white mug 600, bottle 200, thermos 300, magic mug 100, keychain 1000, pen 2000");
    c.expect("opening stock message", "all 6 shown for Save, nothing changed yet", (t) => /White Mug: 600/.test(t) && /Pen: 2000/.test(t) && T.variants.every((v) => !v.stock_set_at));
    await c.tap("✅ Save");
    await c.say("cost: white mug 38, magic mug 50, thermos 180, keychain 13, pen 13, bottle 80");
    await c.tap("✅ Save");
    const g = (name: string) => T.variants.find((v) => v.is_general && v.item_id === T.items.find((i) => i.name === name).id);
    c.expect("cost message + Save", "stock and cost on each General variant",
      () => g("White Mug").stock_qty === 600 && g("Pen").stock_qty === 2000 && g("White Mug").cost_price === 38 && g("Bottle").cost_price === 80);
    await c.say("5 magic cup 500 poora paid");
    c.expect("'5 magic cup 500 poora paid'", "5 Magic Mug @ ₹100 (no variant question: one variant)", all(has(/5 Magic Mug @ ₹100/), not(/Kaunsi/)));
    await c.tap("✅ Save");
    c.expect("Save", "'Magic Mug 95 bache'", (t) => /Magic Mug 95 bache/.test(t) && g("Magic Mug").stock_qty === 95 && T.sales[0].variant_id === g("Magic Mug").id);
  }],
  ["STAGE4 old test entries (before go-live) can never be saved", async (c) => {
    const sale = { item_id: 3, variant_id: 13, item_name: "Bottle", quantity: 10, unit_price: 200, total: 2000, amount_paid: 2000, balance_due: 0,
      due_date: null, sale_date: null, customer_name: null, customer_phone: null, channel: "owner_direct", notes: null };
    const state = { entries: [], sales: [sale], question: null, asked: { kind: "confirm", index: -1 }, shown: "", original_text: "", replies: [], source_message_ids: [], previous_id: null };
    // Still waiting from the morning (before Stage 4), and one set aside earlier
    T.pending_entries.push({ id: 700, business_id: 1, user_id: 1, entry_type: "sale", status: "awaiting", created_at: "2026-11-28T08:00:00Z", extracted_json: state });
    T.pending_entries.push({ id: 701, business_id: 1, user_id: 1, entry_type: "sale", status: "expired", created_at: new Date().toISOString(),
      extracted_json: { ...state, parked_at: new Date().toISOString(), parked_complete: true, voided: "before_stage4" } });
    await c.tapId("s:700", "✅ Save");
    c.expect("old Save button (entry from before go-live)", "refused, no sale", (t) => !/Save ho gaya/.test(t) && T.sales.length === 0);
    await c.tapId("k:701:0:save", "Haan, save");
    c.expect("old 'Haan, save' on a cancelled test entry", "refused: 'purani test entry'", (t) => /purani test entry/.test(t) && T.sales.length === 0);
    await c.tapId("k:0:0:all", "Sab save karo");
    c.expect("old 'Sab save karo'", "nothing saved", () => T.sales.length === 0);
    await c.say("pichli save kar do");
    c.expect("'pichli save kar do'", "nothing to save", (t) => /koi bina-save entry nahi mili/.test(t) && T.sales.length === 0);
  }],
  ["STAGE4 Save writes sale + stock + due; double tap does nothing", async (c) => {
    await c.say("stock: bottle 200");
    await c.tap("✅ Save");
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✅ Save");
    c.expect("sale + Save", "'Save ho gaya' + 'Bottle 190 bache'; 1 sale, no due", (t) => /Save ho gaya/.test(t) && /Bottle 190 bache/.test(t) && T.sales.length === 1 && T.receivables.length === 0);
    await c.tap("✅ Save", 1);
    c.expect("old Save again", "nothing twice", () => T.sales.length === 1 && T.variants.find((v) => v.id === 13).stock_qty === 190);
    await c.say("5 bottle 1000, 400 mila, Gupta ji, baaki 30 tarikh tak");
    await c.tap("✅ Save");
    c.expect("part paid + Save", "due ₹600 for Gupta ji", () => T.receivables.length === 1 && T.receivables[0].amount === 600 && /Gupta/.test(T.receivables[0].customer_name));
  }],
  ["STAGE4 stock is never asked in a sale; more than stock = info line; below zero allowed", async (c) => {
    await c.say("stock: thermos 5");
    await c.tap("✅ Save");
    await c.say("10 thermos 4000 poora paid");
    c.expect("10 thermos, 5 in stock", "info line '⚠️ Stock mein sirf 5 Thermos hain', no question, Save offered",
      (t, r) => /Stock mein sirf 5 Thermos/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save") && !/kitna stock|stock kitna/i.test(t));
    await c.tap("✅ Save");
    c.expect("Save", "'Thermos -5 (⚠️ stock se zyada bika)'", (t) => /Thermos -5/.test(t) && T.sales.length === 1);
  }],
  ["STAGE4 price warning only from the variant's sales history; loss warning from its cost", async (c) => {
    await c.say("cost: bottle 120");
    await c.tap("✅ Save");
    await c.say("10 bottle 500 poora paid");
    c.expect("no sales history yet, ₹50 each", "only the loss warning (no price warning without history)", all(has(/Nuksaan/), not(/usual rate/)));
    // 5 earlier saved sales of Bottle General at ₹200 each
    for (let k = 0; k < 5; k++) T.sales.push({ id: 900 + k, business_id: 1, item_id: 3, variant_id: 13, quantity: 10, unit_price: 200, total: 2000, status: "active", date: "2026-11-27", sold_by_user_id: 1 });
    await c.say("10 bottle 600 poora paid");
    c.expect("₹60 each after 5 sales at ₹200", "price warning (usual ₹200) + loss", all(has(/usual rate ₹200 hai, yahan ₹60/), has(/Nuksaan/)));
    await c.say("10 bottle 1000 poora paid");
    c.expect("₹100 each (within half/double, below cost)", "loss only", all(has(/Nuksaan/), not(/usual rate/)));
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    c.from("910000000002");
    await c.say("10 bottle 1000 poora paid");
    c.expect("staff: same sale", "staff never sees cost or 'nuksaan'", all(not(/Nuksaan|cost|₹120/), has(/Save/)));
    await c.tap("✅ Save");
    c.expect("staff taps Save", "the owner is told: 'Nuksaan wali sale … cost ₹120'", (t) => /Nuksaan wali sale/.test(t) && /Dhruv/.test(t) && /₹120/.test(t) && T.sales.at(-1).channel === "staff_direct");
  }],
  ["STAGE4 variants: add, counts once, General not double-counted, named = no question", async (c) => {
    await c.say("stock: bottle 200");
    await c.tap("✅ Save");
    await c.say("variant: bottle 200ml, 300ml, 500ml");
    c.expect("'variant: bottle 200ml, 300ml, 500ml'", "shown for Save", (t) => /naye variants/.test(t) && /500ml/.test(t));
    await c.tap("✅ Save");
    c.expect("Save", "variants added + asks ONCE for their stock and cost", (t) => /Ab in variants ka abhi ka stock aur cost/.test(t) && T.variants.filter((v) => v.item_id === 3).length === 4);
    await c.say("stock: bottle 200ml 50, 300ml 80, 500ml 70");
    c.expect("the new variants' counts", "'Bottle General mein 200 the. Naye variants mein 200 daale, General ab 0. Theek hai?' + [Haan] [General mein kitne?]",
      (t, r) => /Bottle General mein 200 the\. Naye variants mein 200 daale, General ab 0\. Theek hai\?/.test(t) && ["Haan", "General mein kitne?"].every((x) => r?.choices.some((ch) => ch.title === x)));
    await c.tap("Haan");
    const vs = () => T.variants.filter((v) => v.item_id === 3);
    c.expect("tap Haan", "200ml 50, 300ml 80, 500ml 70, General 0: total still 200",
      () => vs().reduce((a, v) => a + v.stock_qty, 0) === 200 && vs().find((v) => v.is_general).stock_qty === 0);
    await c.say("10 bottle 500 ml 2000 paid");
    c.expect("'10 bottle 500 ml 2000 paid'", "10 Bottle 500ml @ ₹200; no 'Kaunsi', no '500 kya hai'", all(has(/10 Bottle 500ml @ ₹200/), not(/Kaunsi|500 bhi likha/)));
    await c.tap("✅ Save");
    c.expect("Save", "'Bottle 500ml 60 bache'", has(/Bottle 500ml 60 bache/));
    await c.say("5 bottle 1000 poora paid");
    c.expect("no variant said", "'Kaunsi Bottle?' with the variants + General / mixed", (t, r) => /Kaunsi Bottle\?/.test(t) && !!r?.choices.some((x) => x.title === "General / mixed") && !!r?.choices.some((x) => x.title === "300ml"));
    await c.tap("300ml");
    c.expect("choose 300ml", "5 Bottle 300ml @ ₹200", has(/5 Bottle 300ml @ ₹200/));
  }],
  ["STAGE4 General split: owner keeps a number in General", async (c) => {
    await c.say("stock: bottle 200");
    await c.tap("✅ Save");
    await c.say("variant: bottle 200ml, 500ml");
    await c.tap("✅ Save");
    await c.say("stock: bottle 200ml 50, 500ml 70");
    c.expect("counts for 2 new variants", "'General mein 200 the. … 120 daale, General ab 80'", has(/General mein 200 the\. Naye variants mein 120 daale, General ab 80/));
    await c.tap("General mein kitne?");
    c.expect("tap 'General mein kitne?'", "asks the number", has(/General mein kitne rakhne hain/));
    await c.say("20");
    const vs = () => T.variants.filter((v) => v.item_id === 3);
    c.expect("'20'", "General 20, 200ml 50, 500ml 70", (t) => /Ho gaya/.test(t) && vs().find((v) => v.is_general).stock_qty === 20 && vs().find((v) => v.name === "500ml").stock_qty === 70);
  }],
  ["STAGE4 more than 10 variants: most-sold 8 + General + 'Koi aur'", async (c) => {
    await c.say("variant: keychain d1, d2, d3, d4, d5, d6, d7, d8, d9, d10, d11");
    await c.tap("✅ Save");
    await c.say("5 keychain 250 poora paid");
    c.expect("'5 keychain 250 poora paid'", "list (max 10 rows): 8 designs + General / mixed + 'Koi aur (naam likhiye)'",
      (t, r) => /Kaunsi Keychain/.test(t) && r?.kind === "list" && r.choices.length === 10 && r.choices.some((x) => x.title === "Koi aur (naam likhiye)") && r.choices.some((x) => x.title === "General / mixed"));
    await c.tap("Koi aur");
    c.expect("tap 'Koi aur'", "asks the variant name", has(/Keychain ka variant likhiye/));
    await c.say("d11");
    c.expect("'d11'", "5 Keychain d11 @ ₹50", has(/5 Keychain d11 @ ₹50/));
  }],
  ["STAGE4 same customer: 'Sharmaji' / 'sharma' vs 'Sharma ji'", async (c) => {
    await c.say("10 bottle 2000, 500 mila, Sharma ji");
    await c.tap("✅ Save");
    await c.say("5 bottle 1000 udhaar Sharmaji");
    c.expect("'… Sharmaji' after a saved 'Sharma ji'", "'Sharmaji: kya yeh Sharma ji hain (pehle wale, ₹1,500 baaki)?' with buttons",
      (t, r) => /kya yeh Sharma ji hain \(pehle wale, ₹1,500 baaki\)/.test(t) && !!r?.choices.some((x) => x.title === "Haan, Sharma ji"));
    await c.tap("Haan, Sharma ji");
    c.expect("tap 'Haan, Sharma ji'", "confirmation uses 'Sharma ji'", all(has(/Sharma ji/), not(/Sharmaji/), has(/Save/)));
    await c.tap("✅ Save");
    await c.say("3 bottle 600 udhaar sharma");
    c.expect("'… sharma'", "asked again (₹2,500 baaki now)", has(/Sharma ji hain \(pehle wale, ₹2,500 baaki\)/));
    await c.tap("Naya customer");
    c.expect("tap 'Naya customer'", "a new customer must be told apart: asks to add something, offers [Sharma (2)]",
      (t, r) => /Pehchaan ke liye/.test(t) && !!r?.choices.some((x) => x.title === "Sharma (2)"));
    await c.tap("Sharma (2)");
    c.expect("tap 'Sharma (2)'", "the confirmation uses 'Sharma (2)' (not 'Sharma ji')", all(has(/Sharma \(2\)/), not(/Sharma ji/), has(/Save/)));
  }],
  ["STAGE4 owner adds an unknown item from the question", async (c) => {
    await c.say("30 pen 2000 advance");
    c.expect("'30 pen 2000 advance' (owner)", "'➕ Naya: pen' offered", (_t, r) => !!r?.choices.some((x) => x.title.startsWith("➕ Naya: pen")));
    await c.tap("➕ Naya: pen");
    c.expect("tap '➕ Naya: pen'", "'Naya item jod diya: Pen' + asks the rate/total", (t) => /Naya item jod diya: Pen/.test(t) && /kis rate/.test(t) && T.items.some((i) => i.name === "Pen"));
  }],
  ["STAGE4 setup problems; staff can't do setup", async (c) => {
    await c.say("naya item: steel bottle");
    await c.tap("✅ Save");
    c.expect("'naya item: steel bottle' + Save", "Steel Bottle added (category bottle)", () => T.items.some((i) => i.name === "Steel Bottle" && i.category === "bottle"));
    await c.say("2 steel bottle 700 poora paid");
    c.expect("'2 steel bottle 700 poora paid'", "2 Steel Bottle @ ₹350", has(/2 Steel Bottle @ ₹350/));
    await c.say("stock: mug 50");
    c.expect("'stock: mug 50' (which mug?)", "not understood, nothing saved", all(has(/samajh nahi aaye/), has(/Kuch save nahi hua/)));
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    c.from("910000000002");
    await c.say("stock: bottle 5");
    c.expect("staff: 'stock: bottle 5'", "'Yeh sirf owner kar sakte hain'", has(/sirf owner/));
  }],
  ["STAGE4 delete and correct a saved sale", async (c) => {
    await c.say("stock: bottle 200");
    await c.tap("✅ Save");
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✅ Save");
    await c.say("sale delete karo");
    c.expect("'sale delete karo'", "list of saved sales", (t, r) => /Kaunsi (saved )?sale/.test(t) && r?.kind === "list");
    await c.tap("10 Bottle");
    await c.tap("🗑 Delete");
    c.expect("pick + Delete", "'Sale hata di' + stock back to 200; sale kept as deleted",
      (t) => /Sale hata di/.test(t) && /Bottle 200 bache/.test(t) && T.sales[0].status === "deleted" && T.variants.find((v) => v.id === 13).stock_qty === 200);
    await c.say("5 bottle 1000 poora paid");
    await c.tap("✅ Save");
    await c.say("pichli sale galat thi, badlo");
    await c.tap("5 Bottle");
    await c.tap("✏️ Badlo");
    c.expect("pick + Badlo", "the sale shown for changing; old one still active until Save", (t) => /Saved sale badal rahe hain/.test(t) && T.sales.at(-1).status === "active");
    await c.say("quantity 4, total 800");
    // A new total: the payment is asked again (it was given for the old total; never assumed)
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title === "Poora mila")) await c.tap("Poora mila");
    await c.tap("✅ Save");
    c.expect("change + Save", "old sale 'replaced', new 4 Bottle active, stock 196",
      (t) => /Purani sale hata kar nayi save/.test(t) && T.sales.filter((x) => x.status === "active").length === 1 &&
        T.sales.find((x) => x.status === "active").quantity === 4 && T.sales.some((x) => x.status === "replaced") && T.variants.find((v) => v.id === 13).stock_qty === 196);
  }],
  ["STAGE4 staff: only own sales from today; paid dues need the owner", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✅ Save");
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    c.from("910000000002");
    await c.say("sale delete karo");
    c.expect("staff: 'sale delete' (owner's sale only)", "no sale of theirs to change", has(/aapki koi saved sale nahi/));
    await c.say("5 bottle 1000, 500 mila, Verma ji");
    await c.tap("✅ Save");
    T.receivables[0].amount_received = 300; // a payment came in against the due (Stage 6)
    await c.say("sale delete karo");
    await c.tap("5 Bottle");
    await c.tap("🗑 Delete");
    c.expect("staff deletes a sale with money received", "refused: only the owner", (t) => /sirf owner ise hata/.test(t) && T.sales.at(-1).status === "active");
    c.from("910000000000");
    await c.say("sale delete karo");
    await c.tap("5 Bottle");
    await c.tap("🗑 Delete");
    c.expect("owner deletes it", "asked to confirm first", has(/Phir bhi hatayein/));
    await c.tap("Haan, hatao");
    c.expect("'Haan, hatao'", "deleted, due cancelled", (t) => /Sale hata di/.test(t) && T.receivables[0].status === "cancelled");
  }],

  // ---------------- Understanding what people want (intent) ----------------
  ["UNDERSTAND delete in plain words (founder's exact sentence)", async (c) => {
    await c.say("3 bottle 600 udhaar Sharma ji");
    await c.tap("✅ Save");
    await c.say("शर्मा जी की 3 बॉटल 600 उधार हटा दो उन्होंने ऑर्डर कैंसिल कर दिया है");
    c.expect("'शर्मा जी की 3 बॉटल 600 उधार हटा दो…'", "'Yeh sale hatani hai? 3 Bottle …, Sharma ji' + [🗑 Delete] [Nahi]; nothing deleted yet",
      (t, r) => /Yeh sale hatani hai\?/.test(t) && /3 Bottle/.test(t) && /Sharma ji/.test(t) && ["🗑 Delete", "Nahi"].every((x) => r?.choices.some((ch) => ch.title === x)) && T.sales[0].status === "active");
    await c.tap("🗑 Delete");
    c.expect("tap Delete", "deleted, due cancelled", (t) => /Sale hata di/.test(t) && T.sales[0].status === "deleted" && T.receivables[0].status === "cancelled");
    c.expect("model use", "only the cheap model was used", () => !geminiCallsByModel()["gemini-3.5-flash"]);
  }],
  ["UNDERSTAND delete: several matches -> list; no match -> recent sales", async (c) => {
    await c.say("3 bottle 600 udhaar Sharma ji");
    await c.tap("✅ Save");
    await c.say("5 keychain 250 poora paid Sharma ji");
    await c.tap("✅ Save");
    await c.say("Sharma ji wali sale delete kar do");
    c.expect("'Sharma ji wali sale delete kar do' (2 sales)", "a list of both to choose from", (t, r) => /Kaunsi sale\?/.test(t) && r?.kind === "list" && r.choices.length === 2);
    await c.say("Verma ji ki 7 thermos wali sale hata do");
    c.expect("no such sale", "'Aisi koi saved sale nahi mili' + recent sales", (t, r) => /Aisi koi saved sale nahi mili/.test(t) && r?.kind === "list");
  }],
  ["UNDERSTAND correct in plain words", async (c) => {
    await c.say("4 bottle 800 poora paid Verma ji");
    await c.tap("✅ Save");
    await c.say("Verma ji wali sale mein 5 bottle the, 4 nahi");
    c.expect("'Verma ji wali sale mein 5 bottle the, 4 nahi'", "the saved sale opened with 5 Bottle (old one still active until Save)",
      (t) => /Saved sale badal rahe hain/.test(t) && /5 Bottle|Quantity 5/.test(t) && T.sales[0].status === "active");
  }],
  ["UNDERSTAND founder's long Gupta ji sentence", async (c) => {
    await c.say("गुप्ता जी को 10 बॉटल बेची मैंने 200 रुपये के हिसाब से और 2,000 रुपये बिल में उन्होंने सिर्फ 1,000 रुपये मुझे अभी दिए हैं. 1,000 रुपये बाकी 30 तारीख को देंगे");
    c.expect("the long Hindi sentence", "10 Bottle @ ₹200, Gupta ji, ₹1,000 mila, ₹1,000 baaki (30 Nov)",
      all(has(/10 Bottle @ ₹200/), has(/गुप्ता|Gupta/), has(/₹1,000 mila/), has(new RegExp(String.raw`₹1,000 baaki \(30 ${D30}\)`))));
  }],
  ["UNDERSTAND stock question; payment understood", async (c) => {
    await c.say("stock: bottle 200");
    await c.tap("✅ Save");
    await c.say("kitne bottle bache hain abhi");
    c.expect("'kitne bottle bache hain abhi'", "'📦 Abhi ka stock: • Bottle: 200'", has(/Abhi ka stock[\s\S]*Bottle: 200/));
    await c.say("Sharma ji ne 3000 de diye purane hisaab ke");
    c.expect("payment received (no dues saved yet)", "understood as a payment: 'Abhi kisi ka koi baaki nahi hai'", has(/kisi ka koi baaki nahi/));
  }],
  ["STRONGER model: normal sale, answers and buttons never use it", async (c) => {
    await c.say("10 bottle 2000");
    await c.tap("Poora mila");
    await c.tap("✅ Save");
    await c.say("5 keychain 250, 100 mila");
    await c.say("Gupta ji");
    c.expect("sale + buttons + typed answer", "0 stronger-model calls", () => !geminiCallsByModel()["gemini-3.5-flash"] && T.ai_calls.length === 0);
  }],
  ["STRONGER model: an unclear message uses it exactly once (fake Gemini)", async (c) => {
    const other = { intent: "other", target: { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null, question_kind: null }, taken_back: [], entries: [] };
    const sale = { ...other, intent: "sale", entries: [{ entry_type: "sale", item_words: "bottle", item_candidates: ["Bottle"], variant_words: null, quantity: 10, unit_price: null, total: 2000, amount_paid: 2000, fully_paid: true, balance: null, due_day: null, due_month: null, due_in_days: null, due_date: null, sale_day: null, sale_month: null, customer_name: null, customer_phone: null, channel: null, notes: null }] };
    setFakeGemini((model) => model.includes("lite") ? other : sale);
    const before = geminiCallsByModel()["gemini-3.5-flash"] ?? 0;
    await c.say("das botal ka hisaab 2000 poora ho gaya");
    c.expect("unclear to the cheap model", "the stronger model is tried ONCE and its answer used", (t) =>
      (geminiCallsByModel()["gemini-3.5-flash"] ?? 0) - before === 1 && /10 Bottle/.test(t) && T.ai_calls.length === 1 && T.ai_calls[0].outcome === "understood");
    await c.tap("✅ Save"); // (so the next message is a NEW message, not an answer to this sale)
    setFakeGemini(() => other);
    await c.say("woh 500 wala kaam ho gaya kya");
    c.expect("unclear to both", "tried once, 'Samajh nahi aaya', logged as misunderstood", (t) =>
      (geminiCallsByModel()["gemini-3.5-flash"] ?? 0) - before === 2 && /Samajh nahi aaya/.test(t) && T.misunderstood_messages.length === 1 && T.misunderstood_messages[0].reason === "unclear");
    await c.say("sale delete karo");
    c.expect("'sale delete karo' unclear to both (fake)", "a short business command DOES get the one stronger try", () => (geminiCallsByModel()["gemini-3.5-flash"] ?? 0) - before === 3);
    await c.say("hi");
    c.expect("'hi' (not business-like)", "no stronger call, nothing logged", () => (geminiCallsByModel()["gemini-3.5-flash"] ?? 0) - before === 3 && T.misunderstood_messages.length === 2);
  }],
  ["STRONGER model: the cap stops it at 20 per business per day (fake Gemini)", async (c) => {
    const other = { intent: "other", target: { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null, question_kind: null }, taken_back: [], entries: [] };
    setFakeGemini(() => other);
    const before = geminiCallsByModel()["gemini-3.5-flash"] ?? 0;
    for (let k = 0; k < 22; k++) await c.say(`kuch ${100 + k} wala hisaab samajh lo`);
    c.expect("22 unclear messages", "exactly 20 stronger calls; the rest 'Samajh nahi aaya' and logged as cap_reached",
      () => (geminiCallsByModel()["gemini-3.5-flash"] ?? 0) - before === 20 && T.ai_calls.length === 20 &&
        T.misunderstood_messages.filter((m) => m.reason === "cap_reached").length === 2 && T.misunderstood_messages.length === 22);
  }],

  // ---------------- Step 1: stock received (supplier bills) ----------------
  ["STOCK IN typed: '100 bottle aaye 8000 ka bill'", async (c) => {
    await c.say("100 bottle aaye 8000 ka bill");
    c.expect("'100 bottle aaye 8000 ka bill'", "'📦 Stock aaya: +100 Bottle (₹80)' for Save; nothing changed yet",
      (t, r) => /Stock aaya/.test(t) && /\+100 Bottle \(₹80\)/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save") && T.variants.find((v) => v.id === 13).stock_qty === 0);
    await c.tap("✅ Save");
    c.expect("Save", "stock 100, cost ₹80, purchase recorded", (t) => /Stock add ho gaya/.test(t) && /Bottle → 100/.test(t) &&
      T.variants.find((v) => v.id === 13).stock_qty === 100 && T.variants.find((v) => v.id === 13).cost_price === 80 && T.purchases.length === 1 && T.purchase_items[0].quantity === 100);
    await c.tap("✅ Save", 0);
    c.expect("Save again", "nothing twice", () => T.purchases.length === 1 && T.variants.find((v) => v.id === 13).stock_qty === 100);
  }],
  ["STOCK IN printed bill photo (Sharma Traders)", async (c) => {
    await c.say("naya item: pen");
    await c.tap("✅ Save");
    await c.photo("purchase_bill.jpg");
    c.expect("📷 supplier bill", "+100 Bottle (₹80), +50 Pen (₹13), Sharma Traders, bill total ₹8,650",
      all(has(/Stock aaya/), has(/\+100 Bottle \(₹80\)/), has(/\+50 Pen \(₹13\)/), has(/Sharma Traders/i), has(/Bill total: ₹8,650/)));
    await c.tap("✅ Save");
    const pen = T.items.find((i) => i.name === "Pen");
    c.expect("Save", "both stocks up; supplier + total recorded", () => T.variants.find((v) => v.id === 13).stock_qty === 100 &&
      T.variants.find((v) => v.item_id === pen.id).stock_qty === 50 && /sharma/i.test(T.purchases[0].supplier_name) && T.purchases[0].total === 8650);
  }],
  ["STOCK IN bill with an unknown item: asked before creating it", async (c) => {
    await c.photo("purchase_newitem.jpg");
    c.expect("📷 bill with 'Steel Jug'", "'Steel Jug list mein nahi hai' + [➕ Naya item] [Doosra item] [Chhod do]; nothing created yet",
      (t, r) => /Steel Jug/i.test(t) && /list mein nahi hai/.test(t) && ["➕ Naya item", "Doosra item", "Chhod do"].every((x) => r?.choices.some((ch) => ch.title === x)) && !T.items.some((i) => /jug/i.test(i.name)));
    await c.tap("➕ Naya item");
    c.expect("tap '➕ Naya item'", "Steel Jug created; summary +20 Thermos (₹180), +10 Steel Jug (₹150)",
      (t) => T.items.some((i) => /Steel Jug/i.test(i.name)) && /\+20 Thermos \(₹180\)/.test(t) && /\+10 Steel Jug \(₹150\)/i.test(t));
    await c.tap("✅ Save");
    c.expect("Save", "both added", () => T.purchase_items.length === 2);
  }],
  ["STOCK IN handwritten bill: unsure item is asked; cost change shown", async (c) => {
    await c.say("cost: white mug 35");
    await c.tap("✅ Save");
    await c.photo("purchase_hand.jpg");
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title === "Haan, Magic Mug")) await c.tap("Haan, Magic Mug"); // "magic cup" = Magic Mug?
    c.expect("📷 Gupta Supplies bill", "+200 White Mug (₹38) with '(cost ₹35 → ₹38)', +50 Magic Mug (₹52)",
      all(has(/\+200 White Mug \(₹38\)/), has(/cost ₹35 → ₹38/), has(/\+50 Magic Mug \(₹52\)/)));
    await c.tap("✅ Save");
    c.expect("Save", "White Mug cost now ₹38", () => T.variants.find((v) => v.id === 11).cost_price === 38 && T.variants.find((v) => v.id === 11).stock_qty === 200);
  }],
  ["STOCK IN variant asked; staff never see or change cost", async (c) => {
    await c.say("variant: bottle 500ml, 1 litre");
    await c.tap("✅ Save");
    await c.say("100 bottle aaye 9000 ka bill");
    c.expect("bottle with variants, none said", "'Kaunsi 100 Bottle?'", (t, r) => /Kaunsi 100 Bottle/.test(t) && !!r?.choices.some((x) => x.title === "500ml"));
    await c.tap("500ml");
    c.expect("pick 500ml", "+100 Bottle 500ml (₹90)", has(/\+100 Bottle 500ml \(₹90\)/));
    await c.tap("✅ Save");
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    c.from("910000000002");
    await c.say("50 bottle 500 ml aaye 5000 ka bill");
    c.expect("staff: stock in", "+50 Bottle 500ml, no cost shown", (t) => /\+50 Bottle 500ml/.test(t) && !/₹100|₹90|cost/.test(t));
    await c.tap("✅ Save");
    const v500 = T.variants.find((v) => v.name === "500ml");
    c.expect("staff Save", "stock 150; cost stays ₹90 (staff bills don't change cost)", () => v500.stock_qty === 150 && v500.cost_price === 90);
  }],

  // ---------------- Step 2: payments received + dues ----------------
  ["PAYMENT oldest due first; similar name asked; dues list", async (c) => {
    await c.say("3 bottle 600 udhaar Sharma ji");
    await c.tap("✅ Save");
    await c.say("5 bottle 1000 udhaar Sharma ji");
    await c.tap("✅ Save");
    await c.say("2 thermos 800, 300 mila, Gupta ji");
    await c.tap("✅ Save");
    await c.say("kaun kitna dena hai");
    c.expect("'kaun kitna dena hai'", "dues by customer, oldest first, with the total", (t) => /Baaki \(sabse purana pehle\)/.test(t) && /1\. Sharma ji: ₹1,600/.test(t) && /2\. Gupta ji: ₹500/.test(t) && /Kul baaki: ₹2,100/.test(t));
    await c.say("Sharma ji ne 900 de diye");
    c.expect("'Sharma ji ne 900 de diye'", "'💰 Sharma ji ne ₹900 diye. Baaki ₹1,600 → ₹700' for Save; nothing changed yet",
      (t, r) => /Sharma ji ne ₹900 diye/.test(t) && /₹1,600 → ₹700/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save") && T.payments.length === 0);
    await c.tap("✅ Save");
    c.expect("Save", "oldest due (₹600) paid, the next one ₹300 received; 2 payment rows",
      (t) => /Payment save ho gaya/.test(t) && /₹700/.test(t) && T.receivables[0].status === "paid" && T.receivables[1].amount_received === 300 && T.receivables[1].status === "partial" && T.payments.length === 2);
    await c.say("sharmaji ne 200 diye");
    c.expect("'sharmaji ne 200 diye' (same name without 'ji' spacing)", "the same customer: 'Sharma ji ne ₹200 diye. Baaki ₹700 → ₹500'", all(has(/Sharma ji ne ₹200/), has(/₹700 → ₹500/)));
  }],
  ["PAYMENT amount asked; more than due asked; no due -> choose", async (c) => {
    await c.say("2 thermos 800, 300 mila, Gupta ji");
    await c.tap("✅ Save");
    await c.say("Gupta ji ka payment aa gaya");
    c.expect("no amount said", "'Gupta ji ne kitne diye? (Baaki ₹500)'", has(/Gupta ji ne kitne diye\? \(Baaki ₹500\)/));
    await c.say("300");
    c.expect("'300'", "confirm ₹500 → ₹200", has(/₹500 → ₹200/));
    await c.tap("❌ Cancel");
    await c.say("Gupta ji ne 5000 diye");
    c.expect("more than due", "'baaki sirf ₹500 hai' + [Sirf ₹500]", (t, r) => /baaki sirf ₹500/.test(t) && !!r?.choices.some((x) => x.title === "Sirf ₹500"));
    await c.tap("Sirf ₹500");
    c.expect("tap 'Sirf ₹500'", "confirm ₹500 → ₹0", has(/₹500 → ₹0/));
    await c.tap("✅ Save");
    await c.say("Verma ji ne 200 diye");
    c.expect("'Verma ji ne 200 diye' (no dues at all now)", "'Abhi kisi ka koi baaki nahi hai'", has(/kisi ka koi baaki nahi/));
  }],
  ["PAYMENT Hindi; unknown name -> list of customers with dues", async (c) => {
    await c.say("3 bottle 600 udhaar Sharma ji");
    await c.tap("✅ Save");
    await c.say("शर्मा जी ने 600 रुपये दे दिए");
    c.expect("Hindi payment ('शर्मा जी' vs saved 'Sharma ji')", "asked: 'kya yeh Sharma ji hain (₹600 baaki)?'", has(/kya yeh Sharma ji hain \(pehle wale, ₹600 baaki\)/));
    await c.tap("Haan, Sharma ji");
    c.expect("tap Haan", "confirm ₹600 → ₹0", has(/Sharma ji ne ₹600 diye[\s\S]*₹600 → ₹0/));
    await c.tap("❌ Cancel");
    await c.say("Verma ji ne 200 diye");
    c.expect("'Verma ji' has no due", "'koi pending baaki nahi mila. Kiska payment hai?' + Sharma ji to choose", (t, r) => /pending baaki nahi mila/.test(t) && !!r?.choices.some((x) => x.title.startsWith("Sharma ji")));
  }],

  // ---------------- Step 3: expenses ----------------
  ["EXPENSE two at once, categories, Save", async (c) => {
    await c.say("200 chai, 500 transport");
    c.expect("'200 chai, 500 transport'", "'🧾 Kharcha: ₹200 chai (Other), ₹500 transport (Courier / transport), Kul ₹700'; nothing saved yet",
      (t, r) => /Kharcha/.test(t) && /₹200[^\n]*chai[^\n]*\(Other\)/i.test(t) && /₹500[^\n]*transport[^\n]*\(Courier \/ transport\)/i.test(t) && /Kul: ₹700/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save") && T.expenses.length === 0);
    await c.tap("✅ Save");
    c.expect("Save", "2 expenses saved with their categories", () => T.expenses.length === 2 && T.expenses.some((e) => e.category === "courier_transport" && e.amount === 500) && T.expenses.some((e) => e.category === "other" && e.amount === 200));
    await c.tap("✅ Save", 0);
    c.expect("Save again", "nothing twice", () => T.expenses.length === 2);
  }],
  ["EXPENSE bijli bill; owner's new category asked; staff logs without total", async (c) => {
    await c.say("bijli bill 1500 diya");
    c.expect("'bijli bill 1500 diya'", "₹1,500 (Bijli)", has(/₹1,500[^\n]*\(Bijli\)/));
    await c.tap("✅ Save");
    await c.say("packing ka saman 650 ka liya, tape aur box");
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title === "Haan")) {
      c.expect("new category word", "'Nayi kharcha category … banayein?' asked first", has(/Nayi kharcha category/));
      await c.tap("Haan");
    }
    c.expect("packing expense", "₹650 shown for Save", has(/₹650/));
    await c.tap("✅ Save");
    c.expect("Save", "saved (new category only with the owner's yes)", () => T.expenses.some((e) => e.amount === 650) && T.expense_categories.every((x) => x.business_id === 1));
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    c.from("910000000002");
    await c.say("300 auto, 150 chai");
    c.expect("staff: two expenses", "shown without the 'Kul' total", (t) => /₹300/.test(t) && /₹150/.test(t) && !/Kul/.test(t));
    await c.tap("✅ Save");
    c.expect("staff Save", "saved, paid by Dhruv", () => T.expenses.filter((e) => e.paid_by_user_id === 2).length === 2);
  }],
  ["EXPENSE from a bill photo text", async (c) => {
    await c.say("Electricity bill: Amount payable Rs 2,340 paid today");
    c.expect("electricity bill text", "₹2,340 (Bijli)", has(/₹2,340[^\n]*\(Bijli\)/));
  }],

  // ---------------- Step 4: the daily report ----------------
  ["REPORT 'aaj ka hisaab': every number; staff see only sales + stock", async (c) => {
    await c.say("stock: bottle 100, thermos 30, keychain 10");
    await c.tap("✅ Save");
    await c.say("cost: bottle 120");
    await c.tap("✅ Save");
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✅ Save");
    await c.say("5 thermos 2500, 1000 mila, Gupta ji");
    await c.tap("✅ Save");
    await c.say("Gupta ji ne 500 diye");
    await c.tap("✅ Save");
    await c.say("200 chai");
    await c.tap("✅ Save");
    await c.say("4 keychain 200 poora paid");
    await c.say("3 keychain 150 poora paid");
    await c.tap("Cancel"); // the 4 keychain entry stays unsaved
    await c.tap("✅ Save");
    await c.say("aaj ka hisaab");
    c.expect("owner: 'aaj ka hisaab'", "sales ₹4,650 (3), collected ₹3,650 (sale ₹3,150 + udhaar mein se mila ₹500), kharcha ₹200, net ₹3,450, new dues ₹1,500, pending ₹1,000, profit ₹800, low stock Keychain 7, 1 unsaved",
      all(has(/Sale: ₹4,650 \(3 sale\)/), has(/Paisa aaya: ₹3,650 \(sale ₹3,150 \+ udhaar mein se mila ₹500\)/), has(/Kharcha: ₹200/), has(/net cash\): ₹3,450/),
        has(/Naya baaki: ₹1,500/), has(/Kul baaki: ₹1,000 \(1 customer\)/), has(/Munafa: ₹800/), has(/Kam stock: Keychain 7/), has(/Bina save entries: 1/), has(/4 Keychain/),
        has(/Stock ki keemat: ₹10,800 \(cost par\)/), has(/Maal kharida: ₹0/)));
    await c.say("kal ka hisaab");
    c.expect("owner: 'kal ka hisaab'", "yesterday: no sales", has(/Sale: ₹0 \(0 sale\)/));
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    c.from("910000000002");
    await c.say("aaj ka hisaab batao");
    c.expect("staff: 'aaj ka hisaab batao'", "sales + stock only: no collection, expenses, profit, cost", (t) => /Sale: ₹4,650/.test(t) && /Kam stock/.test(t) && !/Paisa aaya|Kharcha|Munafa|net cash|Bina save|keemat|Maal kharida|cost/i.test(t));
  }],

  // ---------------- Corrections to a WAITING entry (bug 28 Nov) + one payment question ----------------
  ["WAITING founder's exact: 'Aree galti ho gyi, Pen 10 rup each' fixes the waiting entry", async (c) => {
    T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] }); T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    await c.say("Bottle 2 pc 120 each / Pen 10pc 1 rup each");
    c.expect("'Bottle 2 pc 120 each / Pen 10pc 1 rup each'", "ONE question for both: 'Dono sales ka payment?' [Sab poora mila] [Kuch baaki hai] [Har sale ka alag]",
      (t, r) => /Dono sales ka payment/.test(t) && ["Sab poora mila", "Kuch baaki hai", "Har sale ka alag"].every((x) => r?.choices.some((ch) => ch.title === x)));
    await c.say("Aree galti ho gyi, Pen 10 rup each me sale kiya hai");
    c.expect("'Aree galti ho gyi, Pen 10 rup each me sale kiya hai'", "applied to the WAITING entry: '✏️ Update: 10 Pen @ ₹10 = ₹100', the payment question again; no saved-sale search",
      (t, r) => /✏️ Update: 10 Pen @ ₹10 = ₹100/.test(t) && !/saved sale|Saved sale/.test(t) && /Dono sales ka payment/.test(t) && !!r?.choices.some((x) => x.title === "Sab poora mila"));
    await c.tap("Sab poora mila");
    c.expect("tap 'Sab poora mila'", "both: 2 Bottle @ ₹120 = ₹240 and 10 Pen @ ₹10 = ₹100, poora mila", all(has(/2 Bottle @ ₹120/), has(/10 Pen @ ₹10/), has(/poora mila/), has(/Save/)));
    await c.tap("✅ Save");
    c.expect("Save", "2 sales saved", () => T.sales.length === 2 && T.sales.some((x) => x.item_id === 6 && x.unit_price === 10));
  }],
  ["WAITING 'Kuch baaki hai' on the one payment question -> asked sale by sale", async (c) => {
    await c.say("2 bottle 400, 5 keychain 250");
    await c.tap("Kuch baaki hai");
    c.expect("tap 'Kuch baaki hai'", "then sale by sale: 'Sale 1: ₹400 mein se kitna payment mila?'", (t, r) => /Sale 1/.test(t) && c.isPaymentQuestion(t, r));
  }],
  ["WAITING regressions: 'nahi nahi 12 bottle the', 'sorry, 2500 tha'", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.say("nahi nahi 12 bottle the");
    c.expect("'nahi nahi 12 bottle the' (waiting at Save)", "applied: 12 Bottle (rate question or Update), not a new sale, nothing cancelled",
      (t) => /12 Bottle|Quantity 12/.test(t) && !/cancel kar di|Pichli entry/.test(t));
    await c.say("10 bottle 2000");
    await c.say("sorry, 2500 tha");
    c.expect("'sorry, 2500 tha' (waiting at payment)", "'✏️ Update: 10 Bottle @ ₹250 = ₹2,500' + payment question", (t, r) => /✏️ Update: 10 Bottle @ ₹250 = ₹2,500/.test(t) && c.isPaymentQuestion(t, r));
  }],
  ["WAITING but the message is about an earlier SAVED sale -> saved-sale search", async (c) => {
    await c.say("4 bottle 800 poora paid Verma ji");
    await c.tap("✅ Save");
    await c.say("5 keychain 250");
    await c.say("pichli sale galat thi, Verma ji wali mein 5 bottle the");
    c.expect("'pichli sale galat thi, Verma ji wali mein 5 bottle the'", "the saved Verma ji sale is opened for changing", has(/Saved sale badal rahe hain/));
  }],

  // ---------------- Ask anything + insights (numbers from code, never the AI) ----------------
  ["ASK ANYTHING: free-form questions in Hinglish / Hindi / English map to the right answer", async (c) => {
    const d = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    Object.assign(T.variants.find((v: any) => v.id === 13), { cost_price: 120, stock_qty: 30, stock_set_at: d(20) });
    Object.assign(T.variants.find((v: any) => v.id === 11), { cost_price: 40, stock_qty: 500, stock_set_at: d(20) });
    let id = 700;
    const sale = (date: string, item: number, variant: number, qty: number, price: number, cost: number, customer: string, by: number, lead: string | null = null) =>
      T.sales.push({ id: id++, business_id: 1, date, item_id: item, variant_id: variant, quantity: qty, unit_price: price, total: qty * price, amount_paid: qty * price, balance_due: 0, cost_price_at_sale: cost, customer_name: customer, sold_by_user_id: by, lead_source: lead, status: "active" });
    const today = d(0);
    sale(today, 3, 13, 10, 200, 120, "Shivam", 1, "indiamart");
    sale(today, 1, 11, 20, 100, 40, "Gupta ji", 2);
    T.expenses.push({ id: 1, business_id: 1, date: d(7), amount: 900, category: "courier_transport" });
    T.receivables.push({ id: 1, business_id: 1, sale_id: 700, customer_name: "Shivam", amount: 1500, amount_received: 0, status: "pending" });
    const Q: [string, string, RegExp][] = [
      ["Is mahine Shivam ne kitna kharida?", "Shivam's summary", /Shivam, Is mahine[\s\S]*₹2,000 ka maal/],
      ["Sabse zyada profit kis item pe?", "most profit by item", /sabse zyada munafa[\s\S]*1\. White Mug: munafa ₹1,200/],
      ["Pichle hafte kitna kharcha hua?", "last week's expenses", /Pichle hafte[\s\S]*kharcha ₹900/],
      ["aaj kitna munafa hua?", "today's profit", /Munafa ₹2,000 \(50%\)/],
      ["white mug is mahine kitne bike?", "White Mug sales this month", /White Mug[\s\S]*Bikri ₹2,000 \(1 sale, 20 pcs\)/],
      ["who owes us the most money?", "dues", /Sabse zyada baaki[\s\S]*Shivam: ₹1,500/],
      ["which item will run out first?", "stock run-out", /Stock kab khatam hoga[\s\S]*Bottle: 30 bache/],
      ["इस महीने सबसे ज़्यादा क्या बिका?", "top items (Hindi)", /sabse zyada bike[\s\S]*1\. White Mug: 20 pcs/],
      ["is hafte ki bikri pichle hafte se zyada hai kya?", "compare weeks", /Is hafte[\s\S]*₹4,000[\s\S]*Pichle hafte/],
      ["sabse accha lead source kaunsa hai?", "lead sources", /1\. IndiaMART: ₹2,000/],
      ["Dhruv ne is mahine kitna becha?", "sales by person", /Dhruv: ₹2,000 \(1\)/],
      ["top customer kaun hai is mahine?", "top customers", /top customers[\s\S]*(Gupta ji|Shivam): ₹2,000/],
      ["stock kitne ka pada hai?", "stock value", /Stock ki keemat \(cost par\): ₹23,600/],
    ];
    for (const [q, what, re] of Q) {
      await c.say(q);
      c.expect(`'${q}'`, what, has(re));
    }
    await c.say("agle mahine GST kitna bharna padega?");
    c.expect("unsupported", "'Yeh abhi nahi bata sakte' + suggested questions", all(has(/Yeh abhi nahi bata sakte/), has(/Yeh pooch sakte hain/)));
    c.from("910000000002");
    await c.say("is mahine ka profit kitna hua?");
    c.expect("staff asks profit", "owner only, no amounts", all(has(/sirf owner/), not(/₹/)));
    await c.say("sabse zyada kya bika is mahine?");
    c.expect("staff asks best sellers", "answered", has(/1\. White Mug: 20 pcs/));
  }],

  // ---------------- "Update:" only for a real correction (founder's example, 29 Nov) ----------------
  ["UPDATE LINE: answering 'Kaunsa mug?' shows the normal summary; a correction shows '✏️ Update:'", async (c) => {
    await c.say("शर्मा जी को 1 दर्जन मग दिया 1800 के, 1000 जमा बाकी उधार");
    c.expect("founder's message", "asks which mug", (t, r) => /mug/i.test(t) && !!r?.choices.some((x) => x.title.startsWith("White Mug")));
    await c.say("white mug");
    c.expect("'white mug' (an answer)", "the normal summary: 12 White Mug @ ₹150 = ₹1,800, ₹1,000 mila, ₹800 baaki; NO 'Update:' / 'Badla:'",
      all(has(/12 White Mug @ ₹150/), has(/₹1,000 mila/), has(/₹800 baaki/), has(/Save/), not(/Update:|Badla:|बदला:/)));
    await c.say("galti ho gayi, rate 160 tha");
    c.expect("'galti ho gayi, rate 160 tha' (a correction)", "'✏️ Update: 12 White Mug @ ₹160 …'", has(/✏️ Update: 12 White Mug @ ₹160/));
  }],

  // ---------------- Two customers with similar names (the "Shivam" bug, 29 Nov) ----------------
  ["TWO SHIVAMS: 'Naya customer' stays separate everywhere (founder's exact messages)", async (c) => {
    await c.say("75 bottle 17000 Shivam bhaiya ko, 1500 mila");
    await c.tap("✅ Save");
    await c.say("Shivam bhaiya ne 10000 de diye");
    await c.tap("✅ Save");
    c.expect("setup", "Shivam bhaiya owes ₹5,500", () => T.receivables.length === 1 && T.receivables[0].amount - T.receivables[0].amount_received === 5500);
    await c.say("Indiamart wale Shivam ko 10 bottle 2000, 500 mila, PO 45 din");
    c.expect("founder's message 1", "'kya yeh Shivam bhaiya hain (pehle wale, ₹5,500 baaki)?'", (t, r) => /Shivam bhaiya hain \(pehle wale, ₹5,500 baaki\)/.test(t) && !!r?.choices.some((x) => x.title === "Naya customer"));
    await c.tap("Naya customer");
    c.expect("tap 'Naya customer'", "asks for a distinguishing name, offers [Shivam (2)]", (t, r) => /Pehchaan ke liye/.test(t) && /Shivam bhaiya/.test(t) && !!r?.choices.some((x) => x.title === "Shivam (2)"));
    await c.tap("Shivam (2)");
    c.expect("tap 'Shivam (2)'", "confirmation for Shivam (2), ₹1,500 baaki", all(has(/Shivam \(2\)/), has(/₹1,500 baaki/), has(/Save/)));
    await c.tap("✅ Save");
    c.expect("saved", "a separate due for 'Shivam (2)' (₹1,500); Shivam bhaiya still ₹5,500",
      () => T.receivables.some((r: any) => r.customer_name === "Shivam (2)" && r.amount === 1500) && T.receivables.some((r: any) => r.customer_name === "Shivam bhaiya" && r.amount - r.amount_received === 5500));
    await c.say("kaun kitna dena hai");
    c.expect("dues list", "two separate lines: Shivam bhaiya ₹5,500 and Shivam (2) ₹1,500 (never ₹7,000)", all(has(/Shivam bhaiya: ₹5,500/), has(/Shivam \(2\): ₹1,500/), not(/Shivam[^\n]*₹7,000/)));
    await c.say("Shivam ne 500 de diye");
    c.expect("founder's message 2", "'Kaunse Shivam?' with both customers and what each owes; nothing merged",
      (t, r) => /Kaunse Shivam\?/.test(t) && /Shivam bhaiya \(₹5,500 baaki\)/.test(t) && /Shivam \(2\) \(₹1,500 baaki\)/.test(t) && !/₹7,000/.test(t) && (r?.choices.length ?? 0) >= 2);
    await c.tap("Shivam (2)");
    c.expect("tap 'Shivam (2)'", "'Shivam (2) ne ₹500 diye. Baaki ₹1,500 → ₹1,000'", all(has(/Shivam \(2\) ne ₹500 diye/), has(/₹1,500 → ₹1,000/)));
    await c.tap("✅ Save");
    c.expect("saved", "the payment went to Shivam (2) only; Shivam bhaiya unchanged at ₹5,500",
      () => T.receivables.find((r: any) => r.customer_name === "Shivam (2)").amount_received === 500 && T.receivables.find((r: any) => r.customer_name === "Shivam bhaiya").amount_received === 10000);
    await c.say("Shivam bhaiya ne 1000 diye");
    c.expect("'Shivam bhaiya ne …' (an exact name, but another Shivam exists)", "still asks 'Kaunse Shivam bhaiya?'", has(/Kaunse Shivam bhaiya\?/));
    await c.say("1");
    c.expect("typed '1'", "Shivam bhaiya: Baaki ₹5,500 → ₹4,500", all(has(/Shivam bhaiya ne ₹1,000 diye/), has(/₹5,500 → ₹4,500/)));
    await c.tap("❌ Cancel");
    await c.say("Shivam ka khata");
    c.expect("'Shivam ka khata'", "'Kaunse Shivam?' with buttons", (t, r) => /Kaunse Shivam\?/.test(t) && !!r?.choices.some((x) => x.title.startsWith("Shivam (2)")));
    await c.tap("Shivam (2)");
    c.expect("tap 'Shivam (2)'", "only Shivam (2)'s khata: sale ₹2,000, payment ₹500, ₹1,000 baaki; no ₹17,000",
      all(has(/Shivam \(2\) ka khata/), has(/Abhi baaki: ₹1,000/), not(/17,000/)));
    await c.say("Shivam ka source Referral");
    c.expect("'Shivam ka source Referral'", "asks which Shivam (never sets it on both)", (t) => /Kaunse Shivam\?/.test(t) && !T.sales.some((x: any) => x.lead_source === "referral"));
    await c.tap("Shivam bhaiya");
    c.expect("tap 'Shivam bhaiya'", "only Shivam bhaiya's sale", () => T.sales.filter((x: any) => x.lead_source === "referral").length === 1 && T.sales.find((x: any) => x.customer_name === "Shivam (2)").lead_source === "indiamart");
    await c.say("Shivam ko 5 bottle 1000 udhaar");
    c.expect("a new sale to 'Shivam'", "'Kaunse Shivam?' with both + Naya customer", (t, r) => /Kaunse Shivam\?/.test(t) && !!r?.choices.some((x) => x.title === "Naya customer"));
    await c.tap("Shivam bhaiya");
    c.expect("tap 'Shivam bhaiya'", "the sale is for Shivam bhaiya", all(has(/Shivam bhaiya/), has(/Save/)));
  }],
  ["TWO SHIVAMS: a typed distinguishing name; a typed name that still clashes is asked again", async (c) => {
    await c.say("10 bottle 2000 Shivam bhaiya ko, 500 mila");
    await c.tap("✅ Save");
    await c.say("Shivam ko 3 bottle 600 udhaar");
    await c.tap("Naya customer");
    await c.say("Shivam bhai");
    c.expect("typed 'Shivam bhai' (looks the same as 'Shivam bhaiya')", "asked again to add something", (t) => /Pehchaan ke liye/.test(t));
    await c.say("Shivam Aminabad");
    c.expect("typed 'Shivam Aminabad'", "confirmation for Shivam Aminabad", all(has(/Shivam Aminabad/), has(/Save/)));
    await c.say("galti ho gayi, 4 bottle the");
    c.expect("a correction afterwards", "the name stays 'Shivam Aminabad' (not asked again)", all(has(/4 Bottle/), has(/Shivam Aminabad/), not(/Pehchaan ke liye|kya yeh Shivam/)));
    await c.tap("Haan, ₹800");
    c.expect("tap 'Haan, ₹800'", "still Shivam Aminabad, no customer question", all(has(/Shivam Aminabad/), not(/Pehchaan ke liye|kya yeh Shivam|Kaunse/)));
    await c.say("kuch nahi mila");
    c.expect("'kuch nahi mila'", "still Shivam Aminabad, ready to save", all(has(/Shivam Aminabad/), has(/Save/), not(/Pehchaan ke liye|kya yeh Shivam|Kaunse/)));
    await c.tap("✅ Save");
    c.expect("saved", "two separate customers", () => T.receivables.some((r: any) => r.customer_name === "Shivam Aminabad") && T.receivables.some((r: any) => r.customer_name === "Shivam bhaiya"));
  }],

  // ---------------- Due dates, lead source, ledger ----------------
  ["DUE DATES: none said = 15 days; 'PO 45 din'; 'due by 15 Feb'", async (c) => {
    const d = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
    await c.say("3 bottle 600 udhaar Sharma ji");
    c.expect("no due date said", `₹600 baaki (${d(15)}): 15 days after the sale`, has(new RegExp(`₹600 baaki \\(${d(15)}\\)`)));
    await c.tap("✅ Save");
    c.expect("saved", "the due has that date", () => T.receivables[0].due_date === new Date(Date.now() + 15 * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
    await c.say("5 bottle 1000 udhaar Gupta ji, PO 45 din");
    c.expect("'PO 45 din'", `₹1,000 baaki (${d(45)})`, has(new RegExp(`₹1,000 baaki \\(${d(45)}\\)`)));
    await c.tap("✅ Save");
    await c.say("2 thermos 800 Verma ji ko, 300 mila, baaki due by 15 Feb");
    c.expect("'due by 15 Feb'", "₹500 baaki (15 Feb)", has(/₹500 baaki \(15 Feb\)/));
  }],
  ["LEAD SOURCE from the message; reused for the same customer; never asked", async (c) => {
    await c.say("Indiamart wale Shivam ko 10 bottle 2000 poora paid");
    c.expect("'Indiamart wale Shivam ko …'", "no question about the source", (t) => /Save/.test(t) && !/source|IndiaMART kahan/i.test(t));
    await c.tap("✅ Save");
    c.expect("saved", "lead source indiamart", () => T.sales[0].lead_source === "indiamart");
    await c.say("Shivam ko 5 bottle 1000 poora paid");
    await c.tap("✅ Save");
    c.expect("Shivam's next sale (no source said)", "the same source is reused", () => T.sales[1].lead_source === "indiamart");
    await c.say("Gupta ji ko 3 bottle 600 poora paid");
    await c.tap("✅ Save");
    c.expect("a customer without a known source", "Not set (never asked, never guessed)", () => T.sales[2].lead_source == null);
  }],
  ["LEDGER asked in other words", async (c) => {
    await c.say("3 bottle 600 udhaar Sharma ji");
    await c.tap("✅ Save");
    await c.say("Sharma ji ne 400 de diye");
    await c.tap("✅ Save");
    await c.say("Sharma ji ne ab tak kitna liya aur kitna dena hai, poora hisaab bhejo");
    c.expect("ledger in other words", "Sharma ji ka khata with the sale, the payment and ₹200 due", all(has(/Sharma ji ka khata/), has(/Payment mila ₹400/), has(/Abhi baaki: ₹200/)));
  }],

  // ---------------- Typed number words (step 3.4) ----------------
  ["TYPED number words", async (c) => {
    await c.say("das bottle do hazaar poora paid");
    c.expect("'das bottle do hazaar poora paid'", "10 Bottle @ ₹200, ₹2,000, poora mila", all(has(/10 Bottle @ ₹200/), has(/₹2,000 total/), has(/poora mila/)));
    await c.tap("✅ Save");
    await c.say("paanch keychain dhai sau, poora paid");
    c.expect("'paanch keychain dhai sau'", "5 Keychain @ ₹50, ₹250", all(has(/5 Keychain @ ₹50/), has(/₹250 total/)));
    await c.tap("✅ Save");
    await c.say("200 ka ek, 10 bottle, poora paid");
    c.expect("'200 ka ek' (ek = per piece)", "10 Bottle @ ₹200, no '1 kya hai' question", all(has(/10 Bottle @ ₹200/), not(/1 kya hai/)));
  }],

  ["TYPED due date 'kal tak' (calculated in code)", async (c) => {
    const tomorrow = new Date(Date.now() + 5.5 * 3600e3 + 86400e3); // India time + 1 day
    const label = tomorrow.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
    await c.say("10 bottle 2000 Verma ji ko, 500 mila, baaki kal tak");
    c.expect("'baaki kal tak'", `₹1,500 baaki (${label}) = tomorrow`, all(has(/₹1,500 baaki/), (t) => t.includes(`(${label})`)));
  }],

  // ---------------- Languages (step 3.3b) ----------------
  ["LANG first message asks, then handles it", async (c) => {
    c.setUser({ language_chosen: false });
    await c.say("10 bottle 2000");
    c.expect("first message", "language buttons English / Hinglish / हिंदी, nothing else yet",
      (t, r) => ["English", "Hinglish", "हिंदी"].every((x) => r?.choices.some((ch) => ch.title === x)) && !c.isPaymentQuestion(t, r));
    await c.tap("English");
    c.expect("tap English", "English confirmation, then the held sale's payment question in English",
      (t, r) => /reply in English/.test(t) && /Of ₹2,000, how much was paid/.test(t) && c.isPaymentQuestion(t, r) &&
        !!r?.choices.some((x) => x.title === "Fully paid"));
    c.expect("saved choice", "user language saved as english", () => c.user.language === "english" && c.user.language_chosen === true);
  }],

  ["LANG language name typed at first contact", async (c) => {
    c.setUser({ language_chosen: false });
    await c.say("hindi");
    c.expect("typed 'hindi'", "Hindi confirmation, language saved", (t) => /अब बात हिंदी में होगी/.test(t) && c.user.language === "hindi");
  }],

  ["LANG Hindi user, full flow", async (c) => {
    c.setUser({ language: "hindi" });
    await c.say("10 bottle 2000");
    c.expect("'10 bottle 2000'", "Hindi payment question + Hindi buttons",
      (t, r) => /₹2,000 में से कितना पेमेंट मिला/.test(t) && c.isPaymentQuestion(t, r) && !!r?.choices.some((x) => x.title === "पूरा मिला"));
    await c.tap("पूरा मिला");
    c.expect("tap पूरा मिला", "Hindi confirmation: '✅ सेव करें, … ✏️ बदलें' + [✅ सेव करें] [✏️ बदलें]",
      (t, r) => /10 Bottle @ ₹200/.test(t) && /पूरा मिला ✅/.test(t) && /सही है तो ✅ सेव करें, गलत हो तो ✏️ बदलें।/.test(t) &&
        ["✅ सेव करें", "✏️ बदलें"].every((x) => r?.choices.some((ch) => ch.title === x)));
    await c.tap("✏️ बदलें");
    c.expect("tap बदलें", "Hindi edit menu", (_t, r) => r?.kind === "list" && ["प्रोडक्ट", "पीस", "रेट", "कस्टमर", "पेमेंट"].every((x) => r.choices.some((ch) => ch.title === x)));
    await c.tap("पीस");
    await c.say("4");
    c.expect("पीस > '4' (total was given)", "'✏️ अपडेट: 4 Bottle' + 'रेट ₹200 ही है? … ₹800' with Hindi buttons",
      (t, r) => /✏️ अपडेट: 4 Bottle/.test(t) && /रेट ₹200 ही है/.test(t) && ["हाँ, ₹800", "टोटल ₹2,000 ही"].every((x) => r?.choices.some((ch) => ch.title === x)));
    await c.tap("हाँ, ₹800");
    c.expect("tap 'हाँ, ₹800'", "'✏️ अपडेट: 4 Bottle @ ₹200 = ₹800' + payment buttons",
      (t, r) => /✏️ अपडेट: 4 Bottle @ ₹200 = ₹800/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["LANG English PRD example", async (c) => {
    c.setUser({ language: "english" });
    await c.say("25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh");
    c.expect("PRD example (Hinglish input)", "English reply: ₹2,000 received, ₹3,000 due (30 Nov)",
      all(has(/25 White Mug/), has(/₹2,000 received/), has(new RegExp(String.raw`₹3,000 due \(30 ${D30}\)`)), has(/✅ Save/)));
  }],

  ["LANG 'language' re-shows the waiting entry", async (c) => {
    await c.say("10 bottle 2000");
    await c.say("language");
    c.expect("typed 'language'", "language buttons", (_t, r) => ["English", "Hinglish", "हिंदी"].every((x) => r?.choices.some((ch) => ch.title === x)));
    await c.tap("हिंदी");
    c.expect("tap हिंदी", "Hindi confirmation + the same payment question, now in Hindi",
      (t, r) => /अब बात हिंदी में होगी/.test(t) && /₹2,000 में से कितना पेमेंट मिला/.test(t) && c.isPaymentQuestion(t, r));
    await c.tap("Poora mila");
    c.expect("tap the OLD Hinglish 'Poora mila'", "refused as an old button (in Hindi)", has(/पुराना बटन/));
    await c.tap("पूरा मिला");
    c.expect("tap the new 'पूरा मिला'", "Hindi confirmation", has(/पूरा मिला ✅/));
  }],

  ["LANG udhaar wording", async (c) => {
    await c.say("10 bottle 2000 Gupta ji ko udhaar");
    c.expect("udhaar", "says 'kuch nahi mila' instead of '₹0 mila'", all(has(/kuch nahi mila/), not(/₹0 mila/), has(/₹2,000 baaki/)));
  }],

  // ---------------- New sale while an entry waits at a question (bug from 27 Nov, 3:56) ----------------
  ["NEW SALE at payment question (diff qty)", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Quantity");
    await c.say("4");
    c.expect("setup: 4 Bottle waits at payment question", "payment question for ₹800", (t, r) => /₹800/.test(t) && c.isPaymentQuestion(t, r));
    await c.say("10 bottle 200 ka ek poora paid");
    c.expect("new '10 bottle 200 ka ek poora paid'", "'Pichli entry (4 Bottle …) … cancel kar di' + 10 Bottle @ ₹200, ₹2,000, poora mila",
      all(has(/Pichli entry \(4 Bottle/), has(/cancel kar di/), has(/Sale: 10 Bottle @ ₹200/), has(/₹2,000 total/), has(/poora mila/)));
    await c.tap("Poora mila", 0);
    c.expect("tap the OLD 'Poora mila' (₹800 entry)", "refused, old entry not revived", all(has(/purana button/i), not(/4 Bottle/)));
  }],

  ["NEW SALE at payment question (diff product)", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Quantity");
    await c.say("4");
    await c.say("5 thermos 2000 poora paid");
    c.expect("new '5 thermos 2000 poora paid'", "old 4 Bottle cancelled + 5 Thermos @ ₹400, poora mila",
      all(has(/Pichli entry \(4 Bottle/), has(/cancel kar di/), has(/Sale: 5 Thermos @ ₹400/), has(/poora mila/), not(/Sale: 4 Bottle/)));
  }],

  ["NEW SALE at customer question", async (c) => {
    await c.say("10 bottle 2000");
    await c.tap("Kuch baaki hai");
    await c.say("500");
    c.expect("setup: waits for customer name", "asks whose ₹1,500 baaki", has(/₹1,500 baaki/));
    await c.say("3 thermos 1200 poora paid");
    c.expect("new '3 thermos 1200 poora paid'", "old entry cancelled + 3 Thermos @ ₹400",
      all(has(/cancel kar di/), has(/Sale: 3 Thermos @ ₹400/), has(/poora mila/)));
  }],

  ["NEW SALE while asked for customer name", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Customer");
    await c.say("10 bottle 2000");
    // The old entry was FINISHED (only the customer was being edited): set aside + asked, never cancelled
    c.expect("'10 bottle 2000' instead of a name", "NOT saved as customer name; new payment buttons; finished old entry set aside ('Save karein?')",
      (t) => !/✏️ Update: .*10 bottle 2000/i.test(t) && /₹2,000 mein se kitna payment mila/.test(t) && /Pichli entry \(10 Bottle.*Save karein\?/.test(t) && !/cancel kar di/.test(t));
  }],

  ["NEW SALE in Hindi at payment question", async (c) => {
    await c.say("10 bottle 2000");
    await c.say("5 बोतल 1000 पूरा पेमेंट");
    c.expect("new Hindi sale", "old cancelled + 5 Bottle @ ₹200, poora mila",
      all(has(/cancel kar di/), has(/Sale: 5 Bottle @ ₹200/), has(/poora mila/)));
  }],

  ["Every typed number used or asked", async (c) => {
    await c.say("10 bottle 2000, 1500 mila, 300 discount");
    c.expect("'..., 300 discount'", "300 is shown (e.g. as a note) or asked about, never dropped", has(/300/));
  }],

  // ---------------- Badlo menu (UX fix) ----------------
  ["Badlo shows a menu, not examples", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    c.expect("tap Badlo", "list menu: Product, Quantity, Rate, Customer, Payment, cancel; no bullet examples",
      (t, r) => r?.kind === "list" && !/•/.test(t) &&
        ["Product", "Quantity", "Rate", "Customer", "Payment", "Poori entry cancel karo"].every((x) => r.choices.some((ch) => ch.title === x)));
  }],

  ["Badlo + bare '4' asks what it is", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.say("4");
    c.expect("Badlo -> '4'", "'4 kya hai' + [Quantity 4] [Rate ₹4] [Payment ₹4], nothing changed",
      (t, r) => /4 kya hai/.test(t) && ["Quantity 4", "Rate ₹4", "Payment ₹4"].every((x) => r?.choices.some((ch) => ch.title === x)) && !/Update:/.test(t));
    await c.tap("Quantity");
    c.expect("tap Quantity", "'✏️ Update: 4 Bottle @ ₹200 = ₹800' + payment buttons",
      (t, r) => /✏️ Update: 4 Bottle @ ₹200 = ₹800/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["Badlo + bare '1000' -> Payment", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.say("1000");
    await c.tap("Payment");
    c.expect("'1000' > Payment", "'✏️ Update: ... ₹1,000 mila' then asks the customer for ₹1,000 baaki",
      all(has(/✏️ Update: 10 Bottle @ ₹200 = ₹2,000, ₹1,000 mila/), has(/₹1,000 baaki/), has(/customer/i)));
  }],

  ["Badlo + '1' is not Save", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.say("1");
    c.expect("Badlo -> '1'", "asks '1 kya hai', does NOT save", all(has(/1 kya hai/), not(/Save ho gaya/)));
  }],

  ["Bare number on the confirmation screen", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.say("4");
    c.expect("'4' (no Badlo)", "asks '4 kya hai' instead of guessing", has(/4 kya hai/));
  }],

  ["Badlo > Payment > Kuch baaki hai", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Payment");
    c.expect("tap Payment", "payment buttons for ₹2,000", (t, r) => /₹2,000/.test(t) && c.isPaymentQuestion(t, r));
    await c.tap("Kuch baaki hai");
    await c.say("500");
    c.expect("'500'", "'✏️ Update: ... ₹500 mila' + who owes ₹1,500", all(has(/✏️ Update: .*₹500 mila/), has(/₹1,500 baaki/)));
  }],

  ["Typed 'payment' after Badlo", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.say("payment");
    c.expect("typed 'payment'", "payment buttons (same as tapping Payment)", (t, r) => c.isPaymentQuestion(t, r));
  }],

  ["Badlo > Rate", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Rate");
    await c.say("250");
    c.expect("Rate > '250'", "'✏️ Update: 10 Bottle @ ₹250 = ₹2,500' + payment buttons",
      (t, r) => /✏️ Update: 10 Bottle @ ₹250 = ₹2,500/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["Badlo > Customer", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Customer");
    await c.say("Verma ji");
    c.expect("Customer > 'Verma ji'", "'✏️ Update: ..., Verma ji', still poora mila, Save/Badlo",
      (t, r) => /✏️ Update: .*Verma ji/.test(t) && /poora mila/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
  }],

  ["Badlo > Product", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Product");
    c.expect("tap Product", "product menu", (_t, r) => r?.kind === "list" && !!r.choices.some((x) => x.title === "Thermos"));
    await c.tap("Thermos");
    c.expect("pick Thermos", "'✏️ Update: 10 Thermos ...'", has(/✏️ Update: 10 Thermos/));
  }],

  ["Badlo > cancel", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Poori entry cancel karo");
    c.expect("tap cancel", "entry cancelled", has(/cancel kar di/));
    await c.tap("✅ Save");
    c.expect("tap the old Save", "refused, nothing saved", all(has(/purana button/i), not(/Save ho gaya/)));
  }],

  // ---------------- Earlier bugs (must stay fixed) ----------------
  ["Plain 'mug' asks which mug", async (c) => {
    await c.say("5 mug 500 cash");
    c.expect("'5 mug 500 cash'", "buttons White Mug + Magic Mug",
      (_t, r) => ["White Mug", "Magic Mug"].every((n) => r?.choices.some((x) => x.title === n)));
    await c.tap("Magic Mug");
    c.expect("tap Magic Mug", "5 Magic Mug, ₹500, poora mila", all(has(/5 Magic Mug/), has(/₹500 total/), has(/poora mila/)));
    await c.tap("✅ Save");
    c.expect("tap Save", "confirmed", has(/Save ho gaya/));
    await c.tap("White Mug");
    c.expect("tap OLD White Mug button", "refused as old button", has(/purana button|pehle hi save/i));
    await c.tap("✅ Save");
    c.expect("tap Save again", "not saved twice", has(/pehle hi save/i));
  }],

  ["Hindi 'मग' asks which mug", async (c) => {
    await c.say("5 मग 500 कैश");
    c.expect("'5 मग 500 कैश'", "buttons White Mug + Magic Mug",
      (_t, r) => ["White Mug", "Magic Mug"].every((n) => r?.choices.some((x) => x.title === n)));
  }],

  ["Unknown product 'pen'", async (c) => {
    await c.say("5 pen 500 paid");
    c.expect("'5 pen 500 paid'", "'not in list' + product menu", (t, r) => /list mein nahi/.test(t) && r?.kind === "list");
    await c.tap("Bottle");
    c.expect("pick Bottle", "₹500 total, no invented rate/total", (t) =>
      /₹500/.test(t) && !/₹200|₹1,000/.test(t) && (/5 Bottle @ ₹100/.test(t) || /poora total tha/.test(t)));
  }],

  ["Quantity change when TOTAL was given", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Quantity");
    await c.say("4");
    c.expect("Badlo > Quantity > '4'", "'✏️ Update: 4 Bottle' then 'Rate ₹200 hi hai? ... ₹800'",
      all(has(/✏️ Update: 4 Bottle/), has(/Rate ₹200 hi hai/), has(/₹800/)));
    await c.tap("Haan, ₹800");
    c.expect("tap 'Haan, ₹800'", "'✏️ Update: 4 Bottle @ ₹200 = ₹800'; payment asked again",
      (t, r) => /✏️ Update: 4 Bottle @ ₹200 = ₹800/.test(t) && !/₹500/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["'Kuch baaki hai' then full total", async (c) => {
    await c.say("10 bottle 2000");
    await c.tap("Kuch baaki hai");
    await c.say("2000");
    c.expect("typed 2000", "asks 'poora mil gaya?'", has(/poora total hai/));
  }],

  ["Paid in full + due date contradiction", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.say("2000 mila baaki 5 tarikh tak");
    c.expect("typed '2000 mila baaki 5 tarikh tak'", "typed correction works without menu: 'Sahi kya hai?', no rate question",
      all(has(/Sahi kya hai/), not(/kis rate/)));
  }],

  ["Part payment + customer + due date (PRD)", async (c) => {
    await c.say("25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh");
    c.expect("PRD example", "25 White Mug, Sharma ji, ₹3,000 baaki (30 Nov)",
      all(has(/25 White Mug/), has(/Sharma/i), has(/₹2,000 mila/), has(/₹3,000 baaki/), has(new RegExp(String.raw`30 ${D30}`))));
  }],

  // ---------------- First real day (30 Nov): the exact messages ----------------
  ["REAL 30 Nov: PDF bill read like a photo; short summary, no phone/e-mail/GSTIN; stock then known", async (c) => {
    await c.document("purchase_invoice.pdf", "PRINT G.pdf");
    if (c.stepReplies.at(-1)?.choices.some((x) => x.title === "Haan, Bottle")) await c.tap("Haan, Bottle"); // "WATER BOTTLE" = Bottle?
    const all1 = c.replies.map((r) => r.text).join("\n");
    c.expect("📄 'PRINT G.pdf' (Sharma Enterprises invoice)", "'Maine padha (bill)': supplier + bill no. + lines; NO phone, e-mail or GSTIN anywhere",
      () => /Maine padha \(bill\)/.test(all1) && /Sharma Enterprises/i.test(all1) && /SE\/26-27\/14/.test(all1) &&
        !/98765|43210|4012345|[\w.]+@[\w-]+\.|09ABCDE1234F1Z5|GSTIN/i.test(all1) && !/Yeh message abhi samajh nahi sakta/.test(all1));
    c.expect("…then", "Stock aaya: +50 Bottle (₹80), +100 White Mug (₹42)", all(has(/Stock aaya/), has(/\+50 Bottle \(₹80\)/), has(/\+100 White Mug \(₹42\)/)));
    await c.tap("✅ Save");
    c.expect("Save", "stock added: Bottle 50, White Mug 100", () => T.variants.find((v) => v.id === 13).stock_qty === 50 && T.variants.find((v) => v.id === 11).stock_qty === 100);
    await c.say("stock");
    c.expect("'stock'", "Bottle 50 and White Mug 100 shown (never 'stock set nahi hai' for them)",
      all(has(/White Mug: 100/), has(/Bottle: 50/), not(/(White Mug|Bottle): stock set nahi hai/)));
  }],
  ["REAL 30 Nov: 'Dtf 15pc / Sublimation paper 2pc' -> 'Yeh kya hai?' -> Stock aaya", async (c) => {
    await c.say("Dtf 15pc\nSublimation paper 2pc");
    c.expect("'Dtf 15pc / Sublimation paper 2pc'", "'Yeh kya hai?' [📦 Stock aaya] [🛒 Sale] [💸 Kharcha]; no 'Kharche ki rakam'",
      (t, r) => /Yeh kya hai\?/.test(t) && ["📦 Stock aaya", "🛒 Sale", "💸 Kharcha"].every((x) => r?.choices.some((ch) => ch.title === x)) && !/rakam/.test(t));
    await c.tap("📦 Stock aaya");
    c.expect("tap '📦 Stock aaya'", "handled as stock received (Dtf asked about / shown), not an expense",
      all(has(/dtf/i), not(/Kharch/), not(/Samajh nahi aaya/)));
  }],
  ["REAL 30 Nov: 'Naya item jhode' -> how to add one", async (c) => {
    await c.say("Naya item jhode");
    c.expect("'Naya item jhode'", "'Kaunsa item jodna hai? Likhiye: naya item: naam'", has(/^Kaunsa item jodna hai\? Likhiye: naya item: naam$/));
  }],
  ["REAL 30 Nov: Dhruv's register text, then 'Cancel kro sab' cancels what waits (no saved-sale search)", async (c) => {
    T.users.push({ id: 2, business_id: 1, name: "Dhruv", role: "sales_stock", phone: "910000000002", active: true, language: "hinglish", language_chosen: true, held_message: null, default_channel: "staff_direct" });
    c.from("910000000002");
    await c.say("04.11.2026 32 6 PEC A4 DTF @50/- 300 ₹ 300.00\n14.11.2026 7 A4 DTF 08 PEC @50/- 8 ₹ 400.00\n16.11.2026 12 WHITE MUG W/P 01 PEC 2 ₹ 150.00\n18.11.2026 1 SUBLIMATION A4 34 PAGES 34 ₹ 340.00\n18.11.2026 10 WHITE MUG AAA 25 BOX @42/- 900 ₹ 37,800.00");
    if (/1 box mein kitne/.test(c.stepReplies.at(-1)?.text ?? "")) await c.say("36");
    // Read as sales (as on 30 Nov): answer the item questions as Dhruv did
    for (let i = 0; i < 6 && /list mein nahi hai/.test(c.stepReplies.at(-1)?.text ?? "") && c.stepReplies.at(-1)?.choices.some((x) => x.title === "Magic Mug"); i++) await c.tap("Magic Mug");
    const asked = c.replies.filter((r) => /Aapne \d+ (bhi )?likha tha/.test(r.text));
    c.expect("after the item answers", "any 'Aapne N likha tha' has buttons (incl. 'Galti se likha'), never just 'Likh ke bataiye'",
      () => asked.every((r) => r.choices.some((x) => x.title === "Galti se likha") && !/Likh ke bataiye/.test(r.text)));
    c.expect("…", "something is waiting", () => c.pendingStatuses().includes("awaiting"));
    await c.say("Cancel kro sab");
    c.expect("'Cancel kro sab'", "'Theek hai, entry cancel kar di.'; no saved-sale search",
      all(has(/^Theek hai, entry cancel kar di\.$/), not(/saved sale nahi mili/)));
    c.expect("…", "no entry left waiting", () => !c.pendingStatuses().includes("awaiting"));
  }],
  ["REAL 2 sales with serial numbers: each stray number asked for its own line, with buttons", async (c) => {
    await c.say("28/11 32 6 bottle @50 300 paid\n28/11 7 keychain @50 350 paid");
    for (let i = 0; i < 4; i++) {
      const r = c.stepReplies.at(-1);
      if (!r || !/Aapne ([\d.,]+) (bhi )?likha tha/.test(r.text)) break;
      const n = r.text.match(/Aapne ([\d.,]+) (bhi )?likha tha/)![1];
      c.expect(`'Aapne ${n} likha tha'`, "names its sale line and offers [Rate ₹N] [Payment ₹N] [Galti se likha]",
        (t, x) => /Sale \d: \d+ (Bottle|Keychain)/.test(t) && [`Rate ₹${n}`, `Payment ₹${n}`, "Galti se likha"].every((y) => x?.choices.some((ch) => ch.title === y)));
      await c.tap("Galti se likha");
    }
    c.expect("after 'Galti se likha'", "both sales shown for Save: 6 Bottle ₹300, 7 Keychain ₹350",
      (t, r) => /6 Bottle/.test(t) && /7 Keychain/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
  }],
  ["REAL number buttons: a stray number -> [Quantity][Rate][Payment][Galti se likha]; 'Galti se likha' drops it", async (c) => {
    await c.say("10 bottle 2000 poora paid, bill 32");
    const r = c.stepReplies.at(-1);
    if (r?.choices.some((x) => x.title === "Galti se likha")) {
      c.expect("'… bill 32'", "32 asked with 4 choices", () => ["Rate ₹32", "Payment ₹32", "Galti se likha"].every((x) => r!.choices.some((ch) => ch.title === x)));
      await c.tap("Galti se likha");
    }
    c.expect("'Galti se likha' (or 32 not left over)", "10 Bottle, ₹2,000 total, poora mila + Save; 32 not asked again",
      (t, r2) => /10 Bottle/.test(t) && /₹2,000 total/.test(t) && !/Aapne 32/.test(t) && !!r2?.choices.some((x) => x.title === "✅ Save"));
  }],

  // ---------------- 1 Dec: one payment for a whole order; a correction inside the message ----------------
  ["REAL 1 Dec: 'Verma ji / 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk' = ONE order payment", async (c) => {
    T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] }); T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    T.items.push({ id: 7, business_id: 1, name: "T-shirts", category: "t-shirt", stock_qty: 0, aliases: [] }); T.variants.push({ id: 17, business_id: 1, item_id: 7, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    await c.say("Verma ji\n200 pen @70\n20 t shirt @200\n3000 paid baaki 30 dec tk");
    c.expect("father's exact order", "no payment question again; 'Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki (30 Dec)', for Save",
      (t, r) => !/kitna payment mila/.test(t) && /200 Pen/.test(t) && /20 T-shirts/.test(t) && /Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki \(30 Dec\)/.test(t) && !/₹6,000|₹17,000|₹11,000 baaki \(30 Dec\)\n\n🧾/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.tap("✅ Save");
    const paid = T.sales.reduce((a, x) => a + Number(x.amount_paid ?? 0), 0), due = T.sales.reduce((a, x) => a + Number(x.balance_due ?? 0), 0);
    c.expect("Save", "2 sales; ₹3,000 paid in all (never twice), ₹15,000 due", () => T.sales.length === 2 && paid === 3000 && due === 15000);
  }],
  ["REAL 1 Dec (b): one line with '/': 'Verma ji / 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk' = ONE order payment", async (c) => {
    T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] }); T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    T.items.push({ id: 7, business_id: 1, name: "T-shirts", category: "t-shirt", stock_qty: 0, aliases: [] }); T.variants.push({ id: 17, business_id: 1, item_id: 7, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    await c.say('Verma ji / 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk');
    c.expect('Verma ji / 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk', "no payment question; 'Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki (30 Dec)'; ₹3,000 on ONE line only; Save",
      (t, r) => !/kitna payment mila|jod nahi raha|sales ka payment/.test(t) && /Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki \(30 Dec\)/.test(t) &&
        (t.match(/₹3,000 mila/g) ?? []).length === 2 && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.tap("✅ Save");
    const paid = T.sales.reduce((a, x) => a + Number(x.amount_paid ?? 0), 0), due = T.sales.reduce((a, x) => a + Number(x.balance_due ?? 0), 0);
    c.expect("Save", "2 sales; ₹3,000 paid in all, ₹15,000 due", () => T.sales.length === 2 && paid === 3000 && due === 15000);
  }],
  ["REAL 1 Dec (b): 'Shukla ji/' one line: 'Shukla ji/ 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk' = ONE order payment", async (c) => {
    T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] }); T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    T.items.push({ id: 7, business_id: 1, name: "T-shirts", category: "t-shirt", stock_qty: 0, aliases: [] }); T.variants.push({ id: 17, business_id: 1, item_id: 7, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    await c.say('Shukla ji/ 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk');
    c.expect('Shukla ji/ 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk', "no payment question; 'Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki (30 Dec)'; ₹3,000 on ONE line only; Save",
      (t, r) => !/kitna payment mila|jod nahi raha|sales ka payment/.test(t) && /Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki \(30 Dec\)/.test(t) &&
        (t.match(/₹3,000 mila/g) ?? []).length === 2 && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.tap("✅ Save");
    const paid = T.sales.reduce((a, x) => a + Number(x.amount_paid ?? 0), 0), due = T.sales.reduce((a, x) => a + Number(x.balance_due ?? 0), 0);
    c.expect("Save", "2 sales; ₹3,000 paid in all, ₹15,000 due", () => T.sales.length === 2 && paid === 3000 && due === 15000);
  }],
  ["REAL 1 Dec (b): commas: 'Verma ji, 200 pen @70, 20 t shirt @200, 3000 paid, baaki 30 dec tk' = ONE order payment", async (c) => {
    T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] }); T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    T.items.push({ id: 7, business_id: 1, name: "T-shirts", category: "t-shirt", stock_qty: 0, aliases: [] }); T.variants.push({ id: 17, business_id: 1, item_id: 7, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    await c.say('Verma ji, 200 pen @70, 20 t shirt @200, 3000 paid, baaki 30 dec tk');
    c.expect('Verma ji, 200 pen @70, 20 t shirt @200, 3000 paid, baaki 30 dec tk', "no payment question; 'Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki (30 Dec)'; ₹3,000 on ONE line only; Save",
      (t, r) => !/kitna payment mila|jod nahi raha|sales ka payment/.test(t) && /Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki \(30 Dec\)/.test(t) &&
        (t.match(/₹3,000 mila/g) ?? []).length === 2 && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.tap("✅ Save");
    const paid = T.sales.reduce((a, x) => a + Number(x.amount_paid ?? 0), 0), due = T.sales.reduce((a, x) => a + Number(x.balance_due ?? 0), 0);
    c.expect("Save", "2 sales; ₹3,000 paid in all, ₹15,000 due", () => T.sales.length === 2 && paid === 3000 && due === 15000);
  }],
  ["REAL 1 Dec (b): one sentence: 'Verma ji ko 200 pen 70 ke aur 20 t shirt 200 ki, 3000 diye, baaki 30 dec' = ONE order payment", async (c) => {
    T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] }); T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    T.items.push({ id: 7, business_id: 1, name: "T-shirts", category: "t-shirt", stock_qty: 0, aliases: [] }); T.variants.push({ id: 17, business_id: 1, item_id: 7, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    await c.say('Verma ji ko 200 pen 70 ke aur 20 t shirt 200 ki, 3000 diye, baaki 30 dec');
    c.expect('Verma ji ko 200 pen 70 ke aur 20 t shirt 200 ki, 3000 diye, baaki 30 dec', "no payment question; 'Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki (30 Dec)'; ₹3,000 on ONE line only; Save",
      (t, r) => !/kitna payment mila|jod nahi raha|sales ka payment/.test(t) && /Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki \(30 Dec\)/.test(t) &&
        (t.match(/₹3,000 mila/g) ?? []).length === 2 && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.tap("✅ Save");
    const paid = T.sales.reduce((a, x) => a + Number(x.amount_paid ?? 0), 0), due = T.sales.reduce((a, x) => a + Number(x.balance_due ?? 0), 0);
    c.expect("Save", "2 sales; ₹3,000 paid in all, ₹15,000 due", () => T.sales.length === 2 && paid === 3000 && due === 15000);
  }],
  ["REAL 1 Dec: 3-line order, 'poora paid' on its own line -> every line fully paid, one confirmation", async (c) => {
    await c.say("Gupta ji\n10 bottle @100\n5 keychain @50\n4 white mug @150\npoora paid");
    c.expect("3 lines + 'poora paid'", "no payment question; Poora order: ₹1,850 total, poora mila; Save",
      (t, r) => /Poora order: ₹1,850 total, poora mila/.test(t) && !/kitna payment mila|Dono sales|sales ka payment/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
  }],
  ["REAL 1 Dec: 3-line order, one part payment -> order total + one baaki", async (c) => {
    await c.say("Gupta ji\n10 bottle @100\n5 keychain @50\n4 white mug @150\n1000 mila baaki 15 tarikh");
    c.expect("3 lines + '1000 mila'", "order ₹1,850 total, ₹1,000 mila, ₹850 baaki; no per-sale payment question",
      (t, r) => /Poora order: ₹1,850 total, ₹1,000 mila, ₹850 baaki/.test(t) && !/kitna payment mila/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
    await c.tap("✅ Save");
    const paid = T.sales.reduce((a, x) => a + Number(x.amount_paid ?? 0), 0);
    c.expect("Save", "3 sales, ₹1,000 paid in all", () => T.sales.length === 3 && paid === 1000);
  }],
  ["REAL 1 Dec: 'Aman wali pen sale mein rate 35 tha' -> pick the sale -> '✏️ Update: 20 Pen @ ₹35 = ₹700'", async (c) => {
    T.items.push({ id: 6, business_id: 1, name: "Pen", category: "pen", stock_qty: 0, aliases: [] }); T.variants.push({ id: 16, business_id: 1, item_id: 6, name: "General", is_general: true, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
    await c.say("Aman ko 20 pen 600 poora paid");
    await c.tap("✅ Save");
    await c.say("Aman ko 10 pen 300 poora paid");
    await c.tap("✅ Save");
    await c.say("Aman wali pen sale mein rate 35 tha");
    const r = c.stepReplies.at(-1);
    const pick = r?.choices.find((x) => /20 Pen/.test(x.title));
    if (pick) await c.tap(pick.title);
    c.expect("'Aman wali pen sale mein rate 35 tha' -> chose the 20 Pen sale", "'✏️ Update: 20 Pen @ ₹35 = ₹700' with Save/Badlo; no Delete/Rehne do menu; no ₹30",
      (t, r2) => /✏️ Update: 20 Pen @ ₹35 = ₹700/.test(t) && !!r2?.choices.some((x) => x.title === "✅ Save") && !r2?.choices.some((x) => /Delete|Rehne do/.test(x.title)) && !/₹30\b/.test(t));
    await c.tap("✅ Save");
    c.expect("Save", "the 20 Pen sale is now ₹35 = ₹700 (poora mila); the old one replaced; the 10 Pen sale untouched",
      () => T.sales.some((x) => x.status === "active" && x.quantity === 20 && x.unit_price === 35 && x.total === 700 && x.balance_due === 0) &&
        !T.sales.some((x) => x.status === "active" && x.quantity === 20 && x.unit_price === 30) && T.sales.some((x) => x.status === "active" && x.quantity === 10 && x.unit_price === 30));
  }],

  ["Hindi full sentence, no payment note", async (c) => {
    await c.say("सिंह जी को 3 थर्मस बेचे 1200 रुपये, पूरा पेमेंट");
    c.expect("Hindi sale", "3 Thermos, ₹1,200, poora mila, no 'Note:'",
      all(has(/3 Thermos/), has(/₹1,200 total/), has(/poora mila/), not(/Note:/)));
  }],

  ["Not a sale", async (c) => {
    await c.say("hi");
    c.expect("'hi'", "'Samajh nahi aaya' + example", has(/Samajh nahi aaya/));
    await c.say("500 courier");
    c.expect("'500 courier'", "an expense: '🧾 Kharcha: ₹500 courier (Courier / transport)' for Save", has(/Kharcha[\s\S]*₹500[^\n]*\(Courier \/ transport\)/));
    await c.voiceNote();
    c.expect("broken voice note", "'Voice note khul nahi paya' (asks to resend)", has(/khul nahi paya/));
  }],
];

for (const [name, run] of scenarios) {
  if (only && !name.toLowerCase().includes(only)) continue;
  console.log(`▶ ${name}`);
  try {
    await run(new Chat(name));
  } catch (err) {
    console.error(`   💥 crashed: ${err}`);
  }
}

const failed = report(started);
Deno.exit(failed ? 1 : 0);
