begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Synthetic users and spaces. Each scenario runs in this rolled-back transaction.
create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('15000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid;
$$;
insert into auth.users(id) select pg_temp.uid(i) from generate_series(1,5) i;
update public.profiles set display_name='Example', usage_intent='roommates', avatar='X'
  where id=pg_temp.uid(1);
insert into public.spaces(id,type,kind,name,created_by)
  select pg_temp.uid(i),'shared','friends','Deletion test',pg_temp.uid(1)
  from generate_series(11,15) i;
insert into public.space_members(space_id,user_id,role,joined_at)
  select pg_temp.uid(i),pg_temp.uid(1),'owner',now() from generate_series(11,15) i;
insert into public.space_members(space_id,user_id,role,joined_at) values
  (pg_temp.uid(11), pg_temp.uid(2), 'member','2020-01-01'),
  (pg_temp.uid(11), pg_temp.uid(3), 'admin', '2022-01-01'),
  (pg_temp.uid(11), pg_temp.uid(4), 'admin', '2022-01-01'),
  (pg_temp.uid(11), pg_temp.uid(5), 'admin', '2023-01-01'),
  (pg_temp.uid(12), pg_temp.uid(2), 'member','2021-01-01'),
  (pg_temp.uid(12), pg_temp.uid(3), 'member','2020-01-01'),
  (pg_temp.uid(14), pg_temp.uid(2), 'member','2021-01-01'),
  (pg_temp.uid(15), pg_temp.uid(5), 'member','2021-01-01');
select set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
select public.change_role(pg_temp.uid(14),pg_temp.uid(2),'owner');

insert into public.space_invitations(space_id,created_by,token_hash,code_hash,expires_at)
  select pg_temp.uid(11),pg_temp.uid(i),'pending-'||i,'code-'||i,now()+interval '1 hour'
  from generate_series(1,3,2) i;
insert into private.edge_limits(bucket, subject, hits) values
  ('redeem',pg_temp.uid(1),array[now()]), ('revoke',pg_temp.uid(1),array[now()]),
  ('notify',pg_temp.uid(1),array[now()]), ('notify',pg_temp.uid(3),array[now()]),
  ('create',pg_temp.uid(11),array[now()]);
insert into public.budgets(user_id,category_id,monthly_limit)
  select pg_temp.uid(i),'food',500 from generate_series(1,2) i;
insert into public.savings(user_id,category_id,title,amount_saved,date)
  select pg_temp.uid(i),'food','Test',20,now() from generate_series(1,2) i;
insert into public.push_tokens(user_id,token,platform)
  select pg_temp.uid(i),'synthetic-'||i,'android' from generate_series(1,2) i;
insert into private.push_receipts(ticket,device,recipient,seen)
  select token,id,user_id,last_seen_at from public.push_tokens where token in ('synthetic-1','synthetic-2');
insert into private.push_receipts(ticket,device,recipient,seen)
  select 'old-device',id,pg_temp.uid(1),last_seen_at from public.push_tokens where token='synthetic-2';
insert into public.categories(id,space_id,name,icon,created_by)
  select 'private-test',id,'Example','X',created_by from public.spaces
  where created_by=pg_temp.uid(1) and type='personal';
insert into public.expenses(id,space_id,title,amount,paid_by,category_id,date,client_request_id,created_by)
  select pg_temp.uid(20),space_id,'Private',10,created_by,id,now(),gen_random_uuid(),created_by
  from public.categories where id='private-test';
insert into public.expense_splits(expense_id,space_id,user_id,amount_owed)
  select id,space_id,paid_by,amount from public.expenses where id=pg_temp.uid(20);

-- Shared entries include both an ordinary member and the original owner.
insert into public.expenses(id,space_id,title,amount,paid_by,category_id,date,client_request_id,created_by)
  values(pg_temp.uid(21),pg_temp.uid(11),'Shared',80,pg_temp.uid(1),'food',now(),gen_random_uuid(),pg_temp.uid(1));
insert into public.expense_splits(expense_id,space_id,user_id,amount_owed) values
  (pg_temp.uid(21),pg_temp.uid(11),pg_temp.uid(2),50),
  (pg_temp.uid(21),pg_temp.uid(11),pg_temp.uid(3),30);
insert into public.settlements(space_id,paid_by,paid_to,amount,date,created_by,client_request_id)
  values(pg_temp.uid(11),pg_temp.uid(2),pg_temp.uid(1),15,now(),pg_temp.uid(2),gen_random_uuid());
create temporary view ledger as
  select 'expense' as kind,to_jsonb(e) as data from public.expenses e where space_id=pg_temp.uid(11)
  union all select 'split',to_jsonb(s) from public.expense_splits s where space_id=pg_temp.uid(11)
  union all select 'settlement',to_jsonb(t) from public.settlements t where space_id=pg_temp.uid(11);
create temp table original as select * from ledger;

select ok(not has_function_privilege('authenticated','public.edge_account_delete(uuid)','execute')
  and not has_function_privilege('anon','public.edge_account_delete(uuid)','execute'),'only server can invoke deletion');
-- A failure at the very last update must undo all earlier changes.
create function pg_temp.stop_cleanup() returns trigger language plpgsql as $$
begin
  raise exception 'simulated_failure';
end;
$$;
create trigger stop_cleanup before update of deleted_at on public.profiles
  for each row execute function pg_temp.stop_cleanup();
select throws_ok($$select public.edge_account_delete(pg_temp.uid(1))$$,
  'P0001','simulated_failure','cleanup is atomic');
drop trigger stop_cleanup on public.profiles;
select ok(exists(select from public.space_members where space_id=pg_temp.uid(11)
    and user_id=pg_temp.uid(1) and status='active' and role='owner')
  and exists(select from public.expenses where id=pg_temp.uid(20))
  and exists(select from public.push_tokens where token='synthetic-1')
  and exists(select from public.space_invitations where token_hash='pending-1' and revoked_at is null),
  'rollback restores ownership, personal data, device and invitation');
set local role service_role;
select ok(not public.edge_account_delete(pg_temp.uid(999)), 'unknown profile cannot authorize an Auth deletion');
select ok(public.edge_account_delete(pg_temp.uid(1)), 'service role deletes owner');
reset role;
set constraints all immediate;
set constraints all deferred;
select is((select user_id from public.space_members where space_id=pg_temp.uid(11) and role='owner' and status='active'),
  pg_temp.uid(3),'earliest admin wins ahead of older member with user ID as tiebreak');
select is((select user_id from public.space_members where space_id=pg_temp.uid(12) and role='owner' and status='active'),
  pg_temp.uid(3),'earliest member wins without admins');
select ok((select is_archived from public.spaces where id=pg_temp.uid(13))
  and not exists(select from public.space_members where space_id=pg_temp.uid(13) and status='active'),
  'sole owner leaves archived space with no active members');
select is((select user_id from public.space_members where space_id=pg_temp.uid(14) and role='owner' and status='active'),
  pg_temp.uid(2),'existing ownership transfer survives deletion');
select ok(not exists(select from public.space_members where user_id=pg_temp.uid(1) and status='active'),
  'all memberships retired');
select ok((select revoked_at is not null from public.space_invitations where token_hash='pending-1')
  and (select revoked_at is null from public.space_invitations where token_hash='pending-3'),
  'only departing inviter loses pending link');
select ok(not exists(select from public.spaces where type='personal' and created_by=pg_temp.uid(1))
  and not exists(select from public.categories where id='private-test')
  and not exists(select from public.expenses where id=pg_temp.uid(20))
  and not exists(select from public.expense_splits where expense_id=pg_temp.uid(20)),
  'personal history and custom categories removed');
select ok(not exists(select from private.edge_limits where subject=pg_temp.uid(1))
  and exists(select from private.edge_limits where subject=pg_temp.uid(3) and bucket='notify')
  and exists(select from private.edge_limits where subject=pg_temp.uid(11) and bucket='create'),
  'only user-scoped quota timestamps are removed');
select ok(not exists(select from public.budgets where user_id=pg_temp.uid(1))
  and not exists(select from public.savings where user_id=pg_temp.uid(1))
  and not exists(select from public.push_tokens where user_id=pg_temp.uid(1))
  and not exists(select from private.push_receipts where ticket in ('synthetic-1','old-device')),
  'private records and receipt removed');
select ok(exists(select from public.budgets where user_id=pg_temp.uid(2))
  and exists(select from public.savings where user_id=pg_temp.uid(2))
  and exists(select from public.push_tokens where user_id=pg_temp.uid(2))
  and exists(select from private.push_receipts where ticket='synthetic-2'),
  'other private records survive');
select ok((select display_name is null and avatar='🙂' and usage_intent is null and deleted_at is not null
  from public.profiles where id=pg_temp.uid(1)), 'profile de-identified');
select set_eq('table ledger','table original','owner deletion preserves all balance inputs exactly');
select ok(exists(select from auth.users where id=pg_temp.uid(1)), 'Auth cleanup waits for commit');
create temp table prior as select * from public.profiles where id=pg_temp.uid(1);
select ok(public.edge_account_delete(pg_temp.uid(1)), 'retry returns success');
select results_eq('select * from public.profiles where id=pg_temp.uid(1)','table prior','retry preserves original timestamps');
set local role authenticated;
select is((select count(*) from public.profiles),0::bigint,'stale JWT cannot see any profile');
select throws_ok($$select public.create_space('Again','friends')$$,'MM001','not_authenticated','stale JWT cannot create spaces');
reset role;
delete from auth.users where id=pg_temp.uid(1);
select ok(public.edge_account_delete(pg_temp.uid(2)), 'ordinary member leaves space 11');
delete from auth.users where id=pg_temp.uid(2);
select set_eq('table ledger','table original','both Auth deletions preserve exact shared ledger');
select set_config('request.jwt.claim.sub',pg_temp.uid(3)::text,true);
set local role authenticated;
select is((select count(*) from public.profiles where id in (pg_temp.uid(1),pg_temp.uid(2))
  and deleted_at is not null and display_name is null),2::bigint,'remaining member sees both deleted profiles');
select is((select sum(amount_owed) from public.expense_splits where space_id=pg_temp.uid(11) and user_id=auth.uid()),
  30::numeric,'remaining member still owes the same amount');
reset role;
set constraints all immediate;
select * from finish();
rollback;
