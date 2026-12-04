-- MIG-016 rollback. Execute only on verified V2 after disabling global signups
-- and rolling back the DEC-071 app. Keep the original Before User Created hook enabled.
begin;

drop trigger registration_oauth_email_guard on auth.identities;
drop trigger registration_guard_on_insert on auth.users;


create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user      jsonb := event -> 'user';
  v_email     text  := lower(btrim(coalesce(v_user ->> 'email', '')));
  v_provider  text  := coalesce(v_user -> 'app_metadata' ->> 'provider', '');
  v_token     text  := v_user -> 'user_metadata' ->> 'invite_token';
  v_hash      text;
  v_rejection jsonb := jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Registration requires a valid invitation.'
    )
  );
begin
  if coalesce((v_user ->> 'is_anonymous')::boolean, false) or v_email = '' then
    return v_rejection;
  end if;

  select i.token_hash into v_hash
  from public.invitations i
  where i.email = v_email
    and i.used_at is null
    and i.revoked_at is null
    and i.expires_at > now();

  if not found then
    return v_rejection;
  end if;

  if v_provider = 'email' then
    if v_token is null
       or encode(sha256(convert_to(v_token, 'UTF8')), 'hex') <> v_hash then
      return v_rejection;
    end if;
  elsif v_provider <> 'google' then
    return v_rejection;
  end if;

  return '{}'::jsonb;
end;
$$;

revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  update public.invitations
     set used_at = now(),
         used_by = new.id
   where email = lower(btrim(coalesce(new.email, '')))
     and used_at is null
     and revoked_at is null
     and expires_at > now();

  if not found then
    -- No invitation: the account exists in auth but is not a member.
    return new;
  end if;

  v_name := left(btrim(coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    'New member'
  )), 50);

  insert into public.profiles (id, display_name)
  values (new.id, v_name)
  on conflict (id) do nothing;

  return new;
end;
$$;


revoke all on function private.handle_new_auth_user() from public, anon, authenticated, service_role;

drop function public.list_registration_members(integer);
drop function public.set_registration_mode(text, integer);
drop function public.get_registration_settings();
drop function public.get_registration_mode();
drop function private.list_registration_members(integer);
drop function private.set_registration_mode(text, integer);
drop function private.get_registration_settings();
drop function private.guard_registration_insert();
drop function private.guard_oauth_identity_email();
drop function private.registration_rejection(text, text, text, boolean, boolean, text);
drop function private.has_registration_email(text);

-- Keep any policy audit history in V2's private schema.
create table if not exists private.registration_policy_audit_archive (
  like private.registration_policy_audit including constraints,
  archived_at timestamptz not null default now()
);
alter table private.registration_policy_audit_archive enable row level security;
revoke all on private.registration_policy_audit_archive
  from public, anon, authenticated, service_role, supabase_auth_admin;
insert into private.registration_policy_audit_archive (
  revision, previous_mode, mode, changed_at, changed_by, changed_by_name
)
select revision, previous_mode, mode, changed_at, changed_by, changed_by_name
from private.registration_policy_audit;

drop table private.registration_policy_audit;
drop table private.registration_policy;
commit;
