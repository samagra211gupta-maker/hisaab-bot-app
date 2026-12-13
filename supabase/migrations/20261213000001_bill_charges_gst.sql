-- 2026-12-13 Supplier bills: charges, GST, discount and round-off are no longer dropped.
--
-- Before: only the goods lines of a bill were used ("Lines ka jod ₹14,000, bill total ₹14,400").
-- Now:
--   * businesses.gst_registered: does the business claim GST input credit? (null = not asked yet)
--       yes -> an item's cost is the price BEFORE GST; no -> the cost includes GST (the bot works it out)
--     Print Guru is GST registered.
--   * purchases.breakdown: items / charges / GST / discount / round-off of the bill (total = what is owed)
--   * expenses.purchase_id: a bill's courier / transport / packing charge is saved as an expense
--     linked to that bill
--   * receive_stock(): same as before, plus
--       - p_purchase.charges = [{amount, category, notes}] -> expenses (category must exist, else 'other')
--       - p_purchase.breakdown -> purchases.breakdown
--       - a line with keep_cost = true adds stock but leaves the item's cost as it was
--         (the owner chose "Purana cost rakho" for a cost that looked very different)
-- Additive: no existing row changes, except Print Guru's gst_registered = true.
begin;

alter table public.businesses add column if not exists gst_registered boolean;
update public.businesses set gst_registered = true where id = 1 and gst_registered is null;

alter table public.purchases add column if not exists breakdown jsonb;

alter table public.expenses add column if not exists purchase_id bigint;
-- Deleting a bill (owner reset) only unlinks its charge expenses: set null on purchase_id ONLY
alter table public.expenses add constraint expenses_purchase_fkey
  foreign key (business_id, purchase_id) references public.purchases(business_id, id) on delete set null (purchase_id);
create index if not exists expenses_purchase_idx on public.expenses(business_id, purchase_id) where purchase_id is not null;

create or replace function public.receive_stock(p_business_id bigint, p_pending_id bigint, p_user_id bigint, p_purchase jsonb)
returns jsonb language plpgsql as $$
declare
  l jsonb;
  c jsonb;
  v_purchase bigint;
  v_stock integer;
  v_old numeric;
  v_cat text;
  v_out jsonb := '[]'::jsonb;
  v_exp bigint[] := '{}';
  v_id bigint;
begin
  update public.pending_entries set status = 'confirmed'
   where id = p_pending_id and business_id = p_business_id and user_id = p_user_id and status = 'awaiting';
  if not found then return null; end if;

  insert into public.purchases (business_id, supplier_name, bill_date, total, pending_entry_id, source_message_id, created_by, breakdown)
  values (p_business_id, nullif(p_purchase->>'supplier_name', ''), coalesce((p_purchase->>'bill_date')::date, public.ist_today()),
          (p_purchase->>'total')::numeric, p_pending_id, p_purchase->>'source_message_id', p_user_id, p_purchase->'breakdown')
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
           stock_set_at = coalesce(stock_set_at, now()),  -- stock from a bill is a known count
           cost_price = case when coalesce((p_purchase->>'update_costs')::boolean, false) and (l->>'unit_cost') is not null
                                  and not coalesce((l->>'keep_cost')::boolean, false)
                             then (l->>'unit_cost')::numeric else cost_price end
     where id = (l->>'variant_id')::bigint and business_id = p_business_id
     returning stock_qty into v_stock;
    v_out := v_out || jsonb_build_object('variant_id', (l->>'variant_id')::bigint, 'stock_after', v_stock,
               'old_cost', v_old, 'new_cost', (l->>'unit_cost')::numeric);
  end loop;

  -- The bill's charges (courier, transport, packing...): expenses linked to this bill
  for c in select * from jsonb_array_elements(coalesce(p_purchase->'charges', '[]'::jsonb)) loop
    if (c->>'amount')::numeric is null or (c->>'amount')::numeric <= 0 then raise exception 'charge amount must be positive'; end if;
    select name into v_cat from public.expense_categories where business_id = p_business_id and name = c->>'category';
    insert into public.expenses (business_id, date, amount, category, paid_by_user_id, notes, source_message_id, purchase_id)
    values (p_business_id, coalesce((p_purchase->>'bill_date')::date, public.ist_today()), (c->>'amount')::numeric,
            coalesce(v_cat, 'other'), p_user_id, nullif(c->>'notes', ''), p_purchase->>'source_message_id', v_purchase)
    returning id into v_id;
    v_exp := v_exp || v_id;
  end loop;
  return jsonb_build_object('purchase_id', v_purchase, 'lines', v_out, 'expense_ids', to_jsonb(v_exp));
end $$;

revoke execute on function public.receive_stock(bigint, bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.receive_stock(bigint, bigint, bigint, jsonb) to service_role;

commit;
