// =====================================================================
// extract.ts: turn a team member's message into structured entries.
//
// Two layers:
//   1. Gemini READS the message and fills a fixed JSON shape. It is told to
//      copy only what was said and leave everything else null.
//   2. Plain code (checkSale) does the maths, matches the item name, and
//      decides if something is missing. If so, we ask ONE short Hinglish
//      question instead of guessing.
// =====================================================================

import { generateJson, type GeminiPart } from "./gemini.ts";
import { type MsgKey, rupees } from "./messages.ts";
import { wordsToDigits } from "./numbers.ts";

export const ENTRY_TYPES = [
  "sale", "stock_received", "expense", "payment_received",
  "stock_correction", "question", "setup", "unknown",
] as const;

export interface Item {
  id: number; name: string; category: string | null;
  // Stage 4 (loaded by conversation.ts; never sent to the AI): stock, usual selling price, cost
  aliases?: string[];      // other names ("magic cup" = Magic Mug)
  pack_sizes?: Record<string, number>; // "peti": 24 (packs.ts)
  variants?: Variant[];    // its variants (at least "General"); stock and cost live HERE
}
// A variant of an item (Bottle 500ml). Cost is owner-only and never sent to the AI.
export interface Variant {
  id: number; item_id: number; name: string; is_general: boolean;
  cost_price: number | null; stock_qty: number; stock_set_at: string | null; active: boolean;
  sold_count?: number; // how often it was sold (most-sold first in the "Kaunsi?" question)
}
// The business the message is for (its name and what it sells go into the AI instructions)
export interface BizInfo { name: string; description: string | null; demo?: boolean; gst_registered?: boolean | null }

// What the photo reader saw on a bill (supplier from the header), kept by WhatsApp message id so the
// stock flow can use it: the photo reader looks at the picture, the text after it may lose the logo
const photoBills = new Map<string, BillRead>();
export function rememberPhotoBill(waId: string, bill: BillRead) {
  photoBills.set(waId, bill);
  if (photoBills.size > 50) photoBills.delete(photoBills.keys().next().value!);
}
export const photoBillFor = (waId: string) => photoBills.get(waId) ?? null;
const DEFAULT_DESCRIPTION = "a small trading business in India";
const about = (b: BizInfo) => `${b.name}, ${b.description || DEFAULT_DESCRIPTION}`;

// What Gemini returns for each entry (all fields present, unknown = null)
export interface RawEntry {
  entry_type: typeof ENTRY_TYPES[number];
  item_words: string | null;       // the item words EXACTLY as written ("mug", "थर्मस")
  item_candidates: string[];       // every known item those words could mean
  variant_words?: string | null;   // size/design words as written ("500 ml", "red"): which variant
  expense_category?: string | null; // expense only: the AI's suggested category (checked in code)
  variant_id?: number;             // set by OUR code (button / typed answer / an edit), never by the AI
  quantity: number | null;
  unit_price: number | null;
  total: number | null;
  amount_paid: number | null;
  fully_paid: boolean | null;   // "poora mila": paid amount always equals the total
  balance?: number | null;      // rupees still owed, only if a number was said ("500 baaki")
  // Set ONLY by our code, never by Gemini (not in the schema):
  payment_stated?: boolean;       // the payment info came from the user (payment words / button / answer)
  paid_for_total?: number | null; // the total the user's payment info was given for
  advance?: boolean;              // "advance"/"token"/"booking amount": the paid amount is a PART payment
  customer_checked?: string;      // Stage 4: this customer name was checked against existing customers
  customer_new?: boolean;         // the user said "Naya customer": must get a name no existing customer has
  customer_typed?: string;        // the name as first said, before it was resolved ("Shivam" -> "Shivam (2)")
  lead_source?: string | null;    // where the customer came from, ONLY if the message names it (checked in code)
  full_word_conflict?: boolean;   // "poora" AND an amount in the same message: asked if the amount < total
  due_date: string | null;      // YYYY-MM-DD, worked out by OUR code (see resolveDueDate)
  due_day?: number | null;       // the day number as said ("30 tarikh" -> 30)
  due_month?: number | null;     // the month number, only if a month was said
  due_in_days?: number | null;   // "kal" -> 1, "parson" -> 2, "5 din baad" -> 5
  sale_day?: number | null;      // date of the sale, only if written ("28/11" -> 28)
  sale_month?: number | null;    // its month, only if written ("28/11" -> 11)
  sale_date?: string | null;     // worked out by OUR code (null = today)
  customer_name: string | null;
  customer_phone: string | null;
  channel: "walk_in" | null;    // only when the message says so
  notes: string | null;
}

// A sale after our own checks (what we show and later save)
export interface Sale {
  item_id: number | null;
  item_name: string | null;      // shown name: "Bottle 500ml" when the item has several variants
  variant_id: number | null;
  lead_source?: string | null;   // where the customer came from (only if said / set by the owner)
  quantity: number | null;
  unit_price: number | null;
  total: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  due_date: string | null;
  sale_date: string | null;      // null = today
  customer_name: string | null;
  customer_phone: string | null;
  channel: string;
  notes: string | null;
}

// A question the bot asks when something is missing or doesn't add up.
// kind tells the bot which buttons to show and how to read the answer.
export type QuestionKind =
  | "item" | "quantity" | "price" | "total_mismatch" | "payment" | "overpaid" | "customer"
  | "paid_but_due"        // fully paid, yet a due date was given
  | "rate_after_qty"      // quantity changed: keep the rate or keep the total? (conversation.ts)
  | "customer_same"       // the name looks like an existing customer: the same one? (conversation.ts)
  | "customer_pick"       // several existing customers could be meant: "Kaunse Shivam?"
  | "customer_name"       // a NEW customer whose name looks like an existing one: add something to it
  | "variant"             // the item has several variants and none was named ("Kaunsi bottle?")
  | "payment_all"         // several sales, none with its payment: asked once for all
  | "full_after_partial"  // said "kuch baaki hai" but typed the full total (conversation.ts)
  | "full_or_part"        // said "poora" AND a smaller amount: which one is true?
  | "paid_is_total"       // only one amount ("500 paid"): is it the full total?
  | "balance_mismatch"    // total, paid and baaki were all said, but they don't add up
  | "number_which"        // a typed number wasn't used: quantity, rate or payment?
  | "unused_number";      // same, when there are several sales (typed answer)
// key + params: the message (messages.ts) that asks it, shown in the user's language
export interface Question {
  kind: QuestionKind;
  key: MsgKey;
  params: Record<string, string | number>;
  options?: Item[]; // for kind "item": the products to choose from
  variantOptions?: Variant[]; // for kind "variant": the variants to choose from (in order)
}

// Where a customer came from. Kept only if the message itself names it (never asked, never guessed).
export const LEAD_SOURCES = ["indiamart", "justdial", "bni", "iea", "walkin", "google", "referral", "repeat", "other"] as const;
const SOURCE_WORDS: Record<string, RegExp> = {
  indiamart: /india\s*-?\s*mart|इंडिया\s*मार्ट/iu, justdial: /just\s*-?\s*dial|जस्ट\s*डायल/iu, bni: /\bbni\b|बीएनआई/iu, iea: /\biea\b/iu,
  walkin: /walk\s*-?\s*in|dukan pe aaye|shop pe aaye|वॉक\s*इन/iu, google: /google|गूगल/iu,
  referral: /referr?al|refer(?:ence|red)?\b|reference se|ke through|रेफरेंस/iu, repeat: /repeat|purana customer|purane customer|regular customer|दोबारा आए/iu,
  other: /\bsource\b/iu,
};
export function leadSourceIn(text: string, suggested: string | null | undefined): string | null {
  if (suggested && SOURCE_WORDS[suggested]?.test(text)) return suggested;
  return Object.entries(SOURCE_WORDS).find(([k, re]) => k !== "other" && re.test(text))?.[0] ?? null;
}

// ---------- The JSON shape Gemini must answer in ----------
const nullableString = (description?: string) => ({ type: "STRING", nullable: true, ...(description ? { description } : {}) });
const ENTRY_FIELDS = [
  "entry_type", "item_words", "item_candidates", "variant_words", "expense_category", "lead_source", "quantity", "unit_price", "total", "amount_paid",
  "fully_paid", "balance", "due_day", "due_month", "due_in_days", "due_date", "sale_day", "sale_month", "customer_name", "customer_phone", "channel", "notes",
];
// Built per call so item_candidates can only contain names from our item list
const TAKEN_BACK = {
  type: "ARRAY", items: { type: "NUMBER" },
  description: "Numbers the sender said by mistake and then took back / corrected (else empty)",
};
// What the person WANTS (one per message). The code decides what to do with it.
export const INTENTS = ["sale", "delete_sale", "correct_sale", "payment_received", "stock_received", "expense",
  "question", "setup", "other"] as const;
