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
// "✅ Save" only marks the entry "confirmed"; writing the actual sale and
// reducing stock is Stage 4.
// =====================================================================

import { supabase } from "./db.ts";
import { type Choice, sendButtons, sendList, sendText } from "./whatsapp.ts";
import {
  checkSale, confirmationText, correctEntries, extractEntries, guardCorrection, keepStatedNumbers,
  mentionsProductAndQuantity, numbersIn, unusedNumbers,
  type Item, type QuestionKind, type RawEntry, rupees, type Sale, saleLine, shortLine,
} from "./extract.ts";
import { GeminiBusyError } from "./gemini.ts";

export type User = { id: number; name: string; role: string };

// What we keep in pending_entries.extracted_json
interface PendingState {
  entries: RawEntry[];          // the sale(s), only values the user actually stated
  sales: Sale[];                // after our code checks (what the user was shown)
  // option_ids: for an "item" question, the products offered as buttons/list.
  // old_rate / old_total: for "rate_after_qty", the values shown before the quantity changed.
  question: (Conflict & { option_ids?: number[] }) | null;
  // What the bot is waiting for: a question kind, "payment_amount" (after
  // "Kuch baaki hai"), "edit" (after "Badlo"), or "confirm".
  // value: for "number_which", the bare number we're asking about
  asked: { kind: string; index: number; value?: number };
  editing?: boolean;            // true after "Badlo": the next change shows "Badla: ..." first
  shown: string;                // last text shown to the user (context for Gemini)
  original_text: string;
  replies: string[];            // the user's later typed replies, in order
  source_message_ids: string[]; // WhatsApp ids of every message that built this entry
  previous_id: number | null;   // the row this one replaced
}
interface PendingRow { id: number; extracted_json: PendingState; created_at: string }

// A question raised by the conversation itself (not by checkSale), when an answer
// would otherwise silently change or contradict something.
interface Conflict { index: number; kind: QuestionKind; text: string; old_rate?: number; old_total?: number; value?: number }

// Which channel a sale belongs to, from who sent it (CLAUDE.md rule)
const DEFAULT_CHANNEL: Record<string, string> = {
  owner: "owner_direct",
  sales_stock: "dhruv_direct",
  accounts: "walk_in",
};

// Entry types that come in later stages, and owner-only types
const LATER_STAGE: Record<string, string> = {
  stock_received: "Stock aane ki entry",
  expense: "Kharcha (expense) entry",
  payment_received: "Payment aane ki entry",
  stock_correction: "Stock count sahi karna",
  question: "Report ke sawaal",
  setup: "Item / price setup",
};
const OWNER_ONLY = ["stock_correction", "question", "setup"];
const EXAMPLE = '"25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh"';
const SORRY = "Maaf kijiye, abhi kuch problem hai. Thodi der mein dobara bhejiye.";
const BUSY = "AI abhi busy hai 🙏 1-2 minute baad message dobara bhejiye.";

// Typed backups for the buttons
const YES = new Set(["1", "haan", "han", "ha", "haa", "haan ji", "haanji", "ji", "ji haan", "yes", "y", "ok", "okay", "okk",
  "save", "sahi", "sahi hai", "theek", "thik", "theek hai", "thik hai", "done", "confirm", "✅", "👍",
  "हाँ", "हां", "हा", "जी", "जी हाँ", "ठीक", "ठीक है", "सही", "सही है"]);
const NO = new Set(["2", "nahi", "nahin", "nai", "na", "no", "n", "badlo", "badal do", "badalna", "edit", "change", "galat",
  "नहीं", "नही", "ना", "बदलो", "गलत", "✏️"]);

// Questions where a plain number is the answer (handled in code, no AI)
const NUMBER_ANSWERS = ["quantity", "total_mismatch", "payment", "payment_amount", "overpaid"];

// After "Badlo": a menu (no numbered-looking examples, so "4" can't be mistaken for option 4)
const EDIT_BODY = 'Kya badalna hai? Neeche "Chuniye" dabaiye.\nYa poori baat likh dijiye, jaise: 2000 mila, baaki 5 tarikh tak';
const EDIT_FIELDS: { key: string; title: string; words: string[] }[] = [
  { key: "product", title: "Product", words: ["product", "item", "saman", "maal", "प्रोडक्ट", "आइटम"] },
  { key: "quantity", title: "Quantity", words: ["quantity", "qty", "kitne", "piece", "pcs", "मात्रा", "कितने"] },
  { key: "rate", title: "Rate", words: ["rate", "price", "daam", "दाम", "रेट"] },
  { key: "customer", title: "Customer", words: ["customer", "naam", "grahak", "कस्टमर", "नाम"] },
  { key: "payment", title: "Payment", words: ["payment", "paisa", "paise", "पेमेंट"] },
  { key: "cancel", title: "Poori entry cancel karo", words: ["cancel", "cancel karo", "hatao", "रद्द", "कैंसल"] },
];

