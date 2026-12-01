// =====================================================================
// tests/gemini_keys_test.ts: FREE Gemini key first, PAID only when the free one is out of quota
// (fake network, no real AI). Run: ./tests/run-quick-tests.sh
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { _resetKeyCooldown, aiUsage, GeminiBusyError, GeminiLimitError, generateJson } from "../supabase/functions/whatsapp-webhook/gemini.ts";

const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
let calls: string[] = [];
let answer: (key: string) => Response;
globalThis.fetch = (async (_u: any, init?: any) => { const k = init.headers["x-goog-api-key"]; calls.push(k); return answer(k); }) as typeof fetch;
const OK = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }], usageMetadata: { promptTokenCount: 5 } }));
const QUOTA = () => new Response(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for requests per minute" } }), { status: 429 });
const DAILY = () => new Response(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded: requests per day" } }), { status: 429 });
const CREDITS = () => new Response(JSON.stringify({ error: { code: 402, status: "RESOURCE_EXHAUSTED", message: "Your prepayment credits are depleted" } }), { status: 402 });
const BAD = () => new Response(JSON.stringify({ error: { code: 400, message: "bad request" } }), { status: 400 });
function env(free?: string, paid?: string, old?: string, freeOnly = false) {
  for (const [k, v] of [["GEMINI_API_KEY_FREE", free], ["GEMINI_API_KEY_PAID", paid], ["GEMINI_API_KEY", old]] as const) v ? Deno.env.set(k, v) : Deno.env.delete(k);
  freeOnly ? Deno.env.set("GEMINI_FREE_ONLY", "1") : Deno.env.delete("GEMINI_FREE_ONLY");
  _resetKeyCooldown(); calls = [];
}
async function run(): Promise<{ kinds: string[]; err?: unknown }> {
  const kinds: string[] = [];
  try { await aiUsage.run(async (_m: string, _u: any, k?: string) => { kinds.push(k ?? "?"); }, () => generateJson("s", [{ text: "x" }], {})); }
  catch (err) { return { kinds, err }; }
  return { kinds };
}

Deno.test("free key first; served by free = logged 'free'", async () => {
  env("FREE", "PAID"); answer = () => OK();
  const r = await run();
  check(calls.join() === "FREE" && r.kinds.join() === "free", JSON.stringify([calls, r]));
});

Deno.test("free out of quota -> same call once with the paid key (logged 'paid'); free rests a few minutes", async () => {
  env("FREE", "PAID"); answer = (k) => (k === "FREE" ? QUOTA() : OK());
  const r = await run();
  check(calls.join() === "FREE,PAID" && r.kinds.join() === "paid", "fallback: " + JSON.stringify([calls, r]));
  calls = [];
  await run();
  check(calls.join() === "PAID", "free skipped while cooling down: " + calls);
  env("FREE", "PAID"); answer = (k) => (k === "FREE" ? DAILY() : OK());
  check((await run()).kinds.join() === "paid", "daily limit -> paid");
});

Deno.test("both out (free quota + paid credits) -> the existing limit error; other errors are not retried on paid", async () => {
  env("FREE", "PAID"); answer = (k) => (k === "FREE" ? QUOTA() : CREDITS());
  const r = await run();
  check(r.err instanceof GeminiLimitError && calls.join() === "FREE,PAID", "both out: " + JSON.stringify(calls));
  env("FREE", "PAID"); answer = () => BAD();
  const b = await run();
  check(!!b.err && !(b.err instanceof GeminiLimitError) && calls.join() === "FREE", "a bad request stays on the free key: " + calls);
});

Deno.test("old name GEMINI_API_KEY still works (as the paid key); tests (GEMINI_FREE_ONLY) never use paid", async () => {
  env(undefined, undefined, "OLD"); answer = () => OK();
  check((await run()).kinds.join() === "paid" && calls.join() === "OLD", "old key: " + calls);
  env("FREE", "PAID", "OLD", true); answer = (k) => (k === "FREE" ? QUOTA() : OK());
  const r = await run();
  check(r.err instanceof GeminiBusyError && !calls.includes("PAID") && !calls.includes("OLD"), "free only: " + calls);
});
