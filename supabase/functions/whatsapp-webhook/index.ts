// =====================================================================
// whatsapp-webhook: the bot's front door (Build Stage 3, step 3.3)
//
// GET  -> Meta checks this URL once when you connect the webhook.
// POST -> Meta sends every incoming WhatsApp message here.
//
// This file only does the "front door" work: check the Meta signature,
// identify the sender (unknown numbers: polite reply, nothing stored),
// log the message (duplicates ignored), then hand it to conversation.ts,
// which handles extraction, questions, buttons and confirmation.
// =====================================================================

import { findUserByPhone, forBusiness } from "./tenant.ts";
import { sendText } from "./whatsapp.ts";
import { handleUserMessage } from "./conversation.ts";
import { type Lang, t } from "./messages.ts";

// Secrets (set with `supabase secrets set`, never written in code)
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "";
const WHATSAPP_VERIFY_TOKEN = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";
// Meta App Secret: used to prove each POST really came from Meta
const META_APP_SECRET = Deno.env.get("META_APP_SECRET") ?? "";

Deno.serve(async (req) => {
  if (req.method === "GET") return verifyWebhook(req);

  if (req.method === "POST") {
    // Read the raw body exactly as sent: the signature is computed over these bytes.
    const rawBody = await req.text();

    // Reject anything not signed by Meta with our App Secret (fast, done before replying).
    const signature = req.headers.get("x-hub-signature-256");
    if (!(await isValidSignature(rawBody, signature))) {
      console.warn("Rejected POST: missing or invalid X-Hub-Signature-256");
      return new Response("Invalid signature", { status: 401 });
    }

    // Reply 200 to Meta immediately; do the real work in the background.
    // (If we are slow, Meta retries and we would get duplicate messages.)
    const work = Promise.resolve()
      .then(() => handlePayload(JSON.parse(rawBody)))
      .catch((err) => console.error("Error handling webhook:", err));
    // EdgeRuntime.waitUntil keeps the function alive until background work ends
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil(work);
    return new Response("OK", { status: 200 });
  }

  return new Response("Method not allowed", { status: 405 });
});

// ---------- GET: webhook verification handshake ----------
function verifyWebhook(req: Request): Response {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");

  if (mode === "subscribe" && WHATSAPP_VERIFY_TOKEN && token === WHATSAPP_VERIFY_TOKEN) {
    console.log("Webhook verified by Meta");
    return new Response(challenge ?? "", { status: 200 });
  }
  console.warn("Webhook verification failed (verify token mismatch)");
  return new Response("Forbidden", { status: 403 });
}

// ---------- Signature check: was this POST really sent by Meta? ----------
// Meta signs every webhook with HMAC-SHA256(body, App Secret) and sends it as
// "X-Hub-Signature-256: sha256=<hex>". We compute the same value and compare.
async function isValidSignature(rawBody: string, header: string | null): Promise<boolean> {
  if (!META_APP_SECRET) {
    // Fail closed: without the secret we cannot verify, so accept nothing.
    console.error("META_APP_SECRET is not set; rejecting all webhook POSTs");
    return false;
  }
  if (!header || !header.startsWith("sha256=")) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(META_APP_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
  const expected = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const received = header.slice("sha256=".length).toLowerCase();

  // Constant-time comparison (doesn't leak how many characters matched)
  if (received.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return diff === 0;
}

// ---------- POST: incoming messages ----------
// deno-lint-ignore no-explicit-any
async function handlePayload(payload: any) {
  // Only WhatsApp Business Account webhooks are expected here
  if (payload?.object !== "whatsapp_business_account") {
    console.log("Ignored webhook: unexpected object", payload?.object);
    return;
  }

  // Meta groups events as entry[] -> changes[] -> { field, value }
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const field = change?.field;
      const value = change?.value ?? {};

      // Only the "messages" field carries chats. Everything else (calls,
      // account_alerts, message_template_status_update, phone_number_quality_update,
      // etc.) is noted in the log and otherwise ignored.
      if (field !== "messages") {
        console.log(`Ignored webhook field: ${field}`);
        continue;
      }

      // Only handle events for OUR phone number. This also skips Meta's
      // dashboard "Test" sample, which uses a fake phone_number_id.
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (phoneNumberId !== WHATSAPP_PHONE_NUMBER_ID) {
        console.log(`Ignored "messages" event for other phone_number_id: ${phoneNumberId} (signature OK)`);
        continue;
      }

      // value.statuses = sent/delivered/read receipts for our replies: ignored for now
      if (value?.statuses?.length) {
        console.log(`Ignored ${value.statuses.length} status update(s)`);
      }
      // value.errors = problems Meta reports; log them so we can see them
      if (value?.errors?.length) {
        console.error("WhatsApp reported errors:", JSON.stringify(value.errors));
      }

      for (const msg of value?.messages ?? []) {
        await handleMessage(msg, phoneNumberId);
      }
    }
  }
}

