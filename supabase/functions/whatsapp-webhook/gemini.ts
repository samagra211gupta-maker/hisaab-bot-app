import { AsyncLocalStorage } from "node:async_hooks";
// =====================================================================
// gemini.ts: one small helper to call Google Gemini and get JSON back.
//
// Uses the native Gemini endpoint with the x-goog-api-key header (needed for
// the new "AQ." style keys). The model must answer in a fixed JSON shape
// (responseSchema), so we never have to parse free text.
//
// Free tier can return "busy" (429) or server errors (5xx): we retry once,
// then throw GeminiBusyError so the caller can ask the user to resend.
// =====================================================================

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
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
export const aiUsage = new AsyncLocalStorage<(model: string, usage: any) => Promise<unknown>>();

export async function generateJson(
  systemPrompt: string,
  parts: GeminiPart[],
  // deno-lint-ignore no-explicit-any
  schema: Record<string, any>,
  model: string = GEMINI_MODEL,
  // deno-lint-ignore no-explicit-any
): Promise<{ json: any; usage: any }> {
  if (!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set");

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

  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": GEMINI_API_KEY, "Content-Type": "application/json" },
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
      console.log(`Gemini ${model} usage:`, JSON.stringify(data?.usageMetadata ?? {}));
      // Count the call for its business (founder view); never let counting break the reply
      const log = aiUsage.getStore();
      if (log) { try { await log(model, data?.usageMetadata ?? {}); } catch (e) { console.error("AI usage log failed:", e); } }
      return { json: JSON.parse(text), usage: data?.usageMetadata ?? null };
    }

    const errText = (await res.text()).slice(0, 1500);
    console.error(`Gemini error ${res.status} (attempt ${attempt}): ${errText.slice(0, 500)}`);
    const kind = classifyGeminiError(res.status, errText);
    // Daily limit / credits finished: no retry (it can't succeed now)
    if (kind === "daily_limit" || kind === "credits") throw new GeminiLimitError(kind, errText.slice(0, 300));
    if (kind === "busy" && attempt === 1) {
      await new Promise((r) => setTimeout(r, 2000)); // wait 2 s, then retry once
      continue;
    }
    if (kind === "busy") throw new GeminiBusyError(`Gemini busy (${res.status})`);
    throw new Error(`Gemini error ${res.status}: ${errText.slice(0, 500)}`);
  }
  throw new GeminiBusyError("Gemini busy");
}
