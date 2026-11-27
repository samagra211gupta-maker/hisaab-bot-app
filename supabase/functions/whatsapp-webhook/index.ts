// =====================================================================
// whatsapp-webhook: the bot's front door (Build Stage 3, step 3.2)
//
// GET  -> Meta checks this URL once when you connect the webhook.
// POST -> Meta sends every incoming WhatsApp message here.
//
// Flow: check Meta signature -> identify sender (unknown numbers: polite reply,
// nothing stored) -> log message (duplicates ignored) -> for text, extract
// sales with Gemini, check them in code, store as a pending entry and send a
// Hinglish confirmation. Nothing is saved as a sale here.
// =====================================================================

import { createClient } from "npm:@supabase/supabase-js@2";
import { checkSale, confirmationText, extractEntries, type RawEntry } from "./extract.ts";
import { GeminiBusyError } from "./gemini.ts";

// Secrets (set with `supabase secrets set`, never written in code)
const WHATSAPP_TOKEN = Deno.env.get("WHATSAPP_TOKEN") ?? "";
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "";
const WHATSAPP_VERIFY_TOKEN = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";
// Meta App Secret: used to prove each POST really came from Meta
const META_APP_SECRET = Deno.env.get("META_APP_SECRET") ?? "";

// Supabase provides these automatically inside every Edge Function
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const GRAPH_API = "https://graph.facebook.com/v23.0";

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
        await handleMessage(msg);
      }
    }
  }
}

// Message types we save but never reply to (a reply would be noise)
const SILENT_TYPES = ["reaction", "system", "unsupported", "request_welcome"];

// deno-lint-ignore no-explicit-any
async function handleMessage(msg: any) {
  const from: string = msg.from; // sender's number, e.g. "919876543210"
  const type = ["text", "audio", "image"].includes(msg.type) ? msg.type : "other";
  const body: string | null = msg.text?.body ?? msg.image?.caption ?? null;
  const mediaId: string | null = msg.audio?.id ?? msg.image?.id ?? null;

  // 0. Who is this? Match the sender's number to an active registered user.
  const { data: user, error: userError } = await supabase
    .from("users")
    .select("id, name, role")
    .eq("phone", from)
    .eq("active", true)
    .maybeSingle();

  if (userError) {
    console.error("User lookup failed:", userError);
    await sendText(from, "Maaf kijiye, abhi kuch problem hai. Thodi der mein dobara bhejiye.", null, false);
    return;
  }

  if (!user) {
    // Unknown number: reply politely and store NOTHING (not even in messages_log).
    // The log line shows only the last 4 digits, for privacy.
    console.log(`Unregistered number ...${from.slice(-4)} (${msg.type}): nothing stored`);
    if (!SILENT_TYPES.includes(msg.type)) {
      await sendText(
        from,
        "Namaste 🙏 Yeh number Print Guru ke system mein registered nahi hai. Kripya owner se sampark karein.",
        null,
        false,
      );
    }
    return;
  }

  // 1. Save the original message. wa_message_id is unique, so if Meta sends
  //    the same message twice the insert is skipped and we stop here.
  const { data: inserted, error } = await supabase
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
    await sendText(from, "Maaf kijiye, abhi message save nahi ho paya. Thodi der mein dobara bhejiye.", user.id);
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

  // 2. Only text is understood in step 3.2 (voice in 3.4, photos in 3.5)
  if (type !== "text" || !body?.trim()) {
    const what = type === "audio" ? "Voice note" : type === "image" ? "Photo" : "Yeh message";
    await sendText(from, `${what} abhi samajh nahi sakta (jaldi aayega). Abhi sale text mein bhejiye, jaise:\n"25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh"`, user.id);
    return;
  }

  // 3. "1" / "2" replies to a waiting entry: handled in step 3.3
  const trimmed = body.trim();
  if (trimmed === "1" || trimmed === "2") {
    await sendText(from, "Confirm (1) aur badalna (2) agle step (3.3) mein aayega. Abhi koi nayi sale bhejiye.", user.id);
    return;
  }

  // 4. Read the message with Gemini, check it, and send a confirmation
  await handleTextEntry(user, from, trimmed, msg.id);
}

type User = { id: number; name: string; role: string };

// Which channel a sale belongs to, from who sent it (CLAUDE.md rule)
const DEFAULT_CHANNEL: Record<string, string> = {
  owner: "owner_direct",
  sales_stock: "dhruv_direct",
  accounts: "walk_in",
};

