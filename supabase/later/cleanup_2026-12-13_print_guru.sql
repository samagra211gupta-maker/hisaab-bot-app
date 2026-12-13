-- One-off data cleanup for Print Guru (business 1), 13 Dec 2026, approved by the founder.
-- Backup first: backups/2026-12-13_before-cleanup (restore test ALL PASSED).
-- ONE transaction with checks: if anything is not exactly as expected, nothing changes.
--  1. Bill #47 (saved before the bill fix): supplier "Surya Art" -> "KDS" (Surya Art is the buyer on the bill),
--     plus its ₹400 courier as an expense linked to the bill, dated on the bill (5 Dec).
--  2. Bill #4 = a duplicate of the Yash Enterprises bill #3: its stock undone once (-100 T-shirts,
--     -1 Heat Press, as 'correction' movements), then the bill removed.
--  3. The founder's 1 Dec test entries (05:49-06:09 IST, from the pilot report):
--     sales #26 #27 #28 #30 #31 #32 -> deleted with the bot's own delete_sale (stock back, dues cancelled,
--     the sale kept but marked deleted); payment #4 (₹2,000, test) removed; expenses #4 (chai ₹200)
--     and #5 (transport ₹500) removed; test bill #5 (1,000 Pen @ ₹13) stock undone once, then removed.
--     The Pen item itself stays (bill #47 uses it).
begin;

do $$
declare
  r jsonb;
  s bigint;
  l record;
begin
  -- ---- checks: exactly the rows we listed ----
  if (select count(*) from public.purchases where business_id = 1 and id in (4, 5, 47)) <> 3 then raise exception 'bills 4/5/47 not as expected'; end if;
  if (select supplier_name from public.purchases where id = 47 and business_id = 1) <> 'Surya Art' then raise exception 'bill 47 already changed'; end if;
  if exists (select 1 from public.expenses where business_id = 1 and purchase_id = 47) then raise exception 'bill 47 already has its courier expense'; end if;
  if (select count(*) from public.sales where business_id = 1 and id in (26, 27, 28, 30, 31, 32) and status = 'active' and sold_by_user_id = 1) <> 6 then raise exception 'test sales not as expected'; end if;
  if (select count(*) from public.payments where business_id = 1 and id = 4 and amount = 2000 and receivable_id = 14) <> 1 then raise exception 'payment 4 not as expected'; end if;
  if (select count(*) from public.expenses where business_id = 1 and id in (4, 5) and paid_by_user_id = 1 and date = '2026-12-01') <> 2 then raise exception 'expenses 4/5 not as expected'; end if;

  -- ---- 1. bill #47: supplier + courier expense ----
  update public.purchases
     set supplier_name = 'KDS',
         breakdown = jsonb_build_object('items', 14000, 'charges', jsonb_build_array(jsonb_build_object('words', 'Courier Charge', 'amount', 400, 'category', 'courier_transport')),
                                        'taxes', '[]'::jsonb, 'tax', 0, 'gst_input_credit', null, 'discount', null, 'round_off', null, 'bill_total', 14400,
                                        'fixed', 'cleanup 2026-12-13')
   where id = 47 and business_id = 1;
  insert into public.expenses (business_id, date, amount, category, paid_by_user_id, notes, source_message_id, purchase_id)
  select 1, bill_date, 400, 'courier_transport', 1, 'Courier Charge', source_message_id, 47 from public.purchases where id = 47 and business_id = 1;

  -- ---- 3a. test sales: the bot's own delete (stock back, dues cancelled) ----
  foreach s in array array[26, 27, 28, 30, 31, 32]::bigint[] loop
    r := public.delete_sale(1, s, 1, true, 'deleted');
    if r ? 'error' then raise exception 'delete_sale % failed: %', s, r; end if;
  end loop;
  delete from public.payments where id = 4 and business_id = 1;
  delete from public.expenses where id in (4, 5) and business_id = 1;

  -- ---- 2 + 3b. bills #4 (duplicate Yash) and #5 (test Pen): stock undone ONCE, then removed ----
  for l in select pi.purchase_id, pi.item_id, pi.variant_id, pi.quantity from public.purchase_items pi
            where pi.business_id = 1 and pi.purchase_id in (4, 5) loop
    insert into public.stock_movements (business_id, item_id, variant_id, change_qty, type, user_id)
    values (1, l.item_id, l.variant_id, -l.quantity, 'correction', 1);
    update public.variants set stock_qty = stock_qty - l.quantity where id = l.variant_id and business_id = 1;
  end loop;
  delete from public.purchase_items where business_id = 1 and purchase_id in (4, 5);
  delete from public.purchases where business_id = 1 and id in (4, 5);

  -- (Bottle is already below 0 from before; only the items changed here are checked)
  if exists (select 1 from public.variants where business_id = 1 and stock_qty < 0
             and id in (select variant_id from public.stock_movements where business_id = 1 and created_at = now())) then raise exception 'a stock would go below 0'; end if;
end $$;

commit;
