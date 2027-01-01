-- Seeded Asha owns Flat 4B, Ben is a member, Chen is an outsider.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
create function pg_temp.person(n text) returns uuid language sql as $$
  select ('00000000-0000-4000-a000-00000000000' || n)::uuid
$$;
create function pg_temp.flat() returns uuid language sql as $$
  select '00000000-0000-4000-b000-000000000001'::uuid
$$;
create function pg_temp.make(n text, k int, r text default 'member') returns jsonb language sql as $$
  select public.edge_invite(pg_temp.person(n),'create',jsonb_build_object('space_id',pg_temp.flat(),
    'role',r,'hours',72,'token_hash',lpad(k::text,64,'a'),'code_hash',lpad(k::text,64,'b')))
$$;
create function pg_temp.use_invite(n text, k int, action text default 'accept') returns jsonb language sql as $$
  select public.edge_invite(pg_temp.person(n),action,jsonb_build_object('code_hash',lpad(k::text,64,'b')))
$$;
select ok(not exists(select from pg_proc p join pg_namespace n on p.pronamespace=n.oid
  where n.nspname='public' and proname like 'edge_%' and
   (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute')
    or not has_function_privilege('service_role',p.oid,'execute'))),'only service role can call edge RPCs');
select ok(not has_table_privilege('authenticated','private.push_receipts','select'),'receipt queue is private');
select is(pg_temp.make('b',1)->>'error','forbidden_role','member cannot invite');
select is(pg_temp.make('c',1)->>'error','not_member','outsider cannot invite');
select is(pg_temp.make('a',1,'owner')->>'error','invalid_input','cannot offer ownership');
select is(public.edge_invite(pg_temp.person('a'),'create',jsonb_build_object('space_id',
  (select id from public.spaces where type='personal' and created_by=pg_temp.person('a'))))->>'error',
  'personal_space_restricted','personal space cannot be shared');
update public.space_members set role='admin' where space_id=pg_temp.flat() and user_id=pg_temp.person('b');
select is(pg_temp.make('b',1,'admin')->>'error','forbidden_role','admin cannot appoint admin');
select ok(pg_temp.make('b',1) ? 'invitation_id','admin may invite member');
update public.space_members set role='member' where space_id=pg_temp.flat() and user_id=pg_temp.person('b');
select is(pg_temp.use_invite('c',1)->>'error','invitation_revoked','demotion retires issued links');
select ok(pg_temp.make('a',2) ? 'invitation_id','create link');
select is(pg_temp.make('a',2)->>'error','collision','never reuse code on collision');
update public.space_invitations set expires_at=now()-interval '1 second' where code_hash=lpad('2',64,'b');
select is(pg_temp.use_invite('c',2)->>'error','invitation_expired','expired link cannot join');
select is(pg_temp.use_invite('c',2,'preview')->>'error','invitation_expired','expired preview');
create temp table link as select pg_temp.make('a',3)->'invitation_id' as id;
select is(public.edge_invite(pg_temp.person('b'),'revoke',jsonb_build_object('invitation_id',id))->>'error',
  'invitation_invalid','ordinary member cannot discover a link by revoking it') from link;
select is(public.edge_invite(pg_temp.person('c'),'revoke',jsonb_build_object('invitation_id',id)),
  public.edge_invite(pg_temp.person('c'),'revoke',jsonb_build_object('invitation_id',gen_random_uuid())),
  'outsider sees identical responses for missing and inaccessible invitations') from link;
select is(public.edge_invite(pg_temp.person('a'),'revoke',jsonb_build_object('invitation_id',id)),
  '{"revoked":true}'::jsonb,'revoke is idempotent') from link,generate_series(1,2);
select is(pg_temp.use_invite('c',3)->>'error','invitation_revoked','cannot accept revoked link');
select ok(pg_temp.make('a',4,'admin') ? 'invitation_id','owner can invite admin');
select is(pg_temp.use_invite('b',4)->>'error','already_member','active member cannot self-promote');
update public.spaces set archived_at=now() where id=pg_temp.flat();
select is(pg_temp.use_invite('c',4)->>'error','space_archived','archived space blocks acceptance');
select is(pg_temp.use_invite('c',4,'preview')->>'error','space_archived','archive blocks preview');
update public.spaces set archived_at=null where id=pg_temp.flat();
select is(pg_temp.use_invite('c',4,'preview')->>'member_count','2','preview without joining');
select is(public.edge_invite(pg_temp.person('c'),'accept',jsonb_build_object('token_hash',lpad('4',64,'a'))),
  jsonb_build_object('space_id',pg_temp.flat(),'role','admin'),'token grants exact role and space');
