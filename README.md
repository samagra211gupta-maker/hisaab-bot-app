# Hisaab Bot: a shop's register on WhatsApp

Hisaab Bot is a WhatsApp assistant for small trading businesses in India (printing and gifting, hardware, stationery, electronics: shops where one item sold means one item out of stock).

The owner and staff send sales, stock received, expenses and payments the way they'd say them, as a **voice note, photo or text in Hinglish, English or Hindi**. The bot turns each message into an entry, shows it back for a ✅ Save tap, and keeps stock, dues (udhaar), profit and reports up to date. Nothing is saved without that tap.

It was built for, and is first used at, **Print Guru**, a printing and gifting shop in Lucknow.

## Try it (no WhatsApp needed)

| What | Link |
|---|---|
| Website | https://hisaab-bot.netlify.app |
| **Try the bot in your browser** (the same bot logic, Demo Shop) | https://hisaab-bot.netlify.app/try/ |
| **Dashboard demo** (read-only, Demo Shop) | https://printguru-dashboard-f5633d.netlify.app/#demo (or tap **▶ Try demo**; demo login: username `demo`, password `demo123`) |
| Sign up a business | https://hisaab-signup-58d538.netlify.app |

**Demo Shop** is a fictional gifting shop with 3 weeks of made-up data: about 60 sales, customers who owe money (some overdue), two different customers both called "Shivam", expenses, supplier bills, low stock, lead sources and cost prices. It is refreshed every night at 02:00 IST. Demo visitors can never see or change a real business.

**On WhatsApp:** the bot runs on Meta's test number until business verification is done, so numbers must be added by hand. Message the founder your number to get access.

### What to try (2 minutes)

1. Open **Try the bot**, tap `10 bottle 2000 poora paid`, then tap **✅ Save**. Stock goes down.
2. `Sharma ji ne 500 diye`: a payment matched to Sharma ji's due (shows before → after).
3. `kaun kitna dena hai`: who owes what, oldest first. `aaj ka hisaab`: today's report.
4. `insights`, then pick a question (profit, best source, what will run out).
5. Open the **Dashboard demo** and refresh it: your sale is there.

## Who it's for

- **Owner:** sends anything; gets the daily report, dues and low-stock alerts, profit and margins, a web dashboard.
- **Staff (sales / stock / accounts):** send entries. They **never see cost prices, profit or reports**.
- Not a GST/Tally replacement: a day-to-day operations layer beside the official books.

## Features

- **Sales** in any phrasing or by voice/photo: quantity, rate, total, paid / part-paid / udhaar, due date, customer, lead source. Multi-item orders with one payment are split correctly. Asks one short question when something is missing instead of guessing.
- **Corrections:** "galti ho gayi, 12 bottle the", or pick a saved sale and change it ("✏️ Update: …").
- **Stock received** from a supplier bill photo, PDF or text. Unknown items are asked before anything is created. Low-stock alerts.
- **Payments received**, matched to a customer's dues, oldest first. Same-name customers are kept apart and asked about ("Kaunse Shivam?").
- **Expenses** with categories ("200 chai, 500 transport").
- **Reports and questions:** "aaj ka hisaab", "is mahine ka munafa?", customer khata, insights menu. Nightly summary and morning dues message to owners.
- **Owner dashboard:** sales, collections, profit by item, margins, lead sources, dues (due today / overdue), stock value, purchases. One-time login link from the bot, no passwords.
- **Multi-business:** every table has `business_id`; one helper (`tenant.ts`) adds it to every query, and composite foreign keys stop cross-business links. Self-serve sign-up page.
- **Cost control:** a cheap model first, a stronger model only when the cheap one's answer fails a check (daily cap); AI calls and tokens logged per business per day.

## Architecture

```
WhatsApp (voice / photo / text)
   │  Meta WhatsApp Cloud API webhook (signature checked)
   ▼
Supabase Edge Function  whatsapp-webhook  (TypeScript / Deno)
   ├─ identifies the sender by phone → user + business (tenant.ts)
   ├─ Gemini (Flash-Lite, then Flash only if needed): message → strict JSON entry
   ├─ code checks every number against what was said; asks one question if needed
   ├─ confirmation with buttons → ✅ Save
   └─ Postgres functions save in one transaction (sale + stock + due + cost at sale)
Supabase Postgres  (+ pg_cron: nightly report, morning dues, Demo Shop reset)
Edge Functions     dashboard-api (read-only JSON) · scheduler · signup-api · try-bot (web demo)
Netlify            website · dashboard · sign-up (static pages)
```

- `supabase/functions/whatsapp-webhook/`: the bot (`conversation.ts` = the flow, `extract.ts` = AI extraction + checks, `records.ts` / `payments.ts` / `purchase.ts` / `expenses.ts`, `report.ts`, `insights.ts`, `messages.ts` = every reply in 3 languages).
- `supabase/functions/try-bot/`: the web demo chat. It calls the **same** `handleUserMessage` as WhatsApp; replies are collected instead of sent (`whatsapp.ts` `webChat`). Demo Shop only, rate-limited per visitor, per network and per day, with a daily AI-call cap.
- `supabase/migrations/`: schema, Postgres functions (`save_sale`, `receive_payment`, `receive_stock`, …), Row Level Security, `reset_demo_shop()`.
- `dashboard/`, `signup/`: static pages. `tests/`: see below.

## How to run

You need Deno, the Supabase CLI and a Supabase project, a Meta app with the WhatsApp Cloud API, and a Gemini API key.

```bash
supabase link --project-ref <your-project>
supabase db push                                   # schema + functions
supabase secrets set WHATSAPP_TOKEN=… WHATSAPP_PHONE_NUMBER_ID=… WHATSAPP_VERIFY_TOKEN=… \
  META_APP_SECRET=… GEMINI_API_KEY=… DASHBOARD_URL=https://<your-dashboard>/ CRON_SECRET=…
supabase functions deploy whatsapp-webhook --no-verify-jwt
supabase functions deploy dashboard-api --no-verify-jwt
supabase functions deploy try-bot --no-verify-jwt
```

Point the Meta webhook at `https://<project>.supabase.co/functions/v1/whatsapp-webhook` and register users in the `users` table (or use the sign-up page). Secrets live only in Supabase secrets and a git-ignored `.env`; none are in this repository.

**Tests**

```bash
./tests/run-quick-tests.sh     # seconds, no AI: messages, numbers, dates, tenant isolation, dashboard,
                               # demo, and the SQL functions on a throwaway Postgres (PGlite)
./tests/run-bot-tests.sh       # full conversations with the real Gemini model (needs GEMINI_API_KEY in .env)
```

## Test results (1 Dec 2026)

- Quick tests: **80/80** + database functions **18/18**.
- Full conversation suite (real Gemini, voice notes, bill photos, Hindi/English/Hinglish): **344/344 checks at the last full run before the demo work** (1 Dec, after the order-payment fix). The 1 Dec run after the demo work stopped early because the Gemini prepaid credits ran out (the bot correctly replied "AI credits finished, nothing saved"); it will be re-run after the top-up.

## Privacy

- Real phone numbers were replaced with placeholders (`90000 00101`, `90000 00102`) across the whole history before this repo was published.
- Every original message is kept in the database for audit. Nothing is ever sent to customers, and the bot never messages anyone who hasn't messaged it first.

Built by Samagra Gupta.
