-- =====================================================================
-- Fix: let the bot (service_role) read/write its tables.
-- New Supabase projects no longer auto-grant table access to API roles,
-- so the Edge Function got "permission denied for table messages_log".
-- Only service_role is granted: anon/authenticated (the public keys) still
-- get nothing, and Row Level Security stays on as a second lock.
-- =====================================================================

grant usage on schema public to service_role;

grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Same rights automatically for tables/functions created in later stages
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
