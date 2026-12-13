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

## Stage 3 notes (3.1–3.5 done and deployed 28 Nov; waiting for the founder's combined phone test)

- Step 3.1 ✅: GEMINI_API_KEY is stored, and the model is `gemini-3.5-flash-lite` (it can be overridden with a GEMINI_MODEL secret). Each text message uses about 700 tokens.
- Step 3.2 ✅ (27 Nov, phone tests passed): typed sales are extracted, checked in code, stored as `pending_entries` (awaiting), and confirmed in Hinglish.
  - Fixed 27 Nov: plain "mug" defaulted to White Mug. The item is now decided in code from the words as written, plus every match the AI lists, plus a guard for items of the same type. Payment-only notes are dropped.
- Step 3.3 ✅ (27 Nov, founder confirmed on phone + 54/54 automated checks with real Gemini): buttons, answers, corrections, Badlo menu.
  - **Confirm/edit:** [✅ Save] [✏️ Badlo] buttons; typed backups (1/haan/ok/हाँ, 2/nahi/badlo/नहीं). Product choice by buttons (≤3) or a list. Payment by [Poora mila] [Kuch baaki hai] [Kuch nahi mila].
  - **Badlo** opens a menu: Product / Quantity / Rate / Customer / Payment / Poori entry cancel karo. Typed corrections still work. Every edit first shows "Badla: 4 Bottle @ ₹200 = ₹800".
  - **Hard rules in code (not Gemini):**
    1. A number is kept only if the user typed it.
    2. Every typed number is used or asked about (a number that only lands in a note is asked about).
    3. Payment is never assumed: payment info counts only with payment words, a payment button or an answer, and only for the same total. If the total changes, payment is asked again.
    4. An edit can change only what the reply mentions.
    5. A bare number is never guessed ("4 kya hai: quantity, rate ya payment?").
    6. A message with its own product + quantity is a NEW sale at any question; the waiting entry is cancelled with a notice.
    7. A rate is never carried to another product.
    8. Contradictions get one short question.
    9. A saved entry is never undone by a simultaneous message.
    10. Old buttons are refused.
  - The audit trail: each change is a new `pending_entries` row; the old one is marked "edited".
  - "✅ Save" only marks the entry "confirmed"; writing the sale and stock is Stage 4. Test confirmations from 27 Nov will not be imported.
- Step 3.3b ✅ (28 Nov, founder confirmed on phone; 69/69 conversation + 5/5 message checks): reply language per user.
  - Every text lives in `messages.ts` (Hinglish / English / Hindi). The send functions accept only `Localized` text, so a hard-coded reply fails the type check (verified).
  - `users.language`, `language_chosen`, `held_message` (migration 20261127000003). At first contact the bot asks [English] [Hinglish] [हिंदी]; the first message is held and handled after the choice. Typing "language" / "bhasha" / "भाषा" asks again and re-shows a waiting entry in the new language.
  - Questions are stored as message key + values, so they are rendered in the user's language when shown. Hindi dates are "30 नवंबर".
  - `deno test tests/messages_test.ts` (no Gemini): every text renders in all 3 languages; buttons ≤20 and rows ≤24 with worst-case values (longest: 19 and 23); no formal Hindi words; Hindi in Devanagari.
  - Hindi uses the polite form throughout (founder, 28 Nov): "सही है तो ✅ सेव करें, गलत हो तो ✏️ बदलें।", [✏️ बदलें], "नहीं, अमाउंट बदलें", "पूरी एंट्री कैंसल करें". Quantity in Hindi = "पीस".
  - Changed on purpose: the unregistered-number reply is Hinglish + English and no longer names Print Guru (ready for multi-business). "₹0 mila" now reads "kuch nahi mila". The "Haan, ₹500 total" button is now "Haan, ₹500" (it would not fit 20 characters for big amounts).
- Step 3.4 ✅ deployed 28 Nov (night) after 87/87 real-Gemini checks + 12/12 quick tests; waiting for the founder's phone test: voice notes + spoken numbers.
  - Also added that night: a clear "AI limit / credits finished" safety-net message (daily limit / prepaid credits = no retry; per-minute / overload = one retry then "busy"); the owner also gets a hint to check Google AI Studio billing. An unclear message no longer cancels a waiting entry (cancelled only if the new message really is a sale). Number spellings seen in voice transcripts were added (sadhe, dhaai, sawaa, hazzar, ...).
  - The voice note is downloaded from WhatsApp, Gemini writes down exactly what was said (numbers as spoken words), the bot replies "🎤 Maine suna: …", and the transcript then goes through the SAME path as typed text, so every hard rule applies. A voice note also works as an answer or correction, or as a new sale while one is waiting. The transcript is saved in `messages_log.body`, next to the audio's media id (audit).
  - `numbers.ts` (plain code): number words → digits for voice AND typed text ("do hazaar" 2000, "dhai sau" 250, "saadhe teen hazaar" 3500, "sawa sau" 125, "paune do sau" 175, "dedh lakh", "pachees", Devanagari, English). Look-alikes are left alone: "200 ka ek", "kar do", "de do", "ke saath", "tera", "bara", English "so". A lone "ek" never triggers the unused-number question.
  - **Silence guard in code:** the OGG/Opus length and bytes per second are read from the file. Under 0.3 s or under 700 bytes/s = empty, and Gemini is never asked (it once "heard" a whole sentence in 2 s of silence). For noise, Gemini is instructed to answer "unclear" when in doubt (tested).
  - **Due dates are worked out in code:** Gemini gives only what was said (day / month / "kal" = 1 day); the code finds the next such date in India time. Fixed: Gemini once turned "tees tareekh" into 30 Dec instead of 30 Nov.
  - Tests: real WhatsApp-format voice notes made with the Mac's Hindi (Lekha) and Indian-English (Rishi) voices + ffmpeg (`tests/audio/make-audio.sh`); `./tests/run-quick-tests.sh` (no Gemini: messages, 42 number-word cases, 12 due-date cases).
