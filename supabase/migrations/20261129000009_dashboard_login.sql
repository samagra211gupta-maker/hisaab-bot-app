-- =====================================================================
-- Step 5: owner web dashboard login (no passwords, no accounts).
-- The owner sends "dashboard" to the bot; the bot stores a ONE-TIME login token
-- (only its SHA-256 hash, valid 15 minutes) and replies with a link. Opening the link
-- swaps the token for a session (hash stored, valid 7 days). Every data request checks
-- the session AND that the user is still an active owner. Nothing here is readable with
-- the public key (RLS on, no policies for anon/authenticated, no grants).
-- =====================================================================

begin;

create table public.dashboard_tokens (
  id          bigint generated always as identity primary key,
  business_id bigint not null references public.businesses(id),
  user_id     bigint not null,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now(),
  foreign key (business_id, user_id) references public.users(business_id, id)
);
create table public.dashboard_sessions (
  id           bigint generated always as identity primary key,
  business_id  bigint not null references public.businesses(id),
  user_id      bigint not null,
  session_hash text not null unique,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now(),
  foreign key (business_id, user_id) references public.users(business_id, id)
);
alter table public.dashboard_tokens enable row level security;
alter table public.dashboard_sessions enable row level security;
revoke all on public.dashboard_tokens, public.dashboard_sessions from anon, authenticated;

commit;
