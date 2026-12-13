-- 2026-12-13 Demo Shop: its supplier bills now have GST (CGST + SGST) and a courier / transport charge,
-- so the #demo dashboard shows the new Purchases table and the GST input credit card.
-- reset_demo_shop() is the same as in 20261201000001_demo_shop.sql except:
--   * the 3 bills carry GST (12%, 18%, 5%) and two carry a courier / transport charge (an expense linked to the bill)
--   * Demo Shop is GST registered; its learning signals / bill-line memory are cleared nightly too
-- Run once now: 20261213000004_learning_schedule.sql. Only Demo Shop is touched (the function refuses business 1).
begin;

create or replace function public.reset_demo_shop() returns jsonb language plpgsql as $$
declare
  b bigint;
  today date := public.ist_today();
  u_owner bigint; u_staff bigint; u_acc bigint;
  it record;
  v_item bigint; v_var bigint;
  ids jsonb := '{}'::jsonb;          -- item key -> {"i": item id, "v": variant id, "c": cost, "p": price}
  k text; x jsonb;
  i int; d date; qty int; price numeric; tot numeric;
  v_sale bigint; v_rec bigint; v_pur bigint;
  keys text[] := array['mug','magic','bottle','keychain','frame','cushion','thermos','tshirt'];
  walk_src text[] := array['walkin','indiamart','justdial','bni','referral','walkin','google','repeat','walkin','indiamart'];
  walk_cust text[] := array[null,'Kapoor Gifts','Verma Stationers','Mehta Events','Anjali (referral)',null,'Rohan Singh','Sharma ji',null,'Kapoor Gifts'];
  seller bigint; chan text;
  n_sales int := 0;
