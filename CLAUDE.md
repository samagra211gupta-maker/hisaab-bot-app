# Project: Print Guru WhatsApp AI Operations Assistant

You are helping a non-technical founder build this. Explain every step in plain English, ask before doing anything destructive, and never ask him to edit code by hand unless unavoidable. Prefer small, testable steps. After each stage, give him a short manual test he can run on his phone.

## What we are building

A WhatsApp bot for a small trading business (Print Guru: printed mugs, magic mugs, bottles, keychains, thermos). Team members send sales, stock received, expenses and payments by WhatsApp voice note, photo or text (Hindi, English, Hinglish). AI extracts a structured entry, confirms it back in simple Hinglish, and saves it on confirmation. The owner gets automatic WhatsApp reports and alerts. Full product spec: see PRD.md in this folder (features F1 to F9).

Not in scope: GST invoicing, Tally replacement, staff task assignment, customer-facing messages, web dashboard (v1).

## Stack

- WhatsApp Cloud API (Meta), using the free test phone number (max 5 allowlisted recipients).
- Supabase: Postgres database, Edge Functions (TypeScript/Deno), pg_cron for scheduled jobs.
- Gemini API (Flash-Lite, free tier key for the pilot; founder accepted that free tier data may be used by Google) for extracting entries from audio, images and text. Handle free tier rate-limit errors by retrying once, then telling the user to resend. Audio is sent directly to Gemini; no separate speech-to-text.
- Secrets (store in Supabase secrets, never in code): WHATSAPP_TOKEN (system user permanent token), WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN, GEMINI_API_KEY.

## Users and roles (identified by WhatsApp number)

- owner: father and Samagra (admin). Can send everything, change setup, receives all reports and alerts, sees profit and cost prices.
- sales_stock: Dhruv. Sends sales, stock received, expenses. Receives low-stock and reorder alerts.
- accounts: Lovely. Sends walk-in sales, payments received, expenses, customer details. Receives due reminders.
- Unknown numbers: reply politely that they are not registered; store nothing.
- Non-owners never receive profit, cost price or reports.

## Database tables

- businesses(id, name, short_description, timezone, currency, whatsapp_phone_number_id, active)  // multi-business: Print Guru = #1
- EVERY table below also has business_id (not null). All bot queries go through tenant.ts forBusiness(id); composite foreign keys block cross-business links.
- users(id, business_id, name, phone, role, default_channel, active)  // phone unique across businesses (v1)
- items(id, name, category, unit, cost_price, default_sell_price, stock_qty, warning_level, reorder_level, warning_alert_sent, reorder_alert_sent)
- variants(id, item_id, name, is_general, cost_price, stock_qty, stock_set_at, active)  // Stage 4: stock + cost live HERE; every item has a "General" variant; items.aliases = other names
- sales(id, date, item_id, variant_id, status [active | deleted | replaced], quantity, unit_price, total, amount_paid, balance_due, due_date, customer_name, customer_phone, sold_by_user_id, channel [owner_direct | staff_direct | walk_in], cost_price_at_sale, notes, source_message_id)
- stock_movements(id, date, item_id, change_qty, type [received | sold | correction], user_id, sale_id, source_message_id)
- receivables(id, sale_id nullable, customer_name, customer_phone, amount, amount_received, due_date, status [pending | partial | paid], created_by)
- payments(id, receivable_id, amount, date, received_by_user_id, source_message_id)
- expenses(id, date, amount, category, paid_by_user_id, notes, source_message_id)
- pending_entries(id, user_id, entry_type, extracted_json, status [awaiting | confirmed | edited | expired], created_at)
- messages_log(id, user_id, direction, wa_message_id, type [text | audio | image], body, media_url, created_at)  // keep originals for audit
- alerts_log(id, type, user_id, ref_id, sent_at)

