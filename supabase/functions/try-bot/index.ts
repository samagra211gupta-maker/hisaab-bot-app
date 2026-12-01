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
import { t } from "../whatsapp-webhook/messages.ts";
import { sha256 } from "../dashboard-api/index.ts";

export const LIMITS = { perVisitor: 40, perNetwork: 80, allPerDay: 600, newVisitorsPerDay: 200, aiCallsPerDay: 700, maxChars: 400 };

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const LANGS = ["hinglish", "english", "hindi"];
const note = (lang: string, hinglish: string, english: string): WebReply[] => [{ kind: "text", body: lang === "english" ? english : hinglish }];

// ---------- When the AI can't answer (free quota used AND paid credits empty): sample replies ----------
// Only for the example buttons; clearly marked as samples; nothing is saved.
const OFFLINE_NOTE = { hinglish: "🔌 AI abhi aaram kar raha hai, isliye yeh SAMPLE jawaab hai (kuch save nahi hoga):", english: "🔌 The AI is resting right now, so this is a SAMPLE reply (nothing is saved):" };
const OFFLINE: Record<string, (en: boolean) => WebReply> = {
  "10 bottle 2000 poora paid": (en) => ({ kind: "buttons", body: en ? "Sale: 10 Bottle @ ₹200\n₹2,000 total, fully paid ✅\n\nIf it's right, tap ✅ Save; if not, tap ✏️ Change." : "Sale: 10 Bottle @ ₹200\n₹2,000 total, poora mila ✅\n\nSahi hai to ✅ Save dabaiye, galat ho to ✏️ Badlo.", buttons: [{ id: "offline:save", title: "✅ Save" }, { id: "offline:edit", title: en ? "✏️ Change" : "✏️ Badlo" }] }),
  "sharma ji ne 500 diye": (en) => ({ kind: "buttons", body: en ? "💰 Payment: Sharma ji paid ₹500.\nDue ₹1,600 → ₹1,100\n\nIf it's right, tap ✅ Save." : "💰 Payment: Sharma ji ne ₹500 diye.\nBaaki ₹1,600 → ₹1,100\n\nSahi hai to ✅ Save dabaiye.", buttons: [{ id: "offline:save", title: "✅ Save" }, { id: "offline:cancel", title: "❌ Cancel" }] }),
  "200 chai, 500 transport": (en) => ({ kind: "buttons", body: en ? "🧾 Expenses:\n1. ₹200 tea (Other)\n2. ₹500 transport (Courier / transport)\nTotal ₹700\n\nIf it's right, tap ✅ Save." : "🧾 Kharcha:\n1. ₹200 chai (Other)\n2. ₹500 transport (Courier / transport)\nKul ₹700\n\nSahi hai to ✅ Save dabaiye.", buttons: [{ id: "offline:save", title: "✅ Save" }, { id: "offline:cancel", title: "❌ Cancel" }] }),
  "shivam ko 20 keychain 60 ke, 500 mila": (en) => ({ kind: "buttons", body: en ? "Which Shivam? There are two customers with this name." : "Kaunse Shivam? Is naam ke do customer hain.", buttons: [{ id: "offline:shivam", title: "Shivam Aminabad" }, { id: "offline:shivam", title: "Shivam Gomti Nagar" }] }),
};
function offlineTap(id: string, lang: string): WebReply[] | null {
  if (!id.startsWith("offline:")) return null;
  const en = lang === "english";
  const v = id.slice(8);
  const body = v === "save" ? (en ? "✅ (Sample) It would be saved now: stock, dues and the report update by themselves. When the AI is back, try it for real." : "✅ (Sample) Ab yeh save ho jaata: stock, baaki aur report apne aap update hote. AI wapas aane par asli try kijiye.")
    : v === "shivam" ? (en ? "Sale: 20 Keychain @ ₹60\n₹1,200 total, ₹500 received, ₹700 due\n\n(Sample reply: nothing saved.)" : "Sale: 20 Keychain @ ₹60\n₹1,200 total, ₹500 mila, ₹700 baaki\n\n(Sample jawaab: kuch save nahi hua.)")
    : (en ? "👍 Cancelled (sample)." : "👍 Cancel (sample).");
  return [{ kind: "text", body }];
}
function offlineReplies(text: string, lang: string): WebReply[] | null {
  const f = OFFLINE[text.trim().toLowerCase()];
  if (!f) return null;
  const en = lang === "english";
  return [{ kind: "text", body: en ? OFFLINE_NOTE.english : OFFLINE_NOTE.hinglish }, f(en)];
}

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
  // A tap on a sample reply's button: answered here (no AI, nothing saved)
  const sample = tap ? offlineTap(tap.id, lang) : null;
  if (sample) return json({ replies: sample, left: Math.max(0, LIMITS.perVisitor - use.mine - 1) });
  const user = { ...v.user, biz: { name: biz.name, description: biz.short_description, demo: true } };
  const replies: WebReply[] = [];
  try {
    // deno-lint-ignore no-explicit-any
    await webChat.run(replies, () => handleUserMessage(user as any, phone, msg));
  } catch (e) {
    console.error("try-bot:", e);
    if (!replies.length) replies.push(...note(lang, "Maaf kijiye, kuch gadbad ho gayi. Dobara bhejiye.", "Sorry, something went wrong. Please send it again."));
  }
  // The AI couldn't answer (both keys out): the example messages get a marked sample reply instead
  const aiDown = replies.some((r) => r.body.startsWith(t(lang as never, "aiLimit")) || r.body.startsWith(t(lang as never, "busy")));
  if (aiDown && text) {
    const off = offlineReplies(text, lang);
    if (off) replies.splice(0, replies.length, ...off);
    else replies.push({ kind: "text", body: lang === "english" ? "Tip: the example buttons below still show sample replies." : "Tip: neeche ke example buttons abhi bhi sample jawaab dikhate hain." });
  }
  return json({ replies, left: Math.max(0, LIMITS.perVisitor - use.mine - 1) });
}

if (import.meta.main) Deno.serve(handle);
