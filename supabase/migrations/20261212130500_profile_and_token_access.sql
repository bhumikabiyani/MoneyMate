-- A stale JWT can outlive account deletion. Check the caller's profile even
-- when a policy only needs auth.uid(), for example on private budgets.
create function private.is_active_user()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and deleted_at is null
  );
$$;

revoke all on function private.is_active_user() from public, anon;
grant execute on function private.is_active_user() to authenticated, service_role;

-- Restrictive policies apply in addition to each table's existing rules.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'profiles', 'spaces', 'space_members', 'space_invitations', 'categories',
    'expenses', 'expense_splits', 'settlements', 'savings', 'budgets', 'push_tokens'
  ] loop
    execute format(
      'create policy active_caller on public.%I as restrictive for all to authenticated
       using ((select private.is_active_user()))
       with check ((select private.is_active_user()))', table_name
    );
  end loop;
end;
$$;

-- Definer RPCs bypass RLS, so apply the same check at their shared entry point.
create or replace function private.require_user()
returns uuid
language plpgsql set search_path = ''
as $$
begin
  if not private.is_active_user() then
    perform private.fail('MM001', 'not_authenticated');
  end if;
  return auth.uid();
end;
$$;

-- Profiles visible through shared membership expose only display fields.
revoke select on public.profiles from authenticated;
grant select (id, display_name, avatar, deleted_at) on public.profiles to authenticated;

create function public.get_my_profile()
returns public.profiles
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := private.require_user();
begin
  return (select p from public.profiles p where p.id = caller_id);
end;
$$;

-- A device must unregister on sign-out before another account can register it.
revoke insert (user_id, token, platform), update (last_seen_at)
  on public.push_tokens from authenticated;

create function public.register_push_token(p_token text, p_platform public.push_platform)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := private.require_user();
begin
  if nullif(btrim(p_token), '') is null or p_platform is null then
    perform private.fail('MM040', 'invalid_input');
  end if;

  insert into public.push_tokens as existing (user_id, token, platform)
  values (caller_id, btrim(p_token), p_platform)
  on conflict (token) do update
    set last_seen_at = now(), platform = excluded.platform
    where existing.user_id = caller_id;

  if not found then
    perform private.fail('MM003', 'forbidden_role');
  end if;
end;
$$;

revoke all on function public.get_my_profile(),
  public.register_push_token(text, public.push_platform) from public, anon;
grant execute on function public.get_my_profile(),
  public.register_push_token(text, public.push_platform) to authenticated, service_role;

-- The space used for split visibility must match the parent expense.
alter table public.expenses add constraint expenses_id_space_unique unique (id, space_id);
alter table public.expense_splits
  drop constraint expense_splits_expense_id_fkey,
  add constraint expense_splits_expense_space_fkey
    foreign key (expense_id, space_id) references public.expenses (id, space_id) on delete cascade;
