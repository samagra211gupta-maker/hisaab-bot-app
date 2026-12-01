// =====================================================================
// founder.ts: the founder's view of ALL businesses (founder's number only; users.is_founder).
//   WhatsApp "businesses"   -> every business: plan/status, people, last activity
//   WhatsApp "pilot report" -> last 7 days per business: entries, active days, messages, AI calls + cost
//   adminData()             -> the same for the admin page (dashboard-api GET /admin)
// The data is read in tenant.ts (the only place that reads across businesses).
// =====================================================================
import { allBusinessesOverview } from "./tenant.ts";
import { data, type Lang, type Localized, rupees, t } from "./messages.ts";

// deno-lint-ignore no-explicit-any
type Row = any;
// ESTIMATE ONLY: tokens × these prices. The live bot uses Gemini's PAID tier (Tier 1, prepaid
// credits): the REAL cost is the prepaid-credit spend in Google's billing (AI Studio / Cloud).
// Price per 1 million tokens in US$, and US$ -> ₹: placeholders, check Google's current price list.
export const AI_PRICE = { inputPerMillionUsd: 0.10, outputPerMillionUsd: 0.40, inrPerUsd: 85 };
export const aiCostInr = (input: number, output: number) =>
  (input / 1e6 * AI_PRICE.inputPerMillionUsd + output / 1e6 * AI_PRICE.outputPerMillionUsd) * AI_PRICE.inrPerUsd;

const istDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const istWhen = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

export interface BusinessRow {
  id: number; name: string; type: string | null; city: string | null; plan: string | null; status: string; via: string;
  created: string; paidAt: string | null; paymentRef: string | null;
  people: { name: string; phone: string; role: string; started: boolean }[];
  entriesByDay: { day: string; n: number }[]; entries: number; activeDays: number; messagesIn: number; lastActivity: string | null;
  aiCalls: number; aiFree: number; aiPaid: number; aiTokensIn: number; aiTokensOut: number; aiCostInr: number;
}

export async function adminData(days = 14): Promise<{ days: number; businesses: BusinessRow[]; totals: Record<string, number> }> {
  const o = await allBusinessesOverview(days);
  const dayList: string[] = [];
  for (let i = days - 1; i >= 0; i--) dayList.push(istDay(new Date(Date.now() - i * 86400000).toISOString()));
  const businesses = (o.biz as Row[]).map((b) => {
    const E = (o.entries as Row[]).filter((e) => e.business_id === b.id);
    const M = (o.msgs as Row[]).filter((m) => m.business_id === b.id);
    const A = (o.ai as Row[]).filter((a) => a.business_id === b.id);
    const last = (o.lastMsgs as Row[]).find((m) => m.business_id === b.id)?.created_at ?? null;
    const tin = A.reduce((x, a) => x + Number(a.input_tokens), 0), tout = A.reduce((x, a) => x + Number(a.output_tokens), 0);
    return {
      id: b.id, name: b.name, type: b.business_type, city: b.city, plan: b.plan, status: b.active ? b.status : "inactive", via: b.created_via,
      created: b.created_at, paidAt: b.paid_at, paymentRef: b.payment_ref,
      people: (o.users as Row[]).filter((u) => u.business_id === b.id && u.active).map((u) => ({ name: u.name, phone: u.phone, role: u.role, started: !!u.language_chosen })),
      entriesByDay: dayList.map((d) => ({ day: d, n: E.filter((e) => istDay(e.created_at) === d).length })),
      entries: E.length, activeDays: new Set(M.map((m) => istDay(m.created_at))).size, messagesIn: M.length, lastActivity: last,
      aiCalls: A.reduce((x, a) => x + a.calls, 0), aiFree: A.reduce((x, a) => x + Number(a.free_calls ?? 0), 0),
      // paid = the paid key, plus calls logged before the key split (they all used the paid key)
      aiPaid: A.reduce((x, a) => x + a.calls - Number(a.free_calls ?? 0), 0), aiTokensIn: tin, aiTokensOut: tout, aiCostInr: Math.round(aiCostInr(tin, tout) * 100) / 100,
    };
  });
  const totals = {
    businesses: businesses.length, people: businesses.reduce((x, b) => x + b.people.length, 0), entries: businesses.reduce((x, b) => x + b.entries, 0),
    aiCalls: businesses.reduce((x, b) => x + b.aiCalls, 0), aiFree: businesses.reduce((x, b) => x + b.aiFree, 0),
    aiPaid: businesses.reduce((x, b) => x + b.aiPaid, 0), aiCostInr: Math.round(businesses.reduce((x, b) => x + b.aiCostInr, 0) * 100) / 100,
  };
  return { days, businesses, totals };
}

export async function founderBusinesses(lang: Lang): Promise<Localized> {
  const { businesses } = await adminData(14);
  const rows = businesses.map((b, i) => t(lang, "fdBizRow", {
    i: i + 1, name: data(b.name), plan: data(b.plan ?? "–"), status: data(b.status), people: b.people.length,
    started: b.people.filter((p) => p.started).length, last: data(b.lastActivity ? istWhen(b.lastActivity) : "–"),
    where: data([b.type, b.city].filter(Boolean).join(", ")),
  })).join("\n");
  return t(lang, "fdBusinesses", { n: businesses.length, rows: data(rows) });
}

export async function founderPilot(lang: Lang): Promise<Localized> {
  const { businesses, totals } = await adminData(7);
  const rows = businesses.map((b) => t(lang, "fdPilotRow", {
    name: data(b.name), entries: b.entries, active: b.activeDays, msgs: b.messagesIn, ai: b.aiCalls, free: b.aiFree, paid: b.aiPaid, cost: rupees(Math.round(b.aiCostInr)),
    per: data(b.entriesByDay.map((d) => d.n).join(" ")),
  })).join("\n\n");
  return t(lang, "fdPilot", { rows: data(rows), entries: totals.entries, ai: totals.aiCalls, free: totals.aiFree, paid: totals.aiPaid, cost: rupees(Math.round(totals.aiCostInr)) });
}
