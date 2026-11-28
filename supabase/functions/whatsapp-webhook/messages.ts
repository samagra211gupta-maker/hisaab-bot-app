// =====================================================================
// messages.ts: EVERY text the bot sends, in Hinglish, English and Hindi.
//
// Rules:
//  - No reply text anywhere else. The send functions in whatsapp.ts accept only
//    `Localized` text, which only this file can produce (t(), data(), the
//    formatters below), so a hard-coded reply fails the type check.
//  - Every message must exist in all three languages (also a type check).
//  - Hindi = simple spoken Hindi, the way shop staff talk (पेमेंट, रेट, टोटल, बाकी),
//    not formal or Sanskritised. Ordinary digits (₹2,000).
//  - Button titles <= 20 characters, list rows <= 24 (tests/messages_test.ts).
//  - Product and customer names are shown exactly as stored (data()).
// =====================================================================

import type { Sale } from "./extract.ts";

export type Lang = "hinglish" | "english" | "hindi";
export const LANGS: Lang[] = ["hinglish", "english", "hindi"];

declare const localized: unique symbol;
/** Text that is safe to send: it came from this file. */
export type Localized = string & { readonly [localized]: true };

type Params = Record<string, string | number>;
type Entry = Record<Lang, (p: Params) => string>;
const same = (s: string): Entry => ({ hinglish: () => s, english: () => s, hindi: () => s });

