// =====================================================================
// tests/harness.ts: a "fake phone" for the bot.
//
// - Runs the REAL bot logic (conversation.ts, extract.ts, gemini.ts) with REAL
//   Gemini calls (key from the git-ignored .env file).
// - WhatsApp sending is intercepted: replies are captured here, never sent.
// - The database is the in-memory fake (tests/fake_db.ts), fresh per scenario.
// - Gemini calls are spaced out so the free tier's per-minute limit isn't hit.
// =====================================================================

// deno-lint-ignore-file no-explicit-any

import { handleUserMessage } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { resetDb, T } from "./fake_db.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";

// ---------- Captured bot replies ----------
export interface Reply {
  kind: "text" | "buttons" | "list";
  text: string;
  choices: { id: string; title: string }[];
}
const replies: Reply[] = [];
let geminiCalls = 0;
let geminiTokens = 0;

// ---------- Intercept network calls ----------
const realFetch = globalThis.fetch;
const MEDIA = new Map<string, string>(); // media id -> test audio file
const GEMINI_GAP_MS = Number(Deno.env.get("TEST_GEMINI_GAP_MS") ?? 4500); // ~13 calls/minute max
let lastGemini = 0;
// A fixed transcript for the next voice note (see Chat.voiceSaid): Gemini's transcription answer
// is replaced by this one, so the founder's EXACT transcripts can be replayed. Everything after
// the transcript (extraction, corrections) still uses real Gemini.
let cannedTranscript: unknown = null;
// Fake Gemini (for rules that must not depend on a real answer, e.g. the stronger-model cap):
// return a JSON object to answer a call, or null to use the real Gemini.
// deno-lint-ignore no-explicit-any
let fakeGemini: ((model: string, body: any) => unknown | null) | null = null;
// deno-lint-ignore no-explicit-any
export function setFakeGemini(f: ((model: string, body: any) => unknown | null) | null) { fakeGemini = f; }
const callsByModel: Record<string, number> = {};
export const geminiCallsByModel = () => ({ ...callsByModel });

globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input instanceof Request ? input.url : input);

  if (url.includes("generativelanguage.googleapis.com")) {
    const model = url.match(/models\/([^:]+):/)?.[1] ?? "?";
    callsByModel[model] = (callsByModel[model] ?? 0) + 1;
    if (fakeGemini) {
      const answer = fakeGemini(model, JSON.parse(String(init?.body ?? "{}")));
      if (answer != null) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), { status: 200 });
      }
    }
    if (cannedTranscript && String(init?.body ?? "").includes("Transcribe this voice note.")) {
      const text = JSON.stringify(cannedTranscript);
      cannedTranscript = null;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
    }
    const wait = lastGemini + GEMINI_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastGemini = Date.now();
    geminiCalls++;
    const res = await realFetch(input, init);
    const copy = res.clone();
    copy.json().then((j: any) => { geminiTokens += j?.usageMetadata?.totalTokenCount ?? 0; }).catch(() => {});
    return res;
  }

  // Media download (voice notes): WhatsApp's "media info" call, then the file itself
  const mediaInfo = url.match(/graph\.facebook\.com\/v[\d.]+\/(media\d+)$/);
  if (mediaInfo && (init?.method ?? "GET") === "GET") {
    const file = MEDIA.get(mediaInfo[1]);
    if (!file) return new Response(JSON.stringify({ error: { message: "media not found" } }), { status: 404 });
    const size = (await Deno.stat(file)).size;
    const mime = file.endsWith(".jpg") ? "image/jpeg" : file.endsWith(".png") ? "image/png" : file.endsWith(".pdf") ? "application/pdf" : "audio/ogg";
    return new Response(JSON.stringify({ url: `https://media.test/${mediaInfo[1]}`, mime_type: mime, file_size: size }));
  }
  if (url.startsWith("https://media.test/")) {
    const file = MEDIA.get(url.split("/").pop()!);
    return file ? new Response(await Deno.readFile(file)) : new Response("", { status: 404 });
  }

  if (url.includes("graph.facebook.com")) {
    // Capture what the bot WOULD send to WhatsApp
    const body = JSON.parse(init.body);
    if (body.type === "text") {
      replies.push({ kind: "text", text: body.text.body, choices: [] });
    } else if (body.interactive?.type === "button") {
      replies.push({
        kind: "buttons",
        text: body.interactive.body.text,
        choices: body.interactive.action.buttons.map((b: any) => ({ id: b.reply.id, title: b.reply.title })),
      });
    } else if (body.interactive?.type === "list") {
      replies.push({
        kind: "list",
        text: body.interactive.body.text,
        choices: body.interactive.action.sections.flatMap((s: any) => s.rows.map((r: any) => ({ id: r.id, title: r.title }))),
      });
    }
    return new Response(JSON.stringify({ messages: [{ id: `wamid.test${replies.length}` }] }), { status: 200 });
  }

  throw new Error(`Test blocked an unexpected network call to ${url}`);
}) as typeof fetch;

