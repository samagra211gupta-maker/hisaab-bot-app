-- 2026-12-01 Two Gemini keys: FREE tier first, PAID (prepaid credits) as fallback.
-- ai_usage counts how many calls each key served (calls = free_calls + paid_calls for new rows;
-- rows from before today have only calls). log_ai_usage gets the key kind (default 'paid', so the
-- old 4-argument calls still work).
begin;
alter table public.ai_usage add column if not exists free_calls integer not null default 0;
alter table public.ai_usage add column if not exists paid_calls integer not null default 0;

drop function if exists public.log_ai_usage(bigint, text, bigint, bigint);
create or replace function public.log_ai_usage(p_business_id bigint, p_model text, p_input bigint, p_output bigint, p_key text default 'paid')
returns void language sql as $$
  insert into public.ai_usage (business_id, day, model, calls, input_tokens, output_tokens, free_calls, paid_calls)
  values (p_business_id, public.ist_today(), p_model, 1, coalesce(p_input, 0), coalesce(p_output, 0),
          case when p_key = 'free' then 1 else 0 end, case when p_key = 'free' then 0 else 1 end)
  on conflict (business_id, day, model) do update
    set calls = ai_usage.calls + 1,
        input_tokens = ai_usage.input_tokens + excluded.input_tokens,
        output_tokens = ai_usage.output_tokens + excluded.output_tokens,
        free_calls = ai_usage.free_calls + excluded.free_calls,
        paid_calls = ai_usage.paid_calls + excluded.paid_calls;
$$;
revoke execute on function public.log_ai_usage(bigint, text, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.log_ai_usage(bigint, text, bigint, bigint, text) to service_role;
commit;
