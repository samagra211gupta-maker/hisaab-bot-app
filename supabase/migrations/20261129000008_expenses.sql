-- =====================================================================
-- Step 3: expenses ("200 chai, 500 transport", "bijli bill 1500 diya", a bill photo).
-- save_expense(): on "✅ Save", ONE transaction: any new categories the OWNER confirmed,
-- then the expense rows, and the entry confirmed (a double tap does nothing twice).
-- Only the bot may run it.
-- =====================================================================

begin;

-- p_expenses: [{amount, category, notes, date}]; p_new_categories: category names to create first
-- Returns null if already saved, else {"ids": [...]}
create or replace function public.save_expense(p_business_id bigint, p_pending_id bigint, p_user_id bigint,
                                               p_expenses jsonb, p_new_categories text[], p_source_message_id text)
returns jsonb language plpgsql as $$
declare
  e jsonb;
  c text;
  v_id bigint;
  v_ids bigint[] := '{}';
begin
  update public.pending_entries set status = 'confirmed'
   where id = p_pending_id and business_id = p_business_id and user_id = p_user_id and status = 'awaiting';
  if not found then return null; end if;
  foreach c in array coalesce(p_new_categories, '{}') loop
    insert into public.expense_categories (business_id, name) values (p_business_id, c) on conflict do nothing;
  end loop;
  for e in select * from jsonb_array_elements(p_expenses) loop
    if (e->>'amount')::numeric is null or (e->>'amount')::numeric <= 0 then raise exception 'expense amount must be positive'; end if;
    insert into public.expenses (business_id, date, amount, category, paid_by_user_id, notes, source_message_id)
    values (p_business_id, coalesce((e->>'date')::date, public.ist_today()), (e->>'amount')::numeric,
            coalesce(nullif(e->>'category', ''), 'other'), p_user_id, nullif(e->>'notes', ''), p_source_message_id)
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return jsonb_build_object('ids', to_jsonb(v_ids));
end $$;

revoke execute on function public.save_expense(bigint, bigint, bigint, jsonb, text[], text) from public, anon, authenticated;
grant execute on function public.save_expense(bigint, bigint, bigint, jsonb, text[], text) to service_role;

commit;
