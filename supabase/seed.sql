-- Local development seed (run by `supabase db reset`; never on hosted projects).
-- Synthetic people only. They can't sign in (sign-in is Google only); the data
-- is for browsing in Studio and for SQL experiments. Sign in with your own
-- Google account to get a real user, then add yourself to "Flat 4B" in Studio
-- if you want shared data to look at.

-- Three users. The signup trigger gives each a profile and a personal space.
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'asha@example.test', '{"provider":"google","providers":["google"]}', '{}', now(), now(), now()),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ben@example.test',  '{"provider":"google","providers":["google"]}', '{}', now(), now(), now()),
  ('00000000-0000-4000-a000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'chen@example.test', '{"provider":"google","providers":["google"]}', '{}', now(), now(), now());

update public.profiles set display_name = 'Asha', avatar = '🦊', usage_intent = 'roommates', onboarding_completed_at = now()
 where id = '00000000-0000-4000-a000-00000000000a';
update public.profiles set display_name = 'Ben', avatar = '🐼', usage_intent = 'roommates', onboarding_completed_at = now()
 where id = '00000000-0000-4000-a000-00000000000b';
update public.profiles set display_name = 'Chen', avatar = '🐱', usage_intent = 'just_me', onboarding_completed_at = now()
 where id = '00000000-0000-4000-a000-00000000000c';

-- A shared space: Asha owns it, Ben is a member. Chen is not in it.
insert into public.spaces (id, type, kind, name, created_by)
values ('00000000-0000-4000-b000-000000000001', 'shared', 'roommates', 'Flat 4B', '00000000-0000-4000-a000-00000000000a');

insert into public.space_members (space_id, user_id, role) values
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000a', 'owner'),
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000b', 'member');

insert into public.expenses (id, space_id, title, amount, paid_by, category_id, date, client_request_id, created_by) values
  ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-b000-000000000001', 'Groceries',     1200.00, '00000000-0000-4000-a000-00000000000a', 'offline_grocery', now() - interval '3 days', gen_random_uuid(), '00000000-0000-4000-a000-00000000000a'),
  ('00000000-0000-4000-c000-000000000002', '00000000-0000-4000-b000-000000000001', 'Electricity',    850.50, '00000000-0000-4000-a000-00000000000b', 'bills',           now() - interval '1 day',  gen_random_uuid(), '00000000-0000-4000-a000-00000000000b');

insert into public.expense_splits (expense_id, space_id, user_id, amount_owed) values
  ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000a', 600.00),
  ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000b', 600.00),
  ('00000000-0000-4000-c000-000000000002', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000a', 425.25),
  ('00000000-0000-4000-c000-000000000002', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000b', 425.25);

insert into public.settlements (space_id, paid_by, paid_to, amount, date, note, client_request_id, created_by)
values ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-a000-00000000000a', 100.00, now(), 'Part of groceries', gen_random_uuid(), '00000000-0000-4000-a000-00000000000b');

insert into public.budgets (user_id, category_id, monthly_limit)
values ('00000000-0000-4000-a000-00000000000a', 'food', 5000);
