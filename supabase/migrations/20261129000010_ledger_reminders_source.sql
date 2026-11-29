-- =====================================================================
-- Ledger + reminders + lead source.
--
-- sales.lead_source: where the customer came from (IndiaMART, JustDial, BNI, IEA, Walk-in,
--   Google, Referral, Repeat, Other). Only when the message says so, or the owner sets it
--   ("Shivam ka source IndiaMART"); never asked. Null = "Not set".
-- alerts_log.body / delivered_at: owner messages (morning dues, nightly summary). WhatsApp only
--   allows a free message within 24 hours of the person's last message; otherwise it waits and
--   is sent with the bot's next reply to that owner (delivered_at stays empty until then).
-- save_sale: the same as before, now also storing lead_source.
-- =====================================================================

begin;

alter table public.sales add column lead_source text
  check (lead_source in ('indiamart', 'justdial', 'bni', 'iea', 'walkin', 'google', 'referral', 'repeat', 'other'));
create index sales_business_customer_idx on public.sales(business_id, customer_name) where status = 'active';

alter table public.alerts_log
  add column body text,
  add column delivered_at timestamptz;
create index alerts_log_waiting_idx on public.alerts_log(business_id, user_id) where delivered_at is null;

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
    select cost_price into v_cost from public.variants
     where id = (s->>'variant_id')::bigint and item_id = (s->>'item_id')::bigint and business_id = p_business_id;
    if not found then raise exception 'variant % is not a variant of item % in business %', s->>'variant_id', s->>'item_id', p_business_id; end if;

    insert into public.sales (business_id, date, item_id, variant_id, quantity, unit_price, total, amount_paid, balance_due,
                              due_date, customer_name, customer_phone, sold_by_user_id, channel, cost_price_at_sale, notes,
                              source, source_message_id, pending_entry_id, lead_source)
    values (p_business_id, coalesce((s->>'sale_date')::date, public.ist_today()), (s->>'item_id')::bigint,
            (s->>'variant_id')::bigint, (s->>'quantity')::integer, (s->>'unit_price')::numeric, (s->>'total')::numeric,
            coalesce((s->>'amount_paid')::numeric, 0), coalesce((s->>'balance_due')::numeric, 0), (s->>'due_date')::date,
            nullif(s->>'customer_name', ''), nullif(s->>'customer_phone', ''), p_user_id, s->>'channel', v_cost,
            nullif(s->>'notes', ''), 'whatsapp', p_source_message_id, p_pending_id, nullif(s->>'lead_source', ''))
    returning id into v_sale_id;

    insert into public.stock_movements (business_id, item_id, variant_id, change_qty, type, user_id, sale_id, source_message_id)
    values (p_business_id, (s->>'item_id')::bigint, (s->>'variant_id')::bigint, -(s->>'quantity')::integer, 'sold',
            p_user_id, v_sale_id, p_source_message_id);

    update public.variants set stock_qty = stock_qty - (s->>'quantity')::integer
     where id = (s->>'variant_id')::bigint and business_id = p_business_id
     returning stock_qty, stock_set_at into v_stock, v_set;

    if coalesce((s->>'balance_due')::numeric, 0) > 0 then
      insert into public.receivables (business_id, sale_id, customer_name, customer_phone, amount, due_date, status, created_by)
      values (p_business_id, v_sale_id, coalesce(nullif(s->>'customer_name', ''), 'unknown'), nullif(s->>'customer_phone', ''),
              (s->>'balance_due')::numeric, (s->>'due_date')::date, 'pending', p_user_id);
    end if;

    v_ids := v_ids || v_sale_id;
    v_out := v_out || jsonb_build_object('sale_id', v_sale_id, 'item_id', (s->>'item_id')::bigint,
               'variant_id', (s->>'variant_id')::bigint, 'stock_after', v_stock, 'stock_set', v_set is not null);
  end loop;

  if p_replaces is not null then
    update public.sales set replaced_by_sale_id = v_ids[1] where id = p_replaces and business_id = p_business_id;
  end if;
  return jsonb_build_object('sales', v_out);
end $$;

commit;
