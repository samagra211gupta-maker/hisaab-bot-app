// =====================================================================
// founder.ts: the founder's view of ALL businesses (founder's number only; users.is_founder).
//   WhatsApp "businesses"   -> every business: plan/status, people, last activity
//   WhatsApp "pilot report" -> last 7 days per business: entries, active days, messages, AI calls + cost
//   adminData()             -> the same for the admin page (dashboard-api GET /admin)
//   firstTryWeeks()         -> % of entries saved on the first try (no ✏️ edit / correction / unknown line /
//                              total mismatch), per business per week (learning signals start 13 Dec 2026)
//   learningReport()        -> nightly: the day's learning signals grouped by type (cheap AI suggests fixes;
//                              suggestions only, nothing is changed by it)
// The data is read in tenant.ts (the only place that reads across businesses).
// =====================================================================
import { allBusinessesOverview, latestLearningReports, learningOverview, saveLearningReport } from "./tenant.ts";
import { GEMINI_MODEL, generateJson } from "./gemini.ts";
import { hideContacts } from "./extract.ts";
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
  firstTry?: WeekStat[]; signals?: Record<string, number>;
}

// ---------- First-try saves ----------
// A saved entry counts as "first try" unless it (or an earlier version of it) needed a ✏️ edit, a correction,
// an unknown bill line or a total that didn't add up. Weeks start on Monday (IST).
export const TAINT = new Set(["edit", "correction", "unknown_line", "total_mismatch"]);
export const weekOf = (iso: string) => {
  const d = new Date(istDay(iso) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
export interface WeekStat { week: string; saved: number; firstTry: number; pct: number | null }
export function firstTryWeeks(signals: Row[], entries: Row[], businessIds: number[], weeks: string[]): Record<number, WeekStat[]> {
  const tainted = new Set<number>(signals.filter((x) => TAINT.has(x.kind) && x.pending_entry_id).map((x) => Number(x.pending_entry_id)));
  const prev = new Map<number, number | null>(entries.map((e) => [Number(e.id), e.previous_id != null ? Number(e.previous_id) : null]));
  const isTainted = (id: number) => {
    for (let cur: number | null = id, hops = 0; cur != null && hops < 50; cur = prev.get(cur) ?? null, hops++) if (tainted.has(cur)) return true;
    return false;
  };
  const out: Record<number, WeekStat[]> = {};
  for (const b of businessIds) {
    out[b] = weeks.map((w) => {
      const saved = entries.filter((e) => e.business_id === b && e.status === "confirmed" && weekOf(e.created_at) === w);
      const first = saved.filter((e) => !isTainted(Number(e.id))).length;
      return { week: w, saved: saved.length, firstTry: first, pct: saved.length ? Math.round(first / saved.length * 100) : null };
    });
  }
  return out;
}
async function firstTry(weeksBack = 4) {
  const weeks: string[] = [];
  for (let i = weeksBack - 1; i >= 0; i--) weeks.push(weekOf(new Date(Date.now() - i * 7 * 86400000).toISOString()));
  const o = await learningOverview(new Date(weeks[0] + "T00:00:00+05:30").toISOString());
  return { weeks, o };
}

export async function adminData(days = 14): Promise<{ days: number; businesses: BusinessRow[]; totals: Record<string, number>; weeks: string[]; learningReports: Row[] }> {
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
  // First-try saves per business per week, and the nightly learning reports
  const ft = await firstTry(4);
  const weeksBy = firstTryWeeks(ft.o.signals, ft.o.entries, businesses.map((b) => b.id), ft.weeks);
  for (const b of businesses as BusinessRow[]) b.firstTry = weeksBy[b.id];
  for (const b of businesses) {
    const sig: Record<string, number> = {};
    for (const x of ft.o.signals as Row[]) if (x.business_id === b.id && istDay(x.created_at) >= istDay(new Date(Date.now() - days * 86400000).toISOString())) sig[x.kind] = (sig[x.kind] ?? 0) + 1;
    (b as BusinessRow).signals = sig;
  }
  return { days, businesses, totals, weeks: ft.weeks, learningReports: await latestLearningReports(7) };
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
  const rows = businesses.map((b) => {
    const w = (b.firstTry ?? []).at(-1);
    return t(lang, "fdPilotRow", {
      name: data(b.name), entries: b.entries, active: b.activeDays, msgs: b.messagesIn, ai: b.aiCalls, free: b.aiFree, paid: b.aiPaid, cost: rupees(Math.round(b.aiCostInr)),
      per: data(b.entriesByDay.map((d) => d.n).join(" ")),
    }) + (w && w.saved ? "\n" + t(lang, "fdFirstTry", { pct: w.pct ?? 0, first: w.firstTry, saved: w.saved }) : "");
  }).join("\n\n");
  return t(lang, "fdPilot", { rows: data(rows), entries: totals.entries, ai: totals.aiCalls, free: totals.aiFree, paid: totals.aiPaid, cost: rupees(Math.round(totals.aiCostInr)) });
}

// ---------- Nightly learning report ----------
// The day's signals (all businesses) grouped by business + type, with up to 3 examples each.
// The cheap AI writes ONE suggested fix per group. Saved for the founder's admin page.
// Suggestions only: nothing is ever changed by this report.
const REPORT_SCHEMA = {
  type: "OBJECT",
  properties: {
    groups: { type: "ARRAY", items: { type: "OBJECT", properties: {
      key: { type: "STRING", description: "the group key exactly as given" },
      category: { type: "STRING", description: "a short name for what went wrong (e.g. 'courier line read as stock')" },
      suggested_fix: { type: "STRING", description: "one short, concrete suggestion for the developer (code / prompt / item names); never change data" },
    }, required: ["key", "category", "suggested_fix"] } },
  },
  required: ["groups"],
};
export interface ReportGroup { business_id: number; business: string; kind: string; category: string; count: number; examples: string[]; suggested_fix: string }
export function groupSignals(signals: Row[], names: Map<number, string>): ReportGroup[] {
  const groups = new Map<string, ReportGroup>();
  for (const x of signals) {
    const key = `${x.business_id}:${x.kind}`;
    const g: ReportGroup = groups.get(key) ?? { business_id: x.business_id, business: names.get(x.business_id) ?? `#${x.business_id}`, kind: x.kind, category: x.kind, count: 0, examples: [], suggested_fix: "" };
    g.count++;
    const ex = hideContacts(String(x.original ?? (x.details ? JSON.stringify(x.details) : ""))).replace(/\s+/g, " ").trim().slice(0, 160);
    if (ex && g.examples.length < 3 && !g.examples.includes(ex)) g.examples.push(ex);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
export async function learningReport(day?: string): Promise<{ day: string; groups: number; signals: number; ai: boolean }> {
  const d = day ?? istDay(new Date().toISOString());
  const start = new Date(d + "T00:00:00+05:30").toISOString();
  const end = new Date(new Date(start).getTime() + 86400000).toISOString();
  const [o, ov] = await Promise.all([learningOverview(start), allBusinessesOverview(1)]);
  const todays = (o.signals as Row[]).filter((x) => x.created_at < end);
  const names = new Map<number, string>((ov.biz as Row[]).map((b) => [b.id, b.name]));
  const groups = groupSignals(todays, names);
  let ai = false;
  if (groups.length) {
    try {
      const prompt = `You help improve a WhatsApp bookkeeping bot for small Indian shops (Hindi/Hinglish/English).
Below are today's cases where the bot needed help, grouped. kinds: edit = the user tapped ✏️ Badlo; cancel = the user cancelled;
correction = the user corrected a saved entry or said "galti"; unknown_line = a supplier-bill line the bot couldn't sort;
total_mismatch = bill lines didn't add up to the bill total; ai_retry = the cheap model didn't understand.
For each group give a short category name and ONE concrete suggested fix for the developer. Never suggest changing data.`;
      const list = groups.map((g) => `key ${g.business_id}:${g.kind} | ${g.business} | ${g.kind} x${g.count} | examples: ${g.examples.join(" || ")}`).join("\n");
      const { json } = await generateJson(prompt, [{ text: list }], REPORT_SCHEMA, GEMINI_MODEL);
      for (const r of (json?.groups ?? []) as Row[]) {
        const g = groups.find((x) => `${x.business_id}:${x.kind}` === r.key);
        if (g) { g.category = String(r.category ?? g.kind).slice(0, 80); g.suggested_fix = String(r.suggested_fix ?? "").slice(0, 300); }
      }
      ai = true;
    } catch (err) {
      console.error("learning report: AI suggestions failed (report saved without them):", err);
    }
  }
  await saveLearningReport(d, groups, ai ? GEMINI_MODEL : null);
  return { day: d, groups: groups.length, signals: todays.length, ai };
}
