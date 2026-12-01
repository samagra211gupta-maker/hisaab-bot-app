import { AsyncLocalStorage } from "node:async_hooks";
// =====================================================================
// gemini.ts: one small helper to call Google Gemini and get JSON back.
//
// Uses the native Gemini endpoint with the x-goog-api-key header (needed for
// the new "AQ." style keys). The model must answer in a fixed JSON shape
// (responseSchema), so we never have to parse free text.
//
// Gemini can return "busy" (429) or server errors (5xx): we retry once,
// then throw GeminiBusyError so the caller can ask the user to resend.
// =====================================================================

// Two keys: the FREE-tier key first; the PAID key (prepaid credits) only when the free one is out of
// quota / rate-limited. GEMINI_API_KEY is the old name: used as the paid key if GEMINI_API_KEY_PAID isn't set.
// Tests set GEMINI_FREE_ONLY=1: the free key only, never the paid one.
export type KeyKind = "free" | "paid";
export function geminiKeys(): { kind: KeyKind; key: string }[] {
  const free = Deno.env.get("GEMINI_API_KEY_FREE") ?? "";
  const paid = Deno.env.get("GEMINI_API_KEY_PAID") || Deno.env.get("GEMINI_API_KEY") || "";
  if (Deno.env.get("GEMINI_FREE_ONLY") === "1") return free ? [{ kind: "free", key: free }] : [];
  const out: { kind: KeyKind; key: string }[] = [];
  if (free && Date.now() >= freeCoolUntil) out.push({ kind: "free", key: free });
  if (paid && paid !== free) out.push({ kind: "paid", key: paid });
  if (!out.length && free) out.push({ kind: "free", key: free }); // only a free key, cooling down: try anyway
  return out;
}
// After a quota / rate-limit refusal the free key rests a few minutes (not asked again on every message)
let freeCoolUntil = 0;
export const FREE_COOL_MS = { rate: 2 * 60_000, daily: 30 * 60_000 };
export function _resetKeyCooldown() { freeCoolUntil = 0; } // tests
// Change the model in one place (or set a GEMINI_MODEL secret to override)
export const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash-lite";
// The STRONGER model: used only when the code decides the cheap model's answer was unclear or
// failed a safety check, and only within the daily cap (see conversation.ts). GEMINI_STRONG_MODEL overrides.
export const GEMINI_STRONG_MODEL = Deno.env.get("GEMINI_STRONG_MODEL") ?? "gemini-3.5-flash";

export class GeminiBusyError extends Error {}
// The daily limit or the prepaid credits / billing are finished: retrying won't help.
export class GeminiLimitError extends Error {
  constructor(public reason: "daily_limit" | "credits", detail: string) { super(detail); }
}

// Which kind of refusal is it? (Google's error text, e.g. "...per day limit exceeded...")
export function classifyGeminiError(status: number, body: string): "busy" | "daily_limit" | "credits" | "other" {
  const b = body.toLowerCase();
  if (/credit|prepay|billing|balance|payment required|depleted|insufficient funds/.test(b)) return "credits";
  if (status === 429 && /per ?day|perday|daily/.test(b)) return "daily_limit";
  if (status === 429 || status >= 500) return "busy";
  if (status === 402 || status === 403 && /billing|credit/.test(b)) return "credits";
  return "other";
}

// deno-lint-ignore no-explicit-any
export type GeminiPart = Record<string, any>; // { text } or { inline_data: { mime_type, data } }

// The business a message belongs to, set around each message (conversation.ts): every AI call is
// counted for it in ai_usage (calls + tokens per day)
// deno-lint-ignore no-explicit-any
export const aiUsage = new AsyncLocalStorage<(model: string, usage: any, key?: KeyKind) => Promise<unknown>>();

export async function generateJson(
  systemPrompt: string,
  parts: GeminiPart[],
  // deno-lint-ignore no-explicit-any
  schema: Record<string, any>,
  model: string = GEMINI_MODEL,
  // deno-lint-ignore no-explicit-any
): Promise<{ json: any; usage: any }> {
  const keys = geminiKeys();
  if (!keys.length) throw new Error("No Gemini key is set (GEMINI_API_KEY_FREE / GEMINI_API_KEY_PAID)");

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0, // same message -> same answer
      responseMimeType: "application/json",
      responseSchema: schema,
    },
  });

  for (let k = 0; k < keys.length; k++) {
  const { kind, key } = keys[k];
  const fallback = k < keys.length - 1; // another key (paid) is left to try
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body,
    });

    if (res.ok) {
      const data = await res.json();
      // Join the answer's text parts (skip any "thought" parts some models add)
      const text = (data?.candidates?.[0]?.content?.parts ?? [])
        // deno-lint-ignore no-explicit-any
        .filter((p: any) => typeof p.text === "string" && !p.thought)
        // deno-lint-ignore no-explicit-any
        .map((p: any) => p.text)
        .join("");
      if (!text) {
        throw new Error(`Gemini returned no text: ${JSON.stringify(data).slice(0, 500)}`);
      }
      console.log(`Gemini ${model} (${kind} key) usage:`, JSON.stringify(data?.usageMetadata ?? {}));
      // Count the call for its business (founder view); never let counting break the reply
      const log = aiUsage.getStore();
      if (log) { try { await log(model, data?.usageMetadata ?? {}, kind); } catch (e) { console.error("AI usage log failed:", e); } }
      return { json: JSON.parse(text), usage: data?.usageMetadata ?? null };
    }

    const errText = (await res.text()).slice(0, 1500);
    console.error(`Gemini error ${res.status} (attempt ${attempt}): ${errText.slice(0, 500)}`);
    const err = classifyGeminiError(res.status, errText);
    // The FREE key out of quota / rate-limited (429, RESOURCE_EXHAUSTED, daily limit): rest it a few
    // minutes and ask the same thing once with the PAID key
    const quota = res.status === 429 || /RESOURCE_EXHAUSTED/.test(errText) || err === "daily_limit" || err === "credits";
    if (kind === "free" && quota) {
      freeCoolUntil = Date.now() + (err === "daily_limit" || /per ?day|daily/i.test(errText) ? FREE_COOL_MS.daily : FREE_COOL_MS.rate);
      if (fallback) { console.log("Free Gemini key out of quota: retrying with the paid key"); break; }
    }
    // Daily limit / credits finished: no retry (it can't succeed now)
    if (err === "daily_limit" || err === "credits") throw new GeminiLimitError(err, errText.slice(0, 300));
    if (err === "busy" && attempt === 1) {
      await new Promise((r) => setTimeout(r, 2000)); // wait 2 s, then retry once
      continue;
    }
    if (err === "busy") throw new GeminiBusyError(`Gemini busy (${res.status})`);
    throw new Error(`Gemini error ${res.status}: ${errText.slice(0, 500)}`);
  }
  }
  throw new GeminiBusyError("Gemini busy");
}
