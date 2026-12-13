// =====================================================================
// conversation.ts: the back-and-forth for an entry before it is saved.
//
//   new message -> Gemini extracts -> code checks -> ask ONE question (with
//   buttons/list where possible) or show the confirmation with
//   [✅ Save] [✏️ Badlo] -> user taps or types -> repeat until saved.
//
// The waiting entry lives in pending_entries (status "awaiting"). Every change
// creates a NEW row and marks the old one "edited", so the full history is
// kept for audit. Each button carries the row id, so a tap on an old
// button is detected and refused instead of changing the wrong entry.
//
// Language: every text comes from messages.ts in the user's language
// (users.language). Questions are stored as message key + values and turned
// into text only when shown, so a waiting entry can be re-shown after a
// language change.
//
// "✅ Save" only marks the entry "confirmed"; writing the actual sale and
// reducing stock is Stage 4.
// =====================================================================

import { expandDozens } from "./numbers.ts";
import { askEntryType, asksNewItemOnly, cancelWords, type EntryKind, looksLikeItemList } from "./entrytype.ts";
import { applyPacks, packSetting, savePackSize, setPackByOwner, unitLabel } from "./packs.ts";
import { createDashboardToken, forBusiness } from "./tenant.ts";
import { handlePurchaseChoice, handleSupplierReply, startPurchase } from "./purchase.ts";
import { logSignal } from "./learning.ts";
import { duesList, handlePaymentAmount, handlePaymentChoice, startPayment } from "./payments.ts";
import { handleExpenseChoice, startExpense } from "./expenses.ts";
import { reportText } from "./report.ts";
import { deliverWaiting, ledgerRequest, sendLedger } from "./ledger.ts";
import { founderBusinesses, founderPilot } from "./founder.ts";
import { asksReset, handleResetChoice, handleResetReply, startReset } from "./reset.ts";
import { answer as answerQuestion, handleInsightChoice, INSIGHTS_RE, mapQuestion, maybeNudge, sendInsights } from "./insights.ts";
import {
  addItem, applySource, askDeleteSale, couldBe, customerKey, findSales, freeCustomerName, isSourceSetting, nameClashes, setCustomerSource, titleCase, handleFixChoice, listSales, stockAnswer, handleGeneralCount, handleSetup, handleSetupChoice, isSetupMessage, loadCustomers, matchCustomer,
  saleForEdit, saleWarnings, saveEntry, type Warning,
} from "./records.ts";
import { type Choice, downloadMedia, sendButtons, sendList, sendText } from "./whatsapp.ts";
import {
  type BillInfo, type BizInfo, checkSale, rememberPhotoBill, hasCorrectionWords, correctEntries, type Extraction, type Intent, itemForWords, matchVariant, type Target, type Variant, dropTakenBack, extractEntries, guardCorrection, isNumberUsed, keepStatedNumbers,
  audioLooksEmpty, type BillRead, hideContacts, mentionsProductAndQuantity, numberGroups, numbersIn, readPhoto, readSpokenNumbers, takenBackNumbers, transcribeAudio, unusedNumbers,
  type Item, type QuestionKind, type RawEntry, type Sale,
} from "./extract.ts";
import { aiUsage, GEMINI_STRONG_MODEL, GeminiBusyError, GeminiLimitError } from "./gemini.ts";
import { wordsToDigits } from "./numbers.ts";
import {
  cat, confirmationText, data, type Lang, LANGS, lines, type Localized, type MsgKey, paras, rupees,
  saleLine, shortDate, shortLine, t,
} from "./messages.ts";

export type User = {
  id: number; business_id: number; name: string; role: string;
  default_channel?: string | null;  // owner_direct | staff_direct | walk_in (set per user)
  biz?: BizInfo;                     // the user's business: name + what it sells (AI instructions)
  language?: Lang; language_chosen?: boolean;
  // deno-lint-ignore no-explicit-any
  held_message?: any; // first message, kept while the user picks a language
  pack_ask?: { text: string; wa_id: string; item_id: number; unit: string } | null; // waiting for "1 peti mein kitne?"
  welcome_pending?: boolean; // signed up on the website: welcome + quick start on the first message
  is_founder?: boolean;      // the founder: "businesses" / "pilot report"
  reset_ask?: string | null; // "RESET <business name>" awaited until this time (reset.ts)
};

// A question: which message asks it (key) and its values (params).
// Raised either by checkSale or by the conversation itself (a "conflict"),
// when an answer would otherwise silently change or contradict something.
interface Conflict {
  index: number; kind: QuestionKind; key: MsgKey; params: Record<string, string | number>;
  old_rate?: number; old_total?: number; // rate_after_qty: values shown before the quantity changed
  value?: number;                        // number_which: the typed number we're asking about
  option_ids?: number[];                 // item: the products offered as buttons/list
  match_name?: string;                   // customer_same: the existing customer it looks like; customer_name: the default new name
  match_names?: string[];                // customer_pick: the existing customers it could be
}

// What we keep in pending_entries.extracted_json
interface PendingState {
  entries: RawEntry[];          // the sale(s), only values the user actually stated
  sales: Sale[];                // after our code checks (what the user was shown)
  question: Conflict | null;
  // What the bot is waiting for: a question kind, "payment_amount" (after
  // "Kuch baaki hai"), "edit" / "edit_*" (after "Badlo"), "number_which", or "confirm".
  asked: { kind: string; index: number; value?: number };
  editing?: boolean;            // true after "Badlo": the next change shows "Badla: ..." first
  // HARD RULE memory: numbers the user said/typed that are not used yet. Each is asked about
  // (after a missing product/quantity) until it is used, or taken back ("galti se bola").
  // voice: it was spoken, so the question says "bola" instead of "likha".
  open_numbers?: OpenNumber[];
  shown: string;                // last text shown to the user (context for Gemini)
  original_text: string;
  replies: string[];            // the user's later typed replies, in order
  source_message_ids: string[]; // WhatsApp ids of every message that built this entry
  previous_id: number | null;   // the row this one replaced
  // Kept aside (a new sale arrived while this entry waited): see parkIfWaiting
  parked_at?: string;           // when it was put aside (status is then "expired")
  parked_complete?: boolean;    // it was finished (only waiting for Save): it can be saved later
  parked_cancelled?: boolean;   // the user said "Cancel" to saving it
  warnings?: Warning[];         // Stage 4: low stock / unusual rate / loss lines on the confirmation
  replaces_sale_id?: number | null; // Stage 4: this entry corrects a saved sale (replaced on Save)
  payment_each?: boolean;        // several sales: the payment is asked sale by sale (not "Dono ka payment?")
  voided?: string;              // "before_stage4": an old test entry, never saved
  parked_ask?: number;          // on the NEW entry: the bot just asked "Pichli entry save karein?" about this row (-1 = about all of them)
}
interface OpenNumber { n: number; voice: boolean }
interface PendingRow { id: number; extracted_json: PendingState; created_at: string }

// Which channel a sale belongs to: set per user (users.default_channel); if missing, from the role
const ROLE_CHANNEL: Record<string, string> = {
  owner: "owner_direct",
  sales_stock: "staff_direct",
  accounts: "walk_in",
};
const channelOf = (u: User) => u.default_channel ?? ROLE_CHANNEL[u.role] ?? "owner_direct";

// Every database query goes through the user's business (see tenant.ts)
const db = (u: User) => forBusiness(u.business_id);
const bizOf = (u: User): BizInfo => u.biz ?? { name: "the business", description: null };

// Entry types that come in later stages (their label in messages.ts), and owner-only types
const LATER_STAGE: Record<string, MsgKey> = {
  stock_received: "label_stock_received",
  expense: "label_expense",
  payment_received: "label_payment_received",
  stock_correction: "label_stock_correction",
  question: "label_question",
  setup: "label_setup",
};
const OWNER_ONLY = ["stock_correction", "question", "setup"];

// Typed backups for the buttons (any language)
const YES = new Set(["1", "haan", "han", "ha", "haa", "haan ji", "haanji", "ji", "ji haan", "yes", "y", "ok", "okay", "okk",
  "save", "sahi", "sahi hai", "theek", "thik", "theek hai", "thik hai", "done", "confirm", "✅", "👍",
  "हाँ", "हां", "हा", "जी", "जी हाँ", "ठीक", "ठीक है", "सही", "सही है", "सेव"]);
const NO = new Set(["2", "nahi", "nahin", "nai", "na", "no", "n", "badlo", "badal do", "badalna", "edit", "change", "galat",
  "नहीं", "नही", "ना", "बदलो", "बदलें", "बदलना", "गलत", "✏️"]);

// Typed words that open the language choice, and language names
const LANG_WORDS = new Set(["language", "lang", "bhasha", "bhaasha", "भाषा"]);
const LANG_NAMES: Record<string, Lang> = {
  english: "english", angrezi: "english", "अंग्रेज़ी": "english", "अंग्रेजी": "english",
  hinglish: "hinglish",
  hindi: "hindi", "हिंदी": "hindi", "हिन्दी": "hindi",
};

// Questions where a plain number is the answer (handled in code, no AI)
const NUMBER_ANSWERS = ["quantity", "total_mismatch", "payment", "payment_amount", "overpaid", "balance_mismatch"];

// The Badlo menu (no numbered-looking examples, so "4" can't be mistaken for option 4)
const EDIT_FIELDS: { key: string; title: MsgKey; words: string[] }[] = [
  { key: "product", title: "fieldProduct", words: ["product", "item", "saman", "maal", "प्रोडक्ट", "आइटम"] },
  { key: "quantity", title: "fieldQuantity", words: ["quantity", "qty", "kitne", "piece", "pcs", "मात्रा", "कितने", "पीस"] },
  { key: "rate", title: "fieldRate", words: ["rate", "price", "daam", "दाम", "रेट"] },
  { key: "customer", title: "fieldCustomer", words: ["customer", "naam", "grahak", "कस्टमर", "नाम"] },
  { key: "payment", title: "fieldPayment", words: ["payment", "paisa", "paise", "पेमेंट"] },
  { key: "cancel", title: "fieldCancel", words: ["cancel", "cancel karo", "hatao", "रद्द", "कैंसल", "कैंसल करें"] },
];

// Entries from before real saving started (Stage 4 went live) were tests: never saved as sales.
// (They were also cancelled in the database on 28 Nov; this rule refuses anything that was missed.)
export const STAGE4_LIVE_AT = "2026-11-28T09:19:03Z";
const isOldTestEntry = (r: { created_at?: string; extracted_json?: { voided?: string } }) =>
  !!r.extracted_json?.voided || (!!r.created_at && Date.parse(r.created_at) < Date.parse(STAGE4_LIVE_AT));

const langOf = (u: User): Lang => (u.language && LANGS.includes(u.language) ? u.language : "hinglish");

// The reply when a Gemini call fails: busy (try in 1-2 min), limit/credits finished
// (clear safety-net message, plus a hint for the owner), or anything else (sorry)
function aiFailureText(user: User, err: unknown): Localized {
  const lang = langOf(user);
  if (err instanceof GeminiLimitError) {
    console.error(`AI LIMIT (${err.reason}): ${err.message}`);
    return user.role === "owner"
      ? lines(t(lang, "aiLimit"), t(lang, "aiLimitOwnerHint", { reason: err.reason }))
      : t(lang, "aiLimit");
  }
  return t(lang, err instanceof GeminiBusyError ? "busy" : "sorry");
}

// ---------------------------------------------------------------------
// Entry point: a message from a registered user (already logged).
// ---------------------------------------------------------------------
// One message per user at a time: a second message (e.g. a tap and a typed number sent
// together) waits until the first is fully handled, so each step gets ONE consistent reply.
// deno-lint-ignore no-explicit-any
export async function handleUserMessage(user: User, from: string, msg: any): Promise<unknown> {
  const token = await lockUser(user);
  try {
    // Every AI call while handling this message is counted for this business (ai_usage)
    // deno-lint-ignore no-explicit-any
    const log = async (model: string, u: any, key?: string) => await db(user).rpc("log_ai_usage", {
      p_model: model, p_input: u?.promptTokenCount ?? 0, p_output: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0), p_key: key ?? "paid",
    });
    return await aiUsage.run(log, () => handleMessageNow(user, from, msg));
  } finally {
    if (token) await db(user).from("users").update({ busy_until: "1970-01-01T00:00:00.000Z" }).eq("id", user.id).eq("busy_until", token);
  }
}

// Mark the user busy (up to 60 s). Waits while another message of theirs is being handled
// (max 45 s, then goes ahead anyway so a message is never stuck). Returns the lock token.
async function lockUser(user: User): Promise<string | null> {
  const giveUp = Date.now() + 45_000;
  while (true) {
    const now = new Date();
    const token = new Date(now.getTime() + 60_000).toISOString();
    const { data, error } = await db(user).from("users").update({ busy_until: token })
      .eq("id", user.id).lt("busy_until", now.toISOString()).select("id");
    if (error) { console.error("Could not lock user:", error); return null; }
    if (data?.length) return token;
    if (Date.now() > giveUp) { console.log("User still busy after 45 s: going ahead"); return null; }
    await new Promise((r) => setTimeout(r, 400));
  }
}

