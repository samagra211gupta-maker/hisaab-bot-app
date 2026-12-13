-- 2026-12-13 (pg_cron only, no tables):
--  * Demo Shop refilled once now with its GST bills (it is refilled every night anyway)
--  * the nightly learning report: 22:30 IST (17:00 UTC), after the owners' 9 PM report.
--    It groups the day's learning signals with the cheap AI and saves a report for the founder's
--    admin page. Suggestions only: it never changes code or data.
select public.reset_demo_shop();

select cron.schedule('learning-report', '0 17 * * *', $job$
  select net.http_post(
    url := 'https://bblczmjfeocphnmdjtzu.supabase.co/functions/v1/scheduler/learning',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$job$);