export type Intent = typeof INTENTS[number];
// For delete_sale / correct_sale: which SAVED sale is meant (only what the message says);
// for question: what is asked about
export interface Target {
  customer_words: string | null; item_words: string | null; variant_words: string | null;
  quantity: number | null; amount: number | null; question_kind: "stock" | "dues" | "report" | "ledger" | "other" | null;
  period: "today" | "yesterday" | "week" | "month" | null; // question_kind "report": which days
}
const TARGET_SCHEMA = {
  type: "OBJECT",
  description: "For delete_sale / correct_sale: the SAVED sale meant, only as stated. For question: what is asked about.",
  properties: {
    customer_words: nullableString("Customer name as written, else null"),
    item_words: nullableString("Item words as written, else null"),
    variant_words: nullableString("Size/design words as written, else null"),
    quantity: { type: "INTEGER", nullable: true, description: "Quantity of THAT sale, only if stated" },
    amount: { type: "NUMBER", nullable: true, description: "An amount of THAT sale (total, paid or due), only if stated" },
    question_kind: { type: "STRING", nullable: true, enum: ["stock", "dues", "report", "ledger", "other"],
      description: "question: 'stock' = how many left; 'dues' = who owes how much / pending dues list; 'report' = the day's/week's account (sales, collection, expenses: 'aaj ka hisaab'); else 'other'" },
    period: { type: "STRING", nullable: true, enum: ["today", "yesterday", "week", "month"], description: "report: aaj=today, kal (past)=yesterday, is hafte=week, is mahine=month" },
  },
  required: ["customer_words", "item_words", "variant_words", "quantity", "amount", "question_kind", "period"],
  propertyOrdering: ["customer_words", "item_words", "variant_words", "quantity", "amount", "question_kind", "period"],
};
// stock_received: the supplier bill's header (only as written)
export interface BillCharge { words: string; amount: number | null }
export interface BillTax { name: string; rate_percent: number | null; amount: number | null }
export interface BillInfo {
  supplier_name: string | null; bill_total: number | null; bill_day: number | null; bill_month: number | null;
  // the bill's NON-goods lines (2026-12-13): before, these were dropped
  charges?: BillCharge[]; taxes?: BillTax[]; discount?: number | null; round_off?: number | null;
  other_lines?: BillCharge[]; // lines the AI can't tell are goods / charge / tax / discount: the user is asked
}
const BILL_SCHEMA = {
  type: "OBJECT",
  description: "stock_received only: the supplier bill's header, as written; else all null",
  properties: {
    supplier_name: nullableString("The business that ISSUED the bill (name in the header / logo / next to the first GSTIN at the top). NEVER the 'M/s', 'Billed to', 'Party', 'Buyer', 'Shipped to' name, and never our own business"),
    bill_total: { type: "NUMBER", nullable: true, description: "The bill's grand total, only if written" },
    bill_day: { type: "INTEGER", nullable: true, description: "Day of the bill date, only if written" },
    bill_month: { type: "INTEGER", nullable: true, description: "Month of the bill date, only if written" },
    charges: {
      type: "ARRAY", description: "Charge lines that are NOT goods: courier, transport, freight, cartage, packing, loading, delivery, hamali",
      items: { type: "OBJECT", properties: {
        words: { type: "STRING", description: "the line as written, e.g. \"Courier Charge\"" },
        amount: { type: "NUMBER", nullable: true, description: "the line's amount as written" },
      }, required: ["words", "amount"] },
    },
    taxes: {
      type: "ARRAY", description: "Tax lines: CGST, SGST, IGST, GST (one per tax; not the 'Total Tax' sum if the parts are listed)",
      items: { type: "OBJECT", properties: {
        name: { type: "STRING", description: "CGST / SGST / IGST / GST" },
        rate_percent: { type: "NUMBER", nullable: true, description: "the rate as written, e.g. 2.5" },
        amount: { type: "NUMBER", nullable: true, description: "the tax amount as written" },
      }, required: ["name", "rate_percent", "amount"] },
    },
    other_lines: {
      type: "ARRAY", description: "Bill lines you can NOT tell are goods, a charge, a tax or a discount (e.g. 'Hamali 200', 'Misc 150'). Never guess: put them here",
      items: { type: "OBJECT", properties: {
        words: { type: "STRING", description: "the line as written" },
        amount: { type: "NUMBER", nullable: true, description: "the line's amount as written" },
      }, required: ["words", "amount"] },
    },
    discount: { type: "NUMBER", nullable: true, description: "A discount on the whole bill, as written (positive number)" },
    round_off: { type: "NUMBER", nullable: true, description: "Round off as written (negative if it is subtracted)" },
  },
  required: ["supplier_name", "bill_total", "bill_day", "bill_month"],
  propertyOrdering: ["supplier_name", "bill_total", "bill_day", "bill_month", "charges", "taxes", "other_lines", "discount", "round_off"],
};
const buildSchema = (items: Item[]) => ({
  type: "OBJECT",
  properties: {
    intent: { type: "STRING", enum: [...INTENTS] },
    target: TARGET_SCHEMA,
    bill: BILL_SCHEMA,
    taken_back: TAKEN_BACK,
    entries: { type: "ARRAY", items: entrySchema(items) },
  },
  required: ["intent", "target", "bill", "taken_back", "entries"],
  propertyOrdering: ["intent", "target", "bill", "taken_back", "entries"],
});

// Same shape plus "relation": is the reply a change to the waiting entry, or a new message?
const buildCorrectionSchema = (items: Item[]) => ({
  type: "OBJECT",
  properties: {
    relation: { type: "STRING", enum: ["update", "new"] },
    // How the new message reads ON ITS OWN (our code uses this to spot a new sale)
    message_alone: {
      type: "OBJECT",
      properties: { item_words: nullableString(), quantity: { type: "INTEGER", nullable: true } },
      required: ["item_words", "quantity"],
    },
    taken_back: TAKEN_BACK,
    entries: { type: "ARRAY", items: entrySchema(items) },
  },
  required: ["relation", "message_alone", "taken_back", "entries"],
  propertyOrdering: ["relation", "message_alone", "taken_back", "entries"],
});

const entrySchema = (items: Item[]) => ({
  type: "OBJECT",
  properties: {
    entry_type: { type: "STRING", enum: [...ENTRY_TYPES] },
    item_words: nullableString("Item words exactly as written in the message, not corrected or completed"),
    item_candidates: {
      type: "ARRAY",
      description: "ALL known items the item words could refer to; several if ambiguous",
      items: items.length ? { type: "STRING", enum: items.map((i) => i.name) } : { type: "STRING" },
    },
    variant_words: nullableString("Size/design words for the item exactly as written ('500 ml', 'red'), else null"),
    lead_source: { type: "STRING", nullable: true, enum: [...LEAD_SOURCES], description: "sale only: where the customer came from, ONLY if the message says it (IndiaMART, JustDial, BNI, IEA, walk-in, Google, referral, repeat customer); else null" },
    expense_category: nullableString("expense only: raw_material, courier_transport, rent, salary, electricity, marketing, other, or a short new category word"),
    quantity: { type: "INTEGER", nullable: true },
    unit_price: { type: "NUMBER", nullable: true, description: "Rupees per unit, only if stated" },
    total: { type: "NUMBER", nullable: true, description: "Total rupees, only if stated" },
    amount_paid: { type: "NUMBER", nullable: true, description: "Rupees received now" },
  fully_paid: { type: "BOOLEAN", nullable: true, description: "true if the message says the full amount was paid" },
    balance: { type: "NUMBER", nullable: true, description: "Rupees still owed, ONLY if a number is stated for it ('500 baaki')" },
    due_day: { type: "INTEGER", nullable: true, description: "Day of month as said, e.g. 30 for '30 tarikh'" },
    due_month: { type: "INTEGER", nullable: true, description: "Month 1-12, ONLY if a month was said" },
    due_in_days: { type: "INTEGER", nullable: true, description: "kal=1, parson=2, 'X din baad'=X, 'ek hafte'=7" },
    due_date: nullableString("YYYY-MM-DD, ONLY for other phrasings such as a weekday"),
    sale_day: { type: "INTEGER", nullable: true, description: "Day the sale happened, ONLY if a date is written for it (e.g. 28 from '28/11')" },
    sale_month: { type: "INTEGER", nullable: true, description: "Its month, ONLY if written (e.g. 11 from '28/11')" },
    customer_name: nullableString(),
    customer_phone: nullableString(),
    channel: { type: "STRING", nullable: true, enum: ["walk_in"] },
    notes: nullableString("Only details not captured in other fields, e.g. design or colour"),
  },
  required: ENTRY_FIELDS,
  propertyOrdering: ENTRY_FIELDS,
});

