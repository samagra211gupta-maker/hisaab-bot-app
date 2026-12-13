// =====================================================================
// learning.ts: the bot keeps a note each time it needed help, so it can be improved (2026-12-13).
//   logSignal(): edit / cancel / correction / unknown_line / total_mismatch / ai_retry, per business,
//     with the original message, what the bot understood and the waiting entry (its final saved
//     version is that entry once confirmed). Never stops the reply if logging fails.
//   Bill-line memory: what the OWNER taught about a bill line ("hamali" = kharcha), per business.
// Nothing here changes code or data by itself: the nightly report only SUGGESTS fixes.
// =====================================================================
import { forBusiness } from "./tenant.ts";
import { hideContacts } from "./extract.ts";
import type { User } from "./conversation.ts";

export type SignalKind = "edit" | "cancel" | "correction" | "unknown_line" | "total_mismatch" | "ai_retry";

export async function logSignal(user: User, kind: SignalKind, s: {
  entry_type?: string | null; message_id?: string | null; original?: string | null; reading?: unknown;
  pending_entry_id?: number | null; details?: unknown;
} = {}) {
  try {
    const { error } = await forBusiness(user.business_id).from("learning_signals").insert({
      user_id: user.id, kind, entry_type: s.entry_type ?? null, message_id: s.message_id ?? null,
      original: s.original ? hideContacts(s.original).slice(0, 4000) : null,
      reading: s.reading ?? null, pending_entry_id: s.pending_entry_id ?? null, details: s.details ?? null,
    });
    if (error) console.error("learning signal not saved:", error.message);
  } catch (err) {
    console.error("learning signal not saved:", err);
  }
}

// ---------- Bill-line memory ----------
export type LineKind = "item" | "charge" | "tax" | "discount" | "round_off" | "ignore";
export interface LineMemory { kind: LineKind; item_id: number | null; category: string | null }
/** "Hamali  Charges." -> "hamali charges" */
export const lineWords = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, " ").trim().replace(/\s+/g, " ");

export async function loadLineMemory(businessId: number): Promise<Map<string, LineMemory>> {
  const { data, error } = await forBusiness(businessId).from("bill_line_memory").select("words, kind, item_id, category");
  if (error) console.error("bill_line_memory not loaded:", error.message);
  return new Map((data ?? []).map((r: { words: string; kind: LineKind; item_id: number | null; category: string | null }) =>
    [r.words, { kind: r.kind, item_id: r.item_id, category: r.category }]));
}

export async function rememberLine(user: User, words: string, m: LineMemory) {
  const w = lineWords(words);
  if (!w) return;
  const { error } = await forBusiness(user.business_id).from("bill_line_memory")
    .upsert({ words: w, kind: m.kind, item_id: m.item_id, category: m.category, taught_by: user.id, updated_at: new Date().toISOString() },
      { onConflict: "business_id,words" });
  if (error) console.error("bill_line_memory not saved:", error.message);
}

/** "Metal pen" = Pen: the owner put a bill line under an existing item; next time it matches by itself */
export async function rememberAlias(user: User, itemId: number, words: string) {
  const alias = words.trim();
  if (!alias || alias.length > 40) return;
  const db = forBusiness(user.business_id);
  const { data: it } = await db.from("items").select("id, name, aliases").eq("id", itemId).maybeSingle();
  if (!it || it.name.toLowerCase() === alias.toLowerCase()) return;
  const aliases = [...new Set([...(it.aliases ?? []), alias])];
  const { error } = await db.from("items").update({ aliases }).eq("id", itemId);
  if (error) console.error("alias not saved:", error.message);
}