// ---------------------------------------------------------------------
// Entry point: a message from a registered user (already logged).
// ---------------------------------------------------------------------
// deno-lint-ignore no-explicit-any
export async function handleUserMessage(user: User, from: string, msg: any) {
  const pending = await getAwaiting(user.id);

  // Button tap or list choice
  if (msg.type === "interactive") {
    const reply = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
    if (reply?.id) return await handleChoice(user, from, String(reply.id), pending);
    return await sendText(from, `Samajh nahi aaya 🙏 Sale aise bhejiye:\n${EXAMPLE}`, user.id);
  }

  // Voice notes come in step 3.4, photos in 3.5
  const text: string = (msg.text?.body ?? "").trim();
  if (msg.type !== "text" || !text) {
    const what = msg.type === "audio" ? "Voice note" : msg.type === "image" ? "Photo" : "Yeh message";
    return await sendText(from, `${what} abhi samajh nahi sakta (jaldi aayega). Abhi sale text mein bhejiye, jaise:\n${EXAMPLE}`, user.id);
  }

  if (pending) return await handleReplyText(user, from, text, msg.id, pending);
  return await startNewEntry(user, from, text, msg.id, "");
}

// ---------------------------------------------------------------------
// A brand-new message (nothing waiting)
// ---------------------------------------------------------------------
async function startNewEntry(user: User, from: string, text: string, waId: string, prefix: string) {
  const items = await loadItems();
  if (!items) return await sendText(from, SORRY, user.id);

  let entries: RawEntry[];
  try {
    entries = keepStatedNumbers(await extractEntries([{ text }], { userName: user.name, role: user.role, items }), text);
  } catch (err) {
    console.error("Extraction failed:", err);
    return await sendText(from, err instanceof GeminiBusyError ? BUSY : SORRY, user.id);
  }
  console.log("Extracted:", JSON.stringify(entries));

  const sales = entries.filter((e) => e.entry_type === "sale");
  const others = entries.filter((e) => e.entry_type !== "sale");

  if (sales.length === 0) {
    const first = others[0]?.entry_type ?? "unknown";
    let reply: string;
    if (OWNER_ONLY.includes(first) && user.role !== "owner") reply = "Yeh sirf owner kar sakte hain.";
    else if (LATER_STAGE[first]) reply = `${LATER_STAGE[first]} jaldi aayegi. Abhi sirf sale bhej sakte hain, jaise:\n${EXAMPLE}`;
    else reply = `Samajh nahi aaya 🙏 Sale aise bhejiye:\n${EXAMPLE}`;
    return await sendText(from, prefix + reply, user.id);
  }

  const note = others.length ? "(Is message mein sale ke alawa bhi kuch tha; woh abhi save nahi hoga.)\n\n" : "";
  await present(user, from, {
    entries: sales, original_text: text, replies: [], source_message_ids: [waId],
    conflict: unusedNumberQuestion(text, sales, items, user),
  }, null, items, prefix + note);
}

// HARD RULE: a typed number that ended up nowhere is asked about, never dropped silently
function unusedNumberQuestion(text: string, entries: RawEntry[], items: Item[], user: User): Conflict | null {
  const unused = unusedNumbers(text, entries);
  if (!unused.length) return null;
  const n = unused[0];
  console.log(`Typed number(s) ${JSON.stringify(unused)} not used: asking`);
  if (entries.length > 1) {
    return { index: 0, kind: "unused_number", text: `Aapne ${n} likha tha. Yeh kis sale ka aur kya hai? Likh ke bataiye.` };
  }
  const sale = checkSale(entries[0], items, DEFAULT_CHANNEL[user.role] ?? "owner_direct", user.role === "owner").sale;
  return { index: 0, kind: "number_which", value: n, text: `${shortLine(sale)}\nAapne ${n} bhi likha tha. ${n} kya hai: quantity, rate ya payment?` };
}

// HARD RULE: a message that names its own product + quantity is a NEW sale. The waiting
// entry is cancelled (only if still waiting) and the user is told exactly what was cancelled.
async function replaceWithNewSale(user: User, from: string, pending: PendingRow, text: string, waId: string) {
  const old = (pending.extracted_json.sales ?? []).map((s) => shortLine(s)).join("; ");
  const cancelled = await cancelIfWaiting(pending.id);
  const note = cancelled ? `Pichli entry (${old}) save nahi hui thi, cancel kar di.\n\n` : "";
  console.log(`New sale while pending ${pending.id} was waiting: ${cancelled ? "cancelled it" : "it was already finished"}`);
  return await startNewEntry(user, from, text, waId, note);
}

