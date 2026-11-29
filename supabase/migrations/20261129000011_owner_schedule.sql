-- =====================================================================
-- Owner messages on a timetable (IST): 9:30 AM dues due today / overdue, 9:00 PM "aaj ka hisaab".
-- pg_cron calls the `scheduler` Edge Function; the call carries a random password kept in the
-- Supabase Vault as 'cron_secret' (the same value as the function's CRON_SECRET secret), so
-- nobody else can trigger it. Owners only; never customers (see scheduler/index.ts).
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobname) from cron.job where jobname in ('owner-morning-dues', 'owner-nightly-summary');

-- 04:00 UTC = 9:30 AM IST
select cron.schedule('owner-morning-dues', '0 4 * * *', $job$
  select net.http_post(
    url := 'https://bblczmjfeocphnmdjtzu.supabase.co/functions/v1/scheduler/morning',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$job$);

-- 15:30 UTC = 9:00 PM IST
select cron.schedule('owner-nightly-summary', '30 15 * * *', $job$
  select net.http_post(
    url := 'https://bblczmjfeocphnmdjtzu.supabase.co/functions/v1/scheduler/nightly',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$job$);