// deno-lint-ignore no-explicit-any
async function handleMessageNow(user: User, from: string, msg: any): Promise<unknown> {
  // "📦 1 peti mein kitne Bottle?" answered: remember it for the item, then handle the waiting message
  if (user.pack_ask && msg.type !== "interactive") {
    const ask = user.pack_ask;
    await db(user).from("users").update({ pack_ask: null }).eq("id", user.id);
    user = { ...user, pack_ask: null };
    const n = msg.type === "text" ? parseNumber(String(msg.text?.body ?? "").trim()) : null;
    if (n != null && Number.isInteger(n) && n > 0 && n <= 10000 && await savePackSize(user, ask.item_id, ask.unit, n)) {
      const lang0 = langOf(user);
      const item = (await loadItems(user) ?? []).find((i) => i.id === ask.item_id);
      await sendText(from, t(lang0, "packSet", { item: data(item?.name ?? ""), unit: data(unitLabel(lang0, ask.unit)), n }), user);
      return await handleMessageNow(user, from, { id: ask.wa_id, type: "text", text: { body: ask.text } });
    }
    // Not a number: asked once only; this message is handled normally
  }
  const lang = langOf(user);
  // An owner message that couldn't be sent earlier (WhatsApp's 24-hour rule) goes out now, with this reply
  if (user.role === "owner" && user.language_chosen) await deliverWaiting(user, from);
  const tapped = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
  // "1 dozen" / "1 दर्जन" = 12 (the original message stays in messages_log)
  const text: string = expandDozens((msg.text?.body ?? "").trim());
  const word = normalize(text);

  // Language buttons work at any time
  if (msg.type === "interactive" && String(tapped?.id ?? "").startsWith("lang:")) {
    return await chooseLanguage(user, from, String(tapped.id).slice(5));
  }
  // First contact: ask the language first; keep the message and handle it after the choice
  if (!user.language_chosen) {
    if (msg.type === "text" && LANG_NAMES[word]) return await chooseLanguage(user, from, LANG_NAMES[word]);
    // Signed up on the website: a welcome with the business name first (only on the first message)
    if (user.welcome_pending && !user.held_message) await sendText(from, t(lang, "welcomeNew", { name: data(user.name), biz: data(bizOf(user).name) }), user);
    if (["text", "audio", "image", "document"].includes(msg.type)) {
      await db(user).from("users").update({ held_message: msg }).eq("id", user.id);
    }
    return await askLanguage(user, from);
  }
  // Waiting for "RESET <business name>" (owner reset, step 2): only that text deletes, anything else cancels
  if (await handleResetReply(user, lang, from, msg)) return;
  // "language" typed at any time
  if (msg.type === "text" && LANG_WORDS.has(word)) return await askLanguage(user, from);

  const pending = await getAwaiting(user);

  // Button tap or list choice
  if (msg.type === "interactive") {
    if (tapped?.id) return await handleChoice(user, from, String(tapped.id), pending);
    return await sendText(from, t(lang, "notUnderstood", { ex: t(lang, "example") }), user);
  }

  // Voice note: write down exactly what was said, show it, then handle it like typed text
  if (msg.type === "audio") {
    const heardRaw = await transcribeVoice(user, from, msg);
    if (!heardRaw) return;
    const heard = await withPacks(user, from, expandDozens(heardRaw), msg.id);
    if (heard == null) return;
    const cancelV = cancelWords(heard);
    if (cancelV && !(pending?.extracted_json.parked_ask != null && !cancelV.all) && await cancelWaiting(user, cancelV.all, pending)) {
      return await sendText(from, t(lang, "cancelDone"), user);
    }
    if (asksToSavePrevious(heard) && !mentionsProductAndQuantity(heard, await loadItems(user) ?? [])) {
      return await savePreviousByText(user, from, pending);
    }
    if (pending) return await handleReplyText(user, from, heard, msg.id, pending, true);
    return await startNewEntry(user, from, heard, msg.id, "", null, true);
  }

  // A document: a PDF (supplier bills are often forwarded as PDF) or a picture sent as a file is read
  // exactly like a photo; any other file gets a short "send a PDF or photo"
  if (msg.type === "document" && !readableDocument(msg)) return await sendText(from, t(lang, "docUnsupported"), user);
  // Photo or PDF (register page, bill, note): copy the writing exactly, show it, then handle it like typed text
  if (msg.type === "image" || msg.type === "document") {
    const readRaw = await readPhotoMessage(user, from, msg);
    if (!readRaw) return;
    const read = await withPacks(user, from, expandDozens(readRaw), msg.id);
    if (read == null) return;
    if (pending) return await handleReplyText(user, from, read, msg.id, pending);
    return await startNewEntry(user, from, read, msg.id, "");
  }

  // Videos, stickers...: not understood (yet)
  if (msg.type !== "text" || !text) {
    return await sendText(from, t(lang, "mediaOther", { ex: t(lang, "example") }), user);
  }

  // "cancel" / "cancel kro sab" / "rehne do" / "chhodo" while an entry waits: cancel it (with "sab", every
  // waiting and set-aside entry). Saved sales are searched only when nothing is waiting. (Right after
  // "Pichli entry save karein?" a plain "cancel" answers that question: handled in handleReplyText.)
  const cancel = cancelWords(text);
  if (cancel && !(pending?.extracted_json.parked_ask != null && !cancel.all) && await cancelWaiting(user, cancel.all, pending)) {
    return await sendText(from, t(lang, "cancelDone"), user);
  }
  // "galti ho gayi" / "galat entry": noted for the learning report (the message is handled as usual)
  if (GALTI_RE.test(text)) await logSignal(user, "correction", { message_id: msg.id, original: text, pending_entry_id: pending?.id ?? null });
  // "Yeh bill kis supplier ka hai?" answered by typing the name
  if (await handleSupplierReply(user, lang, from, text, () => loadItems(user))) return;
  // "Naya item jodo" (no name yet): say how to add one
  if (asksNewItemOnly(text)) return await sendText(from, t(lang, user.role === "owner" ? "newItemAsk" : "ownerOnly"), user);

  // "reset sab" / "reset everything" (owner): delete all the business's data, after a warning + typed confirmation
  if (asksReset(text)) return await startReset(user, lang, from);
  // "help" / "madad": what the bot can do, with one example each (owner / staff lists)
  if (/^(help|madad|madat|मदद|हेल्प|commands|kya kya kar sakte ho|kya kar sakte ho)$/iu.test(word)) {
    return await sendText(from, t(lang, user.role === "owner" ? "helpOwner" : "helpStaff"), user);
  }
  // Founder only: every business, and the pilot report
  if (user.is_founder && /^(businesses|business list|all businesses|businesses list)$/iu.test(word)) return await sendText(from, await founderBusinesses(lang), user);
  if (user.is_founder && /^(pilot report|pilot|pilot status)$/iu.test(word)) return await sendText(from, await founderPilot(lang), user);
  // "insights" / "sawaal": the list of suggested questions (answered at once)
  if (INSIGHTS_RE.test(word)) return await sendInsights(user, lang, from);
  // "Shivam bhaiya ka hisaab" / "Shivam ka khata": that customer's full history (owners only)
  const ledgerName = ledgerRequest(text);
  if (ledgerName) return await sendLedger(user, lang, from, ledgerName);
  // "Shivam ka source IndiaMART" (owner): where that customer came from
  if (isSourceSetting(text)) return await setCustomerSource(user, lang, from, text);

  // "dashboard": a one-time login link for the owner's web dashboard (15 minutes, one use)
  if (/^(dashboard|dashbord|dashboard link|dashboard bhejo|dashboard kholo|डैशबोर्ड)$/iu.test(word)) {
    return await sendDashboardLink(user, from);
  }

  // "pichli save kar do": save the entry that was put aside when a new sale came in
  if (asksToSavePrevious(text) && !mentionsProductAndQuantity(text, await loadItems(user) ?? [])) {
    return await savePreviousByText(user, from, pending);
  }

  // "General mein kitne?" (owner, after giving new variants their counts): the typed number
  if (user.role === "owner" && parseNumber(text) != null && await handleGeneralCount(user, lang, from, parseNumber(text)!)) return;
  // "Sharma ji ne kitne diye?" answered with a number
  if (parseNumber(text) != null && await handlePaymentAmount(user, lang, from, parseNumber(text)!)) return;

  // Owner setup: "stock: ...", "cost: ...", "naya item: ...", "naam: ...", "variant: ..." ("rate 250" during an
  // edit is a correction, not setup)
  const correctionOnly = !!pending && /^\s*(rates?|cost)\s*[:\-]\s*[₹\d,.\s]+$/iu.test(text);
  if (isSetupMessage(text) && !correctionOnly) return await handleSetup(user, lang, from, text, await loadItems(user) ?? [], msg.id);

  // Owner: "bottle 1 peti = 24"
  const packSet = packSetting(text);
  if (packSet) return await setPackByOwner(user, lang, from, packSet, await loadItems(user) ?? []);

  // (Deleting / correcting a SAVED sale is understood from the message itself: see the intents
  // in startNewEntry. No fixed phrases.)

  // "Dtf 15pc / Sublimation paper 2pc": items + quantities, no word for what happened. Never guess the
  // type: ask "Yeh kya hai?" [📦 Stock aaya] [🛒 Sale] [💸 Kharcha] (a waiting entry stays waiting)
  if (looksLikeItemList(text)) return await askEntryType(user, lang, from, msg.id, text);

  const packed = await withPacks(user, from, text, msg.id);
  if (packed == null) return;
  if (pending) return await handleReplyText(user, from, packed, msg.id, pending);
  return await startNewEntry(user, from, packed, msg.id, "");
}

// Cancel the newest waiting entry (any kind: sale, stock, expense, payment); all: every waiting entry
// and every entry set aside. Returns how many were cancelled (0: nothing was waiting).
const GALTI_RE = /\b(galti|galati|galat|mistake|wrong)\b|गलती|गलत/iu;

async function cancelWaiting(user: User, all: boolean, pending: PendingRow | null): Promise<number> {
  const { data: rows } = await db(user).from("pending_entries").select("id")
    .eq("user_id", user.id).eq("status", "awaiting").order("id", { ascending: false });
  const ids = ((rows ?? []) as { id: number }[]).map((r) => r.id);
  // The waiting sale the user is answering comes first
  if (pending && ids.includes(pending.id)) ids.sort((a, b) => (a === pending.id ? -1 : b === pending.id ? 1 : b - a));
  let n = 0;
  for (const id of all ? ids : ids.slice(0, 1)) if (await cancelIfWaiting(user, id)) n++;
  if (all) {
    const { data: parked } = await db(user).from("pending_entries").select("id, extracted_json, created_at")
      .eq("user_id", user.id).eq("status", "expired");
    for (const r of parkedWaiting((parked ?? []) as PendingRow[])) {
      await db(user).from("pending_entries").update({ extracted_json: { ...r.extracted_json, parked_cancelled: true } }).eq("id", r.id);
      n++;
    }
  }
  console.log(`Cancel words: ${n} waiting entr${n === 1 ? "y" : "ies"} cancelled${all ? " (all)" : ""}`);
  if (n > 0) await logSignal(user, "cancel", { pending_entry_id: ids[0] ?? null, original: pending?.extracted_json?.original_text ?? null, details: { count: n, all } });
  return n;
}

// "Yeh kya hai?" answered: the same message again, now read as that type
// ref: "t:<the message>" or "w:<WhatsApp id>" (see askEntryType)
async function handleEntryType(user: User, from: string, kind: EntryKind, ref: string, pending: PendingRow | null) {
  const lang = langOf(user);
  let original = ref.startsWith("t:") ? ref.slice(2).trim() : "";
  const waId = ref.startsWith("w:") ? ref.slice(2) : `typed-${Date.now()}`;
  if (ref.startsWith("w:")) {
    const { data: row } = await db(user).from("messages_log").select("body").eq("wa_message_id", waId).maybeSingle();
    original = String(row?.body ?? "").replace(/^\[photo text\]\n/m, "").trim();
  }
  if (!original) return await sendText(from, t(lang, "oldButton"), user);
  const word = t(lang, kind === "stock" ? "typeWordStock" : kind === "sale" ? "typeWordSale" : "typeWordExpense");
  const packed = await withPacks(user, from, `${word}\n${expandDozens(original)}`, waId);
  if (packed == null) return;
  const forced = kind === "stock" ? "stock_received" : kind === "sale" ? "sale" : "expense";
  return await startNewEntry(user, from, packed, waId, "", pending, false, forced);
}

// "2 peti bottle" -> "48 bottle" when 1 peti of Bottle is known; otherwise ask once and keep the message
async function withPacks(user: User, from: string, text: string, waId: string): Promise<string | null> {
  const lang = langOf(user);
  const r = applyPacks(text, await loadItems(user) ?? []);
  if ("text" in r) return r.text;
  await db(user).from("users").update({ pack_ask: { text, wa_id: waId, item_id: r.ask.item.id, unit: r.ask.unit } }).eq("id", user.id);
  await sendText(from, t(lang, "packAsk", { unit: data(unitLabel(lang, r.ask.unit)), item: data(r.ask.item.name) }), user);
  return null;
}

// The owner's dashboard link: a random one-time token (only its hash is stored)
async function sendDashboardLink(user: User, from: string) {
  const lang = langOf(user);
  if (user.role !== "owner") return await sendText(from, t(lang, "ownerOnly"), user);
  const base = Deno.env.get("DASHBOARD_URL");
  if (!base) return await sendText(from, t(lang, "dashboardNotSet"), user);
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!await createDashboardToken(user.business_id, user.id, hash)) return await sendText(from, t(lang, "sorry"), user);
  return await sendText(from, t(lang, "dashboardLink", { link: data(`${base.replace(/\/$/, "")}/#t=${token}`) }), user);
}

