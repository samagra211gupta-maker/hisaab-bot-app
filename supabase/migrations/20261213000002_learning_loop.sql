-- 2026-12-13 Learning loop (additive: new tables only, nothing existing changes).
--
-- learning_signals: one row each time the bot needed help, per business:
--   edit (✏️ Badlo), cancel (❌ / "cancel"), correction ("galti ho gayi", a fix to a saved sale),
--   unknown_line (a bill line the bot couldn't sort), total_mismatch (bill lines ≠ bill total),
--   ai_retry (the cheap AI didn't understand; the stronger one was tried).
--   original = the message as sent (text, or what was read from the photo / voice note);
--   reading = what the bot understood; the FINAL saved version is the pending entry it belongs to
--   (pending_entries.extracted_json once confirmed).
-- bill_line_memory: what the OWNER taught the bot about a bill line, per business
--   ("hamali" = kharcha, "packing" = item...). Used next time instead of asking again.
-- learning_reports: the nightly summary of the day's signals (cheap AI groups them, suggests fixes).
--   Suggestions only: nothing ever changes code or data by itself.
begin;

create table if not exists public.learning_signals (
  id               bigint generated always as identity primary key,
  business_id      bigint not null references public.businesses(id),
  user_id          bigint,
  kind             text not null check (kind in ('edit', 'cancel', 'correction', 'unknown_line', 'total_mismatch', 'ai_retry')),
  entry_type       text,              -- sale / purchase / expense / payment
  message_id       text,
  original         text,
  reading          jsonb,
  pending_entry_id bigint,
  details          jsonb,
  created_at       timestamptz not null default now()
);
create index if not exists learning_signals_business_day_idx on public.learning_signals(business_id, created_at);
create index if not exists learning_signals_pending_idx on public.learning_signals(business_id, pending_entry_id) where pending_entry_id is not null;

create table if not exists public.bill_line_memory (
  business_id bigint not null references public.businesses(id),
  words       text not null,          -- the line's words, normalised (lower case, single spaces)
  kind        text not null check (kind in ('item', 'charge', 'tax', 'discount', 'round_off', 'ignore')),
  item_id     bigint,                 -- kind = item: which item, if the owner picked one
  category    text,                   -- kind = charge: which expense category
  taught_by   bigint,
  updated_at  timestamptz not null default now(),
  primary key (business_id, words)
);

create table if not exists public.learning_reports (
  id          bigint generated always as identity primary key,
  day         date not null,
  report      jsonb not null,         -- [{business_id, business, category, count, examples[], suggested_fix}]
  model       text,
  created_at  timestamptz not null default now(),
  unique (day)
);

alter table public.learning_signals enable row level security;
alter table public.bill_line_memory enable row level security;
alter table public.learning_reports enable row level security;
revoke all on public.learning_signals from anon, authenticated;
revoke all on public.bill_line_memory from anon, authenticated;
revoke all on public.learning_reports from anon, authenticated;

commit;