// ---------------------------------------------------------------------
// Typed reply while an entry is waiting
// ---------------------------------------------------------------------
async function handleReplyText(user: User, from: string, text: string, waId: string, pending: PendingRow) {
  const state = pending.extracted_json;
  const word = normalize(text);
  const qk = state.question?.kind;

  // FIRST, at any question: a message with its own product + quantity is a new sale
  if (mentionsProductAndQuantity(text, await loadItems() ?? [])) {
    return await replaceWithNewSale(user, from, pending, text, waId);
  }

  // 0. Typed "haan"/"nahi" to the bot's own yes/no questions
  if (qk === "rate_after_qty" && YES.has(word)) return await resolveChoice(user, from, pending, "r", "rate", text, waId);
  if (qk === "full_after_partial" && YES.has(word)) return await resolveChoice(user, from, pending, "f", "yes", text, waId);
  if (qk === "full_after_partial" && NO.has(word)) return await resolveChoice(user, from, pending, "f", "no", text, waId);
  if (qk === "paid_is_total" && YES.has(word)) return await resolveChoice(user, from, pending, "t", "yes", text, waId);
  if (qk === "paid_is_total" && NO.has(word)) return await resolveChoice(user, from, pending, "t", "no", text, waId);

  const num = parseNumber(text);
  const asked = state.asked.kind;

  // 0b. Edit mode (after Badlo or on the confirmation screen)
  if (asked === "edit_customer") {
    const entries = clone(state.entries);
    entries[state.asked.index].customer_name = text.trim();
    return await present(user, from, withReply(state, entries, text, waId), pending, await loadItems() ?? []);
  }
  if (asked === "edit_quantity" || asked === "edit_rate") {
    if (num == null) return await sendText(from, "Sirf number likhiye (jaise 4).", user.id);
    return await applyNumber(user, from, pending, asked === "edit_quantity" ? "quantity" : "rate", num, text, waId);
  }
  if (asked === "number_which") {
    // Typed answer to "4 kya hai?": quantity / rate / payment
    const f = fieldFromWord(word);
    if (f === "quantity" || f === "rate" || f === "payment") {
      return await applyNumber(user, from, pending, f, state.asked.value!, text, waId);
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
    else if (state.asked.kind === "payment_amount" && total != null && num === total) {
      // Contradiction: "Kuch baaki hai" was tapped, but the full total was typed. Ask.
      return await present(user, from, {
        ...withReply(state, entries, text, waId),
        conflict: { index: idx, kind: "full_after_partial", text: `Aapne "Kuch baaki hai" dabaya, par ${rupees(num)} to poora total hai. Poora mil gaya?` },
      }, pending, await loadItems() ?? []);
    } else { e.amount_paid = num; e.fully_paid = false; userGavePayment(e); } // payment, payment_amount, overpaid
    const r = await present(user, from, withReply(state, entries, text, waId), pending, await loadItems() ?? [], "", true);
    if (r === "race") return await startNewEntry(user, from, text, waId, "");
    return;
  }

  // 2. Typed backups for the buttons
  if (YES.has(word)) return await confirm(user, from, pending);
  if (NO.has(word)) return await askEdit(user, from, pending);

  // 3. Anything else: ask Gemini to apply it to the waiting entry
  const items = await loadItems();
  if (!items) return await sendText(from, SORRY, user.id);
  let result;
  try {
    result = await correctEntries([{ text }], {
      userName: user.name, role: user.role, items,
      originalText: [state.original_text, ...state.replies].join("\n"),
      entries: state.entries,
      shownToUser: state.shown,
    });
  } catch (err) {
    console.error("Correction failed:", err);
    return await sendText(from, err instanceof GeminiBusyError ? BUSY : SORRY, user.id);
  }
  console.log("Correction:", JSON.stringify(result));

  // A separate new message (Gemini says so, or the message on its own names a product +
  // a quantity that the user really typed): cancel the waiting entry, start fresh
  const alone = result.messageAlone;
  const aloneIsSale = !!alone.item_words && alone.quantity != null && numbersIn(text).has(alone.quantity);
  if (result.relation === "new" || aloneIsSale) return await replaceWithNewSale(user, from, pending, text, waId);

  const sales = result.entries.filter((e) => e.entry_type === "sale");
  if (sales.length === 0) {
    const cancelled = await cancelIfWaiting(pending.id);
    return await sendText(from, cancelled ? "Theek hai, entry cancel kar di. Nayi entry bhejiye." : "Yeh entry pehle hi save ho chuki hai ✅", user.id);
  }
  // Code checks on what Gemini returned:
  //  a. only numbers the user typed in this reply may change; nothing may disappear
  const guarded = guardCorrection(state.entries, sales, text);
  //  b. a complete sale on its own (product + quantity + amount typed in this reply), or a
  //     different product AND quantity, is a separate new sale, not an edit
  if (looksLikeNewSale(state.entries, guarded) || isWholeSale(text, sales)) {
    console.log("Correction changed product and quantity: treating as a new sale");
    return await replaceWithNewSale(user, from, pending, text, waId);
  }
  //  c. a changed quantity must never silently change the rate
  const { entries, conflict } = reconcile(state.entries, state.sales, guarded);
  //  d. every number typed in this reply must be used, or asked about
  const ask = conflict ?? unusedNumberQuestion(text, entries, items, user);
  const r = await present(user, from, { ...withReply(state, entries, text, waId), conflict: ask }, pending, items, "", true);
  // The waiting entry was saved/changed meanwhile (e.g. Save tapped at the same moment):
  // handle this message as a new entry instead of editing a finished one
  if (r === "race") await startNewEntry(user, from, text, waId, "");
}

// The reply names the product, the quantity AND an amount itself ("10 bottle 2000"):
// that is a full sale message, not a correction like "rate 250" or "quantity 4".
function isWholeSale(text: string, newE: RawEntry[]): boolean {
  const t = text.toLowerCase();
  const nums = numbersIn(text);
  return newE.some((n) =>
    !!n.item_words && t.includes(n.item_words.toLowerCase()) &&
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
          index: i, kind: "rate_after_qty", old_rate: s.unit_price, old_total: s.total,
          text: `Quantity ${n.quantity} kar di. Rate ${rupees(s.unit_price)} hi hai? To total ${rupees(n.quantity! * s.unit_price)} hoga.`,
        };
      }
    }
  });
  return { entries, conflict };
}

