-- =====================================================================
-- Sign-up for new businesses (ADDITIVE: nothing existing changes).
--
-- businesses: type, city, plan + payment state (a TEST payment for now), created_via.
-- users.welcome_pending: a signed-up person gets a welcome + quick start on THEIR first message.
-- users.is_founder: the founder's number sees "businesses" / "pilot report" / the admin page.
-- ai_usage: AI calls + tokens per business per day (founder view: estimated cost).
-- create_business(): ONE transaction: business, people (all owners for now), default expense
--   categories, items (each with its "General" variant + cost). A phone number can belong to
--   only one business (users.phone is unique). At most 20 sign-ups a day (basic safety).
-- =====================================================================
begin;

alter table public.businesses
  add column business_type text,
  add column city text,
  add column plan text,
  add column status text not null default 'active' check (status in ('active', 'pending_payment', 'paused', 'cancelled')),
  add column paid_at timestamptz,
  add column plan_started_at date,
  add column payment_ref text,
  add column created_via text not null default 'manual' check (created_via in ('manual', 'signup'));

alter table public.users
  add column welcome_pending boolean not null default false,
  add column is_founder boolean not null default false;

create table public.ai_usage (
  business_id   bigint not null references public.businesses(id),
  day           date not null,
  model         text not null,
  calls         integer not null default 0,
  input_tokens  bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (business_id, day, model)
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;
create policy business_isolation on public.ai_usage for all to authenticated
  using (business_id = public.jwt_business_id()) with check (business_id = public.jwt_business_id());

create or replace function public.log_ai_usage(p_business_id bigint, p_model text, p_input bigint, p_output bigint)
returns void language sql as $$
  insert into public.ai_usage (business_id, day, model, calls, input_tokens, output_tokens)
  values (p_business_id, public.ist_today(), p_model, 1, coalesce(p_input, 0), coalesce(p_output, 0))
  on conflict (business_id, day, model) do update
    set calls = ai_usage.calls + 1,
        input_tokens = ai_usage.input_tokens + excluded.input_tokens,
        output_tokens = ai_usage.output_tokens + excluded.output_tokens;
$$;

-- p: {name, description, business_type, city, plan, payment_ref,
--     people: [{name, phone}], items: [{name, category, cost}]}
create or replace function public.create_business(p jsonb)
returns jsonb language plpgsql as $$
declare
  v_id bigint;
  v_item bigint;
  x jsonb;
  v_taken text;
begin
  if (select count(*) from public.businesses where created_via = 'signup' and created_at > now() - interval '1 day') >= 20 then
    raise exception 'signup_cap';
  end if;
  select u.phone into v_taken from public.users u
   where u.phone in (select x2->>'phone' from jsonb_array_elements(p->'people') x2) limit 1;
  if v_taken is not null then raise exception 'phone_taken:%', v_taken; end if;

  insert into public.businesses (name, short_description, business_type, city, plan, status, paid_at, plan_started_at, payment_ref, created_via)
  values (p->>'name', nullif(p->>'description', ''), nullif(p->>'business_type', ''), nullif(p->>'city', ''), p->>'plan',
          'active', now(), public.ist_today(), p->>'payment_ref', 'signup')
  returning id into v_id;

  for x in select * from jsonb_array_elements(p->'people') loop
    insert into public.users (business_id, name, phone, role, default_channel, language_chosen, welcome_pending)
    values (v_id, x->>'name', x->>'phone', 'owner', 'owner_direct', false, true);
  end loop;

  insert into public.expense_categories (business_id, name)
  select v_id, c from unnest(array['raw_material', 'courier_transport', 'rent', 'salary', 'electricity', 'marketing', 'other']) c;

  for x in select * from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) loop
    insert into public.items (business_id, name, category) values (v_id, x->>'name', nullif(x->>'category', ''))
    returning id into v_item;
    insert into public.variants (business_id, item_id, name, is_general, cost_price, stock_qty, active)
    values (v_id, v_item, 'General', true, (x->>'cost')::numeric, 0, true);
  end loop;

  return jsonb_build_object('business_id', v_id, 'people', jsonb_array_length(p->'people'),
                            'items', jsonb_array_length(coalesce(p->'items', '[]'::jsonb)));
end $$;

revoke execute on function public.create_business(jsonb) from public, anon, authenticated;
grant execute on function public.create_business(jsonb) to service_role;
revoke execute on function public.log_ai_usage(bigint, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.log_ai_usage(bigint, text, bigint, bigint) to service_role;

commit;