begin
  select id into b from public.businesses where is_demo;
  if b is null then
    insert into public.businesses (name, short_description, business_type, city, plan, status, active, created_via, is_demo)
    values ('Demo Shop', 'Fictional gifting and printing shop (demo data): printed mugs, bottles, keychains, frames, T-shirts',
            'Gifting & printing', 'Lucknow', 'demo', 'active', false, 'manual', true)
    returning id into b;
  end if;
  if b = 1 or (select name from public.businesses where id = b) <> 'Demo Shop' then
    raise exception 'reset_demo_shop: business % is not the Demo Shop: stop', b;
  end if;
  update public.businesses set active = false, gst_registered = true where id = b;  -- never reachable on WhatsApp, never scheduled; a GST-registered shop

  -- 1. Clear EVERYTHING of the demo business (ai_usage is kept: it is the cost history and today's AI cap)
  delete from public.payments where business_id = b;
  delete from public.stock_movements where business_id = b;
  delete from public.receivables where business_id = b;
  delete from public.purchase_items where business_id = b;
  delete from public.purchases where business_id = b;
  delete from public.sales where business_id = b;
  delete from public.expenses where business_id = b;
  delete from public.pending_entries where business_id = b;
  delete from public.alerts_log where business_id = b;
  delete from public.ai_calls where business_id = b;
  delete from public.misunderstood_messages where business_id = b;
  delete from public.messages_log where business_id = b;
  delete from public.dashboard_tokens where business_id = b;
  delete from public.dashboard_sessions where business_id = b;
  delete from public.variants where business_id = b;
  delete from public.items where business_id = b;
  delete from public.expense_categories where business_id = b;
  delete from public.users where business_id = b;
  delete from public.demo_hits where day < today - 1;
  delete from public.learning_signals where business_id = b;
  delete from public.bill_line_memory where business_id = b;

  -- 2. People (fake "phones": never WhatsApp numbers)
  insert into public.users (business_id, name, phone, role, default_channel, language, language_chosen)
  values (b, 'Rohit', 'demo:owner', 'owner', 'owner_direct', 'hinglish', true) returning id into u_owner;
  insert into public.users (business_id, name, phone, role, default_channel, language, language_chosen)
  values (b, 'Ankit', 'demo:staff', 'sales_stock', 'staff_direct', 'hinglish', true) returning id into u_staff;
  insert into public.users (business_id, name, phone, role, default_channel, language, language_chosen)
  values (b, 'Neha', 'demo:accounts', 'accounts', 'walk_in', 'hinglish', true) returning id into u_acc;

  insert into public.expense_categories (business_id, name)
  select b, unnest(array['raw_material','courier_transport','rent','salary','electricity','marketing','other']);

  -- 3. Items: General variant with cost; opening stock 21 days ago
  for it in select * from (values
      ('mug',      'White Mug',     'mugs',      45, 120, 260, '{}'::text[]),
      ('magic',    'Magic Mug',     'mugs',      95, 250, 120, '{"magic cup"}'),
      ('bottle',   'Bottle',        'bottles',  140, 299, 160, '{"steel bottle","sipper"}'),
      ('keychain', 'Keychain',      'keychains', 18,  60, 600, '{"key chain"}'),
      ('frame',    'Photo Frame',   'frames',   110, 280,  90, '{"frame"}'),
      ('cushion',  'Printed Cushion','cushions', 120, 350,  50, '{"cushion","pillow"}'),
      ('thermos',  'Thermos',       'bottles',  210, 450,  18, '{"flask"}'),
      ('tshirt',   'T-shirt',       'apparel',  130, 320,  90, '{"tshirt","t shirt"}')
    ) as t(k, name, cat, cost, price, opening, aliases)
  loop
    insert into public.items (business_id, name, category, cost_price, default_sell_price, aliases)
    values (b, it.name, it.cat, it.cost, it.price, it.aliases) returning id into v_item;
    insert into public.variants (business_id, item_id, name, is_general, cost_price, stock_qty, stock_set_at, active)
    values (b, v_item, 'General', true, it.cost, 0, now() - interval '21 days', true) returning id into v_var;
    insert into public.stock_movements (business_id, date, item_id, variant_id, change_qty, type, user_id, source_message_id, created_at)
    values (b, today - 21, v_item, v_var, it.opening, 'correction', u_owner, 'demo-opening', now() - interval '21 days');
    ids := ids || jsonb_build_object(it.k, jsonb_build_object('i', v_item, 'v', v_var, 'c', it.cost, 'p', it.price));
  end loop;

  -- 4. Supplier bills (stock received)
  for x in select * from jsonb_array_elements('[
      {"s":"Lucknow Gift House","d":17,"g":12,"c":0,"cw":"","l":[["mug",200,45],["magic",60,95]]},
      {"s":"Shree Packaging","d":11,"g":18,"c":250,"cw":"Courier","l":[["bottle",60,140],["keychain",300,18]]},
      {"s":"Kanpur Textiles","d":5,"g":5,"c":400,"cw":"Transport","l":[["tshirt",50,130],["cushion",20,120]]}]'::jsonb)
  loop
    -- GST bills (CGST + SGST), like real supplier bills: total = items + GST + courier/transport
    tot := (select sum((l->>1)::numeric * (l->>2)::numeric) from jsonb_array_elements(x->'l') l);
    insert into public.purchases (business_id, supplier_name, bill_date, total, source_message_id, created_by, created_at, breakdown)
    values (b, x->>'s', today - (x->>'d')::int,
            tot + round(tot * (x->>'g')::numeric / 100, 2) + (x->>'c')::numeric,
            'demo-seed', u_staff, now() - make_interval(days => (x->>'d')::int),
            jsonb_build_object('items', tot, 'tax', round(tot * (x->>'g')::numeric / 100, 2), 'gst_input_credit', true,
              'taxes', jsonb_build_array(
                jsonb_build_object('name', 'CGST', 'rate', (x->>'g')::numeric / 2, 'amount', round(tot * (x->>'g')::numeric / 200, 2)),
                jsonb_build_object('name', 'SGST', 'rate', (x->>'g')::numeric / 2, 'amount', round(tot * (x->>'g')::numeric / 200, 2))),
              'charges', case when (x->>'c')::numeric > 0 then jsonb_build_array(jsonb_build_object('words', x->>'cw', 'amount', (x->>'c')::numeric, 'category', 'courier_transport')) else '[]'::jsonb end,
              'bill_total', tot + round(tot * (x->>'g')::numeric / 100, 2) + (x->>'c')::numeric))
    returning id into v_pur;
    if (x->>'c')::numeric > 0 then
      insert into public.expenses (business_id, date, amount, category, paid_by_user_id, notes, source_message_id, purchase_id)
      values (b, today - (x->>'d')::int, (x->>'c')::numeric, 'courier_transport', u_staff, x->>'cw', 'demo-seed', v_pur);
    end if;
    for i in 0 .. jsonb_array_length(x->'l') - 1 loop
      k := x->'l'->i->>0; qty := (x->'l'->i->>1)::int; price := (x->'l'->i->>2)::numeric;
      insert into public.purchase_items (business_id, purchase_id, item_id, variant_id, quantity, unit_cost, line_total)
      values (b, v_pur, (ids->k->>'i')::bigint, (ids->k->>'v')::bigint, qty, price, qty * price);
      insert into public.stock_movements (business_id, date, item_id, variant_id, change_qty, type, user_id, source_message_id, created_at)
      values (b, today - (x->>'d')::int, (ids->k->>'i')::bigint, (ids->k->>'v')::bigint, qty, 'received', u_staff, 'demo-seed',
              now() - make_interval(days => (x->>'d')::int));
    end loop;
  end loop;

  -- 5. ~48 paid sales spread over the last 3 weeks (walk-in and regular customers, all lead sources)
  for i in 1 .. 48 loop
    d := today - (20 - ((i - 1) * 21 / 48));
    k := keys[1 + ((i * 5 + i / 3) % 8)];
    qty := case k when 'keychain' then 10 + (i * 7 % 4) * 10 when 'mug' then 2 + (i * 3 % 9) * 2 when 'thermos' then 1 + i % 2
                  when 'magic' then 1 + i % 4 when 'tshirt' then 2 + (i % 5) * 2 else 1 + (i * 7 % 5) end;
    price := (ids->k->>'p')::numeric * case when qty >= 10 then 0.9 else 1 end;
    price := round(price / 5) * 5;
    seller := case i % 3 when 0 then u_owner when 1 then u_staff else u_acc end;
    chan := case i % 3 when 0 then 'owner_direct' when 1 then 'staff_direct' else 'walk_in' end;
    insert into public.sales (business_id, date, item_id, variant_id, quantity, unit_price, total, amount_paid, balance_due,
                              customer_name, sold_by_user_id, channel, cost_price_at_sale, source, source_message_id, lead_source, created_at)
    values (b, d, (ids->k->>'i')::bigint, (ids->k->>'v')::bigint, qty, price, qty * price, qty * price, 0,
            walk_cust[1 + i % 10], seller, chan, (ids->k->>'c')::numeric, 'whatsapp', 'demo-seed', walk_src[1 + i % 10],
            (d::timestamp + make_interval(hours => 10 + i % 9)) at time zone 'Asia/Kolkata')
    returning id into v_sale;
    insert into public.stock_movements (business_id, date, item_id, variant_id, change_qty, type, user_id, sale_id, source_message_id, created_at)
    values (b, d, (ids->k->>'i')::bigint, (ids->k->>'v')::bigint, -qty, 'sold', seller, v_sale, 'demo-seed',
            (d::timestamp + make_interval(hours => 10 + i % 9)) at time zone 'Asia/Kolkata');
    n_sales := n_sales + 1;
  end loop;

  -- 6. Sales on credit (udhaar / part-paid) -> dues; some later payments. Two different "Shivam"s.
  --    [customer, item, qty, unit price, paid at sale, days ago, due in days (negative = overdue), later payment, paid days ago, source]
  for x in select * from jsonb_array_elements('[
      ["Sharma ji","bottle",10,280,1200,9,4,0,0,"indiamart"],
      ["Gupta Traders","mug",50,105,2000,16,-6,0,0,"justdial"],
      ["Mehta Events","tshirt",25,300,3000,12,-2,1500,6,"bni"],
      ["Shivam Aminabad","keychain",100,50,0,8,7,0,0,"referral"],
      ["Shivam Gomti Nagar","frame",6,270,620,4,10,0,0,"walkin"],
      ["Kapoor Gifts","magic",20,230,4600,7,null,0,0,"indiamart"],
      ["Gupta Traders","keychain",50,55,750,3,12,0,0,"justdial"],
      ["Mehta Events","cushion",12,330,0,14,-4,3960,3,"bni"],
      ["Verma Stationers","mug",30,110,3300,2,null,0,0,"referral"],
      ["Sharma ji","thermos",4,450,1800,1,null,0,0,"indiamart"],
      ["Rohan Singh","bottle",2,299,0,0,5,0,0,"walkin"],
      ["Anjali (referral)","cushion",3,350,500,5,-1,0,0,"referral"]]'::jsonb)
  loop
    k := x->>1; qty := (x->>2)::int; price := (x->>3)::numeric; tot := qty * price;
    d := today - (x->>5)::int;
    insert into public.sales (business_id, date, item_id, variant_id, quantity, unit_price, total, amount_paid, balance_due, due_date,
                              customer_name, sold_by_user_id, channel, cost_price_at_sale, source, source_message_id, lead_source, created_at)
    values (b, d, (ids->k->>'i')::bigint, (ids->k->>'v')::bigint, qty, price, tot, (x->>4)::numeric, tot - (x->>4)::numeric,
            case when x->>6 is null then null else today + (x->>6)::int end,
            x->>0, u_owner, 'owner_direct', (ids->k->>'c')::numeric, 'whatsapp', 'demo-seed', x->>9,
            (d::timestamp + interval '15 hours') at time zone 'Asia/Kolkata')
    returning id into v_sale;
    insert into public.stock_movements (business_id, date, item_id, variant_id, change_qty, type, user_id, sale_id, source_message_id, created_at)
    values (b, d, (ids->k->>'i')::bigint, (ids->k->>'v')::bigint, -qty, 'sold', u_owner, v_sale, 'demo-seed',
            (d::timestamp + interval '15 hours') at time zone 'Asia/Kolkata');
    n_sales := n_sales + 1;
    if tot - (x->>4)::numeric > 0 then
      insert into public.receivables (business_id, sale_id, customer_name, amount, amount_received, due_date, status, created_by, created_at)
      values (b, v_sale, x->>0, tot - (x->>4)::numeric, (x->>7)::numeric,
              case when x->>6 is null then null else today + (x->>6)::int end,
              case when (x->>7)::numeric = 0 then 'pending' when (x->>7)::numeric >= tot - (x->>4)::numeric then 'paid' else 'partial' end,
              u_owner, (d::timestamp + interval '15 hours') at time zone 'Asia/Kolkata')
      returning id into v_rec;
      if (x->>7)::numeric > 0 then
        insert into public.payments (business_id, receivable_id, amount, date, received_by_user_id, source_message_id, created_at)
        values (b, v_rec, (x->>7)::numeric, today - (x->>8)::int, u_acc, 'demo-seed', now() - make_interval(days => (x->>8)::int));
      end if;
    end if;
  end loop;

  -- 7. Expenses in several categories
  insert into public.expenses (business_id, date, amount, category, paid_by_user_id, notes, source_message_id)
  select b, today - t.d, t.amt, t.cat, case when t.cat in ('rent','salary','electricity','marketing') then u_owner else u_staff end, t.note, 'demo-seed'
  from (values
    (19, 15000, 'rent', 'Shop rent'), (18, 650, 'courier_transport', 'Courier to Kanpur'), (16, 1800, 'raw_material', 'Sublimation paper'),
    (14, 2350, 'electricity', 'Bijli bill'), (13, 400, 'courier_transport', 'Auto (delivery)'), (11, 2500, 'marketing', 'IndiaMART listing'),
    (9, 9000, 'salary', 'Ankit salary'), (8, 220, 'other', 'Chai-nashta'), (6, 1200, 'raw_material', 'Sublimation ink'),
    (4, 550, 'courier_transport', 'Delhivery'), (2, 180, 'other', 'Chai'), (1, 900, 'marketing', 'Visiting cards'),
    (0, 300, 'courier_transport', 'Auto')
  ) as t(d, amt, cat, note);

  -- 8. Stock = sum of its movements
  update public.variants v set stock_qty = (select coalesce(sum(m.change_qty), 0) from public.stock_movements m
                                            where m.business_id = b and m.variant_id = v.id)
   where v.business_id = b;

  return jsonb_build_object('business_id', b, 'sales', n_sales,
    'stock', (select jsonb_object_agg(i.name, v.stock_qty) from public.variants v join public.items i on i.id = v.item_id where v.business_id = b));
end $$;

revoke execute on function public.reset_demo_shop() from public, anon, authenticated;
grant execute on function public.reset_demo_shop() to service_role;


revoke execute on function public.reset_demo_shop() from public, anon, authenticated;
grant execute on function public.reset_demo_shop() to service_role;

commit;