// Message types we save but never reply to (a reply would be noise)
const SILENT_TYPES = ["reaction", "system", "unsupported", "request_welcome"];

// deno-lint-ignore no-explicit-any
async function handleMessage(msg: any, phoneNumberId: string) {
  const from: string = msg.from; // sender's number, e.g. "919876543210"
  const type = ["text", "audio", "image", "interactive", "document"].includes(msg.type) ? msg.type : "other";
  // For a button tap / list choice, log the title the user tapped; for a document, its caption or file name
  const tapped = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
  const body: string | null = msg.text?.body ?? msg.image?.caption ?? tapped?.title ??
    (msg.document ? (msg.document.caption ?? (msg.document.filename ? `[file] ${msg.document.filename}` : null)) : null);
  const mediaId: string | null = msg.audio?.id ?? msg.image?.id ?? msg.document?.id ?? null;

  // 0. Who is this? Match the sender's number to an active registered user, and their
  //    business (one phone = one business in v1; see tenant.ts).
  const { user: found, business, error: userError } = await findUserByPhone(from, phoneNumberId);

  if (userError) {
    console.error("User lookup failed:", userError);
    await sendText(from, t("hinglish", "sorry"), null, false);
    return;
  }

  if (!found || !business) {
    // Unknown number: reply politely and store NOTHING (not even in messages_log).
    // The log line shows only the last 4 digits, for privacy.
    console.log(`Unregistered number ...${from.slice(-4)} (${msg.type}): nothing stored`);
    if (!SILENT_TYPES.includes(msg.type)) {
      await sendText(from, t("hinglish", "unregistered"), null, false); // Hinglish + English (no setting yet)
    }
    return;
  }

  // Everything from here on belongs to this user's business
  const user = { ...found, biz: { name: business.name, description: business.short_description, gst_registered: business.gst_registered ?? null } };
  const db = forBusiness(user.business_id);

  // 1. Save the original message. wa_message_id is unique, so if Meta sends
  //    the same message twice the insert is skipped and we stop here.
  const { data: inserted, error } = await db
    .from("messages_log")
    .upsert(
      {
        user_id: user.id,
        from_phone: from,
        direction: "in",
        wa_message_id: msg.id,
        type,
        body,
        media_url: mediaId,
        raw: msg,
      },
      { onConflict: "wa_message_id", ignoreDuplicates: true },
    )
    .select("id");

  if (error) {
    // Don't fail silently: tell the sender so the message is not lost (PRD reliability rule)
    console.error("Could not log message:", error);
    await sendText(from, t((user.language ?? "hinglish") as Lang, "logFailed"), user);
    return;
  }
  if (!inserted || inserted.length === 0) {
    console.log("Duplicate message ignored:", msg.id);
    return;
  }

  // Reactions (👍), system notices etc. are logged above but get no reply
  if (SILENT_TYPES.includes(msg.type)) {
    console.log(`Logged ${msg.type} message without replying`);
    return;
  }

  // 2. Everything else (extraction, questions, buttons, confirm) lives in conversation.ts
  await handleUserMessage(user, from, msg);
}
