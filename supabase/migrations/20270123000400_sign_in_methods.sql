-- MIG-175 (V2.3.7): a member connects or removes a way to sign in, only after a code from their email (FT-0020, DEC-1054, DEC-1055, SEC-058).
--
-- Turned off (private.account_functions, 'linking'): every function below answers 'off' and Supabase Auth behaves as before. Once turned on:
--   1. Auth can no longer connect a Google or Discord account by itself because the addresses are the same. An account that is confirmed gets a new way
--      to sign in only with a permit; without one Auth's own insert is refused, whoever asks for it and however.
--   2. A permit comes from a code sent to the member's confirmed address. It belongs to one member, one provider and the session that asked, lasts ten
--      minutes and is used once.
--   3. What Google or Discord returns is first held. Nobody can sign in with it, and it does not count as a way to sign in, until the member has come
--      back in the browser that left, seen whose account it is, and said yes. Otherwise it is taken away again after ten minutes.
--   4. Removing happens in one transaction here, never through Auth's own unlink, which would also change the address of the account. The last way to
--      sign in cannot be removed. The member's other sessions end.
--   5. A password can be added to an account without one only by whoever has just proved the mailbox ("Forgot password").
--
-- Compatibility: additive; the previous application works unchanged. Connections that exist are not touched.
-- Rollback: turn 'linking' off (that alone restores the earlier behaviour), then drop the triggers, functions and table below.
begin;
set local lock_timeout = '5s';

create table private.sign_in_permits (
  id           uuid not null default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  session_id   uuid not null,
  provider     text not null,
  allowed_at   timestamp with time zone not null default clock_timestamp(),
  expires_at   timestamp with time zone not null,
  identity_id  uuid,
  returned_at  timestamp with time zone,
  constraint sign_in_permits_pkey primary key (id),
  constraint sign_in_permits_one_each unique (user_id),
  constraint sign_in_permits_provider check (provider in ('google', 'discord')),
  constraint sign_in_permits_returned check (returned_at is null or identity_id is not null)
);
create unique index sign_in_permits_identity on private.sign_in_permits (identity_id) where identity_id is not null;
comment on table private.sign_in_permits is
  'A way to sign in that a member is connecting right now: allowed by a code from their email, then held (identity_id) until they confirm whose account came back. The row goes when they confirm or cancel, or after ten minutes.';
alter table private.sign_in_permits enable row level security;
revoke all on table private.sign_in_permits from public, anon, authenticated, service_role;

create function private.connection_is_held(p_identity uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from private.sign_in_permits p where p.identity_id = p_identity) $$;
revoke all on function private.connection_is_held(uuid) from public, anon, authenticated, service_role;

