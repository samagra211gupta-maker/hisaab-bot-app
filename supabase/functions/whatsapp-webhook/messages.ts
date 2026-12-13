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
    hinglish: () => "⚠️ AI ki limit ya credits abhi khatam hain, isliye yeh message padha nahi ja saka. Entry save NAHI hui 🙏 Thodi der baad dobara bhejiye.",
    english: () => "⚠️ The AI limit or credits have run out, so I couldn't read this message. The entry was NOT saved 🙏 Please send it again later.",
    hindi: () => "⚠️ AI की लिमिट या क्रेडिट अभी खत्म हैं, इसलिए यह मैसेज पढ़ा नहीं जा सका। एंट्री सेव नहीं हुई 🙏 थोड़ी देर बाद फिर से भेजिए।",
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
    hinglish: (p) => `✅ Pichli entry bhi save ho gayi!\n\n${p.summary}${p.stock ? `\n\n${p.stock}` : ""}`,
    english: (p) => `✅ The previous entry is saved too!\n\n${p.summary}${p.stock ? `\n\n${p.stock}` : ""}`,
    hindi: (p) => `✅ पिछली एंट्री भी सेव हो गई!\n\n${p.summary}${p.stock ? `\n\n${p.stock}` : ""}`,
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
  oldTestEntry: {
    hinglish: () => "Yeh purani test entry thi (Stage 4 se pehle ki), isliye save nahi hogi. Nayi entry bhejiye.",
    english: () => "This was an old test entry (from before Stage 4), so it won't be saved. Please send a new entry.",
    hindi: () => "यह पुरानी टेस्ट एंट्री थी (स्टेज 4 से पहले की), इसलिए सेव नहीं होगी। नई एंट्री भेजिए।",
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
    hinglish: (p) => `✅ Save ho gaya!\n\n${p.summary}${p.stock ? `\n\n${p.stock}` : ""}`,
    english: (p) => `✅ Saved!\n\n${p.summary}${p.stock ? `\n\n${p.stock}` : ""}`,
    hindi: (p) => `✅ सेव हो गया!\n\n${p.summary}${p.stock ? `\n\n${p.stock}` : ""}`,
  },
  // ---------- Stage 4: after Save ----------
  stockAfter: { hinglish: (p) => `📦 Stock: ${p.list}`, english: (p) => `📦 Stock: ${p.list}`, hindi: (p) => `📦 स्टॉक: ${p.list}` },
  stockLeft: { hinglish: (p) => `${p.item} ${p.n} bache`, english: (p) => `${p.item} ${p.n} left`, hindi: (p) => `${p.item} ${p.n} बचे` },
  stockNegative: {
    hinglish: (p) => `${p.item} ${p.n} (⚠️ stock se zyada bika${p.owner ? "" : ", owner ko bata diya"})`,
    english: (p) => `${p.item} ${p.n} (⚠️ sold more than in stock${p.owner ? "" : "; the owner was told"})`,
    hindi: (p) => `${p.item} ${p.n} (⚠️ स्टॉक से ज़्यादा बिका${p.owner ? "" : ", मालिक को बता दिया"})`,
  },
  stockNotSet: { hinglish: (p) => `${p.item} (stock set nahi hai)`, english: (p) => `${p.item} (stock not set)`, hindi: (p) => `${p.item} (स्टॉक सेट नहीं है)` },
  // ---------- Stage 4: warnings on the confirmation (before Save) ----------
  warnStock: {
    hinglish: (p) => `⚠️ Stock mein sirf ${p.n} ${p.item} hain.`,
    english: (p) => `⚠️ Only ${p.n} ${p.item} in stock.`,
    hindi: (p) => `⚠️ स्टॉक में सिर्फ़ ${p.n} ${p.item} हैं।`,
  },
  warnPrice: {
    hinglish: (p) => `⚠️ ${p.item} ka usual rate ${p.usual} hai, yahan ${p.rate}. Sahi hai?`,
    english: (p) => `⚠️ The usual rate for ${p.item} is ${p.usual}, here ${p.rate}. Is that right?`,
    hindi: (p) => `⚠️ ${p.item} का आम रेट ${p.usual} है, यहाँ ${p.rate}। सही है?`,
  },
  warnLoss: {
    hinglish: (p) => `⚠️ Nuksaan: ${p.item} ka rate ${p.rate}, cost ${p.cost} se kam hai.`,
    english: (p) => `⚠️ Loss: ${p.item} at ${p.rate} is below its cost of ${p.cost}.`,
    hindi: (p) => `⚠️ नुकसान: ${p.item} का रेट ${p.rate}, कॉस्ट ${p.cost} से कम है।`,
  },
  // ---------- Stage 4: messages to the owner(s) ----------
  ownerAlertNegative: {
    hinglish: (p) => `⚠️ Stock minus mein: ${p.item} ${p.n}. (${p.who} ki sale: ${p.line})`,
    english: (p) => `⚠️ Stock below zero: ${p.item} ${p.n}. (${p.who}'s sale: ${p.line})`,
    hindi: (p) => `⚠️ स्टॉक माइनस में: ${p.item} ${p.n}। (${p.who} की सेल: ${p.line})`,
  },
  ownerAlertLoss: {
    hinglish: (p) => `⚠️ Nuksaan wali sale: ${p.who} ki sale ${p.line}. ${p.item} ki cost ${p.cost} ek ka hai.`,
    english: (p) => `⚠️ Sale below cost: ${p.who}'s sale ${p.line}. ${p.item} costs ${p.cost} each.`,
    hindi: (p) => `⚠️ नुकसान वाली सेल: ${p.who} की सेल ${p.line}। ${p.item} की कॉस्ट ${p.cost} एक की है।`,
  },
  // ---------- Stage 4: same customer? ----------
  q_customer_same: {
    hinglish: (p) => `"${p.typed}": kya yeh ${p.name} hain (pehle wale${p.due ? `, ${p.due} baaki` : ""})?`,
    english: (p) => `"${p.typed}": is this ${p.name} (the existing customer${p.due ? `, ${p.due} due` : ""})?`,
    hindi: (p) => `"${p.typed}": क्या यह ${p.name} हैं (पहले वाले${p.due ? `, ${p.due} बाकी` : ""})?`,
  },
  q_which_customer: {
    hinglish: (p) => `Kaunse ${p.typed}?${p.list ? `\n${p.list}` : ""}`,
    english: (p) => `Which ${p.typed}?${p.list ? `\n${p.list}` : ""}`,
    hindi: (p) => `कौन से ${p.typed}?${p.list ? `\n${p.list}` : ""}`,
  },
  q_customer_name: {
    hinglish: (p) => `Naya customer. "${p.typed}" jaisa naam pehle se hai (${p.others}).\nPehchaan ke liye naam mein kuch jodiye (jaise "${p.example}"), ya neeche wala naam chuniye.`,
    english: (p) => `New customer. A similar name already exists (${p.others}).\nPlease add something to tell them apart (like "${p.example}"), or choose the name below.`,
    hindi: (p) => `नया कस्टमर। "${p.typed}" जैसा नाम पहले से है (${p.others})।\nपहचान के लिए नाम में कुछ जोड़िए (जैसे "${p.example}"), या नीचे वाला नाम चुनिए।`,
  },
  fbWhichCustomer: { hinglish: () => `Number likhiye (1, 2…), ya "naya"`, english: () => `Reply with the number (1, 2…), or "new"`, hindi: () => `नंबर लिखिए (1, 2…), या "नया"` },
  fbCustomerName: { hinglish: (p) => `Naam likhiye, ya "haan" likhiye: ${p.name}`, english: (p) => `Type the name, or "yes" for: ${p.name}`, hindi: (p) => `नाम लिखिए, या "हाँ" लिखिए: ${p.name}` },
  dueWord: { hinglish: () => "baaki", english: () => "due", hindi: () => "बाकी" },
  btnSameCustomer: { hinglish: (p) => `Haan, ${p.name}`, english: (p) => `Yes, ${p.name}`, hindi: (p) => `हाँ, ${p.name}` },
  btnNewCustomer: { hinglish: () => "Naya customer", english: () => "New customer", hindi: () => "नया कस्टमर" },
  // ---------- Stage 4: new item ----------
  btnNewItem: { hinglish: (p) => `➕ Naya: ${p.words}`, english: (p) => `➕ New: ${p.words}`, hindi: (p) => `➕ नया: ${p.words}` },
  newItemAdded: {
    hinglish: (p) => `➕ Naya item jod diya: ${p.name}. (Cost baad mein: "cost: ${p.name} 150")`,
    english: (p) => `➕ New item added: ${p.name}. (Cost later: "cost: ${p.name} 150")`,
    hindi: (p) => `➕ नया आइटम जोड़ दिया: ${p.name}। (कॉस्ट बाद में: "cost: ${p.name} 150")`,
  },
  // ---------- Ledger, lead source, reminders, help ----------
  ledgerText: {
    hinglish: (p) => `📒 ${p.name} ka khata\n${p.rows}\n\nKul bikri: ${p.sold} · Mila: ${p.paid} · Abhi baaki: ${p.due}`,
    english: (p) => `📒 ${p.name}: account\n${p.rows}\n\nTotal sold: ${p.sold} · Paid: ${p.paid} · Due now: ${p.due}`,
    hindi: (p) => `📒 ${p.name} का खाता\n${p.rows}\n\nकुल बिक्री: ${p.sold} · मिला: ${p.paid} · अभी बाकी: ${p.due}`,
  },
  ledgerSale: {
    hinglish: (p) => `${p.date} · Sale ${p.what}: ${p.total} (mila ${p.paid}) → baaki ${p.bal}`,
    english: (p) => `${p.date} · Sale ${p.what}: ${p.total} (paid ${p.paid}) → due ${p.bal}`,
    hindi: (p) => `${p.date} · सेल ${p.what}: ${p.total} (मिला ${p.paid}) → बाकी ${p.bal}`,
  },
  ledgerPayment: {
    hinglish: (p) => `${p.date} · Payment mila ${p.amount} → baaki ${p.bal}`,
    english: (p) => `${p.date} · Payment received ${p.amount} → due ${p.bal}`,
    hindi: (p) => `${p.date} · पेमेंट मिला ${p.amount} → बाकी ${p.bal}`,
  },
  ledgerMore: { hinglish: (p) => `(…pehle ki ${p.n} entries dashboard par)`, english: (p) => `(…${p.n} earlier entries on the dashboard)`, hindi: (p) => `(…पहले की ${p.n} एंट्री डैशबोर्ड पर)` },
  ledgerNone: { hinglish: (p) => `"${p.name}" naam ki koi sale nahi mili.`, english: (p) => `No sales found for "${p.name}".`, hindi: (p) => `"${p.name}" नाम की कोई सेल नहीं मिली।` },
  sourceSet: { hinglish: (p) => `✅ ${p.name} ki ${p.n} sale ka source: ${p.source}`, english: (p) => `✅ Source for ${p.name}'s ${p.n} sale(s): ${p.source}`, hindi: (p) => `✅ ${p.name} की ${p.n} सेल का सोर्स: ${p.source}` },
  sourceNoSales: { hinglish: (p) => `"${p.name}" ki koi saved sale nahi mili.`, english: (p) => `No saved sales found for "${p.name}".`, hindi: (p) => `"${p.name}" की कोई सेव सेल नहीं मिली।` },
  sourceUnknown: { hinglish: (p) => `Source samajh nahi aaya. Inme se likhiye: ${p.list}`, english: (p) => `I couldn't read the source. Use one of: ${p.list}`, hindi: (p) => `सोर्स समझ नहीं आया। इनमें से लिखिए: ${p.list}` },
  remindDues: {
    hinglish: (p) => `⏰ Aaj ka baaki:\n${p.rows}\n\nPayment mil gaya ho to update karein, warna maangein.`,
    english: (p) => `⏰ Dues today:\n${p.rows}\n\nIf the payment came, please update it; otherwise please ask for it.`,
    hindi: (p) => `⏰ आज का बाकी:\n${p.rows}\n\nपेमेंट मिल गया हो तो अपडेट करें, वरना माँगें।`,
  },
  remindToday: { hinglish: (p) => `• ${p.name}: ${p.amount} (aaj dena hai)`, english: (p) => `• ${p.name}: ${p.amount} (due today)`, hindi: (p) => `• ${p.name}: ${p.amount} (आज देना है)` },
  remindOverdue: { hinglish: (p) => `• ${p.name}: ${p.amount} (${p.date} ko dena tha, ${p.days} din upar)`, english: (p) => `• ${p.name}: ${p.amount} (due ${p.date}, ${p.days} days late)`, hindi: (p) => `• ${p.name}: ${p.amount} (${p.date} को देना था, ${p.days} दिन ऊपर)` },
  helpOwner: {
    hinglish: () => '🙏 Aap yeh sab bhej sakte hain (likh kar, bol kar ya photo):\n🛒 Sale: "10 bottle 2000 poora paid"\n✏️ Badlav: "galti ho gayi, 12 bottle the"\n🗑 Sale hatana: "Sharma ji ki 3 bottle wali sale hata do"\n📦 Maal aaya: supplier bill ki photo, ya "100 bottle aaye 8000 ka bill"\n💰 Payment: "Sharma ji ne 600 de diye"\n📒 Baaki list: "kaun kitna dena hai"\n📗 Khata: "Sharma ji ka khata"\n🧾 Kharcha: "200 chai, 500 transport"\n📊 Hisaab: "aaj ka hisaab" (kal / is hafte / is mahine)\n📦 Stock: "kitne bottle bache"\n⚙️ Setup: "stock: bottle 200", "cost: bottle 80", "naya item: pen", "bottle 1 peti = 24"\n🏷 Source: "Shivam ka source IndiaMART"\n📊 Insights: "insights" (ya koi bhi sawaal, jaise "is mahine ka munafa?")\n🖥 Dashboard: "dashboard"\n🧹 Sab data hatana (shuru se): "reset sab"\n🌐 Bhasha: "language"',
    english: () => '🙏 You can send all of this (typed, voice or photo):\n🛒 Sale: "10 bottle 2000 fully paid"\n✏️ Change: "sorry, it was 12 bottles"\n🗑 Delete a sale: "delete Sharma ji\'s 3 bottle sale"\n📦 Stock in: a photo of the supplier bill, or "100 bottle aaye 8000 ka bill"\n💰 Payment: "Sharma ji paid 600"\n📒 Dues list: "who owes how much"\n📗 Account: "Sharma ji ka khata"\n🧾 Expense: "200 tea, 500 transport"\n📊 Report: "aaj ka hisaab" (kal / is hafte / is mahine)\n📦 Stock: "how many bottles left"\n⚙️ Setup: "stock: bottle 200", "cost: bottle 80", "naya item: pen", "bottle 1 peti = 24"\n🏷 Source: "Shivam ka source IndiaMART"\n📊 Insights: "insights" (or any question, like "profit this month?")\n🖥 Dashboard: "dashboard"\n🧹 Delete all data (start fresh): "reset everything"\n🌐 Language: "language"',
    hindi: () => '🙏 आप यह सब भेज सकते हैं (लिखकर, बोलकर या फोटो):\n🛒 सेल: "10 बोतल 2000 पूरा पेमेंट"\n✏️ बदलाव: "गलती हो गई, 12 बोतल थीं"\n🗑 सेल हटाना: "शर्मा जी की 3 बोतल वाली सेल हटा दो"\n📦 माल आया: सप्लायर बिल की फोटो, या "100 बोतल आईं 8000 का बिल"\n💰 पेमेंट: "शर्मा जी ने 600 दे दिए"\n📒 बाकी लिस्ट: "कौन कितना देना है"\n📗 खाता: "शर्मा जी का खाता"\n🧾 खर्चा: "200 चाय, 500 ट्रांसपोर्ट"\n📊 हिसाब: "आज का हिसाब" (कल / इस हफ्ते / इस महीने)\n📦 स्टॉक: "कितनी बोतल बचीं"\n⚙️ सेटअप: "stock: bottle 200", "cost: bottle 80", "naya item: pen", "bottle 1 peti = 24"\n🏷 सोर्स: "Shivam ka source IndiaMART"\n📊 इनसाइट्स: "insights" (या कोई भी सवाल, जैसे "इस महीने का मुनाफा?")\n🖥 डैशबोर्ड: "dashboard"\n🧹 सारा डेटा हटाना (शुरू से): "reset sab"\n🌐 भाषा: "भाषा"',
  },
  // ---------- Owner "RESET EVERYTHING" (reset.ts) ----------
  resetOwnerOnly: { hinglish: () => "🔒 Reset sirf owner kar sakte hain.", english: () => "🔒 Only owners can reset.", hindi: () => "🔒 रीसेट सिर्फ़ मालिक कर सकते हैं।" },
  resetDemo: {
    hinglish: () => "🧪 Demo Shop har raat apne aap reset hota hai, isliye yahan reset band hai.",
    english: () => "🧪 The Demo Shop resets itself every night, so reset is turned off here.",
    hindi: () => "🧪 डेमो शॉप हर रात अपने आप रीसेट होता है, इसलिए यहाँ रीसेट बंद है।",
  },
  resetWarn: {
    hinglish: () => "⚠️ RESET: Aapke business ka SAARA data hamesha ke liye hat jaayega:\n• Saari sales, payments, udhaar/baaki, customer khata\n• Saare kharche\n• Saare supplier bills / purchases\n• Saara stock aur saare items (list bhi khaali ho jaayegi)\n• Pending entries, reminders, reports ka itihaas\nRahega: aapka business, team ke numbers, bhasha.\nYeh wapas nahi hoga.",
    english: () => "⚠️ RESET: ALL of your business's data will be deleted for good:\n• All sales, payments, dues, customer accounts\n• All expenses\n• All supplier bills / purchases\n• All stock and all items (the item list will be empty too)\n• Waiting entries, reminders, report history\nKept: your business, your team's numbers, language.\nThis can't be undone.",
    hindi: () => "⚠️ रीसेट: आपके बिज़नेस का सारा डेटा हमेशा के लिए हट जाएगा:\n• सारी सेल, पेमेंट, उधार/बाकी, कस्टमर का खाता\n• सारे खर्चे\n• सारे सप्लायर बिल / खरीद\n• सारा स्टॉक और सारे आइटम (लिस्ट भी खाली हो जाएगी)\n• पेंडिंग एंट्री, रिमाइंडर, रिपोर्ट का इतिहास\nरहेगा: आपका बिज़नेस, टीम के नंबर, भाषा।\nयह वापस नहीं होगा।",
  },
  resetBtnNo: { hinglish: () => "❌ Nahi, rehne do", english: () => "❌ No, keep it", hindi: () => "❌ नहीं, रहने दो" },
  resetBtnYes: { hinglish: () => "⚠️ Haan, aage badho", english: () => "⚠️ Yes, continue", hindi: () => "⚠️ हाँ, आगे बढ़ो" },
  resetAskType: {
    hinglish: (p) => `Pakka? Confirm karne ke liye likhiye:\nRESET ${p.name}\n\n(10 minute ke andar. Kuch aur likha to reset cancel ho jaayega.)`,
    english: (p) => `Sure? To confirm, type:\nRESET ${p.name}\n\n(Within 10 minutes. Anything else cancels the reset.)`,
    hindi: (p) => `पक्का? कन्फर्म करने के लिए लिखिए:\nRESET ${p.name}\n\n(10 मिनट के अंदर। कुछ और लिखा तो रीसेट कैंसल हो जाएगा।)`,
  },
  resetDone: {
    hinglish: () => "✅ Sab data hata diya. Ab shuru se: stock bhejiye (stock: white mug 100) ya bill ki photo.\n\n(Purane data ka backup 30 din rakha gaya hai.)",
    english: () => "✅ All data deleted. Start fresh: send your stock (stock: white mug 100) or a photo of a bill.\n\n(A backup of the old data is kept for 30 days.)",
    hindi: () => "✅ सारा डेटा हटा दिया। अब शुरू से: स्टॉक भेजिए (stock: white mug 100) या बिल की फोटो।\n\n(पुराने डेटा का बैकअप 30 दिन रखा गया है।)",
  },
  resetCancelled: { hinglish: () => "👍 Reset cancel. Kuch nahi hata.", english: () => "👍 Reset cancelled. Nothing was deleted.", hindi: () => "👍 रीसेट कैंसल। कुछ नहीं हटा।" },
  resetExpired: {
    hinglish: () => "⏰ 10 minute ho gaye, isliye reset cancel. Kuch nahi hata. Karna ho to dobara \"reset sab\" bhejiye.",
    english: () => "⏰ 10 minutes have passed, so the reset was cancelled. Nothing was deleted. To do it, send \"reset everything\" again.",
    hindi: () => "⏰ 10 मिनट हो गए, इसलिए रीसेट कैंसल। कुछ नहीं हटा। करना हो तो फिर से \"reset sab\" भेजिए।",
  },
  resetStartFirst: {
    hinglish: () => "Reset ke liye pehle \"reset sab\" bhejiye.",
    english: () => "To reset, first send \"reset everything\".",
    hindi: () => "रीसेट के लिए पहले \"reset sab\" भेजिए।",
  },
  resetFailed: {
    hinglish: () => "⚠️ Reset nahi ho paaya, kuch nahi hata. Thodi der baad dobara try kijiye.",
    english: () => "⚠️ The reset didn't work and nothing was deleted. Please try again in a while.",
    hindi: () => "⚠️ रीसेट नहीं हो पाया, कुछ नहीं हटा। थोड़ी देर बाद फिर से कोशिश कीजिए।",
  },
  helpStaff: {
    hinglish: () => '🙏 Aap yeh sab bhej sakte hain (likh kar, bol kar ya photo):\n🛒 Sale: "10 bottle 2000 poora paid"\n✏️ Badlav: "galti ho gayi, 12 bottle the"\n🗑 Aaj ki apni sale hatana: "Sharma ji ki 3 bottle wali sale hata do"\n📦 Maal aaya: supplier bill ki photo, ya "100 bottle aaye"\n💰 Payment: "Sharma ji ne 600 de diye"\n📒 Baaki list: "kaun kitna dena hai"\n🧾 Kharcha: "200 chai, 500 transport"\n📦 Stock: "kitne bottle bache"\n📊 Aaj ki sale: "aaj ka hisaab"\n💡 Insights: "insights" (ya sawaal, jaise "sabse zyada kya bika?")\n🌐 Bhasha: "language"',
    english: () => '🙏 You can send all of this (typed, voice or photo):\n🛒 Sale: "10 bottle 2000 fully paid"\n✏️ Change: "sorry, it was 12 bottles"\n🗑 Delete your own sale from today: "delete Sharma ji\'s 3 bottle sale"\n📦 Stock in: a photo of the supplier bill, or "100 bottle aaye"\n💰 Payment: "Sharma ji paid 600"\n📒 Dues list: "who owes how much"\n🧾 Expense: "200 tea, 500 transport"\n📦 Stock: "how many bottles left"\n📊 Today\'s sales: "aaj ka hisaab"\n💡 Insights: "insights" (or a question, like "best sellers this month?")\n🌐 Language: "language"',
    hindi: () => '🙏 आप यह सब भेज सकते हैं (लिखकर, बोलकर या फोटो):\n🛒 सेल: "10 बोतल 2000 पूरा पेमेंट"\n✏️ बदलाव: "गलती हो गई, 12 बोतल थीं"\n🗑 आज की अपनी सेल हटाना: "शर्मा जी की 3 बोतल वाली सेल हटा दो"\n📦 माल आया: सप्लायर बिल की फोटो, या "100 बोतल आईं"\n💰 पेमेंट: "शर्मा जी ने 600 दे दिए"\n📒 बाकी लिस्ट: "कौन कितना देना है"\n🧾 खर्चा: "200 चाय, 500 ट्रांसपोर्ट"\n📦 स्टॉक: "कितनी बोतल बचीं"\n📊 आज की सेल: "आज का हिसाब"\n💡 इनसाइट्स: "insights" (या सवाल, जैसे "सबसे ज़्यादा क्या बिका?")\n🌐 भाषा: "भाषा"',
  },
  // ---------- Ask anything / insights (insights.ts): fixed texts, numbers from code ----------
  ans_when: {
    hinglish: (p) => `${({ today: "Aaj", yesterday: "Kal", this_week: "Is hafte", last_week: "Pichle hafte", this_month: "Is mahine", last_month: "Pichle mahine", this_year: "Is saal", all_time: "Ab tak" } as Record<string, string>)[String(p.p)]}${p.dates ? ` (${p.dates})` : ""}`,
    english: (p) => `${({ today: "Today", yesterday: "Yesterday", this_week: "This week", last_week: "Last week", this_month: "This month", last_month: "Last month", this_year: "This year", all_time: "So far" } as Record<string, string>)[String(p.p)]}${p.dates ? ` (${p.dates})` : ""}`,
    hindi: (p) => `${({ today: "आज", yesterday: "कल", this_week: "इस हफ्ते", last_week: "पिछले हफ्ते", this_month: "इस महीने", last_month: "पिछले महीने", this_year: "इस साल", all_time: "अब तक" } as Record<string, string>)[String(p.p)]}${p.dates ? ` (${p.dates})` : ""}`,
  },
  ans_unsupported: { hinglish: () => `🙏 Yeh abhi nahi bata sakte.`, english: () => `🙏 Sorry, I can't answer that yet.`, hindi: () => `🙏 यह अभी नहीं बता सकते।` },
  ans_ownerOnly: { hinglish: () => `🔒 Yeh jaankari sirf owner ke liye hai.`, english: () => `🔒 This information is for owners only.`, hindi: () => `🔒 यह जानकारी सिर्फ owner के लिए है।` },
  ans_tryThese: { hinglish: (p) => `Yeh pooch sakte hain:\n${p.list}\n(Poori list: "insights" likhiye)`, english: (p) => `You can ask:\n${p.list}\n(Full list: type "insights")`, hindi: (p) => `यह पूछ सकते हैं:\n${p.list}\n(पूरी लिस्ट: "insights" लिखिए)` },
  ans_noItem: { hinglish: (p) => `"${p.name}" naam ka item nahi mila.`, english: (p) => `No item called "${p.name}".`, hindi: (p) => `"${p.name}" नाम का आइटम नहीं मिला।` },
  ans_noPerson: { hinglish: (p) => `"${p.name}" naam ka koi team member nahi mila.`, english: (p) => `No team member called "${p.name}".`, hindi: (p) => `"${p.name}" नाम का कोई टीम मेंबर नहीं मिला।` },
  ans_noSales: { hinglish: (p) => `${p.when}${p.filter}: koi sale nahi.`, english: (p) => `${p.when}${p.filter}: no sales.`, hindi: (p) => `${p.when}${p.filter}: कोई सेल नहीं।` },
  ans_sales: {
    hinglish: (p) => `🛒 ${p.when}${p.filter}:\nBikri ${p.total} (${p.n} sale, ${p.qty} pcs)`,
    english: (p) => `🛒 ${p.when}${p.filter}:\nSales ${p.total} (${p.n} sales, ${p.qty} pcs)`,
    hindi: (p) => `🛒 ${p.when}${p.filter}:\nबिक्री ${p.total} (${p.n} सेल, ${p.qty} पीस)`,
  },
  ans_profit: {
    hinglish: (p) => `💰 ${p.when}${p.filter}:\nBikri ${p.sales} · Cost ${p.cost}\nMunafa ${p.profit} (${p.margin}%)`,
    english: (p) => `💰 ${p.when}${p.filter}:\nSales ${p.sales} · Cost ${p.cost}\nProfit ${p.profit} (${p.margin}%)`,
    hindi: (p) => `💰 ${p.when}${p.filter}:\nबिक्री ${p.sales} · लागत ${p.cost}\nमुनाफा ${p.profit} (${p.margin}%)`,
  },
  ans_net: { hinglish: (p) => `Kharcha ${p.expenses} · Asli munafa ${p.net}`, english: (p) => `Expenses ${p.expenses} · Net profit ${p.net}`, hindi: (p) => `खर्चा ${p.expenses} · असली मुनाफा ${p.net}` },
  ans_costMissing: { hinglish: (p) => `(${p.n} sale ki cost nahi pata, munafe mein nahi gini)`, english: (p) => `(${p.n} sale(s) without a cost price are not counted)`, hindi: (p) => `(${p.n} सेल की लागत नहीं पता, मुनाफे में नहीं गिनी)` },
  ans_noCost: { hinglish: (p) => `${p.when}${p.filter}: in sales ki cost price nahi pata, munafa nahi nikal sakte.`, english: (p) => `${p.when}${p.filter}: no cost prices for these sales, so no profit figure.`, hindi: (p) => `${p.when}${p.filter}: इन सेल की लागत नहीं पता, मुनाफा नहीं निकाल सकते।` },
  ans_noExpenses: { hinglish: (p) => `${p.when}: koi kharcha nahi.`, english: (p) => `${p.when}: no expenses.`, hindi: (p) => `${p.when}: कोई खर्चा नहीं।` },
  ans_expenses: {
    hinglish: (p) => `🧾 ${p.when}: kharcha ${p.total} (${p.n} entries)\n${p.list}`,
    english: (p) => `🧾 ${p.when}: expenses ${p.total} (${p.n} entries)\n${p.list}`,
    hindi: (p) => `🧾 ${p.when}: खर्चा ${p.total} (${p.n} एंट्री)\n${p.list}`,
  },
  ans_rowItem: { hinglish: (p) => `${p.i}. ${p.name}: ${p.qty} pcs (${p.total})`, english: (p) => `${p.i}. ${p.name}: ${p.qty} pcs (${p.total})`, hindi: (p) => `${p.i}. ${p.name}: ${p.qty} पीस (${p.total})` },
  ans_topItems: { hinglish: (p) => `🏆 ${p.when}, sabse zyada bike:\n${p.list}`, english: (p) => `🏆 ${p.when}, best sellers:\n${p.list}`, hindi: (p) => `🏆 ${p.when}, सबसे ज़्यादा बिके:\n${p.list}` },
  ans_rowProfit: { hinglish: (p) => `${p.i}. ${p.name}: munafa ${p.profit} (${p.margin}%)`, english: (p) => `${p.i}. ${p.name}: profit ${p.profit} (${p.margin}%)`, hindi: (p) => `${p.i}. ${p.name}: मुनाफा ${p.profit} (${p.margin}%)` },
  ans_topProfit: { hinglish: (p) => `💰 ${p.when}, sabse zyada munafa:\n${p.list}`, english: (p) => `💰 ${p.when}, most profit:\n${p.list}`, hindi: (p) => `💰 ${p.when}, सबसे ज़्यादा मुनाफा:\n${p.list}` },
  ans_itemsNoCost: { hinglish: (p) => `(${p.n} item ki cost nahi pata, list mein nahi)`, english: (p) => `(${p.n} item(s) without a cost price are left out)`, hindi: (p) => `(${p.n} आइटम की लागत नहीं पता, लिस्ट में नहीं)` },
  ans_noCustomers: { hinglish: (p) => `${p.when}: kisi sale mein customer ka naam nahi.`, english: (p) => `${p.when}: no sales with a customer name.`, hindi: (p) => `${p.when}: किसी सेल में कस्टमर का नाम नहीं।` },
  ans_rowCustomer: { hinglish: (p) => `${p.i}. ${p.name}: ${p.total} (${p.n} sale)`, english: (p) => `${p.i}. ${p.name}: ${p.total} (${p.n} sales)`, hindi: (p) => `${p.i}. ${p.name}: ${p.total} (${p.n} सेल)` },
  ans_topCustomers: { hinglish: (p) => `👤 ${p.when}, top customers:\n${p.list}`, english: (p) => `👤 ${p.when}, top customers:\n${p.list}`, hindi: (p) => `👤 ${p.when}, टॉप कस्टमर:\n${p.list}` },
  ans_customer: {
    hinglish: (p) => `👤 ${p.name}, ${p.when}:\n${p.n} sale, ${p.total} ka maal (${p.what})`,
    english: (p) => `👤 ${p.name}, ${p.when}:\n${p.n} sales, goods worth ${p.total} (${p.what})`,
    hindi: (p) => `👤 ${p.name}, ${p.when}:\n${p.n} सेल, ${p.total} का माल (${p.what})`,
  },
  ans_dueNow: { hinglish: (p) => `Abhi baaki: ${p.due}`, english: (p) => `Due now: ${p.due}`, hindi: (p) => `अभी बाकी: ${p.due}` },
  ans_customerProfit: { hinglish: (p) => `Munafa: ${p.profit}`, english: (p) => `Profit: ${p.profit}`, hindi: (p) => `मुनाफा: ${p.profit}` },
  ans_dues: { hinglish: (p) => `📒 Sabse zyada baaki:\n${p.list}\nKul baaki: ${p.total} (${p.n} customer)`, english: (p) => `📒 Biggest dues:\n${p.list}\nTotal due: ${p.total} (${p.n} customers)`, hindi: (p) => `📒 सबसे ज़्यादा बाकी:\n${p.list}\nकुल बाकी: ${p.total} (${p.n} कस्टमर)` },
  ans_noRunout: { hinglish: () => `Pichle 14 din mein (stock wale items ki) koi sale nahi, andaaza nahi laga sakte.`, english: () => `No sales of counted stock in the last 14 days, so no estimate.`, hindi: () => `पिछले 14 दिन में (स्टॉक वाले आइटम की) कोई सेल नहीं, अंदाज़ा नहीं लगा सकते।` },
  ans_rowRunout: { hinglish: (p) => `• ${p.name}: ${p.stock} bache, ~${p.days} din (roz ~${p.rate} bik rahe)`, english: (p) => `• ${p.name}: ${p.stock} left, ~${p.days} days (~${p.rate} sold a day)`, hindi: (p) => `• ${p.name}: ${p.stock} बचे, ~${p.days} दिन (रोज़ ~${p.rate} बिक रहे)` },
  ans_runout: { hinglish: (p) => `⏳ Stock kab khatam hoga (pichle 14 din ki bikri se):\n${p.list}`, english: (p) => `⏳ When stock runs out (at the last 14 days' sales rate):\n${p.list}`, hindi: (p) => `⏳ स्टॉक कब खत्म होगा (पिछले 14 दिन की बिक्री से):\n${p.list}` },
  ans_stockValue: { hinglish: (p) => `📦 Stock ki keemat (cost par): ${p.total}`, english: (p) => `📦 Stock value (at cost): ${p.total}`, hindi: (p) => `📦 स्टॉक की कीमत (लागत पर): ${p.total}` },
  ans_up: { hinglish: (p) => `📈 ${p.pct}% zyada`, english: (p) => `📈 ${p.pct}% up`, hindi: (p) => `📈 ${p.pct}% ज़्यादा` },
  ans_down: { hinglish: (p) => `📉 ${p.pct}% kam`, english: (p) => `📉 ${p.pct}% down`, hindi: (p) => `📉 ${p.pct}% कम` },
  ans_noBefore: { hinglish: () => `pehle koi sale nahi thi`, english: () => `no sales before`, hindi: () => `पहले कोई सेल नहीं थी` },
  ans_compare: {
    hinglish: (p) => `📊 Bikri:\n${p.cur}: ${p.a} (${p.na} sale)\n${p.prev}: ${p.b} (${p.nb} sale)\n${p.change}`,
    english: (p) => `📊 Sales:\n${p.cur}: ${p.a} (${p.na} sales)\n${p.prev}: ${p.b} (${p.nb} sales)\n${p.change}`,
    hindi: (p) => `📊 बिक्री:\n${p.cur}: ${p.a} (${p.na} सेल)\n${p.prev}: ${p.b} (${p.nb} सेल)\n${p.change}`,
  },
  ans_rowSource: { hinglish: (p) => `${p.i}. ${p.source}: ${p.total} (${p.n} customer)`, english: (p) => `${p.i}. ${p.source}: ${p.total} (${p.n} customers)`, hindi: (p) => `${p.i}. ${p.source}: ${p.total} (${p.n} कस्टमर)` },
  ans_profitWord: { hinglish: (p) => `munafa ${p.profit}`, english: (p) => `profit ${p.profit}`, hindi: (p) => `मुनाफा ${p.profit}` },
  ans_sources: { hinglish: (p) => `🏷 ${p.when}, lead source se bikri:\n${p.list}`, english: (p) => `🏷 ${p.when}, sales by lead source:\n${p.list}`, hindi: (p) => `🏷 ${p.when}, लीड सोर्स से बिक्री:\n${p.list}` },
  ans_byPerson: { hinglish: (p) => `👥 ${p.when}, kisne kitna becha:\n${p.list}`, english: (p) => `👥 ${p.when}, sales by person:\n${p.list}`, hindi: (p) => `👥 ${p.when}, किसने कितना बेचा:\n${p.list}` },
  sq_profit: { hinglish: () => "Aaj/hafte ka munafa", english: () => "Profit today/week", hindi: () => "आज/हफ्ते का मुनाफा" },
  sq_topItems: { hinglish: () => "Sabse zyada bika", english: () => "Best sellers", hindi: () => "सबसे ज़्यादा बिका" },
  sq_topProfit: { hinglish: () => "Sabse zyada munafa", english: () => "Most profitable item", hindi: () => "सबसे ज़्यादा मुनाफा" },
  sq_dues: { hinglish: () => "Sabse zyada baaki", english: () => "Biggest dues", hindi: () => "सबसे ज़्यादा बाकी" },
  sq_compare: { hinglish: () => "Is hafte vs pichle", english: () => "This vs last week", hindi: () => "इस हफ्ते बनाम पिछला" },
  sq_sources: { hinglish: () => "Sabse accha source", english: () => "Best lead source", hindi: () => "सबसे अच्छा सोर्स" },
  sq_runout: { hinglish: () => "Kya khatam hoga", english: () => "What runs out soon", hindi: () => "क्या खत्म होगा" },
  sq_expenses: { hinglish: () => "Kharcha kahan zyada", english: () => "Where expenses go", hindi: () => "खर्चा कहाँ ज़्यादा" },
  sq_topCustomer: { hinglish: () => "Top customer", english: () => "Top customer", hindi: () => "टॉप कस्टमर" },
  sq_ask: { hinglish: () => "✍️ Apna sawaal likhiye", english: () => "✍️ Ask your own", hindi: () => "✍️ अपना सवाल लिखिए" },
  insightsBody: { hinglish: () => `📊 Kya jaanna hai? Ek sawaal chuniye, ya apna sawaal likh kar / bol kar bhejiye.`, english: () => `📊 What would you like to know? Pick a question, or type / say your own.`, hindi: () => `📊 क्या जानना है? एक सवाल चुनिए, या अपना सवाल लिखकर / बोलकर भेजिए।` },
  insightsButton: { hinglish: () => "Sawaal", english: () => "Questions", hindi: () => "सवाल" },
  askOwnHint: {
    hinglish: () => `✍️ Apna sawaal likhiye ya bol kar bhejiye, jaise:\n"Is mahine Shivam ne kitna kharida?"\n"Pichle hafte kitna kharcha hua?"\n"White mug is mahine kitne bike?"`,
    english: () => `✍️ Type or say your question, for example:\n"How much did Shivam buy this month?"\n"How much did we spend last week?"\n"How many white mugs sold this month?"`,
    hindi: () => `✍️ अपना सवाल लिखिए या बोलकर भेजिए, जैसे:\n"इस महीने शिवम ने कितना खरीदा?"\n"पिछले हफ्ते कितना खर्चा हुआ?"\n"व्हाइट मग इस महीने कितने बिके?"`,
  },
  nudge: {
    hinglish: (p) => `🎉 Aapne ${p.n} entries save ki! Apne business ki insights dekhiye 👇\n(Aur sawaal: "insights" likhiye)`,
    english: (p) => `🎉 You've saved ${p.n} entries! See your business insights 👇\n(More questions: type "insights")`,
    hindi: (p) => `🎉 आपने ${p.n} एंट्री सेव कीं! अपने बिज़नेस की इनसाइट्स देखिए 👇\n(और सवाल: "insights" लिखिए)`,
  },
  packAsk: {
    hinglish: (p) => `📦 1 ${p.unit} mein kitne ${p.item}? Sirf number bhejiye (ek baar bataiye, aage se yaad rahega).`,
    english: (p) => `📦 How many ${p.item} in 1 ${p.unit}? Send just the number (I'll remember it).`,
    hindi: (p) => `📦 1 ${p.unit} में कितने ${p.item}? सिर्फ नंबर भेजिए (एक बार बताइए, आगे से याद रहेगा)।`,
  },
  packSet: {
    hinglish: (p) => `✅ ${p.item}: 1 ${p.unit} = ${p.n}. Aage se yaad rahega.`,
    english: (p) => `✅ ${p.item}: 1 ${p.unit} = ${p.n}. I'll remember it.`,
    hindi: (p) => `✅ ${p.item}: 1 ${p.unit} = ${p.n}। आगे से याद रहेगा।`,
  },
  // ---------- Sign-up: first message (only people who signed up on the website) ----------
  welcomeNew: {
    hinglish: (p) => `🙏 Namaste ${p.name}! ${p.biz} ka WhatsApp hisaab assistant taiyaar hai.\nWelcome! Your ${p.biz} assistant is ready.`,
    english: (p) => `🙏 Namaste ${p.name}! ${p.biz} ka WhatsApp hisaab assistant taiyaar hai.\nWelcome! Your ${p.biz} assistant is ready.`,
    hindi: (p) => `🙏 नमस्ते ${p.name}! ${p.biz} का WhatsApp हिसाब असिस्टेंट तैयार है।\nWelcome! Your ${p.biz} assistant is ready.`,
  },
  quickStart: {
    hinglish: (p) => `✅ ${p.biz}: shuru karne ke liye bas aise bhejiye (likh kar ya bol kar):\n🛒 Sale: "10 bottle 2000, Sharma ji, 500 mila"\n💰 Payment: "Sharma ji ne 500 diye"\n📊 Hisaab: "aaj ka hisaab"\nSab kuch dekhne ke liye: "help"`,
    english: (p) => `✅ ${p.biz}: to start, just send (typed or voice):\n🛒 Sale: "10 bottle 2000, Sharma ji, 500 paid"\n💰 Payment: "Sharma ji paid 500"\n📊 Report: "aaj ka hisaab"\nTo see everything: "help"`,
    hindi: (p) => `✅ ${p.biz}: शुरू करने के लिए बस ऐसे भेजिए (लिखकर या बोलकर):\n🛒 सेल: "10 बोतल 2000, शर्मा जी, 500 मिला"\n💰 पेमेंट: "शर्मा जी ने 500 दिए"\n📊 हिसाब: "आज का हिसाब"\nसब कुछ देखने के लिए: "help"`,
  },
  stockPrompt: {
    hinglish: (p) => `📦 Jab time mile, apna stock bhejiye (ek baar): "stock: ${p.example}"\nStock ke bina bhi sale save hoti rahegi.`,
    english: (p) => `📦 When you have a minute, send your stock once: "stock: ${p.example}"\nSales save fine without it too.`,
    hindi: (p) => `📦 जब समय मिले, अपना स्टॉक भेजिए (एक बार): "stock: ${p.example}"\nस्टॉक के बिना भी सेल सेव होती रहेगी।`,
  },
  addItemsPrompt: {
    hinglish: () => `📦 Apne items jodiye: "naya item: bottle", phir stock: "stock: bottle 200". Ya seedha sale bhejiye, naya item bot poochh lega.`,
    english: () => `📦 Add your items: "naya item: bottle", then stock: "stock: bottle 200". Or just send a sale and the bot will ask about a new item.`,
    hindi: () => `📦 अपने आइटम जोड़िए: "naya item: bottle", फिर स्टॉक: "stock: bottle 200"। या सीधे सेल भेजिए, नया आइटम बॉट पूछ लेगा।`,
  },
  // ---------- Founder view (founder's number only) ----------
  fdBusinesses: {
    hinglish: (p) => `🏢 Businesses (${p.n}):\n${p.rows}\n\nAdmin page: dashboard site par /admin.html (pehle "dashboard" se login).`,
    english: (p) => `🏢 Businesses (${p.n}):\n${p.rows}\n\nAdmin page: /admin.html on the dashboard site (log in with "dashboard" first).`,
    hindi: (p) => `🏢 बिज़नेस (${p.n}):\n${p.rows}\n\nएडमिन पेज: डैशबोर्ड साइट पर /admin.html (पहले "dashboard" से लॉगिन)।`,
  },
  fdBizRow: {
    hinglish: (p) => `${p.i}. ${p.name}${p.where ? ` (${p.where})` : ""} · ${p.plan} · ${p.status} · ${p.people} log (${p.started} shuru) · last: ${p.last}`,
    english: (p) => `${p.i}. ${p.name}${p.where ? ` (${p.where})` : ""} · ${p.plan} · ${p.status} · ${p.people} people (${p.started} started) · last: ${p.last}`,
    hindi: (p) => `${p.i}. ${p.name}${p.where ? ` (${p.where})` : ""} · ${p.plan} · ${p.status} · ${p.people} लोग (${p.started} शुरू) · last: ${p.last}`,
  },
  fdPilot: {
    hinglish: (p) => `📈 Pilot report (pichle 7 din):\n\n${p.rows}\n\nKul: ${p.entries} entries · ${p.ai} AI calls (free ${p.free} · paid ${p.paid}) · ~${p.cost} (tokens se andaaza; asli kharcha: Google ke prepaid credits)`,
    english: (p) => `📈 Pilot report (last 7 days):\n\n${p.rows}\n\nTotal: ${p.entries} entries · ${p.ai} AI calls (free ${p.free} · paid ${p.paid}) · ~${p.cost} (estimate from tokens; real spend: Google prepaid credits)`,
    hindi: (p) => `📈 पायलट रिपोर्ट (पिछले 7 दिन):\n\n${p.rows}\n\nकुल: ${p.entries} एंट्री · ${p.ai} AI कॉल (फ्री ${p.free} · पेड ${p.paid}) · ~${p.cost} (टोकन से अंदाज़ा; असली खर्चा: Google के प्रीपेड क्रेडिट)`,
  },
  fdFirstTry: { hinglish: (p) => `✅ Pehli baar mein sahi (is hafte): ${p.pct}% (${p.first}/${p.saved})`, english: (p) => `✅ Saved on the first try (this week): ${p.pct}% (${p.first}/${p.saved})`, hindi: (p) => `✅ पहली बार में सही (इस हफ़्ते): ${p.pct}% (${p.first}/${p.saved})` },
  fdPilotRow: {
    hinglish: (p) => `${p.name}: ${p.entries} entries · ${p.active}/7 din active · ${p.msgs} messages · ${p.ai} AI calls (free ${p.free} · paid ${p.paid}, ~${p.cost})\nRoz ki entries: ${p.per}`,
    english: (p) => `${p.name}: ${p.entries} entries · active ${p.active}/7 days · ${p.msgs} messages · ${p.ai} AI calls (free ${p.free} · paid ${p.paid}, ~${p.cost})\nEntries per day: ${p.per}`,
    hindi: (p) => `${p.name}: ${p.entries} एंट्री · ${p.active}/7 दिन एक्टिव · ${p.msgs} मैसेज · ${p.ai} AI कॉल (फ्री ${p.free} · पेड ${p.paid}, ~${p.cost})\nरोज़ की एंट्री: ${p.per}`,
  },
  // ---------- Step 5: dashboard ----------
  dashboardLink: {
    hinglish: (p) => `📊 Aapka dashboard (sirf aapke liye, 15 minute mein ek baar khulega):\n${p.link}`,
    english: (p) => `📊 Your dashboard (for you only; opens once within 15 minutes):\n${p.link}`,
    hindi: (p) => `📊 आपका डैशबोर्ड (सिर्फ़ आपके लिए, 15 मिनट में एक बार खुलेगा):\n${p.link}`,
  },
  dashboardNotSet: { hinglish: () => "Dashboard abhi set nahi hua hai.", english: () => "The dashboard isn't set up yet.", hindi: () => "डैशबोर्ड अभी सेट नहीं हुआ है।" },
  // ---------- Step 4: report ----------
  repTitle: { hinglish: (p) => `📊 Hisaab (${p.when})\n${p.body}`, english: (p) => `📊 Account (${p.when})\n${p.body}`, hindi: (p) => `📊 हिसाब (${p.when})\n${p.body}` },
  repSales: { hinglish: (p) => `🛒 Sale: ${p.total} (${p.n} sale)`, english: (p) => `🛒 Sales: ${p.total} (${p.n} sales)`, hindi: (p) => `🛒 सेल: ${p.total} (${p.n} सेल)` },
  repTop: { hinglish: (p) => `🏆 Sabse zyada: ${p.list}`, english: (p) => `🏆 Top items: ${p.list}`, hindi: (p) => `🏆 सबसे ज़्यादा: ${p.list}` },
  repCollected: { hinglish: (p) => `💰 Paisa aaya: ${p.total} (sale ${p.sales} + udhaar mein se mila ${p.dues})`, english: (p) => `💰 Collected: ${p.total} (sales ${p.sales} + received against dues ${p.dues})`, hindi: (p) => `💰 पैसा आया: ${p.total} (सेल ${p.sales} + उधार में से मिला ${p.dues})` },
  repExpenses: { hinglish: (p) => `🧾 Kharcha: ${p.total}`, english: (p) => `🧾 Expenses: ${p.total}`, hindi: (p) => `🧾 खर्चा: ${p.total}` },
  repGstCredit: { hinglish: (p) => `🧾 GST input credit (supplier bills): ${p.total}`, english: (p) => `🧾 GST input credit (supplier bills): ${p.total}`, hindi: (p) => `🧾 GST इनपुट क्रेडिट (सप्लायर बिल): ${p.total}` },
  repPurchases: { hinglish: (p) => `🚚 Maal kharida: ${p.total}`, english: (p) => `🚚 Stock bought: ${p.total}`, hindi: (p) => `🚚 माल खरीदा: ${p.total}` },
  repStockValue: { hinglish: (p) => `📦 Stock ki keemat: ${p.total} (cost par)`, english: (p) => `📦 Stock value: ${p.total} (at cost)`, hindi: (p) => `📦 स्टॉक की कीमत: ${p.total} (कॉस्ट पर)` },
  repStockValueMissing: { hinglish: (p) => `(${p.n} item ki cost nahi pata)`, english: (p) => `(${p.n} items without a cost)`, hindi: (p) => `(${p.n} आइटम की कॉस्ट नहीं पता)` },
  repNetCash: { hinglish: (p) => `💵 Haath mein (net cash): ${p.total}`, english: (p) => `💵 Net cash: ${p.total}`, hindi: (p) => `💵 हाथ में (नेट कैश): ${p.total}` },
  repDues: { hinglish: (p) => `📒 Naya baaki: ${p.new} · Kul baaki: ${p.pending} (${p.n} customer)`, english: (p) => `📒 New dues: ${p.new} · Total pending: ${p.pending} (${p.n} customers)`, hindi: (p) => `📒 नया बाकी: ${p.new} · कुल बाकी: ${p.pending} (${p.n} कस्टमर)` },
  repProfit: { hinglish: (p) => `📈 Munafa: ${p.gross} (kharche ke baad ${p.net})`, english: (p) => `📈 Profit: ${p.gross} (after expenses ${p.net})`, hindi: (p) => `📈 मुनाफ़ा: ${p.gross} (खर्चे के बाद ${p.net})` },
  repCostMissing: { hinglish: (p) => `(${p.n} sale ki cost nahi pata)`, english: (p) => `(${p.n} sales without a cost)`, hindi: (p) => `(${p.n} सेल की कॉस्ट नहीं पता)` },
  repLowStock: { hinglish: (p) => `⚠️ Kam stock: ${p.list}`, english: (p) => `⚠️ Low stock: ${p.list}`, hindi: (p) => `⚠️ कम स्टॉक: ${p.list}` },
  repStockOk: { hinglish: () => "📦 Stock theek hai", english: () => "📦 Stock is fine", hindi: () => "📦 स्टॉक ठीक है" },
  repUnsaved: { hinglish: (p) => `⏳ Bina save entries: ${p.n}\n${p.list}`, english: (p) => `⏳ Entries not saved: ${p.n}\n${p.list}`, hindi: (p) => `⏳ बिना सेव एंट्री: ${p.n}\n${p.list}` },
  // ---------- Step 3: expenses ----------
  expenseAsk: { hinglish: (p) => `🧾 Kharcha:\n${p.list}\n\nSahi hai to ✅ Save dabaiye.`, english: (p) => `🧾 Expense:\n${p.list}\n\nIf this is right, tap ✅ Save.`, hindi: (p) => `🧾 खर्चा:\n${p.list}\n\nसही है तो ✅ सेव करें।` },
  expenseTotal: { hinglish: (p) => `Kul: ${p.total}`, english: (p) => `Total: ${p.total}`, hindi: (p) => `कुल: ${p.total}` },
  expenseSaved: { hinglish: (p) => `✅ Kharcha save ho gaya (${p.n}).`, english: (p) => `✅ Expense saved (${p.n}).`, hindi: (p) => `✅ खर्चा सेव हो गया (${p.n})।` },
  expenseNothing: { hinglish: () => "Kharche ki rakam samajh nahi aayi. Jaise bhejiye: \"200 chai, 500 transport\"", english: () => "I couldn't read the expense amount. Send like: \"200 chai, 500 transport\"", hindi: () => "खर्चे की रकम समझ नहीं आई। ऐसे भेजिए: \"200 chai, 500 transport\"" },
  expenseNewCat: { hinglish: (p) => `Nayi kharcha category "${p.cat}" banayein?`, english: (p) => `Create a new expense category "${p.cat}"?`, hindi: (p) => `नई खर्चा कैटेगरी "${p.cat}" बनाएँ?` },
  btnPutInOther: { hinglish: () => "Other mein daalo", english: () => "Put in Other", hindi: () => "अन्य में डालो" },
  cat_raw_material: { hinglish: () => "Raw material", english: () => "Raw material", hindi: () => "कच्चा माल" },
  cat_courier_transport: { hinglish: () => "Courier / transport", english: () => "Courier / transport", hindi: () => "कूरियर / ट्रांसपोर्ट" },
  cat_rent: { hinglish: () => "Kiraya", english: () => "Rent", hindi: () => "किराया" },
  cat_salary: { hinglish: () => "Salary", english: () => "Salary", hindi: () => "सैलरी" },
  cat_electricity: { hinglish: () => "Bijli", english: () => "Electricity", hindi: () => "बिजली" },
  cat_marketing: { hinglish: () => "Marketing", english: () => "Marketing", hindi: () => "मार्केटिंग" },
  cat_other: { hinglish: () => "Other", english: () => "Other", hindi: () => "अन्य" },
  // ---------- Step 2: payments + dues ----------
  payConfirm: {
    hinglish: (p) => `💰 Payment: ${p.name} ne ${p.amount} diye.\nBaaki ${p.before} → ${p.after}\n\nSahi hai to ✅ Save dabaiye.`,
    english: (p) => `💰 Payment: ${p.name} paid ${p.amount}.\nDue ${p.before} → ${p.after}\n\nIf this is right, tap ✅ Save.`,
    hindi: (p) => `💰 पेमेंट: ${p.name} ने ${p.amount} दिए।\nबाकी ${p.before} → ${p.after}\n\nसही है तो ✅ सेव करें।`,
  },
  paySaved: { hinglish: (p) => `✅ Payment save ho gaya: ${p.name} ${p.amount}. Ab baaki: ${p.after}`, english: (p) => `✅ Payment saved: ${p.name} ${p.amount}. Now due: ${p.after}`, hindi: (p) => `✅ पेमेंट सेव हो गया: ${p.name} ${p.amount}। अब बाकी: ${p.after}` },
  payHowMuch: { hinglish: (p) => `${p.name} ne kitne diye? (Baaki ${p.due}) Sirf number likhiye.`, english: (p) => `How much did ${p.name} pay? (Due ${p.due}) Just the number.`, hindi: (p) => `${p.name} ने कितने दिए? (बाकी ${p.due}) सिर्फ़ नंबर लिखिए।` },
  payTooMuch: { hinglish: (p) => `${p.name} ne ${p.amount} diye, par baaki sirf ${p.due} hai. Kitna lena hai?`, english: (p) => `${p.name} paid ${p.amount}, but only ${p.due} is due. How much to record?`, hindi: (p) => `${p.name} ने ${p.amount} दिए, पर बाकी सिर्फ़ ${p.due} है। कितना लेना है?` },
  payNoDue: { hinglish: (p) => `"${p.name}" ka koi pending baaki nahi mila. Kiska payment hai?`, english: (p) => `No pending due for "${p.name}". Whose payment is it?`, hindi: (p) => `"${p.name}" का कोई बाकी नहीं मिला। किसका पेमेंट है?` },
  payWho: { hinglish: () => "Kiska payment hai? Neeche se chuniye:", english: () => "Whose payment is it? Choose below:", hindi: () => "किसका पेमेंट है? नीचे से चुनिए:" },
  btnOtherCustomer: { hinglish: () => "Doosra customer", english: () => "Another customer", hindi: () => "दूसरा कस्टमर" },
  duesNone: { hinglish: () => "Abhi kisi ka koi baaki nahi hai 👍", english: () => "Nobody owes anything right now 👍", hindi: () => "अभी किसी का कोई बाकी नहीं है 👍" },
  duesList: { hinglish: (p) => `📒 Baaki (sabse purana pehle):\n${p.list}\n\nKul baaki: ${p.total}`, english: (p) => `📒 Dues (oldest first):\n${p.list}\n\nTotal due: ${p.total}`, hindi: (p) => `📒 बाकी (सबसे पुराना पहले):\n${p.list}\n\nकुल बाकी: ${p.total}` },
  duesSince: { hinglish: (p) => `${p.date} se`, english: (p) => `since ${p.date}`, hindi: (p) => `${p.date} से` },
  duesBy: { hinglish: (p) => `dena ${p.date} tak`, english: (p) => `due by ${p.date}`, hindi: (p) => `देना ${p.date} तक` },
  // ---------- Step 1: stock received (supplier bills) ----------
  purchaseAsk: {
    hinglish: (p) => `📦 Stock aaya${p.head}:\n${p.list}${p.extra ? `\n\n${p.extra}` : ""}\n\nSahi hai to ✅ Save dabaiye.`,
    english: (p) => `📦 Stock received${p.head}:\n${p.list}${p.extra ? `\n\n${p.extra}` : ""}\n\nIf this is right, tap ✅ Save.`,
    hindi: (p) => `📦 स्टॉक आया${p.head}:\n${p.list}${p.extra ? `\n\n${p.extra}` : ""}\n\nसही है तो ✅ सेव करें।`,
  },
  purchaseTotal: { hinglish: (p) => `Bill total: ${p.total}`, english: (p) => `Bill total: ${p.total}`, hindi: (p) => `बिल टोटल: ${p.total}` },
  purchaseTotalMismatch: { hinglish: (p) => `⚠️ Lines ka jod ${p.sum}, bill total ${p.total}: ek baar dekh lijiye.`, english: (p) => `⚠️ The lines add up to ${p.sum}, the bill says ${p.total}: please check.`, hindi: (p) => `⚠️ लाइनों का जोड़ ${p.sum}, बिल टोटल ${p.total}: एक बार देख लीजिए।` },
  // 2026-12-13: a bill's charges, GST, discount, round-off; the supplier; big cost changes
  billItems: { hinglish: () => "Items", english: () => "Items", hindi: () => "आइटम" },
  billDiscount: { hinglish: () => "Discount", english: () => "Discount", hindi: () => "छूट" },
  billRoundOff: { hinglish: () => "Round off", english: () => "Round off", hindi: () => "राउंड ऑफ" },
  billChargeLine: { hinglish: (p) => `🚚 ${p.label} ${p.amount} → kharcha`, english: (p) => `🚚 ${p.label} ${p.amount} → expense`, hindi: (p) => `🚚 ${p.label} ${p.amount} → खर्चा` },
  billChargeSaved: { hinglish: (p) => `🚚 ${p.label} ${p.amount} kharche mein jud gaya`, english: (p) => `🚚 ${p.label} ${p.amount} added to expenses`, hindi: (p) => `🚚 ${p.label} ${p.amount} खर्चे में जुड़ गया` },
  billGstCredit: { hinglish: (p) => `🧾 GST ${p.tax}: input credit, item ke cost mein nahi joda.`, english: (p) => `🧾 GST ${p.tax}: input credit, not added to the item cost.`, hindi: (p) => `🧾 GST ${p.tax}: इनपुट क्रेडिट, आइटम की कॉस्ट में नहीं जोड़ा।` },
  billGstInCost: { hinglish: (p) => `🧾 GST ${p.tax} item ke cost mein joda (aap GST credit nahi lete).`, english: (p) => `🧾 GST ${p.tax} added to the item cost (you don't claim GST credit).`, hindi: (p) => `🧾 GST ${p.tax} आइटम की कॉस्ट में जोड़ा (आप GST क्रेडिट नहीं लेते)।` },
  gstAsk: {
    hinglish: (p) => `🧾 Is bill mein GST ${p.tax} hai.\nKya aapka business GST registered hai (GST ka input credit lete hain)?\n• Haan: item ka cost GST ke bina\n• Nahi: item ke cost mein GST judega\n(Sirf ek baar poochenge.)`,
    english: (p) => `🧾 This bill has GST of ${p.tax}.\nIs your business GST registered (do you claim GST input credit)?\n• Yes: item cost is the price before GST\n• No: GST is added to the item cost\n(Asked only once.)`,
    hindi: (p) => `🧾 इस बिल में GST ${p.tax} है।\nक्या आपका बिज़नेस GST रजिस्टर्ड है (GST का इनपुट क्रेडिट लेते हैं)?\n• हाँ: आइटम की कॉस्ट GST के बिना\n• नहीं: आइटम की कॉस्ट में GST जुड़ेगा\n(सिर्फ़ एक बार पूछेंगे।)`,
  },
  btnGstYes: { hinglish: () => "Haan, GST registered", english: () => "Yes, GST registered", hindi: () => "हाँ, GST रजिस्टर्ड" },
  btnGstNo: { hinglish: () => "Nahi", english: () => "No", hindi: () => "नहीं" },
  gstSavedYes: { hinglish: () => "👍 Theek hai: GST registered. Aage se item ka cost GST ke bina lagega.", english: () => "👍 Got it: GST registered. From now on item costs are before GST.", hindi: () => "👍 ठीक है: GST रजिस्टर्ड। आगे से आइटम की कॉस्ट GST के बिना लगेगी।" },
  gstSavedNo: { hinglish: () => "👍 Theek hai: GST registered nahi. Aage se GST item ke cost mein judega.", english: () => "👍 Got it: not GST registered. From now on GST is added to item costs.", hindi: () => "👍 ठीक है: GST रजिस्टर्ड नहीं। आगे से GST आइटम की कॉस्ट में जुड़ेगा।" },
  billSupplierAsk: { hinglish: () => "Yeh bill kis supplier ka hai? Naam likh kar bhejiye.", english: () => "Which supplier is this bill from? Please type the name.", hindi: () => "यह बिल किस सप्लायर का है? नाम लिखकर भेजिए।" },
  btnNoSupplier: { hinglish: () => "Naam nahi pata", english: () => "Don't know", hindi: () => "नाम नहीं पता" },
  billNoSupplier: { hinglish: () => "Supplier: (naam nahi)", english: () => "Supplier: (no name)", hindi: () => "सप्लायर: (नाम नहीं)" },
  costBigChange: { hinglish: (p) => `⚠️ (cost ${p.old} → ${p.new}, bahut alag)`, english: (p) => `⚠️ (cost ${p.old} → ${p.new}, very different)`, hindi: (p) => `⚠️ (कॉस्ट ${p.old} → ${p.new}, बहुत अलग)` },
  costKept: { hinglish: (p) => `(cost ${p.old} hi rahega)`, english: (p) => `(cost stays ${p.old})`, hindi: (p) => `(कॉस्ट ${p.old} ही रहेगी)` },
  costBigAsk: { hinglish: () => "Naya cost sahi hai? ✅ Save = naya cost. \"Purana cost rakho\" = cost nahi badlega (stock phir bhi judega).", english: () => "Is the new cost right? ✅ Save = new cost. \"Keep old cost\" = cost stays (stock is still added).", hindi: () => "नई कॉस्ट सही है? ✅ सेव = नई कॉस्ट। \"पुरानी कॉस्ट रखो\" = कॉस्ट नहीं बदलेगी (स्टॉक फिर भी जुड़ेगा)।" },
  btnKeepOldCost: { hinglish: () => "Purana cost rakho", english: () => "Keep old cost", hindi: () => "पुरानी कॉस्ट रखो" },
  // 2026-12-13 (2): lines the bot can't sort, and totals that don't add up: asked, never guessed
  billLineAsk: { hinglish: (p) => `Bill ki line ${p.line}: yeh kya hai?`, english: (p) => `Bill line ${p.line}: what is this?`, hindi: (p) => `बिल की लाइन ${p.line}: यह क्या है?` },
  menuLineKind: { hinglish: () => "Chuniye", english: () => "Choose", hindi: () => "चुनिए" },
  lineItem: { hinglish: () => "📦 Item (stock)", english: () => "📦 Item (stock)", hindi: () => "📦 आइटम (स्टॉक)" },
  lineCharge: { hinglish: () => "🚚 Kharcha", english: () => "🚚 Expense", hindi: () => "🚚 खर्चा" },
  lineTax: { hinglish: () => "🧾 Tax / GST", english: () => "🧾 Tax / GST", hindi: () => "🧾 टैक्स / GST" },
  lineDiscount: { hinglish: () => "🏷️ Discount", english: () => "🏷️ Discount", hindi: () => "🏷️ छूट" },
  lineIgnore: { hinglish: () => "🚫 Ignore karo", english: () => "🚫 Ignore", hindi: () => "🚫 छोड़ दो" },
  billMismatchAsk: {
    hinglish: (p) => `⚠️ Bill ki lines ka jod ${p.sum} aata hai, par bill total ${p.total} likha hai (farak ${p.diff}).\nYeh farak kya hai?`,
    english: (p) => `⚠️ The bill's lines add up to ${p.sum}, but the bill total says ${p.total} (difference ${p.diff}).\nWhat is the difference?`,
    hindi: (p) => `⚠️ बिल की लाइनों का जोड़ ${p.sum} आता है, पर बिल टोटल ${p.total} लिखा है (फ़र्क ${p.diff})।\nयह फ़र्क क्या है?`,
  },
  btnDiffCharge: { hinglish: () => "Farak = kharcha", english: () => "It's an expense", hindi: () => "फ़र्क = खर्चा" },
  btnDiffDiscount: { hinglish: () => "Farak = discount", english: () => "It's a discount", hindi: () => "फ़र्क = छूट" },
  btnSumRight: { hinglish: (p) => `Jod ${p.sum} sahi`, english: (p) => `${p.sum} is right`, hindi: (p) => `जोड़ ${p.sum} सही` },
  billDiffWords: { hinglish: () => "Bill mein farak", english: () => "Bill difference", hindi: () => "बिल में फ़र्क" },
  billDiffLabel: { hinglish: () => "Farak", english: () => "Difference", hindi: () => "फ़र्क" },
  purchaseSkipped: { hinglish: (p) => `Chhod diya: ${p.list}`, english: (p) => `Left out: ${p.list}`, hindi: (p) => `छोड़ दिया: ${p.list}` },
  costChange: { hinglish: (p) => `(cost ${p.old} → ${p.new})`, english: (p) => `(cost ${p.old} → ${p.new})`, hindi: (p) => `(कॉस्ट ${p.old} → ${p.new})` },
  purchaseGuess: { hinglish: (p) => `${p.line}: kya yeh ${p.item} hai?`, english: (p) => `${p.line}: is this ${p.item}?`, hindi: (p) => `${p.line}: क्या यह ${p.item} है?` },
  purchaseUnknown: {
    hinglish: (p) => `${p.line}: "${p.words}" list mein nahi hai.${p.owner ? " Naya item banayein, ya kisi aur item mein daalein?" : " Kisi aur item mein daalein, ya chhod dein?"}`,
    english: (p) => `${p.line}: "${p.words}" is not in the list.${p.owner ? " Create a new item, or put it under another item?" : " Put it under another item, or leave it out?"}`,
    hindi: (p) => `${p.line}: "${p.words}" लिस्ट में नहीं है।${p.owner ? " नया आइटम बनाएँ, या किसी और आइटम में डालें?" : " किसी और आइटम में डालें, या छोड़ दें?"}`,
  },
  purchasePickItem: { hinglish: (p) => `"${p.words}" kis item mein daalna hai?`, english: (p) => `Which item is "${p.words}"?`, hindi: (p) => `"${p.words}" किस आइटम में डालना है?` },
  btnOtherItem: { hinglish: () => "Doosra item", english: () => "Another item", hindi: () => "दूसरा आइटम" },
  btnSkipLine: { hinglish: () => "Chhod do", english: () => "Leave out", hindi: () => "छोड़ दो" },
  btnNewItemShort: { hinglish: () => "➕ Naya item", english: () => "➕ New item", hindi: () => "➕ नया आइटम" },
  purchaseNothing: { hinglish: () => "Bill mein koi item aur quantity samajh nahi aayi. Jaise bhejiye: \"100 bottle aaye 8000 ka bill\" ya bill ki saaf photo.", english: () => "I couldn't read any item and quantity. Send like: \"100 bottle aaye 8000 ka bill\" or a clear photo of the bill.", hindi: () => "बिल में कोई आइटम और मात्रा समझ नहीं आई। ऐसे भेजिए: \"100 bottle aaye 8000 ka bill\" या बिल की साफ़ फोटो।" },
  purchaseSaved: { hinglish: (p) => `✅ Stock add ho gaya!\n${p.list}`, english: (p) => `✅ Stock added!\n${p.list}`, hindi: (p) => `✅ स्टॉक जुड़ गया!\n${p.list}` },
  // ---------- Stage 4: variants ----------
  q_variant: {
    hinglish: (p) => `Kaunsi ${p.item}?`,
    english: (p) => `Which ${p.item}?`,
    hindi: (p) => `कौन सी ${p.item}?`,
  },
  variantGeneral: { hinglish: () => "General / mixed", english: () => "General / mixed", hindi: () => "जनरल / मिक्स" },
  variantOther: { hinglish: () => "Koi aur (naam likhiye)", english: () => "Other (type the name)", hindi: () => "कोई और (नाम लिखिए)" },
  menuVariants: { hinglish: () => "Chuniye", english: () => "Choose", hindi: () => "चुनिए" },
  askVariantName: { hinglish: (p) => `${p.item} ka variant likhiye (jaise: ${p.ex})`, english: (p) => `Type the ${p.item} variant (like: ${p.ex})`, hindi: (p) => `${p.item} का वेरिएंट लिखिए (जैसे: ${p.ex})` },
  variantNotFound: { hinglish: (p) => `"${p.words}" ${p.item} ke variants mein nahi mila. Variants: ${p.names}`, english: (p) => `"${p.words}" is not a ${p.item} variant. Variants: ${p.names}`, hindi: (p) => `"${p.words}" ${p.item} के वेरिएंट में नहीं मिला। वेरिएंट: ${p.names}` },
  setupVariantAsk: { hinglish: (p) => `🧩 ${p.item} ke naye variants:\n${p.list}\n\nSahi hai?`, english: (p) => `🧩 New ${p.item} variants:\n${p.list}\n\nIs that right?`, hindi: (p) => `🧩 ${p.item} के नए वेरिएंट:\n${p.list}\n\nसही है?` },
  setupVariantNext: {
    hinglish: (p) => `Ab in variants ka abhi ka stock aur cost bhejiye (sirf ek baar):\n${p.stock}\n${p.cost}`,
    english: (p) => `Now send these variants' current stock and cost (just once):\n${p.stock}\n${p.cost}`,
    hindi: (p) => `अब इन वेरिएंट का अभी का स्टॉक और कॉस्ट भेजिए (सिर्फ़ एक बार):\n${p.stock}\n${p.cost}`,
  },
  setupAliasAsk: { hinglish: (p) => `🏷 "${p.alias}" = ${p.item}\n\nSahi hai?`, english: (p) => `🏷 "${p.alias}" = ${p.item}\n\nIs that right?`, hindi: (p) => `🏷 "${p.alias}" = ${p.item}\n\nसही है?` },
  setupVariantNeeded: { hinglish: (p) => `${p.item}: kaunsa variant? (${p.names})`, english: (p) => `${p.item}: which variant? (${p.names})`, hindi: (p) => `${p.item}: कौन सा वेरिएंट? (${p.names})` },
  // General's stock when variants get their counts (never double-counted)
  setupGeneralSplit: {
    hinglish: (p) => `${p.item} General mein ${p.old} the. Naye variants mein ${p.moved} daale, General ab ${p.left}. Theek hai?`,
    english: (p) => `${p.item} General had ${p.old}. ${p.moved} went into the new variants, so General is now ${p.left}. OK?`,
    hindi: (p) => `${p.item} जनरल में ${p.old} थे। नए वेरिएंट में ${p.moved} डाले, जनरल अब ${p.left}। ठीक है?`,
  },
  btnGeneralOk: { hinglish: () => "Haan", english: () => "Yes", hindi: () => "हाँ" },
  btnGeneralOther: { hinglish: () => "General mein kitne?", english: () => "Set General", hindi: () => "जनरल में कितने?" },
  askGeneralCount: { hinglish: (p) => `${p.item} General mein kitne rakhne hain? Sirf number likhiye.`, english: (p) => `How many should ${p.item} General keep? Just the number.`, hindi: (p) => `${p.item} जनरल में कितने रखने हैं? सिर्फ़ नंबर लिखिए।` },
  // ---------- Stage 4: owner setup ("stock:", "rate:", "cost:", "naya item:") ----------
  setupStockAsk: { hinglish: (p) => `📦 Stock set karna hai:\n${p.list}\n\nSahi hai?`, english: (p) => `📦 Set stock to:\n${p.list}\n\nIs that right?`, hindi: (p) => `📦 स्टॉक सेट करना है:\n${p.list}\n\nसही है?` },
  setupRateAsk: { hinglish: (p) => `💰 Usual rate:\n${p.list}\n\nSahi hai?`, english: (p) => `💰 Usual rates:\n${p.list}\n\nIs that right?`, hindi: (p) => `💰 आम रेट:\n${p.list}\n\nसही है?` },
  setupCostAsk: { hinglish: (p) => `🔒 Cost price (sirf owner dekhenge):\n${p.list}\n\nSahi hai?`, english: (p) => `🔒 Cost prices (owners only):\n${p.list}\n\nIs that right?`, hindi: (p) => `🔒 कॉस्ट प्राइस (सिर्फ़ मालिक देखेंगे):\n${p.list}\n\nसही है?` },
  setupItemAsk: { hinglish: (p) => `➕ Naya item:\n${p.list}\n\nSahi hai?`, english: (p) => `➕ New item:\n${p.list}\n\nIs that right?`, hindi: (p) => `➕ नया आइटम:\n${p.list}\n\nसही है?` },
  setupDone: { hinglish: (p) => `✅ Ho gaya!\n${p.list}`, english: (p) => `✅ Done!\n${p.list}`, hindi: (p) => `✅ हो गया!\n${p.list}` },
  setupCancelled: { hinglish: () => "Theek hai, kuch nahi badla.", english: () => "OK, nothing was changed.", hindi: () => "ठीक है, कुछ नहीं बदला।" },
  setupProblem: {
    hinglish: (p) => `Yeh samajh nahi aaye:\n${p.lines}\n\nKuch save nahi hua. Items: ${p.names}\nJaise: ${p.ex}`,
    english: (p) => `I couldn't read these:\n${p.lines}\n\nNothing was saved. Items: ${p.names}\nLike: ${p.ex}`,
    hindi: (p) => `यह समझ नहीं आए:\n${p.lines}\n\nकुछ सेव नहीं हुआ। आइटम: ${p.names}\nजैसे: ${p.ex}`,
  },
  setupItemExists: { hinglish: (p) => `"${p.name}" pehle se list mein hai.`, english: (p) => `"${p.name}" is already in the list.`, hindi: (p) => `"${p.name}" पहले से लिस्ट में है।` },
  btnCancel: { hinglish: () => "❌ Cancel", english: () => "❌ Cancel", hindi: () => "❌ कैंसल" },
  // ---------- Stage 4: correcting / deleting a saved sale ----------
  fixPick: { hinglish: () => "Kaunsi saved sale badalni ya hatani hai?", english: () => "Which saved sale should I change or delete?", hindi: () => "कौन सी सेव सेल बदलनी या हटानी है?" },
  fixNone: { hinglish: () => "Badalne ke liye koi saved sale nahi mili.", english: () => "No saved sale found to change.", hindi: () => "बदलने के लिए कोई सेव सेल नहीं मिली।" },
  fixNoneStaff: { hinglish: () => "Aaj ki aapki koi saved sale nahi mili. (Aap sirf aaj ki apni sale badal sakte hain.)", english: () => "No saved sale of yours from today. (You can change only your own sales from today.)", hindi: () => "आज की आपकी कोई सेव सेल नहीं मिली। (आप सिर्फ़ आज की अपनी सेल बदल सकते हैं।)" },
  fixWhat: { hinglish: (p) => `Sale: ${p.line}\nKya karna hai?`, english: (p) => `Sale: ${p.line}\nWhat should I do?`, hindi: (p) => `सेल: ${p.line}\nक्या करना है?` },
  btnFixDelete: { hinglish: () => "🗑 Delete", english: () => "🗑 Delete", hindi: () => "🗑 हटाएँ" },
  btnFixEdit: { hinglish: () => "✏️ Badlo", english: () => "✏️ Change", hindi: () => "✏️ बदलें" },
  btnFixKeep: { hinglish: () => "Rehne do", english: () => "Keep it", hindi: () => "रहने दो" },
  fixDeleted: { hinglish: (p) => `🗑 Sale hata di: ${p.line}${p.stock ? `\n${p.stock}` : ""}`, english: (p) => `🗑 Sale deleted: ${p.line}${p.stock ? `\n${p.stock}` : ""}`, hindi: (p) => `🗑 सेल हटा दी: ${p.line}${p.stock ? `\n${p.stock}` : ""}` },
  fixNeedsOwner: { hinglish: (p) => `Is sale par ${p.amount} payment aa chuka hai, isliye sirf owner ise hata sakte hain.`, english: (p) => `${p.amount} was already received for this sale, so only the owner can delete it.`, hindi: (p) => `इस सेल पर ${p.amount} पेमेंट आ चुका है, इसलिए सिर्फ़ मालिक इसे हटा सकते हैं।` },
  fixOwnerConfirm: { hinglish: (p) => `Is sale par ${p.amount} payment aa chuka hai. Phir bhi hatayein? (Uska due bhi cancel hoga.)`, english: (p) => `${p.amount} was already received for this sale. Delete it anyway? (Its due is cancelled too.)`, hindi: (p) => `इस सेल पर ${p.amount} पेमेंट आ चुका है। फिर भी हटाएँ? (उसका बाकी भी कैंसल होगा।)` },
  btnFixForce: { hinglish: () => "Haan, hatao", english: () => "Yes, delete", hindi: () => "हाँ, हटाओ" },
  fixNotAllowed: { hinglish: () => "Aap sirf aaj ki apni sale badal sakte hain.", english: () => "You can change only your own sales from today.", hindi: () => "आप सिर्फ़ आज की अपनी सेल बदल सकते हैं।" },
  fixEditing: {
    hinglish: (p) => `✏️ Saved sale badal rahe hain (purani: ${p.line}). Badlo dabaiye ya sahi baat likhiye; ✅ Save karne par hi purani hategi.`,
    english: (p) => `✏️ Changing a saved sale (old: ${p.line}). Tap Change or type the correction; the old one is replaced only when you tap ✅ Save.`,
    hindi: (p) => `✏️ सेव सेल बदल रहे हैं (पुरानी: ${p.line})। बदलें दबाइए या सही बात लिखिए; ✅ सेव करने पर ही पुरानी हटेगी।`,
  },
  fixConfirmDelete: {
    hinglish: (p) => `Yeh sale hatani hai?\n${p.line}`,
    english: (p) => `Delete this sale?\n${p.line}`,
    hindi: (p) => `यह सेल हटानी है?\n${p.line}`,
  },
  fixPickMatches: { hinglish: () => "Kaunsi sale? Neeche se chuniye:", english: () => "Which sale? Choose below:", hindi: () => "कौन सी सेल? नीचे से चुनिए:" },
  fixNoMatch: { hinglish: () => "Aisi koi saved sale nahi mili. Yeh haal ki sales hain:", english: () => "No saved sale like that. These are the recent sales:", hindi: () => "ऐसी कोई सेव सेल नहीं मिली। यह हाल की सेल हैं:" },
  stockAnswer: { hinglish: (p) => `📦 Abhi ka stock:\n${p.list}`, english: (p) => `📦 Current stock:\n${p.list}`, hindi: (p) => `📦 अभी का स्टॉक:\n${p.list}` },
  stockNotSetShort: { hinglish: () => "stock set nahi hai", english: () => "stock not set", hindi: () => "स्टॉक सेट नहीं है" },
  stockTotal: { hinglish: () => "kul", english: () => "total", hindi: () => "कुल" },
  setupHint: {
    hinglish: () => 'Setup aise bhejiye:\n• stock: bottle 200\n• cost: bottle 80\n• naya item: pen\n• naam: magic cup = magic mug\n• variant: bottle 200ml, 500ml',
    english: () => 'Send setup like this:\n• stock: bottle 200\n• cost: bottle 80\n• naya item: pen\n• naam: magic cup = magic mug\n• variant: bottle 200ml, 500ml',
    hindi: () => 'सेटअप ऐसे भेजिए:\n• stock: bottle 200\n• cost: bottle 80\n• naya item: pen\n• naam: magic cup = magic mug\n• variant: bottle 200ml, 500ml',
  },
  fixKept: { hinglish: () => "Theek hai, sale waise hi rahegi.", english: () => "OK, the sale stays as it is.", hindi: () => "ठीक है, सेल वैसे ही रहेगी।" },
  fixAlready: { hinglish: () => "Yeh sale pehle hi hat chuki hai ya badal chuki hai.", english: () => "This sale was already deleted or changed.", hindi: () => "यह सेल पहले ही हट चुकी है या बदल चुकी है।" },
  fixReplaced: { hinglish: () => "(Purani sale hata kar nayi save ki.)", english: () => "(The old sale was replaced by this one.)", hindi: () => "(पुरानी सेल हटाकर नई सेव की।)" },
  changedLine: { hinglish: (p) => `✏️ Update: ${p.line}`, english: (p) => `✏️ Update: ${p.line}`, hindi: (p) => `✏️ अपडेट: ${p.line}` },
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
  previousPick: {
    hinglish: (p) => `${p.n} entries save nahi hui thin. Kaunsi save karni hai?`,
    english: (p) => `${p.n} entries were not saved. Which one should I save?`,
    hindi: (p) => `${p.n} एंट्री सेव नहीं हुई थीं। कौन सी सेव करनी है?`,
  },
  previousAll: { hinglish: () => "Sab save karo", english: () => "Save all", hindi: () => "सब सेव करो" },
  // Several finished entries put aside: ONE prompt listing all of them
  previousManyAsk: {
    hinglish: (p) => `${p.n} pichli entries save nahi hui hain:\n${p.list}\nSab save karein?`,
    english: (p) => `${p.n} earlier entries are not saved:\n${p.list}\nSave them all?`,
    hindi: (p) => `${p.n} पिछली एंट्री सेव नहीं हुई हैं:\n${p.list}\nसब सेव करें?`,
  },
  btnPickPrevious: { hinglish: () => "Dekho / chuniye", english: () => "See / choose", hindi: () => "देखें / चुनें" },
  menuPick: { hinglish: () => "Chuniye", english: () => "Choose", hindi: () => "चुनिए" },
  q_item_unknown: {
    hinglish: (p) => `"${p.words}" list mein nahi hai. Inme se kaunsa tha?\n${p.hint}`,
    english: (p) => `"${p.words}" is not in the list. Which of these was it?\n${p.hint}`,
    hindi: (p) => `"${p.words}" लिस्ट में नहीं है। इनमें से कौन सा था?\n${p.hint}`,
  },
  hintOwnerNewItem: {
    hinglish: () => "(Naya item ho to neeche \"➕ Naya\" chuniye.)",
    english: () => "(A new item? Choose \"➕ New\" below.)",
    hindi: () => "(नया आइटम हो तो नीचे \"➕ नया\" चुनिए।)",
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
  q_payment_all: {
    hinglish: (p) => `${p.n === 2 ? "Dono" : `Sabhi ${p.n}`} sales ka payment? (Kul ${p.total})`,
    english: (p) => `Payment for ${p.n === 2 ? "both" : `all ${p.n}`} sales? (Total ${p.total})`,
    hindi: (p) => `${p.n === 2 ? "दोनों" : `सभी ${p.n}`} सेल का पेमेंट? (कुल ${p.total})`,
  },
  btnAllPaid: { hinglish: () => "Sab poora mila", english: () => "All fully paid", hindi: () => "सब पूरा मिला" },
  btnEachSeparately: { hinglish: () => "Har sale ka alag", english: () => "Each separately", hindi: () => "हर सेल का अलग" },
  fbPaymentAll: { hinglish: () => '("sab poora" ya har sale ka likhiye)', english: () => '(Type "all full", or each sale\'s payment)', hindi: () => '("सब पूरा" या हर सेल का लिखिए)' },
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
    // p.total = 1: the quantity is known but no total/rate yet -> the options are total, rate or payment
    hinglish: (p) => `${p.line}\nAapne ${p.n} bhi ${p.voice ? "bola" : "likha"} tha. ${p.n} kya hai: ${p.total ? "total" : "quantity"}, rate, payment, ya galti se ${p.voice ? "bola" : "likha"}?`,
    english: (p) => `${p.line}\nYou also ${p.voice ? "said" : "wrote"} ${p.n}. What is ${p.n}: ${p.total ? "the total" : "quantity"}, rate, payment, or a mistake?`,
    hindi: (p) => `${p.line}\nआपने ${p.n} भी ${p.voice ? "बोला" : "लिखा"} था। ${p.n} क्या है: ${p.total ? "टोटल" : "पीस"}, रेट, पेमेंट, या गलती से ${p.voice ? "बोला" : "लिखा"}?`,
  },
  q_unused_number: {
    hinglish: (p) => `Aapne ${p.n} bhi ${p.voice ? "bola" : "likha"} tha. Yeh kis sale ka hai? Neeche "Chuniye" dabaiye.`,
    english: (p) => `You also ${p.voice ? "said" : "wrote"} ${p.n}. Which sale is it for? Tap "Choose" below.`,
    hindi: (p) => `आपने ${p.n} भी ${p.voice ? "बोला" : "लिखा"} था। यह किस सेल का है? नीचे "चुनिए" दबाइए।`,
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
  // A bill / invoice (photo or PDF): only a short summary, never the whole bill (no phone, e-mail, GSTIN)
  // p.head: "Yash Enterprises · Bill no. YE/29 · 16-Apr-26"; p.lines: "• 100 PCS T-SHIRTS @ 115"; p.more: lines not shown
  readBillSummary: {
    hinglish: (p) => `📷 Maine padha (bill):\n${p.head}${p.lines ? `\n${p.lines}` : ""}${p.more ? `\n…aur ${p.more} line` : ""}`,
    english: (p) => `📷 I read (bill):\n${p.head}${p.lines ? `\n${p.lines}` : ""}${p.more ? `\n…and ${p.more} more line${p.more === 1 ? "" : "s"}` : ""}`,
    hindi: (p) => `📷 मैंने पढ़ा (बिल):\n${p.head}${p.lines ? `\n${p.lines}` : ""}${p.more ? `\n…और ${p.more} लाइन` : ""}`,
  },
  billNo: { hinglish: (p) => `Bill no. ${p.no}`, english: (p) => `Bill no. ${p.no}`, hindi: (p) => `बिल नं. ${p.no}` },
  billUnknownSeller: { hinglish: () => "Bill", english: () => "Bill", hindi: () => "बिल" },
  // A document that is not a PDF or a picture (Word, Excel, ...)
  docUnsupported: {
    hinglish: () => "📄 Yeh file nahi padh sakta 🙏 Bill ki PDF ya photo bhejiye.",
    english: () => "📄 I can't read this kind of file 🙏 Please send the bill as a PDF or a photo.",
    hindi: () => "📄 यह फ़ाइल नहीं पढ़ सकता 🙏 बिल की PDF या फोटो भेजिए।",
  },
  docTooBig: {
    hinglish: () => "📄 Yeh PDF bahut badi hai 🙏 Bill ki photo bhejiye.",
    english: () => "📄 This PDF is too big 🙏 Please send a photo of the bill.",
    hindi: () => "📄 यह PDF बहुत बड़ी है 🙏 बिल की फोटो भेजिए।",
  },
  // "cancel" / "rehne do" / "chhodo" while an entry waits
  cancelDone: {
    hinglish: () => "Theek hai, entry cancel kar di.",
    english: () => "OK, entry cancelled.",
    hindi: () => "ठीक है, एंट्री कैंसल कर दी।",
  },
  // "naya item jodo" with no name
  newItemAsk: {
    hinglish: () => "Kaunsa item jodna hai? Likhiye: naya item: naam",
    english: () => "Which item do you want to add? Type: new item: name",
    hindi: () => "कौन सा आइटम जोड़ना है? लिखिए: naya item: नाम",
  },
  // Item + quantity with no verb ("Dtf 15pc"): what is it?
  typeAsk: {
    hinglish: () => "Yeh kya hai?",
    english: () => "What is this?",
    hindi: () => "यह क्या है?",
  },
  btnTypeStock: { hinglish: () => "📦 Stock aaya", english: () => "📦 Stock in", hindi: () => "📦 स्टॉक आया" },
  btnTypeSale: { hinglish: () => "🛒 Sale", english: () => "🛒 Sale", hindi: () => "🛒 सेल" },
  btnTypeExpense: { hinglish: () => "💸 Kharcha", english: () => "💸 Expense", hindi: () => "💸 खर्चा" },
  // The words put in front of the message once the type is chosen (so it is read as that type)
  typeWordStock: { hinglish: () => "Maal aaya:", english: () => "Stock received:", hindi: () => "माल आया:" },
  typeWordSale: { hinglish: () => "Sale:", english: () => "Sale:", hindi: () => "सेल:" },
  typeWordExpense: { hinglish: () => "Kharcha:", english: () => "Expense:", hindi: () => "खर्चा:" },
  btnIgnoreNumber: { hinglish: () => "Galti se likha", english: () => "Typed by mistake", hindi: () => "गलती से लिखा" },
  btnIgnoreNumberSaid: { hinglish: () => "Galti se bola", english: () => "Said by mistake", hindi: () => "गलती से बोला" },
  photoUnclear: {
    hinglish: () => "📷 Photo mein koi entry padhi nahi ja saki 🙏 Saaf photo bhejiye (poora page, achhi roshni mein), ya likh kar bhejiye.",
    english: () => "📷 I couldn't read any entry in the photo 🙏 Please send a clear photo (whole page, good light), or type it.",
    hindi: () => "📷 फोटो में कोई एंट्री पढ़ी नहीं जा सकी 🙏 साफ़ फोटो भेजिए (पूरा पेज, अच्छी रोशनी में), या लिखकर भेजिए।",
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
    hinglish: () => 'Theek hai, ab baat Hinglish mein hogi 👍\n(Bhasha badalni ho to "language" likhiye.)',
    english: () => 'OK, I will reply in English 👍\n(To change the language, type "language".)',
    hindi: () => 'ठीक है, अब बात हिंदी में होगी 👍\n(भाषा बदलनी हो तो "भाषा" लिखिए।)',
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
  fbWhichSale: {
    hinglish: (p) => `(sale ka number likhiye, jaise "sale 1 quantity ${p.n}")`,
    english: (p) => `(type the sale number, like "sale 1 quantity ${p.n}")`,
    hindi: (p) => `(सेल का नंबर लिखिए, जैसे "सेल 1 पीस ${p.n}")`,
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
  btnTotal: { hinglish: (p) => `Total ${p.amount}`, english: (p) => `Total ${p.amount}`, hindi: (p) => `टोटल ${p.amount}` },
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
  order: { hinglish: "Poora order", english: "Whole order", hindi: "पूरा ऑर्डर" },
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
  // A value not known yet is left out (never "?"): the bot asks for it next
  let line = [s.quantity, s.item_name].filter((x) => x != null && x !== "").join(" ");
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
// warnings (Stage 4): stock / unusual price / loss lines shown before the Save instruction
// Several sales: the whole order in one line ("🧾 Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki (30 Dec)")
function orderLine(lang: Lang, sales: Sale[]): string {
  if (sales.some((s) => s.total == null || s.amount_paid == null)) return "";
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const total = r2(sales.reduce((a, s) => a + s.total!, 0));
  const paid = r2(sales.reduce((a, s) => a + s.amount_paid!, 0));
  const due = r2(total - paid);
  let money = `${rupees(total)} ${W.total[lang]}`;
  if (due > 0) {
    const dates = [...new Set(sales.filter((s) => (s.balance_due ?? 0) > 0 && s.due_date).map((s) => s.due_date!))];
    const when = dates.length === 1 ? ` (${shortDate(lang, dates[0])})` : "";
    money += `, ${paid === 0 ? W.nothingPaid[lang] : `${rupees(paid)} ${W.got[lang]}`}, ${rupees(due)} ${W.due[lang]}${when}`;
  } else money += `, ${W.fullyPaid[lang]} ✅`;
  return `\n\n🧾 ${W.order[lang]}: ${money}`;
}

export function confirmationText(lang: Lang, sales: Sale[], footer: Localized, warnings: Localized[] = []): Localized {
  const warn = warnings.length ? `\n\n${warnings.join("\n")}` : "";
  if (sales.length === 1) return `${W.sale[lang]}: ${saleLine(lang, sales[0])}${warn}\n\n${footer}` as Localized;
  const list = sales.map((s, i) => `${i + 1}. ${saleLine(lang, s)}`).join("\n\n");
  return `${sales.length} ${W.sales[lang]}:\n\n${list}${orderLine(lang, sales)}${warn}\n\n${footer}` as Localized;
}
