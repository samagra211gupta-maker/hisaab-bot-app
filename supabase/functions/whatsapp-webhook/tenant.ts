// =====================================================================
// tenant.ts: the ONLY way the bot reads or writes business data.
//
// The bot uses Supabase's service-role key, which skips Row Level Security.
// So every query goes through forBusiness(id), which ALWAYS adds
// "business_id = id" to reads/updates/deletes and sets business_id on
// inserts. A test (tests/tenant_test.ts) checks that no other file calls
// supabase.from(...) directly.
// The database itself also blocks cross-business links (composite foreign
// keys, see migration 20261129000001_multi_business.sql).
// =====================================================================

import { supabase } from "./db.ts";

export interface Business { id: number; name: string; short_description: string | null; whatsapp_phone_number_id: string | null; active: boolean }

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

export function forBusiness(businessId: number) {
  if (!Number.isInteger(businessId) || businessId <= 0) throw new Error(`forBusiness: bad business id ${businessId}`);
  const stamp = (row: Row): Row => {
    if (row.business_id != null && row.business_id !== businessId) {
      throw new Error(`forBusiness(${businessId}): refused to write a row of business ${row.business_id}`);
    }
    return { ...row, business_id: businessId };
  };
  const stampAll = (v: Row | Row[]) => (Array.isArray(v) ? v.map(stamp) : stamp(v));
  return {
    from(table: string) {
      const q = supabase.from(table);
      return {
        select: (cols: string = "*") => q.select(cols as "*").eq("business_id", businessId),
        // business_id can never be changed by an update
        update: (v: Row) => q.update(stamp(v)).eq("business_id", businessId),
        delete: () => q.delete().eq("business_id", businessId),
        insert: (v: Row | Row[]) => q.insert(stampAll(v)),
        // deno-lint-ignore no-explicit-any
        upsert: (v: Row | Row[], opts?: any) => q.upsert(stampAll(v), opts),
      };
    },
    // A database function (Stage 4: save_sale, delete_sale, set_stock): always for THIS business
    rpc(fn: string, args: Row) {
      return supabase.rpc(fn, { ...args, p_business_id: businessId });
    },
  };
}
export type BusinessDb = ReturnType<typeof forBusiness>;

// The one lookup that runs BEFORE we know the business: who is this phone number?
// v1 rule: a phone belongs to one business (users.phone is unique across all businesses).
// The user's business must be active, and if it has its own WhatsApp number, the message
// must have come in on that number.
export async function findUserByPhone(phone: string, phoneNumberId: string | null) {
  const { data: user, error } = await supabase.from("users")
    .select("id, business_id, name, role, language, language_chosen, held_message, default_channel")
    .eq("phone", phone).eq("active", true).maybeSingle();
  if (error || !user) return { user: null, business: null, error };
  const { data: business, error: bErr } = await supabase.from("businesses")
    .select("id, name, short_description, whatsapp_phone_number_id, active")
    .eq("id", user.business_id).maybeSingle();
  if (bErr) return { user: null, business: null, error: bErr };
  const ok = business?.active && (!business.whatsapp_phone_number_id || business.whatsapp_phone_number_id === phoneNumberId);
  if (!ok) return { user: null, business: null, error: null };
  return { user, business: business as Business, error: null };
}
