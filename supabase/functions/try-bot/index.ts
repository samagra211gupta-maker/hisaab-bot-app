// =====================================================================
// try-bot: the web "Try the bot" chat for reviewers. DEMO SHOP ONLY (fictional data, reset nightly).
//
//   POST /try-bot  { visitor, text } or { visitor, tap: { id, title } }, optional lang
//   -> { replies: [{ kind: "text" | "buttons" | "list", body, buttons? }] }
//
// The SAME bot logic as WhatsApp (conversation.ts handleUserMessage): the replies are collected
// (whatsapp.ts webChat) instead of being sent, so nothing ever goes to WhatsApp.
// Each browser is its own "Visitor" (an owner of the Demo Shop, fake phone web:<hash>).
// Limits so it can't drain the AI credits: per visitor, per network (hashed IP), all visitors per
// day, new visitors per day, and the Demo Shop's AI calls per day.
// =====================================================================
import { demoBusiness, demoHit, demoUsageToday, demoVisitor, forBusiness } from "../whatsapp-webhook/tenant.ts";
import { webChat, type WebReply } from "../whatsapp-webhook/whatsapp.ts";
import { handleUserMessage } from "../whatsapp-webhook/conversation.ts";
import { todayIST } from "../whatsapp-webhook/extract.ts";
import { sha256 } from "../dashboard-api/index.ts";

export const LIMITS = { perVisitor: 40, perNetwork: 80, allPerDay: 600, newVisitorsPerDay: 200, aiCallsPerDay: 700, maxChars: 400 };

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const LANGS = ["hinglish", "english", "hindi"];
const note = (lang: string, hinglish: string, english: string): WebReply[] => [{ kind: "text", body: lang === "english" ? english : hinglish }];

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "not_found" }, 404);
  // deno-lint-ignore no-explicit-any
  const b: any = await req.json().catch(() => ({}));
  const visitor = String(b.visitor ?? "");
  if (!/^[A-Za-z0-9-]{16,64}$/.test(visitor)) return json({ error: "bad_visitor" }, 400);
  const lang = LANGS.includes(b.lang) ? b.lang : "hinglish";
  const text = typeof b.text === "string" ? b.text.trim().slice(0, LIMITS.maxChars) : "";
  const tap = b.tap && typeof b.tap.id === "string" && b.tap.id.length <= 256 ? { id: b.tap.id, title: String(b.tap.title ?? "").slice(0, 30) } : null;
  if (!text && !tap) return json({ error: "empty" }, 400);

  const biz = await demoBusiness();
  if (!biz) return json({ replies: note(lang, "Demo abhi band hai. Thodi der baad try karein.", "The demo is closed right now. Please try again later.") });

  // Per network (hashed IP, never stored raw)
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (await demoHit((await sha256(`demo:${ip}`)).slice(0, 32)) > LIMITS.perNetwork) {
    return json({ replies: note(lang, "Aaj ke liye demo ki limit poori ho gayi. Kal phir try karein 🙏", "Today's demo limit is reached. Please try again tomorrow 🙏") });
  }
  const phone = `web:${(await sha256(visitor)).slice(0, 24)}`;
  const v = await demoVisitor(biz, phone, lang, LIMITS.newVisitorsPerDay);
  if (!v) return json({ replies: note(lang, "Aaj bahut log demo try kar rahe hain; limit poori. Kal phir try karein 🙏", "Lots of visitors today; the demo is full. Please try again tomorrow 🙏") });
  const day = todayIST().date;
  const use = await demoUsageToday(biz.id, v.user.id, day);
  if (use.mine >= LIMITS.perVisitor || use.all >= LIMITS.allPerDay || use.aiCalls >= LIMITS.aiCallsPerDay) {
    return json({ replies: note(lang, "Aaj ke liye demo ki limit poori ho gayi. Kal phir try karein 🙏", "Today's demo limit is reached. Please try again tomorrow 🙏") });
  }

  // The message, shaped like a WhatsApp message, logged like one
  const id = `web-${crypto.randomUUID()}`;
  const msg = tap
    ? { id, type: "interactive", interactive: { type: "button_reply", button_reply: tap } }
    : { id, type: "text", text: { body: text } };
  await forBusiness(biz.id).from("messages_log").insert({
    user_id: v.user.id, from_phone: phone, direction: "in", wa_message_id: id, type: tap ? "interactive" : "text", body: tap ? tap.title : text, raw: msg,
  });
  const user = { ...v.user, biz: { name: biz.name, description: biz.short_description } };
  const replies: WebReply[] = [];
  try {
    // deno-lint-ignore no-explicit-any
    await webChat.run(replies, () => handleUserMessage(user as any, phone, msg));
  } catch (e) {
    console.error("try-bot:", e);
    if (!replies.length) replies.push(...note(lang, "Maaf kijiye, kuch gadbad ho gayi. Dobara bhejiye.", "Sorry, something went wrong. Please send it again."));
  }
  return json({ replies, left: Math.max(0, LIMITS.perVisitor - use.mine - 1) });
}

if (import.meta.main) Deno.serve(handle);