// ---------------------------------------------------------------------
// The messages
// ---------------------------------------------------------------------
const M = {
  // ----- general -----
  sorry: {
    hinglish: () => "Maaf kijiye, abhi kuch problem hai. Thodi der mein dobara bhejiye.",
    english: () => "Sorry, something went wrong. Please send it again in a little while.",
    hindi: () => "माफ़ कीजिए, अभी कुछ दिक्कत है। थोड़ी देर में फिर से भेजिए।",
  },
  busy: {
    hinglish: () => "AI abhi busy hai 🙏 1-2 minute baad message dobara bhejiye.",
    english: () => "The AI is busy right now 🙏 Please send the message again in 1-2 minutes.",
    hindi: () => "AI अभी बिज़ी है 🙏 1-2 मिनट बाद मैसेज फिर से भेजिए।",
  },
  aiLimit: {
    hinglish: () => "⚠️ AI ki limit ya credits abhi khatam hain, isliye yeh message padh nahi paya. Entry save NAHI hui 🙏 Thodi der baad dobara bhejiye.",
    english: () => "⚠️ The AI limit or credits have run out, so I couldn't read this message. The entry was NOT saved 🙏 Please send it again later.",
    hindi: () => "⚠️ AI की लिमिट या क्रेडिट अभी खत्म हैं, इसलिए यह मैसेज पढ़ नहीं पाया। एंट्री सेव नहीं हुई 🙏 थोड़ी देर बाद फिर से भेजिए।",
  },
  aiLimitOwnerHint: {
    hinglish: (p) => p.reason === "credits"
      ? "(Owner: Google AI Studio mein billing / prepaid credits check kijiye.)"
      : "(Owner: aaj ki AI limit poori ho gayi. Google AI Studio mein limit check kijiye.)",
    english: (p) => p.reason === "credits"
      ? "(Owner: please check billing / prepaid credits in Google AI Studio.)"
      : "(Owner: today's AI limit is used up. Please check the limits in Google AI Studio.)",
    hindi: (p) => p.reason === "credits"
      ? "(मालिक: Google AI Studio में बिलिंग / प्रीपेड क्रेडिट देखिए।)"
      : "(मालिक: आज की AI लिमिट पूरी हो गई। Google AI Studio में लिमिट देखिए।)",
  },
  logFailed: {
    hinglish: () => "Maaf kijiye, abhi message save nahi ho paya. Thodi der mein dobara bhejiye.",
    english: () => "Sorry, the message could not be saved. Please send it again in a little while.",
    hindi: () => "माफ़ कीजिए, मैसेज सेव नहीं हो पाया। थोड़ी देर में फिर से भेजिए।",
  },
  pendingSaveFailed: {
    hinglish: () => "Maaf kijiye, abhi entry save nahi ho payi. Thodi der mein dobara bhejiye.",
    english: () => "Sorry, the entry could not be saved. Please send it again in a little while.",
    hindi: () => "माफ़ कीजिए, एंट्री सेव नहीं हो पाई। थोड़ी देर में फिर से भेजिए।",
  },
  // Unregistered numbers have no language setting: one short Hinglish + English reply
  unregistered: same("Namaste 🙏 Yeh number registered nahi hai. Kripya owner se sampark karein.\nThis number is not registered. Please contact the owner."),

  example: {
    hinglish: () => '"25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh"',
    english: () => '"25 white mug to Sharma ji for 5000, got 2000, rest by the 30th"',
    hindi: () => '"शर्मा जी को 25 white mug 5000 के, 2000 मिले, बाकी 30 तारीख"',
  },
  notUnderstood: {
    hinglish: (p) => `Samajh nahi aaya 🙏 Sale aise bhejiye:\n${p.ex}`,
    english: (p) => `Sorry, I didn't understand 🙏 Send a sale like this:\n${p.ex}`,
    hindi: (p) => `समझ नहीं आया 🙏 सेल ऐसे भेजिए:\n${p.ex}`,
  },
  mediaOther: {
    hinglish: (p) => `Yeh message abhi samajh nahi sakta (jaldi aayega). Abhi sale text mein bhejiye, jaise:\n${p.ex}`,
    english: (p) => `I can't understand this kind of message yet. Please type the sale, like:\n${p.ex}`,
    hindi: (p) => `यह मैसेज अभी समझ नहीं पाता। अभी सेल लिखकर भेजिए, जैसे:\n${p.ex}`,
  },
  ownerOnly: {
    hinglish: () => "Yeh sirf owner kar sakte hain.",
    english: () => "Only the owner can do this.",
    hindi: () => "यह सिर्फ़ मालिक कर सकते हैं।",
  },
  laterStage: {
    hinglish: (p) => `${p.what} jaldi aayegi. Abhi sirf sale bhej sakte hain, jaise:\n${p.ex}`,
    english: (p) => `${p.what} is coming soon. For now you can only send sales, like:\n${p.ex}`,
    hindi: (p) => `${p.what} वाला फ़ीचर जल्दी आएगा। अभी सिर्फ़ सेल भेज सकते हैं, जैसे:\n${p.ex}`,
  },
  label_stock_received: { hinglish: () => "Stock aane ki entry", english: () => "Stock received", hindi: () => "स्टॉक आने" },
  label_expense: { hinglish: () => "Kharcha (expense) entry", english: () => "Expenses", hindi: () => "खर्चे" },
  label_payment_received: { hinglish: () => "Payment aane ki entry", english: () => "Payment received", hindi: () => "पेमेंट आने" },
  label_stock_correction: { hinglish: () => "Stock count sahi karna", english: () => "Stock count correction", hindi: () => "स्टॉक गिनती ठीक करने" },
  label_question: { hinglish: () => "Report ke sawaal", english: () => "Report questions", hindi: () => "रिपोर्ट के सवाल" },
  label_setup: { hinglish: () => "Item / price setup", english: () => "Item / price setup", hindi: () => "आइटम / रेट सेटअप" },
  otherEntriesNote: {
    hinglish: () => "(Is message mein sale ke alawa bhi kuch tha; woh abhi save nahi hoga.)",
    english: () => "(This message had something besides a sale; that part won't be saved yet.)",
    hindi: () => "(इस मैसेज में सेल के अलावा भी कुछ था; वो अभी सेव नहीं होगा।)",
  },

  // ----- waiting entry: cancel, saved, old buttons -----
  cancelledPrevious: {
    hinglish: (p) => `Pichli entry (${p.old}) save nahi hui thi, cancel kar di.`,
    english: (p) => `The previous entry (${p.old}) was not saved; I cancelled it.`,
    hindi: (p) => `पिछली एंट्री (${p.old}) सेव नहीं हुई थी, कैंसल कर दी।`,
  },
  // A FINISHED entry that a new sale arrived on top of: kept aside and asked about (never lost)
  previousSaveAsk: {
    hinglish: (p) => `Pichli entry (${p.old}) save nahi hui thi. Save karein?`,
    english: (p) => `The previous entry (${p.old}) was not saved. Save it?`,
    hindi: (p) => `पिछली एंट्री (${p.old}) सेव नहीं हुई थी। सेव करें?`,
  },
  previousSaveAskShort: { hinglish: () => "Pichli entry save karein?", english: () => "Save the previous entry?", hindi: () => "पिछली एंट्री सेव करें?" },
  fbPrevious: { hinglish: () => '("pichli save karo" ya "cancel" likhiye)', english: () => '(Type "save previous" or "cancel")', hindi: () => '("पिछली सेव करो" या "कैंसल" लिखिए)' },
  btnSavePrevious: { hinglish: () => "Haan, save", english: () => "Yes, save", hindi: () => "हाँ, सेव करें" },
  btnCancelPrevious: { hinglish: () => "Cancel", english: () => "Cancel", hindi: () => "कैंसल" },
  previousSaved: {
    hinglish: (p) => `✅ Pichli entry bhi confirm ho gayi!\n\n${p.summary}`,
    english: (p) => `✅ The previous entry is confirmed too!\n\n${p.summary}`,
    hindi: (p) => `✅ पिछली एंट्री भी हो गई!\n\n${p.summary}`,
  },
  previousKeptCancelled: {
    hinglish: () => "Theek hai, pichli entry cancel rahegi.",
    english: () => "OK, the previous entry stays cancelled.",
    hindi: () => "ठीक है, पिछली एंट्री कैंसल रहेगी।",
  },
  previousIncomplete: {
    hinglish: (p) => `Pichli entry (${p.old}) adhoori thi, isliye seedhe save nahi ho sakti. Use dobara bhejiye.`,
    english: (p) => `The previous entry (${p.old}) was incomplete, so it can't be saved as it is. Please send it again.`,
    hindi: (p) => `पिछली एंट्री (${p.old}) अधूरी थी, इसलिए सीधे सेव नहीं हो सकती। उसे दोबारा भेजिए।`,
  },
  previousNone: {
    hinglish: () => "Pichle 30 minute mein koi bina-save entry nahi mili. Entry dobara bhej dijiye.",
    english: () => "I found no unsaved entry from the last 30 minutes. Please send the entry again.",
    hindi: () => "पिछले 30 मिनट में कोई बिना-सेव एंट्री नहीं मिली। एंट्री दोबारा भेज दीजिए।",
  },
  currentStillWaiting: {
    hinglish: (p) => `(Abhi wali entry (${p.line}) ab bhi ✅ Save ka intezaar kar rahi hai.)`,
    english: (p) => `(The current entry (${p.line}) is still waiting for ✅ Save.)`,
    hindi: (p) => `(अभी वाली एंट्री (${p.line}) अभी भी ✅ सेव का इंतज़ार कर रही है।)`,
  },
  stillWaiting: {
    hinglish: () => "(Pichli entry abhi bhi save hone ka intezaar kar rahi hai. Upar wale message se poori kijiye.)",
    english: () => "(The previous entry is still waiting to be saved. Please finish it from the message above.)",
    hindi: () => "(पिछली एंट्री अभी भी सेव होने का इंतज़ार कर रही है। ऊपर वाले मैसेज से पूरी कीजिए।)",
  },
  entryCancelled: {
    hinglish: () => "Theek hai, entry cancel kar di. Nayi entry bhejiye.",
    english: () => "OK, entry cancelled. Send a new entry.",
    hindi: () => "ठीक है, एंट्री कैंसल कर दी। नई एंट्री भेजिए।",
  },
  alreadySaved: {
    hinglish: () => "Yeh entry pehle hi save ho chuki hai ✅",
    english: () => "This entry is already saved ✅",
    hindi: () => "यह एंट्री पहले ही सेव हो चुकी है ✅",
  },
  oldButton: {
    hinglish: () => "Yeh purana button hai 🙏 Sabse naye message ka button dabaiye, ya nayi entry bhejiye.",
    english: () => "That's an old button 🙏 Please use the buttons on the latest message, or send a new entry.",
    hindi: () => "यह पुराना बटन है 🙏 सबसे नए मैसेज का बटन दबाइए, या नई एंट्री भेजिए।",
  },
  oldButtonShort: {
    hinglish: () => "Yeh purana button hai 🙏 Sabse naye message ka button dabaiye.",
    english: () => "That's an old button 🙏 Please use the buttons on the latest message.",
    hindi: () => "यह पुराना बटन है 🙏 सबसे नए मैसेज का बटन दबाइए।",
  },
  raceChanged: {
    hinglish: () => "Yeh entry abhi badal gayi ya save ho gayi 🙏 Sabse naya message dekhiye.",
    english: () => "This entry just changed or was saved 🙏 Please look at the latest message.",
    hindi: () => "यह एंट्री अभी बदल गई या सेव हो गई 🙏 सबसे नया मैसेज देखिए।",
  },

  // ----- confirmation -----
  footerButtons: {
    hinglish: () => "Sahi hai to ✅ Save dabaiye, galat ho to ✏️ Badlo.",
    english: () => "If it's right, tap ✅ Save; if not, tap ✏️ Change.",
    hindi: () => "सही है तो ✅ सेव करें, गलत हो तो ✏️ बदलें।",
  },
  footerTyped: {
    hinglish: () => "Save karne ke liye 1, badalne ke liye 2.",
    english: () => "Reply 1 to save, 2 to change.",
    hindi: () => "सेव करने के लिए 1, बदलने के लिए 2।",
  },
  footerTypedMulti: {
    hinglish: () => "Sab save karne ke liye 1, badalne ke liye 2.",
    english: () => "Reply 1 to save all, 2 to change.",
    hindi: () => "सब सेव करने के लिए 1, बदलने के लिए 2।",
  },
  allCorrect: { hinglish: () => "Sab sahi hai?", english: () => "Is everything right?", hindi: () => "सब सही है?" },
  beforeSave: {
    hinglish: () => "Save se pehle yeh bataiye 👇",
    english: () => "Before saving, please tell me this 👇",
    hindi: () => "सेव से पहले यह बताइए 👇",
  },
  confirmed: {
    hinglish: (p) => `✅ Confirm ho gaya!\n\n${p.summary}\n\n(Test: Stage 4 se yeh sale record mein jayegi aur stock kam hoga.)`,
    english: (p) => `✅ Confirmed!\n\n${p.summary}\n\n(Test: from Stage 4 this sale will be recorded and stock reduced.)`,
    hindi: (p) => `✅ हो गया!\n\n${p.summary}\n\n(टेस्ट: स्टेज 4 से यह सेल रिकॉर्ड में जाएगी और स्टॉक कम होगा।)`,
  },
  changedLine: { hinglish: (p) => `Badla: ${p.line}`, english: (p) => `Changed: ${p.line}`, hindi: (p) => `बदला: ${p.line}` },
  saleNo: { hinglish: (p) => `Sale ${p.n}: `, english: (p) => `Sale ${p.n}: `, hindi: (p) => `सेल ${p.n}: ` },

  // ----- questions (one at a time) -----
  q_item_missing: { hinglish: () => "Kaunsa item becha?", english: () => "Which item was sold?", hindi: () => "कौन सा आइटम बेचा?" },
  q_item_choice: { hinglish: (p) => `Kaunsa? ${p.names}?`, english: (p) => `Which one? ${p.names}?`, hindi: (p) => `कौन सा? ${p.names}?` },
  // The words aren't a known item, but SOUND like one only Gemini matched ("ki che" -> Keychain): confirm
  q_item_guess: {
    hinglish: (p) => `"${p.words}" list mein nahi hai. Kya yeh ${p.guess} tha? Neeche se chuniye.`,
    english: (p) => `"${p.words}" is not in the list. Was it ${p.guess}? Please choose below.`,
    hindi: (p) => `"${p.words}" लिस्ट में नहीं है। क्या यह ${p.guess} था? नीचे से चुनिए।`,
  },
  // total ÷ quantity is not a whole number (₹1,400 for 3): show the total, ask the rate
  q_rate_odd: {
    hinglish: (p) => `${p.qty} ${p.item}, ${p.total} total. Ek ka rate kitna tha? Sirf number likhiye.`,
    english: (p) => `${p.qty} ${p.item}, ${p.total} total. What was the rate per piece? Just the number.`,
    hindi: (p) => `${p.qty} ${p.item}, ${p.total} टोटल। एक का रेट कितना था? सिर्फ़ नंबर लिखिए।`,
  },
  previousPick: {
    hinglish: (p) => `${p.n} entries save nahi hui thin. Kaunsi save karni hai?`,
    english: (p) => `${p.n} entries were not saved. Which one should I save?`,
    hindi: (p) => `${p.n} एंट्री सेव नहीं हुई थीं। कौन सी सेव करनी है?`,
  },
  previousAll: { hinglish: () => "Sab save karo", english: () => "Save all", hindi: () => "सब सेव करो" },
  previousOthers: {
    hinglish: (p) => `(Iske alawa ${p.n} aur entry save nahi hui hai: "pichli save karo" likhiye.)`,
    english: (p) => `(${p.n} more entry is also not saved: type "save previous".)`,
    hindi: (p) => `(इसके अलावा ${p.n} और एंट्री सेव नहीं हुई है: "पिछली सेव करो" लिखिए।)`,
  },
  menuPick: { hinglish: () => "Chuniye", english: () => "Choose", hindi: () => "चुनिए" },
  q_item_unknown: {
    hinglish: (p) => `"${p.words}" list mein nahi hai. Inme se kaunsa tha?\n${p.hint}`,
    english: (p) => `"${p.words}" is not in the list. Which of these was it?\n${p.hint}`,
    hindi: (p) => `"${p.words}" लिस्ट में नहीं है। इनमें से कौन सा था?\n${p.hint}`,
  },
  hintOwnerNewItem: {
    hinglish: () => "(Naya item jodna Stage 4 mein aayega.)",
    english: () => "(Adding new items comes in Stage 4.)",
    hindi: () => "(नया आइटम जोड़ना स्टेज 4 में आएगा।)",
  },
  hintStaffNewItem: {
    hinglish: () => "(Naya item sirf owner jod sakte hain.)",
    english: () => "(Only the owner can add new items.)",
    hindi: () => "(नया आइटम सिर्फ़ मालिक जोड़ सकते हैं।)",
  },
  q_quantity: {
    hinglish: (p) => `Kitne ${p.item} beche? Sirf number bataiye.`,
    english: (p) => `How many ${p.item} were sold? Just the number, please.`,
    hindi: (p) => `कितने ${p.item} बेचे? सिर्फ़ नंबर बताइए।`,
  },
  q_price: {
    hinglish: (p) => `${p.qty} ${p.item} kis rate pe beche? (ek ka rate ya total bataiye)`,
    english: (p) => `At what rate were the ${p.qty} ${p.item} sold? (rate per piece, or the total)`,
    hindi: (p) => `${p.qty} ${p.item} किस रेट पर बेचे? (एक का रेट या टोटल बताइए)`,
  },
  q_total_mismatch: {
    hinglish: (p) => `Rate ${p.rate} × ${p.qty} = ${p.calc} hota hai, par total ${p.total} bola. Sahi total kitna hai?`,
    english: (p) => `Rate ${p.rate} × ${p.qty} = ${p.calc}, but you said the total is ${p.total}. What is the correct total?`,
    hindi: (p) => `रेट ${p.rate} × ${p.qty} = ${p.calc} होता है, पर टोटल ${p.total} बोला। सही टोटल कितना है?`,
  },
  q_payment: {
    hinglish: (p) => `${p.total} mein se kitna payment mila?`,
    english: (p) => `Of ${p.total}, how much was paid?`,
    hindi: (p) => `${p.total} में से कितना पेमेंट मिला?`,
  },
  q_overpaid: {
    hinglish: (p) => `Payment ${p.paid} total ${p.total} se zyada hai. Kitna mila? Sirf amount likhiye.`,
    english: (p) => `The payment ${p.paid} is more than the total ${p.total}. How much was paid? Just type the amount.`,
    hindi: (p) => `पेमेंट ${p.paid} टोटल ${p.total} से ज़्यादा है। कितना मिला? सिर्फ़ अमाउंट लिखिए।`,
  },
  q_paid_but_due: {
    hinglish: (p) => `${p.total} poora mil gaya, to "baaki ${p.date} tak" kis cheez ka? Sahi kya hai?`,
    english: (p) => `${p.total} was paid in full, so what is "due by ${p.date}"? Which is right?`,
    hindi: (p) => `${p.total} पूरा मिल गया, तो "बाकी ${p.date} तक" किस चीज़ का? सही क्या है?`,
  },
  q_customer: {
    hinglish: (p) => `${p.balance} baaki kis customer ka hai? Naam bataiye.`,
    english: (p) => `Which customer owes the ${p.balance}? Please tell me the name.`,
    hindi: (p) => `${p.balance} बाकी किस कस्टमर का है? नाम बताइए।`,
  },
  // Only one amount, marked paid ("5 pen 500 paid"): ONE question: was that the whole sale?
  q_paid_is_total: {
    hinglish: (p) => `${p.qty} ${p.item}: ${p.amount} mil gaye. Kya poori sale ${p.amount} ki thi?`,
    english: (p) => `${p.qty} ${p.item}: ${p.amount} received. Was the whole sale ${p.amount}?`,
    hindi: (p) => `${p.qty} ${p.item}: ${p.amount} मिल गए। क्या पूरी सेल ${p.amount} की थी?`,
  },
  q_balance_mismatch: {
    hinglish: (p) => `${p.paid} mila + ${p.balance} baaki, par total ${p.total} hai: yeh jod nahi raha. Poori sale kitne ki thi? Sirf number likhiye.`,
    english: (p) => `${p.paid} paid + ${p.balance} due, but the total is ${p.total}: these don't add up. What was the whole sale? Just the number.`,
    hindi: (p) => `${p.paid} मिले + ${p.balance} बाकी, पर टोटल ${p.total} है: यह जोड़ नहीं बैठ रहा। पूरी सेल कितने की थी? सिर्फ़ नंबर लिखिए।`,
  },
  q_rate_after_qty: {
    hinglish: (p) => `Quantity ${p.qty} kar di. Rate ${p.rate} hi hai? To total ${p.total} hoga.`,
    english: (p) => `Quantity changed to ${p.qty}. Is the rate still ${p.rate}? Then the total is ${p.total}.`,
    hindi: (p) => `पीस ${p.qty} कर दिए। रेट ${p.rate} ही है? तो टोटल ${p.total} होगा।`,
  },
  q_full_or_part: {
    hinglish: (p) => `${p.qty} ${p.item}, ${p.total} total. Payment saaf nahi: "poora" bhi aur ${p.paid} bhi. Poora ${p.total} mila, ya sirf ${p.paid}?`,
    english: (p) => `${p.qty} ${p.item}, ${p.total} total. The payment is unclear: "full" and also ${p.paid}. Was the full ${p.total} paid, or only ${p.paid}?`,
    hindi: (p) => `${p.qty} ${p.item}, ${p.total} कुल। पेमेंट साफ़ नहीं: "पूरा" भी और ${p.paid} भी। पूरे ${p.total} मिले, या सिर्फ़ ${p.paid}?`,
  },
  q_full_after_partial: {
    hinglish: (p) => `Aapne "Kuch baaki hai" dabaya, par ${p.amount} to poora total hai. Poora mil gaya?`,
    english: (p) => `You tapped "Some is due", but ${p.amount} is the full total. Was it fully paid?`,
    hindi: (p) => `आपने "कुछ बाकी है" दबाया, पर ${p.amount} तो पूरा टोटल है। पूरा मिल गया?`,
  },
  // p.voice = 1: the number was SPOKEN in a voice note ("bola"), otherwise typed ("likha")
  q_number_which: {
    hinglish: (p) => `${p.line}\nAapne ${p.n} bhi ${p.voice ? "bola" : "likha"} tha. ${p.n} kya hai: quantity, rate ya payment?`,
    english: (p) => `${p.line}\nYou also ${p.voice ? "said" : "wrote"} ${p.n}. What is ${p.n}: quantity, rate or payment?`,
    hindi: (p) => `${p.line}\nआपने ${p.n} भी ${p.voice ? "बोला" : "लिखा"} था। ${p.n} क्या है: पीस, रेट या पेमेंट?`,
  },
  q_unused_number: {
    hinglish: (p) => `Aapne ${p.n} ${p.voice ? "bola" : "likha"} tha. Yeh kis sale ka aur kya hai? ${p.voice ? "Bol kar ya likh kar" : "Likh ke"} bataiye.`,
    english: (p) => `You ${p.voice ? "said" : "wrote"} ${p.n}. Which sale is it for, and what is it? Please ${p.voice ? "say or type" : "type"} it.`,
    hindi: (p) => `आपने ${p.n} ${p.voice ? "बोला" : "लिखा"} था। यह किस सेल का और क्या है? ${p.voice ? "बोलकर या लिखकर" : "लिखकर"} बताइए।`,
  },
  orWord: { hinglish: () => " ya ", english: () => " or ", hindi: () => " या " },

  // ----- answers to questions -----
  askAmount: {
    hinglish: () => "Kitna mila? Sirf amount likhiye (jaise 2000).",
    english: () => "How much was paid? Just type the amount (like 2000).",
    hindi: () => "कितना मिला? सिर्फ़ अमाउंट लिखिए (जैसे 2000)।",
  },
  askAmountAgain: {
    hinglish: () => "Theek hai. Kitna mila? Sirf amount likhiye (jaise 1500).",
    english: () => "OK. How much was paid? Just type the amount (like 1500).",
    hindi: () => "ठीक है। कितना मिला? सिर्फ़ अमाउंट लिखिए (जैसे 1500)।",
  },
  numberOnly: {
    hinglish: () => "Sirf number likhiye (jaise 4).",
    english: () => "Just type the number (like 4).",
    hindi: () => "सिर्फ़ नंबर लिखिए (जैसे 4)।",
  },
  numberWhich: {
    hinglish: (p) => `${p.n} kya hai: quantity, rate ya payment?`,
    english: (p) => `What is ${p.n}: quantity, rate or payment?`,
    hindi: (p) => `${p.n} क्या है: पीस, रेट या पेमेंट?`,
  },
  numberWhichMulti: {
    hinglish: (p) => `${p.n} kis sale ka hai aur kya hai? Jaise: "sale 2 quantity ${p.n}"`,
    english: (p) => `Which sale is ${p.n} for, and what is it? Like: "sale 2 quantity ${p.n}"`,
    hindi: (p) => `${p.n} किस सेल का है और क्या है? जैसे: "सेल 2 पीस ${p.n}"`,
  },

  // ----- Badlo (edit) -----
  editBody: {
    hinglish: () => 'Kya badalna hai? Neeche "Chuniye" dabaiye.\nYa poori baat likh dijiye, jaise: 2000 mila, baaki 5 tarikh tak',
    english: () => 'What do you want to change? Tap "Choose" below.\nOr type the whole correction, like: got 2000, rest by the 5th',
    hindi: () => 'क्या बदलना है? नीचे "चुनिए" दबाइए।\nया पूरी बात लिख दीजिए, जैसे: 2000 मिले, बाकी 5 तारीख तक',
  },
  editFallback: {
    hinglish: () => "Kya badalna hai? Likhiye: product, quantity, rate, customer, payment ya cancel.\nYa poori baat likh dijiye, jaise: 2000 mila, baaki 5 tarikh tak",
    english: () => "What do you want to change? Type: product, quantity, rate, customer, payment or cancel.\nOr type the whole correction, like: got 2000, rest by the 5th",
    hindi: () => "क्या बदलना है? लिखिए: प्रोडक्ट, पीस, रेट, कस्टमर, पेमेंट या कैंसल।\nया पूरी बात लिख दीजिए, जैसे: 2000 मिले, बाकी 5 तारीख तक",
  },
  editSaleBody: {
    hinglish: (p) => `Sale ${p.n}: ${p.line}\nIsme kya badalna hai?`,
    english: (p) => `Sale ${p.n}: ${p.line}\nWhat do you want to change in it?`,
    hindi: (p) => `सेल ${p.n}: ${p.line}\nइसमें क्या बदलना है?`,
  },
  askProduct: { hinglish: () => "Kaunsa product?", english: () => "Which product?", hindi: () => "कौन सा प्रोडक्ट?" },
  needRateFirst: {
    hinglish: () => "Pehle rate ya total bataiye.",
    english: () => "Please give the rate or the total first.",
    hindi: () => "पहले रेट या टोटल बताइए।",
  },
  askEditQuantity: {
    hinglish: (p) => `Kitne ${p.item} the? Sirf number likhiye.`,
    english: (p) => `How many ${p.item} were there? Just type the number.`,
    hindi: (p) => `कितने ${p.item} थे? सिर्फ़ नंबर लिखिए।`,
  },
  askEditRate: {
    hinglish: (p) => `Ek ${p.item} ka rate kitna hai? Sirf number likhiye (jaise 200).`,
    english: (p) => `What is the rate for one ${p.item}? Just type the number (like 200).`,
    hindi: (p) => `एक ${p.item} का रेट कितना है? सिर्फ़ नंबर लिखिए (जैसे 200)।`,
  },
  askEditCustomer: {
    hinglish: () => "Customer ka naam likhiye.",
    english: () => "Type the customer's name.",
    hindi: () => "कस्टमर का नाम लिखिए।",
  },

  // ----- voice notes -----
  heard: {
    hinglish: (p) => `🎤 Maine suna: "${p.text}"`,
    english: (p) => `🎤 I heard: "${p.text}"`,
    hindi: (p) => `🎤 मैंने सुना: "${p.text}"`,
  },
  voiceUnclear: {
    hinglish: () => "🎤 Voice note samajh nahi aaya 🙏 Thoda saaf bol kar dobara bhejiye, ya likh kar bhejiye.",
    english: () => "🎤 I couldn't understand the voice note 🙏 Please send it again a bit more clearly, or type it.",
    hindi: () => "🎤 वॉइस नोट समझ नहीं आया 🙏 थोड़ा साफ़ बोलकर फिर से भेजिए, या लिखकर भेजिए।",
  },
  voiceDownloadFailed: {
    hinglish: () => "🎤 Voice note khul nahi paya 🙏 Dobara bhejiye.",
    english: () => "🎤 I couldn't open the voice note 🙏 Please send it again.",
    hindi: () => "🎤 वॉइस नोट खुल नहीं पाया 🙏 फिर से भेजिए।",
  },

  // ----- photos -----
  readPhotoText: {
    hinglish: (p) => `📷 Maine padha:\n"${p.text}"`,
    english: (p) => `📷 I read:\n"${p.text}"`,
    hindi: (p) => `📷 मैंने पढ़ा:\n"${p.text}"`,
  },
  photoUnclear: {
    hinglish: () => "📷 Photo mein koi entry padh nahi paya 🙏 Saaf photo bhejiye (poora page, achhi roshni mein), ya likh kar bhejiye.",
    english: () => "📷 I couldn't read any entry in the photo 🙏 Please send a clear photo (whole page, good light), or type it.",
    hindi: () => "📷 फोटो में कोई एंट्री पढ़ नहीं पाया 🙏 साफ़ फोटो भेजिए (पूरा पेज, अच्छी रोशनी में), या लिखकर भेजिए।",
  },
  photoDownloadFailed: {
    hinglish: () => "📷 Photo khul nahi payi 🙏 Dobara bhejiye.",
    english: () => "📷 I couldn't open the photo 🙏 Please send it again.",
    hindi: () => "📷 फोटो खुल नहीं पाई 🙏 फिर से भेजिए।",
  },

  // ----- language choice -----
  langAsk: same("Bot kis bhasha mein baat kare?\nWhich language should the bot use?\nबॉट किस भाषा में बात करे?"),
  langAskFallback: same("English / Hinglish / हिंदी likhiye (type one)"),
  langSet: {
    hinglish: () => 'Theek hai, ab main Hinglish mein baat karunga 👍\n(Bhasha badalni ho to "language" likhiye.)',
    english: () => 'OK, I will reply in English 👍\n(To change the language, type "language".)',
    hindi: () => 'ठीक है, अब मैं हिंदी में बात करूँगा 👍\n(भाषा बदलनी हो तो "भाषा" लिखिए।)',
  },

  // ----- fallbacks (if buttons can't be shown, the user types instead) -----
  fbItem: { hinglish: () => "(Naam likh ke bhejiye)", english: () => "(Type the name)", hindi: () => "(नाम लिखकर भेजिए)" },
  fbPayment: {
    hinglish: () => '("poora" ya amount likhiye, jaise 2000)',
    english: () => '(type "full" or the amount, like 2000)',
    hindi: () => '("पूरा" या अमाउंट लिखिए, जैसे 2000)',
  },
  fbPaidButDue: {
    hinglish: () => '("poora" ya kitna mila likhiye)',
    english: () => '(type "full" or how much was paid)',
    hindi: () => '("पूरा" या कितना मिला लिखिए)',
  },
  fbRate: {
    hinglish: () => "(Haan likhiye, ya sahi rate/total likhiye)",
    english: () => "(Type yes, or the correct rate/total)",
    hindi: () => "(हाँ लिखिए, या सही रेट/टोटल लिखिए)",
  },
  fbWhich: {
    hinglish: () => "(quantity, rate ya payment likhiye)",
    english: () => "(type quantity, rate or payment)",
    hindi: () => "(पीस, रेट या पेमेंट लिखिए)",
  },
  fbFullOrPart: { hinglish: () => '("poora" ya "sirf" likhiye)', english: () => '(Type "full" or "only")', hindi: () => '("पूरा" या "सिर्फ़" लिखिए)' },
  fbYesNo: { hinglish: () => "(Haan ya nahi likhiye)", english: () => "(Type yes or no)", hindi: () => "(हाँ या नहीं लिखिए)" },

  // ----- button titles (max 20 characters) and list rows (max 24) -----
  btnSave: { hinglish: () => "✅ Save", english: () => "✅ Save", hindi: () => "✅ सेव करें" },
  btnEdit: { hinglish: () => "✏️ Badlo", english: () => "✏️ Change", hindi: () => "✏️ बदलें" },
  btnPaidFull: { hinglish: () => "Poora mila", english: () => "Fully paid", hindi: () => "पूरा मिला" },
  btnPaidPart: { hinglish: () => "Kuch baaki hai", english: () => "Some is due", hindi: () => "कुछ बाकी है" },
  btnPaidNone: { hinglish: () => "Kuch nahi mila", english: () => "Nothing paid", hindi: () => "कुछ नहीं मिला" },
  // "5000 kya hai?": each button names the number, so a tap clearly means "5000 IS the quantity"
  btnQuantity: { hinglish: (p) => `Quantity ${p.n}`, english: (p) => `Quantity ${p.n}`, hindi: (p) => `पीस ${p.n}` },
  btnRate: { hinglish: (p) => `Rate ${p.amount}`, english: (p) => `Rate ${p.amount}`, hindi: (p) => `रेट ${p.amount}` },
  btnPayment: { hinglish: (p) => `Payment ${p.amount}`, english: (p) => `Payment ${p.amount}`, hindi: (p) => `पेमेंट ${p.amount}` },
  btnKeepRate: { hinglish: (p) => `Haan, ${p.amount}`, english: (p) => `Yes, ${p.amount}`, hindi: (p) => `हाँ, ${p.amount}` },
  btnKeepTotal: { hinglish: (p) => `Total ${p.amount} hi`, english: (p) => `Total ${p.amount} ok`, hindi: (p) => `टोटल ${p.amount} ही` },
  btnYesTotal: { hinglish: (p) => `Haan, ${p.amount}`, english: (p) => `Yes, ${p.amount}`, hindi: (p) => `हाँ, ${p.amount}` },
  btnNo: { hinglish: () => "Nahi", english: () => "No", hindi: () => "नहीं" },
  btnFullIs: { hinglish: (p) => `Poora ${p.amount}`, english: (p) => `Full ${p.amount}`, hindi: (p) => `पूरे ${p.amount}` },
  btnOnlyIs: { hinglish: (p) => `Sirf ${p.amount}`, english: (p) => `Only ${p.amount}`, hindi: (p) => `सिर्फ़ ${p.amount}` },
  btnYesFull: { hinglish: () => "Haan, poora mila", english: () => "Yes, fully paid", hindi: () => "हाँ, पूरा मिला" },
  btnNoChangeAmount: { hinglish: () => "Nahi, amount badlo", english: () => "No, change amount", hindi: () => "नहीं, अमाउंट बदलें" },
  menuItems: { hinglish: () => "Item chuniye", english: () => "Choose item", hindi: () => "आइटम चुनिए" },
  menuChoose: { hinglish: () => "Chuniye", english: () => "Choose", hindi: () => "चुनिए" },
  fieldProduct: { hinglish: () => "Product", english: () => "Product", hindi: () => "प्रोडक्ट" },
  fieldQuantity: { hinglish: () => "Quantity", english: () => "Quantity", hindi: () => "पीस" },
  fieldRate: { hinglish: () => "Rate", english: () => "Rate", hindi: () => "रेट" },
  fieldCustomer: { hinglish: () => "Customer", english: () => "Customer", hindi: () => "कस्टमर" },
  fieldPayment: { hinglish: () => "Payment", english: () => "Payment", hindi: () => "पेमेंट" },
  fieldCancel: { hinglish: () => "Poori entry cancel karo", english: () => "Cancel whole entry", hindi: () => "पूरी एंट्री कैंसल करें" },
  saleRow: { hinglish: (p) => `Sale ${p.n}: ${p.item}`, english: (p) => `Sale ${p.n}: ${p.item}`, hindi: (p) => `सेल ${p.n}: ${p.item}` },
  langEnglish: same("English"),
  langHinglish: same("Hinglish"),
  langHindi: same("हिंदी"),
} satisfies Record<string, Entry>;

