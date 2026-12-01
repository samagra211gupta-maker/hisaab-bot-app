// =====================================================================
// whatsapp.ts: sending messages (plain text, reply buttons, list menus).
//
// Every message we send is saved in messages_log (unless log=false, which is
// used for unregistered numbers so nothing about them is stored).
// If buttons/lists fail to send, we fall back to plain text so the user is
// never left without a reply.
// =====================================================================

import { AsyncLocalStorage } from "node:async_hooks";
import { forBusiness } from "./tenant.ts";

// ---------- The web "Try the bot" chat (Demo Shop only, supabase/functions/try-bot) ----------
// While a web chat message is handled, replies are COLLECTED here instead of being sent to WhatsApp:
// the same bot logic runs, but nothing ever goes to Meta. Outside a web chat this is empty and
// sending works exactly as before.
export type WebReply = { kind: "text" | "buttons" | "list"; body: string; buttons?: { id: string; title: string }[]; button?: string };
export const webChat = new AsyncLocalStorage<WebReply[]>();
// deno-lint-ignore no-explicit-any
function toWebReply(payload: Record<string, any>): WebReply {
  if (payload.type === "text") return { kind: "text", body: String(payload.text?.body ?? "") };
  const it = payload.interactive ?? {};
  if (it.type === "button") {
    // deno-lint-ignore no-explicit-any
    return { kind: "buttons", body: String(it.body?.text ?? ""), buttons: (it.action?.buttons ?? []).map((b: any) => ({ id: b.reply.id, title: b.reply.title })) };
  }
  // deno-lint-ignore no-explicit-any
  return { kind: "list", body: String(it.body?.text ?? ""), button: it.action?.button, buttons: (it.action?.sections?.[0]?.rows ?? []).map((r: any) => ({ id: r.id, title: r.title })) };
}

// Who a message is sent to (for the log): the user and their business. null = not a registered user.
export type Recipient = { id: number; business_id: number } | null;
import type { Localized } from "./messages.ts";

const WHATSAPP_TOKEN = Deno.env.get("WHATSAPP_TOKEN") ?? "";
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "";
const GRAPH_API = "https://graph.facebook.com/v23.0";

// WhatsApp limits (characters)
const BUTTON_BODY_MAX = 1024; // body of a button message
const LIST_BODY_MAX = 4096;   // body of a list message
const BUTTON_TITLE_MAX = 20;
const ROW_TITLE_MAX = 24;
const MAX_BUTTONS = 3;
const MAX_ROWS = 10;

// Titles must be Localized too: they come from messages.ts (t() or data() for names)
export interface Choice { id: string; title: Localized }

const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");

// Low-level send: returns true if WhatsApp accepted the message
// deno-lint-ignore no-explicit-any
async function send(to: string, payload: Record<string, any>, logBody: string, who: Recipient, log: boolean, logType: string): Promise<boolean> {
  const outbox = webChat.getStore();
  if (outbox) { // web chat: collect the reply, never call WhatsApp
    outbox.push(toWebReply(payload));
    if (log && who) {
      await forBusiness(who.business_id).from("messages_log").insert({
        user_id: who.id, from_phone: to, direction: "out", wa_message_id: `web-out-${crypto.randomUUID()}`, type: logType, body: logBody,
      });
    }
    return true;
  }
  const res = await fetch(`${GRAPH_API}/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, ...payload }),
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`WhatsApp send (${logType}) failed:`, res.status, JSON.stringify(result));
    return false;
  }
  if (log && who) { // a message to an unregistered number is never stored
    await forBusiness(who.business_id).from("messages_log").insert({
      user_id: who.id,
      from_phone: to,
      direction: "out",
      wa_message_id: result?.messages?.[0]?.id ?? null,
      type: logType,
      body: logBody,
    });
  }
  return true;
}

// Only Localized text (from messages.ts) can be sent: a hard-coded reply fails the type check.
export async function sendText(to: string, text: Localized, who: Recipient, log = true): Promise<boolean> {
  return await send(to, { type: "text", text: { body: text } }, text, who, log, "text");
}

// Up to 3 tap-able reply buttons under a message.
// fallbackText is sent instead if the buttons can't be sent.
// overflowBody: short body used when `body` is too long for a button message
// (the long summary is then sent as text first), e.g. "Sab sahi hai?".
export async function sendButtons(to: string, body: Localized, buttons: Choice[], who: Recipient, fallbackText: Localized, overflowBody: Localized): Promise<boolean> {
  if (buttons.length > MAX_BUTTONS) throw new Error("Max 3 buttons");
  let text: string = body;
  if (text.length > BUTTON_BODY_MAX) {
    await sendText(to, body, who);
    text = overflowBody;
  }
  const ok = await send(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text },
      action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: cut(b.title, BUTTON_TITLE_MAX) } })) },
    },
  }, `${text}\n[buttons: ${buttons.map((b) => b.title).join(" | ")}]`, who, true, "interactive");
  return ok || await sendText(to, fallbackText, who);
}

// A "menu" button that opens a list of up to 10 choices.
export async function sendList(to: string, body: Localized, buttonLabel: Localized, rows: Choice[], who: Recipient, fallbackText: Localized): Promise<boolean> {
  const ok = await send(to, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: cut(body, LIST_BODY_MAX) },
      action: {
        button: cut(buttonLabel, BUTTON_TITLE_MAX),
        sections: [{ title: cut(buttonLabel, ROW_TITLE_MAX), rows: rows.slice(0, MAX_ROWS).map((r) => ({ id: r.id, title: cut(r.title, ROW_TITLE_MAX) })) }],
      },
    },
  }, `${body}\n[list: ${rows.map((r) => r.title).join(" | ")}]`, who, true, "interactive");
  return ok || await sendText(to, fallbackText, who);
}

// ---------- Download a media file (voice note / photo) sent to the bot ----------
// Step 1: ask WhatsApp for the file's temporary URL. Step 2: download it (needs the token too).
const MAX_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB is far more than any voice note
// maxBytes: a bigger limit for PDFs; a file over it gives { tooBig: true } (only when maxBytes is given)
export async function downloadMedia(mediaId: string, maxBytes?: number): Promise<{ bytes: Uint8Array; mime: string; tooBig?: boolean } | null> {
  if (webChat.getStore()) return null; // the web chat sends text and taps only
  const auth = { Authorization: `Bearer ${WHATSAPP_TOKEN}` };
  const metaRes = await fetch(`${GRAPH_API}/${mediaId}`, { headers: auth });
  const meta = await metaRes.json().catch(() => ({}));
  if (!metaRes.ok || !meta?.url) {
    console.error("Media info failed:", metaRes.status, JSON.stringify(meta).slice(0, 300));
    return null;
  }
  if (Number(meta.file_size ?? 0) > (maxBytes ?? MAX_MEDIA_BYTES)) {
    console.error(`Media too big: ${meta.file_size} bytes`);
    return maxBytes ? { bytes: new Uint8Array(0), mime: String(meta.mime_type ?? ""), tooBig: true } : null;
  }
  const fileRes = await fetch(meta.url, { headers: auth });
  if (!fileRes.ok) {
    console.error("Media download failed:", fileRes.status);
    return null;
  }
  const bytes = new Uint8Array(await fileRes.arrayBuffer());
  return { bytes, mime: String(meta.mime_type ?? "audio/ogg") };
}