select is(pg_temp.use_invite('c',4)->>'error','invitation_used','token consumes code too');
select is(public.edge_invite(pg_temp.person('a'),'revoke',jsonb_build_object('invitation_id',
  (select id from public.space_invitations where token_hash=lpad('4',64,'a'))))->>'error','invitation_used','cannot revoke accepted invitation');
select ok(pg_temp.make('a',5) ? 'invitation_id','invite predates removal');
update public.space_members set status='removed',left_at=now() where space_id=pg_temp.flat() and user_id=pg_temp.person('c');
select is(pg_temp.use_invite('c',5)->>'error','invitation_invalid','old invite cannot undo removal');
select ok(pg_temp.make('a',6) ? 'invitation_id','new invitation');
select is(pg_temp.use_invite('c',6)->>'role','member','reactivation uses new role');
select ok(exists(select from public.space_members where space_id=pg_temp.flat() and user_id=pg_temp.person('c')
  and status='active' and left_at is null and role='member'),'reactivation clears departure');

delete from private.edge_limits where bucket='redeem';
select is((select count(*) from generate_series(1,30) i
  where pg_temp.use_invite('b',100+i,'preview')->>'error'='invitation_invalid'),30::bigint,'invalid guesses consume quota');
select is(pg_temp.use_invite('b',200)->>'error','rate_limited','accept and preview share quota');
update private.edge_limits set hits=array[now()-interval '61 minutes'] where bucket='redeem';
select is(pg_temp.use_invite('b',200)->>'error','invitation_invalid','old hits expire');
-- Simulate a previously registered device whose profile is now inactive.
insert into public.push_tokens(user_id,token,platform)
  select pg_temp.person(n),'ExpoPushToken['||n||']','android' from unnest(array['a','b','c']) n;
update public.profiles set display_name=null,usage_intent=null,deleted_at=now() where id=pg_temp.person('c');
select is(pg_temp.use_invite('c',6)->>'error','not_authenticated','deleted profile cannot redeem');

set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-4000-a000-00000000000a';
create temp table saved as select gen_random_uuid() as key;
create function pg_temp.save(k uuid) returns uuid language sql as $$
  select (public.create_expense(pg_temp.flat(),'Fare',10,auth.uid(),'food',now(),
    jsonb_build_array(jsonb_build_object('user_id',auth.uid(),'amount_owed',10)),k)).id
$$;
create temp table original as select pg_temp.save(key) as id from saved;
select is((select pg_temp.save(key) from saved),(select id from original),'lost response retries return same expense');
reset role;

-- now() is constant within this test. Use a distinct prior edit time.
update public.expenses set updated_at = '2020-01-01 UTC' where id = (select id from original);
create temp table claim as select public.edge_claim_push(pg_temp.person('a'),pg_temp.flat(),'expense_created',id) as data from original;
select is((select updated_at from public.expenses where id = (select id from original)),
  '2020-01-01 UTC'::timestamptz,'notification claim preserves expense edit time');
update public.expenses set title = 'Edited' where id = (select id from original);
select is((select updated_at from public.expenses where id = (select id from original)),
  now(),'expense edits still update the timestamp');
