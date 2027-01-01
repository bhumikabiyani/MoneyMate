-- Triggers (issue #3): updated_at, signup, and the ownership rule.

-- -----------------------------------------------------------------------------
-- updated_at
-- -----------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger spaces_updated_at before update on public.spaces
  for each row execute function private.set_updated_at();
create trigger expenses_updated_at before update on public.expenses
  for each row execute function private.set_updated_at();
create trigger budgets_updated_at before update on public.budgets
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Signup: every new auth user gets a profile (display_name null until
-- onboarding) and exactly one personal space, which they own.
-- -----------------------------------------------------------------------------
create function private.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_space_id uuid;
begin
  insert into public.profiles (id) values (new.id);

  insert into public.spaces (type, name, created_by)
  values ('personal', 'Personal', new.id)
  returning id into v_space_id;

  insert into public.space_members (space_id, user_id, role)
  values (v_space_id, new.id, 'owner');

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- -----------------------------------------------------------------------------
-- Ownership rule (docs/API_CONTRACT.md §4), checked at commit:
--   * a space with at least one active member has exactly one active owner;
--   * a space with no active members has no owner and is archived.
-- The unique index space_members_one_owner already prevents two owners at
-- once; this catches "no owner" and "empty but not archived".
-- -----------------------------------------------------------------------------
create function private.check_space_ownership()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_space_id    uuid;
  v_archived_at timestamptz;
  v_members     int;
  v_owners      int;
begin
  if tg_table_name = 'spaces' then
    v_space_id := coalesce(new.id, old.id);
  else
    v_space_id := coalesce(new.space_id, old.space_id);
  end if;

  select s.archived_at into v_archived_at from public.spaces s where s.id = v_space_id;
  if not found then
    return null;  -- the space itself was deleted (account deletion of a personal space)
  end if;

  select count(*) filter (where m.status = 'active'),
         count(*) filter (where m.status = 'active' and m.role = 'owner')
    into v_members, v_owners
  from public.space_members m
  where m.space_id = v_space_id;

  if v_members > 0 and v_owners <> 1 then
    raise exception using
      errcode = '23514',
      message = 'space_ownership_rule',
      detail = format('space %s has %s active members and %s active owners', v_space_id, v_members, v_owners);
  end if;

  if v_members = 0 and v_archived_at is null then
    raise exception using
      errcode = '23514',
      message = 'space_ownership_rule',
      detail = format('space %s has no active members but is not archived', v_space_id);
  end if;

  return null;
end;
$$;

create constraint trigger space_members_ownership_rule
  after insert or update or delete on public.space_members
  deferrable initially deferred
  for each row execute function private.check_space_ownership();

create constraint trigger spaces_ownership_rule
  after insert or update of archived_at on public.spaces
  deferrable initially deferred
  for each row execute function private.check_space_ownership();

revoke all on all functions in schema private from public;
grant execute on function
  private.is_space_member(uuid), private.space_role(uuid),
  private.can_see_profile(uuid), private.is_space_archived(uuid)
to authenticated, service_role;
