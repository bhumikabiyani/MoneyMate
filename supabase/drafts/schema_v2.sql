-- =============================================================================
-- MoneyMate schema v2 — DRAFT (issue #2)
-- =============================================================================
-- This file is the agreed data model from docs/API_CONTRACT.md, written as SQL
-- so `src/types/database.ts` can be generated from it (see gen-types.sh).
--
-- It is NOT a migration. Issue #3 turns it into versioned migrations under
-- supabase/migrations/ and adds the RLS policies, helper functions and the
-- signup trigger. Issue #5 implements create_expense / update_expense /
-- create_settlement. Until then every function below is a stub with the final
-- signature that raises `not implemented`.
--
-- Rules for changing it: change docs/API_CONTRACT.md in the same PR, rerun
-- supabase/drafts/gen-types.sh, and get the other developer's review.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.space_type as enum ('personal', 'shared');

-- What a shared space is for. Only used for wording and defaults in the app.
create type public.space_kind as enum ('couple', 'family', 'roommates', 'friends', 'other');

create type public.member_role as enum ('owner', 'admin', 'member');

-- Rows are kept after someone leaves or is removed so old expenses still show
-- their name. Only `active` members can read or write the space.
create type public.member_status as enum ('active', 'left', 'removed');

-- Answer to "How will you use MoneyMate?" in onboarding (#9).
create type public.usage_intent as enum ('just_me', 'partner', 'family', 'roommates');

create type public.expense_source as enum ('manual', 'inbox');

create type public.push_platform as enum ('android', 'ios');

-- -----------------------------------------------------------------------------
-- profiles — one row per auth user, created by a trigger on auth.users (#3).
--
-- Profiles are never deleted. Shared expenses, splits and settlements keep
-- pointing at the profile of whoever took part, so other members' history and
-- balances survive an account deletion. account-delete de-identifies the row
-- (clears name and avatar, sets deleted_at) and deletes the auth user, which is
-- why there is deliberately no foreign key to auth.users here.
-- -----------------------------------------------------------------------------
create table public.profiles (
  id                      uuid primary key,  -- = auth.users.id while the account exists
  display_name            text check (display_name is null or char_length(btrim(display_name)) between 1 and 40),
  avatar                  text not null default '🙂' check (char_length(avatar) between 1 and 16),
  usage_intent            public.usage_intent,
  -- null until onboarding finishes; the app resumes onboarding while it is null
  onboarding_completed_at timestamptz,
  -- set by account-delete; the app shows the profile as "Deleted user"
  deleted_at              timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint profiles_deleted_is_anonymous check (
    deleted_at is null or (display_name is null and usage_intent is null)
  )
);

-- -----------------------------------------------------------------------------
-- spaces — replaces `groups`. Every user has exactly one personal space.
-- `created_by` is history only; who controls a space is space_members.role.
-- No foreign key in this schema cascades from a profile, so nothing a user
-- created in a shared space disappears with them.
-- -----------------------------------------------------------------------------
create table public.spaces (
  id          uuid primary key default gen_random_uuid(),
  type        public.space_type not null,
  kind        public.space_kind,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  currency    char(3) not null default 'INR',
  created_by  uuid not null references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz,
  is_archived boolean generated always as (archived_at is not null) stored not null,
  -- personal spaces have no kind and are never archived
  constraint spaces_personal_shape check (
    type = 'shared' or (kind is null and archived_at is null)
  )
);

create unique index spaces_one_personal_per_user
  on public.spaces (created_by) where type = 'personal';

-- -----------------------------------------------------------------------------
-- space_members
-- -----------------------------------------------------------------------------
create table public.space_members (
  space_id  uuid not null references public.spaces (id) on delete cascade,
  user_id   uuid not null references public.profiles (id),
  role      public.member_role not null default 'member',
  status    public.member_status not null default 'active',
  joined_at timestamptz not null default now(),
  left_at   timestamptz,
  primary key (space_id, user_id),
  constraint space_members_left_at check ((status = 'active') = (left_at is null))
);

create index space_members_user_active
  on public.space_members (user_id) where status = 'active';

-- Ownership invariant (contract §4):
--   * a space with at least one active member has exactly one active owner;
--   * a space with no active members has no owner and is archived.
-- This index gives "at most one"; #3 adds a deferred constraint trigger that
-- checks the full rule at commit, after every membership change.
create unique index space_members_one_owner
  on public.space_members (space_id) where role = 'owner' and status = 'active';

-- -----------------------------------------------------------------------------
-- space_invitations — never readable by clients; only Edge Functions (#6) and
-- list_space_invitations() touch it. Only hashes of the secrets are stored.
-- -----------------------------------------------------------------------------
create table public.space_invitations (
  id           uuid primary key default gen_random_uuid(),
  space_id     uuid not null references public.spaces (id) on delete cascade,
  invited_role public.member_role not null default 'member' check (invited_role <> 'owner'),
  token_hash   text not null unique,  -- sha256 of the link token
  code_hash    text not null unique,  -- sha256 of the short manual code
  created_by   uuid not null references public.profiles (id),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  accepted_by  uuid references public.profiles (id),
  revoked_at   timestamptz,
  constraint space_invitations_single_outcome check (accepted_at is null or revoked_at is null)
);

create index space_invitations_space_pending
  on public.space_invitations (space_id) where accepted_at is null and revoked_at is null;

-- -----------------------------------------------------------------------------
-- categories — built-ins have space_id null; custom ones belong to a space.
-- Text ids so built-ins keep their stable keys ('food', 'travel', ...).
-- -----------------------------------------------------------------------------
create table public.categories (
  id         text primary key default gen_random_uuid()::text,
  space_id   uuid references public.spaces (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 30),
  icon       text not null check (char_length(icon) between 1 and 16),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint categories_builtin_shape check ((space_id is null) = (created_by is null))
);

create unique index categories_unique_name_per_space
  on public.categories (coalesce(space_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)));

-- -----------------------------------------------------------------------------
-- expenses / expense_splits — written only through RPCs (#5)
-- -----------------------------------------------------------------------------
create table public.expenses (
  id                uuid primary key default gen_random_uuid(),
  space_id          uuid not null references public.spaces (id) on delete cascade,
  title             text not null check (char_length(btrim(title)) between 1 and 80),
  amount            numeric(12, 2) not null check (amount > 0),
  paid_by           uuid not null references public.profiles (id),
  category_id       text not null references public.categories (id),
  date              timestamptz not null,
  notes             text check (notes is null or char_length(notes) <= 500),
  source            public.expense_source not null default 'manual',
  client_request_id uuid not null,
  created_by        uuid not null references public.profiles (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- Set once by notify-space when it claims the "created" push for this row,
  -- so a retried save (same client_request_id) never notifies twice. Not
  -- writable by clients; update_expense leaves it alone.
  notified_at       timestamptz,
  constraint expenses_idempotency unique (space_id, created_by, client_request_id)
);

create index expenses_space_date on public.expenses (space_id, date desc, id);

create table public.expense_splits (
  expense_id  uuid not null references public.expenses (id) on delete cascade,
  space_id    uuid not null references public.spaces (id) on delete cascade,  -- copy of expenses.space_id, for RLS and indexing
  user_id     uuid not null references public.profiles (id),
  amount_owed numeric(12, 2) not null check (amount_owed >= 0),
  primary key (expense_id, user_id)
);

create index expense_splits_space_user on public.expense_splits (space_id, user_id);

-- -----------------------------------------------------------------------------
-- settlements — created through create_settlement (#5). No edit path in the
-- beta: a wrong settlement is deleted and recorded again.
-- -----------------------------------------------------------------------------
create table public.settlements (
  id                uuid primary key default gen_random_uuid(),
  space_id          uuid not null references public.spaces (id) on delete cascade,
  paid_by           uuid not null references public.profiles (id),
  paid_to           uuid not null references public.profiles (id),
  amount            numeric(12, 2) not null check (amount > 0),
  date              timestamptz not null,
  note              text check (note is null or char_length(note) <= 200),
  client_request_id uuid not null,
  created_by        uuid not null references public.profiles (id),
  created_at        timestamptz not null default now(),
  notified_at       timestamptz,  -- see expenses.notified_at
  constraint settlements_distinct_people check (paid_by <> paid_to),
  constraint settlements_idempotency unique (space_id, created_by, client_request_id)
);

create index settlements_space_date on public.settlements (space_id, date desc, id);

-- -----------------------------------------------------------------------------
-- savings ("Saved Instead") and budgets — private to their owner
-- -----------------------------------------------------------------------------
create table public.savings (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id),
  title        text not null check (char_length(btrim(title)) between 1 and 80),
  amount_saved numeric(12, 2) not null check (amount_saved > 0),
  category_id  text not null references public.categories (id),
  date         timestamptz not null,
  note         text check (note is null or char_length(note) <= 500),
  created_at   timestamptz not null default now()
);

create index savings_user_date on public.savings (user_id, date desc);

create table public.budgets (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id),
  category_id   text not null references public.categories (id),
  monthly_limit numeric(12, 2) not null check (monthly_limit > 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint budgets_one_per_category unique (user_id, category_id)
);

-- -----------------------------------------------------------------------------
-- push_tokens — readable and writable only by the owning user; Edge Functions
-- read them with the service role. Replaces users.push_token.
-- -----------------------------------------------------------------------------
create table public.push_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id),
  token        text not null unique,
  platform     public.push_platform not null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index push_tokens_user on public.push_tokens (user_id);

-- -----------------------------------------------------------------------------
-- RPCs — final signatures; bodies are stubs until #3 / #5 implement them.
-- Errors use the SQLSTATE codes listed in docs/API_CONTRACT.md (MM001...).
-- -----------------------------------------------------------------------------

create function public.create_space(p_name text, p_kind public.space_kind)
returns public.spaces language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;

create function public.leave_space(p_space_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;

create function public.remove_member(p_space_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;

create function public.change_role(p_space_id uuid, p_user_id uuid, p_role public.member_role)
returns public.space_members language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;

create function public.list_space_invitations(p_space_id uuid)
returns table (
  id uuid,
  invited_role public.member_role,
  created_by uuid,
  created_at timestamptz,
  expires_at timestamptz
) language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;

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
) returns public.expenses language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;

create function public.update_expense(
  p_expense_id uuid,
  p_title text,
  p_amount numeric,
  p_paid_by uuid,
  p_category_id text,
  p_date timestamptz,
  p_splits jsonb,
  p_notes text default null
) returns public.expenses language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;

create function public.create_settlement(
  p_space_id uuid,
  p_paid_by uuid,
  p_paid_to uuid,
  p_amount numeric,
  p_date timestamptz,
  p_client_request_id uuid,
  p_note text default null
) returns public.settlements language plpgsql security definer set search_path = '' as $$
begin raise exception 'not implemented'; end $$;
