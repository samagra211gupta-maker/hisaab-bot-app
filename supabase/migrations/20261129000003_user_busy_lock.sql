-- =====================================================================
-- One message per user at a time (bug 28 Nov: a button tap and a typed
-- "5" were handled at the same moment and got two contradictory replies).
-- The bot sets busy_until while it handles a user's message; the next
-- message from that user waits until it is done (or the time has passed).
-- Only ADDS a column: existing rows and code are not affected.
-- =====================================================================
alter table public.users add column busy_until timestamptz not null default 'epoch';
