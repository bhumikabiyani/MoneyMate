-- The profile primary key is the durable per-account idempotency key.
-- Keep the original ID as a receipt, independent of later membership changes.
-- No reverse FK to spaces: profiles are restored first during recovery.
alter table public.profiles add column onboarding_shared_space_id uuid;
revoke update (usage_intent, onboarding_completed_at) on public.profiles from authenticated;

create type public.onboarding_result as (
  personal_space_id uuid,
  shared_space_id uuid,
  usage_intent public.usage_intent,
  onboarding_completed_at timestamptz
);

create function public.complete_onboarding(
  p_display_name text,
  p_avatar text,
  p_usage_intent public.usage_intent,
  p_shared_space_name text default null
) returns public.onboarding_result
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := private.require_user();
  result public.onboarding_result;
  kind public.space_kind;
begin
  -- Same lock order as account deletion. Never lock an existing shared
  -- space after locking the profile.
  select s.id into result.personal_space_id
    from public.spaces s join public.space_members m on m.space_id = s.id
    where s.created_by = caller and s.type = 'personal'
      and m.user_id = caller and m.role = 'owner' and m.status = 'active'
    for update of s, m;

  -- Read the winning transaction's values after any wait, even if this
  -- request supplied different answers. Never overwrite later profile edits.
  select p.usage_intent, p.onboarding_completed_at, p.onboarding_shared_space_id
    into result.usage_intent, result.onboarding_completed_at, result.shared_space_id
    from public.profiles p where p.id = caller and p.deleted_at is null for update;
  if not found then perform private.fail('MM001', 'not_authenticated'); end if;
  if result.personal_space_id is null then perform private.fail('MM004', 'space_not_found'); end if;
  if result.onboarding_completed_at is not null then return result; end if;

  p_display_name := regexp_replace(coalesce(p_display_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  p_avatar := regexp_replace(coalesce(p_avatar, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  p_shared_space_name := regexp_replace(coalesce(p_shared_space_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if char_length(p_display_name) not between 1 and 40
     or char_length(p_avatar) not between 1 and 16
     or p_usage_intent is null
     or (p_usage_intent = 'just_me' and p_shared_space_name <> '')
     or (p_usage_intent <> 'just_me' and char_length(p_shared_space_name) not between 1 and 60)
  then
    perform private.fail('MM040', 'invalid_input');
  end if;

  if p_usage_intent <> 'just_me' then
    kind := case p_usage_intent when 'partner' then 'couple'::public.space_kind
                               else p_usage_intent::text::public.space_kind end;
    result.shared_space_id := (public.create_space(p_shared_space_name, kind)).id;
  end if;

  update public.profiles set display_name = p_display_name, avatar = p_avatar,
    usage_intent = p_usage_intent, onboarding_completed_at = clock_timestamp(),
    onboarding_shared_space_id = result.shared_space_id
    where id = caller
    returning usage_intent, onboarding_completed_at into result.usage_intent, result.onboarding_completed_at;
  return result;
end;
$$;

revoke all on function public.complete_onboarding(text, text, public.usage_intent, text) from public, anon;
grant execute on function public.complete_onboarding(text, text, public.usage_intent, text) to authenticated;