// ---------- Instructions for Gemini ----------
function buildPrompt(biz: BizInfo, userName: string, role: string, items: Item[], today: string, weekday: string): string {
  // Names, variants and other names only (never stock or cost)
  const itemList = items.length ? items.map((i) => {
    const vs = (i.variants ?? []).filter((v) => v.active !== false && !v.is_general).map((v) => v.name);
    return `- ${i.name}${vs.length ? ` (variants: ${vs.join(", ")})` : ""}${i.aliases?.length ? ` (also called: ${i.aliases.join(", ")})` : ""}`;
  }).join("\n") : "(none yet)";
  return `You read WhatsApp messages from the team of ${about(biz)}. Messages are in Hindi, English or
Hinglish (Roman or Devanagari script). Extract every business entry in the message.

Today is ${today} (${weekday}), India time.
Sender: ${userName}, role: ${role}.

Known items:
${itemList}

entry_type:
- sale: goods sold to a customer
- stock_received: goods came in from a supplier ("200 white mug aaye")
- expense: money spent ("500 courier", "2000 ink liya")
- payment_received: a customer paid money against an old due ("Sharma ji 3000 aa gaya")
- stock_correction: the current count of an item is stated ("white mug 480 hai")
- question: a request for a report or number ("is mahine ka profit?")
- setup: adding or changing items, prices, thresholds or users
- unknown: anything else (greetings, chit-chat, unclear)

intent (what the sender WANTS, one per message):
- sale: reporting a NEW sale (also long rambling ones: "Gupta ji ko 10 bottle beche 200 ke hisaab se…")
- delete_sale: remove / cancel an ALREADY SAVED sale ("Sharma ji ki 3 bottle wali sale hata do, order cancel
  ho gaya", "kal wali galat entry delete karo"). Then entries = [] and fill target with what identifies it.
- correct_sale: change an ALREADY SAVED sale ("Verma ji wali sale 4 bottle thi, 3 nahi"). target = which sale;
  put the corrected values in entries (one entry, only the values stated).
- payment_received: a customer paid an old due ("Sharma ji ne 3000 de diye"); stock_received: goods to SELL
  came in from a supplier ("100 bottle aaye").
- stock_received details: a supplier's purchase bill / invoice (photo text or typed: "100 bottle aaye 8000 ka
  bill") lists goods BOUGHT to sell. One entry per bill line with entry_type "stock_received": item_words as
  written ("Water Bottle", "Ball Pen"), variant_words, quantity, unit_price = cost per unit if written, total =
  the line amount if written. Fill bill (supplier name, grand total, date) only as written.
  Entries are ONLY for goods lines. Every other line of the bill goes into bill, never into entries:
  courier / transport / freight / packing / loading charges -> bill.charges; CGST / SGST / IGST / GST ->
  bill.taxes; discount -> bill.discount; round off -> bill.round_off. A line you can't tell (no quantity,
  unclear words like "Hamali 200", "Misc 150") -> bill.other_lines: never guess what it is.
  bill.supplier_name = the business that ISSUED the bill: the name in the header / logo / letterhead at the
  top (often next to the first GSTIN). The name after "M/s", "Billed to", "Party", "Buyer", "Shipped to" or
  "To" is the BUYER (that is us), never the supplier. Our own business name is never the supplier. If the
  issuer is not clear, leave supplier_name null.
- expense: money SPENT by the business, including things it buys to USE, not to sell: packing (tape, box,
  cartons, bubble wrap, ribbon, gum), ink, paper, banners, rent, salary, electricity, courier, auto/petrol/
  transport, repairs, tea. "500 ka cello tape", "cartons 750", "auto 120", "flex banner 900" are expenses.
  A product from the known list with a quantity is a sale or stock, not an expense.
  One entry per expense with entry_type "expense": total = the amount, notes = what it was for (as written),
  expense_category = raw_material (ink, paper, blanks, sublimation material), courier_transport (courier,
  auto, petrol, transport, delivery), rent, salary, electricity (bijli, light bill), marketing (ads, banner),
  other (chai, food, cleaning, repairs...) or a short new word if none fits (e.g. "packing").
- question: asking for information ("kitne bottle bache", "aaj ki sale kitni", "profit kitna"). target.question_kind:
  "stock" = how many are left; "dues" = who owes what ("kaun kitna dena hai", "baaki list"); "report" = an account
  of a period ("aaj ka hisaab", "kal ka hisaab", "is hafte ka hisaab") with target.period; "ledger" = ONE customer's
  history ("Shivam bhaiya ka hisaab", "Sharma ji ka khata", "Gupta ji ne ab tak kitna liya") with target.customer_words;
  otherwise "other".
- payment_received: target.customer_words = who paid, target.amount = how much (only as said).
- setup: adding or changing items, variants, prices or users in plain words ("pen ka cost 13 hai").
- other: greetings, chit-chat, or truly unclear.
A sale that is NOT in the known list is still a sale. When in doubt between a new sale and a change to a saved
sale, it is a change only if the sender clearly refers to an earlier/saved sale (hata do, cancel, galat thi, badlo).

Rules:
- One message can contain several entries; return all of them in order.
- A sale of a product that is NOT in the known list is still entry_type "sale": put its words in
  item_words and leave item_candidates empty. Never use "unknown" just because the item is new.
- Self-corrections: if the sender corrects themselves ("galti se bola", "nahi nahi", "matlab", "sorry",
  "I mean", "... bolna tha"), the LATER statement wins. Put every number they took back in taken_back
  (its value as said, e.g. 3000 for "teen hazaar") and do not use it anywhere. Otherwise taken_back = [].
- Copy numbers exactly. NEVER invent, calculate or assume a value: if it is not stated, return null.
  Do not work out a total from rate x quantity (or a rate from the total); our code does that.
- item_words: the item words exactly as written (e.g. "mug", "white mugs", "थर्मस"). Do not complete
  or correct them. item_candidates: EVERY known item the words could mean. If the words fit more than
  one known item (e.g. just "mug" fits both White Mug and Magic Mug), list all of them; never pick one.
- variant_words: size or design words for the item exactly as written ("500 ml", "500ml", "red", "Ganesh
  design"), else null. A number that is part of a size ("500 ml", "1 litre") is NOT a quantity or money.
- Money is in rupees. "5k" = 5000, "1.5 lakh" = 150000, "dhai sau" = 250.
- Sale: quantity = number of units. unit_price = price per unit only if stated ("200 ka ek", "@200").
  total = total amount only if stated. amount_paid = money received now ("mila", "diya", "advance",
  "paid"). If the message says it was fully paid ("poora paid", "cash mein poora", "full payment",
  "paid" with no smaller amount), set fully_paid = true. If the ONLY amount in the message is marked
  paid ("5 pen 500 paid"), that amount is the total: total = 500, fully_paid = true. If an amount is received but not the full
  amount, fully_paid = false. If payment is not mentioned at all, amount_paid = null and fully_paid = null.
  NEVER assume payment: a plain amount ("10 bottle 2000") is the total, NOT a payment. Only payment words
  (paid, poora, mila, diya, cash, advance, udhaar, baaki, पेमेंट, मिला, पूरा, नकद, उधार…) set these fields.
- balance = the amount still owed, ONLY if a number is said for it ("500 baaki" -> 500), else null.
  Do not calculate it. "advance", "token", "booking amount", "pehle diye" = a PART payment received now:
  amount_paid = that amount, fully_paid = false, and it is NOT the total.
- "baaki", "udhaar", "due" mean money still owed. For WHEN it will be paid, give only what was said:
  due_day = the day number ("30 tarikh" -> 30), due_month = the month number only if a month was said
  ("5 December" -> 12), due_in_days for "kal" (1), "parson" (2), "X din baad" (X), "ek hafte mein" (7).
  Do NOT work out the calendar date yourself; our code does that. Use due_date (YYYY-MM-DD) only for
  other phrasings such as a weekday ("Monday tak").
- sale_day / sale_month: ONLY if a date is written for when the sale happened (e.g. a register line
  "28/11 10 bottle ..." -> 28 and 11). Otherwise null (the sale is today).
- customer_name exactly as said, keep "ji" ("Sharma ji").
- lead_source: ONLY if the message says where the customer came from ("Indiamart wale Shivam ko…" -> indiamart,
  JustDial, BNI, IEA, walk-in, Google, referral/reference, repeat/purana customer); otherwise null. Never guess.
- "PO 45 din" / "45 din mein dega" / "payment 30 days" = due_in_days.
- channel = "walk_in" only if the message explicitly says a walk-in / shop customer; otherwise null.
- notes = only details that no other field captures (design, colour, print text), else null.
  Never put payment, price, quantity, customer or due-date words in notes ("poora payment", "cash",
  "पूरा पेमेंट" are already captured by amount_paid).`;
}

// ---------- Voice note -> exact transcript ----------
// The transcript is then handled exactly like a typed message, so every code rule
// (only numbers the user said, payment never assumed, ...) applies to voice too.
const TRANSCRIPT_SCHEMA = {
  type: "OBJECT",
  properties: {
    clear: { type: "BOOLEAN", description: "false if the audio is silent, noise, or not understandable" },
    transcript: { type: "STRING", description: "exactly what was said" },
    numbers: {
      type: "ARRAY",
      description: "every number that was spoken, in order",
      items: {
        type: "OBJECT",
        properties: {
          words: { type: "STRING", description: "the number words exactly as written in the transcript" },
          value: { type: "NUMBER", description: "the number those words mean" },
        },
        required: ["words", "value"],
        propertyOrdering: ["words", "value"],
      },
    },
  },
  required: ["clear", "transcript", "numbers"],
  propertyOrdering: ["clear", "transcript", "numbers"],
};

export interface SpokenNumber { words: string; value: number }

export async function transcribeAudio(audio: Uint8Array, mime: string, items: Item[], biz: BizInfo): Promise<{ clear: boolean; transcript: string; numbers: SpokenNumber[] }> {
  const prompt = `You write down WhatsApp voice notes from the team of ${about(biz)}.
People speak Hindi, Hinglish or English.

Write down EXACTLY what was said, word for word, nothing more:
- Hindi or Hinglish speech: write it in Roman letters as spoken (e.g. "das bottle Sharma ji ko").
  English speech: write it in English.
- Write every number the way it was SPOKEN, in words: "do hazaar", "dhai sau", "pachees", "two thousand".
  Do NOT turn number words into digits in the transcript, do NOT calculate, add, round or guess.
- Then list EVERY spoken number in "numbers", in order, each WHOLE number as ONE item: words = all its
  number words exactly as you wrote them in the transcript (e.g. "pachees", "do hazaar", "saadhe teen
  sau"; NOT "do" and "hazaar" separately), value = the number they mean (25, 2000, 350). Only the number words: for "tees tarikh" words = "tees", value = 30.
- Product names as spoken. Known products: ${items.map((i) => i.name).join(", ") || "(none)"}.
- Do not add words that were not said, do not summarise, do not correct the speaker.
- Only write words you CLEARLY hear a person say. Silence, breathing, background noise, music, or
  speech you cannot make out: clear = false, transcript = "", numbers = []. If in any doubt: clear = false.
  NEVER make up a sentence: a wrong transcript could record a sale that never happened.`;
  const { json } = await generateJson(prompt, [
    { inline_data: { mime_type: mime.split(";")[0].trim() || "audio/ogg", data: toBase64(audio) } },
    { text: "Transcribe this voice note." },
  ], TRANSCRIPT_SCHEMA);
  const transcript = String(json?.transcript ?? "").trim();
  const numbers = Array.isArray(json?.numbers) ? json.numbers : [];
  return { clear: json?.clear !== false && transcript.length > 0, transcript, numbers };
}

// ---------- Spoken numbers: our number reader AND Gemini's digits, checked together ----------
// Spellings in transcripts are endless ("pachees", "pachbees", "pachchis"...). For each number
// Gemini listed:
//  - its words must really be in the transcript (otherwise ignored);
//  - if OUR reader (numbers.ts) understands all the words, our value counts (even if Gemini differs);
//  - if not (an unknown spelling), Gemini's value is used: the words are replaced by the digits in the
//    text the bot reads, and shown to the user next to the words: "pachbees (25)".
// Returns the text for the bot and the text to show ("🎤 Maine suna: ...").
export function readSpokenNumbers(transcript: string, numbers: SpokenNumber[]): { text: string; shown: string } {
  let text = transcript, shown = transcript;
  const used = new Map<string, number>(); // how many times each phrase has been replaced so far
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const n of numbers ?? []) {
    const words = String(n?.words ?? "").trim().replace(/\s+/g, " ");
    const value = Number(n?.value);
    // Whole numbers only (a lone "sadhe" = 0.5 is never used); at most 5 words; no digits
    if (!words || !Number.isInteger(value) || value <= 0 || /\d/.test(words) || words.split(" ").length > 5) continue;
    const ours = wordsToDigits(words).text.trim();
    if (/^\d+(?:\.\d+)?$/.test(ours)) {
      if (Number(ours) !== value) console.log(`Spoken "${words}": our reader says ${ours}, Gemini said ${value}; ours counts`);
      continue; // our reader understood all of it: the text path reads these words itself
    }
    if (numbersIn(words).has(value)) continue; // e.g. "tees tarikh" -> 30: already read correctly
    // Gemini's number must not override a CLEAR number word right next to it: in "paanch ki che",
    // "paanch" (5) is clear, so "che" is not turned into 6 (it was "keychain" misheard)
    const occurrence = used.get(words.toLowerCase()) ?? 0;
    if (clearNumberNear(transcript, words, occurrence)) {
      console.log(`Spoken "${words}" (Gemini: ${value}) sits next to a clear number word: not used`);
      continue;
    }
    const pattern = esc(words).replace(/ /g, "\\s+");
    const inText = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern}(?![\\p{L}\\p{M}\\p{N}])`, "iu");
    const inShown = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern}(?![\\p{L}\\p{M}\\p{N}]| \\()`, "iu");
    if (!inText.test(text)) continue; // not in the transcript: ignore Gemini's number
    used.set(words.toLowerCase(), occurrence + 1);
    console.log(`Spoken "${words}" not known to our reader: using Gemini's ${value}`);
    text = text.replace(inText, String(value));
    shown = shown.replace(inShown, (m) => `${m} (${value})`);
  }
  return { text, shown };
}

