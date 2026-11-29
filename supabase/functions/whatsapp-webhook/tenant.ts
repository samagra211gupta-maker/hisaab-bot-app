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
    .select("id, business_id, name, role, language, language_chosen, held_message, default_channel, pack_ask, welcome_pending, is_founder")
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

// ---------------------------------------------------------------------
// Owner web dashboard login (Step 5). Tokens and sessions are stored only as SHA-256 hashes.
// These look a token/session up BEFORE we know the business (like findUserByPhone).
// ---------------------------------------------------------------------
export async function createDashboardToken(businessId: number, userId: number, tokenHash: string) {
  const { error } = await forBusiness(businessId).from("dashboard_tokens")
    .insert({ user_id: userId, token_hash: tokenHash, expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString() });
  return !error;
}
// One-time: the token becomes a 7-day session, only if unused, not expired, and the user is an active owner
export async function useDashboardToken(tokenHash: string, sessionHash: string): Promise<{ name: string; business: string } | null> {
  const { data: tk } = await supabase.from("dashboard_tokens").select("id, business_id, user_id, expires_at, used_at").eq("token_hash", tokenHash).maybeSingle();
  if (!tk || tk.used_at || Date.parse(tk.expires_at) < Date.now()) return null;
  const db = forBusiness(tk.business_id);
  const { data: claimed } = await db.from("dashboard_tokens").update({ used_at: new Date().toISOString() }).eq("id", tk.id).is("used_at", null).select("id");
  if (!claimed?.length) return null;
  const { data: u } = await db.from("users").select("name, role, active").eq("id", tk.user_id).maybeSingle();
  if (!u || !u.active || u.role !== "owner") return null;
  const { error } = await db.from("dashboard_sessions")
    .insert({ user_id: tk.user_id, session_hash: sessionHash, expires_at: new Date(Date.now() + 7 * 86400000).toISOString() });
  if (error) return null;
  const { data: b } = await supabase.from("businesses").select("name").eq("id", tk.business_id).maybeSingle();
  return { name: u.name, business: b?.name ?? "" };
}
export async function findDashboardSession(sessionHash: string): Promise<{ business_id: number; user_id: number } | null> {
  if (!sessionHash) return null;
  const { data: s } = await supabase.from("dashboard_sessions").select("business_id, user_id, expires_at").eq("session_hash", sessionHash).maybeSingle();
  if (!s || Date.parse(s.expires_at) < Date.now()) return null;
  return { business_id: s.business_id, user_id: s.user_id };
}

// The business's own name (the businesses table has no business_id column to filter on)
export async function businessName(businessId: number): Promise<string> {
  const { data: b } = await supabase.from("businesses").select("name").eq("id", businessId).maybeSingle();
  return b?.name ?? "";
}

// All active businesses (for the scheduled owner messages)
export async function activeBusinessIds(): Promise<number[]> {
  const { data } = await supabase.from("businesses").select("id").eq("active", true);
  return (data ?? []).map((b: { id: number }) => b.id);
}

// ---------------------------------------------------------------------
// Sign-up and the founder's view: the only places that work ACROSS businesses
// ---------------------------------------------------------------------
// One transaction (database function): business, people (owners), categories, items + General variants
export async function createBusiness(p: Record<string, unknown>) {
  return await supabase.rpc("create_business", { p });
}
export async function isFounder(businessId: number, userId: number): Promise<boolean> {
  const { data } = await supabase.from("users").select("is_founder, active").eq("business_id", businessId).eq("id", userId).maybeSingle();
  return !!data?.is_founder && !!data?.active;
}
// Everything the founder sees, for every business (last `days` days of activity)
export async function allBusinessesOverview(days = 14) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const sinceDay = since.slice(0, 10);
  const [{ data: biz }, { data: users }, { data: entries }, { data: msgs }, { data: lastMsgs }, { data: ai }] = await Promise.all([
    supabase.from("businesses").select("id, name, business_type, city, plan, status, created_via, created_at, paid_at, plan_started_at, payment_ref, active").order("id"),
    supabase.from("users").select("business_id, name, phone, role, active, language_chosen, welcome_pending").order("id"),
    supabase.from("pending_entries").select("business_id, entry_type, status, created_at").eq("status", "confirmed").gte("created_at", since),
    supabase.from("messages_log").select("business_id, direction, created_at").eq("direction", "in").gte("created_at", since),
    supabase.from("messages_log").select("business_id, created_at, direction").eq("direction", "in").order("id", { ascending: false }).limit(2000),
    supabase.from("ai_usage").select("business_id, day, model, calls, input_tokens, output_tokens").gte("day", sinceDay),
  ]);
  return { biz: biz ?? [], users: users ?? [], entries: entries ?? [], msgs: msgs ?? [], lastMsgs: lastMsgs ?? [], ai: ai ?? [], days };
}
