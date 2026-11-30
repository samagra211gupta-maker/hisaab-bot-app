// =====================================================================
// tests/realuse_test.ts: fixes from the first real day (30 Nov), with the EXACT messages sent.
// Fake DB, NO Gemini (the AI is never needed for these rules).
//   "Cancel kro sab" while an entry waits     -> that entry cancelled, nothing searched
//   "Naya item jhode"                          -> "Kaunsa item jodna hai? Likhiye: naya item: naam"
//   "Dtf 15pc\nSublimation paper 2pc"          -> "Yeh kya hai?" [📦 Stock aaya] [🛒 Sale] [💸 Kharcha]
//   a bill: short summary only (no phone numbers, e-mails, GSTIN); a PDF is read like a photo
//   "32" on Dhruv's register photo            -> asked for the A4 DTF line, with buttons
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { resetDb, T } from "./fake_db.ts";
import { asksNewItemOnly, cancelWords, looksLikeItemList } from "../supabase/functions/whatsapp-webhook/entrytype.ts";
import { hideContacts } from "../supabase/functions/whatsapp-webhook/extract.ts";
import { billSummary, handleUserMessage, readableDocument, saleOfNumber } from "../supabase/functions/whatsapp-webhook/conversation.ts";
import { findUserByPhone } from "../supabase/functions/whatsapp-webhook/tenant.ts";

const sent: { to: string; body: string; ids: string[]; titles: string[] }[] = [];
let aiCalls = 0;
globalThis.fetch = (async (input: any, init?: any) => {
  if (String(input).includes("generativelanguage")) { aiCalls++; return new Response("{}", { status: 500 }); } // no AI here
  const b = JSON.parse(init.body);
  const choices = b.interactive?.action?.buttons?.map((x: any) => x.reply) ?? b.interactive?.action?.sections?.[0]?.rows ?? [];
  sent.push({ to: b.to, body: b.text?.body ?? b.interactive?.body?.text ?? "", ids: choices.map((c: any) => c.id), titles: choices.map((c: any) => c.title) });
  return new Response(JSON.stringify({ messages: [{ id: `w${sent.length}` }] }));
}) as typeof fetch;
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const OWNER = "910000000000", DHRUV = "910000000002";
async function send(phone: string, msg: Record<string, unknown>) {
  const { user, business } = await findUserByPhone(phone, null);
  await handleUserMessage({ ...user, biz: { name: business!.name, description: null } } as any, phone, { id: `w${Math.random()}`, ...msg });
}
const say = (phone: string, text: string) => send(phone, { type: "text", text: { body: text } });
function addDhruv() {
  T.users.push({ id: 3, business_id: 1, name: "Dhruv", role: "sales_stock", phone: DHRUV, active: true, language: "hinglish", language_chosen: true, held_message: null });
}
function waiting(userId: number, extra: Record<string, unknown> = {}) {
  const row = { id: 900 + T.pending_entries.length, business_id: 1, user_id: userId, entry_type: "sale", status: "awaiting", created_at: new Date().toISOString(),
    extracted_json: { entries: [], sales: [], question: null, asked: { kind: "confirm", index: -1 }, replies: [], source_message_ids: [], original_text: "", shown: "", previous_id: null, ...extra } };
  T.pending_entries.push(row);
  return row;
}

Deno.test("cancel words: 'Cancel kro sab', 'cancel', 'rehne do', 'chhodo'; a saved-sale message is not one", () => {
  check(JSON.stringify(cancelWords("Cancel kro sab")) === JSON.stringify({ all: true }), "Cancel kro sab");
  for (const w of ["cancel", "cancel karo", "Cancel kro", "rehne do", "chhodo", "chhod do", "Poori entry cancel karo", "कैंसल करो", "रहने दो"]) {
    check(cancelWords(w)?.all === false, w);
  }
  check(cancelWords("sab chhodo")?.all === true, "sab chhodo");
  for (const w of ["Sharma ji ki sale cancel karo", "cancel kyun hua", "kal wali sale cancel karo", "10 bottle 2000"]) check(cancelWords(w) === null, w);
});

Deno.test("Dhruv: 'Cancel kro sab' while an entry waits cancels it (and set-aside ones); no saved-sale search", async () => {
  resetDb(); sent.length = 0; aiCalls = 0; addDhruv();
  const row = waiting(3, { asked: { kind: "unused_number", index: 0, value: 32 } });
  const parked = waiting(3, { parked_at: new Date().toISOString(), parked_complete: true });
  parked.status = "expired";
  await say(DHRUV, "Cancel kro sab");
  check(sent.at(-1)!.body === "Theek hai, entry cancel kar di.", "reply: " + sent.map((x) => x.body).join(" | "));
  check(row.status === "expired" && (parked.extracted_json as any).parked_cancelled === true, "both cancelled");
  check(!sent.some((x) => /saved sale nahi mili/.test(x.body)) && aiCalls === 0, "no saved-sale search, no AI");
  // A stock bill waiting (not a sale): "cancel" cancels that too
  const bill = waiting(1); bill.entry_type = "purchase";
  await say(OWNER, "cancel");
  check(bill.status === "expired" && sent.at(-1)!.body === "Theek hai, entry cancel kar di.", "stock entry cancelled");
});

Deno.test("'Naya item jhode' -> asks the name; staff are told it's for owners; 'naya item: pen' is still setup", async () => {
  for (const w of ["Naya item jhode", "naya item jodo", "Naya item", "add new item", "item jodna hai", "नया आइटम जोड़ो"]) check(asksNewItemOnly(w), w);
  for (const w of ["naya item: pen", "Naya item pen", "naya customer", "10 bottle 2000"]) check(!asksNewItemOnly(w), w);
  resetDb(); sent.length = 0; addDhruv();
  await say(OWNER, "Naya item jhode");
  check(sent.at(-1)!.body === "Kaunsa item jodna hai? Likhiye: naya item: naam", "owner: " + sent.at(-1)!.body);
  await say(DHRUV, "Naya item jhode");
  check(/sirf owner/.test(sent.at(-1)!.body), "staff: " + sent.at(-1)!.body);
});