// ---------- The fake user: looked up by phone for every message, exactly like the webhook does
// (phone -> user + business). Chat.from(phone) switches to another user, e.g. of another business.
let PHONE = "910000000000";
async function currentUser() {
  const { user, business } = await findUserByPhone(PHONE, null);
  if (!user || !business) throw new Error(`Test phone ${PHONE} is not a registered user`);
  return { ...user, biz: { name: business.name, description: business.short_description } };
}
let msgCounter = 0;

// ---------- Results ----------
export interface Check { scenario: string; step: string; expect: string; ok: boolean; got: string }
export const results: Check[] = [];

export class Chat {
  private start = 0;
  constructor(public scenario: string) {
    resetDb();
    PHONE = "910000000000";
    fakeGemini = null;
    this.start = replies.length;
  }

  /** All replies in this scenario so far */
  get replies(): Reply[] { return replies.slice(this.start); }
  /** The most recent reply */
  get last(): Reply | undefined { return replies.at(-1); }
  /** Replies produced by the latest step only */
  private stepStart = 0;
  get stepReplies(): Reply[] { return replies.slice(this.stepStart); }

  async say(text: string) {
    this.stepStart = replies.length;
    this.log(`👤 ${text}`);
    await handleUserMessage(await currentUser(), PHONE, { id: `wamid.in${++msgCounter}`, type: "text", text: { body: text } });
    this.showStep();
  }

  /** Send a voice note from tests/audio/<file> (no file = a voice note that can't be downloaded) */
  async voiceNote(file?: string) {
    this.stepStart = replies.length;
    const mediaId = `media${++msgCounter}`;
    if (file) MEDIA.set(mediaId, new URL(`./audio/${file}`, import.meta.url).pathname);
    this.log(`👤 [voice note${file ? ": " + file : " (broken)"}]`);
    await handleUserMessage(await currentUser(), PHONE, {
      id: `wamid.in${++msgCounter}`, type: "audio", audio: { id: mediaId, mime_type: "audio/ogg; codecs=opus" },
    });
    this.showStep();
  }

  /** A voice note whose transcript is fixed (the founder's exact words), plus the numbers
   *  Gemini would list for it. The audio file only needs to pass the silence check. */
  async voiceSaid(transcript: string, numbers: { words: string; value: number }[] = []) {
    cannedTranscript = { clear: true, transcript, numbers };
    this.stepStart = replies.length;
    const mediaId = `media${++msgCounter}`;
    MEDIA.set(mediaId, new URL(`./audio/sale_simple.ogg`, import.meta.url).pathname);
    this.log(`👤 [voice note, transcript: "${transcript}"]`);
    await handleUserMessage(await currentUser(), PHONE, {
      id: `wamid.in${++msgCounter}`, type: "audio", audio: { id: mediaId, mime_type: "audio/ogg; codecs=opus" },
    });
    cannedTranscript = null;
    this.showStep();
  }

  /** Send a photo from tests/images/<file>, optionally with a caption */
  async photo(file: string, caption?: string) {
    this.stepStart = replies.length;
    const mediaId = `media${++msgCounter}`;
    MEDIA.set(mediaId, new URL(`./images/${file}`, import.meta.url).pathname);
    this.log(`👤 [photo: ${file}${caption ? ` + caption "${caption}"` : ""}]`);
    await handleUserMessage(await currentUser(), PHONE, {
      id: `wamid.in${++msgCounter}`, type: "image",
      image: { id: mediaId, mime_type: "image/jpeg", ...(caption ? { caption } : {}) },
    });
    this.showStep();
  }

  /** Send a document (e.g. a supplier's PDF bill) from tests/images/<file>, under a file name */
  async document(file: string, filename: string, mime = "application/pdf") {
    this.stepStart = replies.length;
    const mediaId = `media${++msgCounter}`;
    MEDIA.set(mediaId, new URL(`./images/${file}`, import.meta.url).pathname);
    this.log(`👤 [document: ${filename}]`);
    await handleUserMessage(await currentUser(), PHONE, {
      id: `wamid.in${++msgCounter}`, type: "document", document: { id: mediaId, mime_type: mime, filename },
    });
    this.showStep();
  }

