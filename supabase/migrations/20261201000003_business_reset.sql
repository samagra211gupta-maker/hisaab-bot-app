-- 2026-12-01 Owner "RESET EVERYTHING" (start from scratch), from WhatsApp or the dashboard.
--
-- reset_business(business, user, reason), ONE transaction:
--   1. refuses the Demo Shop (it has its own nightly reset) and anyone who is not an active OWNER of
--      that business
--   2. saves a full backup of the business's data in business_backups (kept 30 days; the row itself,
--      who + when + counts, is kept as the log)
--   3. deletes ONLY that business's sales, payments, dues, expenses, supplier bills, stock movements,
--      items + variants, waiting entries, reminders / report history
--   Kept: the business, its people (numbers, roles, language), expense categories, the message log
--   (audit) and AI usage.
-- restore_business_backup(backup id): puts a backup back (only into an empty business), same ids.
begin;

alter table public.users add column if not exists reset_ask timestamptz;  -- "RESET <name>" awaited until

create table if not exists public.business_backups (
  id          bigint generated always as identity primary key,
  business_id bigint not null references public.businesses(id),
  created_by  bigint,
  reason      text not null,
  counts      jsonb not null default '{}'::jsonb,
  data        jsonb,                                   -- emptied after 30 days (the log row stays)
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '30 days',
  restored_at timestamptz
);
alter table public.business_backups enable row level security;
revoke all on public.business_backups from anon, authenticated;

create or replace function public.reset_business(p_business_id bigint, p_user_id bigint, p_reason text)
returns jsonb language plpgsql as $$
declare
  tbls text[] := array['payments','stock_movements','receivables','purchase_items','purchases','sales',
                       'expenses','pending_entries','alerts_log','variants','items'];
  t text; rows jsonb; v_data jsonb := '{}'::jsonb; v_counts jsonb := '{}'::jsonb; v_backup bigint;
begin
  if p_business_id is null or exists (select 1 from public.businesses where id = p_business_id and is_demo) then
    raise exception 'reset_business: the Demo Shop resets itself every night';
  end if;
  if not exists (select 1 from public.users where id = p_user_id and business_id = p_business_id and role = 'owner' and active) then
    raise exception 'reset_business: only an active owner of this business can reset it';
  end if;

  foreach t in array tbls loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id), ''[]''::jsonb) from public.%I x where x.business_id = $1', t)
      into rows using p_business_id;
    v_data := v_data || jsonb_build_object(t, rows);
    v_counts := v_counts || jsonb_build_object(t, jsonb_array_length(rows));
  end loop;
  insert into public.business_backups (business_id, created_by, reason, counts, data)
  values (p_business_id, p_user_id, coalesce(p_reason, 'reset'), v_counts, v_data)
  returning id into v_backup;

  foreach t in array tbls loop
    execute format('delete from public.%I where business_id = $1', t) using p_business_id;
  end loop;
  update public.users set held_message = null, pack_ask = null, reset_ask = null where business_id = p_business_id;
  return jsonb_build_object('backup_id', v_backup, 'counts', v_counts);
end $$;

create or replace function public.restore_business_backup(p_backup_id bigint)
returns jsonb language plpgsql as $$
declare
  b public.business_backups;
  -- parents first
  tbls text[] := array['items','variants','purchases','purchase_items','sales','receivables','payments',
                       'stock_movements','expenses','pending_entries','alerts_log'];
  t text;
begin
  select * into b from public.business_backups where id = p_backup_id for update;
  if b.id is null or b.data is null then raise exception 'restore: backup % not found or expired', p_backup_id; end if;
  if b.restored_at is not null then raise exception 'restore: backup % was already restored', p_backup_id; end if;
  if exists (select 1 from public.items where business_id = b.business_id)
     or exists (select 1 from public.sales where business_id = b.business_id) then
    raise exception 'restore: business % already has items or sales again; restore only into an empty business', b.business_id;
  end if;
  foreach t in array tbls loop
    execute format('insert into public.%I overriding system value select * from jsonb_populate_recordset(null::public.%I, $1)', t, t)
      using coalesce(b.data -> t, '[]'::jsonb);
  end loop;
  update public.business_backups set restored_at = now() where id = p_backup_id;
  return b.counts;
end $$;

revoke execute on function public.reset_business(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.reset_business(bigint, bigint, text) to service_role;
revoke execute on function public.restore_business_backup(bigint) from public, anon, authenticated;
grant execute on function public.restore_business_backup(bigint) to service_role;

commit;
