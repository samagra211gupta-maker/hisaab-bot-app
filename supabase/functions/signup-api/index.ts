// =====================================================================
// signup-api: the website sign-up (new businesses). Public, no login.
//   GET  /signup-api/config   -> { botNumber }  (the bot's WhatsApp number, for the wa.me button + QR)
//   POST /signup-api/create   -> creates the business, its people (all owners for now), items
// Rules: valid Indian mobile numbers, no duplicates, a number can belong to only ONE business,
// at most 20 sign-ups a day. NOTHING is sent on WhatsApp: people message the bot first.
// Payment: TEST ONLY for now (testPayment below). Swap that one function for Razorpay later.
// =====================================================================
import { createBusiness } from "../whatsapp-webhook/tenant.ts";
import { indianMobile } from "../whatsapp-webhook/phones.ts";
import { categoryFor, titleCase } from "../whatsapp-webhook/records.ts";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// ---- TEST PAYMENT (no money moves). Replace with Razorpay: create an order in the browser, then
// verify the payment signature HERE before creating the business. Returns the payment reference.
async function testPayment(plan: string): Promise<{ ok: true; ref: string } | { ok: false }> {
  await Promise.resolve();
  return { ok: true, ref: `TEST-${plan}-${crypto.randomUUID().slice(0, 8)}` };
}

// The bot's own WhatsApp number (read once from Meta; nothing is changed there)
let botNumber: string | null = null;
async function getBotNumber(): Promise<string | null> {
  if (botNumber) return botNumber;
  const id = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID"), token = Deno.env.get("WHATSAPP_TOKEN");
  if (!id || !token) return null;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${id}?fields=display_phone_number`, { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json();
    botNumber = String(d?.display_phone_number ?? "").replace(/\D/g, "") || null;
  } catch (e) { console.error("bot number lookup failed:", e); }
  return botNumber;
}

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const path = new URL(req.url).pathname.split("/").pop();
  if (req.method === "GET" && path === "config") return json({ botNumber: await getBotNumber() });
  if (req.method !== "POST" || path !== "create") return json({ error: "not_found" }, 404);

  let b: Record<string, any>; // deno-lint-ignore no-explicit-any
  try { b = await req.json(); } catch { return json({ error: "invalid", field: "body" }, 400); }
  if (b.website) return json({ ok: true }); // hidden field filled in: a bot, not a person (nothing created)

  const name = clean(b.business?.name, 60), type = clean(b.business?.type, 40), city = clean(b.business?.city, 40);
  const ownerName = clean(b.owner?.name, 40);
  if (name.length < 2) return json({ error: "invalid", field: "business_name" }, 400);
  if (ownerName.length < 2) return json({ error: "invalid", field: "owner_name" }, 400);
  const plan = clean(b.plan, 30);
  if (!/^[a-z0-9_-]{1,30}$/i.test(plan)) return json({ error: "invalid", field: "plan" }, 400);

  // People: the owner first, then the team (everyone is an owner for now)
  const raw = [{ name: ownerName, phone: b.owner?.phone }, ...((Array.isArray(b.team) ? b.team : []) as any[]).slice(0, 9)]; // deno-lint-ignore no-explicit-any
  const people: { name: string; phone: string }[] = [];
  for (const [i, p] of raw.entries()) {
    const phone = indianMobile(p?.phone);
    const pname = clean(p?.name, 40);
    if (!phone) return json({ error: "invalid_phone", index: i, value: clean(p?.phone, 20) }, 400);
    if (pname.length < 2) return json({ error: "invalid", field: "person_name", index: i }, 400);
    if (people.some((x) => x.phone === phone)) return json({ error: "duplicate_phone", index: i, phone }, 400);
    people.push({ name: pname, phone });
  }

  // Items (optional): name + cost; duplicates dropped
  const items: { name: string; category: string; cost: number | null }[] = [];
  for (const it of ((Array.isArray(b.items) ? b.items : []) as any[]).slice(0, 50)) { // deno-lint-ignore no-explicit-any
    const n = titleCase(clean(it?.name, 40));
    if (!n || items.some((x) => x.name.toLowerCase() === n.toLowerCase())) continue;
    const c = it?.cost === "" || it?.cost == null ? null : Number(it.cost);
    if (c != null && !(c >= 0 && c <= 1_000_000)) return json({ error: "invalid", field: "item_cost", value: n }, 400);
    items.push({ name: n, category: categoryFor(n, []), cost: c });
  }

  const pay = await testPayment(plan);
  if (!pay.ok) return json({ error: "payment_failed" }, 402);

  const { data, error } = await createBusiness({
    name, description: [type, city].filter(Boolean).join(", ") || null, business_type: type, city, plan, payment_ref: pay.ref, people, items,
  });
  if (error) {
    const m = String(error.message ?? "");
    const taken = m.match(/phone_taken:(\d+)/);
    if (taken) return json({ error: "phone_taken", phone: taken[1], index: people.findIndex((p) => p.phone === taken[1]) }, 409);
    if (/signup_cap/.test(m)) return json({ error: "cap" }, 429);
    console.error("create_business failed:", error);
    return json({ error: "server" }, 500);
  }
  console.log(`Sign-up: business ${data?.business_id} (${name}), ${people.length} people, ${items.length} items, ${pay.ref}`);
  return json({ ok: true, business_id: data?.business_id, botNumber: await getBotNumber(), payment_ref: pay.ref, test_payment: true });
}

if (import.meta.main) Deno.serve(handle);
