# PRODUCT HANDOFF: WhatsApp AI Operations Assistant (pilot: Print Guru)

Written 29 Nov 2026 from the code, migrations, edge functions, git history and a read-only look at the live
database. Where something could not be confirmed it says **UNCLEAR**. No keys, tokens, phone numbers or
passwords are included.

---

## 1. Summary

A WhatsApp bot that runs the day-to-day books of a small Indian trading business. The owner and staff send
sales, payments received, expenses and stock arriving as a **WhatsApp text, voice note or photo** (register
page, bill, handwritten note), in **Hindi, Hinglish or English**. The AI turns each message into a structured
entry, shows it back in simple language with buttons, and saves it **only after the person taps ✅ Save**.
Stock, dues (udhaar) and profit update automatically. Owners get daily reports on WhatsApp, can ask any business
question in plain words, and have a read-only web dashboard. The first business is **Print Guru** (printed mugs,
magic mugs, bottles, keychains, thermos, pens). Since 29 Nov other businesses can sign up on a website.

**Name:** there is no final product name in the code. The repo/project is `printguru-bot`. The sign-up site
uses the **placeholder "Hisaab Bot"** (`signup/config.js`, logo text "HB"). Inside WhatsApp the bot calls itself
"WhatsApp hisaab assistant" in the sign-up welcome; elsewhere it doesn't name itself. Final name: **UNCLEAR**
(founder to decide).

---

## 2. Tech stack and architecture

| Part | What |
|---|---|
| Messaging | **WhatsApp Cloud API (Meta)**, Graph API v23.0, using Meta's **free test phone number** (max 5 allowed recipients in total). Interactive buttons (max 3) and lists (max 10 rows) are used heavily. Webhook signature checked (`x-hub-signature-256`). |
| Backend | **Supabase**: Postgres + **Edge Functions (Deno / TypeScript)** + **pg_cron** + pg_net + Vault. |
| AI | **Google Gemini** (native API, JSON-schema answers, temperature 0). Cheap model `gemini-3.5-flash-lite` for everything; stronger `gemini-3.5-flash` retried **only when code decides the cheap answer is unclear**, capped at **20 per business per day**. Audio goes straight to Gemini (no separate speech-to-text). **Paid tier (Tier 1), paid with prepaid credits.** |
| Dashboard | Plain HTML + JavaScript + **Chart.js** (no framework), hosted on **Netlify**: https://printguru-dashboard-f5633d.netlify.app (owner-only, see login below). Founder admin page: `/admin.html` on the same site. |
| Sign-up site | Plain HTML + JS on **Netlify**: https://hisaab-signup-58d538.netlify.app (public). Config in `signup/config.js`. QR code via `qrcode-generator` (CDN). |