// Is there a clear number word (one our reader understands, not just "sau"/"hazaar") within 2
// words before/after the n-th place these words appear in the transcript?
const MULTIPLIER_VALUES = new Set([100, 1000, 100000, 10000000]);
function clearNumberNear(transcript: string, words: string, occurrence: number): boolean {
  const clean = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  const tokens = transcript.split(/\s+/).map(clean).filter(Boolean);
  const w = words.split(" ").map(clean);
  let seen = 0;
  for (let i = 0; i + w.length <= tokens.length; i++) {
    if (w.some((x, j) => tokens[i + j] !== x)) continue;
    if (seen++ < occurrence) continue;
    const near = [...tokens.slice(Math.max(0, i - 2), i), ...tokens.slice(i + w.length, i + w.length + 2)];
    return near.some((tok) => {
      const d = wordsToDigits(tok).text.trim();
      return /^\d+(?:\.\d+)?$/.test(d) && !MULTIPLIER_VALUES.has(Number(d));
    });
  }
  return false;
}

// ---------- Is there enough sound in the voice note? (plain code, before any AI) ----------
// Reads the OGG/Opus file itself: its length (from the last page's position) and how many
// bytes per second it uses. Silence compresses to almost nothing, so a near-silent or very
// short note is caught here and never sent to Gemini (which might "hear" words in silence).
export function audioLooksEmpty(bytes: Uint8Array): { empty: boolean; seconds: number | null; bytesPerSecond: number | null } {
  const seconds = oggOpusSeconds(bytes);
  if (seconds == null) return { empty: false, seconds: null, bytesPerSecond: null }; // not OGG/Opus: let Gemini judge
  const bytesPerSecond = seconds > 0 ? bytes.length / seconds : 0;
  return { empty: seconds < 0.3 || bytesPerSecond < 700, seconds, bytesPerSecond: Math.round(bytesPerSecond) };
}

function oggOpusSeconds(b: Uint8Array): number | null {
  const isPage = (i: number) => b[i] === 0x4f && b[i + 1] === 0x67 && b[i + 2] === 0x67 && b[i + 3] === 0x53; // "OggS"
  if (b.length < 64 || !isPage(0)) return null;
  // OpusHead (in the first page) holds the "pre-skip" (samples to drop at the start)
  let preSkip = 0;
  for (let i = 0; i < Math.min(b.length - 12, 200); i++) {
    if (String.fromCharCode(...b.subarray(i, i + 8)) === "OpusHead") { preSkip = b[i + 10] | (b[i + 11] << 8); break; }
  }
  // The last page's granule position = total samples at 48 kHz
  for (let i = b.length - 27; i >= 0; i--) {
    if (!isPage(i)) continue;
    const view = new DataView(b.buffer, b.byteOffset + i + 6, 8);
    const granule = Number(view.getBigUint64(0, true));
    return Math.max(0, granule - preSkip) / 48000;
  }
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---------- Ask Gemini ----------
export interface Extraction { intent: Intent; target: Target; bill: BillInfo; entries: RawEntry[]; takenBack: number[]; raw: unknown }
const EMPTY_TARGET: Target = { customer_words: null, item_words: null, variant_words: null, quantity: null, amount: null, question_kind: null, period: null };

// model: the cheap model by default; conversation.ts decides (in code) when to use the stronger one
export async function extractEntries(
  parts: GeminiPart[],
  ctx: { biz: BizInfo; userName: string; role: string; items: Item[] },
  model?: string,
): Promise<Extraction> {
  const { date, weekday } = todayIST();
  const prompt = buildPrompt(ctx.biz, ctx.userName, ctx.role, ctx.items, date, weekday);
  const { json } = await generateJson(prompt, parts, buildSchema(ctx.items), model);
  const entries: RawEntry[] = Array.isArray(json?.entries) ? json.entries : [];
  let intent: Intent = INTENTS.includes(json?.intent) ? json.intent : "other";
  // Older-style answers: a sale entry without an intent is a sale
  if (intent === "other" && entries.some((e) => e.entry_type === "sale")) intent = "sale";
  const bill: BillInfo = { supplier_name: null, bill_total: null, bill_day: null, bill_month: null, ...(json?.bill ?? {}) };
  if (!Array.isArray(bill.charges)) bill.charges = [];
  if (!Array.isArray(bill.taxes)) bill.taxes = [];
  if (!Array.isArray(bill.other_lines)) bill.other_lines = [];
  return { intent, target: { ...EMPTY_TARGET, ...(json?.target ?? {}) }, bill, entries, takenBack: numberList(json?.taken_back), raw: json };
}

const numberList = (x: unknown): number[] =>
  Array.isArray(x) ? x.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];

// ---------- Ask Gemini to apply a reply / correction to a waiting entry ----------
// Used for typed (later: spoken) answers like "Poora", "Magic", "quantity 20 hai".
export async function correctEntries(
  replyParts: GeminiPart[],
  ctx: {
    biz: BizInfo; userName: string; role: string; items: Item[];
    originalText: string; entries: RawEntry[]; shownToUser: string;
  },
): Promise<{ relation: "update" | "new"; entries: RawEntry[]; takenBack: number[]; messageAlone: { item_words: string | null; quantity: number | null } }> {
  const { date, weekday } = todayIST();
  const prompt = buildPrompt(ctx.biz, ctx.userName, ctx.role, ctx.items, date, weekday) + `

NOW: a sale is waiting for the sender's confirmation. The user's next WhatsApp message is attached.
Original message: ${JSON.stringify(ctx.originalText)}
Current entries (only values stated so far): ${JSON.stringify(ctx.entries)}
Last thing the bot showed the user: ${JSON.stringify(ctx.shownToUser)}

Decide relation:
- "update" if the message answers the bot's question or changes the waiting sale(s), e.g. "Poora",
  "Magic", "quantity 20 hai", "Verma ji", "2000 mila", "rate 250", "nahi, 28 tarikh".
- "new" ONLY if it is clearly a separate new business message (a different sale, an expense, etc.),
  OR it is about an EARLIER, already saved sale (to delete or change it: "Sharma ji wali purani sale hata do"),
  not the waiting one.
  Then return entries = [].
For "update", return ALL the waiting entries with the change applied, keeping every other value
exactly as it is (same rules as above). Also:
- If the reply means fully paid ("poora", "full", "sab mil gaya"), set fully_paid = true.
  If the reply gives an amount received ("2000 mila"), set amount_paid to it and fully_paid = false.
- If the reply changes the quantity or rate but does not restate the total, set total = null.
  If it changes the total but not the rate, set unit_price = null.
- If the reply names the item, set item_words to the words in the reply and item_candidates to match.
- If the reply removes a sale ("doosri wali hatao"), leave it out.
- A self-correction can ALSO answer the bot's question. E.g. the bot asked "5000 kya hai?" and the
  reply is "5000 galti se bola, 5 tarikh tak dega": taken_back = [5000], due_day = 5.
Also fill message_alone: read the new message ON ITS OWN, ignoring the waiting sale, and give the
product words and the quantity that the message itself states (null for anything it does not state).`;
  const { json } = await generateJson(prompt, replyParts, buildCorrectionSchema(ctx.items));
  return {
    relation: json?.relation === "new" ? "new" : "update",
    entries: Array.isArray(json?.entries) ? json.entries : [],
    takenBack: numberList(json?.taken_back),
    messageAlone: { item_words: json?.message_alone?.item_words ?? null, quantity: json?.message_alone?.quantity ?? null },
  };
}

// ---------- "Never invent a number" guards (no AI here) ----------
// Every number we keep must appear in what the user actually typed.

const NUMBER_FIELDS = ["quantity", "unit_price", "total", "amount_paid", "balance"] as const;
const KEEP_FIELDS = ["item_words", "variant_words", "quantity", "unit_price", "total", "amount_paid", "fully_paid", "balance",
  "due_day", "due_month", "due_in_days", "due_date", "sale_day", "sale_month", "customer_name", "customer_phone", "notes"] as const;

// A number, optionally with a unit. The unit must be a WHOLE word: "5k" / "5 k" = 5000, but
// "5 ki" is 5 and "ki" (bug 28 Nov: "paanch ki che" was read as 5000).
const NUMBER_RE = /(\d[\d,]*(?:\.\d+)?)\s*(?:(k|thousand|hazaa?r|hajaa?r|हजार|हज़ार|lakh|lac|lakhs|लाख)(?![\p{L}\p{M}\p{N}]))?/giu;

// All numbers in a text: "2,000" -> 2000, "5k" -> 5000, "1.5 lakh" -> 150000, Devanagari digits,
// and number WORDS ("do hazaar" -> 2000, "dhai sau" -> 250; see numbers.ts).
export function numbersIn(text: string): Set<number> {
  const t = withoutDates(wordsToDigits(text).text);
  const out = new Set<number>();
  const re = NUMBER_RE;
  for (const m of t.matchAll(re)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    out.add(n);
    const unit = (m[2] ?? "").toLowerCase();
    if (unit) out.add(Math.round(n * (/^(lakh|lac|lakhs|लाख)$/u.test(unit) ? 100000 : 1000)));
  }
  return out;
}

