-- =====================================================================
-- Print Guru bot: initial database schema (Build Stage 1)
-- Creates every table the bot will need across all stages.
-- Money is stored as numeric(12,2) rupees. Dates are IST calendar dates.
-- =====================================================================

-- Helper: today's date in India time (used as a default for "date" columns)
create or replace function public.ist_today() returns date
language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- ---------- Team members (identified by WhatsApp number) ----------
create table public.users (
  id         bigint generated always as identity primary key,
  name       text not null,
  phone      text not null unique,          -- digits only with country code, e.g. 919876543210 (WhatsApp format)
  role       text not null check (role in ('owner', 'sales_stock', 'accounts')),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Products ----------
create table public.items (
  id                 bigint generated always as identity primary key,
  name               text not null unique,
  category           text,
  unit               text not null default 'pcs',
  cost_price         numeric(12,2),          -- owner-only information
  default_sell_price numeric(12,2),
  stock_qty          integer not null default 0,
  warning_level      integer,
  reorder_level      integer,
  warning_alert_sent boolean not null default false,
  reorder_alert_sent boolean not null default false,
  created_at         timestamptz not null default now()
);

-- ---------- Sales ----------
create table public.sales (
  id                 bigint generated always as identity primary key,
  date               date not null default public.ist_today(),
  item_id            bigint references public.items(id),
  quantity           integer not null check (quantity > 0),
  unit_price         numeric(12,2) not null,
  total              numeric(12,2) not null,
  amount_paid        numeric(12,2) not null default 0,
  balance_due        numeric(12,2) not null default 0,
  due_date           date,
  customer_name      text,
  customer_phone     text,
  sold_by_user_id    bigint references public.users(id),
  channel            text check (channel in ('owner_direct', 'dhruv_direct', 'walk_in')),
  cost_price_at_sale numeric(12,2),           -- snapshot of item cost at time of sale (for profit)
  notes              text,
  source             text not null default 'whatsapp' check (source in ('whatsapp', 'import')),
  source_message_id  text,                     -- WhatsApp message id the entry came from
  created_at         timestamptz not null default now()
);
create index sales_date_idx on public.sales(date);
create index sales_item_idx on public.sales(item_id);

-- ---------- Every change to stock (received, sold, manual correction) ----------
create table public.stock_movements (
  id                bigint generated always as identity primary key,
  date              date not null default public.ist_today(),
  item_id           bigint not null references public.items(id),
  change_qty        integer not null,          -- positive = in, negative = out
  type              text not null check (type in ('received', 'sold', 'correction')),
  user_id           bigint references public.users(id),
  sale_id           bigint references public.sales(id),
  source_message_id text,
  created_at        timestamptz not null default now()
);
create index stock_movements_item_idx on public.stock_movements(item_id);

-- ---------- Money customers still owe (dues) ----------
create table public.receivables (
  id              bigint generated always as identity primary key,
  sale_id         bigint references public.sales(id),   -- null for old dues entered manually
  customer_name   text not null,
  customer_phone  text,
  amount          numeric(12,2) not null,
  amount_received numeric(12,2) not null default 0,
  due_date        date,
  status          text not null default 'pending' check (status in ('pending', 'partial', 'paid')),
  created_by      bigint references public.users(id),
  created_at      timestamptz not null default now()
);
create index receivables_status_idx on public.receivables(status, due_date);

-- ---------- Payments received against dues ----------
create table public.payments (
  id                  bigint generated always as identity primary key,
  receivable_id       bigint references public.receivables(id),
  amount              numeric(12,2) not null check (amount > 0),
  date                date not null default public.ist_today(),
  received_by_user_id bigint references public.users(id),
  source_message_id   text,
  created_at          timestamptz not null default now()
);

-- ---------- Expense categories (owner can add/rename later by chat) ----------
create table public.expense_categories (
  name text primary key
);
insert into public.expense_categories (name) values
  ('raw_material'), ('courier_transport'), ('rent'), ('salary'),
  ('electricity'), ('marketing'), ('other');

-- ---------- Expenses ----------
create table public.expenses (
  id                bigint generated always as identity primary key,
  date              date not null default public.ist_today(),
  amount            numeric(12,2) not null check (amount > 0),
  category          text not null default 'other' references public.expense_categories(name) on update cascade,
  paid_by_user_id   bigint references public.users(id),
  notes             text,
  source_message_id text,
  created_at        timestamptz not null default now()
);
create index expenses_date_idx on public.expenses(date);

-- ---------- Entries extracted by AI, waiting for "1" (save) or "2" (edit) ----------
create table public.pending_entries (
  id             bigint generated always as identity primary key,
  user_id        bigint not null references public.users(id),
  entry_type     text not null,
  extracted_json jsonb not null,
  status         text not null default 'awaiting' check (status in ('awaiting', 'confirmed', 'edited', 'expired')),
  created_at     timestamptz not null default now()
);
create index pending_entries_user_status_idx on public.pending_entries(user_id, status);

-- ---------- Every message in and out, kept for audit ----------
create table public.messages_log (
  id            bigint generated always as identity primary key,
  user_id       bigint references public.users(id),  -- null until the sender is matched to a user
  from_phone    text,                                 -- the other party's WhatsApp number
  direction     text not null check (direction in ('in', 'out')),
  wa_message_id text unique,                          -- unique => duplicate deliveries from Meta are ignored
  type          text not null,                        -- text | audio | image | other
  body          text,
  media_url     text,                                 -- for audio/image: WhatsApp media id/reference
  raw           jsonb,                                -- full original payload from Meta
  created_at    timestamptz not null default now()
);
create index messages_log_user_idx on public.messages_log(user_id, created_at);

-- ---------- Alerts already sent (so each alert goes out only once) ----------
create table public.alerts_log (
  id      bigint generated always as identity primary key,
  type    text not null,
  user_id bigint references public.users(id),
  ref_id  bigint,
  sent_at timestamptz not null default now()
);

-- ---------- Security: lock every table ----------
-- Row Level Security ON with no policies means the public (anon) key can read/write NOTHING.
-- Only our Edge Function, which uses the private service-role key, can access the data.
alter table public.users              enable row level security;
alter table public.items              enable row level security;
alter table public.sales              enable row level security;
alter table public.stock_movements    enable row level security;
alter table public.receivables        enable row level security;
alter table public.payments           enable row level security;
alter table public.expense_categories enable row level security;
alter table public.expenses           enable row level security;
alter table public.pending_entries    enable row level security;
alter table public.messages_log       enable row level security;
alter table public.alerts_log         enable row level security;
