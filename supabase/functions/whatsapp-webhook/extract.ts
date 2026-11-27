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

// ---------- The JSON shape Gemini must answer in ----------
const nullableString = (description?: string) => ({ type: "STRING", nullable: true, ...(description ? { description } : {}) });
const ENTRY_FIELDS = [
  "entry_type", "item_words", "item_candidates", "quantity", "unit_price", "total", "amount_paid",
  "due_date", "customer_name", "customer_phone", "channel", "notes",
];
// Built per call so item_candidates can only contain names from our item list
const buildSchema = (items: Item[]) => ({
  type: "OBJECT",
  properties: {
    entries: {
      type: "ARRAY",
      items: {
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
          due_date: nullableString("YYYY-MM-DD"),
          customer_name: nullableString(),
          customer_phone: nullableString(),
          channel: { type: "STRING", nullable: true, enum: ["walk_in"] },
          notes: nullableString("Only details not captured in other fields, e.g. design or colour"),
        },
        required: ENTRY_FIELDS,
        propertyOrdering: ENTRY_FIELDS,
      },
    },
  },
  required: ["entries"],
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
- Copy numbers exactly. NEVER invent or assume a value: if it is not stated, return null.
- item_words: the item words exactly as written (e.g. "mug", "white mugs", "थर्मस"). Do not complete
  or correct them. item_candidates: EVERY known item the words could mean. If the words fit more than
  one known item (e.g. just "mug" fits both White Mug and Magic Mug), list all of them; never pick one.
- Money is in rupees. "5k" = 5000, "1.5 lakh" = 150000, "dhai sau" = 250.
- Sale: quantity = number of units. unit_price = price per unit only if stated ("200 ka ek", "@200").
  total = total amount only if stated. amount_paid = money received now ("mila", "diya", "advance",
  "paid"). If the message says it was fully paid ("poora paid", "cash mein poora", "full payment"),
  set amount_paid equal to the total. If payment is not mentioned at all, amount_paid = null.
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

// ---------- Our own checks for a sale (no AI here) ----------
// Returns the cleaned sale plus ONE question to ask if something is missing/wrong.
export function checkSale(raw: RawEntry, items: Item[], defaultChannel: string): { sale: Sale; question: string | null } {
  const { item, options } = matchItem(raw, items);
  const qty = raw.quantity;
  let unit = raw.unit_price;
  let total = raw.total;

  // Fill the missing one of rate / total
  if (qty && qty > 0) {
    if (total == null && unit != null) total = round2(unit * qty);
    if (unit == null && total != null) unit = round2(total / qty);
  }

  const paid = raw.amount_paid;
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
  let question: string | null = null;
  const names = items.map((i) => i.name).join(", ");
  if (!raw.item_words && options.length === 0) question = `Kaunsa item becha? (${names})`;
  else if (!item && options.length > 1) question = `Kaunsa? ${options.map((i) => i.name).join(" ya ")}?`;
  else if (!item) question = `"${raw.item_words}" item list mein nahi mila. Inme se kaunsa? ${names}`;
  else if (!qty || qty <= 0) question = `Kitne ${item.name} beche?`;
  else if (unit == null && total == null) question = `${qty} ${item.name} kis rate pe beche? (ek ka rate ya total bataiye)`;
  else if (raw.unit_price != null && raw.total != null && round2(raw.unit_price * qty) !== round2(raw.total)) {
    question = `Rate ${rupees(raw.unit_price)} × ${qty} = ${rupees(raw.unit_price * qty)} hota hai, par total ${rupees(raw.total)} bola. Sahi total kitna hai?`;
  } else if (paid == null) question = `${rupees(total!)} mein se kitna payment mila? (poora ya kitna)`;
  else if (paid > total!) question = `Payment ${rupees(paid)} total ${rupees(total!)} se zyada hai. Sahi amount bataiye.`;
  else if (balance! > 0 && !raw.customer_name) question = `${rupees(balance!)} baaki kis customer ka hai? Naam bataiye.`;

  return { sale, question };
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

export function confirmationText(sales: Sale[]): string {
  if (sales.length === 1) {
    return `Sale: ${saleLine(sales[0])}\n\nSave karne ke liye 1, badalne ke liye 2.`;
  }
  const lines = sales.map((s, i) => `${i + 1}. ${saleLine(s)}`).join("\n\n");
  return `${sales.length} sales:\n\n${lines}\n\nSab save karne ke liye 1, badalne ke liye 2.`;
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function todayIST(): { date: string; weekday: string } {
  const now = new Date();
  const date = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
  const weekday = now.toLocaleDateString("en-US", { weekday: "long", timeZone: "Asia/Kolkata" });
  return { date, weekday };
}
