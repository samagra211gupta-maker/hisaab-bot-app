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

export const ENTRY_TYPES = [
  "sale", "stock_received", "expense", "payment_received",
  "stock_correction", "question", "setup", "unknown",
] as const;

export interface Item { id: number; name: string; category: string | null }

// What Gemini returns for each entry (all fields present, unknown = null)
export interface RawEntry {
  entry_type: typeof ENTRY_TYPES[number];
  item_words: string | null;       // the item words EXACTLY as written ("mug", "थर्मस")
  item_candidates: string[];       // every known item those words could mean
  quantity: number | null;
  unit_price: number | null;
  total: number | null;
  amount_paid: number | null;
  fully_paid: boolean | null;   // "poora mila": paid amount always equals the total
  // Set ONLY by our code, never by Gemini (not in the schema):
  payment_stated?: boolean;       // the payment info came from the user (payment words / button / answer)
  paid_for_total?: number | null; // the total the user's payment info was given for
  due_date: string | null;      // YYYY-MM-DD
  customer_name: string | null;
  customer_phone: string | null;
  channel: "walk_in" | null;    // only when the message says so
  notes: string | null;
}

// A sale after our own checks (what we show and later save)
export interface Sale {
  item_id: number | null;
  item_name: string | null;
  quantity: number | null;
  unit_price: number | null;
  total: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  due_date: string | null;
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
  | "full_after_partial"  // said "kuch baaki hai" but typed the full total (conversation.ts)
  | "paid_is_total"       // only one amount ("500 paid"): is it the full total?
  | "number_which"        // a typed number wasn't used: quantity, rate or payment?
  | "unused_number";      // same, when there are several sales (typed answer)
export interface Question {
  kind: QuestionKind;
  text: string;
  options?: Item[]; // for kind "item": the products to choose from
}

// ---------- The JSON shape Gemini must answer in ----------
const nullableString = (description?: string) => ({ type: "STRING", nullable: true, ...(description ? { description } : {}) });
const ENTRY_FIELDS = [
  "entry_type", "item_words", "item_candidates", "quantity", "unit_price", "total", "amount_paid",
  "fully_paid", "due_date", "customer_name", "customer_phone", "channel", "notes",
];
// Built per call so item_candidates can only contain names from our item list
const buildSchema = (items: Item[]) => ({
  type: "OBJECT",
  properties: { entries: { type: "ARRAY", items: entrySchema(items) } },
  required: ["entries"],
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
    entries: { type: "ARRAY", items: entrySchema(items) },
  },
  required: ["relation", "message_alone", "entries"],
  propertyOrdering: ["relation", "message_alone", "entries"],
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
    quantity: { type: "INTEGER", nullable: true },
    unit_price: { type: "NUMBER", nullable: true, description: "Rupees per unit, only if stated" },
    total: { type: "NUMBER", nullable: true, description: "Total rupees, only if stated" },
    amount_paid: { type: "NUMBER", nullable: true, description: "Rupees received now" },
  fully_paid: { type: "BOOLEAN", nullable: true, description: "true if the message says the full amount was paid" },
    due_date: nullableString("YYYY-MM-DD"),
    customer_name: nullableString(),
    customer_phone: nullableString(),
    channel: { type: "STRING", nullable: true, enum: ["walk_in"] },
    notes: nullableString("Only details not captured in other fields, e.g. design or colour"),
  },
  required: ENTRY_FIELDS,
  propertyOrdering: ENTRY_FIELDS,
});