Expense categories (owner editable): raw_material, courier_transport, rent, salary, electricity, marketing, other.
Channel is set from the sender (users.default_channel): father -> owner_direct, Dhruv -> staff_direct, Lovely -> walk_in (unless she says otherwise).

## Core flow

1. Edge Function `whatsapp-webhook`: GET verifies the webhook (hub.verify_token). POST receives messages. Always return 200 fast; process the message, log it in messages_log, ignore duplicates by wa_message_id.
2. Identify the user by phone. If unknown, reply and stop.
3. If the message is a reply to an awaiting pending entry ("1", "2", or a correction), handle confirmation. Otherwise extract.
4. Extraction: send text/audio/image plus the current item list and the user's role to Gemini with a strict JSON schema. Entry types: sale, stock_received, expense, payment_received, stock_correction (owner only), question (owner only), setup (owner only), unknown. One message may contain multiple entries.
5. If a required field is missing, ask one short question in Hinglish instead of guessing.
6. Send confirmation in simple Hinglish, e.g. "Sale: 25 white mug, Sharma ji, ₹5,000 total, ₹2,000 mila, ₹3,000 baaki (30 Nov). Save karne ke liye 1, badalne ke liye 2."
7. On "1": commit in one Postgres transaction (database function): insert sale, insert stock movement, decrement stock, create receivable if amount_paid < total, store cost_price_at_sale. Then check thresholds and send alerts.
8. On "2" or a correction: re-extract with the correction and confirm again.
9. Pending entries older than 24 hours become expired and appear in the owner's nightly report.

## Alerts and reminders

- Stock crosses warning_level: alert owner + Dhruv once (reset the flag when stock goes back above).
- Stock crosses reorder_level: "Reorder now" alert to owner + Dhruv once.
- Receivable due in 3 days and on the due date: reminder to Lovely.
- Overdue receivables: listed in the owner's nightly report until paid.

## Scheduled reports (pg_cron, times in IST)

- 21:00 IST nightly summary to owners: sales total and by channel, cash received, new dues, overdue dues, expenses, low-stock items, users with no updates today, expired pending entries.
- 09:00 IST morning message to owners: stock of every item, dues due today.
- Business-initiated messages outside the 24-hour window must use approved WhatsApp utility templates. Create a template with one text variable for report bodies.

## Owner questions

Owner can ask in chat: "is mahine ka profit?", "white mug is mahine kitne bike?", "kis product mein sabse zyada profit?", "Dhruv ki sales is mahine?". Use Gemini only to map the question to one of a fixed set of safe, parameterised report queries (never let the model write raw SQL). Answer in short Hinglish.

## Profit and loss

- Gross profit per sale = (unit_price - cost_price_at_sale) x quantity.
- Net profit for a period = sum of gross profit - sum of expenses.
- Monthly report: sales and profit by item and category, month-by-month comparison, sales by channel/person, expenses by category, net profit, update consistency per user.

## History import

Import past sales from a Google Sheet CSV export into `sales` (mark source = import). Do not change stock for imported rows. Ask the founder to map columns before importing.

## Build stages (do in order; stop after each and give a phone test)

1. Setup: Supabase project, tables, secrets, webhook verified with Meta, bot echoes back any message.
2. Users and roles: register the 4 numbers; unknown numbers rejected.
3. Extraction + confirmation for sales (text first, then voice, then photo).
4. Commit sales: stock deduction, receivables, items setup by owner chat.
5. Stock received, stock correction, threshold alerts.
6. Payments received, expenses, due reminders.
7. Nightly and morning reports (templates + pg_cron).
8. Owner questions and monthly P&L report.
9. History import from CSV.
10. Cost tracking: log Gemini tokens and WhatsApp messages per day so monthly cost can be reported.

## Rules

- Never save without user confirmation.
- Never expose cost prices, profit or reports to non-owners.
- Keep every original message (text, audio, image reference) for audit.
- Amounts in rupees, dates in IST, Indian number formatting (₹1,50,000).
- Keep code simple and commented; explain changes in plain English.