// Dates written on a register / bill ("28/11", "28-11-2026", "28.11.26") are dates, not amounts
const DATE_RE = /(?<![\d.,])(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?(?![\d,])|(?<![\d.,])(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?![\d,])/g;
function withoutDates(text: string): string {
  return text.replace(DATE_RE, " ");
}
/** The day/month pairs written as dates in a text */
export function datesIn(text: string): { day: number; month: number }[] {
  const out: { day: number; month: number }[] = [];
  for (const m of text.matchAll(DATE_RE)) {
    const day = Number(m[1] ?? m[4]), month = Number(m[2] ?? m[5]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) out.push({ day, month });
  }
  return out;
}

// Words that state a payment status. Without one of these, payment is never assumed.
const PAYMENT_WORDS_RE = new RegExp(
  "(\\b(paid|pay|payment|poora|pura|poore|pure|full|fully|mila|mile|mil|diya|diye|di|cash|nakad|advance|" +
  "received|aaya|aa gaya|aagaya|upi|gpay|phonepe|paytm|online|udhaar|udhar|baaki|baki|credit|due|token|booking|bayana)\\b)" +
  "|पेमेंट|भुगतान|पूरा|पूरे|मिला|मिले|मिल|दिया|दिए|नकद|कैश|एडवांस|उधार|बाकी|बाक़ी|टोकन|बुकिंग|बयाना",
  "iu",
);
// Words that say the amount paid is only a PART payment (an advance)
const ADVANCE_RE = /\b(advance|adv|token|booking|bayana|pehle diye|pehle diya|pehle de diye|pahle diye)\b|एडवांस|टोकन|बुकिंग|बयाना|पहले दिए|पहले दिये/iu;

// Words that say "fully paid"
const FULL_PAID_RE = /\b(poora|pura|poore|pure|full|fully|sab mil gaya|sab mila)\b|पूरा|पूरे|पूरी/iu;
// HARD RULE helper: the message says "poora" AND gives a paid amount itself. If that amount is
// less than the total, the bot must ask which is true, never pick one (see checkSale).
function fullWordConflict(text: string, e: RawEntry): boolean {
  return FULL_PAID_RE.test(text) && e.amount_paid != null && e.amount_paid > 0 && numbersIn(text).has(e.amount_paid);
}
const NOTHING_PAID_RE = /\b(udhaar|udhar|credit|kuch nahi|nahi mila|nhi mila|baad mein)\b|उधार|नहीं मिला|कुछ नहीं/iu;
export const hasPaymentWords = (text: string) => PAYMENT_WORDS_RE.test(text);

// Each number as written, with all the values it can mean ("2k" -> {2, 2000})
export function numberGroups(text: string): { raw: string; values: number[] }[] {
  const t = withoutDates(wordsToDigits(text).text);
  const out: { raw: string; values: number[] }[] = [];
  const re = NUMBER_RE;
  for (const m of t.matchAll(re)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    const values = [n];
    const unit = (m[2] ?? "").toLowerCase();
    if (unit) values.push(Math.round(n * (/^(lakh|lac|lakhs|लाख)$/u.test(unit) ? 100000 : 1000)));
    out.push({ raw: m[1].replace(/,/g, ""), values });
  }
  return out;
}

// HARD RULE (reverse of "only typed numbers"): every number the user typed must end up
// somewhere in the result, or be asked about. Returns the typed numbers that were not used.
// takenBack: numbers the user took back ("galti se bola"), see takenBackNumbers: not asked about.
export function unusedNumbers(text: string, entries: RawEntry[], takenBack: number[] = []): number[] {
  const soft = wordsToDigits(text).soft; // a lone "ek"/"one" never triggers the question
  return numberGroups(text)
    .filter((g) => !(g.values.length === 1 && soft.has(g.values[0])))
    .filter((g) => !g.values.some((v) => takenBack.includes(v)))
    .filter((g) => !isNumberUsed(g, entries))
    .map((g) => g.values.at(-1)!);
}

// Is this number (all the values it can mean, and how it was written) used in the entries?
export function isNumberUsed(g: { raw: string; values: number[] }, entries: RawEntry[]): boolean {
  const used = new Set<number>();
  const strings: string[] = [];
  for (const e of entries) {
    for (const f of NUMBER_FIELDS) if (e[f] != null) used.add(e[f] as number);
    if (e.due_date) {
      const [y, m, d] = e.due_date.split("-").map(Number);
      [y, m, d].forEach((v) => Number.isFinite(v) && used.add(v));
    }
    if (e.due_in_days != null) used.add(e.due_in_days); // "PO 45 din": the 45 is the due
    // A number that only sits in a NOTE ("300 discount") does not count as used: it may change
    // the money (₹500 baaki vs ₹200), so it is asked about. Names and phone numbers do count.
    // ...and a size in the variant ("500 ml") is used by the variant, not an unexplained number
    strings.push(e.customer_phone ?? "", e.customer_name ?? "", e.item_words ?? "", e.variant_words ?? "");
  }
  const blob = strings.join(" ").replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  return g.values.some((v) => used.has(v)) || blob.includes(g.raw);
}

// ---------- Self-corrections ("tees hazaar galti se bola, tees tarikh bolna tha") ----------
// The later statement wins. Gemini lists the numbers that were taken back; code accepts them only
// if the message really contains a correction word AND really contains that number.
const CORRECTION_RE = new RegExp(
  "\\b(galti|galati|galat|ghalti|nahi nahi|nahin nahin|nai nai|na na|matlab|matlb|mtlb|sorry|sori|i mean|" +
  "mistake|wrong|actually|bolna tha|bolna chahta|kehna tha|kahna tha|likhna tha|maaf)\\b" +
  "|गलती|ग़लती|गलत|ग़लत|नहीं नहीं|नहीं-नहीं|मतलब|सॉरी|माफ|बोलना था|कहना था|लिखना था",
  "iu",
);
export const hasCorrectionWords = (text: string) => CORRECTION_RE.test(text);

export function takenBackNumbers(text: string, fromAi: number[]): number[] {
  if (!fromAi.length) return [];
  if (!hasCorrectionWords(text)) {
    console.log(`Ignored taken_back ${JSON.stringify(fromAi)}: no correction words in the message`);
    return [];
  }
  const nums = numbersIn(text);
  return fromAi.filter((n) => nums.has(n));
}

// A taken-back number must not be used in any field (unless it was also said again later)
export function dropTakenBack(entries: RawEntry[], text: string, takenBack: number[]): RawEntry[] {
  if (!takenBack.length) return entries;
  const said = numberGroups(text);
  return entries.map((e) => {
    const c = { ...e };
    for (const f of NUMBER_FIELDS) {
      const v = c[f];
      if (v == null || !takenBack.includes(v as number)) continue;
      if (said.filter((g) => g.values.includes(v as number)).length > 1) continue; // said again: may be meant
      console.log(`Dropped taken-back ${f}=${v}`);
      c[f] = null;
    }
    // ...and from the note: the part of the note with that number goes ("300 discount" -> no note)
    if (c.notes) {
      const parts = c.notes.split(/\s*(?:[,;]|\baur\b|\band\b|और)\s*/iu).filter(Boolean);
      const kept = parts.filter((p) => !takenBack.some((n) => numbersIn(p).has(n)));
      if (kept.length !== parts.length) {
        console.log(`Removed taken-back number from the note: "${c.notes}"`);
        c.notes = kept.join(", ") || null;
      }
    }
    return c;
  });
}

// Product words people type, per item (plus plurals); Hindi forms by category
const HINDI_ITEM_WORDS: Record<string, string[]> = {
  mug: ["मग"], bottle: ["बोतल", "बॉटल"], keychain: ["कीचेन", "की चेन", "चाबी"], thermos: ["थर्मस", "थरमस", "थर्मोस"],
};
// HARD RULE helper: does the message itself name a product WITH a quantity ("10 bottle",
// "bottle 10", "10 बोतल")? Then it is a new sale, never an answer to a waiting question.
export function mentionsProductAndQuantity(text: string, items: Item[]): boolean {
  const t = wordsToDigits(text).text.toLowerCase(); // "das bottle" counts as "10 bottle"
  const words = new Set<string>();
  for (const i of items) {
    for (const w of [i.name.toLowerCase(), (i.category ?? "").toLowerCase()]) {
      if (!w) continue;
      words.add(w); words.add(w + "s"); words.add(w + "es");
    }
    for (const h of HINDI_ITEM_WORDS[(i.category ?? "").toLowerCase()] ?? []) words.add(h);
  }
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const w of words) {
    const re = new RegExp(`\\d+\\s*(?:pcs?|piece|nag|नग)?\\s*${esc(w)}|${esc(w)}\\s*(?:x\\s*)?\\d+`, "iu");
    if (re.test(t)) return true;
  }
  return false;
}

const MONTH_OR_DAY = "(?:jan|january|janvari|feb|february|farvari|mar|march|apr|april|may|june?|july?|aug|august|sep|sept|september|oct|october|nov|november|dec|december|disambar|tarikh|tareekh|tarik|जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर|तारीख)";
/** "30 dec" / "15 tarikh": this number is only a date in the text (said once, before a month word) */
export function dueDayOnly(n: number, text: string): boolean {
  if (!Number.isInteger(n) || n < 1 || n > 31) return false;
  const t = wordsToDigits(text).text;
  const all = [...t.matchAll(new RegExp(`(?<![\\d.,])${n}(?![\\d.,])`, "g"))].length;
  return all === 1 && new RegExp(`(?<![\\d.,])${n}\\s*(?:st|nd|rd|th)?\\s*${MONTH_OR_DAY}(?![\\p{L}])`, "iu").test(t);
}