- **3.4 fixes ✅ deployed 28 Nov** (from the founder's phone test: "pachbees" showed "? White Mug"; "tees hazaar galti se bol diya…" got the same question again):
  - Spoken numbers checked twice: Gemini lists every spoken number with its value; our number reader checks it. Words we understand keep OUR value; an unknown spelling gets Gemini's value, shown as "pachbees (25)". Gemini's numbers whose words aren't in the transcript, or that aren't whole numbers, are ignored.
  - A missing product/quantity is asked first ("Kitne White Mug beche?"), so no line shows "? White Mug".
  - Self-corrections: the later statement wins. Gemini lists taken-back numbers; code accepts them ONLY if the message has a correction word (galti, nahi nahi, matlab, sorry, I mean, … bolna tha, गलती …) and contains that number. A correction can answer a pending number question.
  - Unused numbers are remembered (`open_numbers`) until used or taken back; answering something else doesn't make the question disappear (hard rule).
  - Number questions say "bola" for voice notes, "likha" for typed text.
  - Tests: the founder's exact transcripts (fixed-transcript voice notes) + real-audio versions; 97/97 real-Gemini + 20/20 quick.
  - **Rule added 28 Nov (founder):** "poora" together with a smaller amount in the same message is ASKED: "Poora ₹2,000 mila, ya sirf ₹300?" [Poora ₹2,000] [Sirf ₹300]. Decided in code (whatever Gemini picks); a plain "poora" reply settles it. Deployed after quick 26/26 + real-Gemini 112/112.
  - **Payment fixes from the 28 Nov photo test (deployed after quick 30/30 + real-Gemini 120/120):**
    - "500 paid 500 baaki": a new `balance` field (only a stated number). Code works out total = paid + baaki; "2000 total, 500 baaki" gives paid = 2000 − 500. If total, paid and baaki don't add up (or baaki > total), it asks "Poori sale kitne ki thi?".
    - "advance", "token", "booking amount", "pehle diye" (एडवांस, टोकन, बयाना) = a PART payment. Code sets it as received, never as the total (even if Gemini says so), and asks only the rate/total.
    - The 2-in-1 question "₹X poora total tha (aur poora mila)?" became one question: "5 Keychain: ₹500 mil gaye. Kya poori sale ₹500 ki thi?"
    - A taken-back number is also removed from the note ("300 discount" disappears after "300 galti se likha").
- Step 3.5 ✅ deployed 28 Nov (merged with the 3.4 fixes; full suite 106/106 real-Gemini + 22/22 quick): photos of a register page, bill or note.
  - The photo is downloaded, Gemini copies the writing exactly (digits stay digits, Hindi stays Devanagari, nothing calculated), a caption is added, and the bot replies "📷 Maine padha: …". The text then goes through the typed-text path (all hard rules). Several sales on one page become one multi-sale confirmation. A photo with no readable writing gets "padh nahi paya" (Gemini returned clear=false; nothing was made up).
  - Dates on a page ("28/11", "28-11-2026") are dates, not amounts (no "28 kya hai?"). The sale date is worked out in code as the most recent such date, never in the future; when it isn't today it shows as "(27 Nov ki sale)". `sale_date` is ready for Stage 4.
  - Tests: phone-photo-like images made on the Mac (`tests/images/make-images.sh`, drawn by the Mac's text engine so Hindi renders correctly): a handwritten 3-sale register, a Hindi note, a printed cash memo, no payment words, no writing, with a caption, and a register dated yesterday. 96/96 real-Gemini checks (after one test-only fix) + 14/14 quick tests.
- **Automated tests:** `./tests/run-bot-tests.sh` runs the real bot logic with real Gemini and captures replies instead of sending them (in-memory database). It needs GEMINI_API_KEY in the git-ignored `.env`. Run it before every deploy; every bug found on the phone gets a scenario.

## Planned: step 3.3b, reply language (APPROVED 27 Nov with the defaults below; build after the step 3.3 retest passes, before 3.4)

- **One messages file** (`messages.ts`) holds every reply text and button label, in hinglish, english and hindi. Code asks for a message by name, e.g. `t(lang, "askPayment", { total })`.
  - The type check fails if any message is missing in any language.
  - The send functions accept only text produced by `t()`, so a hard-coded reply fails the type check.
- **A language per user:** `users.language` (default `hinglish`) and `users.language_chosen`.
  - At a user's first message (including the current owner), the bot asks with buttons [English] [Hinglish] [हिंदी]. The message is held and processed automatically after they choose, so nothing needs resending.
  - Typing "language", "bhasha" or "भाषा" at any time shows the buttons again. If an entry is waiting, the bot shows it again in the new language.
- **Input** stays any language. Only replies follow the setting. Gemini's instructions stay in English.
- **Automatic length tests** with worst-case values (e.g. ₹10,00,000, the longest product name): button titles ≤20 characters, list rows ≤24, button message ≤1024, in all three languages.
- **Unchanged:** product names and customer names stay as stored. Amounts keep Indian grouping (₹1,50,000) with ordinary digits. Dates show as "30 Nov" or "30 नवं".
- **Unregistered numbers:** they have no setting yet, so they get one short Hinglish + English reply.
- **For Stage 7:** WhatsApp report templates must be approved per language, so there will be one template per language.
- **Approved defaults:** Hindi in Devanagari with ordinary digits (₹2,000); product names stay in English in all languages; I draft the English and Hindi texts and the founder reviews the Hindi on his phone.
- **Hindi style (founder's rule):** simple spoken Hindi, the way shop staff talk. Not formal or Sanskritised. Everyday words, including common English ones written in Devanagari, are fine:
  "पेमेंट मिला?" not "भुगतान प्राप्त हुआ?"; "कितने बेचे?" not "कितनी इकाइयों का विक्रय हुआ?"; "सेव करें" / "बदलो"; "बाकी" not "शेष राशि"; "आइटम", "रेट", "टोटल", "कस्टमर" are fine.

## Multi-business: ✅ LIVE 28 Nov (all 3 steps applied after the founder's phone test; backup `backups/2026-11-28_1220` taken first, restore test ALL PASSED)

- Migration `supabase/migrations/20261129000001_multi_business.sql`: the businesses table (Print Guru = #1); business_id on all 11 tables (existing rows → 1); item names and expense categories unique per business; composite foreign keys (a row can only point at items/users/sales of its own business); users.default_channel (owner_direct / staff_direct / walk_in) replaces the hard-coded "dhruv_direct"; RLS policies for future logins (token's business_id).
- **Apply order (one sitting):** (1) the migration: business_id gets a TEMPORARY default of 1, so the live (old) code keeps working; (2) deploy the `multi-business` code; (3) `supabase/later/20261129000002_multi_business_drop_defaults.sql`, which removes the default so no row can ever be written without a business. Step 3's file is kept outside `migrations/` on purpose, so a `db push` can't apply it too early.
- Code: `tenant.ts` is the only file that talks to the database. `forBusiness(id)` adds `business_id = id` to every read/update/delete, stamps inserts, and refuses rows of another business. `findUserByPhone` maps phone → user + business (inactive business, or a business with its own WhatsApp number receiving on another number = "not registered"). The AI instructions use the business's own name and description.
- Tests:
  - `tests/tenant_test.ts` (quick, no Gemini): two businesses; a code check that nothing else queries the database; reads, updates, deletes and inserts across businesses are blocked; phone → business; a Save tap with another business's entry id does nothing. Proved by breaking the filter on purpose: the tests failed.
  - The fake database now enforces business_id + same-business users like the real one.
  - `tests/migration_check.ts` applies ALL migrations to a throwaway in-memory Postgres (PGlite) with sample live rows and checks the same isolation in SQL (incl. RLS).
  - Results: quick 28/28; real-Gemini 110/110 (incl. a second business "Sharma Sweets").
- Still open for later stages: reports/cron loop per business (Stage 7); cost per business (Stage 10); same person in two businesses needs per-business WhatsApp numbers.

### Switch-over runbook (do only with the founder's OK)
0. **Backup right before:** `deno run -A scripts/backup.ts backups/<date-time>` (read-only, about 1 minute), then `deno run -A scripts/restore_test.ts backups/<date-time>`. It must say ALL PASSED. Backups are git-ignored (they contain phone numbers and messages).
1. Apply `20261129000001_multi_business.sql` (`supabase db push --remote … --dry-run` first, then for real). It runs as ONE transaction, about 1 second on today's data; if anything fails, Postgres undoes all of it. The old live code keeps working (temporary default business_id = 1).
2. Deploy the `multi-business` code (about 30 seconds). Both old and new code work on the migrated database, so there is no gap.
3. Phone test. If all is well: apply `supabase/later/20261129000002_multi_business_drop_defaults.sql`.
- **Undo:**
  - **Code:** redeploy main.
  - **Database:** `supabase/later/rollback_multi_business.sql` (keeps all data; refuses once a second business exists), then redeploy main.
  - **Last resort:** `restore.sql` from the backup (it empties the tables, then puts every row back exactly).
  - All three paths are rehearsed by `scripts/restore_test.ts` on a throwaway Postgres.
- Rows written between the backup and the switch (new messages) are not in that backup: take it right before step 1.

## Multi-business plan (approved 27 Nov; build after Stage 3, BEFORE Stage 4)

Why before Stage 4: Stage 4 starts writing real sales and stock. Adding `business_id` before any real data exists is a small change; adding it afterwards means migrating live data.
Note: PRD section 6 lists multi-business as "later". The founder moved it forward on 27 Nov. CLAUDE.md's table list will be updated when this is built.

**1. Tables**
- New `businesses(id, name, short_description, timezone default 'Asia/Kolkata', currency default 'INR', whatsapp_phone_number_id, active, created_at)`.
- A `business_id` (not null, foreign key) on **every** business table, not only users/items/sales/pending: `users, items, sales, stock_movements, receivables, payments, expenses, expense_categories, pending_entries, messages_log, alerts_log`.
- Uniqueness becomes per business: `items(business_id, name)` and `expense_categories(business_id, name)` (each business has its own categories).
- **Cross-business links are impossible at database level:** composite foreign keys such as `sales(business_id, item_id) → items(business_id, id)`, so a sale can never point at another business's item, even if the code has a bug.
- Existing data: create business #1 "Print Guru", fill in business_id = 1 on every row, then make the column NOT NULL. This is one migration, run with the founder's OK.

**2. Identifying users: phone → business + role**
- `users` gets `unique(business_id, phone)`.
- **Decision needed at build time:** while all businesses share ONE bot number, a phone must belong to only one business (otherwise the bot can't tell which business a message is for). Proposed v1 rule: phone is unique across all businesses. Later, when each business has its own WhatsApp number, the incoming `phone_number_id` picks the business, and the same person can then work for two businesses.
- The webhook looks up the user, gets `business_id` + role, and every later step uses that business_id.

**3. Row-level security (honest version)**
- The bot runs with Supabase's service-role key, and **the service role bypasses RLS**. So RLS alone does NOT keep the bot's own queries separate. Two layers are needed:
  - **For the bot:** (a) the composite foreign keys above; (b) one database helper `forBusiness(id)` that every query goes through, which always adds `business_id = …` (no raw `supabase.from(...)` elsewhere, checked by an automatic test that searches the code); (c) the Stage 4 save function checks that every referenced row belongs to the same business before writing.
  - **For anything else that reads data** (a future owner dashboard, or app logins): RLS policies on every table, `business_id = (auth.jwt() ->> 'business_id')::bigint`, so a logged-in user only ever sees their own business. Anonymous access stays blocked, as now.
- An automatic test sets up two fake businesses and checks that neither can read or change the other's rows.

**4. Things that are Print Guru-specific today and must become per-business**
- Channels: `dhruv_direct` is hard-coded. Replace it with `users.default_channel` (owner_direct / staff_direct / walk_in), set per user.
- Gemini's instructions say "Print Guru … mugs, bottles". Take the name and description from `businesses`.
- The unregistered-number reply mentions "Print Guru". Make it generic, since an unknown number has no business.
- Reports, alerts and cron jobs (Stage 7) loop over active businesses, each using its own timezone.
- Cost tracking (Stage 10) records cost per business.

**5. WhatsApp limits to plan for**
- The free test number allows only 5 recipients in total, so real multi-business use needs a production number (or one per business).
- Message templates are approved per WhatsApp Business Account (and per language), so each business's own number needs its own templates.


## Forgot to tap Save (founder's real-life bug, 28 Nov): deployed
- A FINISHED entry (only waiting for Save) is never cancelled by a new sale. It is put aside (status "expired" plus `parked_at` / `parked_complete` in extracted_json), the new sale is handled, and then the bot asks "Pichli entry (…) save nahi hui thi. Save karein?" [Haan, save] [Cancel]. A typed "haan"/"cancel" right after answers THAT question.
- "pichli save kar do", "pehle wali bhi save karo", "woh bhi save karo", "save the previous one", "पिछली सेव कर दो" (typed or spoken, detected in code): the newest entry put aside in the last 30 minutes is saved. If it was unfinished, the bot says it can't be saved as it is and asks to resend. "Cancel" keeps it cancelled.
- Unfinished entries (still at a question) are still cancelled with the notice.
- Tests: the founder's exact case + buttons / typed / cancel; quick 31/31, real-Gemini 128/129. The 1 miss was the robot-voice note "हाँ, पूरा पेमेंट मिल गया" heard as unclear, before any changed code runs; it then passed 3/3 on rerun.

## Phone test 2 fixes (28 Nov, deployed)
- **Never-said 5000:** the number reader treated "5 **k**i" as "5k". A unit (k / hazaar / lakh) now counts only as a whole word ("5k" and "5 k" are still 5000; "5 kg" is not).
- **Number question buttons name the number:** [Quantity 5000] [Rate ₹5,000] [Payment ₹5,000]. A reply that gives OTHER numbers ("quantity 5") answers the question, so the asked number isn't asked again.
- **One message per user at a time:** `users.busy_until` (migration 20261129000003, only adds a column). The next message waits for the previous one (max 45 s), so a tap and a typed number never get two contradictory replies.
- **Gemini's spoken-number fallback** is not used next to a clear number word ("paanch ki che": "che" is not 6).
- **Products by sound** (Roman and Devanagari: "ki chain", "botal", "थर्मास"). If only Gemini thinks the words are a product ("ki che" → Keychain), the bot asks "Kya yeh Keychain tha?".
- ~~A rate that isn't a whole number is asked~~: replaced in phone test 3 (below). Never shown as ₹466.67.
- **Several set-aside entries:** "pichli save kar do" lists them all with "Sab save karo". Each "Save karein?" also says how many others are still waiting.
- **Tests:** the founder's exact transcripts; quick 41/41; real-Gemini 142/144 (the 2 misses were fixed: Devanagari spellings by sound, and a test that didn't expect the "Kitne Keychain?" question), then affected scenarios 50/50.
- **Backups** now include `businesses` (the script refuses tables it doesn't know); backup `2026-11-28_1241` was taken before the column was added.

## Phone test 3 fixes (28 Nov)
- **The total is what counts; the rate is optional.** It is shown only when total ÷ quantity is a whole number, and never asked ("3 Thermos = ₹1,400"). The founder: "khud hi calculate karlo".
- **"Finished" is judged by the entry itself:** nothing missing, no open question. A finished entry is always set aside when a new sale comes, never cancelled, even with the Badlo menu open. The ₹1,400 entry had been cancelled because of the old rate question.
- **ONE prompt for all set-aside entries:** one entry gives "Pichli entry (…) save nahi hui thi. Save karein?" [Haan, save] [Cancel]. Several give "2 pichli entries save nahi hui hain: 1. … 2. … Sab save karein?" [Sab save karo] [Dekho / chuniye]. A typed "haan" saves all; "cancel" keeps all cancelled.
- Tests: the founder's exact cases (PHONE3 scenarios); quick 41/41; real-Gemini 148/149 on the final code (the 1 miss was an old test that expected the outdated "cancel"; updated, 1/1). Deployed 28 Nov.

## Stage 4: save sales, variants, reduce stock (28 Nov)
- **Variants:** stock and cost price live on the VARIANT (table `variants`), not the item. Every item has a "General" variant (= "General / mixed"). Migration 20261129000004 moved each item's stock and cost into its General.
  - When variants are added later (Bottle 200ml / 300ml / 500ml), General stays, so old sales keep pointing to it: an item can be split without breaking anything.
  - Sales and stock movements record the variant. The database itself ensures the variant belongs to the sale's item and business.
- **During a sale:**
  - One variant: saved directly.
  - Variant named ("10 bottle 500 ml 2000 paid"): matched in code. The size number is never read as money or quantity.
  - Several variants, none named: "Kaunsi Bottle?" buttons/list. More than 10: the 8 most-sold + General / mixed + "Koi aur (naam likhiye)" (WhatsApp lists hold 10 rows).
  - Stock is NEVER asked during a sale. It just goes down; "⚠️ Stock mein sirf 5 hain" is an info line; below zero is allowed.
- **✅ Save** runs one database transaction (`save_sale`): sales rows (with the variant's cost at sale), a "sold" movement, the variant's stock, a due if money is owed, and the entry confirmed. A double tap saves nothing twice; several sales are all-or-nothing. The reply shows stock left ("📦 Stock: Bottle 500ml 60 bache"). Staff sales below zero tell the owner(s).
- **Warnings before Save:**
  - No fixed selling prices. The price warning uses the average of the variant's last 10 sales, only once it has at least 5, and fires under half or over double.
  - Loss: a rate below the variant's cost, owners only. A staff sale below cost is reported to the owner after Save.
- **Same customer:** "Sharmaji" / "sharma" vs "Sharma ji" asks "Sharma ji hain (pehle wale, ₹X baaki)?" [Haan, Sharma ji] [Naya customer].
- **Owner setup** (shown back for ✅ Save first; staff: "sirf owner"):
  - `naya item: pen`
  - `naam: magic cup = magic mug`
  - `stock: white mug 600, bottle 500ml 285` (sets the count; also any later correction)
  - `cost: white mug 38, bottle 500ml 95`
  - `variant: bottle 200ml, 300ml, 500ml`: the bot then asks ONCE for the new variants' stock and cost.
  - **No double counting:** when new variants get their counts, the confirmation says "Bottle General mein 200 the. Naye variants mein 200 daale, General ab 0. Theek hai?" [Haan] [General mein kitne?] [Cancel].
- **New item from a sale:** the owner gets "➕ Naya: pen" in the "list mein nahi hai" question (it gets its General variant).
- **Correct / delete a saved sale:** "sale delete", "sale badlo", "pichli sale galat thi". Owner: any sale; staff: their own, same day.
  - Delete: stock back, due cancelled, the sale kept as "deleted". If money was received against it, only the owner, after a confirm.
  - Badlo: the old sale is replaced only on ✅ Save, in the same transaction.
- **Code:** `records.ts`; database functions only through `forBusiness(id).rpc`, and only service_role may run them.
- **Deployed 28 Nov** after: quick 41/41 + database 9/9; real-Gemini 196/197 (1 miss: Gemini mis-copied a Hindi word once and the bot safely asked; 3/3 on rerun); backup `2026-11-28_1447` + restore test ALL PASSED before the migration.
- **Tests:**
  - `tests/sql_functions_test.ts` (9, real Postgres in memory, including the migration moving stock/cost and the split without double counting);
  - the fake DB mirrors the functions;
  - STAGE4 scenarios with real Gemini (the founder's real setup messages, variants, the General split, more than 10 variants, warnings, customers, corrections, permissions).
- **Old test entries voided (28 Nov, founder's request):** after backup `2026-11-28_1501-before-void` (restore test ALL PASSED), all 24 unsaved entries from before Stage 4 went live (14:49 IST) were cancelled in the database: status expired, `voided: before_stage4`, nothing set aside left saveable. The code also refuses any entry created before `STAGE4_LIVE_AT` (Save, "Haan, save", "Sab save karo", "pichli save karo"). The 30 old test confirmations were never sales. Full suite 198/201: 3 misses from 2 Gemini misreadings, both passing on rerun.
- **Later:** with more than 9 items, the "list mein nahi hai" product list would need paging (WhatsApp lists hold 10 rows).

## Understanding what people want (28 Nov)
- **Intent with no extra AI call:** every new message (text, voice, photo) gets an intent from the same extraction call: sale, delete_sale, correct_sale, payment_received, stock_received, expense, question, setup or other, plus a target (customer, item, variant, quantity, amount) for delete/correct/question. Answers, buttons, setup commands and "pichli save karo" stay code paths. All safety rules stay in code.
- **Delete / correct in plain words** (the fixed "sale delete" phrases are gone):
  - The code finds saved sales by customer (Sharma ji / Sharmaji / sharma), item, variant, quantity and amount, using only numbers the person said. Owner: recent sales; staff: their own from today.
  - One match: "Yeh sale hatani hai? …" [🗑 Delete] [Nahi]. Several: a list. None: "Aisi koi saved sale nahi mili" + recent sales.
  - A correction opens the sale with the change applied (usual rules, e.g. the rate question). The old sale is replaced only on ✅ Save.
- **Questions:** "kitne bottle bache" answers stock per variant. Other questions say "jaldi aayega" (Stage 8).
- **Stronger model** (`gemini-3.5-flash`; secret GEMINI_STRONG_MODEL overrides):
  - The CODE decides, only for a new message whose cheap answer is "other" while it looks like business (numbers, an item word or 6+ words), invalid, or a sale with no item and no quantity.
  - Cap: 20 per business per day (India date), checked inside the database (`claim_strong_call`, table `ai_calls`, one row per call with the outcome: for the daily report).
  - Never for answers, buttons or setup.
- **Deployed 28 Nov 16:35 IST** (migration 20261129000005 after backup `2026-11-28_1633` + restore test): full suite 215/215 on the final code. Also: when the quantity is known but no total/rate, "2000 kya hai?" offers [Total ₹2,000] [Rate ₹2,000] [Payment ₹2,000].
- **Misunderstood messages:** still not understood after the retry, or the cap reached, go to table `misunderstood_messages`. When the founder says "fix the misunderstood messages": read them (read-only query), fix, add each as a test, deploy.
- **Tests:**
  - `./tests/run-intent-suite.sh` (450 sentences, 50 per intent; ~450 cheap calls, run sparingly): first run 442/450. After clarifying expenses (things bought to USE: tape, cartons, auto…), expense 50/50, stock 49/50, sale + delete + correct 149/150. The 2 left are honestly ambiguous ("50 thermos ka order aa gaya") or would get the stronger retry.
  - UNDERSTAND + STRONGER scenarios: the founder's exact sentences; a fake Gemini proves 0 stronger calls for sales/answers/buttons, exactly 1 for an unclear message, and a cap of 20.

## Step 1: stock received by bill photo or text (deployed 28 Nov 17:34 IST)
- Owner (or staff) sends a supplier bill photo, or text ("100 bottle aaye 8000 ka bill"). Gemini reads the lines (item, quantity, cost per unit, line total) and the header (supplier, date, grand total).
- Code matches each line to an item: name, other names, sound. An AI-only guess ("magic cup" → Magic Mug?) is asked; an unknown item ("Steel Jug") is asked BEFORE anything is created: [➕ Naya item] (owner) [Doosra item] [Chhod do]. An item with several variants asks "Kaunsi 100 Bottle?".
- Summary: "📦 Stock aaya (Sharma Traders, 28 Nov): +100 Bottle (₹80) (cost ₹120 → ₹80)…", plus the bill total and a warning if the lines don't add up. [✅ Save] [❌ Cancel]; nothing changes before Save.
- Save = `receive_stock` (migration 20261129000006): `purchases` + `purchase_items`, a "received" stock movement, stock up. The variant's cost is updated from the bill only for owners; staff never see or change costs.
- Only numbers written in the message are used. A one-line bill without a line cost uses the bill total ÷ quantity.
- Also: "10 bottle 2000 paid" read as "paid in full, no total" → the paid amount is the total (never with "poora" + another amount). "5 bhi likha" is dropped only if the reply really changed a value. Short business commands ("sale delete karo") get the one stronger try if the cheap model says "other".
- Tests: receive_stock on Postgres (11/11 database tests); 3 generated bill photos (printed, handwritten, with an unknown item) + typed + variant + staff scenarios; full suite 231/231.

## Step 2: payments received + dues (deployed 28 Nov)
- "Sharma ji ne 600 de diye" (any phrasing, voice): the customer is matched against open dues.
  - Same name ignoring honorifics/spaces (Sharmaji = Sharma ji) = the same customer.
  - A similar name ("शर्मा जी") is asked: "kya yeh Sharma ji hain (₹X baaki)?".
  - No due for that name: "Kiska payment hai?" + the customers with dues.
- **Amount:** must be a number the person said; if missing: "Gupta ji ne kitne diye? (Baaki ₹500)". More than is due: "baaki sirf ₹500 hai" [Sirf ₹500] [Cancel].
- **Confirm:** "💰 Sharma ji ne ₹900 diye. Baaki ₹1,600 → ₹700" [✅ Save]. Save = `receive_payment` (migration 20261129000007): spread over that customer's dues OLDEST FIRST (partial / paid), a payments row per part, never more than due.
- **Dues list:** "kaun kitna dena hai" / "baaki list": all pending dues by customer, oldest first, with "since" and "due by" dates and the total.
- Full suite 241/241 before deploy.

## Step 3: expenses (deployed 28 Nov)
- "200 chai, 500 transport", "bijli bill 1500 diya", a bill photo: one line per expense, with an amount the person said and a category (raw_material, courier_transport, rent, salary, electricity, marketing, other).
- The category comes from the AI's suggestion, checked by code (known category, or common words: auto/petrol → courier_transport, bijli → electricity…).
- A NEW category ("packing") is only created after the OWNER taps "Haan" ("Nayi kharcha category … banayein?"). Staff expenses go to an existing category / other.
- "🧾 Kharcha: • ₹200 chai (Other) • ₹500 transport (Courier / transport) Kul ₹700" [✅ Save]. The "Kul" total is shown to owners only.
- Save = `save_expense` (migration 20261129000008): new categories + rows in one transaction.
- Full suite 251/251 before deploy.

## Step 4: daily report on WhatsApp (deployed 28 Nov)
- "aaj ka hisaab", "kal ka", "is hafte ka" (Monday onwards), "is mahine ka" → `report.ts` computeReport (also used by the dashboard).
- Contents: sales total + count, top items, money collected (paid at sale + dues received), expenses, net cash, new dues, total pending dues (and how many customers), gross profit (sales − cost at sale; with a note of sales without a cost) and profit after expenses, low stock (under 20, or under 10% of the opening count), entries left unsaved in the period.
- Owners see everything; staff see only sales, top items and stock.
- Also: when "poora" comes with a larger amount and Gemini makes total = paid, the total is left open (asked), never picked.
- Full suite 253/254 (1 test too strict: an ambiguous sentence correctly asked the rate; test updated).

## Step 5: owner web dashboard (LIVE 28 Nov)
- **Login without passwords or accounts:** the OWNER sends "dashboard" to the bot. The bot stores a one-time token (SHA-256 hash only, 15 minutes) and replies with `DASHBOARD_URL/#t=<token>`. The page swaps it for a 7-day session (hash only) and removes it from the address bar. Staff get "sirf owner".
- **`dashboard-api`** (Supabase function, JSON only):
  - Every request checks the session AND that the user is still an active owner (a demoted owner loses access at once).
  - All queries go through forBusiness (only that business). Read-only.
  - Tables `dashboard_tokens` / `dashboard_sessions` (migration 20261129000009): RLS on, no access with the public key.
- **`dashboard/index.html`** (one file, Chart.js from a CDN, mobile-friendly; checked in headless Chrome at desktop and 390 px):
  - cards: sales, collected, expenses + net cash, gross profit (+ after expenses), pending dues;
  - charts: daily sales over 30 days, top items, expenses by category;
  - tables: stock (low highlighted), recent sales, dues by customer (oldest first), recent purchases;
  - filter: Today / This week / This month / custom dates.
- **Hosting: LIVE at https://printguru-dashboard-f5633d.netlify.app** (Netlify free; founder's account, project `printguru-dashboard-f5633d`; secret `DASHBOARD_URL` set).
  - Netlify's default "visitors must log in to Netlify" wall was turned OFF for this site: the page holds no data, and data needs the WhatsApp one-time login + an active owner.
  - To republish after changes: `cd dashboard && npx netlify-cli@latest deploy --prod --dir .` (the folder is linked).
- **Tests:** `tests/dashboard_test.ts` (quick, no Gemini): link → one-time login → only this business's data; staff refused; demoted owner refused; expired/used links refused; business 2 sees only its own. Full suite 254/254.

## Step 6: team + polish (28 Nov)
- **Registered (in the database only; nobody was messaged):** Surya Prakash, 919000000101, owner (owner_direct); Dhruv, 919000000102, staff / sales_stock (staff_direct). Both have language_chosen = false, so their first message gets the language question. They can only receive bot replies once the founder adds them to Meta's allowed recipient list (test number).
- **Gender-neutral bot:** "Ab baat Hinglish mein hogi"; "message padha nahi ja saka"; "koi entry padhi nahi ja saki". A quick test fails if any text gives the bot a gender (noun agreement is fine).
- **Final full suite 28 Nov:** 249/254; the 5 misses were 3 tests (old wording / capital letters / a robot-voice mishearing "white mud" that the bot correctly ASKED about), fixed and rerun 11/11. Live = the tested code.
- **Test data deleted** (after backup `2026-11-28_1924-before-cleanup`, restore test ALL PASSED): all sales, dues, payments, expenses, purchases and stock movements. Stock reset to "not set" (0) so the founder re-sends the real opening stock. Kept: items (incl. Pen), cost prices, "magic cup" = Magic Mug. Every waiting / set-aside entry was voided (can never be saved).

## Ready for the team (28 Nov evening)
- After the founder's end-to-end phone test (dashboard matched the report), with backup `2026-11-28_2015-before-founder-cleanup` + restore test ALL PASSED: today's test records deleted (the 3 bottle Sharma ji sale + its due, the ₹400 payment, both expenses, the 50 pen purchase, all stock movements).
- Opening stock set through `set_stock` (6 opening counts): White Mug 600, Magic Mug 100, Bottle 200, Keychain 1000, Thermos 300, Pen 2000. Cost prices unchanged.
- Report wording: "Paisa aaya: ₹X (sale ₹Y + udhaar mein se mila ₹Z)" (was "purana baaki"). Quick tests 47 + 13; deployed.

## Stock value + purchases (28 Nov evening, deployed)
- **Owner-only:**
  - "Stock value" = stock × cost price over items in stock with a known cost (₹1,36,800 for the opening stock). Items in stock without a cost are noted, not counted.
  - "Purchases" = money spent on supplier bills in the period (bill total, or the sum of its lines).
- **Dashboard:** 2 new cards ("Stock value", subtitle "maal ki keemat (cost par)"; "Purchases"); the stock table has a Value column and a Total row; Gross profit says "Abhi koi sale nahi" when the period has no sales.
- **WhatsApp report (owners):** "📦 Stock ki keemat: ₹… (cost par)" and "🚚 Maal kharida: ₹…". Staff never see cost or value (tested).
- Quick tests 47 + 13; REPORT scenario 3/3.

## Fix: corrections to a WAITING entry (founder's bug, 28 Nov; deployed 29 Nov)
- Bug: "Aree galti ho gyi, Pen 10 rup each me sale kiya hai" while a 2-sale entry waited was (1) treated as a new sale ("product + number") and then (2) understood as "correct a saved sale" → "koi saved sale nahi mili".
- Now: correction words (galti, galat, nahi nahi, matlab, sorry, actually, I mean, … bolna tha) correct the WAITING entry directly, even if the message names a product with a number. Saved sales are searched only when nothing waits or the message clearly points to an earlier saved one ("pichli sale", "purani sale", "kal wali", "saved").
- "Badla: 10 Pen @ ₹10 = ₹100" is shown whenever a correction changes a value that was already there, then the remaining question or Save/Badlo.
- Several sales and none with its payment: ONE question "Dono sales ka payment? (Kul ₹X)" [Sab poora mila] [Kuch baaki hai] [Har sale ka alag]. "Kuch baaki hai" / "Har sale ka alag" → sale by sale. (The founder's "Alag-alag batata hoon" is over WhatsApp's 20-character button limit and gendered, so: "Har sale ka alag".)
- Finding a saved sale: if the numbers in a correction / delete match nothing (they may be the NEW values), the search uses customer + item only (deletes still ask "Yeh sale hatani hai?").
- Tests: the founder's exact messages + regressions ("nahi nahi 12 bottle the", "sorry, 2500 tha", "nahi nahi dhai hazaar") + a saved-sale correction while another entry waits; full suite 262/262.

## Notes for Stage 4

- **Rate can be missing:** `sales.unit_price` is NOT NULL today. When saving, either store total ÷ quantity unrounded (shown only as the total), or make unit_price nullable. Decide in Stage 4; profit needs total − cost × qty, which works either way.
- **Unusual-price warning (founder, 28 Nov):** when a rate is far from the item's usual price (e.g. Bottle ₹50 vs usual ₹200), warn in the confirmation and ask. Use `items.default_sell_price` (and/or recent sales). Owner-only details (cost price) must never show to non-owners.

## Stage 5 plan: purchase bills (founder, 28 Nov; NOT built yet)
- **Opening setup from bills:** the owner photographs supplier purchase bills. The bot reads each bill's items, variants and cost prices.
- **Merging:** the same item named differently across bills ("Magic cup" / "Magic Mug 11oz") is shown as ONE merged list for the owner to confirm. It never merges silently.
- **Counts:** the bot then asks ONCE for the current count per variant (this is the only stock question, as in Stage 4).
- **Stock received:** the same bill reader is used later for "stock received". A new purchase bill ADDS to stock, no questions; cost prices are updated from the bill.
- Builds on Stage 4: variants (stock + cost on the variant), aliases ("naam: … = …"), `set_stock` and stock movements (type "received").

## Notes for Stage 7 (reports)
- **Unsaved entries in the owner's daily report (founder, 28 Nov):** list every entry left unsaved that day: set aside and never saved, cancelled because unfinished, or expired after 24 h. Show who sent it and the sale line.

## Later (after Stage 4)

- **Discount as a proper field:** e.g. "10 bottle 2000, 300 discount". Today the bot asks "300 kya hai: quantity, rate ya payment?" because there is no discount field. Plan: `sales.discount` (rupees), extraction + a "Discount" option in the Badlo menu and the number question, total after discount used for dues and profit (profit = (unit_price × qty − discount) − cost × qty).

**Leftovers**
- An old Meta access token was pasted into the verify-token box on 25 Nov and appears in the Supabase request logs. It is not the bot's token, and it has probably expired, but it is worth revoking if it was a permanent one.

## Ledger + reminders + lead source + help (29 Nov 2026)

- **Customer khata:** WhatsApp "Shivam ka khata" / "Shivam bhaiya ka hisaab" (owners only): every sale and payment with a running balance, total sold / paid / due now. Dashboard: click any customer name (dues, sales, top customers, due-now) for the same history. Name matching groups Sharma ji / Sharmaji / शर्मा जी.
- **Bug fixed:** Recent sales now shows "Paid so far" and "Due now" (after later payments), not the due at sale time.
- **Due dates:** "due by 15 Feb", "15 tarikh tak", "PO 45 din" (sale date + 45). Nothing said = sale date + 15 days.
- **Due today / Overdue:** red section at the top of the dashboard with the note "Payment mil gaya ho to update karein, warna maangein."
- **Owner messages (pg_cron → `scheduler` function):** 9:30 AM IST dues due today / overdue (only if any); 9:00 PM IST "aaj ka hisaab". Sent only if the owner wrote within 24 hours (WhatsApp rule); otherwise saved in alerts_log and sent just before the bot's next reply to that owner (latest of each kind only). Never to customers or staff.
- **Lead source:** IndiaMART, JustDial, BNI, IEA, Walk-in, Google, Referral, Repeat, Other. Taken only if the message names it; never asked. A customer's known source is reused on their next sales. Owner: "Shivam ka source IndiaMART". Dashboard: chart + table with "Not set" (grey, last).
- **help / madad:** owner and staff lists with one example each, in the user's language.
- **Dashboard:** Top customers, Profit by item (sales, cost, profit, margin %). Dashboard is owner-only.
- DB: migration 010 (sales.lead_source, alerts_log.body/delivered_at, save_sale stores lead_source), 011 (pg_cron + pg_net jobs). Secret CRON_SECRET (function) = Vault 'cron_secret'.

## Fix: two customers with similar names were merged (29 Nov 2026)

- Bug: "Shivam" (tapped "Naya customer") and "Shivam bhaiya" share the name key "shivam" (honorifics dropped), so dues, payments and khata merged them (₹5,500 + ₹1,500 = ₹7,000), and "Shivam ne 500 de diye" went to Shivam bhaiya.
- Now a customer = one name key, and two customers the user calls different never share one: "Naya customer" with a clashing name asks "Pehchaan ke liye naam mein kuch jodiye (jaise 'Shivam Aminabad')" with a [Shivam (2)] button. A typed name must build on the one said; otherwise the message is handled normally.
- "Kaunse Shivam?" (each customer + what they owe, + Naya customer for sales) is asked for sales, payments, khata and "X ka source …" whenever more than one customer could be meant (same key, similar sound, or one name starting with the other), even if one name matches exactly. Typed "1"/"2" also works. Delete: sales of every possible customer are listed with names.
- Data fix (backup first): sale #13 + due #8 renamed "Shivam" -> "Shivam (2)" (scripts/datafix/2026-11-29_separate_shivam.sql). The wrong ₹500 payment was never saved.
- Tests: the founder's exact messages (TWO SHIVAMS scenarios, 23 checks). Full suite 295/295.

## Ask anything + insights + units + "Update:" wording (29 Nov 2026)

- **Ask anything** (insights.ts): any business question (typed/voice, 3 languages). The AI only maps it to one of 16 fixed queries + period + names; CODE computes every number and the answer is fixed text. Unknown -> "Yeh abhi nahi bata sakte" + suggestions. Staff: no profit / cost / margin / stock value / expenses / sales by person / khata.
- **"insights" / "sawaal"**: WhatsApp list (owner 9 + "Apna sawaal likhiye"; staff 5), a tap answers at once (no AI).
- **Nudge**: every 10th saved sale/stock/payment/expense, max once a day per user; 3 question buttons (owner profit-type, staff sales/stock).
- **Help**: "insights" added (+ "bottle 1 peti = 24" for owners).
- **Units in code**: dozen/darjan 12, aadha 6, jodi/pair 2, gross 144, sau 100 (text, voice, photo; original kept in messages_log). Packs (peti/box/carton/bundle/packet): asked once "1 peti mein kitne Bottle?", remembered per item (items.pack_sizes); owner: "bottle 1 peti = 24". Migration 012 (items.pack_sizes, users.pack_ask).
- **Wording**: "Badla:" removed. "✏️ Update:" only for a real correction (after ✏️ Badlo, correction words, or a change at the Save step); answering a question shows the normal summary. Never "?" for a missing value.
- Tests: quick 60 + SQL 13; full suite 314/314.

## Go-live: sign-up for new businesses (29 Nov 2026)

- **Step 0 done:** Print Guru test data cleared (sales, payments, dues, expenses, purchases, pending entries, waiting reminders); stock = option B (White Mug 600, Bottle 200, Thermos 300, Magic Mug 100, Keychain 1000, Pen 2000; opening counts recorded); users, items, cost prices and "magic cup" kept; Dhruv still staff. Dashboard checked empty (scripts/datafix/2026-11-29_clear_test_data.sql).
- **Sign-up link: https://hisaab-signup-58d538.netlify.app** (Netlify visitor login turned off).
- **Sign-up site** (`signup/`, own Netlify site): 4 steps (business + optional items/cost -> plan + TEST payment -> team -> done with wa.me button + QR). Product name, logo, tagline, plans, business types: `signup/config.js` only.
- **signup-api** function: validates Indian mobiles, no duplicates, one business per number (users.phone unique), hidden-field bot trap, max 20 sign-ups/day. `testPayment()` is the ONLY place to swap for Razorpay. Sends nothing on WhatsApp.
- **create_business()** (migration 013): one transaction: business (plan, status active, paid_at, plan_started_at, payment_ref TEST-…, created_via signup), people (all owners, welcome_pending), 7 expense categories, items + General variants with cost.
- **First message** (sign-up people only, welcome_pending): welcome with business name -> language -> quick start (sale / payment / aaj ka hisaab + help) + gentle stock prompt (or "add items" if none). Print Guru people: no change.
- **Founder view** (users.is_founder = Samagra only): WhatsApp "businesses", "pilot report"; dashboard site /admin.html (needs the "dashboard" login): businesses, plan/status, people, entries per day, active days, last activity, AI calls + estimated cost.
- **AI usage** counted per business per day (ai_usage table, every Gemini call). Cost = ESTIMATE with placeholder prices in founder.ts. The live bot is on the Gemini PAID tier (Tier 1, prepaid credits): the real cost is the prepaid-credit spend in Google billing.

### FUTURE (not built)
- Per-person permissions per feature: sale entry, stock, expenses, dues/reminders, totals/reports/profit (today: everyone who signs up is an owner).
- Safety caps and spam protection: per-business daily AI/message caps, sign-up verification (OTP on WhatsApp after the person messages first), abuse limits per IP.
- Real payment gateway (Razorpay): replace `testPayment()` in signup-api; status pending_payment until verified; renewals.
- Own WhatsApp Business number (the test number allows only 5 recipients in total).

## Real-use fixes from the first day (30 Nov 2026)
- PDF bills on WhatsApp are read like bill photos (stock received / expense / sale register). Other files: "Bill ki PDF ya photo bhejiye".
- "Maine padha" for a bill is now a short summary: supplier, bill no., date, up to 10 item lines. Phone numbers, e-mails and GSTIN are never shown back.
- Item + quantity with no verb ("Dtf 15pc / Sublimation paper 2pc") asks "Yeh kya hai?" [📦 Stock aaya] [🛒 Sale] [💸 Kharcha].
- "Naya item jhode" (no name) -> "Kaunsa item jodna hai? Likhiye: naya item: naam".
- "cancel / cancel kro sab / rehne do / chhodo" while an entry waits cancels it ("sab" also cancels set-aside ones): "Theek hai, entry cancel kar di."
- Unexplained numbers always come with choices (Quantity / Rate / Payment / Galti se likha) and name the sale they belong to.
- Spoken amounts: "teen hazaar paanch sau" is 3500 (was split into 3000 + 500), also "saadhe teen sau", "sawa sau".
- Stock from a bill counts as known (migration 20261130000001). Data fix (backup 2026-11-30-before-stock-cleanup): old preset items removed, White Mug 902, A4 Dtf 14, Sublimation A4 34, T-shirts 100, Heat Press Machine Combo 1; 4 stuck waiting entries cancelled.
- Full suite 330/331 (the 1 failure was the spoken-amount bug, fixed; voice scenarios rerun 12/12). Deployed.

## Real-use fixes (1 Dec 2026)
- One payment for a multi-line order ("Verma ji / 200 pen @70 / 20 t shirt @200 / 3000 paid baaki 30 dec tk"): when the payment is on a line of its own (no item) and there is one customer, it is the WHOLE order's payment, split first line first; never duplicated or asked again. Multi-sale confirmations end with "🧾 Poora order: ₹18,000 total, ₹3,000 mila, ₹15,000 baaki (30 Dec)". A payment on an item's own line, two customers, or more than the order total: as before.
- "baaki 30 dec" / "15 tarikh": that number is the due day, never ₹30 baaki.
- "Aman wali pen sale mein rate 35 tha" -> pick the sale -> "✏️ Update: 20 Pen @ ₹35 = ₹700" with Save/Badlo (the correction rides in the list button). Only a rate/quantity change: payment kept as saved (poora stays poora; a part payment keeps its rupees).
- Tests made date-safe (month start, "tees tarikh" = next 30th). Full suite 336/336 (7 date-only failures fixed in the tests and rerun). Deployed, no database change.
- (later, 1 Dec) One payment for a whole order now decided by MEANING, whatever the separators ("/", commas, "aur", one sentence): one customer + several sales + ONE payment amount said once = the whole order's payment, even if the AI put it on one line, on every line, or hinted payment on other lines. A payment said right with its own item ("10 bottle 2000 paid, 5 keychain 250") stays that line's. Fixed: the due date was lost when line 1 was fully covered. Full suite 344/344 (1 test date corrected), deployed.

## Demo Shop + live demos + public repo (1 Dec 2026, founder away; done unattended)
- **Demo Shop** (business 4, `businesses.is_demo`, **active = false** so it can't be reached on WhatsApp and the scheduler skips it): fictional gifting shop, 3 weeks of data (60 sales, 7 customers owing incl. 3 overdue, payments, 2 different "Shivam"s, 13 expenses in 6 categories, 3 supplier bills, Thermos + Printed Cushion low, all lead sources, cost prices). `reset_demo_shop()` wipes and refills ONLY the is_demo business (refuses business 1); pg_cron `demo-shop-reset` 02:00 IST. Migrations 20261201000001/2, after backup `2026-12-01_before-demo-shop` + restore test ALL PASSED. Print Guru unchanged (checked before/after).
- **Dashboard demo:** "▶ Try demo" on the login screen, `/#demo` link, or username `demo` / password `demo123` → `POST dashboard-api/demo` → 1-day session for the Demo Shop owner only (read-only; admin refused). Demo opens on the last 30 days.
- **Try the bot:** https://hisaab-bot.netlify.app/try/ → function `try-bot` → the SAME `handleUserMessage`; replies collected via `whatsapp.ts webChat` (AsyncLocalStorage), never sent to Meta. Each browser = a "Visitor" owner of Demo Shop (phone `web:<hash>`). Limits: 40 msgs/visitor/day, 80/network (hashed IP, table `demo_hits`), 600 total/day, 200 new visitors/day, 700 Demo Shop AI calls/day. Wiped nightly by the reset.
- **Website:** ▶ Live demo in nav (also on mobile), hero and final section; dashboard demo link; "WhatsApp access: message me your number…" note. Pushed to the public website repo.
- **Git history:** bundle `backups/git-history-before-rewrite-2026-12-01.bundle` (has the old history, local only). All branches rewritten: father's and Dhruv's numbers → 9000000101 / 9000000102 (any formatting). Rescan: no real numbers, keys, tokens, JWTs, .env files.
- Tests: `tests/demo_test.ts` (dashboard demo isolation, try-bot same logic + no WhatsApp + limits), SQL test for reset_demo_shop.
- **Public repo:** https://github.com/samagra211gupta-maker/hisaab-bot-app (public, 19 branches, default main; remote name `github`). Rescanned after push: no real numbers.
- **⚠️ Gemini prepaid credits depleted (402) ~09:25 IST during the final full suite:** 126/466 (rest = credits message). whatsapp-webhook NOT redeployed (unchanged live). Re-run the full suite after the top-up, then deploy whatsapp-webhook (only to keep code in sync; not needed for the demos).
- Links + reviewer notes: SUBMISSION_LINKS.md.

## Owner reset + free/paid Gemini keys (1 Dec 2026, deployed)
- **Reset everything** (owner): WhatsApp "reset sab" / "sab data delete karo" / "reset everything" (+ Hindi) → warning [❌ Nahi, rehne do] [⚠️ Haan, aage badho] → type "RESET <business name>" within 10 min (anything else cancels). Dashboard: Danger zone → same typed confirmation (hidden in demo). `reset_business()` (migration 20261201000003): owner + not Demo Shop, full backup in `business_backups` (30 days, then data emptied nightly by cron `reset-backup-purge`; the row stays as the log), deletes only that business's sales/payments/dues/expenses/bills/stock/items/pending/alerts; keeps business, people, categories, message log, AI usage. `restore_business_backup(id)` puts it back (empty business only). In help (owner).
- **Gemini keys:** `GEMINI_API_KEY_FREE` first; on 429 / RESOURCE_EXHAUSTED / daily limit → same call once with `GEMINI_API_KEY_PAID` (old `GEMINI_API_KEY` = paid fallback name). Free key rests 2 min (rate) / 30 min (daily). Tests: GEMINI_FREE_ONLY=1, free key from .env only. `ai_usage.free_calls/paid_calls` (migration 20261201000005); "pilot report" + admin page show the split. Try page: sample replies for the example buttons when both keys are out.
- Backups: `2026-12-01_after-reset-migration`, `2026-12-01_before-ai-key-split` (restore tests ALL PASSED). The backup script now knows demo_hits + business_backups; the restore test skips all *_schedule migrations.
- Tests: quick 91 + SQL 20. Live: AI answered on the free key; Demo Shop refuses reset.

## 1 Dec 2026: Try page redesign + demo dashboard branding
- /try/ rebuilt (look only; same API, limits, offline fallback): left guide with 3 stories (sale + Save nudge, udhaar, hisaab + insights), contact card; right a WhatsApp-style phone (ticks, timestamps, typing dots, reply buttons, example chips with fade edges). One slim top strip per language. Mobile: full-screen chat + "How to try" sheet.
- Dashboard: Hisaab Bot brand (Hind font, HB mark, dark demo strip with contact, green line chart) ONLY when in demo mode (body.demo). Real businesses' dashboards look exactly as before.

## 13 Dec 2026: supplier bills use every line (charges, GST, discount, round-off) + right supplier
- Bug: only goods lines were used. Prakash PC/131 showed "Lines ka jod ₹40,500, bill total ₹42,525" (GST ignored); KDS showed ₹14,000 vs ₹14,400 (courier dropped) and took the buyer "M/s Surya Art" as supplier.
- Now (purchase.ts): each line is sorted (in code, whatever the AI says) into stock item / charge / tax / discount / round-off. Charges -> expenses linked to the bill ("🚚 Courier ₹400 → kharcha"). Owed to supplier = full bill total. Summary: "Items ₹14,000 + Courier ₹400 = ₹14,400 ✓"; warning only if it still doesn't add up.
- GST: businesses.gst_registered (Print Guru = yes; others asked once on their first GST bill). Yes = cost before GST; No = GST spread into the item cost.
- Supplier = the bill's issuer (photo reader's header name first); never the "M/s / Billed to / Party / Buyer" name or our own; unclear -> "Yeh bill kis supplier ka hai?" (typed answer or [Naam nahi pata]).
- Cost very different (>1.5x or <2/3, e.g. ₹100 -> ₹45): ⚠️ shown + [Purana cost rakho] (stock still added, cost unchanged).
- Migration 20261213000001_bill_charges_gst.sql (additive): businesses.gst_registered, purchases.breakdown, expenses.purchase_id (on delete set null), receive_stock with charges / keep_cost / breakdown. Backup first: backups/2026-12-13_before-bill-charges-gst (restore test ALL PASSED).
- Tests: tests/bill_test.ts (both real bills + plain bill, scripted AI), SQL test for receive_stock; quick tests 100/100 + 21/21. Live AI check through the web demo (Demo Shop, nothing saved): KDS bill, Prakash bill, plain bill all correct. Full suite not run (as asked).
- Not changed: the two bills saved on 13 Dec morning before the fix (#47 "Surya Art" = KDS, courier not in expenses; #48 Yash). Waiting for the owner's OK.

## 13 Dec 2026 (2): data cleanup, universal bill reading, learning loop, GST on the dashboard
- DONE live (backup backups/2026-12-13_before-cleanup, restore test ALL PASSED; rehearsed on a restored copy first; script supabase/later/cleanup_2026-12-13_print_guru.sql, refuses to run twice):
  bill #47 -> KDS + ₹400 courier expense linked; duplicate Yash bill #4 undone once (-100 T-shirts, -1 Heat Press) and removed;
  founder's 1 Dec test entries (05:49-06:09 IST): sales 26 27 28 30 31 32 deleted via delete_sale (stock back, dues cancelled), payment #4, expenses #4 #5, test Pen bill #5 (stock -1000) removed.
- BUILT, NOT DEPLOYED (waiting for "deploy"): migrations 20261213000002_learning_loop, 000003_demo_gst_bills, 000004_learning_schedule; functions whatsapp-webhook, try-bot, dashboard-api, scheduler; dashboard index.html + admin.html.
  - Bills: lines the bot can't sort are asked (Item / Kharcha / Tax / Discount / Ignore) and the owner's answer is remembered (bill_line_memory); item picks remembered as aliases. Lines ≠ bill total: asked [Farak = kharcha | Jod sahi | Cancel], never guessed (staff: logged only).
  - Learning: learning_signals (edit, cancel, correction, unknown_line, total_mismatch, ai_retry); nightly scheduler/learning 22:30 IST -> learning_reports (cheap AI suggests fixes; suggestions only); admin page: first-try % per business per week + reports; pilot report line. scripts/signal_to_test.ts -> tests/regressions/*.json, replayed by tests/regressions_test.ts (3 real bills added).
  - GST: dashboard Purchases table (line by line, GST split by amount when per bill, charges as rows, totals, supplier filter), "GST input credit" card; WhatsApp owner report line; Demo Shop bills now carry GST + courier.
- Tests: quick 112/112 + SQL 22/22. Screens checked on a local preview (real API code on the test DB).
- Open: Yash bill saved 3 times (#3 father 30 Nov, #48 13 Dec = also a duplicate, left as asked); later 1 Dec entries (sales 99-106, bill #9, expenses 19-21) not touched; Bottle stock is -90 (from before).