select ok(not ((data#>'{devices,0}') ? 'token'),'claim does not cache device addresses') from claim;
create function pg_temp.recheck() returns jsonb language sql as $$
  select public.edge_push_batch(pg_temp.person('a'),pg_temp.flat(),data->'devices') from claim
$$;
select is(pg_temp.recheck()#>>'{0,token}','ExpoPushToken[b]','current registration resolves before send');
savepoint before_changes;
update public.push_tokens set last_seen_at=last_seen_at+interval '1 minute' where token='ExpoPushToken[b]';
select is(pg_temp.recheck(),'[]'::jsonb,'skip refreshed registration');
rollback to before_changes;
update public.space_members set status='removed' where space_id=pg_temp.flat() and user_id=pg_temp.person('b');
select is(pg_temp.recheck(),'[]'::jsonb,'skip recipient removed between claim and send');
rollback to before_changes;
update public.profiles set display_name=null,usage_intent=null,deleted_at=now() where id=pg_temp.person('a');
select is(pg_temp.recheck(),'[]'::jsonb,'skip send after caller de-identification');
rollback to before_changes;
update public.profiles set deleted_at=null where id=pg_temp.person('c');
update public.push_tokens set user_id=pg_temp.person('c') where token='ExpoPushToken[b]';
select is(pg_temp.recheck(),'[]'::jsonb,'even another active member cannot inherit a queued registration');
rollback to before_changes;
release savepoint before_changes;
select is(jsonb_array_length(data->'devices'),1,'exclude caller and deleted profile') from claim;
select is(data#>>'{devices,0,user_id}',pg_temp.person('b')::text,'only active peer receives push') from claim;
select is(public.edge_claim_push(pg_temp.person('a'),pg_temp.flat(),'expense_created',id),
  '{"already_notified":true}'::jsonb,'second notification has no devices') from original;
select is(public.edge_claim_push(pg_temp.person('a'),pg_temp.flat(),'settlement_created',id)->>'error',
  'entity_not_found','wrong event cannot claim') from original;
select is(public.edge_claim_push(pg_temp.person('a'),(select id from public.spaces where type='personal'
  and created_by=pg_temp.person('a')),'expense_created',id)->>'error','entity_not_found','reject mismatched space') from original;
select is(public.edge_claim_push(pg_temp.person('c'),pg_temp.flat(),'expense_created',id)->>'error',
  'not_authenticated','deleted profile cannot trigger') from original;
select is(public.edge_claim_push(pg_temp.person('b'),pg_temp.flat(),'settlement_created',id)->>'already_notified',
  'false','settlement claimed once') from public.settlements where space_id=pg_temp.flat() limit 1;
select public.edge_push_results(jsonb_build_array((data#>'{devices,0}')||'{"ticket":"example"}')) from claim;
select is(public.edge_due_receipts(),'[]'::jsonb,'receipts wait for processing');
update private.push_receipts set due=now()-interval '1 minute';
create temp table batch as select public.edge_due_receipts() as items;
select is(items#>>'{0,done}','example','due receipt returned') from batch;
select is(public.edge_due_receipts(),'[]'::jsonb,'receipt is leased once');
update public.push_tokens set user_id=pg_temp.person('a') where token='ExpoPushToken[b]';
select public.edge_push_results(jsonb_build_array((items->0)||'{"invalid":true}')) from batch;
select ok(exists(select from public.push_tokens where token='ExpoPushToken[b]'),'late error leaves reassigned device intact');
select is((select count(*) from private.push_receipts),0::bigint,'completed receipts removed');
select public.edge_push_results(jsonb_build_array(to_jsonb(t)||'{"invalid":true}')) from public.push_tokens t where token='ExpoPushToken[a]';
select ok(not exists(select from public.push_tokens where token='ExpoPushToken[a]'),'invalid current token removed');
-- Exercise full windows without relying on a wall-clock boundary.
insert into private.edge_limits(bucket,subject,hits) values
  ('create',pg_temp.flat(),array_fill(now(),array[20])),
  ('revoke',pg_temp.person('a'),array_fill(now(),array[30])),
  ('notify',pg_temp.person('a'),array_fill(now(),array[60]))
on conflict (bucket,subject) do update set hits=excluded.hits;
select is(pg_temp.make('a',7)->>'error','rate_limited','creation quota is per space');
select is(public.edge_invite(pg_temp.person('a'),'revoke',jsonb_build_object('invitation_id',id))->>'error',
  'rate_limited','revocation quota is enforced') from link;
select is(public.edge_claim_push(pg_temp.person('a'),pg_temp.flat(),'expense_created',id)->>'error',
  'rate_limited','notify quota is enforced') from original;
select is(public.edge_claim_push(pg_temp.person('b'),(select id from public.spaces where type='personal'
  and created_by=pg_temp.person('a')),'expense_created',id)->>'error','not_member','outsider cannot trigger') from original;
select * from finish();
rollback;
