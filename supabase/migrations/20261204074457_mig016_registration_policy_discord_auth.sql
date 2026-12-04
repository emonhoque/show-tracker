-- MIG-016 | Registration policy and Discord Auth (DEC-071).
-- Keep the configured Before User Created hook name and signature.
begin;

create table private.registration_policy (
  singleton boolean primary key default true check (singleton),
  mode text not null check (mode in ('invite_only', 'open', 'closed')),
  revision integer not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now()
);

create table private.registration_policy_audit (
  revision integer primary key check (revision > 0),
  previous_mode text not null check (previous_mode in ('invite_only', 'open', 'closed')),
  mode text not null check (mode in ('invite_only', 'open', 'closed') and mode <> previous_mode),
  changed_at timestamptz not null,
  changed_by uuid not null,
  changed_by_name text not null
);

alter table private.registration_policy enable row level security;
alter table private.registration_policy_audit enable row level security;
revoke all on private.registration_policy, private.registration_policy_audit
  from public, anon, authenticated, service_role, supabase_auth_admin;

insert into private.registration_policy (mode) values ('invite_only');

-- The only publicly readable policy field supports signed-out auth pages.
create function public.get_registration_mode()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select mode from private.registration_policy where singleton;
$$;

create function private.get_registration_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;

  return (
    select jsonb_build_object(
      'mode', p.mode,
      'revision', p.revision,
      'updated_at', p.updated_at,
      'changed_by_name', a.changed_by_name
    )
    from private.registration_policy p
    left join private.registration_policy_audit a using (revision)
    where p.singleton
  );
end;
$$;