  /** Tap a button / list row by its label on the LATEST message that has it.
   *  olderBy=1 taps it on the message before that (to test old buttons). */
  async tap(titleStart: string, olderBy = 0) {
    const withChoice = this.replies.filter((r) => r.choices.some((c) => c.title.startsWith(titleStart)));
    const msg = withChoice.at(-1 - olderBy);
    const choice = msg?.choices.find((c) => c.title.startsWith(titleStart));
    this.stepStart = replies.length;
    if (!choice) {
      this.log(`👤 [tap "${titleStart}"] -- NOT FOUND on any message`);
      results.push({ scenario: this.scenario, step: `tap "${titleStart}"`, expect: "button exists", ok: false, got: "no such button" });
      return;
    }
    this.log(`👤 [tap "${choice.title}"${olderBy ? " on an OLD message" : ""}]`);
    const type = msg!.kind === "list" ? "list_reply" : "button_reply";
    await handleUserMessage(await currentUser(), PHONE, {
      id: `wamid.in${++msgCounter}`, type: "interactive",
      interactive: { type, [type]: { id: choice.id, title: choice.title } },
    });
    this.showStep();
  }

  /** Check the latest step's reply */
  expect(step: string, expectation: string, test: (text: string, r: Reply | undefined) => boolean) {
    const r = this.stepReplies.at(-1);
    const text = this.stepReplies.map((x) => x.text).join("\n---\n");
    const ok = !!r && test(text, r);
    results.push({ scenario: this.scenario, step, expect: expectation, ok, got: oneLine(text || "(no reply)") });
    this.log(`   ${ok ? "✅" : "❌"} ${expectation}`);
  }

  /** Is the latest reply the payment question with its 3 buttons? (any language: checks the button ids) */
  isPaymentQuestion(_text: string, r?: Reply) {
    return ["full", "part", "none"].every((v) => r?.choices.some((c) => new RegExp(`^p:\\d+:\\d+:${v}$`).test(c.id)));
  }

  /** Tap a button by its raw id (e.g. an old message's button that is no longer shown) */
  async tapId(id: string, title = "button") {
    this.stepStart = replies.length;
    this.log(`👤 [tap id ${id}]`);
    await handleUserMessage(await currentUser(), PHONE, {
      id: `wamid.in${++msgCounter}`, type: "interactive", interactive: { type: "button_reply", button_reply: { id, title } },
    });
    this.showStep();
  }

  /** Send the next messages from another registered phone (e.g. a user of another business) */
  from(phone: string) { PHONE = phone; }

  /** Change the test user (e.g. language) before the next message */
  setUser(patch: Record<string, unknown>) { Object.assign(T.users[0], patch); }
  get user() { return T.users[0]; }

  pendingStatuses() { return T.pending_entries.map((p) => p.status); }

  private showStep() {
    for (const r of this.stepReplies) {
      const btn = r.choices.length ? `  [${r.choices.map((c) => c.title).join("] [")}]` : "";
      this.log(`   🤖 ${oneLine(r.text)}${btn}`);
    }
  }
  private log(s: string) { if (VERBOSE) console.log(s); }
}

const VERBOSE = Deno.args.includes("--verbose");
const oneLine = (s: string) => s.replace(/\n+/g, " / ").slice(0, 140);

// ---------- Report ----------
export function report(started: number) {
  const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n));
  console.log("\n" + pad("Scenario", 38) + " | " + pad("Step", 30) + " | Result");
  console.log("-".repeat(38) + "-+-" + "-".repeat(30) + "-+-------");
  for (const r of results) {
    console.log(pad(r.scenario, 38) + " | " + pad(r.step, 30) + " | " + (r.ok ? "✅ PASS" : "❌ FAIL"));
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    console.log("\nFAILURES (what the bot actually replied):");
    for (const f of failed) console.log(`- ${f.scenario} / ${f.step}\n  expected: ${f.expect}\n  got:      ${f.got}`);
  }
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(`\nRESULT: ${results.length - failed.length}/${results.length} checks passed` +
    ` | ${geminiCalls} real Gemini calls, ${geminiTokens} tokens | ${secs}s`);
  return failed.length;
}

export function requireKey() {
  // Tests use ONLY the free-tier key (never the paid one): GEMINI_FREE_ONLY=1, set by the run scripts
  Deno.env.set("GEMINI_FREE_ONLY", "1");
  if (!Deno.env.get("GEMINI_API_KEY_FREE")) {
    console.error("GEMINI_API_KEY_FREE not found in .env. Store the free key first (see tests/README.md), then rerun.");
    Deno.exit(2);
  }
}