// ---------------------------------------------------------------------
// Button tap / list choice. ids look like  s:<row>  e:<row>
//   i:<row>:<sale#>:<itemId>   p:<row>:<sale#>:full|part|none
// ---------------------------------------------------------------------
async function handleChoice(user: User, from: string, id: string, pending: PendingRow | null) {
  const [kind, rowStr, idxStr, value] = id.split(":");
  const rowId = Number(rowStr);

  // A tap on a button from an older message: refuse politely
  if (!pending || pending.id !== rowId) {
    const { data: old } = await supabase.from("pending_entries").select("status")
      .eq("id", rowId).eq("user_id", user.id).maybeSingle();
    const reply = old?.status === "confirmed"
      ? "Yeh entry pehle hi save ho chuki hai ✅"
      : "Yeh purana button hai 🙏 Sabse naye message ka button dabaiye, ya nayi entry bhejiye.";
    return await sendText(from, reply, user.id);
  }

  const state = pending.extracted_json;
  const idx = Number(idxStr);
  if (kind === "s") return await confirm(user, from, pending);
  if (kind === "e") return await askEdit(user, from, pending);
  if (kind === "b") return await editField(user, from, pending, idx, value);
  if (kind === "n") {
    if (state.asked.kind !== "number_which" || state.asked.value == null) {
      return await sendText(from, "Yeh purana button hai 🙏 Sabse naye message ka button dabaiye.", user.id);
    }
    return await applyNumber(user, from, pending, value, state.asked.value, null, null);
  }

  const items = await loadItems();
  if (!items) return await sendText(from, SORRY, user.id);
  const entries = clone(state.entries);
  if (!entries[idx]) return await sendText(from, SORRY, user.id);

  if (kind === "i") {
    const item = items.find((i) => i.id === Number(value));
    if (!item) return await sendText(from, SORRY, user.id);
    entries[idx].item_words = item.name;        // exact name -> code matches it directly
    entries[idx].item_candidates = [item.name];
    return await present(user, from, withReply(state, entries, `[chose ${item.name}]`, null), pending, items);
  }

  if (kind === "r" || kind === "f" || kind === "t") return await resolveChoice(user, from, pending, kind, value, null, null);

  if (kind === "p") {
    if (value === "part") {
      // Ask for the amount; the next typed number is used (see NUMBER_ANSWERS)
      await updateState(pending.id, { ...state, asked: { kind: "payment_amount", index: idx } });
      return await sendText(from, "Kitna mila? Sirf amount likhiye (jaise 2000).", user.id);
    }
    if (value === "full") { entries[idx].fully_paid = true; entries[idx].due_date = null; } // nothing left to be due
    else { entries[idx].amount_paid = 0; entries[idx].fully_paid = false; }
    userGavePayment(entries[idx]);
    const label = value === "full" ? "[Poora mila]" : "[Kuch nahi mila]";
    return await present(user, from, withReply(state, entries, label, null), pending, items);
  }

  return await sendText(from, SORRY, user.id);
}