// Entry types we will support in later stages, and owner-only types
const LATER_STAGE: Record<string, string> = {
  stock_received: "Stock aane ki entry",
  expense: "Kharcha (expense) entry",
  payment_received: "Payment aane ki entry",
  stock_correction: "Stock count sahi karna",
  question: "Report ke sawaal",
  setup: "Item / price setup",
};
const OWNER_ONLY = ["stock_correction", "question", "setup"];
const EXAMPLE = '"25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh"';

async function handleTextEntry(user: User, from: string, text: string, waMessageId: string) {
  // Current item list (only names go to Gemini; never cost prices)
  const { data: items, error: itemsError } = await supabase.from("items").select("id, name, category").order("id");
  if (itemsError) {
    console.error("Could not load items:", itemsError);
    await sendText(from, "Maaf kijiye, abhi kuch problem hai. Thodi der mein dobara bhejiye.", user.id);
    return;
  }

  let entries: RawEntry[];
  try {
    entries = await extractEntries([{ text }], { userName: user.name, role: user.role, items: items ?? [] });
  } catch (err) {
    console.error("Extraction failed:", err);
    const msg = err instanceof GeminiBusyError
      ? "AI abhi busy hai 🙏 1-2 minute baad message dobara bhejiye."
      : "Maaf kijiye, message samajh nahi paya. Thodi der mein dobara bhejiye.";
    await sendText(from, msg, user.id);
    return;
  }
  console.log("Extracted:", JSON.stringify(entries));

  const sales = entries.filter((e) => e.entry_type === "sale");
  const others = entries.filter((e) => e.entry_type !== "sale");

  // Nothing we can use yet: explain briefly
  if (sales.length === 0) {
    const first = others[0]?.entry_type ?? "unknown";
    let reply: string;
    if (OWNER_ONLY.includes(first) && user.role !== "owner") reply = "Yeh sirf owner kar sakte hain.";
    else if (LATER_STAGE[first]) reply = `${LATER_STAGE[first]} jaldi aayegi. Abhi sirf sale bhej sakte hain, jaise:\n${EXAMPLE}`;
    else reply = `Samajh nahi aaya 🙏 Sale aise bhejiye:\n${EXAMPLE}`;
    await sendText(from, reply, user.id);
    return;
  }

  // Check each sale with plain code; ask about the first problem only
  const checked = sales.map((e) => checkSale(e, items ?? [], DEFAULT_CHANNEL[user.role] ?? "owner_direct"));
  const firstProblem = checked.findIndex((c) => c.question);
  const question = firstProblem >= 0
    ? (checked.length > 1 ? `Sale ${firstProblem + 1}: ` : "") + checked[firstProblem].question
    : null;

  // Keep the entry as "waiting" (NOT saved as a sale). Step 3.3 uses this for 1 / 2 / answers.
  const { error: pendingError } = await supabase.from("pending_entries").insert({
    user_id: user.id,
    entry_type: "sale",
    extracted_json: {
      sales: checked.map((c) => c.sale),
      question,
      raw_entries: entries,
      source_message_id: waMessageId,
      original_text: text,
    },
    status: "awaiting",
  });
  if (pendingError) {
    console.error("Could not store pending entry:", pendingError);
    await sendText(from, "Maaf kijiye, abhi entry save nahi ho payi. Thodi der mein dobara bhejiye.", user.id);
    return;
  }

  let reply = question ?? confirmationText(checked.map((c) => c.sale));
  if (others.length) reply += "\n\n(Is message mein sale ke alawa bhi kuch tha; woh abhi save nahi hoga.)";
  await sendText(from, reply, user.id);
}

// ---------- Send a WhatsApp text message (and log it, unless told not to) ----------
// userId: the registered user we're replying to (null if unknown).
// log=false is used for unregistered numbers, so nothing about them is stored.
async function sendText(to: string, text: string, userId: number | null, log = true) {
  const res = await fetch(`${GRAPH_API}/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: text },
    }),
  });

  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("WhatsApp send failed:", res.status, JSON.stringify(result));
    return;
  }

  if (!log) return;
  await supabase.from("messages_log").insert({
    user_id: userId,
    from_phone: to,
    direction: "out",
    wa_message_id: result?.messages?.[0]?.id ?? null,
    type: "text",
    body: text,
  });
}
