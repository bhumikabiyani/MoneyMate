-- Built-in categories (space_id null): the same ids, names and icons as
-- DEFAULT_CATEGORIES in src/utils/constants.ts. A migration rather than seed
-- data, because every environment needs them.
insert into public.categories (id, name, icon) values
  ('food',            'Food',            '🍔'),
  ('online_grocery',  'Online Grocery',  '📦'),
  ('offline_grocery', 'Offline Grocery', '🛒'),
  ('shopping',        'Shopping',        '🛍️'),
  ('travel',          'Travel',          '✈️'),
  ('entertainment',   'Entertainment',   '🎬'),
  ('bills',           'Bills',           '💵'),
  ('health',          'Health',          '🏥'),
  ('home',            'Home',            '🏠'),
  ('other',           'Other',           '🏷️');