// Answers to the bot's own yes/no questions (tapped, or typed haan/nahi)
//   r:<row>:<sale#>:rate|total   quantity changed: keep the rate, or keep the total
//   f:<row>:<sale#>:yes|no       typed the full total after "Kuch baaki hai"
//   t:<row>:<sale#>:yes|no       "500 paid" only: was ₹500 the full total?
async function resolveChoice(user: User, from: string, pending: PendingRow, kind: string, value: string, text: string | null, waId: string | null) {
  const state = pending.extracted_json;
  const q = state.question;
  const items = await loadItems();
  if (!q || !items) return await sendText(from, SORRY, user.id);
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
    await updateState(pending.id, { ...state, asked: { kind: "payment_amount", index: q.index } });
    return await sendText(from, "Theek hai. Kitna mila? Sirf amount likhiye (jaise 1500).", user.id);
  }
  if (kind === "t" && q.kind === "paid_is_total") {
    if (value === "yes") {
      e.total = e.amount_paid; e.unit_price = null; e.fully_paid = true; userGavePayment(e);
      return await present(user, from, withReply(state, entries, reply, waId), pending, items);
    }
    // Not the total: ask for the rate/total; the paid amount stays as typed
    const text2 = `${e.quantity ?? ""} ${state.sales[q.index]?.item_name ?? ""} kis rate pe beche? (ek ka rate ya total bataiye)`.trim();
    await updateState(pending.id, { ...state, question: { index: q.index, kind: "price", text: text2 }, asked: { kind: "price", index: q.index }, shown: text2 });
    return await sendText(from, text2, user.id);
  }
  return await sendText(from, "Yeh purana button hai 🙏 Sabse naye message ka button dabaiye.", user.id);
}

// ---------------------------------------------------------------------
// Check the entries, store a new waiting row, and show the next step
// ---------------------------------------------------------------------
type BaseState = Pick<PendingState, "entries" | "original_text" | "replies" | "source_message_ids"> & { conflict?: Conflict | null };

// Returns "race" if the previous row was no longer waiting (saved or changed by a
// message handled at the same moment): then nothing is sent and the caller decides.
// quietOnRace: the caller handles a "race" itself; otherwise the user is told the entry just changed.
async function present(user: User, from: string, base: BaseState, previous: PendingRow | null, items: Item[], prefix = "", quietOnRace = false): Promise<"ok" | "race" | "error"> {
  const channel = DEFAULT_CHANNEL[user.role] ?? "owner_direct";
  // Lock each user-given payment to the total it was given for. If the total later
  // changes without new payment words, checkSale ignores the old payment and asks again.
  for (const e of base.entries) {
    if (e.payment_stated && e.paid_for_total == null) {
      const t = checkSale(e, items, channel, user.role === "owner").sale.total;
      if (t != null) e.paid_for_total = t;
    }
  }
  const checks = base.entries.map((e) => checkSale(e, items, channel, user.role === "owner"));
  const sales = checks.map((c) => c.sale);
  // A conflict raised by the conversation comes first; otherwise the first checkSale question
  const { conflict, ...rest } = base;
  const qi = conflict ? conflict.index : checks.findIndex((c) => c.question);
  const q = conflict ?? (qi >= 0 ? checks[qi].question! : null);

  // After an edit, first show what changed: "Badla: 4 Bottle @ ₹200 = ₹800"
  const wasEdit = previous && (previous.extracted_json.editing || previous.extracted_json.asked?.kind === "confirm");
  if (wasEdit) {
    const before = previous!.extracted_json.sales ?? [];
    const changed = sales.filter((s, i) => JSON.stringify(s) !== JSON.stringify(before[i]));
    if (changed.length) prefix = changed.map((s) => `Badla: ${shortLine(s)}`).join("\n") + "\n\n" + prefix;
  }

  const label = q && checks.length > 1 ? `Sale ${qi + 1}: ` : "";
  const shown = q ? prefix + label + q.text : prefix + confirmationText(sales, "Sahi hai to ✅ Save dabaiye, galat ho to ✏️ Badlo.");

  const state: PendingState = {
    ...rest,
    sales,
    question: conflict ?? (q ? { index: qi, kind: q.kind, text: q.text, ...("options" in q && q.options ? { option_ids: q.options.map((i) => i.id) } : {}) } : null),
    asked: q ? { kind: q.kind, index: qi, ...(conflict?.value != null ? { value: conflict.value } : {}) } : { kind: "confirm", index: -1 },
    shown,
    previous_id: previous?.id ?? null,
    editing: false,
  };

  // New row first (its id goes into the buttons), then retire the old one
  const { data: row, error } = await supabase.from("pending_entries")
    .insert({ user_id: user.id, entry_type: "sale", extracted_json: state, status: "awaiting" })
    .select("id").single();
  if (error || !row) {
    console.error("Could not store pending entry:", error);
    await sendText(from, "Maaf kijiye, abhi entry save nahi ho payi. Thodi der mein dobara bhejiye.", user.id);
    return "error";
  }
  if (previous) {
    // Retire the old row ONLY if it is still waiting
    const { data: retired } = await supabase.from("pending_entries").update({ status: "edited" })
      .eq("id", previous.id).eq("status", "awaiting").select("id");
    if (!retired?.length) {
      console.log(`Pending ${previous.id} changed meanwhile; discarding new row ${row.id}`);
      await setStatus(row.id, "expired");
      if (!quietOnRace) await sendText(from, "Yeh entry abhi badal gayi ya save ho gayi 🙏 Sabse naya message dekhiye.", user.id);
      return "race";
    }
  }
  await showStep(user, from, row.id, state, shown, items);
  return "ok";
}

