-- 2026-11-30 data fix (founder's request, after a backup): stock comes ONLY from today's real bills.
--  1. Entries still waiting that would break or double count: Dhruv's register read as sales on the
--     old items (212), two copies of the already-saved Yash Enterprises bill (219, 220), and the
--     "Dtf 15pc" entry (221). Cancelled (status expired), not deleted.
--  2. The old preset items Magic Mug, Bottle, Keychain, Thermos, Pen (and their preset stock rows)
--     are removed. Refused if any sale or bill ever used them.
--  3. White Mug's preset 600 is removed: its stock is what the bills brought (902).
--  4. Every item with stock from a bill counts as known ("stock set"), so it never shows
--     "stock set nahi hai". Kept: White Mug, A4 Dtf, Sublimation A4, T-shirts, Heat Press Machine Combo.
begin;

update public.pending_entries set status = 'expired'
 where business_id = 1 and status = 'awaiting' and id in (212, 219, 220, 221);

do $$ begin
  if exists (select 1 from public.sales where business_id = 1 and item_id in (2, 3, 4, 5, 6)) then raise exception 'a sale uses an old item: stop'; end if;
  if exists (select 1 from public.purchase_items where business_id = 1 and item_id in (2, 3, 4, 5, 6)) then raise exception 'a bill uses an old item: stop'; end if;
  if exists (select 1 from public.stock_movements where business_id = 1 and item_id in (2, 3, 4, 5, 6) and source_message_id <> 'reset-2026-11-29') then raise exception 'old item has other stock rows: stop'; end if;
  if exists (select 1 from public.pending_entries where business_id = 1 and status = 'awaiting' and extracted_json::text ~ '"item_id": ?[23456][,}]') then raise exception 'a waiting entry uses an old item: stop'; end if;
end $$;

delete from public.stock_movements where business_id = 1 and source_message_id = 'reset-2026-11-29' and id between 48 and 53;
delete from public.variants where business_id = 1 and item_id in (2, 3, 4, 5, 6);
delete from public.items where business_id = 1 and id in (2, 3, 4, 5, 6) and name in ('Magic Mug', 'Bottle', 'Keychain', 'Thermos', 'Pen');

update public.variants v
   set stock_qty = (select coalesce(sum(m.change_qty), 0) from public.stock_movements m where m.business_id = 1 and m.variant_id = v.id),
       stock_set_at = coalesce(v.stock_set_at, now())
 where v.business_id = 1 and exists (select 1 from public.stock_movements m where m.business_id = 1 and m.variant_id = v.id);

do $$ begin
  if (select count(*) from public.items where business_id = 1) <> 5 then raise exception 'expected 5 items left: stop'; end if;
  if (select stock_qty from public.variants where business_id = 1 and id = 1) <> 902 then raise exception 'White Mug is not 902: stop'; end if;
  if exists (select 1 from public.variants where business_id = 1 and stock_set_at is null and stock_qty <> 0) then raise exception 'an item with stock is not marked known: stop'; end if;
end $$;

commit;
