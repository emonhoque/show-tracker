-- MAINT-16 (MIG-044): the one-time welcome introduction, offered once per account, permanently (DEC-277, DEC-278).
--
--   public.member_preferences.introduction_claimed_at
--                                  null (or no row): the account has never been offered the introduction. A timestamp:
--                                  it was claimed for presentation then, and is consumed for good. Members read it
--                                  through the existing owner-only SELECT; no API role can write it.
--   public.claim_introduction()    claims the caller's introduction: true for exactly one call per account, false for
--                                  every later or concurrent one. SECURITY DEFINER because an INVOKER write would need
--                                  an UPDATE grant on the column, which would let a member clear it through the Data
--                                  API. It checks private.is_member(), writes only auth.uid()'s row and only from null.
--   private.keep_introduction_claim()
--                                  write-once guard (before update): a recorded claim is carried into every later
--                                  version of the row, so no other statement or function can clear or move it.
--
-- Nothing else is recorded: no outcome, step, time spent or device. No backfill: existing, imported and new accounts
-- all start as "never offered".
--
-- Rollout: additive. The application reads the column and calls the function; before this migration it reads an error,
-- treats the status as unknown and shows nothing. Recovery (forward): drop the trigger, both functions and the column.

begin;

alter table public.member_preferences add column introduction_claimed_at timestamptz;

comment on column public.member_preferences.introduction_claimed_at is
  'When the member''s one-time introduction was claimed for presentation (MIG-044). Null: never offered. Written once by public.claim_introduction(); never cleared.';

create function private.keep_introduction_claim() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.introduction_claimed_at is not null then
    new.introduction_claimed_at := old.introduction_claimed_at;
  end if;
  return new;
end;
$$;

revoke all on function private.keep_introduction_claim() from public, anon, authenticated, service_role;

create trigger member_preferences_keep_introduction_claim
  before update on public.member_preferences
  for each row execute function private.keep_introduction_claim();

create function public.claim_introduction() returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_claimed boolean;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have an introduction.';
  end if;
  -- One statement: a concurrent claim waits on the row and then sees it already claimed.
  insert into public.member_preferences as m (user_id, introduction_claimed_at)
  values (v_user, now())
  on conflict (user_id) do update set introduction_claimed_at = excluded.introduction_claimed_at
    where m.introduction_claimed_at is null
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;

comment on function public.claim_introduction() is
  'Claims the caller''s one-time introduction (MIG-044): true for exactly one call per account. SECURITY DEFINER: members cannot write the column directly.';

revoke all on function public.claim_introduction() from public, anon, authenticated, service_role;
grant execute on function public.claim_introduction() to authenticated;

commit;