// Send the question (with buttons / list where possible) or the confirmation
async function showStep(user: User, from: string, rowId: number, state: PendingState, shown: string, items: Item[]) {
  const q = state.question;

  if (!q) {
    const fallback = shown.replace("Sahi hai to ✅ Save dabaiye, galat ho to ✏️ Badlo.", "Save karne ke liye 1, badalne ke liye 2.");
    return await sendButtons(from, shown, [
      { id: `s:${rowId}`, title: "✅ Save" },
      { id: `e:${rowId}`, title: "✏️ Badlo" },
    ], user.id, fallback);
  }

  if (q.kind === "item") {
    const options = items.filter((i) => q.option_ids?.includes(i.id));
    const choices: Choice[] = options.map((i) => ({ id: `i:${rowId}:${q.index}:${i.id}`, title: i.name }));
    const fallback = `${shown}\n${options.map((i) => i.name).join(", ")}\n(Naam likh ke bhejiye)`;
    if (choices.length <= 3) return await sendButtons(from, shown, choices, user.id, fallback);
    return await sendList(from, shown, "Item chuniye", choices, user.id, fallback);
  }

  if (q.kind === "payment") {
    return await sendButtons(from, shown, [
      { id: `p:${rowId}:${q.index}:full`, title: "Poora mila" },
      { id: `p:${rowId}:${q.index}:part`, title: "Kuch baaki hai" },
      { id: `p:${rowId}:${q.index}:none`, title: "Kuch nahi mila" },
    ], user.id, `${shown}\n("poora" ya amount likhiye, jaise 2000)`);
  }

  if (q.kind === "paid_but_due") {
    return await sendButtons(from, shown, [
      { id: `p:${rowId}:${q.index}:full`, title: "Poora mila" },
      { id: `p:${rowId}:${q.index}:part`, title: "Kuch baaki hai" },
    ], user.id, `${shown}\n("poora" ya kitna mila likhiye)`);
  }

  if (q.kind === "rate_after_qty") {
    const qty = state.entries[q.index].quantity ?? 0;
    return await sendButtons(from, shown, [
      { id: `r:${rowId}:${q.index}:rate`, title: `Haan, ${rupees(qty * (q.old_rate ?? 0))}` },
      { id: `r:${rowId}:${q.index}:total`, title: `Total ${rupees(q.old_total ?? 0)} hi` },
    ], user.id, `${shown}\n(Haan likhiye, ya sahi rate/total likhiye)`);
  }

  if (q.kind === "number_which") {
    return await sendButtons(from, shown, [
      { id: `n:${rowId}:${q.index}:quantity`, title: "Quantity" },
      { id: `n:${rowId}:${q.index}:rate`, title: "Rate" },
      { id: `n:${rowId}:${q.index}:payment`, title: "Payment" },
    ], user.id, `${shown}\n(quantity, rate ya payment likhiye)`);
  }

  if (q.kind === "paid_is_total") {
    const amount = state.entries[q.index].amount_paid ?? 0;
    return await sendButtons(from, shown, [
      { id: `t:${rowId}:${q.index}:yes`, title: `Haan, ${rupees(amount)} total` },
      { id: `t:${rowId}:${q.index}:no`, title: "Nahi" },
    ], user.id, `${shown}\n(Haan ya nahi likhiye)`);
  }

  if (q.kind === "full_after_partial") {
    return await sendButtons(from, shown, [
      { id: `f:${rowId}:${q.index}:yes`, title: "Haan, poora mila" },
      { id: `f:${rowId}:${q.index}:no`, title: "Nahi, amount badlo" },
    ], user.id, `${shown}\n(Haan ya nahi likhiye)`);
  }

  return await sendText(from, shown, user.id); // quantity, price, totals, customer: typed answer
}