// ---------------------------------------------------------------------
// A finished entry that a new sale arrived on top of ("forgot to tap Save")
// ---------------------------------------------------------------------
// "pichli save kar do", "pehle wali bhi save karo", "woh bhi save karo", "save the previous one"
const PREVIOUS_RE = /\b(pichli|pichhli|pichla|pichhla|pichle|pichhle|pehle wali|pehle wala|pehli wali|pahle wali|pahle wala|purani|purana|woh|wo|usse|usey|use|usko|uss|previous|last|old|earlier)\b|पिछली|पिछला|पिछले|पहले वाली|पहले वाला|पुरानी|वो|वह|उसे|उसको/iu;
const SAVE_WORD_RE = /\b(save|sev|confirm)\b|सेव|कन्फर्म/iu;
const DONT_RE = /\b(mat|cancel|don'?t|na karo|mat karo)\b|मत|कैंसल/iu;
export function asksToSavePrevious(text: string): boolean {
  return PREVIOUS_RE.test(text) && SAVE_WORD_RE.test(text) && !DONT_RE.test(text);
}

// Put a waiting entry aside (only if it is STILL waiting). Returns true if it was.
async function parkIfWaiting(user: User, row: PendingRow, complete: boolean): Promise<boolean> {
  const { data: rows, error } = await db(user).from("pending_entries")
    .update({ status: "expired", extracted_json: { ...row.extracted_json, parked_at: new Date().toISOString(), parked_complete: complete } })
    .eq("id", row.id).eq("status", "awaiting").select("id");
  if (error) console.error(`Could not put pending ${row.id} aside:`, error);
  return (rows?.length ?? 0) > 0;
}

// The user said "pichli save karo": the newest entry put aside in the last 30 minutes
async function savePreviousByText(user: User, from: string, pending: PendingRow | null) {
  const lang = langOf(user);
  const { data: rows } = await db(user).from("pending_entries").select("id, extracted_json, created_at")
    .eq("user_id", user.id).eq("status", "expired").order("id", { ascending: false });
  const waiting = parkedWaiting((rows ?? []) as PendingRow[]);
  if (!waiting.length) return await sendText(from, t(lang, "previousNone"), user);
  const complete = waiting.filter((r) => r.extracted_json.parked_complete);
  if (complete.length <= 1) return await resolveParked(user, from, (complete[0] ?? waiting[0]).id, "save", pending);
  // Several: list them (newest first) + "Sab save karo"; none is lost or picked silently
  const rowsList = complete.slice(0, 9).map((r, i) => {
    const s = r.extracted_json.sales ?? [];
    const first = s[0] ? [s[0].quantity, s[0].item_name, s[0].total != null ? rupees(s[0].total) : null].filter((x) => x != null).join(" ") : "";
    return { id: `k:${r.id}:0:save`, title: data(`${i + 1}. ${first}${s.length > 1 ? " +" + (s.length - 1) : ""}`.slice(0, 24)) };
  });
  rowsList.push({ id: `k:0:0:all`, title: t(lang, "previousAll") });
  const list = complete.slice(0, 9).map((r, i) => `${i + 1}. ${(r.extracted_json.sales ?? []).map((x) => shortLine(lang, x)).join("; ")}`).join("\n");
  const body = lines(t(lang, "previousPick", { n: complete.length }), data(list));
  return await sendList(from, body, t(lang, "menuPick"), rowsList, user, lines(body, t(lang, "fbPrevious")));
}

// Entries put aside in the last 30 minutes that are still waiting (not saved, not cancelled), newest first
function parkedWaiting(rows: PendingRow[]): PendingRow[] {
  const cutoff = Date.now() - 30 * 60 * 1000;
  return rows.filter((r) => r.extracted_json?.parked_at && Date.parse(r.extracted_json.parked_at) >= cutoff && !r.extracted_json.parked_cancelled && !isOldTestEntry(r))
    .sort((a, b) => b.id - a.id);
}

// The prompt about set-aside entries has been answered: a later typed "haan" is for the current entry
async function clearParkedAsk(user: User, pending: PendingRow | null) {
  if (pending?.extracted_json.parked_ask != null) {
    const { parked_ask: _done, ...rest } = pending.extracted_json;
    await updateState(user, pending.id, rest as PendingState);
  }
}

// Typed "cancel" after the several-entries prompt: all of them stay cancelled
async function cancelAllParked(user: User, from: string, pending: PendingRow | null) {
  const { data: rows } = await db(user).from("pending_entries").select("id, extracted_json, created_at")
    .eq("user_id", user.id).eq("status", "expired");
  for (const r of parkedWaiting((rows ?? []) as PendingRow[])) {
    await db(user).from("pending_entries").update({ extracted_json: { ...r.extracted_json, parked_cancelled: true } }).eq("id", r.id);
  }
  await clearParkedAsk(user, pending);
  return await sendText(from, t(langOf(user), "previousKeptCancelled"), user);
}

// "Sab save karo": every finished entry still waiting
async function saveAllParked(user: User, from: string, pending: PendingRow | null) {
  const lang = langOf(user);
  await clearParkedAsk(user, pending);
  const { data: rows } = await db(user).from("pending_entries").select("id, extracted_json, created_at")
    .eq("user_id", user.id).eq("status", "expired");
  const complete = parkedWaiting((rows ?? []) as PendingRow[]).filter((r) => r.extracted_json.parked_complete);
  const saved: string[] = [];
  const stockLines: string[] = [];
  const items = await loadItems(user) ?? [];
  for (const r of complete) {
    const res = await saveEntry(user, lang, r.id, r.extracted_json, items);
    if (res.status !== "ok") continue;
    saved.push((r.extracted_json.sales ?? []).map((x) => saleLine(lang, x)).join("\n\n"));
    if (res.stock) stockLines.push(res.stock);
  }
  if (!saved.length) return await sendText(from, t(lang, "previousNone"), user);
  const current = pending ? (pending.extracted_json.sales ?? []).map((x) => shortLine(lang, x)).join("; ") : "";
  return await sendText(from, paras(t(lang, "previousSaved", { summary: saved.join("\n\n"), stock: stockLines.at(-1) ?? "" }), current ? t(lang, "currentStillWaiting", { line: current }) : ""), user);
}

// Save (or keep cancelled) an entry that was put aside. Works from the buttons, a typed
// "haan"/"cancel" right after the question, or "pichli save karo".
async function resolveParked(user: User, from: string, rowId: number, action: string, pending: PendingRow | null) {
  const lang = langOf(user);
  const { data: row } = await db(user).from("pending_entries").select("id, status, extracted_json, created_at")
    .eq("id", rowId).eq("user_id", user.id).maybeSingle();
  if (!row) return await sendText(from, t(lang, "sorry"), user);
  if (row.status === "confirmed") return await sendText(from, t(lang, "alreadySaved"), user);
  const s = row.extracted_json as PendingState;
  if (isOldTestEntry(row)) return await sendText(from, t(lang, "oldTestEntry"), user);
  const old = (s.sales ?? []).map((x) => shortLine(lang, x)).join("; ");
  const recent = !!s.parked_at && Date.now() - Date.parse(s.parked_at) < 24 * 60 * 60 * 1000;
  if (row.status !== "expired" || !recent) return await sendText(from, t(lang, "oldButton"), user);
  // The question has been answered: a later typed "haan" is for the current entry again
  if (pending?.extracted_json.parked_ask === rowId) {
    const { parked_ask: _done, ...rest } = pending.extracted_json;
    await updateState(user, pending.id, rest as PendingState);
  }
  if (action === "cancel") {
    await db(user).from("pending_entries").update({ extracted_json: { ...s, parked_cancelled: true } }).eq("id", rowId);
    return await sendText(from, t(lang, "previousKeptCancelled"), user);
  }
  if (!s.parked_complete) return await sendText(from, t(lang, "previousIncomplete", { old }), user);
  const res = await saveEntry(user, lang, rowId, s, await loadItems(user) ?? []);
  if (res.status === "already") return await sendText(from, t(lang, "alreadySaved"), user);
  if (res.status === "error") return await sendText(from, t(lang, "pendingSaveFailed"), user);
  console.log(`Saved entry ${rowId} that was put aside at ${s.parked_at}`);
  const summary = (s.sales ?? []).map((x) => saleLine(lang, x)).join("\n\n");
  const current = pending ? (pending.extracted_json.sales ?? []).map((x) => shortLine(lang, x)).join("; ") : "";
  return await sendText(from, paras(t(lang, "previousSaved", { summary, stock: res.stock }), current ? t(lang, "currentStillWaiting", { line: current }) : ""), user);
}

// A PDF, or a picture sent as a file (WhatsApp "document")
// deno-lint-ignore no-explicit-any
export const readableDocument = (msg: any) => /^(application\/pdf|image\/(jpeg|jpg|png|webp))\b/i.test(String(msg.document?.mime_type ?? "")) ||
  /\.pdf$/i.test(String(msg.document?.filename ?? ""));
const MAX_DOC_BYTES = 15 * 1024 * 1024; // Gemini takes the file inline: keep it well under its request limit

// The short summary of a bill (supplier, bill no., date, up to 10 goods lines). Contact details
// (phone numbers, e-mails, GSTIN) are never shown, even if they were read.
export function billSummary(lang: Lang, bill: BillRead): Localized {
  const head = [bill.supplier ?? t(lang, "billUnknownSeller"), bill.bill_no ? t(lang, "billNo", { no: bill.bill_no }) : null, bill.bill_date]
    .filter(Boolean).map((x) => hideContacts(String(x))).join(" · ");
  const shown = bill.lines.slice(0, 10).map((l) => hideContacts(`• ${[l.qty, l.item].filter(Boolean).join(" ")}${l.rate ? ` @ ${l.rate}` : ""}`));
  return t(lang, "readBillSummary", { head: data(head), lines: data(shown.join("\n")), more: Math.max(0, bill.lines.length - 10) });
}

// Download the photo (or PDF), get the writing copied exactly by Gemini (plus the caption, if any),
// keep it for audit, and show the user what was read ("📷 Maine padha: ..."; for a bill only a short summary).
// deno-lint-ignore no-explicit-any
async function readPhotoMessage(user: User, from: string, msg: any): Promise<string | null> {
  const lang = langOf(user);
  const file = msg.image ?? msg.document ?? null;
  const caption: string = (file?.caption ?? "").trim();
  const media = file?.id ? await downloadMedia(file.id, msg.type === "document" ? MAX_DOC_BYTES : undefined) : null;
  if (!media) {
    await sendText(from, t(lang, "photoDownloadFailed"), user);
    return null;
  }
  if (media.tooBig || media.bytes.length > MAX_DOC_BYTES) {
    await sendText(from, t(lang, "docTooBig"), user);
    return null;
  }
  const mime = msg.type === "document" && /\.pdf$/i.test(String(file?.filename ?? "")) && !/pdf/i.test(String(file?.mime_type ?? ""))
    ? "application/pdf" : (file?.mime_type ?? media.mime);
  let result;
  try {
    result = await readPhoto(media.bytes, mime, await loadItems(user) ?? [], bizOf(user));
  } catch (err) {
    console.error("Photo reading failed:", err);
    await sendText(from, aiFailureText(user, err), user);
    return null;
  }
  console.log("Photo text:", JSON.stringify({ clear: result.clear, chars: result.text.length, bill: !!result.bill }));
  // Keep what was read next to the original image reference (audit)
  const audit = [caption, result.text ? `[photo text]\n${result.text}` : ""].filter(Boolean).join("\n");
  await db(user).from("messages_log").update({ body: audit || null }).eq("wa_message_id", msg.id);
  if (!result.clear && !caption) {
    await sendText(from, t(lang, "photoUnclear"), user);
    return null;
  }
  if (result.clear && result.bill) {
    rememberPhotoBill(msg.id, result.bill); // the supplier from the header, for the stock flow
    await sendText(from, billSummary(lang, result.bill), user);
  } else if (result.clear) {
    const clean = hideContacts(result.text);
    const shown = clean.length > 600 ? clean.slice(0, 600) + "…" : clean;
    await sendText(from, t(lang, "readPhotoText", { text: shown }), user);
  }
  return [result.clear ? result.text : "", caption].filter(Boolean).join("\n");
}

// Download the voice note, get an exact transcript from Gemini, keep it for audit,
// and show the user what was heard ("🎤 Maine suna: ...") so a mishearing is easy to spot.
// deno-lint-ignore no-explicit-any
async function transcribeVoice(user: User, from: string, msg: any): Promise<string | null> {
  const lang = langOf(user);
  const media = msg.audio?.id ? await downloadMedia(msg.audio.id) : null;
  if (!media) {
    await sendText(from, t(lang, "voiceDownloadFailed"), user);
    return null;
  }
  // Silence / a very short accidental note: caught in code, never sent to Gemini
  const sound = audioLooksEmpty(media.bytes);
  console.log("Voice note:", JSON.stringify(sound));
  if (sound.empty) {
    await sendText(from, t(lang, "voiceUnclear"), user);
    return null;
  }
  let result;
  try {
    result = await transcribeAudio(media.bytes, msg.audio?.mime_type ?? media.mime, await loadItems(user) ?? [], bizOf(user));
  } catch (err) {
    console.error("Transcription failed:", err);
    await sendText(from, aiFailureText(user, err), user);
    return null;
  }
  console.log("Transcript:", JSON.stringify(result));
  // Keep the transcript next to the original audio reference (audit)
  await db(user).from("messages_log").update({ body: result.transcript || null }).eq("wa_message_id", msg.id);
  if (!result.clear) {
    await sendText(from, t(lang, "voiceUnclear"), user);
    return null;
  }
  // Spoken numbers: our reader and Gemini's digits checked together (an unknown spelling such as
  // "pachbees" gets Gemini's 25, shown as "pachbees (25)" so a mishearing is easy to spot)
  const spoken = readSpokenNumbers(result.transcript, result.numbers);
  if (spoken.shown !== result.transcript) {
    await db(user).from("messages_log").update({ body: spoken.shown }).eq("wa_message_id", msg.id);
  }
  await sendText(from, t(lang, "heard", { text: spoken.shown }), user);
  return spoken.text;
}

// ---------------------------------------------------------------------
// Language choice
// ---------------------------------------------------------------------
async function askLanguage(user: User, from: string) {
  const lang = langOf(user);
  await sendButtons(from, t(lang, "langAsk"), [
    { id: "lang:english", title: t(lang, "langEnglish") },
    { id: "lang:hinglish", title: t(lang, "langHinglish") },
    { id: "lang:hindi", title: t(lang, "langHindi") },
  ], user, lines(t(lang, "langAsk"), t(lang, "langAskFallback")), t(lang, "langAsk"));
}

async function quickStart(user: User, lang: Lang): Promise<Localized> {
  const items = await loadItems(user) ?? [];
  const counted = items.some((i) => (i.variants ?? []).some((v) => v.stock_set_at));
  const extra = !items.length ? t(lang, "addItemsPrompt")
    : counted ? "" : t(lang, "stockPrompt", { example: data(items.slice(0, 2).map((i, k) => `${i.name.toLowerCase()} ${k ? 100 : 200}`).join(", ")) });
  return paras(t(lang, "quickStart", { biz: data(bizOf(user).name) }), extra);
}

async function chooseLanguage(user: User, from: string, code: string): Promise<unknown> {
  if (!LANGS.includes(code as Lang)) return await sendText(from, t(langOf(user), "sorry"), user);
  const lang = code as Lang;
  const held = user.held_message;
  const { error } = await db(user).from("users")
    .update({ language: lang, language_chosen: true, held_message: null }).eq("id", user.id);
  if (error) {
    console.error("Could not save language:", error);
    return await sendText(from, t(lang, "sorry"), user);
  }
  const updated: User = { ...user, language: lang, language_chosen: true, held_message: null, welcome_pending: false };
  await sendText(from, t(lang, "langSet"), user);
  // Signed up on the website: 3-line quick start (+ a gentle stock prompt; sales never need it)
  if (user.welcome_pending) {
    await db(user).from("users").update({ welcome_pending: false }).eq("id", user.id);
    await sendText(from, await quickStart(updated, lang), user);
  }

  // The first message that was waiting for this choice: handle it now
  if (held) return await handleMessageNow(updated, from, held); // (already holding the lock)

  // An entry that was waiting: show its current step again, in the new language
  const pending = await getAwaiting(user);
  if (pending) {
    const s = pending.extracted_json;
    await present(updated, from, { ...s, conflict: s.question }, pending, await loadItems(user) ?? []);
  }
}

// ---------------------------------------------------------------------
// A brand-new message (nothing waiting)
// ---------------------------------------------------------------------
// replacing: a waiting entry that this message may replace. It is cancelled ONLY if the
// message really contains a sale; otherwise it stays waiting (an unclear message must
// never wipe out a waiting sale).
// voice: the message was a voice note (questions then say "bola", not "likha").
// forced: the user chose the type ("Yeh kya hai?" buttons): the message is handled as that type
async function startNewEntry(user: User, from: string, text: string, waId: string, prefix: Localized | "", replacing: PendingRow | null = null, voice = false,
  forced: "stock_received" | "sale" | "expense" | null = null): Promise<unknown> {
  const lang = langOf(user);
  const items = await loadItems(user);
  if (!items) return await sendText(from, t(lang, "sorry"), user);

  // Understand what the person wants (cheap model; the CODE may retry once with the stronger one)
  const u = await understand(user, text, waId, items, voice);
  if ("failure" in u) return await sendText(from, u.failure, user);
  const { target, back } = u;
  let intent = u.intent;
  let entries = u.entries;
  if (forced && intent !== forced) {
    console.log(`Intent ${intent} -> ${forced} (chosen by the user)`);
    intent = forced;
    entries = entries.map((e) => ({ ...e, entry_type: forced }));
  }
  console.log(`Intent: ${intent}`, JSON.stringify(target), "Extracted:", JSON.stringify(entries));
  const still = replacing ? t(lang, "stillWaiting") : "";
  const said = numbersIn(text);

  // A correction while an entry is WAITING: it is about that entry (unless the message clearly
  // points to an earlier saved sale)
  if (intent === "correct_sale" && replacing && !REFERS_SAVED.test(text)) {
    console.log("Correction while an entry waits: applying it to the waiting entry");
    return await handleReplyText(user, from, text, waId, replacing, voice, true);
  }
  // Delete / correct a SAVED sale, in plain words: find it, then confirm (never silently)
  if (intent === "delete_sale" || intent === "correct_sale") {
    await logSignal(user, "correction", { entry_type: "sale", message_id: waId, original: text, reading: { intent, target, entries } });
    if (replacing && intent === "delete_sale") prefix = paras(prefix, still);
    return await changeSavedSale(user, from, text, waId, intent, target, entries, said, items, prefix, intent === "correct_sale" ? replacing : null);
  }
  // "kitne bottle bache?": stock (not secret); other questions come in Stage 8
  // "aaj ka hisaab" / "kal ka" / "is hafte ka" / "is mahine ka": the report (staff: sales + stock only)
  // "aaj ka hisaab" (the report) and "X ka khata" stay as they are; any other business question is
  // mapped by the AI to a FIXED query whose numbers the code computes (insights.ts)
  const plainReport = /hisaab|hisab|हिसाब|report|summary|रिपोर्ट/iu.test(text);
  const plainLedger = /khata|khaata|खाता|ledger|hisaab|hisab|हिसाब/iu.test(text);
  const plainStock = /bach|left|बच|stock hai|kitna stock|kitne stock/iu.test(text) && !/khatam|run out|kitne din|kab tak|value|keemat|kimat|कीमत|खत्म/iu.test(text);
  const askAnything = intent === "question" && (
    (target.question_kind === "report" && !plainReport) ||
    (target.question_kind === "ledger" && !plainLedger) ||
    (target.question_kind === "dues" && /sabse|most|highest|top|zyada|ज़्यादा|सबसे/iu.test(text)) ||
    (target.question_kind === "stock" && !plainStock) ||
    target.question_kind === "other" || target.question_kind == null);
  if (askAnything) {
    if (prefix || still) await sendText(from, paras(prefix, still), user);
    let ask;
    try {
      ask = await mapQuestion(text);
    } catch (err) {
      if (err instanceof GeminiBusyError || err instanceof GeminiLimitError) return await sendText(from, aiFailureText(user, err), user);
      console.error("Question mapping failed:", err);
      ask = { query: "unsupported" as const, period: null, customer: null, item: null, person: null };
    }
    console.log("Question mapped to:", JSON.stringify(ask));
    return await answerQuestion(user, lang, from, ask, items);
  }
  if (intent === "question" && target.question_kind === "report") {
    return await sendText(from, paras(prefix, await reportText(user, lang, target.period ?? "today"), still), user);
  }
  if (intent === "question" && target.question_kind === "ledger" && target.customer_words) {
    if (prefix || still) await sendText(from, paras(prefix, still), user);
    return await sendLedger(user, lang, from, target.customer_words);
  }
  if (intent === "question" && target.question_kind === "dues") {
    return await sendText(from, paras(prefix, await duesList(user, lang), still), user);
  }
  if (intent === "question") {
    const reply = target.question_kind === "stock" || (target.item_words && /bach|stock|kitne|kitna|left|बच|स्टॉक/iu.test(text))
      ? stockAnswer(lang, items, target.item_words)
      : t(lang, "laterStage", { what: t(lang, "label_question"), ex: t(lang, "example") });
    return await sendText(from, paras(prefix, reply, still), user);
  }
  // Stock received (supplier bill photo or "100 bottle aaye 8000 ka bill"): its own flow
  if (intent === "stock_received") {
    return await startPurchase(user, lang, from, text, waId, entries, u.bill, items, paras(prefix, still) || "");
  }
  // Payment received against dues: its own flow (customer matched, amount checked, confirmed)
  if (intent === "payment_received") {
    const e0 = entries[0];
    const amount = [target.amount, e0?.amount_paid, e0?.total].find((n) => n != null && said.has(n)) ?? null;
    return await startPayment(user, lang, from, target.customer_words ?? e0?.customer_name ?? null, amount, waId, paras(prefix, still) || "");
  }
  // Expenses: their own flow (category checked; a new category only with the owner's yes)
  if (intent === "expense") return await startExpense(user, lang, from, text, waId, entries, paras(prefix, still) || "", !forced);
  if (intent === "setup") return await sendText(from, paras(prefix, t(lang, user.role === "owner" ? "setupHint" : "ownerOnly"), still), user);

  const sales = entries.filter((e) => e.entry_type === "sale");
  const others = entries.filter((e) => e.entry_type !== "sale");
  if (intent !== "sale" || sales.length === 0) {
    return await sendText(from, paras(prefix, t(lang, "notUnderstood", { ex: t(lang, "example") }), still), user);
  }

  // A real new sale: now (and only now) put the waiting entry aside.
  //  - FINISHED (only waiting for Save): never lost; after the new sale the user is asked
  //    "Pichli entry save nahi hui thi. Save karein?" [Haan, save] [Cancel]
  //  - still at a question: cancelled, and the user is told (it can't be saved as it is)
  let askAboutOld: { id: number; old: string } | null = null;
  if (replacing) {
    const rs = replacing.extracted_json;
    const old = (rs.sales ?? []).map((s) => shortLine(lang, s)).join("; ");
    // FINISHED = nothing is missing or being asked (judged by the entry itself, not by which
    // screen the user is on: an entry in the Badlo menu with nothing missing is finished too)
    const complete = !rs.question && (rs.sales ?? []).length > 0;
    const parked = await parkIfWaiting(user, replacing, complete);
    console.log(`New sale while pending ${replacing.id} was waiting: ${!parked ? "it was already finished" : complete ? "kept aside (finished), asking" : "cancelled (unfinished)"}`);
    if (parked && complete) askAboutOld = { id: replacing.id, old };
    else if (parked) prefix = paras(t(lang, "cancelledPrevious", { old }), prefix);
  }

  const note = others.length ? t(lang, "otherEntriesNote") : "";
  orderPayment(sales, text, items, channelOf(user), user.role === "owner");
  await present(user, from, {
    entries: sales, original_text: text, replies: [], source_message_ids: [waId],
    open_numbers: unusedNumbers(text, sales, back).map((n) => ({ n, voice })),
  }, null, items, paras(prefix, note));

  // The finished entry that was put aside: ask now, so it is never lost silently
  if (askAboutOld) await askAboutParked(user, from);
}

// ---------------------------------------------------------------------
// ONE payment for a whole order (bugs 1 Dec), decided by MEANING, whatever the separators:
//   "Verma ji / 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk"   (lines, "/", commas)
//   "Verma ji ko 200 pen 70 ke aur 20 t shirt 200 ki, 3000 diye, baaki 30 dec" (one sentence)
// One customer + several sales + ONE payment amount (said once) = the whole order's payment.
// The AI puts it on one line (or on every line, or marks the other lines "not fully paid"): the
// code splits it across the lines, first line first (₹14,000 pen gets ₹3,000, ₹4,000 t-shirt ₹0):
// order ₹18,000, ₹3,000 mila, ₹15,000 baaki. Never counted on every line, never asked again.
// Left as before: two different amounts, two customers, a payment larger than the order, or the
// amount said right with the payer line's own item ("10 bottle 2000 paid, 5 keychain 250": that line's).
// "poora paid" with no amount: the whole order only when said apart from any item.
// ---------------------------------------------------------------------
export function orderPayment(sales: RawEntry[], text: string, items: Item[], channel: string, isOwner: boolean): boolean {
  if (sales.length < 2) return false;
  const customers = new Set(sales.map((e) => (e.customer_name ?? "").trim().toLowerCase()).filter(Boolean));
  if (customers.size > 1) return false;
  const stated = sales.filter((e) => e.payment_stated);
  if (!stated.length) return false;
  const totals = sales.map((e) => checkSale({ ...e, amount_paid: null, fully_paid: null, balance: null, payment_stated: false }, items, channel, isOwner).sale.total);
  if (totals.some((x) => x == null || x <= 0)) return false;
  const order = Math.round(totals.reduce((a, b) => a! + b!, 0)! * 100) / 100;

  const amounts = [...new Set(sales.map((e) => e.amount_paid).filter((x): x is number => x != null))];
  let paid: number | null = null;
  if (amounts.length === 1) {
    const p = amounts[0];
    const payers = sales.map((e, i) => (e.amount_paid === p ? i : -1)).filter((i) => i >= 0);
    // Said once (one payment), not anyone's quantity / rate, and not exactly one line's own total
    if (timesSaid(p, text) !== 1) return false;
    if (sales.some((e) => e.quantity === p || e.unit_price === p)) return false;
    // "10 bottle 2000 paid, 5 keychain 250": said right with the payer's own item = that line's payment
    if (payers.length === 1) {
      const w = (sales[payers[0]].item_words ?? "").toLowerCase();
      const at = pieces(text).find((l) => numbersIn(l).has(p));
      if (w && at && at.toLowerCase().includes(w)) return false;
    }
    paid = p;
  } else if (amounts.length === 0) {
    // "poora paid" / "sab ka payment mil gaya": the whole order, only when said apart from any item
    if (!stated.every((e) => e.fully_paid === true)) return false;
    const words = sales.map((e) => (e.item_words ?? "").toLowerCase()).filter(Boolean);
    const parts = pieces(text);
    const apart = parts.some((l) => !words.some((w) => l.toLowerCase().includes(w)) && !mentionsAnyItem(l, items) && hasPaymentWordsLine(l));
    if (!apart) return false;
    paid = order;
  } else return false;
  if (paid == null || paid < 0 || paid > order) return false;

  console.log(`One payment for the whole order: ₹${paid} of ₹${order}, split over ${sales.length} lines`);
  // Copied BEFORE the loop: the first line may be fully paid, and its own due date is cleared below
  const s0 = stated.find((e) => e.due_date) ?? sales.find((e) => e.due_date) ?? stated[0];
  const src = { due_date: s0.due_date ?? null, due_day: s0.due_day ?? null, due_month: s0.due_month ?? null, due_in_days: s0.due_in_days ?? null };
  const name = sales.find((e) => e.customer_name)?.customer_name ?? null;
  let left = paid;
  sales.forEach((e, i) => {
    const part = Math.min(totals[i]!, left);
    left = Math.round((left - part) * 100) / 100;
    e.amount_paid = part;
    e.fully_paid = part >= totals[i]!;
    e.balance = null;
    e.payment_stated = true;
    e.paid_for_total = totals[i];
    e.full_word_conflict = false;
    e.advance = false;
    if (e.fully_paid) { e.due_date = null; e.due_day = null; e.due_month = null; e.due_in_days = null; }
    else Object.assign(e, src);
    if (!e.customer_name && name) e.customer_name = name;
  });
  return true;
}
const hasPaymentWordsLine = (l: string) => /\b(paid|payment|poora|pura|full|mila|mile|mil gaya|diye|diya|cash|baaki|baki|udhaar|udhar)\b|पेमेंट|मिला|मिले|दिए|बाकी|उधार|पूरा/iu.test(l);
// The message cut at newlines, "/", commas, ";" and "aur"/"and" (dates like "30/12" stay whole)
const pieces = (text: string) => text.split(/\n|,|;|(?<!\d)\/|\/(?!\d)|\s+(?:aur|and|और)\s+/iu).map((l) => l.trim()).filter(Boolean);
// How many times a number is said ("3000", "3,000", "3k", "teen hazaar"; dates like "30/12" are not amounts)
function timesSaid(n: number, text: string): number {
  return numberGroups(text).filter((g) => g.values.includes(n)).length;
}

// ONE prompt about every finished entry still set aside (last 30 minutes):
//   one entry   -> "Pichli entry (…) save nahi hui thi. Save karein?" [Haan, save] [Cancel]
//   several     -> "3 pichli entries save nahi hui hain: 1. … 2. … Sab save karein?" [Sab save karo] [Dekho / chuniye]
async function askAboutParked(user: User, from: string) {
  const lang = langOf(user);
  const { data: rows } = await db(user).from("pending_entries").select("id, extracted_json, created_at")
    .eq("user_id", user.id).eq("status", "expired");
  const waiting = parkedWaiting((rows ?? []) as PendingRow[]).filter((r) => r.extracted_json.parked_complete);
  if (!waiting.length) return;
  const fresh = await getAwaiting(user);
  if (fresh) await updateState(user, fresh.id, { ...fresh.extracted_json, parked_ask: waiting.length === 1 ? waiting[0].id : -1 });
  const lineOf = (r: PendingRow) => (r.extracted_json.sales ?? []).map((x) => shortLine(lang, x)).join("; ");
  if (waiting.length === 1) {
    const body = t(lang, "previousSaveAsk", { old: lineOf(waiting[0]) });
    return await sendButtons(from, body, [
      { id: `k:${waiting[0].id}:0:save`, title: t(lang, "btnSavePrevious") },
      { id: `k:${waiting[0].id}:0:cancel`, title: t(lang, "btnCancelPrevious") },
    ], user, lines(body, t(lang, "fbPrevious")), t(lang, "previousSaveAskShort"));
  }
  const list = data(waiting.slice(0, 9).map((r, i) => `${i + 1}. ${lineOf(r)}`).join("\n"));
  const body = t(lang, "previousManyAsk", { n: waiting.length, list });
  await sendButtons(from, body, [
    { id: `k:0:0:all`, title: t(lang, "previousAll") },
    { id: `k:0:0:pick`, title: t(lang, "btnPickPrevious") },
  ], user, lines(body, t(lang, "fbPrevious")), t(lang, "previousSaveAskShort"));
}

// ---------------------------------------------------------------------
// Understanding a new message: the cheap model first. The CODE (never the AI) decides to try
// the stronger model ONCE, only if the cheap answer is unclear, invalid or fails a safety
// check, and only within the business's daily cap. Still not understood -> logged.
// ---------------------------------------------------------------------
export const STRONG_DAILY_CAP = 20;
type Understood = { intent: Intent; target: Target; bill: BillInfo; entries: RawEntry[]; back: number[] };

// Why the cheap answer can't be used as it is (null = fine)
export function unclearReason(got: Extraction | null, text: string, items: Item[]): string | null {
  if (!got) return "invalid";
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (got.intent === "other") {
    const looksBusiness = numbersIn(text).size > 0 || mentionsAnyItem(text, items) || words >= 6 || BUSINESS_WORDS.test(text);
    return looksBusiness ? "unclear" : null;
  }
  if (got.intent === "sale") {
    const sales = got.entries.filter((e) => e.entry_type === "sale");
    if (!sales.length || sales.every((e) => !e.item_words && e.quantity == null)) return "safety";
  }
  return null;
}
// Words that only come up when someone means business (a short "sale delete karo" is not chit-chat)
const BUSINESS_WORDS = /\b(sale|sales|bikri|becha|beche|delete|hatao|hata|cancel|entry|stock|maal|payment|paise|bill|baaki|baki|udhaar|udhar|kharcha|hisaab|hisab|report|profit|due|dues)\b|सेल|बिक्री|स्टॉक|माल|पेमेंट|बिल|बाकी|उधार|खर्चा|हिसाब|हटा/iu;
function mentionsAnyItem(text: string, items: Item[]): boolean {
  const t0 = text.toLowerCase();
  return items.some((i) => [i.name, i.category ?? "", ...(i.aliases ?? [])].some((w) => w && t0.includes(w.toLowerCase()))) ||
    text.split(/\s+/).some((w) => w.length >= 3 && itemForWords(w, items) != null);
}

async function understand(user: User, text: string, waId: string, items: Item[], voice: boolean): Promise<Understood | { failure: Localized }> {
  const ctx = { biz: bizOf(user), userName: user.name, role: user.role, items };
  let cheap: Extraction | null = null;
  try {
    cheap = await extractEntries([{ text }], ctx);
  } catch (err) {
    if (err instanceof GeminiBusyError || err instanceof GeminiLimitError) return { failure: aiFailureText(user, err) };
    console.error("Cheap extraction failed (invalid answer?):", err);
  }
  let got = cheap;
  const why = unclearReason(cheap, text, items);
  if (why) {
    let strong: Extraction | null = null;
    const { data: callId, error } = await db(user).rpc("claim_strong_call", {
      p_user_id: user.id, p_model: GEMINI_STRONG_MODEL, p_purpose: why, p_message_id: waId, p_limit: STRONG_DAILY_CAP,
    });
    if (error) console.error("claim_strong_call failed:", error);
    if (callId) {
      console.log(`Cheap answer ${why}: trying ${GEMINI_STRONG_MODEL} once (call ${callId})`);
      let outcome = "error";
      try {
        strong = await extractEntries([{ text }], ctx, GEMINI_STRONG_MODEL);
        outcome = unclearReason(strong, text, items) ? "still_unclear" : "understood";
        if (outcome === "understood") got = strong;
      } catch (err) {
        console.error("Stronger model failed:", err);
      }
      await db(user).from("ai_calls").update({ outcome }).eq("id", callId);
      await logSignal(user, "ai_retry", { message_id: waId, original: text, reading: cheap?.raw ?? null, details: { why, outcome, model: GEMINI_STRONG_MODEL } });
    } else {
      console.log(`Cheap answer ${why}, but the stronger-model cap (${STRONG_DAILY_CAP}/day) is reached`);
    }
    if (got === cheap) {
      // Still not understood: keep it so the bot can be fixed for it later
      await db(user).from("misunderstood_messages").insert({
        user_id: user.id, message_id: waId, kind: voice ? "audio" : "text", text,
        cheap_result: cheap?.raw ?? null, strong_result: strong?.raw ?? null, reason: callId ? why : "cap_reached",
      });
      if (!cheap) return { intent: "other", target: { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null, question_kind: null, period: null }, bill: { supplier_name: null, bill_total: null, bill_day: null, bill_month: null }, entries: [], back: [] };
    }
  }
  const g = got!;
  const back = takenBackNumbers(text, g.takenBack);
  // (stock lines keep their numbers as read; purchase.ts checks them against the message itself)
  const entries = g.intent === "stock_received" ? g.entries : dropTakenBack(keepStatedNumbers(g.entries, text), text, back);
  return { intent: g.intent, target: g.target, bill: g.bill, entries, back };
}

// "शर्मा जी की 3 बॉटल 600 उधार हटा दो": find the saved sale, confirm before deleting; a
// correction opens the sale with the change applied (replaced only on ✅ Save)
async function changeSavedSale(user: User, from: string, text: string, waId: string, intent: Intent, target: Target,
  entries: RawEntry[], said: Set<number>, items: Item[], prefix: Localized | "", replacing: PendingRow | null) {
  const lang = langOf(user);
  const { rows, anyCriteria } = await findSales(user, target, said, items);
  if (prefix) await sendText(from, prefix, user);
  if (!rows.length || !anyCriteria) {
    if (!anyCriteria && rows.length) return await listSales(user, lang, from, rows, items, "fixPickMatches");
    const recent = await findSales(user, { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null }, said, items);
    if (!recent.rows.length) return await sendText(from, t(lang, user.role === "owner" ? "fixNone" : "fixNoneStaff"), user);
    return await listSales(user, lang, from, recent.rows, items, "fixNoMatch");
  }
  // Several sales, or sales of more than one customer ("Shivam": Shivam bhaiya / Shivam (2)): pick from a list
  if (rows.length > 1) return await listSales(user, lang, from, rows, items, "fixPickMatches", intent === "correct_sale" ? fixRef(entries, text) : "");
  if (intent === "delete_sale") return await askDeleteSale(user, lang, from, rows[0], items);
  return await startEditSale(user, from, rows[0].id, replacing, entries.find((e) => e.entry_type === "sale") ?? null, text, waId);
}

// The correction carried in a "Kaunsi sale?" button: the changed values + the message ("rate 35 tha"),
// as JSON. Empty when there is no change (then the Delete/Badlo menu is shown as before).
const FIX_FIELDS = ["quantity", "unit_price", "total", "amount_paid", "fully_paid", "balance", "customer_name", "due_day", "due_month", "due_in_days", "due_date", "variant_words", "notes"] as const;
export function fixRef(entries: RawEntry[], text: string): string {
  const e = entries.find((x) => x.entry_type === "sale");
  if (!e) return "";
  const c: Record<string, unknown> = {};
  for (const f of FIX_FIELDS) if (e[f] != null) c[f] = e[f];
  if (!Object.keys(c).length) return "";
  const ref = JSON.stringify({ c, t: text.replace(/\s+/g, " ").trim() });
  return new TextEncoder().encode(ref).length <= 220 ? ref : "";
}
function readFixRef(ref: string): { change: RawEntry; text: string } | null {
  try {
    const o = JSON.parse(ref);
    if (!o || typeof o.c !== "object" || typeof o.t !== "string") return null;
    const change: Record<string, unknown> = { entry_type: "sale" };
    for (const f of FIX_FIELDS) if (o.c[f] != null) change[f] = o.c[f];
    return { change: change as unknown as RawEntry, text: o.t };
  } catch { return null; }
}

// The numbers still to be asked about (older waiting rows kept them only in the question)
function openNumbersOf(state: PendingState | undefined): OpenNumber[] {
  if (!state) return [];
  if (state.open_numbers) return state.open_numbers;
  const q = state.question;
  const n = q?.value ?? (q?.kind === "unused_number" ? Number(q.params.n) : null);
  return n != null && Number.isFinite(n) ? [{ n, voice: false }] : [];
}

// HARD RULE: a typed/spoken number that ended up nowhere is asked about, never dropped silently.
// Several sales: the sale is found from the line the number was written on ("04.11 32 6 PEC A4 DTF"
// -> the A4 DTF sale); if that can't be told, the user picks the sale from a list first.
function numberQuestion(o: OpenNumber, entries: RawEntry[], originalText: string): Conflict {
  const params = { n: o.n, voice: o.voice ? 1 : 0 };
  const index = entries.length > 1 ? saleOfNumber(o.n, entries, originalText) : 0;
  if (index < 0) return { index: 0, kind: "unused_number", key: "q_unused_number", params, value: o.n };
  return { index, kind: "number_which", key: "q_number_which", params, value: o.n };
}

// Which sale a number belongs to: the line it was written on, then the sale that line describes
// (its item words, and its own quantity / rate / total on that line). -1 if not clear.
export function saleOfNumber(n: number, entries: RawEntry[], originalText: string): number {
  const lines = String(originalText ?? "").split("\n").map((l) => l.toLowerCase());
  const numsOf = (l: string) => [...l.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, "")));
  const hits = lines.map((l, i) => (numsOf(l).includes(n) ? i : -1)).filter((i) => i >= 0);
  if (hits.length !== 1) return -1;
  const line = lines[hits[0]], nums = numsOf(line);
  const score = (e: RawEntry) => (e.item_words && line.includes(String(e.item_words).toLowerCase().trim()) ? 2 : 0) +
    [e.quantity, e.unit_price, e.total].filter((x) => x != null && x !== n && nums.includes(x)).length;
  const scores = entries.map(score);
  const best = Math.max(...scores);
  return best > 0 && scores.filter((x) => x === best).length === 1 ? scores.indexOf(best) : -1;
}

