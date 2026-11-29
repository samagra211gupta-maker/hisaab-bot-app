// =====================================================================
// packs.ts: peti / box / carton / bundle / packet, read by CODE.
// "2 peti bottle" -> "48 bottle" once the bot knows 1 peti of Bottle = 24. Not known yet: the bot
// asks ONCE "📦 1 peti mein kitne Bottle?", remembers the answer for that item, then handles the
// message. The owner can also set it: "bottle 1 peti = 24".
// =====================================================================
import { forBusiness } from "./tenant.ts";
import { sendText } from "./whatsapp.ts";
import { type Item, itemForWords } from "./extract.ts";
import { data, type Lang, t } from "./messages.ts";
import type { User } from "./conversation.ts";

const db = (u: User) => forBusiness(u.business_id);
export const PACK_UNITS: [string, RegExp][] = [
  ["peti", /^(?:peti|petiyan|petiya|petti|पेटी|पेटियां)$/iu],
  ["box", /^(?:box|boxes|dabba|dabbe|daba|डिब्बा|डिब्बे|बॉक्स)$/iu],
  ["carton", /^(?:carton|cartons|cartoon|कार्टन)$/iu],
  ["bundle", /^(?:bundle|bundles|बंडल)$/iu],
  ["packet", /^(?:packet|packets|pack|packs|pkt|पैकेट)$/iu],
];
const UNIT_ALT = "peti|petiyan|petiya|petti|पेटी|पेटियां|box|boxes|dabba|dabbe|daba|डिब्बा|डिब्बे|बॉक्स|carton|cartons|cartoon|कार्टन|bundle|bundles|बंडल|packet|packets|pack|packs|pkt|पैकेट";
const COUNT: Record<string, number> = { ek: 1, एक: 1, do: 2, दो: 2, teen: 3, तीन: 3, char: 4, chaar: 4, चार: 4, paanch: 5, panch: 5, पांच: 5, पाँच: 5, das: 10, दस: 10 };
const unitOf = (w: string) => PACK_UNITS.find(([, r]) => r.test(w))?.[0] ?? null;
export const unitLabel = (lang: Lang, u: string) =>
  ({ hinglish: { peti: "peti", box: "box", carton: "carton", bundle: "bundle", packet: "packet" },
     english: { peti: "case", box: "box", carton: "carton", bundle: "bundle", packet: "packet" },
     hindi: { peti: "पेटी", box: "डिब्बे", carton: "कार्टन", bundle: "बंडल", packet: "पैकेट" } } as Record<Lang, Record<string, string>>)[lang][u] ?? u;
const sizeOf = (it: Item, unit: string) => Number((it as Item & { pack_sizes?: Record<string, number> }).pack_sizes?.[unit] ?? 0) || null;

// The item a pack is of: the words right after it ("2 peti bottle"), else right before ("bottle 2 peti")
function itemNear(before: string, after: string, items: Item[]): Item | null {
  const a = after.trim().split(/\s+/).filter(Boolean), b = before.trim().split(/\s+/).filter(Boolean);
  for (const n of [3, 2, 1]) { const w = a.slice(0, n).join(" "); if (w && a.length >= n) { const it = itemForWords(w, items); if (it) return it; } }
  for (const n of [3, 2, 1]) { const w = b.slice(-n).join(" "); if (w && b.length >= n) { const it = itemForWords(w, items); if (it) return it; } }
  return null;
}

export type PackResult = { text: string } | { ask: { item: Item; unit: string } };
export function applyPacks(text: string, items: Item[]): PackResult {
  if (!new RegExp(`(?:${UNIT_ALT})`, "iu").test(text)) return { text };
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(\\d+(?:\\.\\d+)?|${Object.keys(COUNT).join("|")})\\s*(${UNIT_ALT})(?![\\p{L}\\p{N}])`, "giu");
  let out = "", last = 0;
  for (const m of text.matchAll(re)) {
    const unit = unitOf(m[2])!;
    const item = itemNear(text.slice(0, m.index), text.slice(m.index! + m[0].length), items);
    if (!item) continue; // which item is unclear: leave it as said
    const size = sizeOf(item, unit);
    if (!size) return { ask: { item, unit } };
    const count = /^\d/.test(m[1]) ? Number(m[1]) : COUNT[m[1].toLowerCase()];
    out += text.slice(last, m.index) + String(Math.round(count * size));
    last = m.index! + m[0].length;
  }
  return { text: out + text.slice(last) };
}

export async function savePackSize(user: User, itemId: number, unit: string, n: number) {
  const { data: it } = await db(user).from("items").select("id, pack_sizes").eq("id", itemId).maybeSingle();
  if (!it) return false;
  const { error } = await db(user).from("items").update({ pack_sizes: { ...(it.pack_sizes ?? {}), [unit]: n } }).eq("id", itemId);
  return !error;
}

// Owner: "bottle 1 peti = 24" / "1 peti bottle = 24" / "bottle ki 1 peti mein 24"
const SET_A = new RegExp(`^\\s*(.+?)\\s+(?:ki\\s+|ka\\s+|ke\\s+|की\\s+|का\\s+)?(?:1|ek|एक)\\s*(${UNIT_ALT})\\s*(?:=|:|mein|me|में|of)\\s*(\\d+)\\s*\\S*\\s*$`, "iu");
const SET_B = new RegExp(`^\\s*(?:1|ek|एक)\\s*(${UNIT_ALT})\\s+(.+?)\\s*(?:=|:|mein|me|में)\\s*(\\d+)\\s*\\S*\\s*$`, "iu");
export function packSetting(text: string): { words: string; unit: string; n: number } | null {
  const a = text.match(SET_A);
  if (a) return { words: a[1], unit: unitOf(a[2])!, n: Number(a[3]) };
  const b = text.match(SET_B);
  if (b) return { words: b[2], unit: unitOf(b[1])!, n: Number(b[3]) };
  return null;
}
export async function setPackByOwner(user: User, lang: Lang, from: string, set: { words: string; unit: string; n: number }, items: Item[]) {
  if (user.role !== "owner") return await sendText(from, t(lang, "ownerOnly"), user);
  const item = itemForWords(set.words, items);
  if (!item) return await sendText(from, t(lang, "ans_noItem", { name: data(set.words) }), user);
  if (!(set.n > 0 && set.n <= 10000)) return await sendText(from, t(lang, "sorry"), user);
  if (!await savePackSize(user, item.id, set.unit, set.n)) return await sendText(from, t(lang, "sorry"), user);
  return await sendText(from, t(lang, "packSet", { item: data(item.name), unit: data(unitLabel(lang, set.unit)), n: set.n }), user);
}
