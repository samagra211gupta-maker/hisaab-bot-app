// =====================================================================
// scheduler: the owners' scheduled WhatsApp messages (called by pg_cron, never by people).
//   POST /scheduler/morning   ~9:30 AM IST: dues due today + overdue (only if there are any)
//   POST /scheduler/nightly   ~9 PM IST:    "aaj ka hisaab" (the owner's report)
//   POST /scheduler/learning  ~10:30 PM IST: the day's learning report for the founder's admin page
//                             (nothing is sent to anyone; suggestions only, nothing is changed)
// Only with the right x-cron-secret header. Only to the business's OWN active owners, never to
// customers. WhatsApp's 24-hour rule: sent now if the owner wrote in the last 24 hours, otherwise
// kept and sent with the bot's next reply (ledger.ts deliverToOwner / deliverWaiting).
// =====================================================================
import { activeBusinessIds, forBusiness } from "../whatsapp-webhook/tenant.ts";
import { deliverToOwner, duesReminder } from "../whatsapp-webhook/ledger.ts";
import { reportText } from "../whatsapp-webhook/report.ts";
import { learningReport } from "../whatsapp-webhook/founder.ts";
import type { Lang } from "../whatsapp-webhook/messages.ts";

export async function run(kind: string): Promise<Record<string, number>> {
  const out = { sent: 0, waiting: 0, skipped: 0 };
  for (const b of await activeBusinessIds()) {
    const { data: owners } = await forBusiness(b).from("users").select("id, business_id, name, role, phone, language, language_chosen, active")
      .eq("role", "owner").eq("active", true);
    for (const o of owners ?? []) {
      if (!o.language_chosen) { out.skipped++; continue; } // never written to the bot yet
      const lang = (o.language ?? "hinglish") as Lang;
      const body = kind === "morning" ? await duesReminder(b, lang) : await reportText(o, lang, "today");
      if (!body) { out.skipped++; continue; }
      out[await deliverToOwner(o, kind === "morning" ? "morning_dues" : "nightly_summary", body)]++;
    }
  }
  return out;
}

export async function handle(req: Request): Promise<Response> {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) return new Response("forbidden", { status: 403 });
  const kind = new URL(req.url).pathname.split("/").pop() ?? "";
  if (!["morning", "nightly", "learning"].includes(kind)) return new Response("not found", { status: 404 });
  const result = kind === "learning" ? await learningReport() : await run(kind);
  console.log(`scheduler ${kind}:`, JSON.stringify(result));
  return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
}

if (import.meta.main) Deno.serve(handle);