// New message: drop any number Gemini returned that the user did not type,
// and any payment status the message does not actually state.
export function keepStatedNumbers(entries: RawEntry[], text: string): RawEntry[] {
  const nums = numbersIn(text);
  const paymentStated = hasPaymentWords(text);
  return entries.map((e) => {
    const c = { ...e };
    for (const f of NUMBER_FIELDS) {
      if (c[f] == null) continue;
      if (f === "amount_paid" && c[f] === 0 && NOTHING_PAID_RE.test(text)) continue; // "udhaar" = ₹0 received
      if (!nums.has(c[f] as number)) {
        console.log(`Dropped invented ${f}=${c[f]} (not in the message)`);
        c[f] = null;
      }
    }
    if (!paymentStated && (c.amount_paid != null || c.fully_paid != null || c.balance != null)) {
      console.log(`Dropped assumed payment (amount_paid=${c.amount_paid}, fully_paid=${c.fully_paid}, balance=${c.balance}): no payment words`);
      c.amount_paid = null;
      c.fully_paid = null;
      c.balance = null;
    }
    // "baaki 30 dec tk": 30 is the due DAY, not ₹30 baaki (bug 1 Dec). Dropped when that number is
    // said only once and right before a month word / "tarikh".
    if (c.balance != null && dueDayOnly(c.balance, text)) {
      console.log(`Dropped balance=${c.balance}: it is the due date ("${c.balance} <month>")`);
      c.balance = null;
    }
    // "2000 advance": a PART payment, never the total (even if Gemini also put it in total)
    c.advance = paymentStated && ADVANCE_RE.test(text) && (c.amount_paid != null || c.total != null);
    if (c.advance) {
      const amount = c.amount_paid ?? c.total!;
      const saidOnce = numberGroups(text).filter((g) => g.values.includes(amount)).length === 1;
      if (c.total === amount && saidOnce) c.total = null;
      c.amount_paid = amount;
      c.fully_paid = false;
    }
    // "udhaar" / "nahi mila" with no amount = nothing received now (the user's own words)
    if (paymentStated && c.amount_paid == null && !c.fully_paid && NOTHING_PAID_RE.test(text)) {
      c.amount_paid = 0;
      c.fully_paid = false;
    }
    c.payment_stated = paymentStated && (c.amount_paid != null || c.fully_paid != null || c.balance != null);
    c.paid_for_total = null; // locked to the total by conversation.ts once the total is known
    c.full_word_conflict = paymentStated && fullWordConflict(text, c);
    // "10 bottle 2000, poora payment, 1500 mile" read as "total 1500, fully paid": a LARGER amount was
    // also said, so the total is not 1500 for sure. Leave it open: "2000 kya hai?" offers [Total ₹2,000],
    // then "Poora ₹2,000 mila ya sirf ₹1,500?" is asked (never picked).
    if (c.full_word_conflict && c.total != null && c.total === c.amount_paid &&
        [...nums].some((n) => n > (c.total as number) && n !== c.quantity)) {
      console.log(`"poora" + a larger amount: total ${c.total} left open`);
      c.total = null;
      c.unit_price = null;
    }
    // A number that belongs to the variant's size ("500 ml") is never money or a quantity
    // (unless it was also said separately)
    const sizeNums = c.variant_words ? numbersIn(c.variant_words) : new Set<number>();
    for (const f of NUMBER_FIELDS) {
      const v = c[f] as number | null;
      if (v != null && sizeNums.has(v) && numberGroups(text).filter((g) => g.values.includes(v)).length <= 1) {
        console.log(`Dropped ${f}=${v}: it is the size in "${c.variant_words}"`);
        c[f] = null;
      }
    }
    // A due day must be a number the user said, like every other number
    if (c.due_day != null && !nums.has(c.due_day)) c.due_day = null;
    // A sale date must be written as a date in the message
    const dates = datesIn(text);
    if (c.sale_day != null && !dates.some((d) => d.day === c.sale_day && (c.sale_month == null || d.month === c.sale_month))) {
      c.sale_day = null; c.sale_month = null;
    }
    c.lead_source = c.entry_type === "sale" ? leadSourceIn(text, c.lead_source) : null;
    // "PO 45 din" / "45 days credit" / "30 din mein dega": a due in N days (if the AI left it out)
    if (c.due_in_days == null && c.due_day == null && !c.due_date) {
      const m = wordsToDigits(text).text.match(/(?:\b(?:po|p\.o\.?|credit|payment|udhaar|udhar)\s*:?\s*)(\d{1,3})\s*(?:din|days?|दिन)\b|\b(\d{1,3})\s*(?:din|days?|दिन)\s*(?:ka|ke|ki)?\s*(?:credit|po|udhaar|udhar|mein|me|में|baad|tak|bad)\b/iu);
      const n = m ? Number(m[1] ?? m[2]) : NaN;
      if (n >= 1 && n <= 365) c.due_in_days = n;
    }
    // The sale date first: "PO 45 din" / "15 tarikh tak" count from the day of the sale
    const dated = resolveSaleDate(c, todayIST().date);
    return resolveDueDate(dated, dated.sale_date ?? todayIST().date);
  });
}

// Correction: Gemini may only change what the reply mentions.
//  - a value that was there must not disappear (put it back)
//  - a changed number must appear in the reply (otherwise undo the change)
export function guardCorrection(oldE: RawEntry[], newE: RawEntry[], reply: string): RawEntry[] {
  if (oldE.length !== newE.length) return keepStatedNumbers(newE, reply); // sale added/removed
  const nums = numbersIn(reply);
  return newE.map((n, i) => {
    const o = oldE[i];
    const c = { ...n } as Record<string, unknown>;
    for (const f of KEEP_FIELDS) {
      if (c[f] == null && o[f] != null) c[f] = o[f]; // Gemini dropped it: restore
    }
    for (const f of NUMBER_FIELDS) {
      if (c[f] != null && c[f] !== o[f] && !nums.has(c[f] as number)) {
        if (f === "amount_paid" && c[f] === 0 && NOTHING_PAID_RE.test(reply)) continue;
        console.log(`Undid ${f}: ${o[f]} -> ${c[f]} (number not in the reply)`);
        c[f] = o[f];
      }
    }
    // A reply without payment words can't change the payment status
    if (!hasPaymentWords(reply)) {
      if (c.amount_paid !== o.amount_paid || c.fully_paid !== o.fully_paid) {
        console.log("Undid payment change: no payment words in the reply");
      }
      c.amount_paid = o.amount_paid;
      c.fully_paid = o.fully_paid;
      c.balance = o.balance ?? null;
      c.advance = o.advance ?? false;
      c.payment_stated = o.payment_stated ?? false;
      c.paid_for_total = o.paid_for_total ?? null; // still tied to the old total
      c.full_word_conflict = o.full_word_conflict ?? false;
      keepResolvedCustomer(c, o);
    } else {
      // "udhaar" / "nahi mila" with no amount = nothing received now
      if (c.amount_paid == null && !c.fully_paid && NOTHING_PAID_RE.test(reply)) {
        c.amount_paid = 0;
        c.fully_paid = false;
      }
      // A new payment statement replaces an old "baaki" amount unless this reply gives one
      if (c.balance === o.balance && !numbersIn(reply).has(c.balance as number)) c.balance = null;
      c.advance = ADVANCE_RE.test(reply) ? c.amount_paid != null : (o.advance ?? false) && c.amount_paid === o.amount_paid;
      if (c.advance) c.fully_paid = false;
      c.payment_stated = c.amount_paid != null || c.fully_paid != null || c.balance != null;
      c.paid_for_total = null; // the user spoke about payment now: re-lock to the new total
      // Only if THIS reply says "poora" and gives the amount itself (a plain "poora" answer is clear)
      c.full_word_conflict = fullWordConflict(reply, c as unknown as RawEntry);
    }
    keepResolvedCustomer(c, o);
    // A variant chosen earlier stays while the product is the same
    if (c.variant_id == null && o.variant_id != null && (c.item_words ?? "") === (o.item_words ?? "")) c.variant_id = o.variant_id;
    // A changed due day must be a number said in this reply
    if (c.due_day != null && c.due_day !== o.due_day && !nums.has(c.due_day as number)) c.due_day = o.due_day ?? null;
    if (o.lead_source && !c.lead_source) c.lead_source = o.lead_source;
    const dated = resolveSaleDate(c as unknown as RawEntry, todayIST().date);
    return resolveDueDate(dated, dated.sale_date ?? todayIST().date);
  });
}

// ---------- The due date, worked out in code (never by Gemini) ----------
// From what was said: a day ("30 tarikh" = the next 30th on or after today), a day + month
// ("5 December" = the next 5 Dec), or a number of days ("kal" = tomorrow). A date Gemini gave
// for other phrasings (e.g. a weekday) is kept only if it is within the next year.
export function resolveDueDate(e: RawEntry, todayIso: string): RawEntry {
  const c = { ...e };
  const [ty, tm, td] = todayIso.split("-").map(Number);
  const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = c.due_day, month = c.due_month;
  if (day != null && day >= 1 && day <= 31) {
    if (month != null && month >= 1 && month <= 12) {
      let y = ty;
      if (month < tm || (month === tm && day < td)) y++;
      c.due_date = iso(y, month, Math.min(day, daysIn(y, month)));
    } else {
      let y = ty, m = tm;
      if (day < td) { m++; if (m > 12) { m = 1; y++; } }
      c.due_date = iso(y, m, Math.min(day, daysIn(y, m)));
    }
  } else if (c.due_in_days != null && c.due_in_days >= 0 && c.due_in_days <= 366) {
    c.due_date = new Date(Date.UTC(ty, tm - 1, td + c.due_in_days)).toISOString().slice(0, 10);
  } else if (c.due_date) {
    const g = Date.parse(`${c.due_date}T00:00:00Z`), today = Date.UTC(ty, tm - 1, td);
    if (!(g >= today && g <= today + 366 * 86400000)) c.due_date = null; // not believable: drop
  }
  return c;
}

// ---------- The sale date (a register page may show yesterday's sales) ----------
// The most recent date on or before today with that day (and month, if written). Never in
// the future. Today -> null (shown as nothing; the sale is simply today's).
export function resolveSaleDate(e: RawEntry, todayIso: string): RawEntry {
  const c = { ...e };
  const day = c.sale_day, month = c.sale_month;
  if (day == null || day < 1 || day > 31) { c.sale_date = null; return c; }
  const [ty, tm, td] = todayIso.split("-").map(Number);
  const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  let y = ty, m = month != null && month >= 1 && month <= 12 ? month : tm;
  if (month != null && month >= 1 && month <= 12) {
    if (m > tm || (m === tm && day > td)) y--;
  } else if (day > td) {
    m--; if (m < 1) { m = 12; y--; }
  }
  const date = iso(y, m, Math.min(day, daysIn(y, m)));
  c.sale_date = date === todayIso ? null : date;
  return c;
}

