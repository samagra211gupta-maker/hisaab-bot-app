-- 29 Nov 2026: the new "Shivam" (IndiaMART, 10 bottle ₹2,000, ₹1,500 baaki) was merged with
-- "Shivam bhaiya" because their names had the same key. Give the new one its own name, and
-- cancel the unsaved ₹500 payment that would have gone to Shivam bhaiya by mistake.
begin;
update public.sales       set customer_name = 'Shivam (2)' where business_id = 1 and id = 13 and customer_name = 'Shivam';
update public.receivables set customer_name = 'Shivam (2)' where business_id = 1 and id = 8  and customer_name = 'Shivam';
update public.pending_entries set status = 'expired' where business_id = 1 and id = 167 and status = 'awaiting' and entry_type = 'payment';
commit;
