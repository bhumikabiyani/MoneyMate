-- Spaces and membership RPCs (issue #3, docs/API_CONTRACT.md §6), plus the
-- final-signature stubs for the expense RPCs that #5 implements.
--
-- Errors are raised with the contract's SQLSTATE (error.code in supabase-js)
-- and its name as the message (§8).

create function private.fail(p_code text, p_name text)
returns void
language plpgsql set search_path = ''
as $$
begin
  raise exception using errcode = p_code, message = p_name;
end;
$$;

-- The caller's id, or MM001.
create function private.require_user()
returns uuid
language plpgsql set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform private.fail('MM001', 'not_authenticated');
  end if;
  return v_uid;
end;
$$;

-- Checks that the space exists (MM004) and that the caller is an active member
-- (MM002), locks the space row, and returns the caller's role.
create function private.require_member(p_space_id uuid)
returns public.member_role
language plpgsql set search_path = ''
as $$
declare
  v_uid  uuid := private.require_user();
  v_role public.member_role;
begin
  perform 1 from public.spaces s where s.id = p_space_id for update;
  if not found then
    perform private.fail('MM004', 'space_not_found');
  end if;

  select m.role into v_role
  from public.space_members m
  where m.space_id = p_space_id and m.user_id = v_uid and m.status = 'active';
  if not found then
    perform private.fail('MM002', 'not_member');
  end if;

  return v_role;
end;
$$;

-- -----------------------------------------------------------------------------
-- create_space
-- -----------------------------------------------------------------------------
create function public.create_space(p_name text, p_kind public.space_kind)
returns public.spaces
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := private.require_user();
  v_name  text := btrim(coalesce(p_name, ''));
  v_space public.spaces;
begin
  if char_length(v_name) not between 1 and 60 or p_kind is null then
    perform private.fail('MM040', 'invalid_input');
  end if;

  insert into public.spaces (type, kind, name, created_by)
  values ('shared', p_kind, v_name, v_uid)
  returning * into v_space;

  insert into public.space_members (space_id, user_id, role)
  values (v_space.id, v_uid, 'owner');

  return v_space;
end;
$$;

-- -----------------------------------------------------------------------------
-- leave_space
-- -----------------------------------------------------------------------------
create function public.leave_space(p_space_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := private.require_user();
  v_space  public.spaces;
  v_role   public.member_role;
  v_others int;
begin
  v_role := private.require_member(p_space_id);
  select * into v_space from public.spaces s where s.id = p_space_id;

  if v_space.type = 'personal' then
    perform private.fail('MM006', 'personal_space_restricted');
  end if;

  select count(*) into v_others
  from public.space_members m
  where m.space_id = p_space_id and m.status = 'active' and m.user_id <> v_uid;

  if v_role = 'owner' and v_others > 0 then
    perform private.fail('MM007', 'owner_must_transfer');
  end if;

  update public.space_members
     set status = 'left', left_at = now()
   where space_id = p_space_id and user_id = v_uid;

  if v_others = 0 then
    update public.spaces
       set archived_at = coalesce(archived_at, now())
     where id = p_space_id;

    update public.space_invitations
       set revoked_at = now()
     where space_id = p_space_id and accepted_at is null and revoked_at is null;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- remove_member: owner removes anyone but themselves; admin removes members.
-- -----------------------------------------------------------------------------
create function public.remove_member(p_space_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid         uuid := private.require_user();
  v_space       public.spaces;
  v_role        public.member_role;
  v_target_role public.member_role;
begin
  v_role := private.require_member(p_space_id);
  select * into v_space from public.spaces s where s.id = p_space_id;

  if v_space.type = 'personal' then
    perform private.fail('MM006', 'personal_space_restricted');
  end if;
  if v_role = 'member' then
    perform private.fail('MM003', 'forbidden_role');
  end if;

  select m.role into v_target_role
  from public.space_members m
  where m.space_id = p_space_id and m.user_id = p_user_id and m.status = 'active'
  for update;
  if not found then
    perform private.fail('MM031', 'member_not_found');
  end if;

  if p_user_id = v_uid then
    perform private.fail('MM003', 'forbidden_role');  -- use leave_space
  end if;
  if v_role = 'admin' and v_target_role <> 'member' then
    perform private.fail('MM003', 'forbidden_role');
  end if;

  update public.space_members
     set status = 'removed', left_at = now()
   where space_id = p_space_id and user_id = p_user_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- change_role: owner only. p_role = 'owner' transfers ownership and makes the
-- caller an admin, in the same transaction.
-- -----------------------------------------------------------------------------
create function public.change_role(p_space_id uuid, p_user_id uuid, p_role public.member_role)
returns public.space_members
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := private.require_user();
  v_space  public.spaces;
  v_role   public.member_role;
  v_member public.space_members;
begin
  v_role := private.require_member(p_space_id);
  select * into v_space from public.spaces s where s.id = p_space_id;

  if v_space.type = 'personal' then
    perform private.fail('MM006', 'personal_space_restricted');
  end if;
  if v_role <> 'owner' then
    perform private.fail('MM003', 'forbidden_role');
  end if;
  if p_role is null or p_user_id = v_uid then
    perform private.fail('MM032', 'invalid_role');
  end if;

  perform 1 from public.space_members m
  where m.space_id = p_space_id and m.user_id = p_user_id and m.status = 'active'
  for update;
  if not found then
    perform private.fail('MM031', 'member_not_found');
  end if;

  if p_role = 'owner' then
    -- demote first: the unique index allows only one active owner at a time
    update public.space_members set role = 'admin'
     where space_id = p_space_id and user_id = v_uid;
  end if;

  update public.space_members set role = p_role
   where space_id = p_space_id and user_id = p_user_id
  returning * into v_member;

  return v_member;
end;
$$;

-- -----------------------------------------------------------------------------
-- list_space_invitations: pending ones, without secrets. Owner/admin only.
-- -----------------------------------------------------------------------------
create function public.list_space_invitations(p_space_id uuid)
returns table (
  id uuid,
  invited_role public.member_role,
  created_by uuid,
  created_at timestamptz,
  expires_at timestamptz
)
language plpgsql security definer set search_path = ''
as $$
declare
  v_role public.member_role;
begin
  v_role := private.require_member(p_space_id);

  if v_role not in ('owner', 'admin') then
    perform private.fail('MM003', 'forbidden_role');
  end if;

  return query
    select i.id, i.invited_role, i.created_by, i.created_at, i.expires_at
    from public.space_invitations i
    where i.space_id = p_space_id
      and i.accepted_at is null
      and i.revoked_at is null
      and i.expires_at > now()
    order by i.created_at desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Expense RPCs: final signatures, implemented in #5.
-- -----------------------------------------------------------------------------
create function public.create_expense(
  p_space_id uuid,
  p_title text,
  p_amount numeric,
  p_paid_by uuid,
  p_category_id text,
  p_date timestamptz,
  p_splits jsonb,
  p_client_request_id uuid,
  p_notes text default null,
  p_source public.expense_source default 'manual'
) returns public.expenses
language plpgsql security definer set search_path = ''
as $$
-- stub until #5
  -- @plpgsql_check_options: extra_warnings = off
begin
  raise exception using errcode = '0A000', message = 'not_implemented', hint = 'issue #5';
end;
$$;

create function public.update_expense(
  p_expense_id uuid,
  p_title text,
  p_amount numeric,
  p_paid_by uuid,
  p_category_id text,
  p_date timestamptz,
  p_splits jsonb,
  p_notes text default null
) returns public.expenses
language plpgsql security definer set search_path = ''
as $$
-- stub until #5
  -- @plpgsql_check_options: extra_warnings = off
begin
  raise exception using errcode = '0A000', message = 'not_implemented', hint = 'issue #5';
end;
$$;

create function public.create_settlement(
  p_space_id uuid,
  p_paid_by uuid,
  p_paid_to uuid,
  p_amount numeric,
  p_date timestamptz,
  p_client_request_id uuid,
  p_note text default null
) returns public.settlements
language plpgsql security definer set search_path = ''
as $$
-- stub until #5
  -- @plpgsql_check_options: extra_warnings = off
begin
  raise exception using errcode = '0A000', message = 'not_implemented', hint = 'issue #5';
end;
$$;

-- -----------------------------------------------------------------------------
-- Execute grants: RPCs for signed-in users only; private helpers stay internal.
-- -----------------------------------------------------------------------------
revoke all on function
  public.create_space(text, public.space_kind),
  public.leave_space(uuid),
  public.remove_member(uuid, uuid),
  public.change_role(uuid, uuid, public.member_role),
  public.list_space_invitations(uuid),
  public.create_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, uuid, text, public.expense_source),
  public.update_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, text),
  public.create_settlement(uuid, uuid, uuid, numeric, timestamptz, uuid, text)
from public, anon;

grant execute on function
  public.create_space(text, public.space_kind),
  public.leave_space(uuid),
  public.remove_member(uuid, uuid),
  public.change_role(uuid, uuid, public.member_role),
  public.list_space_invitations(uuid),
  public.create_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, uuid, text, public.expense_source),
  public.update_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, text),
  public.create_settlement(uuid, uuid, uuid, numeric, timestamptz, uuid, text)
to authenticated, service_role;

revoke all on function
  private.fail(text, text), private.require_user(), private.require_member(uuid)
from public;