// ---------- Photo -> exact text ----------
// Like voice: the text is then handled exactly like a typed message.
const PHOTO_SCHEMA = {
  type: "OBJECT",
  properties: {
    clear: { type: "BOOLEAN", description: "false if there is no readable business text" },
    text: { type: "STRING", description: "the text exactly as written, line by line" },
    is_bill: { type: "BOOLEAN", description: "true for a printed or written bill / invoice / cash memo with item lines" },
    supplier: { type: "STRING", nullable: true, description: "bill only: the business that ISSUED the bill (header / logo / letterhead at the top), as written; never the 'M/s' / 'Billed to' / 'Party' / 'Buyer' name" },
    bill_no: { type: "STRING", nullable: true, description: "bill only: the bill / invoice number, as written" },
    bill_date: { type: "STRING", nullable: true, description: "bill only: the bill date, as written" },
    bill_lines: {
      type: "ARRAY", description: "bill only: one per goods line, values copied as written",
      items: {
        type: "OBJECT",
        properties: {
          qty: { type: "STRING", description: "quantity with its unit, as written (e.g. \"100 PCS\")" },
          item: { type: "STRING", description: "the item description, as written (no HSN code)" },
          rate: { type: "STRING", nullable: true, description: "the rate per unit, as written" },
        },
        required: ["qty", "item"],
      },
    },
  },
  required: ["clear", "text"],
  propertyOrdering: ["clear", "text", "is_bill", "supplier", "bill_no", "bill_date", "bill_lines"],
};

// A bill's short summary (supplier, number, date, goods lines): shown instead of the whole bill
export interface BillRead { supplier: string | null; bill_no: string | null; bill_date: string | null; lines: { qty: string; item: string; rate: string | null }[] }
export interface PhotoRead { clear: boolean; text: string; bill: BillRead | null }

// Never echo contact details back: phone numbers, e-mail addresses and GSTINs are hidden
export function hideContacts(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "…")
    .replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/gi, "…")
    .replace(/(\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, "…")
    .replace(/\b0\d{2,4}[\s-]?\d{6,8}\b/g, "…");
}

export async function readPhoto(image: Uint8Array, mime: string, items: Item[], biz: BizInfo): Promise<PhotoRead> {
  const prompt = `You copy the writing from a photo or PDF sent by the team of ${about(biz)}.
It is usually a register / notebook page, a
bill or cash memo, or a note. Known products: ${items.map((i) => i.name).join(", ") || "(none)"}.

Copy EXACTLY what is written, line by line, in reading order:
- Keep every number exactly as written: digits stay digits, words stay words, dates stay as written
  (e.g. "28/11"). Do NOT calculate, add, total, round or guess anything.
- Keep Hindi in Devanagari and Hinglish/English as written. Do not translate or correct spelling.
- Skip text that is crossed out. Skip printed headings only if they are not about a sale.
- If there is no readable business writing (a selfie, a product photo, a blank page, too blurry):
  clear = false, text = "". NEVER make up text: a wrong copy could record a sale that never happened.
- A PDF may have several pages: copy every page in order.
- If it is a bill / invoice / cash memo with item lines: is_bill = true, and ALSO fill supplier (the
  seller's name), bill_no, bill_date and bill_lines (qty with unit, item description, rate), all copied
  as written. Otherwise is_bill = false and leave those out.
- supplier = the business that ISSUED the bill: the name in the header / logo / letterhead at the top.
  The name after "M/s", "Billed to", "Party", "Buyer" or "Shipped to" is the buyer, never the supplier.
  ${biz.name} is the buyer, never the supplier. If the issuer is not clear, leave supplier out.
- Copy the logo / header name as the FIRST line of text, even if it is only a few letters (e.g. "KDS").`;
  const { json } = await generateJson(prompt, [
    { inline_data: { mime_type: mime.split(";")[0].trim() || "image/jpeg", data: toBase64(image) } },
    { text: "Copy the writing in this photo or document." },
  ], PHOTO_SCHEMA);
  const text = String(json?.text ?? "").trim();
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  // deno-lint-ignore no-explicit-any
  const lines = (Array.isArray(json?.bill_lines) ? json.bill_lines : []).map((l: any) => ({ qty: str(l?.qty) ?? "", item: str(l?.item) ?? "", rate: str(l?.rate) }))
    .filter((l: { item: string }) => l.item);
  const bill = json?.is_bill === true && (lines.length || str(json?.supplier))
    ? { supplier: str(json?.supplier), bill_no: str(json?.bill_no), bill_date: str(json?.bill_date), lines }
    : null;
  return { clear: json?.clear !== false && text.length > 0, text, bill };
}

// ---------- Our own checks for a sale (no AI here) ----------
// Returns the cleaned sale plus ONE question to ask if something is missing/wrong.
export function checkSale(raw: RawEntry, items: Item[], defaultChannel: string, isOwner = false): { sale: Sale; question: Question | null } {
  const { item, options, guess } = matchItem(raw, items);
  // The variant: chosen already, the only one, or named in the message ("500 ml"); otherwise asked
  const variants = (item?.variants ?? []).filter((v) => v.active !== false);
  const variant = !item ? null
    : (raw.variant_id ? variants.find((v) => v.id === raw.variant_id) : undefined)
      ?? (variants.length === 1 ? variants[0] : matchVariant([raw.variant_words, raw.item_words], variants));
  const qty = raw.quantity;
  let unit = raw.unit_price;
  let total = raw.total;

  // "500 paid, 500 baaki": the total is paid + baaki (worked out in code, not asked)
  const said = raw.payment_stated === true;
  // "10 bottle 2000 paid" (paid IN FULL, no total or rate stated): that amount is the whole sale.
  // (Not fully paid -> "Kya poori sale ₹X ki thi?" is asked instead.)
  // (Never when "poora" comes with another amount: that conflict is always asked about.)
  if (said && raw.fully_paid === true && !raw.full_word_conflict && total == null && unit == null && raw.amount_paid != null && raw.amount_paid > 0 && raw.balance == null) {
    total = raw.amount_paid;
  }
  if (said && !raw.fully_paid && total == null && unit == null && raw.amount_paid != null && raw.balance != null) {
    total = round2(raw.amount_paid + raw.balance);
  }
  // Fill the missing one of rate / total. The TOTAL is what counts; the rate is optional and is
  // only shown if it is a whole number (₹1,400 for 3 shows "3 Thermos = ₹1,400", never "@ ₹466.67",
  // and is never asked: founder, 28 Nov "khud hi calculate karlo").
  if (qty && qty > 0) {
    if (total == null && unit != null) total = round2(unit * qty);
    if (unit == null && total != null && Number.isInteger(round2(total / qty))) unit = round2(total / qty);
  }

  // HARD RULE: payment is never assumed. Payment info counts only if it came from the
  // user (payment_stated) AND was given for this same total. Otherwise it is ignored and
  // the payment question (with buttons) is asked, whatever Gemini or other code produced.
  const paymentKnown = paymentIsStated(raw, total);
  // "2000 total, 500 baaki" (no paid amount said): paid = total - baaki
  const fromBalance = raw.amount_paid == null && raw.balance != null && total != null ? round2(total - raw.balance) : null;
  const paid = !paymentKnown ? null : raw.fully_paid && total != null ? total : raw.amount_paid ?? fromBalance;
  // Total, paid and baaki all said, but they don't add up (or baaki is more than the total): ask
  const balanceWrong = paymentKnown && !raw.fully_paid && raw.balance != null && total != null && paid != null &&
    (round2(paid + raw.balance) !== total || paid < 0);
  const balance = total != null && paid != null ? round2(total - paid) : null;

  const sale: Sale = {
    item_id: item?.id ?? null,
    item_name: item ? (variants.length > 1 && variant ? `${item.name} ${variant.name}` : item.name) : raw.item_words,
    variant_id: variant?.id ?? null,
    lead_source: raw.lead_source ?? null,
    quantity: qty,
    unit_price: unit,
    total,
    amount_paid: paid,
    balance_due: balance,
    // No due date said: 15 days after the sale
    due_date: balance && balance > 0 ? (raw.due_date ?? addDaysIso(raw.sale_date ?? todayIST().date, DEFAULT_DUE_DAYS)) : null,
    sale_date: raw.sale_date ?? null,
    customer_name: raw.customer_name,
    customer_phone: raw.customer_phone,
    channel: raw.channel ?? defaultChannel,
    notes: cleanNote(raw.notes),
  };

  // Ask about the FIRST problem only (one short question at a time)
  // (texts are in messages.ts; here only WHICH question and its values)
  let question: Question | null = null;
  const q = (kind: QuestionKind, key: MsgKey, params: Question["params"] = {}, opts?: Item[]): Question =>
    ({ kind, key, params, ...(opts ? { options: opts } : {}) });
  if (guess) question = q("item", "q_item_guess", { words: raw.item_words ?? "", guess: guess.name }, [guess, ...items.filter((i) => i.id !== guess.id)]);
  else if (!raw.item_words && options.length === 0) question = q("item", "q_item_missing", {}, items);
  else if (!item && options.length > 1) question = q("item", "q_item_choice", {}, options);
  else if (!item) question = q("item", "q_item_unknown", { words: raw.item_words ?? "", owner: isOwner ? 1 : 0 }, items);
  else if (variants.length > 1 && !variant) {
    // "Kaunsi bottle?": most-sold first, General / mixed last
    const ordered = [...variants].sort((a, b) => Number(a.is_general) - Number(b.is_general) || (b.sold_count ?? 0) - (a.sold_count ?? 0));
    question = { kind: "variant", key: "q_variant", params: { item: item.name }, variantOptions: ordered };
  } else if (!qty || qty <= 0) question = q("quantity", "q_quantity", { item: item.name });
  else if (unit == null && total == null && raw.payment_stated && raw.amount_paid != null && !raw.fully_paid && !raw.advance) {
    question = q("paid_is_total", "q_paid_is_total", { qty, item: item.name, amount: rupees(raw.amount_paid) });
  } else if (unit == null && total == null) question = q("price", "q_price", { qty, item: item.name });
  else if (raw.unit_price != null && raw.total != null && round2(raw.unit_price * qty) !== round2(raw.total)) {
    question = q("total_mismatch", "q_total_mismatch",
      { rate: rupees(raw.unit_price), qty, calc: rupees(raw.unit_price * qty), total: rupees(raw.total) });
  } else if (balanceWrong) {
    question = q("balance_mismatch", "q_balance_mismatch",
      { total: rupees(total!), paid: rupees(Math.max(paid!, 0)), balance: rupees(raw.balance!) });
  } else if (paid == null) question = q("payment", "q_payment", { total: rupees(total!) });
  else if (raw.full_word_conflict && raw.amount_paid != null && raw.amount_paid < total!) {
    // "poora" AND a smaller amount: never pick one, ask
    question = q("full_or_part", "q_full_or_part", { qty: qty!, item: item.name, total: rupees(total!), paid: rupees(raw.amount_paid) });
  }
  else if (paid > total!) question = q("overpaid", "q_overpaid", { paid: rupees(paid), total: rupees(total!) });
  else if (raw.due_date && balance! <= 0) {
    // Contradiction: everything paid, yet "baaki ... tak" was said. Ask, don't drop it.
    question = q("paid_but_due", "q_paid_but_due", { total: rupees(total!), date_iso: raw.due_date });
  } else if (balance! > 0 && !raw.customer_name) question = q("customer", "q_customer", { balance: rupees(balance!) });

  return { sale, question };
}