-- What a member can sign in with: 'google', 'discord', and 'password' (only with a confirmed address). An email entry alone opens nothing.
create function private.sign_in_methods(p_user uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return array(select distinct i.provider from auth.identities i where i.user_id = p_user and i.provider in ('google', 'discord') and not private.connection_is_held(i.id) order by 1)
      || array(select 'password' from auth.users u where u.id = p_user and coalesce(u.encrypted_password, '') <> '' and u.email_confirmed_at is not null);
end;
$$;
revoke all on function private.sign_in_methods(uuid) from public, anon, authenticated, service_role;

-- ---- On Supabase Auth's tables --------------------------------------------------------------------------------------------------------------

create function private.guard_sign_in_method()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user auth.users;
begin
  if tg_op = 'UPDATE' then
    -- Auth writes here on every sign-in with a provider, so this refuses one that is still held.
    if private.connection_is_held(old.id) then
      raise exception using errcode = '42501', message = 'This sign-in method is not confirmed yet.', hint = 'sign_in_method_held';
    end if;
    return new;
  end if;
  if not private.function_is_on('linking') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select * into v_user from auth.users u where u.id = case when tg_op = 'DELETE' then old.user_id else new.user_id end for update;
  -- The account itself is going, or its address was never confirmed, so that nobody could sign in to it yet.
  if not found or v_user.email_confirmed_at is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if current_setting('show_tracker.removing_sign_in', true) = old.id::text then return old; end if;
    raise exception using errcode = '42501', message = 'A sign-in method is removed in Settings, with a code from an email.', hint = 'sign_in_method_needs_code';
  end if;
  -- Auth notes the address of somebody who has only used Google or Discord when they change it. It opens nothing without a password.
  if new.provider = 'email' and lower(new.identity_data ->> 'email') in (lower(v_user.email), lower(nullif(to_jsonb(v_user) ->> 'email_change', '')))
     and not exists (select 1 from auth.identities i where i.user_id = new.user_id and i.provider = 'email') then
    return new;
  end if;
  -- The first way to sign in to a new account.
  if not exists (select 1 from auth.identities i where i.user_id = new.user_id) and (new.provider = 'email' or coalesce(v_user.encrypted_password, '') = '') then
    return new;
  end if;
  update private.sign_in_permits p set identity_id = new.id
   where p.user_id = new.user_id and p.provider = new.provider and p.identity_id is null and p.expires_at > clock_timestamp()
     and private.session_is_open(p.user_id, p.session_id) and private.account_is_active(p.user_id);
  if not found or new.id is null then
    raise exception using errcode = '42501', message = 'A sign-in method is connected in Settings, with a code from an email.', hint = 'sign_in_method_needs_code';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_sign_in_method() from public, anon, authenticated, service_role;
create trigger sign_in_method_guard before insert or update or delete on auth.identities for each row execute function private.guard_sign_in_method();

create function private.guard_first_password()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.function_is_on('linking') then return new; end if;
  if exists (select 1 from auth.sessions s join auth.mfa_amr_claims a on a.session_id = s.id
              where s.user_id = new.id and a.authentication_method = 'otp' and a.updated_at > clock_timestamp() - interval '15 minutes') then
    return new;
  end if;
  raise exception using errcode = '42501', message = 'Set a password with the link from "Forgot password".', hint = 'sign_in_method_needs_code';
end;
$$;
revoke all on function private.guard_first_password() from public, anon, authenticated, service_role;
create trigger first_password_guard before update of encrypted_password on auth.users for each row
  when (coalesce(old.encrypted_password, '') = '' and coalesce(new.encrypted_password, '') <> '' and old.email_confirmed_at is not null)
  execute function private.guard_first_password();

-- Takes a connection away. The address of the account stays what it is.
create function private.drop_connection(p_user uuid, p_identity uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.sign_in_permits p where p.identity_id = p_identity;
  perform set_config('show_tracker.removing_sign_in', p_identity::text, true);
  delete from auth.identities i where i.id = p_identity and i.user_id = p_user and i.provider <> 'email';
  perform set_config('show_tracker.removing_sign_in', '', true);
  update auth.users u set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
      'providers', (select coalesce(jsonb_agg(distinct i.provider order by i.provider), '[]'::jsonb) from auth.identities i where i.user_id = p_user),
      'provider', coalesce((select i.provider from auth.identities i where i.user_id = p_user and i.provider = u.raw_app_meta_data ->> 'provider' limit 1),
                           (select i.provider from auth.identities i where i.user_id = p_user order by i.provider limit 1), 'email'))
   where u.id = p_user;
end;
$$;
revoke all on function private.drop_connection(uuid, uuid) from public, anon, authenticated, service_role;

-- What of a provider account is shown to the member, so that they recognise it.
create function private.connection_label(p_data jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('email', left(p_data ->> 'email', 320),
    'name', left(coalesce(nullif(btrim(p_data -> 'custom_claims' ->> 'global_name'), ''), nullif(btrim(p_data ->> 'full_name'), ''), nullif(btrim(p_data ->> 'name'), '')), 100))
$$;
revoke all on function private.connection_label(jsonb) from public, anon, authenticated, service_role;

-- ---- The member -----------------------------------------------------------------------------------------------------------------------------

create function public.my_sign_in_methods()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_methods text[];
begin
  if not (select private.is_member()) then raise exception using errcode = '42501', message = 'Sign in again.'; end if;
  v_methods := private.sign_in_methods(v_user);
  return jsonb_build_object(
    'on', private.function_is_on('linking'),
    'password', 'password' = any (v_methods),
    'connections', coalesce((select jsonb_agg(private.connection_label(i.identity_data) || jsonb_build_object('provider', i.provider, 'connected_at', i.created_at) order by i.provider)
      from auth.identities i where i.user_id = v_user and i.provider in ('google', 'discord') and not private.connection_is_held(i.id)), '[]'::jsonb));
end;
$$;
comment on function public.my_sign_in_methods() is 'How the caller can sign in. A connection that is not confirmed yet is not in it.';

-- Why a change cannot start, or null. p_action: connect or remove; p_method: google, discord, or password (only to remove).
create function private.method_change_refusal(p_user uuid, p_session uuid, p_action text, p_method text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_methods text[];
begin
  if p_action is null or p_action not in ('connect', 'remove') or p_method is null or p_method not in ('google', 'discord', 'password') or (p_action = 'connect' and p_method = 'password') then
    raise exception using errcode = '22023', message = 'That sign-in method does not exist.';
  end if;
  if not private.function_is_on('linking') then return 'off'; end if;
  if not private.lock_account(p_user) or not private.account_is_active(p_user) or not private.session_is_open(p_user, p_session) then return 'signed_out'; end if;
  if (select u.email_confirmed_at from auth.users u where u.id = p_user) is null then return 'unconfirmed'; end if;
  v_methods := private.sign_in_methods(p_user);
  if p_action = 'connect' then return case when p_method = any (v_methods) then 'connected' end; end if;
  if not p_method = any (v_methods) then return 'not_connected'; end if;
  return case when cardinality(v_methods) < 2 then 'last' end;
end;
$$;
revoke all on function private.method_change_refusal(uuid, uuid, text, text) from public, anon, authenticated, service_role;

create function public.request_method_code(p_user uuid, p_session uuid, p_action text, p_method text, p_code_sha256 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refusal text := private.method_change_refusal(p_user, p_session, p_action, p_method);
begin
  if v_refusal is not null then return jsonb_build_object('status', v_refusal); end if;
  return private.issue_code(p_user, p_session, p_action, p_code_sha256);
end;
$$;
comment on function public.request_method_code(uuid, uuid, text, text, text) is
  'Server only: notes the code sent to the member''s confirmed address before a sign-in method is connected or removed. The hash holds the member, the action, the method and the code.';

create function public.confirm_method_code(p_user uuid, p_session uuid, p_action text, p_method text, p_code_sha256 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refusal text := private.method_change_refusal(p_user, p_session, p_action, p_method);
  v_code text;
  v_identity uuid;
  v_who jsonb;
begin
  if v_refusal is not null then return jsonb_build_object('status', v_refusal); end if;
  v_code := private.take_code(p_user, p_session, p_action, p_code_sha256);
  if v_code <> 'ok' then return jsonb_build_object('status', v_code); end if;
  if p_action = 'connect' then
    for v_identity in select p.identity_id from private.sign_in_permits p where p.user_id = p_user and p.identity_id is not null loop
      perform private.drop_connection(p_user, v_identity);
    end loop;
    insert into private.sign_in_permits (user_id, session_id, provider, expires_at) values (p_user, p_session, p_method, now() + interval '10 minutes')
      on conflict (user_id) do update set id = gen_random_uuid(), session_id = excluded.session_id, provider = excluded.provider, allowed_at = clock_timestamp(), expires_at = excluded.expires_at, identity_id = null, returned_at = null;
    return jsonb_build_object('status', 'allowed');
  end if;
  select jsonb_build_object('email', u.email, 'name', p.display_name) into v_who from auth.users u join public.profiles p on p.id = u.id where u.id = p_user;
  if p_method = 'password' then
    update auth.users u set encrypted_password = null where u.id = p_user;
  else
    for v_identity in select i.id from auth.identities i where i.user_id = p_user and i.provider = p_method loop
      perform private.drop_connection(p_user, v_identity);
    end loop;
  end if;
  if cardinality(private.sign_in_methods(p_user)) = 0 then
    raise exception using errcode = '23503', message = 'The last way to sign in cannot be removed.', hint = 'last';
  end if;
  perform private.end_sessions(p_user, p_session);
  perform private.audit_account(p_user, jsonb_build_object('sign_in_method', jsonb_build_object('from', p_method, 'to', null)));
  return jsonb_build_object('status', 'removed') || v_who;
end;
$$;
comment on function public.confirm_method_code(uuid, uuid, text, text, text) is
  'Server only: with the right code, lets the member go to Google or Discord once within ten minutes, or removes a method at once and ends their other sessions. Never the last one.';

-- The connection the member of this session is making, while it is held and not too old.
create function private.held_permit(p_user uuid, p_session uuid)
returns private.sign_in_permits
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permit private.sign_in_permits;
begin
  if not private.function_is_on('linking') or not private.lock_account(p_user) or not private.account_is_active(p_user) or not private.session_is_open(p_user, p_session) then return null; end if;
  select * into v_permit from private.sign_in_permits p
   where p.user_id = p_user and p.session_id = p_session and p.identity_id is not null and p.expires_at > now() for update;
  return v_permit;
end;
$$;
revoke all on function private.held_permit(uuid, uuid) from public, anon, authenticated, service_role;

-- Whether the code in the address Google or Discord returned to is the one of the connection that is held: of this member, from this provider, started after the
-- permit. Only one connection can come back for a permit, so it can be no other. Any other code of the member, from an email link or an ordinary sign-in, says no.
create function public.connection_code_fits(p_user uuid, p_session uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permit private.sign_in_permits := private.held_permit(p_user, p_session);
  v_fits boolean := false;
begin
  if v_permit.id is null then return jsonb_build_object('status', 'expired'); end if;
  if coalesce(p_code, '') = '' or to_regclass('auth.flow_state') is null then return jsonb_build_object('status', 'no'); end if;
  execute 'select exists (select 1 from auth.flow_state f where f.auth_code = $1 and f.user_id = $2 and f.provider_type = $3 and f.created_at >= $4)'
    into v_fits using p_code, p_user, v_permit.provider, v_permit.allowed_at;
  return case when v_fits then jsonb_build_object('status', 'yes', 'permit', v_permit.id) else jsonb_build_object('status', 'no') end;
end;
$$;
comment on function public.connection_code_fits(uuid, uuid, text) is
  'Server only, before the route exchanges the code: whether it belongs to the connection that is held. Its answer names the permit, for connection_returned. Without this another code of the same member could stand in for a return that happened in somebody else''s browser.';

-- p_permit: the one the code was compared with. A new one that took its place in between is not meant.
create function public.connection_returned(p_user uuid, p_session uuid, p_permit uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permit private.sign_in_permits := private.held_permit(p_user, p_session);
begin
  if v_permit.id is distinct from p_permit or v_permit.id is null then return jsonb_build_object('status', 'expired'); end if;
  update private.sign_in_permits p set returned_at = coalesce(p.returned_at, now()) where p.id = v_permit.id;
  return jsonb_build_object('status', 'held');
end;
$$;
comment on function public.connection_returned(uuid, uuid, uuid) is
  'Server only, by the route Google or Discord returns to, after it has exchanged the code in the address: the member is back in the browser that left. Without it a connection cannot be confirmed, so a link finished by somebody else connects nothing.';

create function public.held_connection(p_user uuid, p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permit private.sign_in_permits := private.held_permit(p_user, p_session);
begin
  if v_permit.id is null or v_permit.returned_at is null then return null; end if;
  return (select private.connection_label(i.identity_data) || jsonb_build_object('provider', i.provider) from auth.identities i where i.id = v_permit.identity_id);
end;
$$;
comment on function public.held_connection(uuid, uuid) is 'Server only: whose Google or Discord account came back, for the question whether to connect it. Null once it is decided or too late.';

create function public.finish_connection(p_user uuid, p_session uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permit private.sign_in_permits := private.held_permit(p_user, p_session);
begin
  if v_permit.id is null or v_permit.returned_at is null then return jsonb_build_object('status', 'expired'); end if;
  if p_accept is not true then
    perform private.drop_connection(p_user, v_permit.identity_id);
    return jsonb_build_object('status', 'cancelled');
  end if;
  delete from private.sign_in_permits p where p.id = v_permit.id;
  perform private.audit_account(p_user, jsonb_build_object('sign_in_method', jsonb_build_object('from', null, 'to', v_permit.provider)));
  return (select jsonb_build_object('status', 'connected', 'provider', v_permit.provider, 'email', u.email, 'name', p.display_name) from auth.users u join public.profiles p on p.id = u.id where u.id = p_user);
end;
$$;
comment on function public.finish_connection(uuid, uuid, boolean) is 'Server only: the member confirms the account that came back, and from now on can sign in with it; or says no, and it is taken away again.';

create function public.clear_unfinished_connections()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one record;
  v_count integer := 0;
begin
  for v_one in select p.id, p.user_id from private.sign_in_permits p where p.expires_at <= now() order by p.user_id limit 100 loop
    continue when not private.lock_account(v_one.user_id);
    for v_one in select p.id, p.user_id, p.identity_id from private.sign_in_permits p where p.id = v_one.id and p.expires_at <= now() for update loop
      if v_one.identity_id is null then delete from private.sign_in_permits p where p.id = v_one.id; else perform private.drop_connection(v_one.user_id, v_one.identity_id); end if;
      v_count := v_count + 1;
    end loop;
  end loop;
  return v_count;
end;
$$;
comment on function public.clear_unfinished_connections() is 'Server only, by the scheduled job: takes away connections nobody confirmed within ten minutes.';

revoke all on function public.my_sign_in_methods(), public.request_method_code(uuid, uuid, text, text, text), public.confirm_method_code(uuid, uuid, text, text, text), public.connection_code_fits(uuid, uuid, text), public.connection_returned(uuid, uuid, uuid),
  public.held_connection(uuid, uuid), public.finish_connection(uuid, uuid, boolean), public.clear_unfinished_connections() from public, anon, authenticated, service_role;
grant execute on function public.my_sign_in_methods() to authenticated;
grant execute on function public.request_method_code(uuid, uuid, text, text, text), public.confirm_method_code(uuid, uuid, text, text, text), public.connection_code_fits(uuid, uuid, text), public.connection_returned(uuid, uuid, uuid),
  public.held_connection(uuid, uuid), public.finish_connection(uuid, uuid, boolean), public.clear_unfinished_connections() to service_role;

-- Carriage-return guard (DR-144). Every incremental migration ends with this block, unchanged, just before its `commit;`.
-- It refuses the whole migration if a function this transaction created or replaced holds a carriage return: from a file
-- saved with CRLF endings, or from a paste into the SQL editor (how MIG-061 reached V2 Prod, DR-336). Functions written
-- by earlier transactions are not looked at.
do $guard$
declare
  v_functions text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into v_functions
    from pg_catalog.pg_proc p
   where p.xmin = pg_catalog.pg_current_xact_id()::xid
     and position(pg_catalog.chr(13) in p.prosrc) > 0;
  if v_functions is not null then
    raise exception 'carriage returns in function bodies, nothing was applied: %', v_functions;
  end if;
end;
$guard$;

commit;