// HARD RULE: a message that names its own product + quantity is a NEW sale. The waiting
// entry is cancelled (only if still waiting, and only if the message really is a sale)
// and the user is told exactly what was cancelled.
async function replaceWithNewSale(user: User, from: string, pending: PendingRow, text: string, waId: string, voice = false): Promise<unknown> {
  return await startNewEntry(user, from, text, waId, "", pending, voice);
}

// ---------------------------------------------------------------------
// Typed reply while an entry is waiting
// ---------------------------------------------------------------------
// A message that clearly points to an EARLIER, already saved sale (not the waiting one)
const REFERS_SAVED = /\b(saved|save (?:ki|kiya|hui|ho gayi) (?:thi|tha)|kal (?:ki|wali|wala|ka) (?:sale|entry)|kal wali|parso|parson wali|pichli sale|pichhli sale|purani sale|pehle wali sale|earlier sale|last sale|yesterday)\b|पिछली सेल|पुरानी सेल|कल वाली/iu;

// forceCorrection: the message corrects THIS waiting entry (never a new sale or a saved sale)
async function handleReplyText(user: User, from: string, text: string, waId: string, pending: PendingRow, voice = false, forceCorrection = false): Promise<unknown> {
  const lang = langOf(user);
  const state = pending.extracted_json;
  const word = normalize(text);
  const qk = state.question?.kind;
  const asked0 = state.asked?.kind;

  // A correction of the waiting entry ("Aree galti ho gyi, Pen 10 rup each", "nahi nahi 12 bottle the",
  // "sorry, 2500 tha"): applied to it directly, even if it names a product with a number
  const correcting = forceCorrection || (hasCorrectionWords(text) && !REFERS_SAVED.test(text));

  // FIRST, at any question: a message with its own product + quantity is a new sale (not a correction)
  if (!correcting && mentionsProductAndQuantity(text, await loadItems(user) ?? [])) {
    return await replaceWithNewSale(user, from, pending, text, waId, voice);
  }

  // 0. Right after "Pichli entry save karein?": a typed "haan" / "cancel" is for THAT question
  if (state.parked_ask && (YES.has(word) || word === "cancel" || word === "कैंसल")) {
    if (state.parked_ask === -1) return YES.has(word) ? await saveAllParked(user, from, pending) : await cancelAllParked(user, from, pending);
    return await resolveParked(user, from, state.parked_ask, YES.has(word) ? "save" : "cancel", pending);
  }

  // "Kaunsi bottle?" answered by typing ("500 ml", "general"), or the name after "Koi aur"
  if (qk === "variant" || asked0 === "variant_name") {
    const idx = state.question?.index ?? state.asked.index;
    const items = await loadItems(user) ?? [];
    const vs = items.find((i) => i.id === state.sales[idx]?.item_id)?.variants ?? [];
    const v = matchVariant([text], vs) ?? (/^(general|mixed|mix|koi bhi|any)$/iu.test(word) ? vs.find((x) => x.is_general) ?? null : null);
    if (v) {
      const entries = clone(state.entries);
      entries[idx].variant_id = v.id;
      return await present(user, from, withReply(state, entries, text, waId), pending, items);
    }
    if (asked0 === "variant_name") {
      return await sendText(from, t(lang, "variantNotFound", { words: data(text.slice(0, 40)), item: data(state.sales[idx]?.item_name ?? ""), names: data(vs.map((x) => x.name).join(", ")) }), user);
    }
  }

  // Typed answer to "Dono ka payment?"
  if (qk === "payment_all" && /^(sab|sabka|sab ka|dono|dono ka|poora|pura|all|full|sab poora|sab pura)\b/iu.test(word) && !/baaki|baki|nahi/i.test(word)) {
    return await resolvePaymentAll(user, from, pending, true, text, waId, await loadItems(user) ?? []);
  }

  // Typed "haan" / "nahi" to "Sharma ji (pehle wale)?"
  if (qk === "customer_same" && (YES.has(word) || NO.has(word))) return await resolveCustomer(user, from, pending, YES.has(word) ? "same" : "new", text, waId);
  // "Kaunse Shivam?" answered by typing: "1" / "2", the full name, or "naya"
  if (qk === "customer_pick") {
    const names = state.question?.match_names ?? [];
    const j = /^\d$/.test(word) ? Number(word) - 1 : names.findIndex((n) => normalize(n) === word);
    if (j >= 0 && j < names.length) return await resolveCustomer(user, from, pending, `pick${j}`, text, waId);
    if (/^(naya|nayi|new|naya customer|new customer|नया|नया कस्टमर)$/iu.test(word)) return await resolveCustomer(user, from, pending, "new", text, waId);
  }
  // A new customer's distinguishing name, typed ("Shivam Aminabad"); "ok"/"haan" = the suggested one
  if (qk === "customer_name") {
    if (YES.has(word)) return await resolveCustomer(user, from, pending, "name", text, waId);
    const typed = text.trim().replace(/\s+/g, " ");
    // Only a name built on the one said ("Shivam" -> "Shivam Aminabad"); anything else is a normal message
    const said = state.entries[state.question!.index]?.customer_typed ?? String(state.question!.params.typed ?? "");
    if (typed.length <= 40 && typed.split(" ").length <= 5 && !/\d{2,}/.test(typed) && !hasCorrectionWords(typed) && !NO.has(word) && couldBe(typed, customerKey(said))) {
      return await resolveCustomer(user, from, pending, `typed:${typed}`, text, waId);
    }
  }

  // 0b. Typed "haan"/"nahi" to the bot's own yes/no questions
  if (qk === "rate_after_qty" && YES.has(word)) return await resolveChoice(user, from, pending, "r", "rate", text, waId);
  if (qk === "full_after_partial" && YES.has(word)) return await resolveChoice(user, from, pending, "f", "yes", text, waId);
  if (qk === "full_after_partial" && NO.has(word)) return await resolveChoice(user, from, pending, "f", "no", text, waId);
  // "Poora ₹2,000 mila, ya sirf ₹300?" answered by typing
  if (qk === "full_or_part") {
    const paidNow = state.entries[state.question!.index]?.amount_paid;
    if (/^(poora|pura|full|fully|पूरा|पूरे)\b/u.test(word)) return await resolveChoice(user, from, pending, "w", "full", text, waId);
    if (/^(sirf|only|सिर्फ़|सिर्फ)/u.test(word) || (paidNow != null && parseNumber(text) === paidNow)) {
      return await resolveChoice(user, from, pending, "w", "part", text, waId);
    }
  }
  if (qk === "paid_is_total" && YES.has(word)) return await resolveChoice(user, from, pending, "t", "yes", text, waId);
  if (qk === "paid_is_total" && NO.has(word)) return await resolveChoice(user, from, pending, "t", "no", text, waId);

  const num = parseNumber(text);
  const asked = state.asked.kind;

  // 0b. Edit mode (after Badlo or on the confirmation screen)
  if (asked === "edit_customer") {
    const entries = clone(state.entries);
    entries[state.asked.index].customer_name = text.trim();
    return await present(user, from, withReply(state, entries, text, waId), pending, await loadItems(user) ?? []);
  }
  if (asked === "edit_quantity" || asked === "edit_rate") {
    if (num == null) return await sendText(from, t(lang, "numberOnly"), user);
    return await applyNumber(user, from, pending, asked === "edit_quantity" ? "quantity" : "rate", num, text, waId);
  }
  if (asked === "number_which") {
    // Typed answer to "4 kya hai?": quantity / rate / payment
    const f = fieldFromWord(word);
    if (f === "quantity" || f === "rate" || f === "payment") {
      return await applyNumber(user, from, pending, f, state.asked.value!, text, waId);
    }
    if (/^(total|kul|टोटल|कुल)$/u.test(word) && askTotalInstead(state.sales[state.asked.index])) {
      return await applyNumber(user, from, pending, "total", state.asked.value!, text, waId);
    }
  }
  if (asked === "edit" || asked === "confirm" || asked === "number_which") {
    // A field name on its own ("rate", "payment") = same as tapping it in the menu
    const f = fieldFromWord(word);
    if (f) return await editField(user, from, pending, Math.max(state.asked.index, 0), f);
    // A bare number is ambiguous: never guess. ("1"/"2" on the confirmation screen are Save/Badlo.)
    const isSaveOrEdit = asked === "confirm" && (YES.has(word) || NO.has(word));
    if (num != null && !isSaveOrEdit) return await askWhichNumber(user, from, pending, num);
  }

  // 1. A plain number answering a number question ("2000", "₹2,000", "20")
  if (num != null && NUMBER_ANSWERS.includes(state.asked.kind)) {
    const idx = state.asked.index;
    const entries = clone(state.entries);
    const e = entries[idx];
    const total = state.sales[idx]?.total;
    if (state.asked.kind === "quantity") e.quantity = Math.round(num);
    else if (state.asked.kind === "total_mismatch") { e.total = num; e.unit_price = null; }
    else if (state.asked.kind === "balance_mismatch") { e.total = num; e.unit_price = null; e.balance = null; } // the real total
    else if (state.asked.kind === "payment_amount" && total != null && num === total) {
      // Contradiction: "Kuch baaki hai" was tapped, but the full total was typed. Ask.
      return await present(user, from, {
        ...withReply(state, entries, text, waId),
        conflict: { index: idx, kind: "full_after_partial", key: "q_full_after_partial", params: { amount: rupees(num) } },
      }, pending, await loadItems(user) ?? []);
    } else { e.amount_paid = num; e.fully_paid = false; userGavePayment(e); } // payment, payment_amount, overpaid
    const r = await present(user, from, withReply(state, entries, text, waId), pending, await loadItems(user) ?? [], "", true);
    if (r === "race") return await startNewEntry(user, from, text, waId, "", null, voice);
    return;
  }

  // 2. Typed backups for the buttons
  if (YES.has(word)) return await confirm(user, from, pending);
  if (NO.has(word)) return await askEdit(user, from, pending);

  // 3. Anything else: ask Gemini to apply it to the waiting entry
  const items = await loadItems(user);
  if (!items) return await sendText(from, t(lang, "sorry"), user);
  let result;
  try {
    result = await correctEntries([{ text }], {
      biz: bizOf(user), userName: user.name, role: user.role, items,
      originalText: [state.original_text, ...state.replies].join("\n"),
      entries: state.entries,
      shownToUser: state.shown,
    });
  } catch (err) {
    console.error("Correction failed:", err);
    return await sendText(from, aiFailureText(user, err), user);
  }
  console.log("Correction:", JSON.stringify(result));

  // A separate new message (Gemini says so, or the message on its own names a product +
  // a quantity that the user really typed): cancel the waiting entry, start fresh
  const alone = result.messageAlone;
  const aloneIsSale = !!alone.item_words && alone.quantity != null && numbersIn(text).has(alone.quantity);
  if (!correcting && (result.relation === "new" || aloneIsSale)) return await replaceWithNewSale(user, from, pending, text, waId, voice);

  const sales = result.entries.filter((e) => e.entry_type === "sale");
  if (sales.length === 0) {
    const cancelled = await cancelIfWaiting(user, pending.id);
    return await sendText(from, t(lang, cancelled ? "entryCancelled" : "alreadySaved"), user);
  }
  // Code checks on what Gemini returned:
  //  a. only numbers the user typed in this reply may change; nothing may disappear;
  //     a number the user took back ("galti se bola") is not used
  const back = takenBackNumbers(text, result.takenBack);
  const guarded = dropTakenBack(guardCorrection(state.entries, sales, text), text, back);
  //  b. a complete sale on its own (product + quantity + amount typed in this reply), or a
  //     different product AND quantity, is a separate new sale, not an edit
  if (!correcting && (looksLikeNewSale(state.entries, guarded) || isWholeSale(text, sales))) {
    console.log("Correction changed product and quantity: treating as a new sale");
    return await replaceWithNewSale(user, from, pending, text, waId, voice);
  }
  //  c. a changed quantity must never silently change the rate
  const { entries, conflict } = reconcile(state.entries, state.sales, guarded);
  //  d. every number in this reply must be used, or asked about; numbers still open from
  //     before stay open unless this reply took them back (a correction can answer the question)
  // At "5000 kya hai?", a reply with OTHER numbers ("quantity 5") answers it: the user gave the
  // right value instead, so 5000 is not asked again
  // ...but only if the reply really CHANGED a value with its number ("quantity 5" when it was 4);
  // "quantity 5 hi hai" (already 5) changes nothing, so the asked number is still asked about
  const replyNums = numbersIn(text);
  const changedByReply = entries.some((e, i) => (["quantity", "unit_price", "total", "amount_paid"] as const)
    .some((f) => e[f] != null && e[f] !== state.entries[i]?.[f] && replyNums.has(e[f] as number)));
  const answeredInstead = asked === "number_which" && state.asked.value != null && changedByReply && !replyNums.has(state.asked.value)
    ? [state.asked.value] : [];
  const before = openNumbersOf(state).filter((o) => !back.includes(o.n) && !answeredInstead.includes(o.n));
  const fresh = unusedNumbers(text, entries, back).filter((n) => !before.some((o) => o.n === n)).map((n) => ({ n, voice }));
  const r = await present(user, from, { ...withReply(state, entries, text, waId), conflict, open_numbers: [...before, ...fresh] }, pending, items, "", true);
  // The waiting entry was saved/changed meanwhile (e.g. Save tapped at the same moment):
  // handle this message as a new entry instead of editing a finished one
  if (r === "race") await startNewEntry(user, from, text, waId, "", null, voice);
}

