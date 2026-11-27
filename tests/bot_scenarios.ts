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

import { Chat, report, requireKey } from "./harness.ts";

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
    c.expect("tap Save", "confirmed", has(/Confirm ho gaya/));
  }],

  ["#3 Waiting 'poora paid', then new sale", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    c.expect("'200 ka ek poora paid'", "10 Bottle @ ₹200, ₹2,000, poora mila", all(has(/10 Bottle @ ₹200/), has(/₹2,000 total/), has(/poora mila/)));
    await c.say("10 bottle 2000");
    c.expect("'10 bottle 2000' (no save)", "old entry cancelled + payment buttons",
      (t, r) => /cancel/i.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["#4-5 Rate given, quantity changed", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Quantity");
    await c.say("4");
    c.expect("Badlo > Quantity > '4'", "'Badla: 4 Bottle @ ₹200 = ₹800', no rate question, payment buttons",
      (t, r) => /Badla: 4 Bottle @ ₹200 = ₹800/.test(t) && !/Rate ₹200 hi hai/.test(t) && c.isPaymentQuestion(t, r));
    await c.tap("Poora mila");
    c.expect("tap Poora mila", "4 Bottle @ ₹200, ₹800 total, poora mila", all(has(/4 Bottle @ ₹200/), has(/₹800 total/), has(/poora mila/)));
  }],

  ["#6 Rate changed after 'poora paid'", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.say("rate 250");
    c.expect("Badlo -> typed 'rate 250'", "'Badla: ... ₹250 = ₹2,500' + payment buttons",
      (t, r) => /Badla: 10 Bottle @ ₹250 = ₹2,500/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["#7 Customer added, total unchanged", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.say("Verma ji");
    c.expect("Badlo -> typed 'Verma ji'", "'Badla: ..., Verma ji', still poora mila",
      all(has(/Badla: .*Verma ji/i), has(/poora mila/), not(/kitna payment/i)));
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
    c.expect("typed 'hindi'", "Hindi confirmation, language saved", (t) => /हिंदी में बात करूँगा/.test(t) && c.user.language === "hindi");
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
    c.expect("पीस > '4' (total was given)", "'बदला: 4 Bottle' + 'रेट ₹200 ही है? … ₹800' with Hindi buttons",
      (t, r) => /बदला: 4 Bottle/.test(t) && /रेट ₹200 ही है/.test(t) && ["हाँ, ₹800", "टोटल ₹2,000 ही"].every((x) => r?.choices.some((ch) => ch.title === x)));
    await c.tap("हाँ, ₹800");
    c.expect("tap 'हाँ, ₹800'", "'बदला: 4 Bottle @ ₹200 = ₹800' + payment buttons",
      (t, r) => /बदला: 4 Bottle @ ₹200 = ₹800/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["LANG English PRD example", async (c) => {
    c.setUser({ language: "english" });
    await c.say("25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh");
    c.expect("PRD example (Hinglish input)", "English reply: ₹2,000 received, ₹3,000 due (30 Nov)",
      all(has(/25 White Mug/), has(/₹2,000 received/), has(/₹3,000 due \(30 Nov\)/), has(/✅ Save/)));
  }],

  ["LANG 'language' re-shows the waiting entry", async (c) => {
    await c.say("10 bottle 2000");
    await c.say("language");
    c.expect("typed 'language'", "language buttons", (_t, r) => ["English", "Hinglish", "हिंदी"].every((x) => r?.choices.some((ch) => ch.title === x)));
    await c.tap("हिंदी");
    c.expect("tap हिंदी", "Hindi confirmation + the same payment question, now in Hindi",
      (t, r) => /हिंदी में बात करूँगा/.test(t) && /₹2,000 में से कितना पेमेंट मिला/.test(t) && c.isPaymentQuestion(t, r));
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
    c.expect("'10 bottle 2000' instead of a name", "NOT saved as customer name; old cancelled + payment buttons",
      (t, r) => /cancel kar di/.test(t) && !/Badla: .*10 bottle 2000/i.test(t) && c.isPaymentQuestion(t, r));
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
    c.expect("Badlo -> '4'", "'4 kya hai' + [Quantity] [Rate] [Payment], nothing changed",
      (t, r) => /4 kya hai/.test(t) && ["Quantity", "Rate", "Payment"].every((x) => r?.choices.some((ch) => ch.title === x)) && !/Badla/.test(t));
    await c.tap("Quantity");
    c.expect("tap Quantity", "'Badla: 4 Bottle @ ₹200 = ₹800' + payment buttons",
      (t, r) => /Badla: 4 Bottle @ ₹200 = ₹800/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["Badlo + bare '1000' -> Payment", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.say("1000");
    await c.tap("Payment");
    c.expect("'1000' > Payment", "'Badla: ... ₹1,000 mila' then asks the customer for ₹1,000 baaki",
      all(has(/Badla: 10 Bottle @ ₹200 = ₹2,000, ₹1,000 mila/), has(/₹1,000 baaki/), has(/customer/i)));
  }],

  ["Badlo + '1' is not Save", async (c) => {
    await c.say("10 bottle 200 ka ek poora paid");
    await c.tap("✏️ Badlo");
    await c.say("1");
    c.expect("Badlo -> '1'", "asks '1 kya hai', does NOT save", all(has(/1 kya hai/), not(/Confirm ho gaya/)));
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
    c.expect("'500'", "'Badla: ... ₹500 mila' + who owes ₹1,500", all(has(/Badla: .*₹500 mila/), has(/₹1,500 baaki/)));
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
    c.expect("Rate > '250'", "'Badla: 10 Bottle @ ₹250 = ₹2,500' + payment buttons",
      (t, r) => /Badla: 10 Bottle @ ₹250 = ₹2,500/.test(t) && c.isPaymentQuestion(t, r));
  }],

  ["Badlo > Customer", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Customer");
    await c.say("Verma ji");
    c.expect("Customer > 'Verma ji'", "'Badla: ..., Verma ji', still poora mila, Save/Badlo",
      (t, r) => /Badla: .*Verma ji/.test(t) && /poora mila/.test(t) && !!r?.choices.some((x) => x.title === "✅ Save"));
  }],

  ["Badlo > Product", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Product");
    c.expect("tap Product", "product menu", (_t, r) => r?.kind === "list" && !!r.choices.some((x) => x.title === "Thermos"));
    await c.tap("Thermos");
    c.expect("pick Thermos", "'Badla: 10 Thermos ...'", has(/Badla: 10 Thermos/));
  }],

  ["Badlo > cancel", async (c) => {
    await c.say("10 bottle 2000 poora paid");
    await c.tap("✏️ Badlo");
    await c.tap("Poori entry cancel karo");
    c.expect("tap cancel", "entry cancelled", has(/cancel kar di/));
    await c.tap("✅ Save");
    c.expect("tap the old Save", "refused, nothing saved", all(has(/purana button/i), not(/Confirm ho gaya/)));
  }],

  // ---------------- Earlier bugs (must stay fixed) ----------------
  ["Plain 'mug' asks which mug", async (c) => {
    await c.say("5 mug 500 cash");
    c.expect("'5 mug 500 cash'", "buttons White Mug + Magic Mug",
      (_t, r) => ["White Mug", "Magic Mug"].every((n) => r?.choices.some((x) => x.title === n)));
    await c.tap("Magic Mug");
    c.expect("tap Magic Mug", "5 Magic Mug, ₹500, poora mila", all(has(/5 Magic Mug/), has(/₹500 total/), has(/poora mila/)));
    await c.tap("✅ Save");
    c.expect("tap Save", "confirmed", has(/Confirm ho gaya/));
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
    c.expect("Badlo > Quantity > '4'", "'Badla: 4 Bottle' then 'Rate ₹200 hi hai? ... ₹800'",
      all(has(/Badla: 4 Bottle/), has(/Rate ₹200 hi hai/), has(/₹800/)));
    await c.tap("Haan, ₹800");
    c.expect("tap 'Haan, ₹800'", "'Badla: 4 Bottle @ ₹200 = ₹800'; payment asked again",
      (t, r) => /Badla: 4 Bottle @ ₹200 = ₹800/.test(t) && !/₹500/.test(t) && c.isPaymentQuestion(t, r));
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
      all(has(/25 White Mug/), has(/Sharma/i), has(/₹2,000 mila/), has(/₹3,000 baaki/), has(/30 Nov/)));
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
    c.expect("'500 courier'", "expense: comes in a later stage", has(/jaldi aayegi/));
    await c.voiceNote();
    c.expect("voice note", "voice not understood yet (step 3.4)", has(/Voice note abhi samajh nahi/));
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
