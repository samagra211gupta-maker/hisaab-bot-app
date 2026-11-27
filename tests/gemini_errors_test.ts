// tests/gemini_errors_test.ts: how Gemini refusals are handled (fake Gemini, no real calls)
// Run: ./tests/run-quick-tests.sh
import { GeminiBusyError, GeminiLimitError, generateJson } from "../supabase/functions/whatsapp-webhook/gemini.ts";

// Real error texts Google sends (shortened)
const DAILY = `{"error":{"code":429,"message":"Quota exceeded for metric: generate_content_free_tier_requests, limit: 500 ... Generate content requests per day limit exceeded","status":"RESOURCE_EXHAUSTED"}}`;
const MINUTE = `{"error":{"code":429,"message":"Quota exceeded for metric: generate_content_requests_per_minute","status":"RESOURCE_EXHAUSTED"}}`;
const CREDITS = `{"error":{"code":429,"message":"Your prepayment credits are depleted. Please go to AI Studio to manage your project and billing.","status":"RESOURCE_EXHAUSTED"}}`;
const OVERLOADED = `{"error":{"code":503,"message":"The model is overloaded.","status":"UNAVAILABLE"}}`;

async function run(status: number, body: string) {
  let calls = 0;
  const realFetch = globalThis.fetch, realTimeout = globalThis.setTimeout;
  globalThis.fetch = (async () => { calls++; return new Response(body, { status }); }) as typeof fetch;
  // deno-lint-ignore no-explicit-any
  (globalThis as any).setTimeout = (fn: () => void) => { fn(); return 0; }; // skip the 2 s wait
  try {
    await generateJson("x", [{ text: "x" }], { type: "OBJECT" });
    return { calls, err: null as unknown };
  } catch (err) {
    return { calls, err };
  } finally {
    globalThis.fetch = realFetch; globalThis.setTimeout = realTimeout;
  }
}

Deno.test("daily limit: no retry, 'limit' error", async () => {
  const { calls, err } = await run(429, DAILY);
  if (calls !== 1 || !(err instanceof GeminiLimitError) || err.reason !== "daily_limit") throw new Error(`calls=${calls} err=${err}`);
});
Deno.test("prepaid credits finished: no retry, 'credits' error", async () => {
  const { calls, err } = await run(429, CREDITS);
  if (calls !== 1 || !(err instanceof GeminiLimitError) || err.reason !== "credits") throw new Error(`calls=${calls} err=${err}`);
});
Deno.test("per-minute limit: retried once, then 'busy'", async () => {
  const { calls, err } = await run(429, MINUTE);
  if (calls !== 2 || !(err instanceof GeminiBusyError)) throw new Error(`calls=${calls} err=${err}`);
});
Deno.test("model overloaded (503): retried once, then 'busy'", async () => {
  const { calls, err } = await run(503, OVERLOADED);
  if (calls !== 2 || !(err instanceof GeminiBusyError)) throw new Error(`calls=${calls} err=${err}`);
});