// The reply names the product, the quantity AND an amount itself ("10 bottle 2000"):
// that is a full sale message, not a correction like "rate 250" or "quantity 4".
function isWholeSale(text: string, newE: RawEntry[]): boolean {
  const tx = text.toLowerCase();
  const nums = numbersIn(text);
  return newE.some((n) =>
    !!n.item_words && tx.includes(n.item_words.toLowerCase()) &&
    n.quantity != null && nums.has(n.quantity) &&
    [n.total, n.unit_price, n.amount_paid].some((v) => v != null && v !== n.quantity && nums.has(v))
  );
}

function looksLikeNewSale(oldE: RawEntry[], newE: RawEntry[]): boolean {
  if (oldE.length !== 1 || newE.length !== 1) return false;
  const o = oldE[0], n = newE[0];
  const norm = (x: string | null) => (x ?? "").trim().toLowerCase();
  const itemChanged = norm(n.item_words) !== norm(o.item_words) &&
    !(n.item_candidates ?? []).some((c) => (o.item_candidates ?? []).includes(c));
  const qtyChanged = n.quantity != null && o.quantity != null && n.quantity !== o.quantity;
  return itemChanged && qtyChanged;
}

// Compare the entry before and after a correction, so that changing one number
// never silently changes another:
//  - new rate, same total  -> total is recalculated (rate x quantity)
//  - new total, same rate  -> rate is recalculated (total / quantity)
//  - new quantity, nothing else said:
//      * if the RATE was what the user gave originally -> keep it, total recalculated
//      * if the TOTAL was given originally -> ask "Rate ₹200 hi hai? Total ₹800 hoga"
function reconcile(oldE: RawEntry[], oldS: Sale[], newE: RawEntry[]): { entries: RawEntry[]; conflict: Conflict | null } {
  const entries = clone(newE);
  let conflict: Conflict | null = null;
  if (oldE.length !== entries.length) return { entries, conflict }; // a sale was added/removed: no pairing
  entries.forEach((n, i) => {
    const o = oldE[i], s = oldS[i];
    // Never carry a rate over to a different product
    const sameItem = (n.item_words ?? "").toLowerCase() === (o.item_words ?? "").toLowerCase() ||
      (n.item_candidates ?? []).some((c) => (o.item_candidates ?? []).includes(c));
    if (!sameItem) return;
    const qtyChanged = n.quantity != null && o.quantity != null && n.quantity !== o.quantity;
    const rateNew = n.unit_price != null && n.unit_price !== o.unit_price;
    const totalNew = n.total != null && n.total !== o.total;
    if (rateNew && !totalNew) n.total = null;
    if (totalNew && !rateNew) n.unit_price = null;
    if (qtyChanged && !rateNew && !totalNew) {
      if (o.total == null && o.unit_price != null) {
        n.unit_price = o.unit_price; n.total = null; // the rate was stated: keep it
      } else if (s?.unit_price != null && s?.total != null) {
        n.unit_price = null; n.total = null;         // the total was stated: ask
        conflict ??= {
          index: i, kind: "rate_after_qty", key: "q_rate_after_qty", old_rate: s.unit_price, old_total: s.total,
          params: { qty: n.quantity!, rate: rupees(s.unit_price), total: rupees(n.quantity! * s.unit_price) },
        };
      }
    }
  });
  return { entries, conflict };
}