Deno.test("'Dtf 15pc / Sublimation paper 2pc' (no verb) -> 'Yeh kya hai?' with 3 buttons, no AI guess", async () => {
  check(looksLikeItemList("Dtf 15pc\nSublimation paper 2pc"), "father's message");
  check(looksLikeItemList("2 pc bottle"), "qty first");
  for (const w of ["10 bottle", "10 bottle 2000", "Bottle 2 pc 120 each", "100 bottle aaye", "Sharma ji ko 5 mug", "200 chai, 500 transport", "Dtf 15pc 50 rate", "2 peti bottle 4800 Sharma ji", "3 box white mug 900"]) {
    check(!looksLikeItemList(w), w);
  }
  resetDb(); sent.length = 0; aiCalls = 0;
  await say(OWNER, "Dtf 15pc\nSublimation paper 2pc");
  const r = sent.at(-1)!;
  check(r.body === "Yeh kya hai?" && r.titles.join("|") === "📦 Stock aaya|🛒 Sale|💸 Kharcha", "asked: " + JSON.stringify(r));
  check(r.ids.every((id) => /^z:0:0:(stock|sale|expense):t:Dtf 15pc; Sublimation paper 2pc$/.test(id)) && aiCalls === 0, "ids + no AI: " + r.ids.join(" "));
});

Deno.test("bill: short summary only (supplier, bill no., date, item lines); never phone, e-mail or GSTIN", () => {
  const raw = "Contact: 0522-4012345/98765 43210 E-Mail: yashent@example.com GSTIN/UIN: 09ABCDE1234F1Z5 PH.9876543210";
  const hidden = hideContacts(raw);
  check(!/\d{5}\s?\d{5}|4012345|@|09ABCDE1234F1Z5/.test(hidden), hidden);
  check(hideContacts("28/11 10 bottle 2000 paid") === "28/11 10 bottle 2000 paid", "a register line is unchanged");
  const s = billSummary("hinglish", { supplier: "Yash Enterprises", bill_no: "YE/25-26/29", bill_date: "16-Apr-26",
    lines: [{ qty: "100 PCS.", item: "T-SHIRTS", rate: "115.00" }, { qty: "1 PCS.", item: "HEAT PRESS MACHINE COMBO", rate: "9,000.00" }] });
  check(s === "📷 Maine padha (bill):\nYash Enterprises · Bill no. YE/25-26/29 · 16-Apr-26\n• 100 PCS. T-SHIRTS @ 115.00\n• 1 PCS. HEAT PRESS MACHINE COMBO @ 9,000.00", s);
  const many = billSummary("english", { supplier: null, bill_no: null, bill_date: null, lines: Array.from({ length: 12 }, (_, i) => ({ qty: `${i + 1}`, item: "Mug", rate: null })) });
  check(many.split("\n").filter((l) => l.startsWith("•")).length === 10 && /…and 2 more lines/.test(many), many);
  check(!/98765/.test(billSummary("hinglish", { supplier: "Yash 98765 43210", bill_no: null, bill_date: null, lines: [] })), "contact in a field hidden");
});

Deno.test("PDF documents are read like photos; other files get a short reply", async () => {
  check(readableDocument({ document: { mime_type: "application/pdf", filename: "PRINT G.pdf" } }), "pdf");
  check(readableDocument({ document: { mime_type: "application/octet-stream", filename: "PRINT G.pdf" } }), "pdf by name");
  check(!readableDocument({ document: { mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", filename: "a.docx" } }), "docx");
  resetDb(); sent.length = 0;
  await send(OWNER, { type: "document", document: { id: "m1", mime_type: "application/msword", filename: "list.doc" } });
  check(/Bill ki PDF ya photo bhejiye/.test(sent.at(-1)!.body), "docx: " + sent.at(-1)!.body);
});

Deno.test("'32' on Dhruv's register photo belongs to the A4 DTF line (sale 1)", () => {
  const text = "04.11.2026 32 6 PEC A4 DTF @50/- 300 ₹ 300.00\n14.11.2026 7 A4 DTF 08 PEC @50/- 8 ₹ 400.00\n16.11.2026 12 WHITE MUG W/P 01 PEC 2 ₹ 150.00\n18.11.2026 1 SUBLIMATION A4 34 PAGES 34 ₹ 340.00\n18.11.2026 10 WHITE MUG AAA 25 BOX @42/- 900 ₹ 37,800.00";
  const e = (w: string, quantity: number, unit_price: number | null, total: number) => ({ item_words: w, quantity, unit_price, total } as any);
  const entries = [e("A4 DTF", 6, 50, 300), e("A4 DTF", 8, 50, 400), e("WHITE MUG W/P", 2, null, 150), e("SUBLIMATION A4", 34, null, 340), e("WHITE MUG AAA", 900, 42, 37800)];
  check(saleOfNumber(32, entries, text) === 0, "32 -> sale 1");
  check(saleOfNumber(37800, entries, text) === 4, "37,800 -> sale 5");
  // After Dhruv picked "Magic Mug" for the unknown items, the item words no longer match: the numbers still do
  const picked = entries.map((x, i) => (i === 3 || i < 2 ? { ...x, item_words: "Magic Mug" } : x));
  check(saleOfNumber(32, picked, text) === 0, "32 -> sale 1 after picking Magic Mug");
  check(saleOfNumber(2026, entries, text) === -1, "on every line -> ask which sale");
});
