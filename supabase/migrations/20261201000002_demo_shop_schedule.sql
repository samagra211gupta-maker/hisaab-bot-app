-- Demo Shop: fill it now, and refill it every night at 02:00 IST (20:30 UTC) with fresh fictional data.
-- (Separate file: the throwaway test database has no pg_cron and skips *_schedule files.)
select public.reset_demo_shop();
select cron.schedule('demo-shop-reset', '30 20 * * *', $job$ select public.reset_demo_shop(); $job$);