// ---------------------------------------------------------------------
// Button tap / list choice. ids look like  s:<row>  e:<row>
//   i:<row>:<sale#>:<itemId>   p:<row>:<sale#>:full|part|none   b:<row>:<sale#>:<field>
//   n:<row>:<sale#>:quantity|rate|payment   (r, f, t: see resolveChoice)
//   k:<row>:0:save|cancel     an entry put aside when a new sale came in (see resolveParked)
//   u:<row>:0:save|cancel     owner setup (records.ts)   d:<sale>:0:pick|delete|edit|keep|force  saved sale
//   c:<row>:<sale#>:same|new  same customer?            a:<row>:<sale#>:new  owner adds an unknown item
// ---------------------------------------------------------------------
async function handleChoice(user: User, from: string, id: string, pending: PendingRow | null) {
  const lang = langOf(user);
  const [kind, rowStr, idxStr, value] = id.split(":");
  const rowId = Number(rowStr);

  // Stage 4: owner setup confirmation, and correcting / deleting a saved sale
  if (kind === "u") return await handleSetupChoice(user, lang, from, rowId, value);
  // Owner reset, step 1: [❌ Nahi, rehne do] [⚠️ Haan, aage badho]
  if (kind === "q") return await handleResetChoice(user, lang, from, value);
  // "Kaunse Shivam?" for a khata (h) or a lead source (o:source:name)
  if (kind === "h") return await sendLedger(user, lang, from, id.split(":").slice(3).join(":"), true);
  // A suggested question ("insights" list / nudge buttons), or a question after "Kaunse Shivam?"
  if (kind === "j") return await handleInsightChoice(user, lang, from, id.split(":").slice(3).join(":"), await loadItems(user) ?? []);
  if (kind === "o") return await applySource(user, lang, from, id.split(":").slice(4).join(":"), value);
  if (kind === "x") return await handleExpenseChoice(user, lang, from, rowId, id.split(":").slice(3).join(":"));
  // "Yeh kya hai?" [📦 Stock aaya] [🛒 Sale] [💸 Kharcha]
  if (kind === "z" && ["stock", "sale", "expense"].includes(value)) return await handleEntryType(user, from, value as EntryKind, id.split(":").slice(4).join(":"), pending);
  if (kind === "y") return await handlePaymentChoice(user, lang, from, rowId, id.split(":").slice(3).join(":"));
  if (kind === "g") return await handlePurchaseChoice(user, lang, from, rowId, Number(idxStr), id.split(":").slice(3).join(":"), await loadItems(user) ?? []);
  if (kind === "d") {
    if (value === "edit") {
      await logSignal(user, "correction", { entry_type: "sale", details: { saved_sale_id: rowId, via: "button" } });
      return await startEditSale(user, from, rowId, pending);
    }
    // Chosen from "Kaunsi sale?" with the correction already in the message: applied right away
    if (value === "fix") {
      const fix = readFixRef(id.split(":").slice(4).join(":"));
      if (fix) return await startEditSale(user, from, rowId, pending, fix.change, fix.text, null);
      return await handleFixChoice(user, lang, from, rowId, "pick", await loadItems(user) ?? []);
    }
    return await handleFixChoice(user, lang, from, rowId, value, await loadItems(user) ?? []);
  }

  // "Pichli entry save karein?" [Haan, save] [Cancel]: about an entry put aside, not the waiting one
  if (kind === "k") {
    if (value === "all") return await saveAllParked(user, from, pending);
    if (value === "pick") return await savePreviousByText(user, from, pending); // the list to choose from
    return await resolveParked(user, from, rowId, value, pending);
  }

  // A tap on a button from an older message: refuse politely
  if (!pending || pending.id !== rowId) {
    const { data: old } = await db(user).from("pending_entries").select("status")
      .eq("id", rowId).eq("user_id", user.id).maybeSingle();
    return await sendText(from, t(lang, old?.status === "confirmed" ? "alreadySaved" : "oldButton"), user);
  }

  const state = pending.extracted_json;
  const idx = Number(idxStr);
  if (kind === "s") return await confirm(user, from, pending);
  if (kind === "e") return await askEdit(user, from, pending);
  if (kind === "b") return await editField(user, from, pending, idx, value);
  if (kind === "n") {
    const num = state.asked.value;
    if (value === "ignore" && ["number_which", "unused_number"].includes(state.asked.kind) && num != null) {
      // "Galti se likha": the number is dropped, nothing changes
      const items0 = await loadItems(user) ?? [];
      const open = openNumbersOf(state).filter((o) => o.n !== num);
      return await present(user, from, { ...withReply(state, clone(state.entries), `[mistake ${num}]`, null), open_numbers: open }, pending, items0);
    }
    if (state.asked.kind !== "number_which" || num == null) {
      return await sendText(from, t(lang, "oldButtonShort"), user);
    }
    return await applyNumber(user, from, pending, value, num, null, null);
  }
  // "32 kis sale ka hai?" -> that sale picked: now "32 kya hai?" for it
  if (kind === "m") {
    const num = state.asked.value;
    if (state.asked.kind !== "unused_number" || num == null || !state.entries[idx]) return await sendText(from, t(lang, "oldButtonShort"), user);
    const voice = openNumbersOf(state).find((o) => o.n === num)?.voice ?? false;
    return await present(user, from, {
      ...withReply(state, clone(state.entries), `[sale ${idx + 1}: ${num}]`, null),
      conflict: { index: idx, kind: "number_which", key: "q_number_which", params: { n: num, voice: voice ? 1 : 0 }, value: num },
    }, pending, await loadItems(user) ?? []);
  }

  const items = await loadItems(user);
  if (!items) return await sendText(from, t(lang, "sorry"), user);
  // "Dono ka payment?": all fully paid, or ask sale by sale
  if (kind === "p" && idxStr === "all") return await resolvePaymentAll(user, from, pending, value === "full", null, null, items);
  const entries = clone(state.entries);
  if (!entries[idx]) return await sendText(from, t(lang, "sorry"), user);

  // "Sharma ji (pehle wale)?" [Haan, Sharma ji] [Naya customer]
  if (kind === "c") return await resolveCustomer(user, from, pending, value, null, null);

  // "Kaunsi bottle?" answered: the variant (or "Koi aur": type its name)
  if (kind === "v") {
    if (state.question?.kind !== "variant") return await sendText(from, t(lang, "oldButtonShort"), user);
    if (value === "other") {
      const item = items.find((i) => i.id === state.sales[idx]?.item_id);
      await updateState(user, pending.id, { ...state, asked: { kind: "variant_name", index: idx } });
      return await sendText(from, t(lang, "askVariantName", { item: data(item?.name ?? ""), ex: data((item?.variants ?? []).filter((v) => !v.is_general).slice(0, 2).map((v) => v.name).join(", ")) }), user);
    }
    entries[idx].variant_id = Number(value);
    return await present(user, from, withReply(state, entries, `[variant ${value}]`, null), pending, items);
  }

  // ➕ Naya item (owner): add the unknown item, then carry on with the sale
  if (kind === "a") {
    if (user.role !== "owner") return await sendText(from, t(lang, "ownerOnly"), user);
    const words = entries[idx].item_words ?? "";
    const added = words ? await addItem(user, words, items) : null;
    if (!added) return await sendText(from, t(lang, "sorry"), user);
    entries[idx].item_words = added.name;
    entries[idx].item_candidates = [added.name];
    return await present(user, from, withReply(state, entries, `[new item ${added.name}]`, null), pending,
      await loadItems(user) ?? [...items, added], t(lang, "newItemAdded", { name: data(added.name) }));
  }

  if (kind === "i") {
    const item = items.find((i) => i.id === Number(value));
    if (!item) return await sendText(from, t(lang, "sorry"), user);
    entries[idx].item_words = item.name;        // exact name -> code matches it directly
    entries[idx].item_candidates = [item.name];
    return await present(user, from, withReply(state, entries, `[chose ${item.name}]`, null), pending, items);
  }

  if (kind === "r" || kind === "f" || kind === "t" || kind === "w") return await resolveChoice(user, from, pending, kind, value, null, null);

  if (kind === "p") {
    if (value === "part") {
      // Ask for the amount; the next typed number is used (see NUMBER_ANSWERS)
      await updateState(user, pending.id, { ...state, asked: { kind: "payment_amount", index: idx } });
      return await sendText(from, t(lang, "askAmount"), user);
    }
    if (value === "full") { entries[idx].fully_paid = true; entries[idx].due_date = null; } // nothing left to be due
    else { entries[idx].amount_paid = 0; entries[idx].fully_paid = false; }
    userGavePayment(entries[idx]);
    return await present(user, from, withReply(state, entries, `[payment:${value}]`, null), pending, items);
  }

  return await sendText(from, t(lang, "sorry"), user);
}

// Answers to the bot's own yes/no questions (tapped, or typed haan/nahi)
//   r:<row>:<sale#>:rate|total   quantity changed: keep the rate, or keep the total
//   f:<row>:<sale#>:yes|no       typed the full total after "Kuch baaki hai"
//   t:<row>:<sale#>:yes|no       "500 paid" only: was ₹500 the full total?
//   w:<row>:<sale#>:full|part     said "poora" AND a smaller amount: which is true?
async function resolveChoice(user: User, from: string, pending: PendingRow, kind: string, value: string, text: string | null, waId: string | null) {
  const lang = langOf(user);
  const state = pending.extracted_json;
  const q = state.question;
  const items = await loadItems(user);
  if (!q || !items) return await sendText(from, t(lang, "sorry"), user);
  const entries = clone(state.entries);
  const e = entries[q.index];
  const reply = text ?? `[${kind}:${value}]`;

  if (kind === "r" && q.kind === "rate_after_qty") {
    if (value === "rate") { e.unit_price = q.old_rate ?? null; e.total = null; }
    else { e.total = q.old_total ?? null; e.unit_price = null; }
    return await present(user, from, withReply(state, entries, reply, waId), pending, items);
  }
  if (kind === "f" && q.kind === "full_after_partial") {
    if (value === "yes") {
      e.fully_paid = true; e.due_date = null; userGavePayment(e);
      return await present(user, from, withReply(state, entries, reply, waId), pending, items);
    }
    await updateState(user, pending.id, { ...state, asked: { kind: "payment_amount", index: q.index } });
    return await sendText(from, t(lang, "askAmountAgain"), user);
  }
  if (kind === "w" && q.kind === "full_or_part") {
    if (value === "full") { e.fully_paid = true; e.due_date = null; } // nothing left to be due
    else e.fully_paid = false;                                         // only the amount stated
    userGavePayment(e);
    return await present(user, from, withReply(state, entries, reply, waId), pending, items);
  }
  if (kind === "t" && q.kind === "paid_is_total") {
    if (value === "yes") {
      e.total = e.amount_paid; e.unit_price = null; e.fully_paid = true; userGavePayment(e);
      return await present(user, from, withReply(state, entries, reply, waId), pending, items);
    }
    // Not the total: ask for the rate/total; the paid amount stays as typed
    const next: Conflict = { index: q.index, kind: "price", key: "q_price", params: { qty: e.quantity ?? "", item: state.sales[q.index]?.item_name ?? "" } };
    const shown = questionText(lang, next, items, state.sales);
    await updateState(user, pending.id, { ...state, question: next, asked: { kind: "price", index: q.index }, shown });
    return await sendText(from, shown, user);
  }
  return await sendText(from, t(lang, "oldButtonShort"), user);
}

// ---------------------------------------------------------------------
// Check the entries, store a new waiting row, and show the next step
// ---------------------------------------------------------------------
type BaseState = Pick<PendingState, "entries" | "original_text" | "replies" | "source_message_ids" | "replaces_sale_id" | "payment_each"> &
  { conflict?: Conflict | null; open_numbers?: OpenNumber[] }; // open_numbers left out = keep the previous row's

// Returns "race" if the previous row was no longer waiting (saved or changed by a
// message handled at the same moment): then nothing is sent and the caller decides.
// quietOnRace: the caller handles a "race" itself; otherwise the user is told the entry just changed.
async function present(user: User, from: string, base: BaseState, previous: PendingRow | null, items: Item[], prefix: Localized | "" = "", quietOnRace = false): Promise<"ok" | "race" | "error"> {
  const lang = langOf(user);
  const channel = channelOf(user);
  // Lock each user-given payment to the total it was given for. If the total later
  // changes without new payment words, checkSale ignores the old payment and asks again.
  for (const e of base.entries) {
    if (e.payment_stated && e.paid_for_total == null) {
      const total = checkSale(e, items, channel, user.role === "owner").sale.total;
      if (total != null) e.paid_for_total = total;
    }
  }
  const checks = base.entries.map((e) => checkSale(e, items, channel, user.role === "owner"));
  const sales = checks.map((c) => c.sale);
  // Numbers still to be asked about (dropped once they are used somewhere)
  const open = (base.open_numbers ?? openNumbersOf(previous?.extracted_json))
    .filter((o) => !isNumberUsed({ raw: String(o.n), values: [o.n] }, base.entries));
  // Which question first:
  //  1. a conflict raised by the conversation
  //  2. a missing product or quantity ("Kitne White Mug beche?"), so no line shows "? White Mug"
  //  3. a number that was said/typed but not used ("30000 kya hai?")
  //  4. the first other checkSale question (price, payment, customer...)
  const { conflict, open_numbers: _o, ...rest } = base;
  const fromCheck = (i: number): Conflict | null => {
    const cq = i >= 0 ? checks[i].question : null;
    return cq ? {
      index: i, kind: cq.kind, key: cq.key, params: cq.params,
      ...(cq.options ? { option_ids: cq.options.map((x) => x.id) } : {}),
      ...(cq.variantOptions ? { option_ids: cq.variantOptions.map((x) => x.id) } : {}),
    } : null;
  };
  const basic = checks.findIndex((c) => c.question && ["item", "variant", "quantity"].includes(c.question.kind));
  if (open.length) console.log(`Number(s) ${JSON.stringify(open.map((o) => o.n))} not used yet: asking`);
  let question: Conflict | null = conflict ?? fromCheck(basic) ??
    (open.length ? numberQuestion(open[0], base.entries, base.original_text) : null) ?? fromCheck(checks.findIndex((c) => c.question));

  // Several sales, NONE with its payment: ask ONCE for all ("Dono ka payment?")
  if (question?.kind === "payment" && !conflict && sales.length > 1 && !base.payment_each &&
      checks.every((c) => c.question?.kind === "payment")) {
    question = { index: 0, kind: "payment_all", key: "q_payment_all", params: { n: sales.length, total: rupees(sales.reduce((a, x) => a + (x.total ?? 0), 0)) } };
  }

  // Stage 4: nothing missing -> is the customer an existing one with another spelling?
  // ("Sharmaji" / "sharma" vs "Sharma ji": never two customers for one person)
  if (!question && base.entries.some((e, i) => sales[i].customer_name && e.customer_checked !== sales[i].customer_name)) {
    const customers = await loadCustomers(user);
    for (let i = 0; i < base.entries.length && !question; i++) {
      const e = base.entries[i], name = sales[i].customer_name;
      if (!name || e.customer_checked === name) continue;
      // "Naya customer" was tapped: keep them SEPARATE. A name that looks like an existing
      // customer's must get something added first ("Shivam Aminabad" / "Shivam (2)")
      if (e.customer_new) {
        if (nameClashes(name, customers)) {
          const others = customers.filter((c) => couldBe(name, c.key)).map((c) => c.name).slice(0, 3).join(", ");
          const base = name.replace(/\s*\(\d+\)\s*$/, "").split(/\s+/)[0];
          question = { index: i, kind: "customer_name", key: "q_customer_name", match_name: freeCustomerName(titleCase(name), customers),
            params: { typed: name, others, example: `${titleCase(base)} Aminabad` } };
        } else {
          e.customer_checked = name;
        }
        continue;
      }
      const m = matchCustomer(name, customers);
      if (m?.kind === "several") {
        // More than one customer could be meant: always ask, even if one name matches exactly
        question = { index: i, kind: "customer_pick", key: "q_which_customer", match_names: m.options.map((c) => c.name),
          params: { typed: name, list: m.options.map((c, j) => `${j + 1}. ${c.name}${c.due > 0 ? ` (${rupees(c.due)} ${t(lang, "dueWord")})` : ""}`).join("\n") } };
        (question as Conflict & { dues?: number[] }).dues = m.options.map((c) => c.due);
      } else if (m?.kind === "similar") {
        question = { index: i, kind: "customer_same", key: "q_customer_same", match_name: m.customer.name,
          params: { typed: name, name: m.customer.name, due: m.customer.due > 0 ? rupees(m.customer.due) : "" } };
      } else {
        // Same name (maybe other capitals): use the existing spelling; or a new customer
        const use = m?.customer.name ?? name;
        e.customer_name = use; e.customer_checked = use; sales[i].customer_name = use;
      }
    }
  }
  // Stage 4: warnings on the confirmation (low stock, unusual rate, loss for owners)
  const warnings = question ? [] : await saleWarnings(user, sales, items);

  // After an edit, first show what changed: "Badla: 4 Bottle @ ₹200 = ₹800"
  // ...also whenever a value that was already there changed (a correction at any question)
  const prevSales = previous?.extracted_json.sales ?? [];
  const changedExisting = sales.some((s, i) => prevSales[i] && (["item_name", "quantity", "unit_price", "total", "customer_name"] as const)
    .some((f) => prevSales[i][f] != null && s[f] != null && s[f] !== prevSales[i][f]));
  // "✏️ Update:" only for a REAL correction: after "✏️ Badlo", a value changed at the final Save step,
  // or correction words ("galti ho gayi", "nahi nahi", "rate 95 tha"). Just answering the bot's
  // question ("Kaunsa mug?" -> "white mug") shows the normal summary, with no extra line.
  const lastReply = base.replies.at(-1) ?? "";
  const answeredQuestion = !!previous && !["confirm", "edit"].includes(previous.extracted_json.asked?.kind ?? "confirm");
  const wasEdit = previous && (previous.extracted_json.editing ||
    (changedExisting && (!answeredQuestion || (!lastReply.startsWith("[") && hasCorrectionWords(lastReply)))));
  if (wasEdit) {
    const before = previous!.extracted_json.sales ?? [];
    const changed = sales.filter((s, i) => JSON.stringify(s) !== JSON.stringify(before[i]));
    if (changed.length) prefix = paras(lines(...changed.map((s) => t(lang, "changedLine", { line: shortLine(lang, s) }))), prefix);
  }

  const state: PendingState = {
    ...rest,
    sales,
    open_numbers: open,
    warnings,
    question,
    asked: question ? { kind: question.kind, index: question.index, ...(question.value != null ? { value: question.value } : {}) } : { kind: "confirm", index: -1 },
    shown: "",
    previous_id: previous?.id ?? null,
    // Still in the middle of an edit if a follow-up question comes next, so the answer
    // also starts with "Badla: ..." (e.g. "Rate ₹200 hi hai?" -> tap "Haan, ₹800")
    editing: !!(wasEdit && question),
  };
  state.shown = paras(prefix, stepText(lang, state, items));

  // New row first (its id goes into the buttons), then retire the old one
  const { data: row, error } = await db(user).from("pending_entries")
    .insert({ user_id: user.id, entry_type: "sale", extracted_json: state, status: "awaiting" })
    .select("id").single();
  if (error || !row) {
    console.error("Could not store pending entry:", error);
    await sendText(from, t(lang, "pendingSaveFailed"), user);
    return "error";
  }
  if (previous) {
    // Retire the old row ONLY if it is still waiting
    const { data: retired } = await db(user).from("pending_entries").update({ status: "edited" })
      .eq("id", previous.id).eq("status", "awaiting").select("id");
    if (!retired?.length) {
      console.log(`Pending ${previous.id} changed meanwhile; discarding new row ${row.id}`);
      await setStatus(user, row.id, "expired");
      if (!quietOnRace) await sendText(from, t(lang, "raceChanged"), user);
      return "race";
    }
  }
  await showStep(user, from, row.id, state, prefix, items);
  return "ok";
}

