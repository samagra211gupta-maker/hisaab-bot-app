// =====================================================================
// entrytype.ts: small rules for messages whose meaning is clear WITHOUT the AI.
//   cancelWords("Cancel kro sab")      -> cancel the waiting entry (all of them with "sab")
//   asksNewItemOnly("Naya item jhode") -> "Kaunsa item jodna hai? Likhiye: naya item: naam"
//   looksLikeItemList("Dtf 15pc\nSublimation paper 2pc") -> item + quantity + unit, no verb:
//       ask "Yeh kya hai?" [📦 Stock aaya] [🛒 Sale] [💸 Kharcha] instead of guessing the type
// =====================================================================
import { sendButtons } from "./whatsapp.ts";
import { type Lang, t } from "./messages.ts";
import type { User } from "./conversation.ts";

const clean = (text: string) => text.toLowerCase().replace(/[.,!?।]+/g, " ").trim().replace(/\s+/g, " ");

// ---------- "cancel" / "cancel kro sab" / "rehne do" / "chhodo" ----------
const CANCEL_CORE = new Set([
  "cancel", "cancel karo", "cancel kro", "cancel kar do", "cancel kardo", "cancel kr do", "cancel krdo", "cancel kar dijiye",
  "cancel kijiye", "cancel karna", "cancel kar", "cancel kr", "cancel it",
  "rehne do", "rahne do", "rehne dijiye", "rahne dijiye", "rehne de", "rahne de",
  "chhodo", "chodo", "chhod do", "chod do", "chhod dijiye", "chod dijiye", "chhod de", "chod de",
  "कैंसल", "कैंसल करो", "कैंसल कर दो", "कैंसल करें", "कैंसल कीजिए", "रहने दो", "रहने दीजिए", "छोड़ो", "छोड़ दो", "छोड़ दीजिए",
  "रद्द", "रद्द करो", "रद्द कर दो",
]);
// Words that may stand around the cancel words without changing the meaning
const FILLER = new Set([
  "sab", "sabhi", "saari", "sari", "all", "kuch", "ko", "entry", "entries", "yeh", "ye", "isko", "ise", "please", "plz", "pls",
  "bhai", "ji", "poori", "puri", "pura", "poora", "abhi", "wali", "wala",
  "सब", "सभी", "एंट्री", "ये", "यह", "इसे", "पूरी", "अभी",
]);
const ALL = new Set(["sab", "sabhi", "saari", "sari", "all", "सब", "सभी"]);

/** "Cancel kro sab" -> { all: true }; "cancel" -> { all: false }; anything else -> null */
export function cancelWords(text: string): { all: boolean } | null {
  const words = clean(text).split(" ").filter(Boolean);
  if (!words.length || words.length > 7) return null;
  const core = words.filter((w) => !FILLER.has(w)).join(" ");
  if (!CANCEL_CORE.has(core)) return null;
  return { all: words.some((w) => ALL.has(w)) };
}

// ---------- "naya item jodo" with no name ----------
const ADD_VERB = "(?:jodo|jodna|jodna hai|jod do|jode|jodein|jhode|jhodo|jhod do|add|add karo|add kro|add kar do|add karna hai|banao|bnao|banana hai|dalo|daalo|chahiye|karna hai|जोड़ो|जोड़ना|जोड़ना है|जोड़ें|जोड़ दो|ऐड करो)";
const NEW_ITEM_RE = new RegExp(
  `^(?:(?:naya|nayi|new|ek naya|नया|नई|एक नया)\\s+(?:item|aitem|product|saman|samaan|आइटम|प्रोडक्ट|सामान)(?:\\s+${ADD_VERB})?` +
    `|(?:item|aitem|आइटम)\\s+${ADD_VERB}|add\\s+(?:a\\s+)?(?:new\\s+|naya\\s+)?item)$`,
  "u",
);
/** "Naya item jhode" / "add new item": the owner wants to add an item but gave no name */
export const asksNewItemOnly = (text: string) => NEW_ITEM_RE.test(clean(text));

// ---------- item + quantity with no verb ----------
// Any word that says what happened (sold, received, paid...) or an amount: then the AI decides as usual
const SAYS_WHAT = /\b(becha|beche|bechi|bech|bik|bika|bike|biki|bikri|diya|diye|di|de|dena|sold|sell|sale|sales|aaya|aaye|aayi|aya|aye|aai|aaya hai|received|mila|mile|mili|liya|liye|li|kharcha|kharch|kharche|expense|paid|payment|udhaar|udhar|baaki|baki|jama|bill|maal|stock|rs|rupaye|rupay|rupees|rupee|total|rate|price|cost|customer|ko|ne|se)\b|[₹@=]|बेच|बिक|दिए|दिया|आया|आए|मिला|खर्च|पेमेंट|उधार|बाकी|माल|स्टॉक|रुपये|को|ने/iu;
const UNIT = "(?:pc|pcs|piece|pieces|pis|pic|nag|pkt|packet|packets|box|boxes|peti|set|sets|roll|rolls|sheet|sheets|page|pages|पीस|नग)";
// An item name: words that each start with a letter ("A4 Dtf", "Sublimation paper"); never a bare number
const NAME = "[\\p{L}][\\p{L}\\d.&'/-]*(?:\\s+[\\p{L}][\\p{L}\\d.&'/-]*)*?";
const ITEM_FIRST = new RegExp(`^${NAME}\\s*\\d+(?:\\.\\d+)?\\s*(${UNIT})?\\.?$`, "iu");
const QTY_FIRST = new RegExp(`^\\d+(?:\\.\\d+)?\\s*(${UNIT})?\\.?\\s+${NAME}$`, "iu");
const HAS_UNIT = new RegExp(`\\d\\s*${UNIT}\\b`, "iu");

/** Every line is just "item quantity unit" ("Dtf 15pc", "2 pc bottle"), with no word for what happened
 *  and no amount. Then the type is asked. (A unit on every line: "200 chai, 500 transport" is an expense.) */
export function looksLikeItemList(text: string): boolean {
  if (SAYS_WHAT.test(text)) return false;
  const lines = text.split(/\n|,|;/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length || lines.length > 15) return false;
  return lines.every((l) => (ITEM_FIRST.test(l) || QTY_FIRST.test(l)) && HAS_UNIT.test(l));
}

// ---------- "Yeh kya hai?" [📦 Stock aaya] [🛒 Sale] [💸 Kharcha] ----------
export type EntryKind = "stock" | "sale" | "expense";
// Button id: z:0:0:<kind>:t:<the message itself> when it is short (WhatsApp allows 256 characters),
// else z:0:0:<kind>:w:<WhatsApp id of the message> (its text is read back from messages_log)
export async function askEntryType(user: User, lang: Lang, from: string, waId: string, text = "") {
  const body = t(lang, "typeAsk");
  const short = text.replace(/\s*\n\s*/g, "; ").trim();
  const ref = short && new TextEncoder().encode(short).length <= 200 ? `t:${short}` : `w:${waId}`;
  return await sendButtons(from, body, [
    { id: `z:0:0:stock:${ref}`, title: t(lang, "btnTypeStock") },
    { id: `z:0:0:sale:${ref}`, title: t(lang, "btnTypeSale") },
    { id: `z:0:0:expense:${ref}`, title: t(lang, "btnTypeExpense") },
  ], user, body, body);
}