create function private.set_registration_mode(p_mode text, p_expected_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy private.registration_policy%rowtype;
  v_changed_at timestamptz;
  v_actor_name text;
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_mode is null or p_mode not in ('invite_only', 'open', 'closed') then
    raise exception using errcode = '22023', message = 'Invalid registration mode.';
  end if;

  select * into v_policy from private.registration_policy where singleton for update;
  if not found then
    raise exception using errcode = '55000', message = 'Registration policy is unavailable.';
  end if;
  if v_policy.revision is distinct from p_expected_revision then
    raise exception using errcode = '40001', message = 'Registration settings changed. Reload and try again.';
  end if;
  if v_policy.mode = p_mode then
    return private.get_registration_settings();
  end if;

  select display_name into strict v_actor_name from public.profiles where id = auth.uid();
  v_changed_at := clock_timestamp();
  update private.registration_policy
    set mode = p_mode, revision = v_policy.revision + 1, updated_at = v_changed_at
    where singleton;
  insert into private.registration_policy_audit (revision, previous_mode, mode, changed_at, changed_by, changed_by_name)
    values (v_policy.revision + 1, v_policy.mode, p_mode, v_changed_at, auth.uid(), v_actor_name);

  return private.get_registration_settings();
end;
$$;

-- The exposed wrappers use the caller's privileges. The private functions
-- independently enforce membership and administrator authorization.
create function public.get_registration_settings()
returns jsonb
language sql
stable
set search_path = ''
as $$ select private.get_registration_settings(); $$;

create function public.set_registration_mode(p_mode text, p_expected_revision integer)
returns jsonb
language sql
set search_path = ''
as $$ select private.set_registration_mode(p_mode, p_expected_revision); $$;

create function private.list_registration_members(p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'Invalid member list offset.';
  end if;

  return (
    with members as (
      select p.id, p.display_name, p.created_at as joined_at,
        u.last_sign_in_at, u.email_confirmed_at is not null as email_verified,
        a.user_id is not null as is_admin
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.app_admins a on a.user_id = p.id
      where not u.is_anonymous
      order by p.created_at desc, p.id desc
      limit 26 offset p_offset
    ), page as (
      select m.*, coalesce((
        select jsonb_agg(distinct i.provider order by i.provider)
        from auth.identities i
        where i.user_id = m.id and i.provider in ('email', 'google', 'discord')
      ), '[]'::jsonb) as providers
      from members m
      order by m.joined_at desc, m.id desc
      limit 25
    )
    select jsonb_build_object(
      'has_more', (select count(*) > 25 from members),
      'members', coalesce(jsonb_agg(to_jsonb(page) - 'id' order by joined_at desc, id desc), '[]'::jsonb)
    )
    from page
  );
end;
$$;

create function public.list_registration_members(p_offset integer)
returns jsonb
language sql
stable
set search_path = ''
as $$ select private.list_registration_members(p_offset); $$;

revoke all on function public.get_registration_mode() from public, anon, authenticated, service_role;
grant execute on function public.get_registration_mode() to anon, authenticated;

revoke all on function private.get_registration_settings(), private.set_registration_mode(text, integer),
  private.list_registration_members(integer), public.get_registration_settings(),
  public.set_registration_mode(text, integer), public.list_registration_members(integer)
  from public, anon, authenticated, service_role, supabase_auth_admin;
grant execute on function private.get_registration_settings(), private.set_registration_mode(text, integer),
  private.list_registration_members(integer), public.get_registration_settings(),
  public.set_registration_mode(text, integer), public.list_registration_members(integer) to authenticated;

create function private.has_registration_email(p_email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(length(p_email) <= 254 and p_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$', false);
$$;

create function private.registration_rejection(
  p_mode text, p_email text, p_provider text, p_anonymous boolean, p_email_verified boolean, p_token text
)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_mode is null or p_mode not in ('invite_only', 'open', 'closed') then
    return 'Registration is temporarily unavailable.';
  end if;
  if p_mode = 'closed' then
    return 'Registration is currently closed.';
  end if;
  if p_anonymous or p_provider is null or p_provider not in ('email', 'google', 'discord') then
    return 'This sign-up method is unavailable.';
  end if;
  if not private.has_registration_email(p_email) or (p_provider <> 'email' and p_email_verified is not true) then
    return 'A valid, verified email is required for provider sign-in.';
  end if;
  if p_mode = 'invite_only' and not exists (
    select 1 from public.invitations i
    where i.email = p_email
      and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
      and (p_provider <> 'email' or i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex'))
  ) then
    return 'Registration requires a valid invitation.';
  end if;
  return null;
end;
$$;

create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user jsonb := event -> 'user';
  v_mode text := public.get_registration_mode();
  v_error text;
begin
  v_error := private.registration_rejection(
    v_mode,
    lower(btrim(v_user ->> 'email')),
    v_user -> 'app_metadata' ->> 'provider',
    v_user -> 'is_anonymous' = 'true'::jsonb,
    v_user -> 'user_metadata' -> 'email_verified' = 'true'::jsonb,
    v_user -> 'user_metadata' ->> 'invite_token'
  );
  if v_error is not null then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', v_error));
  end if;
  return '{}'::jsonb;
end;
$$;

-- Supabase calls the hook before starting the Auth insert transaction.
-- Recheck under a shared policy row lock so saves and account creation have
-- a definite order. This trigger runs before MIG-008's token stripping.
create function private.guard_registration_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_error text;
  v_email text := lower(btrim(new.email));
  v_provider text := new.raw_app_meta_data ->> 'provider';
  v_token text := new.raw_user_meta_data ->> 'invite_token';
begin
  select mode into v_mode from private.registration_policy where singleton for share;
  v_error := private.registration_rejection(
    v_mode,
    v_email,
    v_provider,
    new.is_anonymous,
    new.raw_user_meta_data -> 'email_verified' = 'true'::jsonb,
    v_token
  );
  if v_error is not null then
    raise exception using errcode = '23514', message = v_error;
  end if;
  if v_mode = 'invite_only' then
    -- Lock the exact eligible invitation before inserting. A concurrent
    -- revocation or replacement must never turn a stale token into a claim.
    perform 1 from public.invitations i
    where i.email = v_email
      and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
      and (v_provider <> 'email' or i.token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
    for update;
    if not found then
      raise exception using errcode = '23514', message = 'Registration requires a valid invitation.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_name text;
begin
  select mode into v_mode from private.registration_policy where singleton for share;
  if v_mode = 'invite_only' then
    update public.invitations
      set used_at = statement_timestamp(), used_by = new.id
      where email = lower(btrim(new.email))
        and used_at is null and revoked_at is null and expires_at > statement_timestamp();
    if not found then
      raise exception using errcode = '23514', message = 'Registration requires a valid invitation.';
    end if;
  elsif v_mode is distinct from 'open' then
    raise exception using errcode = '23514', message = 'Registration is unavailable.';
  end if;

  v_name := left(btrim(coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    'New member'
  )), 50);
  insert into public.profiles (id, display_name) values (new.id, v_name);
  return new;
end;
$$;

-- Supabase Auth writes provider-derived identity data both when linking
-- and when signing in through an existing OAuth identity.
create function private.guard_oauth_identity_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_registration_email(new.identity_data ->> 'email')
      or new.identity_data -> 'email_verified' is distinct from 'true'::jsonb then
    raise exception using errcode = '23514', message = 'A valid, verified email is required for provider sign-in.';
  end if;
  return new;
end;
$$;

revoke all on function private.has_registration_email(text),
  private.registration_rejection(text, text, text, boolean, boolean, text),
  private.guard_registration_insert(), private.handle_new_auth_user(), private.guard_oauth_identity_email()
  from public, anon, authenticated, service_role, supabase_auth_admin;
revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
create trigger registration_guard_on_insert
  before insert on auth.users
  for each row execute function private.guard_registration_insert();

create trigger registration_oauth_email_guard
  before insert or update of identity_data on auth.identities
  for each row when (new.provider in ('google', 'discord'))
  execute function private.guard_oauth_identity_email();

commit;
