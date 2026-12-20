-- Account deletion needs local journal keys even after RLS hides a former
-- space. Return only the caller's IDs, without changing any table policies.
-- One array avoids truncation by the Data API's row limit.
create function public.get_my_space_ids(p_include_former boolean default false)
returns uuid[]
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := private.require_user();
begin
  return array(
    select m.space_id
    from public.space_members m
    where m.user_id = caller_id
      and (m.status = 'active' or p_include_former is true)
    order by m.space_id
  );
end;
$$;

revoke all on function public.get_my_space_ids(boolean) from public, anon, service_role;
grant execute on function public.get_my_space_ids(boolean) to authenticated;
