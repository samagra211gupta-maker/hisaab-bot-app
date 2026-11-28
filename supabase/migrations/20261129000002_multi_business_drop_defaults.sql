-- =====================================================================
-- Multi-business, final step (applied with the founder's OK after the phone test, 28 Nov).
-- Apply ONLY after the multi-business code is deployed (it always sets
-- business_id itself). Removes the temporary "default 1", so a row without
-- a business can never be written again.
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['users', 'items', 'sales', 'stock_movements', 'receivables', 'payments',
                           'expense_categories', 'expenses', 'pending_entries', 'messages_log', 'alerts_log']
  loop
    execute format('alter table public.%I alter column business_id drop default', t);
  end loop;
end $$;
