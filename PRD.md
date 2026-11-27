# PRD v1: WhatsApp AI Operations Assistant (Pilot: Print Guru)

Date: 25 Nov 2026
Owner: Samagra Gupta

---

## 1. Overview

A WhatsApp-based AI assistant for small trading business teams. Each team member sends sales, stock and expense updates to a business WhatsApp bot by voice note, photo or text. The AI turns each message into a structured entry, confirms it in Hindi/Hinglish, and saves it. The owner gets automatic WhatsApp reports and alerts, plus product-wise and month-wise sales and profit reports.

**Pilot business:** Print Guru (customizable item printing: white mugs, magic mugs, bottles, keychains, thermos). Trading model: one item sold = one unit out of stock.

**Positioning:** a management layer that sits alongside the official books (Tally/CA). It is not GST accounting.

## 2. Problem (from discovery)

- Sales come from three channels (father's direct contacts, Dhruv's direct contacts, walk-ins handled by Lovely). Father and Dhruv send their sales and expenses to Lovely's personal WhatsApp, and she re-enters them. Every such sale is recorded twice and depends on one person.
- Stock and reorder decisions sit with father and Dhruv, from memory.
- Owners see only total sales. They cannot see how many of each product sold per month, at what price, or what profit each product made.
- Part-paid bulk orders create dues that are tracked manually.
- Existing apps (Vyapar, myBillBook) have coarse staff roles; owners complain that staff see everything.

## 3. Goals

1. Each sale and expense is recorded once, by the person who made it.
2. Stock updates automatically on every sale, with alerts before it runs out.
3. No part-paid due is forgotten.
4. Owners can see product-wise and month-wise sales and profit.
5. Owners get one daily view without calling anyone.

**Non-goals (v1):** GST invoicing, replacing Tally, staff task assignment, customer-facing messages, job work, production tracking, payroll.

## 4. Users and roles

| Role | Who (pilot) | Can send | Receives |
|---|---|---|---|
| Owner (admin) | Father (+ Samagra as admin) | Sales, stock in, expenses, setup changes | Nightly and morning reports, low-stock and reorder alerts, overdue list, monthly report |
| Sales + stock | Dhruv | Sales, stock in, expenses | Low-stock and reorder alerts, confirmations |
| Accounts | Lovely | Walk-in sales, payments received, expenses, customer details | Due reminders, confirmations |

Role rules:
- Each user is identified by their WhatsApp number.
- Non-owner users see only their own entries and the alerts meant for their role. They never see reports, profit or cost prices.
- Only the owner can change setup (items, prices, thresholds, users).

## 5. Scope and features

### F1. Message intake (voice, photo, text)
- Bot accepts WhatsApp voice notes, images (register page, bill) and text, in Hindi, English or Hinglish.
- AI identifies the entry type: sale, stock received, expense, payment received.
- One message can contain more than one entry (e.g. a register photo with five sales).

Acceptance criteria
- Voice note "25 white mug Sharma ji ko, 5000, 2000 mila, baaki 30 tarikh" becomes one sale entry with all fields filled.
- If a required field is missing (e.g. item or amount), the bot asks for it instead of guessing.
- The original audio/image/text is stored with every entry for checking.

### F2. Confirmation before saving
- Every extracted entry is shown back to the sender in simple Hindi/Hinglish.
- Sender replies 1 to save, 2 to edit (or types the correction).
- Nothing is saved without confirmation.

Acceptance criteria
- Confirmation shows item, quantity, amount, paid, due, due date, customer.
- An edit can be made by voice or text ("quantity 20 hai").
- Unconfirmed entries expire after 24 hours and appear in the owner's nightly report as "pending confirmation".

### F3. Sales tracking
Fields: date, item, category, quantity, selling price per unit, total, amount paid, balance due, due date, customer name, customer phone (optional), sold by (auto from sender), channel (owner direct / Dhruv direct / walk-in), notes.

Acceptance criteria
- "Sold by" is set automatically from the sender's number.
- Lovely can log a sale on behalf of a walk-in customer; channel = walk-in.
- If paid < total, a receivable is created automatically (F5).
- If paid = total, no receivable is created.

### F4. Stock tracking
- Item master (set up by owner): item name, category, unit, cost price per unit, default selling price (optional), warning level, reorder level.
- Stock in: "200 white mug aaye" adds 200.
- Stock out: every confirmed sale deducts its quantity automatically.
- Manual correction: owner can send a stock count ("white mug 480 hai") to reset.

Acceptance criteria
- Stock never goes negative without a warning to the owner.
- When an item crosses the warning level, the owner and Dhruv get a WhatsApp alert once.
- When it crosses the reorder level, they get a "reorder now" alert.

### F5. Dues (receivables)
- Created automatically from part-paid sales, or manually for old dues.
- Payment received: "Sharma ji 3000 aa gaya" reduces the balance and closes it when zero.

Acceptance criteria
- Lovely gets a reminder 3 days before the due date and on the due date.
- Overdue dues appear in the owner's nightly report until paid.
- Partial payments are supported.

### F6. Expenses
- "500 courier", "2000 ink liya" becomes an expense: date, amount, category, paid by (auto), notes.
- Categories (owner configurable): raw material, courier/transport, rent, salary, electricity, marketing, other.

Acceptance criteria
- If the category is unclear, the bot asks or files it under "other".

### F7. Simple profit and loss
- Gross profit per sale = (selling price − cost price) × quantity.
- Net profit for a period = total gross profit − total expenses.

Acceptance criteria
- Owner can ask the bot "is mahine ka profit?" and get the month's sales, cost of goods sold, expenses and net profit.
- Uses the cost price stored on the item at the time of the sale.

### F8. Reports (owner only)
- Nightly summary (9 pm): today's sales total and by channel, cash received, new dues, overdue dues, expenses, low-stock items, who sent no updates today, entries pending confirmation.
- Morning message (9 am): stock position for all items, dues due today.
- On demand by chat: "white mug is mahine kitne bike?", "kis product mein sabse zyada profit?", "Dhruv ki sales is mahine?"
- Monthly report: sales and profit by product and category, month-wise comparison, sales by channel/person, expenses by category, net profit, update consistency per person.

### F9. Setup (owner only)
- Add/edit items, prices, thresholds and users by chat ("naya item: steel bottle, cost 120, warning 30, reorder 15").

## 6. Out of scope (v1)

- v2: staff task assignment and reminders; customer details for follow-ups; owner web dashboard; expense photo bills.
- Later: multi-business onboarding, GST/Tally export, production/job work, customer-facing reminders, festival offers.

## 7. Non-functional requirements

- Language: Hindi, English, Hinglish in and out.
- Accuracy: confirmation before save; original input stored; owner can correct any entry.
- Privacy: role-based visibility; cost prices and profit visible only to the owner.
- Reliability: messages are not lost if processing fails; the sender is told to resend.
- Cost: per-message AI and WhatsApp costs tracked from day one.
- Data safety: real customer names and amounts; access only via registered numbers; no public links.

## 8. Starting stock (from decisions log)

White mugs 500 to 600, magic mugs 50, bottles 200, keychains 600 to 700, thermos 100 to 200. Cost prices, selling prices and warning/reorder levels to be filled during setup.
