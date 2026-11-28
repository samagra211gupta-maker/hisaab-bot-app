-- =====================================================================
-- Stage 4: saving sales, reducing stock, dues, corrections.
--
-- Table changes (existing rows unaffected; sales is still empty):
--   sales.unit_price may be empty (the TOTAL is what counts: ₹1,400 for 3)
--   sales.status active | deleted | replaced, with who/when, and the link to
--     the corrected sale (nothing is ever erased: audit)
--   sales.pending_entry_id: the confirmation it came from (a double tap can't save twice)
--   receivables.status may be 'cancelled' (its sale was deleted/corrected)
--   items.stock_set_at: when opening stock was set (before that, no stock warnings)
--
-- Functions (each one is ONE transaction: everything or nothing):
--   save_sale   on "✅ Save": sales + stock movements + stock + dues + entry confirmed
--   delete_sale reverse a saved sale (stock back, due cancelled, sale kept as "deleted")
--   set_stock   owner's stock count ("stock: bottle 200"): a correction movement per item
-- Only the bot (service_role) may run them.
-- =====================================================================

begin;

alter table public.sales alter column unit_price drop not null;
alter table public.sales
  add column status text not null default 'active' check (status in ('active', 'deleted', 'replaced')),
  add column deleted_at timestamptz,
  add column deleted_by bigint,
  add column replaced_by_sale_id bigint,
  add column pending_entry_id bigint,
  add constraint sales_deleted_by_same_business foreign key (business_id, deleted_by) references public.users(business_id, id);
create index sales_business_date_idx on public.sales(business_id, date) where status = 'active';
create index sales_item_recent_idx on public.sales(business_id, item_id, id desc) where status = 'active';

alter table public.receivables drop constraint receivables_status_check;
alter table public.receivables add constraint receivables_status_check
  check (status in ('pending', 'partial', 'paid', 'cancelled'));

alter table public.items add column stock_set_at timestamptz;

-- ---------- save_sale ----------
-- p_sales: [{item_id, quantity, unit_price, total, amount_paid, balance_due, due_date, sale_date,
--            customer_name, customer_phone, channel, notes}]
-- p_replaces: a saved sale this one corrects (reversed in the same transaction), or null
-- Returns null if the entry was already saved (double tap), else
--   {"sales": [{"sale_id", "item_id", "stock_after", "stock_set"}]}
create or replace function public.save_sale(p_business_id bigint, p_pending_id bigint, p_user_id bigint,
                                            p_sales jsonb, p_source_message_id text, p_replaces bigint default null)
returns jsonb language plpgsql as $$
declare
  s jsonb;
  v_sale_id bigint;
  v_cost numeric;
  v_stock integer;
  v_set timestamptz;
  v_out jsonb := '[]'::jsonb;
  v_ids bigint[] := '{}';
begin
  -- The waiting (or set-aside) entry becomes confirmed; if it already was, stop: nothing twice
  update public.pending_entries set status = 'confirmed'
   where id = p_pending_id and business_id = p_business_id and user_id = p_user_id and status in ('awaiting', 'expired');
  if not found then return null; end if;

  if p_replaces is not null then
    perform public.delete_sale(p_business_id, p_replaces, p_user_id, true, 'replaced');
  end if;

  for s in select * from jsonb_array_elements(p_sales) loop
    select cost_price into v_cost from public.items
     where id = (s->>'item_id')::bigint and business_id = p_business_id;
    if not found then raise exception 'item % is not an item of business %', s->>'item_id', p_business_id; end if;

    insert into public.sales (business_id, date, item_id, quantity, unit_price, total, amount_paid, balance_due, due_date,
                              customer_name, customer_phone, sold_by_user_id, channel, cost_price_at_sale, notes,
                              source, source_message_id, pending_entry_id)
    values (p_business_id, coalesce((s->>'sale_date')::date, public.ist_today()), (s->>'item_id')::bigint,
            (s->>'quantity')::integer, (s->>'unit_price')::numeric, (s->>'total')::numeric,
            coalesce((s->>'amount_paid')::numeric, 0), coalesce((s->>'balance_due')::numeric, 0), (s->>'due_date')::date,
            nullif(s->>'customer_name', ''), nullif(s->>'customer_phone', ''), p_user_id, s->>'channel', v_cost,
            nullif(s->>'notes', ''), 'whatsapp', p_source_message_id, p_pending_id)
    returning id into v_sale_id;

    insert into public.stock_movements (business_id, item_id, change_qty, type, user_id, sale_id, source_message_id)
    values (p_business_id, (s->>'item_id')::bigint, -(s->>'quantity')::integer, 'sold', p_user_id, v_sale_id, p_source_message_id);

    update public.items set stock_qty = stock_qty - (s->>'quantity')::integer
     where id = (s->>'item_id')::bigint and business_id = p_business_id
     returning stock_qty, stock_set_at into v_stock, v_set;

    if coalesce((s->>'balance_due')::numeric, 0) > 0 then
      insert into public.receivables (business_id, sale_id, customer_name, customer_phone, amount, due_date, status, created_by)
      values (p_business_id, v_sale_id, coalesce(nullif(s->>'customer_name', ''), 'unknown'), nullif(s->>'customer_phone', ''),
              (s->>'balance_due')::numeric, (s->>'due_date')::date, 'pending', p_user_id);
    end if;

    v_ids := v_ids || v_sale_id;
    v_out := v_out || jsonb_build_object('sale_id', v_sale_id, 'item_id', (s->>'item_id')::bigint,
                                         'stock_after', v_stock, 'stock_set', v_set is not null);
  end loop;

  if p_replaces is not null then
    update public.sales set replaced_by_sale_id = v_ids[1] where id = p_replaces and business_id = p_business_id;
  end if;
  return jsonb_build_object('sales', v_out);
end $$;

-- ---------- delete_sale ----------
-- Stock comes back, the sale's due is cancelled, the sale is kept (status deleted/replaced).
-- If money was already received against its due and p_force is false: nothing changes and
-- {"needs_owner": true} is returned (only the owner may then confirm).
create or replace function public.delete_sale(p_business_id bigint, p_sale_id bigint, p_user_id bigint,
                                              p_force boolean default false, p_as text default 'deleted')
returns jsonb language plpgsql as $$
declare
  v_sale public.sales%rowtype;
  v_received numeric;
  v_stock integer;
begin
  select * into v_sale from public.sales where id = p_sale_id and business_id = p_business_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if v_sale.status <> 'active' then return jsonb_build_object('error', 'already_' || v_sale.status); end if;

  select coalesce(sum(amount_received), 0) into v_received from public.receivables
   where sale_id = p_sale_id and business_id = p_business_id and status <> 'cancelled';
  if v_received > 0 and not p_force then return jsonb_build_object('needs_owner', true, 'received', v_received); end if;

  update public.receivables set status = 'cancelled' where sale_id = p_sale_id and business_id = p_business_id;
  insert into public.stock_movements (business_id, item_id, change_qty, type, user_id, sale_id)
  values (p_business_id, v_sale.item_id, v_sale.quantity, 'correction', p_user_id, p_sale_id);
  update public.items set stock_qty = stock_qty + v_sale.quantity
   where id = v_sale.item_id and business_id = p_business_id returning stock_qty into v_stock;
  update public.sales set status = p_as, deleted_at = now(), deleted_by = p_user_id
   where id = p_sale_id and business_id = p_business_id;
  return jsonb_build_object('deleted', p_sale_id, 'item_id', v_sale.item_id, 'stock_after', v_stock);
end $$;

-- ---------- set_stock ----------
-- p_items: [{item_id, qty}]: the stock is SET to qty (a correction movement records the difference)
create or replace function public.set_stock(p_business_id bigint, p_user_id bigint, p_items jsonb, p_source_message_id text)
returns jsonb language plpgsql as $$
declare
  s jsonb;
  v_old integer;
  v_out jsonb := '[]'::jsonb;
begin
  for s in select * from jsonb_array_elements(p_items) loop
    select stock_qty into v_old from public.items
     where id = (s->>'item_id')::bigint and business_id = p_business_id for update;
    if not found then raise exception 'item % is not an item of business %', s->>'item_id', p_business_id; end if;
    insert into public.stock_movements (business_id, item_id, change_qty, type, user_id, source_message_id)
    values (p_business_id, (s->>'item_id')::bigint, (s->>'qty')::integer - v_old, 'correction', p_user_id, p_source_message_id);
    update public.items set stock_qty = (s->>'qty')::integer, stock_set_at = now()
     where id = (s->>'item_id')::bigint and business_id = p_business_id;
    v_out := v_out || jsonb_build_object('item_id', (s->>'item_id')::bigint, 'old', v_old, 'new', (s->>'qty')::integer);
  end loop;
  return jsonb_build_object('items', v_out);
end $$;

-- Only the bot may run these (Postgres lets everyone run new functions by default)
revoke execute on function public.save_sale(bigint, bigint, bigint, jsonb, text, bigint) from public, anon, authenticated;
revoke execute on function public.delete_sale(bigint, bigint, bigint, boolean, text) from public, anon, authenticated;
revoke execute on function public.set_stock(bigint, bigint, jsonb, text) from public, anon, authenticated;
grant execute on function public.save_sale(bigint, bigint, bigint, jsonb, text, bigint) to service_role;
grant execute on function public.delete_sale(bigint, bigint, bigint, boolean, text) to service_role;
grant execute on function public.set_stock(bigint, bigint, jsonb, text) to service_role;

commit;
