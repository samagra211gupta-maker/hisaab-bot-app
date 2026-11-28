-- =====================================================================
-- Understanding messages: stronger-model calls (with a daily cap) and the
-- log of messages still not understood.
--
-- ai_calls: one row per STRONGER-model call (the cheap model is the default and
--   is not logged here). The code asks claim_strong_call() first; it refuses once
--   the business has used its daily cap (India date). For the owner's daily report.
-- misunderstood_messages: what the bot still couldn't understand after the retry.
--   The founder asks Claude to "fix the misunderstood messages": read, fix, test.
-- =====================================================================

begin;

create table public.ai_calls (
  id          bigint generated always as identity primary key,
  business_id bigint not null references public.businesses(id),
  user_id     bigint,
  ist_date    date not null default public.ist_today(),
  model       text not null,
  purpose     text not null,          -- why the stronger model was used (e.g. "unclear", "invalid", "safety")
  message_id  text,                   -- the WhatsApp message it was for
  outcome     text,                   -- "understood" | "still_unclear" | "error"
  created_at  timestamptz not null default now(),
  foreign key (business_id, user_id) references public.users(business_id, id)
);
create index ai_calls_business_day_idx on public.ai_calls(business_id, ist_date);
alter table public.ai_calls enable row level security;
create policy ai_calls_own_business on public.ai_calls for all to authenticated
  using (business_id = public.jwt_business_id()) with check (business_id = public.jwt_business_id());

create table public.misunderstood_messages (
  id            bigint generated always as identity primary key,
  business_id   bigint not null references public.businesses(id),
  user_id       bigint,
  message_id    text,
  kind          text,                 -- text | audio | image
  text          text,                 -- the text / transcript / photo text
  cheap_result  jsonb,                -- what the cheap model said
  strong_result jsonb,                -- what the stronger model said (null if not tried / cap reached)
  reason        text,                 -- "unclear" | "cap_reached" | ...
  fixed_at      timestamptz,          -- set when the bot was fixed for it
  created_at    timestamptz not null default now(),
  foreign key (business_id, user_id) references public.users(business_id, id)
);
create index misunderstood_open_idx on public.misunderstood_messages(business_id, created_at) where fixed_at is null;
alter table public.misunderstood_messages enable row level security;
create policy misunderstood_own_business on public.misunderstood_messages for all to authenticated
  using (business_id = public.jwt_business_id()) with check (business_id = public.jwt_business_id());

-- Claim ONE stronger-model call for today. Returns the new ai_calls id, or null when the
-- business has already used p_limit calls today (India date). A lock per business makes
-- two messages at the same moment unable to go past the cap.
create or replace function public.claim_strong_call(p_business_id bigint, p_user_id bigint, p_model text,
                                                    p_purpose text, p_message_id text, p_limit integer)
returns bigint language plpgsql as $$
declare
  v_used integer;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('strong_call'), p_business_id::integer);
  select count(*) into v_used from public.ai_calls where business_id = p_business_id and ist_date = public.ist_today();
  if v_used >= p_limit then return null; end if;
  insert into public.ai_calls (business_id, user_id, model, purpose, message_id)
  values (p_business_id, p_user_id, p_model, p_purpose, p_message_id) returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.claim_strong_call(bigint, bigint, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.claim_strong_call(bigint, bigint, text, text, text, integer) to service_role;

commit;
