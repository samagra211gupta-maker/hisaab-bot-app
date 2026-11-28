-- =====================================================================
-- UNDO of the multi-business migration (20261129000001 + the later
-- drop-defaults step). Puts the database back to exactly the structure
-- before, KEEPING all data. Run only with the founder's OK, and redeploy
-- the old code (git main) right after.
-- Refuses to run if a second business already has data (it would be mixed in).
-- Tested in scripts/restore_test.ts (structure afterwards = live today).
-- =====================================================================
begin;

do $$ begin
  if exists (select 1 from public.businesses where id <> 1) then
    raise exception 'Other businesses exist: undo would mix their data into Print Guru. Stopped, nothing changed.';
  end if;
end $$;

-- RLS policies + helper
drop policy if exists business_own_row on public.businesses;
do $$
declare t text;
begin
  foreach t in array array['users', 'items', 'sales', 'stock_movements', 'receivables', 'payments',
                           'expense_categories', 'expenses', 'pending_entries', 'messages_log', 'alerts_log']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_own_business', t);
  end loop;
end $$;
drop function if exists public.jwt_business_id();

-- Channel names back to the old ones
alter table public.sales drop constraint sales_channel_check;
update public.sales set channel = 'dhruv_direct' where channel = 'staff_direct';
alter table public.sales add constraint sales_channel_check check (channel in ('owner_direct', 'dhruv_direct', 'walk_in'));
alter table public.users drop column default_channel;

-- Composite (same-business) foreign keys and their unique keys
alter table public.sales           drop constraint sales_item_same_business, drop constraint sales_user_same_business;
alter table public.stock_movements drop constraint stock_item_same_business, drop constraint stock_user_same_business, drop constraint stock_sale_same_business;
alter table public.receivables     drop constraint recv_sale_same_business, drop constraint recv_user_same_business;
alter table public.payments        drop constraint pay_recv_same_business, drop constraint pay_user_same_business;
alter table public.expenses        drop constraint exp_user_same_business;
alter table public.pending_entries drop constraint pending_user_same_business;
alter table public.messages_log    drop constraint msglog_user_same_business;
alter table public.alerts_log      drop constraint alerts_user_same_business;
alter table public.users       drop constraint users_business_id_key;
alter table public.items       drop constraint items_business_id_key;
alter table public.sales       drop constraint sales_business_id_key;
alter table public.receivables drop constraint receivables_business_id_key;

-- Expense categories and item names: global again
alter table public.expenses drop constraint expenses_category_fkey;
alter table public.expense_categories drop constraint expense_categories_pkey;
alter table public.expense_categories add primary key (name);
alter table public.expenses add constraint expenses_category_fkey
  foreign key (category) references public.expense_categories(name) on update cascade;
alter table public.items drop constraint items_business_name_key;
alter table public.items add constraint items_name_key unique (name);

-- business_id columns (their indexes and links go with them), then the table
do $$
declare t text;
begin
  foreach t in array array['users', 'items', 'sales', 'stock_movements', 'receivables', 'payments',
                           'expense_categories', 'expenses', 'pending_entries', 'messages_log', 'alerts_log']
  loop
    execute format('alter table public.%I drop column business_id', t);
  end loop;
end $$;
drop table public.businesses;

commit;
