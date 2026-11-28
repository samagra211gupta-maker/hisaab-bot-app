-- =====================================================================
-- Step 2: payments received against dues.
-- receive_payment(): on "✅ Save", ONE transaction: the payment is spread over the
-- given dues OLDEST FIRST (the bot passes them in that order): each due's received
-- amount goes up (status partial / paid) and a payments row records each part. The
-- entry is confirmed (a double tap does nothing twice). Never more than is due: the
-- bot asks first, and anything left over is returned (not saved). Only the bot may run it.
-- =====================================================================

begin;

-- p_payment: {amount, source_message_id, receivable_ids: [oldest first]}
-- Returns null if already saved, else {"parts": [{"receivable_id", "paid", "left"}], "unallocated"}
create or replace function public.receive_payment(p_business_id bigint, p_pending_id bigint, p_user_id bigint, p_payment jsonb)
returns jsonb language plpgsql as $$
declare
  v_left numeric := (p_payment->>'amount')::numeric;
  v_id bigint;
  r public.receivables%rowtype;
  v_pay numeric;
  v_out jsonb := '[]'::jsonb;
begin
  if v_left is null or v_left <= 0 then raise exception 'payment amount must be positive'; end if;
  update public.pending_entries set status = 'confirmed'
   where id = p_pending_id and business_id = p_business_id and user_id = p_user_id and status = 'awaiting';
  if not found then return null; end if;

  for v_id in select (x)::bigint from jsonb_array_elements_text(p_payment->'receivable_ids') as x loop
    exit when v_left <= 0;
    select * into r from public.receivables where id = v_id and business_id = p_business_id for update;
    if not found then raise exception 'due % is not a due of business %', v_id, p_business_id; end if;
    if r.status not in ('pending', 'partial') then continue; end if;
    v_pay := least(v_left, r.amount - r.amount_received);
    if v_pay <= 0 then continue; end if;
    update public.receivables
       set amount_received = amount_received + v_pay,
           status = case when amount_received + v_pay >= amount then 'paid' else 'partial' end
     where id = v_id;
    insert into public.payments (business_id, receivable_id, amount, received_by_user_id, source_message_id)
    values (p_business_id, v_id, v_pay, p_user_id, p_payment->>'source_message_id');
    v_left := v_left - v_pay;
    v_out := v_out || jsonb_build_object('receivable_id', v_id, 'paid', v_pay, 'left', r.amount - r.amount_received - v_pay);
  end loop;
  return jsonb_build_object('parts', v_out, 'unallocated', v_left);
end $$;

revoke execute on function public.receive_payment(bigint, bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.receive_payment(bigint, bigint, bigint, jsonb) to service_role;

commit;