// Payment info counts only if the user gave it, for this same total
export function paymentIsStated(raw: RawEntry, total: number | null): boolean {
  if (raw.payment_stated !== true) return false;
  return raw.paid_for_total == null || total == null || raw.paid_for_total === total;
}

// Decide the item in CODE (never just trust the AI's pick):
//  1. The written words equal an item name ("white mug")     -> that item.
//  2. Otherwise combine our own word matches with every item the AI said the
//     words could mean. Exactly one -> that item. Several -> ask. None -> ask.
// So plain "mug" (matches White Mug AND Magic Mug) always gets a question.
//  3. Our code didn't recognise the words at all, but the AI names ONE item (often a mishearing,
//     "ki che" -> Keychain): that is only a GUESS, and the user is asked to confirm it.
export function matchItem(raw: RawEntry, items: Item[]): { item: Item | null; options: Item[]; guess?: Item } {
  const words = raw.item_words?.trim().toLowerCase() ?? "";
  const exact = words ? items.find((i) => i.name.toLowerCase() === words) : undefined;
  if (exact) return { item: exact, options: [exact] };
  // Another name the owner set ("naam: magic cup = magic mug")
  const byAlias = words ? items.filter((i) => (i.aliases ?? []).some((a) => a && (words === a.toLowerCase() || words.includes(a.toLowerCase())))) : [];
  if (byAlias.length === 1) return { item: byAlias[0], options: byAlias };

  // Our own matches: the written words, Hindi words for the category, or the same SOUND
  // ("ki chain", "botal", "thermas": see soundKey)
  const byWords = words ? [...new Set([...similarItems(words, items), ...hindiItems(words, items), ...soundItems(words, items)])] : [];
  const fromAi = items.filter((i) => (raw.item_candidates ?? []).includes(i.name));
  if (words && byWords.length === 0 && fromAi.length === 1) return { item: null, options: fromAi, guess: fromAi[0] };
  let options = [...new Set([...byWords, ...fromAi])];

  // Extra guard (e.g. Hindi "मग", which our word match can't read): if the one
  // option shares its category with other items, the words must contain its
  // distinguishing word ("white"/"सफेद", "magic"/"मैजिक"); otherwise ask.
  if (options.length === 1) {
    const only = options[0];
    const siblings = items.filter((i) => i.category && i.category === only.category);
    if (siblings.length > 1 && !hasDistinguishingWord(words, only)) options = siblings;
  }
  return { item: options.length === 1 ? options[0] : null, options };
}

// Other ways people write the words that tell similar items apart
const WORD_ALIASES: Record<string, string[]> = {
  white: ["white", "safed", "safaid", "सफेद", "सफ़ेद", "व्हाइट", "वाइट"],
  magic: ["magic", "majic", "जादुई", "मैजिक", "मेजिक", "मैजिक़"],
};
function hasDistinguishingWord(words: string, item: Item): boolean {
  const category = (item.category ?? "").toLowerCase();
  const special = item.name.toLowerCase().split(/\s+/).filter((w) => w && w !== category);
  if (special.length === 0) return true; // item name is just the category, e.g. "Bottle"
  return special.some((w) => (WORD_ALIASES[w] ?? [w]).some((alias) => words.includes(alias)));
}

// Drop a note that only repeats payment words (already captured in amount_paid)
const PAYMENT_WORDS = new Set([
  "poora", "pura", "poore", "pure", "full", "fully", "paid", "payment", "pay", "cash", "nakad",
  "mila", "mile", "diya", "diye", "de", "advance", "ka", "ki", "ke", "mein", "me", "hai", "ho", "gaya", "gya",
  "पूरा", "पूरे", "पेमेंट", "भुगतान", "नकद", "कैश", "मिला", "मिले", "दिया", "दिए", "का", "की", "के", "में", "है", "हो", "गया",
]);
function cleanNote(note: string | null): string | null {
  if (!note?.trim()) return null;
  const words = note.toLowerCase().split(/[\s,.;:!?()\-]+/).filter(Boolean);
  return words.every((w) => PAYMENT_WORDS.has(w)) ? null : note.trim();
}

// The ONE item some words clearly mean (by code only, no AI): for owner setup messages
// ("stock: white mug 550"). Ambiguous ("mug") or unknown -> null.
export function itemForWords(words: string, items: Item[]): Item | null {
  const { item } = matchItem({ item_words: words.trim(), item_candidates: [] } as unknown as RawEntry, items);
  return item;
}

// The variant named in these words ("500 ml" / "500ml" -> "500ml"); exact name first. null if none or unclear.
const compact = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export function matchVariant(texts: (string | null | undefined)[], variants: Variant[]): Variant | null {
  const named = variants.filter((v) => !v.is_general && compact(v.name).length >= 2);
  for (const tx of texts.map((x) => compact(x ?? "")).filter(Boolean)) {
    const exact = named.filter((v) => compact(v.name) === tx);
    if (exact.length === 1) return exact[0];
    const inside = named.filter((v) => tx.includes(compact(v.name)));
    // the longest name wins ("1500ml" over "500ml" when the text says 1500ml)
    inside.sort((a, b) => compact(b.name).length - compact(a.name).length);
    if (inside.length && (inside.length === 1 || compact(inside[0].name).length > compact(inside[1].name).length)) return inside[0];
  }
  return null;
}

// Hindi words for an item's category ("बोतल" -> Bottle)
function hindiItems(words: string, items: Item[]): Item[] {
  return items.filter((i) => (HINDI_ITEM_WORDS[(i.category ?? "").toLowerCase()] ?? []).some((h) => words.includes(h)));
}
// The "sound" of a word, for mishearings and spellings: consonants only (vowels, y and h dropped,
// doubled letters once, a final s dropped). "keychain", "ki chain", "keychains" -> "kcn";
// "bottle", "botal" -> "btl"; "thermos", "thermas" -> "trm". "ki che" -> "kc" is NOT Keychain.
// Devanagari consonants -> Roman, so Hindi spellings ("थर्मास", "बोटल") get the same sound key
const DEVANAGARI: Record<string, string> = {
  "क": "k", "ख": "k", "ग": "g", "घ": "g", "च": "c", "छ": "c", "ज": "j", "झ": "j", "ट": "t", "ठ": "t", "ड": "d", "ढ": "d",
  "ण": "n", "त": "t", "थ": "t", "द": "d", "ध": "d", "न": "n", "प": "p", "फ": "f", "ब": "b", "भ": "b", "म": "m", "य": "y",
  "र": "r", "ल": "l", "व": "v", "श": "s", "ष": "s", "स": "s", "ह": "h", "ं": "n", "ॅ": "", "ऑ": "o",
};
export function soundKey(s: string): string {
  const roman = s.replace(/[\u0900-\u097F]/g, (ch) => DEVANAGARI[ch] ?? (/[\u0905-\u0914]/.test(ch) ? "a" : ""));
  return roman.toLowerCase().replace(/[^a-z]/g, "").replace(/e?s$/, "").replace(/[aeiouyh]/g, "").replace(/(.)\1+/g, "$1");
}
function soundItems(words: string, items: Item[]): Item[] {
  const k = soundKey(words);
  if (k.length < 2) return [];
  return items.filter((i) => soundKey(i.name) === k || (i.category && soundKey(i.category) === k));
}

// Items whose name contains the given words (or the other way round)
function similarItems(name: string, items: Item[]): Item[] {
  const n = name.trim().toLowerCase();
  return items.filter((i) => i.name.toLowerCase().includes(n) || n.includes(i.name.toLowerCase()));
}

// (Sale summaries, money and date formatting live in messages.ts)

// A customer already resolved ("Shivam" -> "Shivam bhaiya", or the new "Shivam (2)") stays resolved
// when a later reply repeats the first name or says nothing about the customer
// deno-lint-ignore no-explicit-any
function keepResolvedCustomer(c: any, o: any) {
  if (o.customer_typed && o.customer_checked && (!c.customer_name || c.customer_name === o.customer_typed)) c.customer_name = o.customer_name;
  if (c.customer_name === o.customer_name) {
    if (o.customer_checked) c.customer_checked = o.customer_checked;
    if (o.customer_typed) c.customer_typed = o.customer_typed;
    if (o.customer_new) c.customer_new = o.customer_new;
  }
}

export const DEFAULT_DUE_DAYS = 15;
export const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function todayIST(): { date: string; weekday: string } {
  const now = new Date();
  const date = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
  const weekday = now.toLocaleDateString("en-US", { weekday: "long", timeZone: "Asia/Kolkata" });
  return { date, weekday };
}