// ---------------------------------------------------------------------
// Save (confirm) and edit
// ---------------------------------------------------------------------
async function confirm(user: User, from: string, pending: PendingRow) {
  const state = pending.extracted_json;
  if (state.question) {
    // Still missing something: ask again instead of saving
    return await present(user, from, state, pending, await loadItems() ?? [], "Save se pehle yeh bataiye 👇\n\n");
  }
  // Only an "awaiting" row can be confirmed (a double tap does nothing twice)
  const { data } = await supabase.from("pending_entries").update({ status: "confirmed" })
    .eq("id", pending.id).eq("status", "awaiting").select("id");
  if (!data?.length) return await sendText(from, "Yeh entry pehle hi save ho chuki hai ✅", user.id);

  const summary = state.sales.map((s) => saleLine(s)).join("\n\n");
  await sendText(from, `✅ Confirm ho gaya!\n\n${summary}\n\n(Test: Stage 4 se yeh sale record mein jayegi aur stock kam hoga.)`, user.id);
}

// "Badlo": show a menu of what can be changed
async function askEdit(user: User, from: string, pending: PendingRow) {
  const state = pending.extracted_json;
  const multi = state.sales.length > 1;
  await updateState(pending.id, { ...state, asked: { kind: "edit", index: multi ? -1 : 0 }, editing: true, shown: EDIT_BODY });
  const rows: Choice[] = multi
    ? [...state.sales.map((s, i) => ({ id: `b:${pending.id}:${i}:pick`, title: `Sale ${i + 1}: ${s.item_name ?? ""}` })),
       { id: `b:${pending.id}:0:cancel`, title: "Poori entry cancel karo" }]
    : EDIT_FIELDS.map((f) => ({ id: `b:${pending.id}:0:${f.key}`, title: f.title }));
  const fallback = "Kya badalna hai? Likhiye: product, quantity, rate, customer, payment ya cancel.\nYa poori baat likh dijiye, jaise: 2000 mila, baaki 5 tarikh tak";
  await sendList(from, EDIT_BODY, "Chuniye", rows, user.id, fallback);
}

// One field chosen from the Badlo menu (or typed as a word): ask only for that field
async function editField(user: User, from: string, pending: PendingRow, idx: number, field: string) {
  const state = pending.extracted_json;
  const sale = state.sales[idx];
  if (!sale) return await sendText(from, SORRY, user.id);
  const base = { ...state, editing: true };

  if (field === "pick") {
    // Several sales: now show the field menu for the chosen one
    await updateState(pending.id, { ...base, asked: { kind: "edit", index: idx } });
    const rows = EDIT_FIELDS.map((f) => ({ id: `b:${pending.id}:${idx}:${f.key}`, title: f.title }));
    return await sendList(from, `Sale ${idx + 1}: ${shortLine(sale)}\nIsme kya badalna hai?`, "Chuniye", rows, user.id, EDIT_BODY);
  }
  if (field === "cancel") {
    const cancelled = await cancelIfWaiting(pending.id);
    return await sendText(from, cancelled ? "Theek hai, entry cancel kar di. Nayi entry bhejiye." : "Yeh entry pehle hi save ho chuki hai ✅", user.id);
  }
  if (field === "product") {
    const items = await loadItems();
    if (!items) return await sendText(from, SORRY, user.id);
    const text = "Kaunsa product?";
    const next = { ...base, question: { index: idx, kind: "item" as QuestionKind, text, option_ids: items.map((i) => i.id) }, asked: { kind: "item", index: idx }, shown: text };
    await updateState(pending.id, next);
    return await showStep(user, from, pending.id, next, text, items);
  }
  if (field === "payment") {
    if (sale.total == null) return await sendText(from, "Pehle rate ya total bataiye.", user.id);
    const text = `${rupees(sale.total)} mein se kitna payment mila?`;
    const next = { ...base, question: { index: idx, kind: "payment" as QuestionKind, text }, asked: { kind: "payment", index: idx }, shown: text };
    await updateState(pending.id, next);
    return await showStep(user, from, pending.id, next, text, []);
  }
  const prompts: Record<string, [string, string]> = {
    quantity: ["edit_quantity", `Kitne ${sale.item_name ?? ""} the? Sirf number likhiye.`],
    rate: ["edit_rate", `Ek ${sale.item_name ?? ""} ka rate kitna hai? Sirf number likhiye (jaise 200).`],
    customer: ["edit_customer", "Customer ka naam likhiye."],
  };
  const pr = prompts[field];
  if (!pr) return await sendText(from, SORRY, user.id);
  await updateState(pending.id, { ...base, asked: { kind: pr[0], index: idx }, shown: pr[1] });
  return await sendText(from, pr[1], user.id);
}

