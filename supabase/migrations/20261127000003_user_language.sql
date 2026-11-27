-- =====================================================================
-- Step 3.3b: reply language per user.
-- language:        which language the bot replies in (input can be any language)
-- language_chosen: false until the user picks one; the bot then asks on their next message
-- held_message:    the first message, kept while the user picks a language,
--                  then handled automatically (so nothing has to be resent)
-- =====================================================================
alter table public.users
  add column language text not null default 'hinglish'
    check (language in ('hinglish', 'english', 'hindi')),
  add column language_chosen boolean not null default false,
  add column held_message jsonb;
