// =====================================================================
// whatsapp.ts: sending messages (plain text, reply buttons, list menus).
//
// Every message we send is saved in messages_log (unless log=false, which is
// used for unregistered numbers so nothing about them is stored).
// If buttons/lists fail to send, we fall back to plain text so the user is
// never left without a reply.
// =====================================================================

import { supabase } from "./db.ts";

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

export interface Choice { id: string; title: string }

const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");

// Low-level send: returns true if WhatsApp accepted the message
// deno-lint-ignore no-explicit-any
async function send(to: string, payload: Record<string, any>, logBody: string, userId: number | null, log: boolean, logType: string): Promise<boolean> {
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
  if (log) {
    await supabase.from("messages_log").insert({
      user_id: userId,
      from_phone: to,
      direction: "out",
      wa_message_id: result?.messages?.[0]?.id ?? null,
      type: logType,
      body: logBody,
    });
  }
  return true;
}

export async function sendText(to: string, text: string, userId: number | null, log = true): Promise<boolean> {
  return await send(to, { type: "text", text: { body: text } }, text, userId, log, "text");
}

// Up to 3 tap-able reply buttons under a message.
// fallbackText is sent instead if the buttons can't be sent.
export async function sendButtons(to: string, body: string, buttons: Choice[], userId: number, fallbackText: string): Promise<boolean> {
  if (buttons.length > MAX_BUTTONS) throw new Error("Max 3 buttons");
  let text = body;
  if (text.length > BUTTON_BODY_MAX) {
    // Long summaries (many sales): send the summary as text first, buttons after
    await sendText(to, text, userId);
    text = "Sab sahi hai?";
  }
  const ok = await send(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text },
      action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: cut(b.title, BUTTON_TITLE_MAX) } })) },
    },
  }, `${text}\n[buttons: ${buttons.map((b) => b.title).join(" | ")}]`, userId, true, "interactive");
  return ok || await sendText(to, fallbackText, userId);
}

// A "menu" button that opens a list of up to 10 choices.
export async function sendList(to: string, body: string, buttonLabel: string, rows: Choice[], userId: number, fallbackText: string): Promise<boolean> {
  const ok = await send(to, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: cut(body, LIST_BODY_MAX) },
      action: {
        button: cut(buttonLabel, BUTTON_TITLE_MAX),
        sections: [{ title: "Items", rows: rows.slice(0, MAX_ROWS).map((r) => ({ id: r.id, title: cut(r.title, ROW_TITLE_MAX) })) }],
      },
    },
  }, `${body}\n[list: ${rows.map((r) => r.title).join(" | ")}]`, userId, true, "interactive");
  return ok || await sendText(to, fallbackText, userId);
}