// A bare number after Badlo / on the confirmation screen: ask what it is
async function askWhichNumber(user: User, from: string, pending: PendingRow, num: number) {
  const state = pending.extracted_json;
  if (state.sales.length > 1) {
    return await sendText(from, `${num} kis sale ka hai aur kya hai? Jaise: "sale 2 quantity ${num}"`, user.id);
  }
  const text = `${num} kya hai: quantity, rate ya payment?`;
  await updateState(pending.id, { ...state, editing: true, asked: { kind: "number_which", index: 0, value: num }, shown: text });
  await sendButtons(from, text, [
    { id: `n:${pending.id}:0:quantity`, title: "Quantity" },
    { id: `n:${pending.id}:0:rate`, title: "Rate" },
    { id: `n:${pending.id}:0:payment`, title: "Payment" },
  ], user.id, `${text}\n(quantity, rate ya payment likhiye)`);
}

// Put a number into one field, then show the result (with the usual code checks)
async function applyNumber(user: User, from: string, pending: PendingRow, field: string, num: number, text: string | null, waId: string | null) {
  const state = pending.extracted_json;
  const idx = Math.max(state.asked.index, 0);
  const items = await loadItems();
  if (!items) return await sendText(from, SORRY, user.id);
  const entries = clone(state.entries);
  const e = entries[idx];
  if (!e) return await sendText(from, SORRY, user.id);
  const reply = text ?? `[${field} ${num}]`;
  const base = { ...state, editing: true };

  if (field === "payment") {
    e.amount_paid = num; e.fully_paid = false; userGavePayment(e);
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

function fieldFromWord(word: string): string | null {
  return EDIT_FIELDS.find((f) => f.words.includes(word) || f.title.toLowerCase() === word)?.key ?? null;
}

// ---------------------------------------------------------------------
// Small database helpers
// ---------------------------------------------------------------------

// The user's waiting entry (newest, under 24 hours old). Older waiting rows
// are marked "expired" (they show up in the owner's nightly report, Stage 7).
async function getAwaiting(userId: number): Promise<PendingRow | null> {
  const { data, error } = await supabase.from("pending_entries")
    .select("id, extracted_json, created_at")
    .eq("user_id", userId).eq("status", "awaiting")
    .order("id", { ascending: false });
  if (error) {
    console.error("Could not load pending entries:", error);
    return null;
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const rows = (data ?? []) as PendingRow[];
  const current = rows.find((r) => new Date(r.created_at).getTime() >= cutoff && Array.isArray(r.extracted_json?.entries)) ?? null;
  const toExpire = rows.filter((r) => r !== current).map((r) => r.id);
  if (toExpire.length) {
    await supabase.from("pending_entries").update({ status: "expired" }).in("id", toExpire).eq("status", "awaiting");
  }
  return current;
}

// Cancel a waiting entry. Only touches it if it is STILL waiting, so an entry
// that was just saved (e.g. Save tapped at the same moment) is never undone.
// Returns true if it really was cancelled.
async function cancelIfWaiting(id: number): Promise<boolean> {
  const { data, error } = await supabase.from("pending_entries").update({ status: "expired" })
    .eq("id", id).eq("status", "awaiting").select("id");
  if (error) console.error(`Could not cancel pending ${id}:`, error);
  return (data?.length ?? 0) > 0;
}

async function setStatus(id: number, status: string) {
  const { error } = await supabase.from("pending_entries").update({ status }).eq("id", id);
  if (error) console.error(`Could not set pending ${id} to ${status}:`, error);
}

async function updateState(id: number, state: PendingState) {
  const { error } = await supabase.from("pending_entries").update({ extracted_json: state }).eq("id", id);
  if (error) console.error(`Could not update pending ${id}:`, error);
}

async function loadItems(): Promise<Item[] | null> {
  const { data, error } = await supabase.from("items").select("id, name, category").order("id");
  if (error) {
    console.error("Could not load items:", error);
    return null;
  }
  return data ?? [];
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
  };
}

// The user just stated the payment (button tap or typed answer): it counts, for the current total
function userGavePayment(e: RawEntry) {
  e.payment_stated = true;
  e.paid_for_total = null; // re-locked to the total in present()
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/[.!?।,]+$/u, "").replace(/\s+/g, " ");
}

// "2000", "₹2,000", "Rs 2000", "2000 rupaye" -> 2000. Anything else -> null.
function parseNumber(text: string): number | null {
  const m = text.trim().match(/^(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(?:rs|rupees?|rupaye|rupay|रुपये|रुपए|रु)?\.?$/iu);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}