### Edge functions (all deployed)
- `whatsapp-webhook`: receives every WhatsApp message (GET = Meta verification, POST = messages). Logs every message, ignores duplicates, identifies the person by phone, handles everything.
- `dashboard-api`: login (one-time token → 7-day session) and read-only data for the dashboard; `/customer` (one customer's ledger); `/admin` (founder only).
- `scheduler`: called by pg_cron for the morning and nightly owner messages (protected by a secret header).
- `signup-api`: website sign-up (`/config`, `/create`).

### Database tables (Postgres; every business table has `business_id`)
`businesses`, `users`, `items` (with `aliases`, `pack_sizes`), `variants` (stock + cost live here; every item has a "General" variant), `sales` (incl. `lead_source`, `cost_price_at_sale`), `stock_movements`, `receivables` (dues), `payments`, `expenses`, `expense_categories`, `purchases`, `purchase_items`, `pending_entries` (entries waiting for ✅ Save), `messages_log` (every message in/out, kept for audit), `alerts_log` (owner messages + queued ones), `ai_calls` (stronger-model calls), `ai_usage` (AI calls + tokens per business per day), `misunderstood_messages`, `dashboard_tokens`, `dashboard_sessions`.

**Multi-business isolation:** `business_id` on every table, composite foreign keys that block cross-business links, Row Level Security policies, and all bot queries go through one `forBusiness(id)` helper (a test fails if any other file queries the database directly).

**Database functions (one transaction each, callable only by the server):** `save_sale`, `delete_sale`, `set_stock`, `receive_stock`, `receive_payment`, `save_expense`, `claim_strong_call`, `create_business`, `log_ai_usage`.

### Cron jobs (pg_cron)
- `owner-morning-dues` at 04:00 UTC = **9:30 AM IST**
- `owner-nightly-summary` at 15:30 UTC = **9:00 PM IST**

### Dashboard login
The owner sends **"dashboard"** to the bot → gets a one-time link (valid 15 minutes, single use; only a hash of the token is stored) → opening it creates a **7-day session**. Every request re-checks that the person is still an active **owner**. Staff can't get a link.

---

## 3. Features that work today

Role key: **Owner** = owner/admin; **Staff** = any non-owner role (`sales_stock`, `accounts`). Everyone who signs up on the website is an Owner (no per-person roles yet).

### 3.1 Sales (Owner + Staff): text, voice note or photo
- Send: `10 bottle 2000, Sharma ji, 500 mila`, a voice note, or a photo of a register page / bill / note (several sales in one message work).
- Bot reply (summary + buttons [✅ Save] [✏️ Badlo]), built from these templates:
  > `Sale: 10 Bottle @ ₹200, Sharma ji` / `₹2,000 total, ₹500 mila, ₹1,500 baaki (14 Dec)` / `Sahi hai to ✅ Save dabaiye, galat ho to ✏️ Badlo.`
- After Save: `✅ Save ho gaya!` + the summary + stock left.
- Missing info is **asked, never guessed**, e.g. `₹2,000 mein se kitna payment mila?` with buttons [Poora mila] [Kuch baaki hai] [Kuch nahi mila].
- Rules enforced in code: payment is never assumed; only numbers the person actually said/wrote are used; every number said is used or asked about; "poora" + a smaller amount → asks which is true.
- Voice: exact transcript first, spoken Hindi numbers read in code ("pachchis", "dhai hazaar").
- **Indian quantity words read in code:** dozen/darjan = 12, aadha dozen = 6, jodi/pair = 2, gross = 144, sau = 100. **Packs** (peti/box/carton/bundle/packet): the bot asks once `📦 1 peti mein kitne Bottle? Sirf number bhejiye (ek baar bataiye, aage se yaad rahega).` and remembers it per item.
- **Corrections in plain words** ("galti ho gayi, 12 bottle the", "rate 160 tha") apply to the waiting entry; a real correction shows `✏️ Update: …`.
- **Variants** (Bottle 500ml / 1L): `Kaunsi Bottle?` list when needed.
- **Customer matching:** "Sharmaji" vs existing "Sharma ji" → `"Sharmaji": kya yeh Sharma ji hain (pehle wale, ₹1,500 baaki)?`. Two different people with similar names are never merged: `Kaunse Shivam?` with each one and what they owe; a new customer with a clashing name must get a distinguishing name ("Shivam Aminabad" or [Shivam (2)]).
- **Due dates:** "due by 15 Feb", "15 tarikh tak", "PO 45 din" (sale date + 45). None said = 15 days after the sale.
- **Lead source** (IndiaMART, JustDial, BNI, IEA, Walk-in, Google, Referral, Repeat, Other) is saved only if the message mentions it; never asked.
- **Warnings** on the confirmation: low stock (`⚠️ Stock mein sirf 5 Bottle hain.`), unusual rate after ≥5 sales (`⚠️ Bottle ka usual rate ₹200 hai, yahan ₹150. Sahi hai?`), and to owners only, a loss-making sale.
- **Forgot to Save:** a finished entry is set aside when a new sale comes in; `Pichli entry (…) save nahi hui thi. Save karein?`; "pichli save kar do" saves it.

### 3.2 Delete / correct a SAVED sale (Owner: recent sales; Staff: only their own sales from today)
- Send: `Sharma ji ki 3 bottle wali sale hata do` → `Yeh sale hatani hai?` + the sale, [🗑 Delete] [Nahi]. A correction opens the sale with the change; the old one is replaced only on Save. Stock and dues are adjusted in one transaction.

### 3.3 Stock received (Owner + Staff; only an owner's bill changes cost prices)
- Send: `100 bottle aaye 8000 ka bill` or a **photo of the supplier bill**.
- Reply: `📦 Stock aaya …: <lines> … Sahi hai to ✅ Save dabaiye.` → `✅ Stock add ho gaya!` with the new stock per item. Unknown lines are asked (`"…" kis item mein daalna hai?`).

### 3.4 Payments received against dues (Owner + Staff)
- Send: `Sharma ji ne 600 de diye`.
- Reply: `💰 Payment: Sharma ji ne ₹600 diye.` / `Baaki ₹1,600 → ₹1,000` / `Sahi hai to ✅ Save dabaiye.` → `✅ Payment save ho gaya: Sharma ji ₹600. Ab baaki: ₹1,000`.
- Spread over that customer's dues oldest first; more than due is asked (`… par baaki sirf ₹500 hai. Kitna lena hai?`).
- Dues list: `kaun kitna dena hai` → `📒 Baaki (sabse purana pehle): … Kul baaki: ₹2,100`.

### 3.5 Expenses (Owner + Staff; only an owner can create a new category)
- Send: `200 chai, 500 transport` or `bijli bill 1500 diya`.
- Reply: `🧾 Kharcha: … Sahi hai to ✅ Save dabaiye.` → `✅ Kharcha save ho gaya (2).`

### 3.6 Reports on demand (Owner: everything; Staff: sales + stock only)
- Send: `aaj ka hisaab` / `kal ka` / `is hafte ka` / `is mahine ka`.
- Reply starts `📊 Hisaab (29 Nov)`, then lines such as `🛒 Sale: ₹4,000 (2 sale)`, `💰 Paisa aaya: … (sale … + udhaar mein se mila …)`, `📈 Munafa: … (kharche ke baad …)`, stock value, purchases, low stock, entries left unsaved.

### 3.7 Ask anything + insights
- **Who:** Owner gets everything. Staff get only non-cost answers; no profit, cost, margin, stock value, expenses or other people's sales.
- Send any question, typed or voice: `Is mahine Shivam ne kitna kharida?`, `Sabse zyada profit kis item pe?`, `Pichle hafte kitna kharcha hua?`, `which item will run out first?`.
- **Safety design:** the AI only picks one of 16 fixed queries (plus period, customer, item or person). **Code computes every number, and the reply is fixed text**, so the AI never writes the answer.
- Example reply: `💰 Aaj:` / `Bikri ₹4,000 · Cost ₹2,000` / `Munafa ₹2,000 (50%)` / `Kharcha ₹400 · Asli munafa ₹1,600`
- Unsupported questions get `🙏 Yeh abhi nahi bata sakte.` + `Yeh pooch sakte hain: …`.
- `insights` / `sawaal` opens a WhatsApp list.
  - Owner: 9 questions + "✍️ Apna sawaal likhiye". The 9 are: munafa, top items, most profitable item, biggest dues, this vs last week, best lead source, what runs out soon (14-day sales rate), where expenses go, top customer.
  - Staff: 5 questions.
  - A tap answers at once, with no AI call.
- **Nudge:** after every 10th saved entry, at most once a day: `🎉 Aapne 10 entries save ki! Apne business ki insights dekhiye 👇` + 3 question buttons.

### 3.8 Customer khata / ledger (Owner only)
- Send: `Shivam bhaiya ka hisaab` / `Sharma ji ka khata`.
- Reply: `📒 Sharma ji ka khata` + every sale and payment with a running balance + `Kul bikri: … · Mila: … · Abhi baaki: …`.
- On the dashboard: click any customer name.

### 3.9 Lead source (Owner sets; picked up automatically if mentioned)
- `Shivam ka source IndiaMART` → `✅ Shivam ki 2 sale ka source: IndiaMART`.

### 3.10 Owner setup by chat (Owner only)
- `stock: bottle 200`, `cost: bottle 80`, `naya item: pen`, `naam: magic cup = magic mug`, `variant: bottle 200ml, 500ml`, `bottle 1 peti = 24`. Each is shown back for ✅ Save first.
- An unknown item in a sale offers [➕ Naya: pen] to owners.

### 3.11 Web dashboard (Owner only, read-only)
- **Top of page:** "Due today / Overdue" section, with the note "Payment mil gaya ho to update karein, warna maangein."
- **Cards:** sales, money collected, expenses, profit, net profit, dues, stock value (at cost), purchases.
- **Charts:** daily sales (30 days), top items, expenses by category, sales by lead source.
- **Tables:**
  - stock (with value and a total row);
  - recent sales ("Paid so far" and "Due now");
  - dues by customer, recent purchases;
  - top customers, profit by item (sales, cost, profit, margin %);
  - lead sources ("Not set" shown separately).
- **Other:** a customer ledger pop-up and a date-range picker. Mobile-friendly.

### 3.12 Website sign-up for new businesses (anyone; creates Owners)
- **Steps:**
  1. Business name, owner name, owner WhatsApp number, business type, city, optional items with cost.
  2. Plan (placeholder plans) and a **TEST "Pay" button** (no gateway; marked test in code).
  3. Team: "Sirf main" or add people. Everyone gets owner access.
  4. "Ab WhatsApp pe 'hi' bhejiye", with a wa.me button and QR code.
- **Checks:** valid Indian mobiles, no duplicates, a number can belong to only one business, max 20 sign-ups a day, hidden-field bot trap. Nothing is sent on WhatsApp.
- **First message of a signed-up person:**
  - `🙏 Namaste <name>! <business> ka WhatsApp hisaab assistant taiyaar hai.`
  - then the language choice;
  - then `✅ <business>: shuru karne ke liye bas aise bhejiye (likh kar ya bol kar): 🛒 Sale … 💰 Payment … 📊 Hisaab: "aaj ka hisaab" … Sab kuch dekhne ke liye: "help"`;
  - plus a gentle stock prompt.

### 3.13 Founder view (founder's own number only)
- WhatsApp `businesses` → each business with plan, status, people (how many have started) and last activity.
- WhatsApp `pilot report` → last 7 days per business: entries, active days, messages, AI calls, estimated AI cost, entries per day.
- `/admin.html` on the dashboard site: the same data in a table, with an entries-per-day bar strip.

### 3.14 Safety nets (everyone)
- **Unregistered number:** `Namaste 🙏 Yeh number registered nahi hai. Kripya owner se sampark karein.` / `This number is not registered. Please contact the owner.` (Nothing is stored.)
- **AI busy:** `AI abhi busy hai 🙏 1-2 minute baad message dobara bhejiye.`
- **AI limit:** `⚠️ AI ki limit ya credits abhi khatam hain, isliye yeh message padha nahi ja saka. Entry save NAHI hui 🙏 Thodi der baad dobara bhejiye.`
- **One message at a time per person**, so two quick messages can't create a mess.

---

## 4. Commands / keywords the bot understands

| Keyword | Who | What |
|---|---|---|
| `help` / `madad` | all | List of everything they can send, one example each (owner and staff lists differ) |
| `language` / `bhasha` | all | Choose Hinglish / English / Hindi |
| `dashboard` | owner | One-time dashboard login link |
| `aaj ka hisaab`, `kal ka hisaab`, `is hafte ka hisaab`, `is mahine ka hisaab` | owner (full), staff (sales + stock) | Report |
| `kaun kitna dena hai` / dues list | all | Dues by customer, oldest first |
| `kitne bottle bache` (stock questions) | all | Current stock |
| `<name> ka khata` / `<name> ka hisaab` | owner | Customer ledger |
| `<name> ka source <IndiaMART…>` | owner | Set lead source |
| `insights` / `sawaal` | all (staff: shorter list) | Suggested-questions list |
| any question in plain words | owner (staff: non-cost only) | Ask anything |
| `stock:`, `cost:`, `naya item:`, `naam:`, `variant:`, `<item> 1 peti = 24` | owner | Setup |
| `pichli save kar do` | all | Save an entry that was set aside |
| `1` / `haan` / `ok` etc. | all | Yes to the current question |
| `businesses`, `pilot report` | founder only | Founder view |

---

## 5. Scheduled messages

- **9:30 AM IST: dues reminder**, sent only if any dues are due today or overdue. Example: `⏰ Aaj ka baaki:` / `• Sharma ji: ₹500 (26 Nov ko dena tha, 3 din upar)` / `Payment mil gaya ho to update karein, warna maangein.`
- **9:00 PM IST: "aaj ka hisaab"**, the owner's full day report.
- **Who gets them:** owners only, in every active business. Staff and customers never get them; customers are never messaged at all.
- **WhatsApp's 24-hour rule:** the message is sent only if the owner wrote to the bot in the last 24 hours. Otherwise it is stored and delivered just before the bot's next reply to that owner.
- **No approved WhatsApp templates are used yet.** So an owner who hasn't written for over 24 hours gets these messages only on their next contact.

---

## 6. Roles and privacy rules

- People are identified by WhatsApp number. Unknown numbers get the "not registered" reply and nothing is stored.
- **Staff never see:**
  - cost prices, profit, margin or stock value;
  - expenses totals, other people's sales, customer ledgers;
  - the dashboard, or the loss warning (it goes to owners only).
  This is enforced in code.
- **Staff limits:**
  - They can delete or correct only their own sales from today.
  - They can't do setup or create expense categories.
  - Their stock bills don't change cost prices.
- **Separation between businesses:** business data is isolated (business_id, row-level security, one query helper with a test guarding it).
- **Audit:** every original message (text, voice transcript, image reference) is kept in `messages_log`.
- **Confirmation:** nothing is saved without the person's ✅ Save.

---

## 7. Languages

Hinglish (default), English and Hindi (Devanagari). Each person picks a reply language; input can be in any of the three, typed or spoken. The bot's own wording is kept gender-neutral and in simple spoken Hindi.

---

## 8. Partial / not built

**Built but partial**
- **Roles for signed-up businesses:** everyone is an owner (no per-person permissions yet).
- **Payment:** a TEST payment only; no real gateway.
- **WhatsApp number:** Meta's free test number, so 5 recipients maximum across all businesses.
- **Owner morning and nightly messages:** work only within the 24-hour window (no approved templates).
- **AI cost tracking:** `ai_usage` started counting tokens per business on 29 Nov. The ₹ figure in the founder view is only an estimate (tokens × placeholder prices). The real cost is the prepaid-credit spend in Google's billing, which the bot does not read yet.
- **The "accounts" role** (Lovely in the PRD): exists in the database; nobody has that role yet.
- **Sales channel** (owner_direct / staff_direct / walk_in): saved on every sale from the sender's setting. The dashboard service loads it, but no report or dashboard view shows it yet.

**In the PRD but NOT built**
- Per-item **warning and reorder levels** with one-time alerts to the owner and Dhruv. Today: a low-stock list in reports and a warning on the sale confirmation only.
- **Due reminders to the accounts person** 3 days before and on the due date. Today: the owner morning message instead.
- **Scheduled monthly report**, month-by-month comparison, "update consistency per person". Partly available as on-demand questions only.
- Nightly-report items **"who sent no updates today"** and sales **by channel**: not built. Unsaved/expired entries ARE listed.
- **History import** from a Google Sheet CSV.
- **Stage 10 cost tracking of WhatsApp messages.** Messages are logged, but no cost report exists.
- Customer phone numbers on sales: the column exists; not collected by the bot.
- GST, Tally, customer-facing messages: out of scope by design.

---

## 9. Build timeline (from git history; 44 commits, 27–29 Nov 2026)

- **27 Nov:**
  - Stage 1: Supabase + WhatsApp webhook echo.
  - Stage 2: users by phone number.
  - Stage 3.2: typed sales extracted by Gemini and confirmed.
  - Stage 3.3: buttons, edit, per-user reply language.
- **28 Nov (night):**
  - Stage 3.4: voice notes + spoken numbers + AI-limit safety.
  - Stage 3.5: sales from photos.
- **28 Nov:**
  - Multi-business isolation went live (backup + tested restore first).
  - Payment rules; "forgot to Save" handling; Stage 4 went live (saving sales, variants, stock, dues, setup, corrections).
  - Intent understanding (delete/correct in plain words, stronger-model retry with a cap).
  - Stock by bill photo; payments + dues; expenses.
  - WhatsApp reports; the owner web dashboard on Netlify.
  - Team registered; test data cleaned.
- **29 Nov:**
  - Corrections apply to the waiting entry.
  - Customer ledger, current dues, due dates, owner reminders (pg_cron), lead source, help.
  - Fix so similar-named customers are never merged.
  - Ask anything + insights + nudge; Indian units and packs; "Update" wording.
  - Website sign-up, welcome, founder view.

**Hardest problems solved**
- **The AI inventing or mis-placing numbers.** "5 ki" was read as 5,000, and a "poora" + amount mix-up happened. Fix: code keeps only numbers the person actually said, reads spoken Hindi numbers itself, and asks about every unused number. The answer to a question is never assumed.
- **Voice self-corrections** ("tees hazaar galti se bol diya…") and odd rates (₹466.67): fixed by code rules and by asking instead of guessing.
- **Understanding intent without phrase lists:**
  - The cheap model is used for everything.
  - Code (not the AI) decides when the answer is unclear and retries once with a stronger model, capped at 20 a day.
  - Misunderstood messages are logged.
  - Result: 442/450 on a 450-sentence test set at first, then near-perfect per intent after tuning (see section 10).
- **Two customers merged:** "Shivam" and "Shivam bhaiya" shared one name key, so a payment went to the wrong person's dues. Fix: separate keys guaranteed, "Kaunse Shivam?" whenever more than one fits, data repaired after a backup.
- **Corrections hijacked:** a correction to a waiting entry was sent to the saved-sale search. Fixed with routing rules and tests that use the founder's exact messages.
- **Safe live changes:** every database change was preceded by a full backup plus an automated restore test into a throwaway Postgres. Multi-business was switched over in 3 reversible steps.
- **Ask anything without hallucination:** the AI maps a question to a fixed query only; code computes the numbers and fixed text phrases them.

---

## 10. Testing so far

- **Automated tests:**
  - **Quick tests:** 66, with no AI: message rendering in 3 languages, numbers, dates, payment rules, tenant isolation, dashboard, reminders, insights, units/packs, sign-up.
  - **Database function tests:** 16, on an in-memory Postgres built from the real migrations.
  - **Scenario suite with the real Gemini AI:** 314/314 checks passed at the last deploy (131 scenarios, many using the founder's exact messages from phone tests).
  - **Intent suite:** 450 sentences, 50 per intent, run only on request. First run 442/450. After tuning: expense 50/50, stock 49/50, sale + delete + correct 149/150. The remaining misses are genuinely ambiguous sentences.
- **Phone tests:** many rounds by the founder, recorded in PROGRESS.md. All passed after fixes: voice, photos, payments, multi-business, Stage 4, dashboard, ledger, reminders, the two-Shivams fix, insights, units.
- **Live data now (read-only check, 29 Nov):**
  - Test data was cleared on 29 Nov, before go-live. Now: 1 business, 3 users, 6 items / 6 variants, **0 sales, 0 payments, 0 dues, 0 expenses, 0 purchases, 0 pending entries**.
  - Stock: 4,200 units in total (opening stock set; 6 stock movements).
  - `messages_log`: 806 messages (386 in, 420 out) between 27 and 29 Nov.
  - `misunderstood_messages`: 0. Stronger-model calls (`ai_calls`): 3.
- **Just before the clear:** 20 sales, 10 dues, 2 payments, 1 expense, 28 stock movements, 207 pending entries (all test data from phone tests).

---

## 11. Costs

- **AI: real cost source.** The live bot uses the Gemini **paid tier (Tier 1), paid with prepaid credits**. The real AI cost is the **prepaid-credit spend** shown in Google's billing (AI Studio / Cloud billing). The bot does not read that figure; how much has been spent so far is **UNCLEAR** from the code and database (check the billing page).
- **What the bot itself records:** every AI call logs its token usage in the function logs. Per-business counting of calls and tokens in the `ai_usage` table started on 29 Nov (0 rows at the time of writing).
- **The ₹ figure in the founder view (WhatsApp "pilot report" and the admin page) is only an estimate:** tokens × placeholder prices in `founder.ts` (US$0.10 / US$0.40 per million input/output tokens, ₹85 per US$), not checked against Google's price list. Use the prepaid-credit spend for real numbers.
- **Stronger model:** capped at 20 calls per business per day; 3 used so far.
- **WhatsApp:** test number (free). Every message in and out is logged (806 so far). No cost report exists yet. Real costs depend on Meta's conversation pricing once a real number is used: **UNCLEAR**.

---

## 12. GitHub / Vercel

- **GitHub:** no. The git repository is local only (no remote configured).
- **Vercel:** nothing is deployed on Vercel; there's no Vercel config in the project.
- **Live URLs:**
  - Dashboard (Netlify): https://printguru-dashboard-f5633d.netlify.app (owner login via the bot)
  - Sign-up (Netlify): https://hisaab-signup-58d538.netlify.app
  - Backend: Supabase Edge Functions (no public website)

---

## 13. For marketing

**Best demo moments**
1. **A voice note in Hinglish:** "Sharma ji ko ek darjan mug diye 1800 ke, 1000 jama, baaki udhaar". The bot shows "12 White Mug @ ₹150 … ₹800 baaki" with a due date, and a tap on ✅ Save updates stock and dues.
2. **A photo of a handwritten register page or supplier bill:** it becomes entries, shown back for Save.
3. **"Shivam ne 500 de diye":** the bot asks "Kaunse Shivam?", showing each one with what they owe. It never mixes up customers.
4. **Ask anything:** "Sabse zyada profit kis item pe?" or "Is mahine Shivam ne kitna kharida?" by voice gets an instant exact answer. Then `insights` shows the tap-to-answer list.
5. **"Sharma ji ka khata":** the full ledger with a running balance on WhatsApp, and the same view on the dashboard with one click.
6. **Staff vs owner:** Dhruv asks for profit and gets "sirf owner"; the owner asks and gets the numbers.
7. **The 9 PM "aaj ka hisaab" and the 9:30 AM dues reminder** on WhatsApp, plus the dashboard on a phone.
8. **Sign-up in 2 minutes:** website, then "hi" on WhatsApp, then the welcome in their business's name.

**What's different (from the code; check competitors yourself)**
- **No app, no typing forms:** works in WhatsApp by voice, photo or text, in Hindi, Hinglish or English, including Indian quantity words (darjan, jodi, peti).
- **Never saves without the person's confirmation, never guesses numbers:** it asks instead. All numbers come from code, not AI.
- **Owner-only privacy:** staff never see cost, profit or margin. The PRD notes that owners of apps like Vyapar and myBillBook complain about coarse staff roles.
- **Each sale is recorded once, by the person who made it:** no re-entry by an accounts person.
- **Customer khata, dues with due dates, and lead-source tracking** (IndiaMART, JustDial, BNI…) built into WhatsApp.
- **Positioning (from the PRD):** a management layer next to Tally/CA, not GST accounting.
