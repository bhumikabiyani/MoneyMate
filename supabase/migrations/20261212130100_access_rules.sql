-- Access rules (issue #3, docs/API_CONTRACT.md §5).
--
-- 1. Helper functions live in the `private` schema, which the Data API doesn't
--    expose. They are SECURITY DEFINER with an empty search_path so policies can
--    check membership without recursing through RLS.
-- 2. Every public table has RLS enabled. Policies apply to `authenticated` only:
--    `anon` has no grants and no policies, so nothing is readable signed out.
-- 3. Table and column grants limit what each role can do at all; policies
--    limit which rows.

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- Is the signed-in user an active member of the space?
create function private.is_space_member(p_space_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.space_members m
    where m.space_id = p_space_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  );
$$;

-- The signed-in user's role in the space, or null if not an active member.
create function private.space_role(p_space_id uuid)
returns public.member_role
language sql stable security definer set search_path = ''
as $$
  select m.role from public.space_members m
  where m.space_id = p_space_id
    and m.user_id = (select auth.uid())
    and m.status = 'active';
$$;

-- Can the signed-in user see this profile? Their own, or anyone who has (or
-- had) a membership row in a space where they are an active member.
create function private.can_see_profile(p_profile_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_profile_id = (select auth.uid())
      or exists (
        select 1
        from public.space_members mine
        join public.space_members theirs on theirs.space_id = mine.space_id
        where mine.user_id = (select auth.uid())
          and mine.status = 'active'
          and theirs.user_id = p_profile_id
      );
$$;

-- Is the space archived? (false if it doesn't exist)
create function private.is_space_archived(p_space_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select s.is_archived from public.spaces s where s.id = p_space_id), false);
$$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Grants: start from nothing, then add exactly what the contract allows.
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on
  public.profiles, public.spaces, public.space_members, public.categories,
  public.expenses, public.expense_splits, public.settlements,
  public.savings, public.budgets, public.push_tokens
to authenticated;

grant update (display_name, avatar, usage_intent, onboarding_completed_at) on public.profiles to authenticated;
grant update (name, kind, archived_at) on public.spaces to authenticated;
grant insert (space_id, name, icon, created_by) on public.categories to authenticated;
grant delete on public.categories to authenticated;
grant delete on public.expenses, public.settlements to authenticated;
grant insert, update, delete on public.savings, public.budgets to authenticated;
grant insert (user_id, token, platform), delete on public.push_tokens to authenticated;
grant update (last_seen_at) on public.push_tokens to authenticated;
-- space_invitations: no client grants at all (Edge Functions use the service role).

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.spaces            enable row level security;
alter table public.space_members     enable row level security;
alter table public.space_invitations enable row level security;
alter table public.categories        enable row level security;
alter table public.expenses          enable row level security;
alter table public.expense_splits    enable row level security;
alter table public.settlements       enable row level security;
alter table public.savings           enable row level security;
alter table public.budgets           enable row level security;
alter table public.push_tokens       enable row level security;

-- profiles -------------------------------------------------------------------
create policy profiles_select on public.profiles
  for select to authenticated
  using (private.can_see_profile(id));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and deleted_at is null)
  with check (id = (select auth.uid()) and deleted_at is null);

-- spaces ---------------------------------------------------------------------
create policy spaces_select_member on public.spaces
  for select to authenticated
  using (private.is_space_member(id));

create policy spaces_update_admin on public.spaces
  for update to authenticated
  using (type = 'shared' and private.space_role(id) in ('owner', 'admin'))
  with check (type = 'shared' and private.space_role(id) in ('owner', 'admin'));

-- space_members --------------------------------------------------------------
create policy space_members_select_member on public.space_members
  for select to authenticated
  using (private.is_space_member(space_id));

-- space_invitations: RLS on, no policies -> no client access.

-- categories -----------------------------------------------------------------
create policy categories_select on public.categories
  for select to authenticated
  using (space_id is null or private.is_space_member(space_id));

create policy categories_insert_member on public.categories
  for insert to authenticated
  with check (
    space_id is not null
    and created_by = (select auth.uid())
    and private.is_space_member(space_id)
  );

-- Deleting a category that an expense, saving or budget still uses fails on
-- the foreign key (no cascade), which keeps the "only if unused" rule.
create policy categories_delete on public.categories
  for delete to authenticated
  using (
    space_id is not null
    and (
      (created_by = (select auth.uid()) and private.is_space_member(space_id))
      or private.space_role(space_id) in ('owner', 'admin')
    )
  );

-- expenses / expense_splits / settlements --------------------------------------
create policy expenses_select_member on public.expenses
  for select to authenticated
  using (private.is_space_member(space_id));

create policy expenses_delete on public.expenses
  for delete to authenticated
  using (
    not private.is_space_archived(space_id)
    and (
      (created_by = (select auth.uid()) and private.is_space_member(space_id))
      or private.space_role(space_id) in ('owner', 'admin')
    )
  );

create policy expense_splits_select_member on public.expense_splits
  for select to authenticated
  using (private.is_space_member(space_id));

create policy settlements_select_member on public.settlements
  for select to authenticated
  using (private.is_space_member(space_id));

create policy settlements_delete on public.settlements
  for delete to authenticated
  using (
    not private.is_space_archived(space_id)
    and (
      (created_by = (select auth.uid()) and private.is_space_member(space_id))
      or private.space_role(space_id) in ('owner', 'admin')
    )
  );

-- savings / budgets: private to the owner. The category must be one the user
-- can see (a built-in, or a custom category of one of their spaces): the
-- subquery runs under the caller's categories policy.
create policy savings_own on public.savings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.categories c where c.id = category_id)
  );

create policy budgets_own on public.budgets
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.categories c where c.id = category_id)
  );

-- push_tokens ------------------------------------------------------------------
create policy push_tokens_own on public.push_tokens
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
