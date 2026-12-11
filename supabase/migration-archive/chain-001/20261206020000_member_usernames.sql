-- MAINT-01 (MIG-020): usernames.
--
-- A username is a readable, unique handle for member profile URLs. It never replaces the account UUID: ownership of
-- RSVPs, expenses, tickets, badges, merchandise and legacy claims stays keyed on auth.users.id, and no existing row is
-- read or changed here. Usernames are not login credentials; authentication is unchanged.
--
--   public.member_usernames   every username an account has ever held (the registry). The primary key is the
--                             username, so a name is held by exactly one account forever: a previous username stays
--                             reserved for its original account and an old profile link can only ever lead to that
--                             account (it redirects to the current username). An account may hold at most 10
--                             usernames over its lifetime (claim_number 1 to 10), which bounds reservations.
--   profiles.username         the current username, NULL until chosen. A composite foreign key to the registry proves
--                             the account owns it. Unique.
--
-- Policy (owner, combined authorization): 3 to 24 characters; ASCII letters, digits and underscore; stored in lower
-- case (so uniqueness is case-insensitive by construction); reserved system and administrative names refused. All
-- enforced here, not only in the form.
--
-- Changes go through public.set_my_username (SECURITY INVOKER, fixed search_path). It normalizes, validates, claims the
-- name in the registry and updates the profile in one transaction. Two members claiming one name at the same moment:
-- the registry's primary key makes the second insert wait for the first and then fail, reported as "taken". Identity
-- is auth.uid() from the verified JWT; no user-editable metadata is read.
--
-- Members can read the registry (profile redirects need it). It reveals usernames only: no email or account detail.
-- Anonymous callers have no access.
--
-- Documented limit (invoker model, DEC-127 precedent): because the function runs with the caller's grants, a member
-- can also insert their own registry rows or point their profile at a name they own through the Data API directly.
-- Every rule (format, reserved names, single ownership, the 10-claim cap, ownership of the current name) is a
-- constraint, so the direct path cannot bypass any of them. A member clearing their own username only sends
-- themselves back through onboarding.
--
-- Rollout: apply before deploying the application (onboarding reads profiles.username). Existing members keep a NULL
-- username until they choose one at their next sign-in. Recovery (forward): drop the function, the profiles column
-- (after its constraints) and the table.

begin;

create function private.is_reserved_username(p_username text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_username = any (array[
    'about', 'abuse', 'account', 'accounts', 'admin', 'admins', 'administrator', 'administrators', 'anonymous', 'api',
    'app', 'artist', 'artists', 'auth', 'billing', 'bot', 'calendar', 'callback', 'contact', 'dashboard', 'deleted',
    'dev', 'discord', 'edit', 'everyone', 'guest', 'help', 'home', 'info', 'login', 'logout', 'me', 'member', 'members',
    'merch', 'mod', 'moderator', 'moderators', 'music', 'new', 'no_reply', 'noreply', 'null', 'official', 'owner',
    'postmaster', 'privacy', 'profile', 'profiles', 'recap', 'register', 'root', 'security', 'series', 'service',
    'settings', 'setup', 'show', 'shows', 'show_tracker', 'showtracker', 'signin', 'signout', 'signup', 'spotify',
    'staff', 'superuser', 'support', 'sysadmin', 'system', 'team', 'terms', 'undefined', 'unknown', 'user', 'username',
    'users', 'venue', 'venues', 'webmaster', 'www'
  ]::text[]);
$$;

revoke all on function private.is_reserved_username(text) from public, anon, authenticated, service_role;
-- Executed while checking the registry constraint, so every role that writes the registry needs it.
grant execute on function private.is_reserved_username(text) to authenticated;

create table public.member_usernames (
  username text not null,
  user_id uuid not null,
  claim_number smallint not null,
  claimed_at timestamptz not null default now(),
  constraint member_usernames_pkey primary key (username),
  constraint member_usernames_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict,
  constraint member_usernames_owner_key unique (username, user_id),
  constraint member_usernames_claim_key unique (user_id, claim_number),
  constraint member_usernames_claim_limit check (claim_number between 1 and 10),
  constraint member_usernames_format check (username ~ '^[a-z0-9_]{3,24}$'),
  constraint member_usernames_not_reserved check (not private.is_reserved_username(username))
);

comment on table public.member_usernames is
  'Every username an account has held. A name belongs to one account forever, so old profile links redirect and never reach another member.';

alter table public.member_usernames enable row level security;
revoke all on table public.member_usernames from public, anon, authenticated, service_role;
grant select on public.member_usernames to authenticated;
grant insert (username, user_id, claim_number) on public.member_usernames to authenticated;

create policy member_usernames_select_members on public.member_usernames
  for select to authenticated using ((select private.is_member()));
create policy member_usernames_insert_own on public.member_usernames
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

alter table public.profiles add column username text;
alter table public.profiles add constraint profiles_username_key unique (username);
alter table public.profiles add constraint profiles_username_owned
  foreign key (username, id) references public.member_usernames (username, user_id);
comment on column public.profiles.username is
  'Current username (lower case), NULL until chosen. Never an ownership key: the account UUID is.';

grant update (username) on public.profiles to authenticated;

create function public.set_my_username(p_username text)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_owner uuid;
  v_next smallint;
begin
  if v_uid is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can choose a username.';
  end if;
  if v_name !~ '^[a-z0-9_]{3,24}$' then
    raise exception using errcode = '22023', message = 'Usernames are 3 to 24 letters, numbers or underscores.';
  end if;
  if private.is_reserved_username(v_name) then
    raise exception using errcode = '22023', message = 'That username is reserved.', hint = 'reserved';
  end if;

  select m.user_id into v_owner from public.member_usernames m where m.username = v_name;
  if v_owner is not null and v_owner <> v_uid then
    raise exception using errcode = '23505', message = 'That username is taken.', hint = 'taken';
  end if;

  if v_owner is null then
    select coalesce(max(m.claim_number), 0) + 1 into v_next from public.member_usernames m where m.user_id = v_uid;
    if v_next > 10 then
      raise exception using errcode = '54000', message = 'You have reached the limit of 10 usernames.', hint = 'limit';
    end if;
    begin
      insert into public.member_usernames (username, user_id, claim_number) values (v_name, v_uid, v_next);
    exception when unique_violation then
      -- Another account claimed the same name first, or this account changed its username concurrently.
      if exists (select 1 from public.member_usernames m where m.username = v_name and m.user_id <> v_uid) then
        raise exception using errcode = '23505', message = 'That username is taken.', hint = 'taken';
      end if;
      raise exception using errcode = '40001', message = 'Your username changed at the same time. Try again.';
    end;
  end if;

  update public.profiles set username = v_name where id = v_uid;
  if not found then
    raise exception using errcode = 'P0002', message = 'Profile not found.';
  end if;
  return v_name;
end;
$$;

revoke all on function public.set_my_username(text) from public, anon, authenticated, service_role;
grant execute on function public.set_my_username(text) to authenticated;

commit;