// The text of a question, in the user's language
function questionText(lang: Lang, q: Conflict, items: Item[], sales: Sale[]): Localized {
  const p = { ...q.params };
  if (q.key === "q_item_choice") {
    p.names = items.filter((i) => q.option_ids?.includes(i.id)).map((i) => i.name).join(t(lang, "orWord"));
  }
  if (q.key === "q_item_unknown") p.hint = t(lang, p.owner ? "hintOwnerNewItem" : "hintStaffNewItem");
  if (q.key === "q_paid_but_due") p.date = shortDate(lang, String(p.date_iso));
  if (q.key === "q_number_which" && sales[q.index]) {
    p.line = shortLine(lang, sales[q.index]);
    p.total = askTotalInstead(sales[q.index]) ? 1 : 0;
  }
  return t(lang, q.key, p);
}

// The question (with "Sale 2: " if there are several sales) or the confirmation
function stepText(lang: Lang, state: PendingState, items: Item[], typedFooter = false): Localized {
  const q = state.question;
  if (!q) {
    const footer = typedFooter ? t(lang, state.sales.length > 1 ? "footerTypedMulti" : "footerTyped") : t(lang, "footerButtons");
    return confirmationText(lang, state.sales, footer, (state.warnings ?? []).map((w) => t(lang, w.key, w.params)));
  }
  const label = state.sales.length > 1 && q.key !== "askProduct" && q.kind !== "payment_all" && q.kind !== "unused_number" ? t(lang, "saleNo", { n: q.index + 1 }) : "";
  return cat(label, questionText(lang, q, items, state.sales));
}

// Send the question (with buttons / list where possible) or the confirmation
async function showStep(user: User, from: string, rowId: number, state: PendingState, prefix: Localized | "", items: Item[]) {
  const lang = langOf(user);
  const q = state.question;
  const body = paras(prefix, stepText(lang, state, items));
  const more = t(lang, "allCorrect");
  const btn = (id: string, key: MsgKey, p: Record<string, string | number> = {}): Choice => ({ id, title: t(lang, key, p) });

  if (!q) {
    return await sendButtons(from, body, [btn(`s:${rowId}`, "btnSave"), btn(`e:${rowId}`, "btnEdit")],
      user, paras(prefix, stepText(lang, state, items, true)), more);
  }

  if (q.kind === "item") {
    // In the order given (a guess first)
    const options = (q.option_ids ?? []).map((id) => items.find((i) => i.id === id)).filter((i): i is Item => !!i);
    const choices: Choice[] = options.map((i) => ({ id: `i:${rowId}:${q.index}:${i.id}`, title: data(i.name) }));
    // The owner can add an unknown item right here
    const words = state.entries[q.index]?.item_words;
    if (q.key === "q_item_unknown" && user.role === "owner" && words) {
      choices.push({ id: `a:${rowId}:${q.index}:new`, title: t(lang, "btnNewItem", { words: data(words.slice(0, 14)) }) });
    }
    const fallback = lines(body, data(options.map((i) => i.name).join(", ")), t(lang, "fbItem"));
    if (choices.length <= 3) return await sendButtons(from, body, choices, user, fallback, more);
    return await sendList(from, body, t(lang, "menuItems"), choices, user, fallback);
  }

  // "Kaunsi bottle?": buttons (up to 3) or a list; with many variants, the 8 most-sold +
  // General / mixed + "Koi aur (naam likhiye)"
  if (q.kind === "variant") {
    const item = items.find((i) => i.id === state.sales[q.index]?.item_id);
    const all = (q.option_ids ?? []).map((id) => item?.variants?.find((v) => v.id === id)).filter((v): v is Variant => !!v);
    const general = all.find((v) => v.is_general);
    const named = all.filter((v) => !v.is_general);
    // WhatsApp lists hold at most 10 rows: 8 most-sold + General / mixed + "Koi aur"
    const many = all.length > 10;
    const shown = many ? [...named.slice(0, 8), ...(general ? [general] : [])] : all;
    const choices: Choice[] = shown.map((v) => ({ id: `v:${rowId}:${q.index}:${v.id}`, title: v.is_general ? t(lang, "variantGeneral") : data(v.name.slice(0, 24)) }));
    if (many) choices.push({ id: `v:${rowId}:${q.index}:other`, title: t(lang, "variantOther") });
    const fallback = lines(body, data(all.map((v) => v.name).join(", ")));
    if (choices.length <= 3) return await sendButtons(from, body, choices.map((c) => ({ ...c, title: data(c.title.slice(0, 20)) })), user, fallback, more);
    return await sendList(from, body, t(lang, "menuVariants"), choices, user, fallback);
  }

  if (q.kind === "customer_same") {
    return await sendButtons(from, body, [
      btn(`c:${rowId}:${q.index}:same`, "btnSameCustomer", { name: data(String(q.match_name ?? "").slice(0, 14)) }),
      btn(`c:${rowId}:${q.index}:new`, "btnNewCustomer"),
    ], user, lines(body, t(lang, "fbYesNo")), more);
  }
  if (q.kind === "customer_pick") {
    // "Kaunse Shivam?" one choice per existing customer (with what they owe) + Naya customer
    const names = q.match_names ?? [];
    const dues = (q as Conflict & { dues?: number[] }).dues ?? [];
    const title = (j: number) => data(`${names[j]}${dues[j] > 0 ? ` ${rupees(dues[j])}` : ""}`.slice(0, names.length <= 2 ? 20 : 24));
    const choices = names.slice(0, 9).map((_n, j) => ({ id: `c:${rowId}:${q.index}:pick${j}`, title: title(j) }));
    choices.push(btn(`c:${rowId}:${q.index}:new`, "btnNewCustomer"));
    const fallback = lines(body, t(lang, "fbWhichCustomer"));
    if (choices.length <= 3) return await sendButtons(from, body, choices, user, fallback, more);
    return await sendList(from, body, t(lang, "menuPick"), choices, user, fallback);
  }
  if (q.kind === "customer_name") {
    // A new customer: type a name to tell them apart, or tap the suggested "Shivam (2)"
    return await sendButtons(from, body, [
      { id: `c:${rowId}:${q.index}:name`, title: data(String(q.match_name ?? "").slice(0, 20)) },
    ], user, lines(body, t(lang, "fbCustomerName", { name: data(String(q.match_name ?? "")) })), more);
  }

  if (q.kind === "payment_all") {
    return await sendButtons(from, body, [
      btn(`p:${rowId}:all:full`, "btnAllPaid"),
      btn(`p:${rowId}:all:part`, "btnPaidPart"),
      btn(`p:${rowId}:all:each`, "btnEachSeparately"),
    ], user, lines(body, t(lang, "fbPaymentAll")), more);
  }

  if (q.kind === "payment") {
    return await sendButtons(from, body, [
      btn(`p:${rowId}:${q.index}:full`, "btnPaidFull"),
      btn(`p:${rowId}:${q.index}:part`, "btnPaidPart"),
      btn(`p:${rowId}:${q.index}:none`, "btnPaidNone"),
    ], user, lines(body, t(lang, "fbPayment")), more);
  }

  if (q.kind === "paid_but_due") {
    return await sendButtons(from, body, [
      btn(`p:${rowId}:${q.index}:full`, "btnPaidFull"),
      btn(`p:${rowId}:${q.index}:part`, "btnPaidPart"),
    ], user, lines(body, t(lang, "fbPaidButDue")), more);
  }

  if (q.kind === "rate_after_qty") {
    const qty = state.entries[q.index].quantity ?? 0;
    return await sendButtons(from, body, [
      btn(`r:${rowId}:${q.index}:rate`, "btnKeepRate", { amount: rupees(qty * (q.old_rate ?? 0)) }),
      btn(`r:${rowId}:${q.index}:total`, "btnKeepTotal", { amount: rupees(q.old_total ?? 0) }),
    ], user, lines(body, t(lang, "fbRate")), more);
  }

  if (q.kind === "number_which") {
    // Quantity known but no total/rate: the number is most likely the total, so offer that instead of quantity
    const first = askTotalInstead(state.sales[q.index])
      ? btn(`n:${rowId}:${q.index}:total`, "btnTotal", { amount: rupees(q.value ?? 0) })
      : btn(`n:${rowId}:${q.index}:quantity`, "btnQuantity", { n: q.value ?? "" });
    return await sendList(from, body, t(lang, "menuPick"), [
      first,
      btn(`n:${rowId}:${q.index}:rate`, "btnRate", { amount: rupees(q.value ?? 0) }),
      btn(`n:${rowId}:${q.index}:payment`, "btnPayment", { amount: rupees(q.value ?? 0) }),
      btn(`n:${rowId}:${q.index}:ignore`, q.params.voice ? "btnIgnoreNumberSaid" : "btnIgnoreNumber"),
    ], user, lines(body, t(lang, "fbWhich")));
  }

  if (q.kind === "unused_number") {
    // Which sale is the number for? (then: what is it)
    const rows: Choice[] = state.sales.slice(0, 9).map((s, i) => ({ id: `m:${rowId}:${i}:pick`, title: data(`${i + 1}. ${shortLine(lang, s)}`) }));
    rows.push(btn(`n:${rowId}:0:ignore`, q.params.voice ? "btnIgnoreNumberSaid" : "btnIgnoreNumber"));
    const list = data(state.sales.map((s, i) => `${i + 1}. ${shortLine(lang, s)}`).join("\n"));
    return await sendList(from, lines(body, list), t(lang, "menuPick"), rows, user, lines(body, list, t(lang, "fbWhichSale", { n: q.value ?? "" })));
  }

  if (q.kind === "paid_is_total") {
    const amount = state.entries[q.index].amount_paid ?? 0;
    return await sendButtons(from, body, [
      btn(`t:${rowId}:${q.index}:yes`, "btnYesTotal", { amount: rupees(amount) }),
      btn(`t:${rowId}:${q.index}:no`, "btnNo"),
    ], user, lines(body, t(lang, "fbYesNo")), more);
  }

  if (q.kind === "full_or_part") {
    const e = state.entries[q.index];
    const total = state.sales[q.index]?.total ?? 0;
    return await sendButtons(from, body, [
      btn(`w:${rowId}:${q.index}:full`, "btnFullIs", { amount: rupees(total) }),
      btn(`w:${rowId}:${q.index}:part`, "btnOnlyIs", { amount: rupees(e.amount_paid ?? 0) }),
    ], user, lines(body, t(lang, "fbFullOrPart")), more);
  }

  if (q.kind === "full_after_partial") {
    return await sendButtons(from, body, [
      btn(`f:${rowId}:${q.index}:yes`, "btnYesFull"),
      btn(`f:${rowId}:${q.index}:no`, "btnNoChangeAmount"),
    ], user, lines(body, t(lang, "fbYesNo")), more);
  }

  return await sendText(from, body, user); // quantity, price, totals, customer: typed answer
}

// ---------------------------------------------------------------------
// Save (confirm) and edit
// ---------------------------------------------------------------------
async function confirm(user: User, from: string, pending: PendingRow) {
  const lang = langOf(user);
  const state = pending.extracted_json;
  if (state.question) {
    // Still missing something: ask again instead of saving
    return await present(user, from, { ...state, conflict: state.question }, pending, await loadItems(user) ?? [], t(lang, "beforeSave"));
  }
  if (isOldTestEntry(pending)) {
    await cancelIfWaiting(user, pending.id);
    return await sendText(from, t(lang, "oldTestEntry"), user);
  }
  // Stage 4: one database transaction writes the sale(s), stock, dues; a double tap saves nothing twice
  const items = await loadItems(user) ?? [];
  const r = await saveEntry(user, lang, pending.id, state, items);
  if (r.status === "already") return await sendText(from, t(lang, "alreadySaved"), user);
  if (r.status === "error") return await sendText(from, t(lang, "pendingSaveFailed"), user);
  const summary = state.sales.map((s) => saleLine(lang, s)).join("\n\n");
  await sendText(from, paras(t(lang, "confirmed", { summary, stock: r.stock }), state.replaces_sale_id ? t(lang, "fixReplaced") : ""), user);
  await maybeNudge(user, lang, from);
}

// "Dono ka payment?": [Sab poora mila] -> every sale fully paid; otherwise ask sale by sale
async function resolvePaymentAll(user: User, from: string, pending: PendingRow, allFull: boolean, text: string | null, waId: string | null, items: Item[]) {
  const state = pending.extracted_json;
  if (state.question?.kind !== "payment_all") return await sendText(from, t(langOf(user), "oldButtonShort"), user);
  const entries = clone(state.entries);
  if (allFull) for (const e of entries) { e.fully_paid = true; e.due_date = null; userGavePayment(e); }
  return await present(user, from, { ...withReply(state, entries, text ?? `[payment all ${allFull ? "full" : "each"}]`, waId), payment_each: !allFull }, pending, items);
}

// The customer questions:
//   same     "Sharma ji (pehle wale)?" yes -> the existing customer's name
//   pickN    "Kaunse Shivam?" -> that existing customer
//   new      "Naya customer" -> kept separate (present() asks for a distinguishing name if needed)
//   name     the suggested new name ("Shivam (2)");  typed:X  the name the user typed
async function resolveCustomer(user: User, from: string, pending: PendingRow | null, choice: string, text: string | null, waId: string | null) {
  const lang = langOf(user);
  const state = pending?.extracted_json;
  const q = state?.question;
  if (!pending || !state || !q || !["customer_same", "customer_pick", "customer_name"].includes(q.kind)) return await sendText(from, t(lang, "oldButtonShort"), user);
  const entries = clone(state.entries);
  const e = entries[q.index];
  const said = e.customer_typed ?? e.customer_name ?? undefined;
  const existing = (name: string) => { e.customer_name = name; e.customer_checked = name; e.customer_new = undefined; };
  if (choice === "same" && q.kind === "customer_same" && q.match_name) existing(q.match_name);
  else if (choice.startsWith("pick") && q.kind === "customer_pick") {
    const name = q.match_names?.[Number(choice.slice(4))];
    if (!name) return await sendText(from, t(lang, "oldButtonShort"), user);
    existing(name);
  } else if (choice === "new" && q.kind !== "customer_name") {
    e.customer_new = true;
    e.customer_checked = undefined;
  } else if (choice === "name" && q.kind === "customer_name" && q.match_name) {
    e.customer_name = q.match_name; e.customer_new = true; e.customer_checked = undefined;
  } else if (choice.startsWith("typed:") && q.kind === "customer_name") {
    e.customer_name = titleCase(choice.slice(6)); e.customer_new = true; e.customer_checked = undefined;
  } else return await sendText(from, t(lang, "oldButtonShort"), user);
  e.customer_typed = said;
  return await present(user, from, withReply(state, entries, text ?? `[customer ${choice}]`, waId), pending, await loadItems(user) ?? []);
}

