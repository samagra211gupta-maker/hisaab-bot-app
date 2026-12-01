-- Reset backups are kept 30 days: every night at 03:00 IST (21:30 UTC) older backups lose their data
-- (the row stays as the log of who reset and when). Separate file: no pg_cron in the test database.
select cron.schedule('reset-backup-purge', '30 21 * * *', $job$
  update public.business_backups set data = null where expires_at < now() and data is not null;
$job$);
