-- MAINT-07.3 (MIG-032): a private, account-level preference for showing the member's own expense amounts by default.
--
-- Why a new table (DEC-162): the existing account preferences (theme_id, appearance_mode) live on public.profiles,
-- which every member can read. This setting is private to its owner, so it gets an owner-only table instead of a
-- profiles column.
--
--   public.member_preferences      one optional row per member. A missing row means the default (amounts hidden), so
--                                  existing accounts keep today's behaviour until they opt in; nothing is backfilled.
--     show_expenses_by_default     presentation only. It decides whether the member's own amounts start revealed on
--                                  pages that conceal them. It changes no expense row, grant, policy or calculation, and
--                                  nothing shared (community statistics, Recap story, copied summaries) reads it.
--   public.set_my_expense_visibility(boolean)
--                                  saves the caller's own preference (insert or update in one statement). SECURITY
--                                  INVOKER, empty search_path: it runs with the caller's grants and RLS, and the owner
--                                  is always auth.uid(), never an argument.
--
-- Access: members read, insert and update only their own row (RLS on user_id = auth.uid(), gated on private.is_member());
-- nobody else, anon included, can read or write it. No DELETE grant (the row goes with the account: profiles cascade).
-- service_role gets nothing: no server operation needs it.
--
-- Rollout: independent of MIG-031. Apply before deploying the application; the application treats a failed read as
-- "hidden" (fails closed), so the order is not critical. Recovery (forward): drop the function and the table.

begin;

create table public.member_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  show_expenses_by_default boolean not null default false
);

comment on table public.member_preferences is
  'Private per-member presentation preferences (MIG-032). A missing row means every default applies.';
comment on column public.member_preferences.show_expenses_by_default is
  'Whether the member''s own expense amounts start revealed on pages that conceal them. Presentation only.';

alter table public.member_preferences enable row level security;

revoke all on table public.member_preferences from public, anon, authenticated, service_role;
grant select on table public.member_preferences to authenticated;
grant insert (user_id, show_expenses_by_default) on table public.member_preferences to authenticated;
grant update (show_expenses_by_default) on table public.member_preferences to authenticated;

create policy member_preferences_select_own on public.member_preferences
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy member_preferences_insert_own on public.member_preferences
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy member_preferences_update_own on public.member_preferences
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create function public.set_my_expense_visibility(p_show boolean)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_saved boolean;
begin
  if p_show is null then
    raise exception 'Choose whether expenses are shown by default' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, show_expenses_by_default)
  values ((select auth.uid()), p_show)
  on conflict (user_id) do update set show_expenses_by_default = excluded.show_expenses_by_default
  returning m.show_expenses_by_default into v_saved;
  return v_saved;
end;
$$;

comment on function public.set_my_expense_visibility(boolean) is
  'Saves the caller''s own show_expenses_by_default preference (MIG-032). SECURITY INVOKER: grants and RLS apply.';

revoke all on function public.set_my_expense_visibility(boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_my_expense_visibility(boolean) to authenticated;

commit;
