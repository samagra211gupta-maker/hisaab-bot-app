-- 2026-11-30: stock received from a bill marks the variant's stock as known (stock_set_at).
-- Before: an item created from a bill (e.g. "T-shirts") had stock 100 but showed "stock set nahi hai".
-- Same function as in 20261129000006_purchases.sql, plus that one line. Additive: nothing else changes.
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
           stock_set_at = coalesce(stock_set_at, now()),  -- stock from a bill is a known count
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
