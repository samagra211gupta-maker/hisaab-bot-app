-- =====================================================================
-- Step 1: stock received (supplier purchase bills, by photo or text).
--
-- purchases: one supplier bill (supplier, bill date, total) for reports.
-- purchase_items: its lines (item + variant, quantity, cost per unit).
-- receive_stock(): on "✅ Save", ONE transaction: the purchase + its lines,
--   a "received" stock movement and more stock for each variant, the variant's
--   cost price updated when the bill shows a cost, and the entry confirmed
--   (a double tap does nothing twice). Only the bot may run it.
-- =====================================================================

begin;

create table public.purchases (
  id                bigint generated always as identity primary key,
  business_id       bigint not null references public.businesses(id),
  supplier_name     text,
  bill_date         date not null default public.ist_today(),
  total             numeric(12,2),
  pending_entry_id  bigint,
  source_message_id text,
  created_by        bigint,
  created_at        timestamptz not null default now(),
  foreign key (business_id, created_by) references public.users(business_id, id),
  unique (business_id, id)
);
create index purchases_business_date_idx on public.purchases(business_id, bill_date);

create table public.purchase_items (
  id          bigint generated always as identity primary key,
  business_id bigint not null references public.businesses(id),
  purchase_id bigint not null,
  item_id     bigint not null,
  variant_id  bigint not null,
  quantity    integer not null check (quantity > 0),
  unit_cost   numeric(12,2),
  line_total  numeric(12,2),
  foreign key (business_id, purchase_id) references public.purchases(business_id, id),
  foreign key (business_id, item_id, variant_id) references public.variants(business_id, item_id, id)
);
create index purchase_items_purchase_idx on public.purchase_items(business_id, purchase_id);

alter table public.purchases enable row level security;
alter table public.purchase_items enable row level security;
create policy purchases_own_business on public.purchases for all to authenticated
  using (business_id = public.jwt_business_id()) with check (business_id = public.jwt_business_id());
create policy purchase_items_own_business on public.purchase_items for all to authenticated
  using (business_id = public.jwt_business_id()) with check (business_id = public.jwt_business_id());

-- p_purchase: {supplier_name, bill_date, total, source_message_id, update_costs,
--              lines: [{item_id, variant_id, quantity, unit_cost}]}
-- Returns null if already saved, else {"purchase_id", "lines": [{"variant_id", "stock_after", "old_cost", "new_cost"}]}
create or replace function public.receive_stock(p_business_id bigint, p_pending_id bigint, p_user_id bigint, p_purchase jsonb)
returns jsonb language plpgsql as $$
declare
  l jsonb;
  v_purchase bigint;
  v_stock integer;
  v_old numeric;
  v_out jsonb := '[]'::jsonb;
begin
  update public.pending_entries set status = 'confirmed'
   where id = p_pending_id and business_id = p_business_id and user_id = p_user_id and status = 'awaiting';
  if not found then return null; end if;

  insert into public.purchases (business_id, supplier_name, bill_date, total, pending_entry_id, source_message_id, created_by)
  values (p_business_id, nullif(p_purchase->>'supplier_name', ''), coalesce((p_purchase->>'bill_date')::date, public.ist_today()),
          (p_purchase->>'total')::numeric, p_pending_id, p_purchase->>'source_message_id', p_user_id)
  returning id into v_purchase;

  for l in select * from jsonb_array_elements(p_purchase->'lines') loop
    select cost_price into v_old from public.variants
     where id = (l->>'variant_id')::bigint and item_id = (l->>'item_id')::bigint and business_id = p_business_id for update;
    if not found then raise exception 'variant % is not a variant of item % in business %', l->>'variant_id', l->>'item_id', p_business_id; end if;

    insert into public.purchase_items (business_id, purchase_id, item_id, variant_id, quantity, unit_cost, line_total)
    values (p_business_id, v_purchase, (l->>'item_id')::bigint, (l->>'variant_id')::bigint, (l->>'quantity')::integer,
            (l->>'unit_cost')::numeric, (l->>'quantity')::integer * (l->>'unit_cost')::numeric);
    insert into public.stock_movements (business_id, item_id, variant_id, change_qty, type, user_id, source_message_id)
    values (p_business_id, (l->>'item_id')::bigint, (l->>'variant_id')::bigint, (l->>'quantity')::integer, 'received',
            p_user_id, p_purchase->>'source_message_id');
    update public.variants
       set stock_qty = stock_qty + (l->>'quantity')::integer,
           cost_price = case when coalesce((p_purchase->>'update_costs')::boolean, false) and (l->>'unit_cost') is not null
                             then (l->>'unit_cost')::numeric else cost_price end
     where id = (l->>'variant_id')::bigint and business_id = p_business_id
     returning stock_qty into v_stock;
    v_out := v_out || jsonb_build_object('variant_id', (l->>'variant_id')::bigint, 'stock_after', v_stock,
               'old_cost', v_old, 'new_cost', (l->>'unit_cost')::numeric);
  end loop;
  return jsonb_build_object('purchase_id', v_purchase, 'lines', v_out);
end $$;

revoke execute on function public.receive_stock(bigint, bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.receive_stock(bigint, bigint, bigint, jsonb) to service_role;

commit;