export type MsgKey = keyof typeof M;
export const ALL_KEYS = Object.keys(M) as MsgKey[];

/** A message in the user's language. */
export function t(lang: Lang, key: MsgKey, p: Params = {}): Localized {
  return (M[key][lang] ?? M[key].hinglish)(p) as Localized;
}

/** Data shown exactly as stored (product / customer names). NOT for reply text. */
export function data(s: string): Localized {
  return s as Localized;
}

/** Join localized pieces (e.g. a notice + a question) with blank lines. */
export function paras(...parts: (Localized | "")[]): Localized {
  return parts.filter(Boolean).join("\n\n") as Localized;
}
export function lines(...parts: (Localized | "")[]): Localized {
  return parts.filter(Boolean).join("\n") as Localized;
}
/** Join localized pieces directly (e.g. "Sale 2: " + a question). */
export function cat(...parts: (Localized | "")[]): Localized {
  return parts.join("") as Localized;
}

// ---------------------------------------------------------------------
// Formatting (money, dates, sale summaries)
// ---------------------------------------------------------------------

/** ₹1,50,000 (Indian grouping). Paise (2 digits) only when there are any. */
export function rupees(n: number): string {
  const digits = Math.round(n * 100) % 100 !== 0 ? 2 : 0;
  return "₹" + new Intl.NumberFormat("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

/** "30 Nov" (Hinglish/English) or "30 नवंबर" (Hindi) */
export function shortDate(lang: Lang, iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (isNaN(d.getTime())) return iso;
  if (lang === "hindi") return d.toLocaleDateString("hi-IN-u-nu-latn", { day: "numeric", month: "long", timeZone: "UTC" });
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

const W = {
  total: { hinglish: "total", english: "total", hindi: "टोटल" },
  got: { hinglish: "mila", english: "received", hindi: "मिले" },
  due: { hinglish: "baaki", english: "due", hindi: "बाकी" },
  fullyPaid: { hinglish: "poora mila", english: "fully paid", hindi: "पूरा मिला" },
  nothingPaid: { hinglish: "kuch nahi mila", english: "nothing received", hindi: "कुछ नहीं मिला" },
  note: { hinglish: "Note", english: "Note", hindi: "नोट" },
  sale: { hinglish: "Sale", english: "Sale", hindi: "सेल" },
  sales: { hinglish: "sales", english: "sales", hindi: "सेल" },
  soldOn: { hinglish: "ki sale", english: "sold", hindi: "की सेल" },
} as const;

// " (27 Nov ki sale)" when the sale is not today's (e.g. from a register photo)
function soldOn(lang: Lang, s: Sale): string {
  if (!s.sale_date) return "";
  const d = shortDate(lang, s.sale_date);
  return lang === "english" ? ` (${W.soldOn[lang]} ${d})` : ` (${d} ${W.soldOn[lang]})`;
}

/** Two-line summary of one sale, used in confirmations */
export function saleLine(lang: Lang, s: Sale): Localized {
  const who = s.customer_name ? `, ${s.customer_name}` : "";
  const rate = s.unit_price != null ? ` @ ${rupees(s.unit_price)}` : "";
  let money = `${rupees(s.total ?? 0)} ${W.total[lang]}`;
  if (s.balance_due && s.balance_due > 0) {
    const due = s.due_date ? ` (${shortDate(lang, s.due_date)})` : "";
    const paid = s.amount_paid === 0 ? W.nothingPaid[lang] : `${rupees(s.amount_paid ?? 0)} ${W.got[lang]}`;
    money += `, ${paid}, ${rupees(s.balance_due)} ${W.due[lang]}${due}`;
  } else {
    money += `, ${W.fullyPaid[lang]} ✅`;
  }
  const note = s.notes ? `\n${W.note[lang]}: ${s.notes}` : "";
  return `${s.quantity} ${s.item_name}${rate}${who}${soldOn(lang, s)}\n${money}${note}` as Localized;
}

/** One short line, e.g. "4 Bottle @ ₹200 = ₹800, Verma ji, ₹500 mila" */
export function shortLine(lang: Lang, s: Sale): Localized {
  let line = `${s.quantity ?? "?"} ${s.item_name ?? "?"}`;
  if (s.unit_price != null) line += ` @ ${rupees(s.unit_price)}`;
  if (s.total != null) line += ` = ${rupees(s.total)}`;
  if (s.customer_name) line += `, ${s.customer_name}`;
  line += soldOn(lang, s);
  if (s.amount_paid != null && s.total != null) {
    line += s.amount_paid >= s.total ? `, ${W.fullyPaid[lang]}`
      : s.amount_paid === 0 ? `, ${W.nothingPaid[lang]}`
      : `, ${rupees(s.amount_paid)} ${W.got[lang]}`;
  }
  return line as Localized;
}

/** Full confirmation: summary + the instruction line */
export function confirmationText(lang: Lang, sales: Sale[], footer: Localized): Localized {
  if (sales.length === 1) return `${W.sale[lang]}: ${saleLine(lang, sales[0])}\n\n${footer}` as Localized;
  const list = sales.map((s, i) => `${i + 1}. ${saleLine(lang, s)}`).join("\n\n");
  return `${sales.length} ${W.sales[lang]}:\n\n${list}\n\n${footer}` as Localized;
}