// ---------- Instructions for Gemini ----------
function buildPrompt(userName: string, role: string, items: Item[], today: string, weekday: string): string {
  const itemList = items.length ? items.map((i) => `- ${i.name}`).join("\n") : "(none yet)";
  return `You read WhatsApp messages from the team of Print Guru, a small trading business in India
selling printed mugs, magic mugs, bottles, keychains and thermos. Messages are in Hindi, English or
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

Rules:
- One message can contain several entries; return all of them in order.
- A sale of a product that is NOT in the known list is still entry_type "sale": put its words in
  item_words and leave item_candidates empty. Never use "unknown" just because the item is new.
- Copy numbers exactly. NEVER invent, calculate or assume a value: if it is not stated, return null.
  Do not work out a total from rate x quantity (or a rate from the total); our code does that.
- item_words: the item words exactly as written (e.g. "mug", "white mugs", "थर्मस"). Do not complete
  or correct them. item_candidates: EVERY known item the words could mean. If the words fit more than
  one known item (e.g. just "mug" fits both White Mug and Magic Mug), list all of them; never pick one.
- Money is in rupees. "5k" = 5000, "1.5 lakh" = 150000, "dhai sau" = 250.
- Sale: quantity = number of units. unit_price = price per unit only if stated ("200 ka ek", "@200").
  total = total amount only if stated. amount_paid = money received now ("mila", "diya", "advance",
  "paid"). If the message says it was fully paid ("poora paid", "cash mein poora", "full payment",
  "paid" with no smaller amount), set fully_paid = true. If the ONLY amount in the message is marked
  paid ("5 pen 500 paid"), that amount is the total: total = 500, fully_paid = true. If an amount is received but not the full
  amount, fully_paid = false. If payment is not mentioned at all, amount_paid = null and fully_paid = null.
  NEVER assume payment: a plain amount ("10 bottle 2000") is the total, NOT a payment. Only payment words
  (paid, poora, mila, diya, cash, advance, udhaar, baaki, पेमेंट, मिला, पूरा, नकद, उधार…) set these fields.
- "baaki", "udhaar", "due" mean money still owed. due_date = when it will be paid, as YYYY-MM-DD.
  A bare day ("30 tarikh") means the next such date on or after today.
- customer_name exactly as said, keep "ji" ("Sharma ji").
- channel = "walk_in" only if the message explicitly says a walk-in / shop customer; otherwise null.
- notes = only details that no other field captures (design, colour, print text), else null.
  Never put payment, price, quantity, customer or due-date words in notes ("poora payment", "cash",
  "पूरा पेमेंट" are already captured by amount_paid).`;
}

// ---------- Ask Gemini ----------
export async function extractEntries(
  parts: GeminiPart[],
  ctx: { userName: string; role: string; items: Item[] },
): Promise<RawEntry[]> {
  const { date, weekday } = todayIST();
  const prompt = buildPrompt(ctx.userName, ctx.role, ctx.items, date, weekday);
  const { json } = await generateJson(prompt, parts, buildSchema(ctx.items));
  return Array.isArray(json?.entries) ? json.entries : [];
}

// ---------- Ask Gemini to apply a reply / correction to a waiting entry ----------
// Used for typed (later: spoken) answers like "Poora", "Magic", "quantity 20 hai".
export async function correctEntries(
  replyParts: GeminiPart[],
  ctx: {
    userName: string; role: string; items: Item[];
    originalText: string; entries: RawEntry[]; shownToUser: string;
  },
): Promise<{ relation: "update" | "new"; entries: RawEntry[]; messageAlone: { item_words: string | null; quantity: number | null } }> {
  const { date, weekday } = todayIST();
  const prompt = buildPrompt(ctx.userName, ctx.role, ctx.items, date, weekday) + `

NOW: a sale is waiting for the sender's confirmation. The user's next WhatsApp message is attached.
Original message: ${JSON.stringify(ctx.originalText)}
Current entries (only values stated so far): ${JSON.stringify(ctx.entries)}
Last thing the bot showed the user: ${JSON.stringify(ctx.shownToUser)}

Decide relation:
- "update" if the message answers the bot's question or changes the waiting sale(s), e.g. "Poora",
  "Magic", "quantity 20 hai", "Verma ji", "2000 mila", "rate 250", "nahi, 28 tarikh".
- "new" ONLY if it is clearly a separate new business message (a different sale, an expense, etc.).
  Then return entries = [].
For "update", return ALL the waiting entries with the change applied, keeping every other value
exactly as it is (same rules as above). Also:
- If the reply means fully paid ("poora", "full", "sab mil gaya"), set fully_paid = true.
  If the reply gives an amount received ("2000 mila"), set amount_paid to it and fully_paid = false.
- If the reply changes the quantity or rate but does not restate the total, set total = null.
  If it changes the total but not the rate, set unit_price = null.
- If the reply names the item, set item_words to the words in the reply and item_candidates to match.
- If the reply removes a sale ("doosri wali hatao"), leave it out.
Also fill message_alone: read the new message ON ITS OWN, ignoring the waiting sale, and give the
product words and the quantity that the message itself states (null for anything it does not state).`;
  const { json } = await generateJson(prompt, replyParts, buildCorrectionSchema(ctx.items));
  return {
    relation: json?.relation === "new" ? "new" : "update",
    entries: Array.isArray(json?.entries) ? json.entries : [],
    messageAlone: { item_words: json?.message_alone?.item_words ?? null, quantity: json?.message_alone?.quantity ?? null },
  };
}

