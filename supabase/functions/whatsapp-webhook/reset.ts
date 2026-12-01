// =====================================================================
// reset.ts: the owner's "RESET EVERYTHING" (start from scratch), in two steps:
//   "reset sab" / "sab data delete karo" / "reset everything"
//     1. warning (what goes, what stays)  [❌ Nahi, rehne do] [⚠️ Haan, aage badho]
//     2. "Pakka? likhiye: RESET <business name>": only that text (any capitals) within 10 minutes
//        deletes; anything else cancels.
// The deleting is ONE database function (reset_business): it refuses non-owners and the Demo Shop,
// saves a full backup of the business first (30 days) and only touches this business.
// =====================================================================
import { forBusiness } from "./tenant.ts";
import { sendButtons, sendText } from "./whatsapp.ts";
import { data, type Lang, t } from "./messages.ts";
import type { User } from "./conversation.ts";

const TEN_MIN = 10 * 60 * 1000;
const clean = (s: string) => s.toLowerCase().replace(/[.!?।,]+/g, " ").trim().replace(/\s+/g, " ");

const RESET_WORDS = new Set([
  "reset sab", "sab reset", "sab reset karo", "sab reset kro", "sab reset kar do", "reset sab kuch", "sab kuch reset karo",
  "reset everything", "reset all", "reset all data", "reset my data", "delete all data", "delete everything",
  "sab data delete karo", "sab data delete kro", "sab data delete kar do", "saara data delete karo", "sara data delete karo",
  "sab data hatao", "saara data hatao", "sara data hatao", "sab data hata do", "saara data hata do", "sab kuch delete karo",
  "रीसेट सब", "सब रीसेट करो", "सब रीसेट कर दो", "सब डेटा डिलीट करो", "सारा डेटा डिलीट करो", "सारा डेटा हटाओ", "सब डेटा हटाओ", "सब कुछ डिलीट करो",
]);
/** "reset sab" / "sab data delete karo" / "reset everything" */
export const asksReset = (text: string) => RESET_WORDS.has(clean(text));

const isDemo = (user: User) => !!user.biz?.demo;
const bizName = (user: User) => user.biz?.name ?? "";
/** "RESET Print Guru" (any capitals and spaces) */
const isConfirmText = (text: string, name: string) => !!name && clean(text) === clean(`reset ${name}`);
const looksLikeConfirm = (text: string) => /^\s*reset\s+\S/iu.test(text) && !asksReset(text);

/** Step 1: the warning with two buttons */
export async function startReset(user: User, lang: Lang, from: string) {
  if (user.role !== "owner") return await sendText(from, t(lang, "resetOwnerOnly"), user);
  if (isDemo(user)) return await sendText(from, t(lang, "resetDemo"), user);
  await forBusiness(user.business_id).from("users").update({ reset_ask: null }).eq("id", user.id);
  return await sendButtons(from, t(lang, "resetWarn"), [
    { id: "q:0:0:no", title: t(lang, "resetBtnNo") },
    { id: "q:0:0:yes", title: t(lang, "resetBtnYes") },
  ], user, t(lang, "resetWarn"), t(lang, "resetWarn"));
}

/** Step 1 answered: [❌ Nahi] cancels; [⚠️ Haan] asks for "RESET <name>" (10 minutes) */
export async function handleResetChoice(user: User, lang: Lang, from: string, value: string) {
  if (user.role !== "owner") return await sendText(from, t(lang, "resetOwnerOnly"), user);
  if (isDemo(user)) return await sendText(from, t(lang, "resetDemo"), user);
  if (value !== "yes") return await sendText(from, t(lang, "resetCancelled"), user);
  await forBusiness(user.business_id).from("users").update({ reset_ask: new Date(Date.now() + TEN_MIN).toISOString() }).eq("id", user.id);
  return await sendText(from, t(lang, "resetAskType", { name: data(bizName(user)) }), user);
}

/**
 * Every message while "RESET <name>" is awaited comes here first. Returns true when handled:
 *  - the exact text within 10 minutes: backup + delete (database function), "✅ Sab data hata diya"
 *  - anything else within 10 minutes: "Reset cancel", nothing deleted (the message is not used further)
 *  - after 10 minutes: "RESET …" gets "10 minute ho gaye"; any other message is handled normally
 * Without a waiting reset, a typed "RESET <name>" gets "pehle 'reset sab' bhejiye" (never to the AI).
 */
// deno-lint-ignore no-explicit-any
export async function handleResetReply(user: User, lang: Lang, from: string, msg: any): Promise<boolean> {
  const text = msg.type === "text" ? String(msg.text?.body ?? "") : "";
  if (!user.reset_ask) {
    if (text && looksLikeConfirm(text) && isConfirmText(text, bizName(user))) { await sendText(from, t(lang, "resetStartFirst"), user); return true; }
    return false;
  }
  const db = forBusiness(user.business_id);
  await db.from("users").update({ reset_ask: null }).eq("id", user.id);
  if (Date.parse(user.reset_ask) < Date.now()) {
    if (text && looksLikeConfirm(text)) { await sendText(from, t(lang, "resetExpired"), user); return true; }
    return false;
  }
  if (!text || !isConfirmText(text, bizName(user)) || user.role !== "owner" || isDemo(user)) {
    await sendText(from, t(lang, "resetCancelled"), user);
    return true;
  }
  const { error } = await db.rpc("reset_business", { p_user_id: user.id, p_reason: "reset_whatsapp" });
  if (error) {
    console.error("reset_business failed:", error);
    await sendText(from, t(lang, "resetFailed"), user);
    return true;
  }
  console.log(`Business ${user.business_id} reset by user ${user.id} (WhatsApp)`);
  await sendText(from, t(lang, "resetDone"), user);
  return true;
}
