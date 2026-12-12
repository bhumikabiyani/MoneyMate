-- Push tokens: a device belongs to whoever registers it last, with limits.
--
-- A push token is only known to the device it was issued to (clients can't
-- read other users' tokens), so presenting it is proof of holding the device.
-- If the previous account's sign-out cleanup never ran (offline, crash, app
-- data cleared), refusing the new account would leave the phone stuck: the new
-- user gets no pushes and the old account's pushes keep arriving on it. So the
-- latest registration takes the token over.

-- Expo tokens are ~45 characters and raw FCM/APNs tokens stay well under 255.
alter table public.push_tokens
  add constraint push_tokens_token_length check (char_length(token) between 1 and 255);

create or replace function public.register_push_token(p_token text, p_platform public.push_platform)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id  uuid := private.require_user();
  v_token    text := btrim(coalesce(p_token, ''));
  max_tokens constant int := 10;
begin
  if char_length(v_token) not between 1 and 255 or p_platform is null then
    perform private.fail('MM040', 'invalid_input');
  end if;

  -- Serialize registrations per user so the cap below holds under concurrency.
  perform pg_advisory_xact_lock(hashtextextended('push_tokens:' || caller_id::text, 0));

  insert into public.push_tokens as existing (user_id, token, platform, last_seen_at)
  values (caller_id, v_token, p_platform, clock_timestamp())
  on conflict (token) do update
    set user_id      = excluded.user_id,
        platform     = excluded.platform,
        created_at   = case when existing.user_id = excluded.user_id then existing.created_at else now() end,
        last_seen_at = excluded.last_seen_at;

  -- Keep each user's most recently seen devices; drop the stalest beyond the cap.
  delete from public.push_tokens t
  where t.user_id = caller_id
    and t.id in (
      select t2.id from public.push_tokens t2
      where t2.user_id = caller_id
      order by t2.last_seen_at desc, t2.id
      offset max_tokens
    );
end;
$$;
