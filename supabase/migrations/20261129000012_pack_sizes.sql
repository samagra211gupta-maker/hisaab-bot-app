-- =====================================================================
-- Pack sizes: "1 peti Bottle = 24". Remembered per item after the bot asks once
-- ("1 peti mein kitne Bottle?") or the owner sets it ("bottle 1 peti = 24").
-- items.pack_sizes: {"peti": 24, "box": 12, ...}
-- users.pack_ask:   the message waiting for that answer {text, wa_id, item_id, unit}
-- =====================================================================
begin;
alter table public.items add column pack_sizes jsonb not null default '{}'::jsonb;
alter table public.users add column pack_ask jsonb;
commit;
