# Build progress

| Stage | Status | Completed |
|---|---|---|
| 1. Setup: Supabase, tables, secrets, webhook verified, echo bot | ✅ Complete | 27 Nov 2026 |
| 2. Users and roles | ✅ Complete | 27 Nov 2026 |
| 3. Extraction + confirmation for sales | In progress | |
| 4. Commit sales, items setup | | |
| 5. Stock received, correction, alerts | | |
| 6. Payments, expenses, due reminders | | |
| 7. Nightly and morning reports | | |
| 8. Owner questions, monthly P&L | | |
| 9. History import | | |
| 10. Cost tracking | | |

## Stage 1 notes

**Verified on 27 Nov 2026:** a text, a voice note and a photo sent from the founder's phone were each saved in `messages_log` with their WhatsApp message id (the voice note and photo also have their media reference), and each one got its echo reply, which was saved too.

**Live setup**
- Supabase project `bblczmjfeocphnmdjtzu`. Webhook URL: `https://bblczmjfeocphnmdjtzu.supabase.co/functions/v1/whatsapp-webhook`
- Deploy command: `supabase functions deploy whatsapp-webhook --no-verify-jwt --use-api --remote=bblczmjfeocphnmdjtzu --yes`
  (`--no-verify-jwt` is required because Meta cannot send a Supabase login; the X-Hub-Signature-256 check protects the endpoint instead)
- Secrets in Supabase: WHATSAPP_TOKEN (permanent system-user token), WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN, META_APP_SECRET. GEMINI_API_KEY is not set yet (needed in Stage 3).
- The Meta app is published, the WhatsApp Business Account is subscribed to it (`subscribed_apps`), and the `messages` webhook field is subscribed.

**Lessons from setup**
- New Supabase projects do not grant table access to API roles automatically, so migration `20261127000001` grants it to `service_role` only, including tables created later.
- Meta's dashboard **Test** button reaches the webhook even when real messages don't. Real messages also need the business account subscribed to the app.
- Meta error 190 when sending means the token has expired or been revoked. The 24-hour token from the API Setup page must not be used.

## Stage 2 notes

**Verified on 27 Nov 2026:** the owner's "hello" got the reply "Namaste Samagra 👋 (owner)", and the message was saved under user_id 1. Reactions are saved without a reply.
The unknown-number and switched-off-user replies were tested only in a simulation on the Mac, not yet from a phone.

**Registered users:** only Samagra (owner), with the number taken from the Stage 1 messages. Dhruv, Lovely and the founder's father are still to be added.
Phone numbers are added directly to the database and never written into code or git.

## Stage 3 notes (in progress)

- Step 3.1 ✅: GEMINI_API_KEY is stored, and the model is `gemini-3.5-flash-lite` (it can be overridden with a GEMINI_MODEL secret). Each text message uses about 700 tokens.
- Step 3.2 ✅ (27 Nov, phone tests passed): typed sales are extracted, checked in code, stored as `pending_entries` (awaiting), and confirmed in Hinglish.
  - Fixed 27 Nov: plain "mug" defaulted to White Mug. The item is now decided in code from the words as written, plus every match the AI lists, plus a guard for items of the same type. Payment-only notes are dropped.
- **Step 3.3 must cover:** "1" to confirm, "2" to edit, typed corrections, AND **answers to the bot's questions** (e.g. "Poora" after "kitna payment mila?" currently gets "Samajh nahi aaya").

**Leftovers**
- An old Meta access token was pasted into the verify-token box on 25 Nov and appears in the Supabase request logs. It is not the bot's token, and it has probably expired, but it is worth revoking if it was a permanent one.