// "✏️ Badlo" on a SAVED sale: a new waiting entry with the sale's values; the old sale is
// replaced only when this one is saved (in the same transaction)
// change: the corrected values from a plain-words correction ("4 bottle thi, 3 nahi"), applied with
// the usual rules (only numbers in the message; a changed quantity never silently changes the rate)
async function startEditSale(user: User, from: string, saleId: number, pending: PendingRow | null,
  change: RawEntry | null = null, text = "", waId: string | null = null) {
  const lang = langOf(user);
  const items = await loadItems(user) ?? [];
  const got = await saleForEdit(user, saleId, items);
  if (!got) return await sendText(from, t(lang, "fixNotAllowed"), user);
  const s = got.sale;
  // An entry already waiting is set aside (finished) or cancelled with a notice, as for a new sale
  let prefix: Localized | "" = "";
  let askAfter = false;
  if (pending) {
    const rs = pending.extracted_json;
    const complete = !rs.question && (rs.sales ?? []).length > 0;
    if (await parkIfWaiting(user, pending, complete)) {
      if (complete) askAfter = true;
      else prefix = t(lang, "cancelledPrevious", { old: (rs.sales ?? []).map((x) => shortLine(lang, x)).join("; ") });
    }
  }
  const baseName = items.find((i) => i.id === s.item_id)?.name ?? s.item_name ?? "";
  const e = {
    entry_type: "sale", item_words: baseName, item_candidates: [baseName], variant_id: s.variant_id ?? undefined, quantity: s.quantity,
    unit_price: s.unit_price, total: s.total, amount_paid: s.amount_paid, fully_paid: (s.balance_due ?? 0) <= 0,
    payment_stated: true, paid_for_total: s.total, due_date: s.due_date, sale_date: s.sale_date,
    customer_name: s.customer_name, customer_phone: s.customer_phone, channel: s.channel === "walk_in" ? "walk_in" : null,
    notes: s.notes, customer_checked: s.customer_name ?? undefined,
  } as RawEntry;
  let entries = [e];
  let conflict: Conflict | null = null;
  if (change) {
    const merged = { ...e } as Record<string, unknown>;
    for (const f of ["quantity", "unit_price", "total", "amount_paid", "fully_paid", "balance", "customer_name", "due_day", "due_month", "due_in_days", "due_date", "variant_words", "notes"]) {
      const v = (change as unknown as Record<string, unknown>)[f];
      if (v != null) merged[f] = v;
    }
    const guarded = guardCorrection([e], [merged as unknown as RawEntry], text);
    const channel = channelOf(user);
    const r = reconcile([e], [checkSale(e, items, channel, user.role === "owner").sale], guarded);
    entries = r.entries; conflict = r.conflict;
    // Only the rate / quantity / total changed ("rate 35 tha"): the payment stays as it was saved
    // ("poora mila" stays poora; a part payment keeps its rupees, so only the baaki changes)
    const c = change as unknown as Record<string, unknown>;
    if (!conflict && entries.length === 1 && c.amount_paid == null && c.fully_paid == null && c.balance == null) {
      const n = entries[0];
      n.payment_stated = true; n.balance = null; n.paid_for_total = null;
      n.fully_paid = e.fully_paid; n.amount_paid = e.fully_paid ? null : e.amount_paid;
      if (e.fully_paid) n.due_date = null;
    }
  }
  // The correction was in the message: show what it becomes ("✏️ Update: 20 Pen @ ₹35 = ₹700") for Save
  const after = change && !conflict ? checkSale(entries[0], items, channelOf(user), user.role === "owner").sale : null;
  const applied = after && JSON.stringify(after) !== JSON.stringify(checkSale(e, items, channelOf(user), user.role === "owner").sale);
  const head = applied ? t(lang, "changedLine", { line: shortLine(lang, after) }) : t(lang, "fixEditing", { line: shortLine(lang, s) });
  await present(user, from, {
    entries, original_text: `[saved sale ${saleId}]`, replies: text ? [text] : [], source_message_ids: waId ? [waId] : [], open_numbers: [],
    replaces_sale_id: saleId, conflict,
  }, null, items, paras(prefix, head));
  if (askAfter) await askAboutParked(user, from);
}

// "Badlo": show a menu of what can be changed
async function askEdit(user: User, from: string, pending: PendingRow) {
  const lang = langOf(user);
  const state = pending.extracted_json;
  const multi = state.sales.length > 1;
  await logSignal(user, "edit", { entry_type: "sale", original: state.original_text, reading: state.sales, pending_entry_id: pending.id });
  await updateState(user, pending.id, { ...state, asked: { kind: "edit", index: multi ? -1 : 0 }, editing: true, shown: t(lang, "editBody") });
  const rows: Choice[] = multi
    ? [...state.sales.map((s, i) => ({ id: `b:${pending.id}:${i}:pick`, title: t(lang, "saleRow", { n: i + 1, item: s.item_name ?? "" }) })),
       { id: `b:${pending.id}:0:cancel`, title: t(lang, "fieldCancel") }]
    : EDIT_FIELDS.map((f) => ({ id: `b:${pending.id}:0:${f.key}`, title: t(lang, f.title) }));
  await sendList(from, t(lang, "editBody"), t(lang, "menuChoose"), rows, user, t(lang, "editFallback"));
}

// One field chosen from the Badlo menu (or typed as a word): ask only for that field
async function editField(user: User, from: string, pending: PendingRow, idx: number, field: string) {
  const lang = langOf(user);
  const state = pending.extracted_json;
  const sale = state.sales[idx];
  if (!sale) return await sendText(from, t(lang, "sorry"), user);
  const base = { ...state, editing: true };

  if (field === "pick") {
    // Several sales: now show the field menu for the chosen one
    await updateState(user, pending.id, { ...base, asked: { kind: "edit", index: idx } });
    const rows = EDIT_FIELDS.map((f) => ({ id: `b:${pending.id}:${idx}:${f.key}`, title: t(lang, f.title) }));
    return await sendList(from, t(lang, "editSaleBody", { n: idx + 1, line: shortLine(lang, sale) }), t(lang, "menuChoose"), rows, user, t(lang, "editFallback"));
  }
  if (field === "cancel") {
    const cancelled = await cancelIfWaiting(user, pending.id);
    return await sendText(from, t(lang, cancelled ? "entryCancelled" : "alreadySaved"), user);
  }
  if (field === "product") {
    const items = await loadItems(user);
    if (!items) return await sendText(from, t(lang, "sorry"), user);
    const question: Conflict = { index: idx, kind: "item", key: "askProduct", params: {}, option_ids: items.map((i) => i.id) };
    const next = { ...base, question, asked: { kind: "item", index: idx }, shown: t(lang, "askProduct") };
    await updateState(user, pending.id, next);
    return await showStep(user, from, pending.id, next, "", items);
  }
  if (field === "payment") {
    if (sale.total == null) return await sendText(from, t(lang, "needRateFirst"), user);
    const question: Conflict = { index: idx, kind: "payment", key: "q_payment", params: { total: rupees(sale.total) } };
    const next = { ...base, question, asked: { kind: "payment", index: idx }, shown: t(lang, "q_payment", question.params) };
    await updateState(user, pending.id, next);
    return await showStep(user, from, pending.id, next, "", []);
  }
  const prompts: Record<string, [string, Localized]> = {
    quantity: ["edit_quantity", t(lang, "askEditQuantity", { item: sale.item_name ?? "" })],
    rate: ["edit_rate", t(lang, "askEditRate", { item: sale.item_name ?? "" })],
    customer: ["edit_customer", t(lang, "askEditCustomer")],
  };
  const pr = prompts[field];
  if (!pr) return await sendText(from, t(lang, "sorry"), user);
  await updateState(user, pending.id, { ...base, asked: { kind: pr[0], index: idx }, shown: pr[1] });
  return await sendText(from, pr[1], user);
}

// A bare number after Badlo / on the confirmation screen: ask what it is
async function askWhichNumber(user: User, from: string, pending: PendingRow, num: number) {
  const lang = langOf(user);
  const state = pending.extracted_json;
  if (state.sales.length > 1) {
    // Which sale first (a list), then what it is
    const text = t(lang, "q_unused_number", { n: num, voice: 0 });
    const list = data(state.sales.map((s, i) => `${i + 1}. ${shortLine(lang, s)}`).join("\n"));
    await updateState(user, pending.id, { ...state, editing: true, asked: { kind: "unused_number", index: 0, value: num }, shown: lines(text, list) });
    const rows: Choice[] = state.sales.slice(0, 9).map((s, i) => ({ id: `m:${pending.id}:${i}:pick`, title: data(`${i + 1}. ${shortLine(lang, s)}`) }));
    rows.push({ id: `n:${pending.id}:0:ignore`, title: t(lang, "btnIgnoreNumber") });
    return await sendList(from, lines(text, list), t(lang, "menuPick"), rows, user, lines(text, list, t(lang, "fbWhichSale", { n: num })));
  }
  const text = t(lang, "numberWhich", { n: num });
  await updateState(user, pending.id, { ...state, editing: true, asked: { kind: "number_which", index: 0, value: num }, shown: text });
  await sendList(from, text, t(lang, "menuPick"), [
    { id: `n:${pending.id}:0:quantity`, title: t(lang, "btnQuantity", { n: num }) },
    { id: `n:${pending.id}:0:rate`, title: t(lang, "btnRate", { amount: rupees(num) }) },
    { id: `n:${pending.id}:0:payment`, title: t(lang, "btnPayment", { amount: rupees(num) }) },
    { id: `n:${pending.id}:0:ignore`, title: t(lang, "btnIgnoreNumber") },
  ], user, lines(text, t(lang, "fbWhich")));
}

// Put a number into one field, then show the result (with the usual code checks)
async function applyNumber(user: User, from: string, pending: PendingRow, field: string, num: number, text: string | null, waId: string | null) {
  const lang = langOf(user);
  const state = pending.extracted_json;
  const idx = Math.max(state.asked.index, 0);
  const items = await loadItems(user);
  if (!items) return await sendText(from, t(lang, "sorry"), user);
  const entries = clone(state.entries);
  const e = entries[idx];
  if (!e) return await sendText(from, t(lang, "sorry"), user);
  const reply = text ?? `[${field} ${num}]`;
  const base = { ...state, editing: true };

  if (field === "payment") {
    e.amount_paid = num; e.fully_paid = false; userGavePayment(e);
    return await present(user, from, withReply(base, entries, reply, waId), pending, items);
  }
  if (field === "total") {
    e.total = num; e.unit_price = null;
    return await present(user, from, withReply(base, entries, reply, waId), pending, items);
  }
  if (field === "rate") {
    e.unit_price = num; e.total = null;
    return await present(user, from, withReply(base, entries, reply, waId), pending, items);
  }
  // quantity: keep the stated rate, or ask "Rate ₹200 hi hai?" if the total was stated
  e.quantity = Math.round(num);
  const { entries: fixed, conflict } = reconcile(state.entries, state.sales, entries);
  return await present(user, from, { ...withReply(base, fixed, reply, waId), conflict }, pending, items);
}

// The sale has its quantity but no total and no rate yet
const askTotalInstead = (s: Sale | undefined) => !!s && s.quantity != null && s.total == null && s.unit_price == null;

// A typed field name in any language ("rate", "पेमेंट", "Quantity")
function fieldFromWord(word: string): string | null {
  return EDIT_FIELDS.find((f) => f.words.includes(word) || LANGS.some((l) => t(l, f.title).toLowerCase() === word))?.key ?? null;
}

// ---------------------------------------------------------------------
// Small database helpers
// ---------------------------------------------------------------------

// The user's waiting entry (newest, under 24 hours old). Older waiting rows, and rows
// in an older storage format, are marked "expired" (owner's nightly report, Stage 7).
async function getAwaiting(user: User): Promise<PendingRow | null> {
  const { data: rows0, error } = await db(user).from("pending_entries")
    .select("id, extracted_json, created_at")
    .eq("user_id", user.id).eq("status", "awaiting").eq("entry_type", "sale") // (owner setup rows are separate)
    .order("id", { ascending: false });
  if (error) {
    console.error("Could not load pending entries:", error);
    return null;
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const rows = (rows0 ?? []) as PendingRow[];
  const usable = (r: PendingRow) => !isOldTestEntry(r) && Array.isArray(r.extracted_json?.entries) &&
    (r.extracted_json.question == null || typeof r.extracted_json.question.key === "string");
  const current = rows.find((r) => new Date(r.created_at).getTime() >= cutoff && usable(r)) ?? null;
  const toExpire = rows.filter((r) => r !== current).map((r) => r.id);
  if (toExpire.length) {
    await db(user).from("pending_entries").update({ status: "expired" }).in("id", toExpire).eq("status", "awaiting");
  }
  return current;
}

// Cancel a waiting entry. Only touches it if it is STILL waiting, so an entry
// that was just saved (e.g. Save tapped at the same moment) is never undone.
// Returns true if it really was cancelled.
async function cancelIfWaiting(user: User, id: number): Promise<boolean> {
  const { data: rows, error } = await db(user).from("pending_entries").update({ status: "expired" })
    .eq("id", id).eq("status", "awaiting").select("id");
  if (error) console.error(`Could not cancel pending ${id}:`, error);
  return (rows?.length ?? 0) > 0;
}

async function setStatus(user: User, id: number, status: string) {
  const { error } = await db(user).from("pending_entries").update({ status }).eq("id", id);
  if (error) console.error(`Could not set pending ${id} to ${status}:`, error);
}

async function updateState(user: User, id: number, state: PendingState) {
  const { error } = await db(user).from("pending_entries").update({ extracted_json: state }).eq("id", id);
  if (error) console.error(`Could not update pending ${id}:`, error);
}

// Items with their other names and their variants (stock + cost live on the variant), and how
// often each variant was sold (most-sold first in "Kaunsi bottle?"). Cost never goes to the AI.
async function loadItems(user: User): Promise<Item[] | null> {
  const [{ data: rows, error }, { data: vrows, error: vErr }, { data: sold }] = await Promise.all([
    db(user).from("items").select("id, name, category, aliases, pack_sizes").order("id"),
    db(user).from("variants").select("id, item_id, name, is_general, cost_price, stock_qty, stock_set_at, active").order("id"),
    db(user).from("sales").select("variant_id, status").eq("status", "active"),
  ]);
  if (error || vErr) {
    console.error("Could not load items:", error ?? vErr);
    return null;
  }
  const counts = new Map<number, number>();
  for (const r of sold ?? []) if (r.variant_id) counts.set(r.variant_id, (counts.get(r.variant_id) ?? 0) + 1);
  // deno-lint-ignore no-explicit-any
  const variants: Variant[] = ((vrows ?? []) as any[]).map((v) => ({
    ...v, cost_price: v.cost_price != null ? Number(v.cost_price) : null, sold_count: counts.get(v.id) ?? 0,
  }));
  // deno-lint-ignore no-explicit-any
  return ((rows ?? []) as any[]).map((i) => ({ ...i, aliases: i.aliases ?? [], variants: variants.filter((v) => v.item_id === i.id) }));
}

// ---------------------------------------------------------------------
// Tiny helpers
// ---------------------------------------------------------------------
function withReply(state: PendingState, entries: RawEntry[], reply: string, waId: string | null): BaseState {
  return {
    entries,
    original_text: state.original_text,
    replies: [...state.replies, reply],
    source_message_ids: waId ? [...state.source_message_ids, waId] : state.source_message_ids,
    ...(state.replaces_sale_id ? { replaces_sale_id: state.replaces_sale_id } : {}),
    ...(state.payment_each ? { payment_each: true } : {}),
  };
}

// The user just stated the payment (button tap or typed answer): it counts, for the current total
function userGavePayment(e: RawEntry) {
  e.payment_stated = true;
  e.full_word_conflict = false; // the user has just said which one is true
  e.balance = null;              // an older "500 baaki" no longer applies
  e.advance = false;
  e.paid_for_total = null; // re-locked to the total in present()
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/[.!?।,]+$/u, "").replace(/\s+/g, " ");
}

// "2000", "₹2,000", "Rs 2000", "2000 rupaye", "२०००", "do hazaar" -> 2000. Anything else -> null.
function parseNumber(text: string): number | null {
  const tx = wordsToDigits(text.trim()).text;
  const m = tx.match(/^(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(?:rs|rupees?|rupaye|rupay|रुपये|रुपए|रु)?\.?$/iu);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}