// ---------- "Never invent a number" guards (no AI here) ----------
// Every number we keep must appear in what the user actually typed.

const NUMBER_FIELDS = ["quantity", "unit_price", "total", "amount_paid"] as const;
const KEEP_FIELDS = ["item_words", "quantity", "unit_price", "total", "amount_paid", "fully_paid",
  "due_date", "customer_name", "customer_phone", "notes"] as const;

// All numbers written in a text: "2,000" -> 2000, "5k" -> 5000, "1.5 lakh" -> 150000,
// "2 hazaar" -> 2000, Devanagari digits too. (Number words like "do sau" are not read:
// then the value is dropped and the bot asks, which is safe.)
export function numbersIn(text: string): Set<number> {
  const t = text.replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  const out = new Set<number>();
  const re = /(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|hazaa?r|hajaa?r|हजार|हज़ार|lakh|lac|lakhs|लाख)?/giu;
  for (const m of t.matchAll(re)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    out.add(n);
    const unit = (m[2] ?? "").toLowerCase();
    if (unit) out.add(Math.round(n * (/^(lakh|lac|lakhs|लाख)$/u.test(unit) ? 100000 : 1000)));
  }
  return out;
}

// Words that state a payment status. Without one of these, payment is never assumed.
const PAYMENT_WORDS_RE = new RegExp(
  "(\\b(paid|pay|payment|poora|pura|poore|pure|full|fully|mila|mile|mil|diya|diye|di|cash|nakad|advance|" +
  "received|aaya|aa gaya|aagaya|upi|gpay|phonepe|paytm|online|udhaar|udhar|baaki|baki|credit|due)\\b)" +
  "|पेमेंट|भुगतान|पूरा|पूरे|मिला|मिले|मिल|दिया|दिए|नकद|कैश|एडवांस|उधार|बाकी|बाक़ी",
  "iu",
);
const NOTHING_PAID_RE = /\b(udhaar|udhar|credit|kuch nahi|nahi mila|nhi mila|baad mein)\b|उधार|नहीं मिला|कुछ नहीं/iu;
export const hasPaymentWords = (text: string) => PAYMENT_WORDS_RE.test(text);

// Each number as written, with all the values it can mean ("2k" -> {2, 2000})
function numberGroups(text: string): { raw: string; values: number[] }[] {
  const t = text.replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  const out: { raw: string; values: number[] }[] = [];
  const re = /(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|hazaa?r|hajaa?r|हजार|हज़ार|lakh|lac|lakhs|लाख)?/giu;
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
export function unusedNumbers(text: string, entries: RawEntry[]): number[] {
  const used = new Set<number>();
  const strings: string[] = [];
  for (const e of entries) {
    for (const f of NUMBER_FIELDS) if (e[f] != null) used.add(e[f] as number);
    if (e.due_date) {
      const [y, m, d] = e.due_date.split("-").map(Number);
      [y, m, d].forEach((v) => Number.isFinite(v) && used.add(v));
    }
    // A number that only sits in a NOTE ("300 discount") does not count as used: it may change
    // the money (₹500 baaki vs ₹200), so it is asked about. Names and phone numbers do count.
    strings.push(e.customer_phone ?? "", e.customer_name ?? "", e.item_words ?? "");
  }
  const blob = strings.join(" ").replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  return numberGroups(text)
    .filter((g) => !g.values.some((v) => used.has(v)) && !blob.includes(g.raw))
    .map((g) => g.values.at(-1)!);
}

// Product words people type, per item (plus plurals); Hindi forms by category
const HINDI_ITEM_WORDS: Record<string, string[]> = {
  mug: ["मग"], bottle: ["बोतल", "बॉटल"], keychain: ["कीचेन", "की चेन", "चाबी"], thermos: ["थर्मस", "थरमस", "थर्मोस"],
};
// HARD RULE helper: does the message itself name a product WITH a quantity ("10 bottle",
// "bottle 10", "10 बोतल")? Then it is a new sale, never an answer to a waiting question.
export function mentionsProductAndQuantity(text: string, items: Item[]): boolean {
  const t = text.toLowerCase().replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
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
    if (!paymentStated && (c.amount_paid != null || c.fully_paid != null)) {
      console.log(`Dropped assumed payment (amount_paid=${c.amount_paid}, fully_paid=${c.fully_paid}): no payment words`);
      c.amount_paid = null;
      c.fully_paid = null;
    }
    // "udhaar" / "nahi mila" with no amount = nothing received now (the user's own words)
    if (paymentStated && c.amount_paid == null && !c.fully_paid && NOTHING_PAID_RE.test(text)) {
      c.amount_paid = 0;
      c.fully_paid = false;
    }
    c.payment_stated = paymentStated && (c.amount_paid != null || c.fully_paid != null);
    c.paid_for_total = null; // locked to the total by conversation.ts once the total is known
    return c;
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
      c.payment_stated = o.payment_stated ?? false;
      c.paid_for_total = o.paid_for_total ?? null; // still tied to the old total
    } else {
      // "udhaar" / "nahi mila" with no amount = nothing received now
      if (c.amount_paid == null && !c.fully_paid && NOTHING_PAID_RE.test(reply)) {
        c.amount_paid = 0;
        c.fully_paid = false;
      }
      c.payment_stated = c.amount_paid != null || c.fully_paid != null;
      c.paid_for_total = null; // the user spoke about payment now: re-lock to the new total
    }
    return c as unknown as RawEntry;
  });
}

