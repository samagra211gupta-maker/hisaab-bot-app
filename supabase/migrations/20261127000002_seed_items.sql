-- =====================================================================
-- Starting product list (from PRD section 8), names and categories only.
-- Cost price, selling price, stock and warning/reorder levels are set by
-- the owner in Stage 4. Re-running this does nothing (on conflict).
-- =====================================================================
insert into public.items (name, category, unit) values
  ('White Mug', 'mug',      'pcs'),
  ('Magic Mug', 'mug',      'pcs'),
  ('Bottle',    'bottle',   'pcs'),
  ('Keychain',  'keychain', 'pcs'),
  ('Thermos',   'thermos',  'pcs')
on conflict (name) do nothing;