// ---------- Our own checks for a sale (no AI here) ----------
// Returns the cleaned sale plus ONE question to ask if something is missing/wrong.
export function checkSale(raw: RawEntry, items: Item[], defaultChannel: string, isOwner = false): { sale: Sale; question: Question | null } {
  const { item, options } = matchItem(raw, items);
  const qty = raw.quantity;
  let unit = raw.unit_price;
  let total = raw.total;

  // Fill the missing one of rate / total
  if (qty && qty > 0) {
    if (total == null && unit != null) total = round2(unit * qty);
    if (unit == null && total != null) unit = round2(total / qty);
  }

  // HARD RULE: payment is never assumed. Payment info counts only if it came from the
  // user (payment_stated) AND was given for this same total. Otherwise it is ignored and
  // the payment question (with buttons) is asked, whatever Gemini or other code produced.
  const paymentKnown = paymentIsStated(raw, total);
  const paid = !paymentKnown ? null : raw.fully_paid && total != null ? total : raw.amount_paid;
  const balance = total != null && paid != null ? round2(total - paid) : null;

  const sale: Sale = {
    item_id: item?.id ?? null,
    item_name: item?.name ?? raw.item_words,
    quantity: qty,
    unit_price: unit,
    total,
    amount_paid: paid,
    balance_due: balance,
    due_date: balance && balance > 0 ? raw.due_date : null,
    customer_name: raw.customer_name,
    customer_phone: raw.customer_phone,
    channel: raw.channel ?? defaultChannel,
    notes: cleanNote(raw.notes),
  };

  // Ask about the FIRST problem only (one short question at a time)
  let question: Question | null = null;
  const q = (kind: QuestionKind, text: string, opts?: Item[]) => ({ kind, text, ...(opts ? { options: opts } : {}) });
  if (!raw.item_words && options.length === 0) question = q("item", "Kaunsa item becha?", items);
  else if (!item && options.length > 1) question = q("item", `Kaunsa? ${options.map((i) => i.name).join(" ya ")}?`, options);
  else if (!item) {
    const hint = isOwner ? "(Naya item jodna Stage 4 mein aayega.)" : "(Naya item sirf owner jod sakte hain.)";
    question = q("item", `"${raw.item_words}" list mein nahi hai. Inme se kaunsa tha?\n${hint}`, items);
  }
  else if (!qty || qty <= 0) question = q("quantity", `Kitne ${item.name} beche? Sirf number likhiye.`);
  else if (unit == null && total == null && raw.payment_stated && raw.amount_paid != null && !raw.fully_paid) {
    question = q("paid_is_total", `${rupees(raw.amount_paid)} poora total tha (aur poora mila)?`);
  } else if (unit == null && total == null) question = q("price", `${qty} ${item.name} kis rate pe beche? (ek ka rate ya total bataiye)`);
  else if (raw.unit_price != null && raw.total != null && round2(raw.unit_price * qty) !== round2(raw.total)) {
    question = q("total_mismatch", `Rate ${rupees(raw.unit_price)} × ${qty} = ${rupees(raw.unit_price * qty)} hota hai, par total ${rupees(raw.total)} bola. Sahi total kitna hai?`);
  } else if (paid == null) question = q("payment", `${rupees(total!)} mein se kitna payment mila?`);
  else if (paid > total!) question = q("overpaid", `Payment ${rupees(paid)} total ${rupees(total!)} se zyada hai. Kitna mila? Sirf amount likhiye.`);
  else if (raw.due_date && balance! <= 0) {
    // Contradiction: everything paid, yet "baaki ... tak" was said. Ask, don't drop it.
    question = q("paid_but_due", `${rupees(total!)} poora mil gaya, to "baaki ${shortDate(raw.due_date)} tak" kis cheez ka? Sahi kya hai?`);
  } else if (balance! > 0 && !raw.customer_name) question = q("customer", `${rupees(balance!)} baaki kis customer ka hai? Naam bataiye.`);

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
function matchItem(raw: RawEntry, items: Item[]): { item: Item | null; options: Item[] } {
  const words = raw.item_words?.trim().toLowerCase() ?? "";
  const exact = words ? items.find((i) => i.name.toLowerCase() === words) : undefined;
  if (exact) return { item: exact, options: [exact] };

  const byWords = words ? similarItems(words, items) : [];
  const fromAi = items.filter((i) => (raw.item_candidates ?? []).includes(i.name));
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

// Items whose name contains the given words (or the other way round)
function similarItems(name: string, items: Item[]): Item[] {
  const n = name.trim().toLowerCase();
  return items.filter((i) => i.name.toLowerCase().includes(n) || n.includes(i.name.toLowerCase()));
}

// ---------- Hinglish confirmation text ----------
export function saleLine(s: Sale): string {
  const who = s.customer_name ? `, ${s.customer_name}` : "";
  const rate = s.unit_price != null ? ` @ ${rupees(s.unit_price)}` : "";
  let money = `${rupees(s.total!)} total`;
  if (s.balance_due && s.balance_due > 0) {
    const due = s.due_date ? ` (${shortDate(s.due_date)})` : "";
    money += `, ${rupees(s.amount_paid!)} mila, ${rupees(s.balance_due)} baaki${due}`;
  } else {
    money += ", poora mila ✅";
  }
  const note = s.notes ? `\nNote: ${s.notes}` : "";
  return `${s.quantity} ${s.item_name}${rate}${who}\n${money}${note}`;
}

// One short line for "Badla: 4 Bottle @ ₹200 = ₹800, Verma ji, ₹500 mila"
export function shortLine(s: Sale): string {
  let line = `${s.quantity ?? "?"} ${s.item_name ?? "?"}`;
  if (s.unit_price != null) line += ` @ ${rupees(s.unit_price)}`;
  if (s.total != null) line += ` = ${rupees(s.total)}`;
  if (s.customer_name) line += `, ${s.customer_name}`;
  if (s.amount_paid != null && s.total != null) {
    line += s.amount_paid >= s.total ? ", poora mila" : s.amount_paid === 0 ? ", kuch nahi mila" : `, ${rupees(s.amount_paid)} mila`;
  }
  return line;
}

// footer: the instruction line under the summary (differs for buttons vs typed 1/2)
export function confirmationText(sales: Sale[], footer?: string): string {
  if (sales.length === 1) {
    return `Sale: ${saleLine(sales[0])}\n\n${footer ?? "Save karne ke liye 1, badalne ke liye 2."}`;
  }
  const lines = sales.map((s, i) => `${i + 1}. ${saleLine(s)}`).join("\n\n");
  return `${sales.length} sales:\n\n${lines}\n\n${footer ?? "Sab save karne ke liye 1, badalne ke liye 2."}`;
}

// ---------- Small helpers ----------
export function rupees(n: number): string {
  // Indian grouping: ₹1,50,000. Show paise (2 digits) only when there are any.
  const hasPaise = Math.round(n * 100) % 100 !== 0;
  const digits = hasPaise ? 2 : 0;
  return "₹" + new Intl.NumberFormat("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function todayIST(): { date: string; weekday: string } {
  const now = new Date();
  const date = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
  const weekday = now.toLocaleDateString("en-US", { weekday: "long", timeZone: "Asia/Kolkata" });
  return { date, weekday };
}
