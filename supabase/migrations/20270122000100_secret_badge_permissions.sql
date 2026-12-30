-- MIG-157 (V2.3.6, phase 1b): secret badges are managed with a permission, on the person's own session (FT-0408, DR-475, DEC-1019).
--
-- Until now the application wrote secret badges with the server's full-access key after checking for an administrator, so the database saw nobody it
-- could check. The functions below run on the session of the person who acts and ask for themselves:
--   badges.manage    admin_secret_badges, create_secret_badge, change_secret_badge, delete_secret_badge
--   badges.revoke    revoke_secret_badge, reactivate_secret_badge
-- What may happen to a badge at which moment is still decided by the two triggers on the table; nothing about that changes.
--
-- A picture is the artist's own from Spotify or lies in our own store: every member's browser loads it.
--
-- Compatibility: additive. The server's key keeps its rights on the table and on the two functions for one more release, for the previous application;
-- there the two functions ask, as before, that the audited actor is an administrator. Those rights are withdrawn in the release after.
-- Rollback: create revoke_secret_badge and reactivate_secret_badge from the baseline again with their grants, drop the four new functions and
-- private.secret_badge_picture_ok, and let private.grantable_permissions answer nothing.
begin;
set local lock_timeout = '5s';

create or replace function private.grantable_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['badges.manage', 'badges.revoke'] $$;

-- The store is the one of lib/blob-store.ts (a test compares them); its id is the first part of every public picture address.
create function private.secret_badge_picture_ok(p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_url is null or p_url ~ '^https://i\.scdn\.co/image/[A-Za-z0-9]{1,100}$'
      or (p_url ~ '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[A-Za-z0-9._~%/-]+$' and char_length(p_url) <= 1000 and p_url !~ '\.\.')
$$;
revoke all on function private.secret_badge_picture_ok(text) from public, anon, authenticated, service_role;

-- What an administrator sees of one badge. Counts only: nobody who holds it is named.
create function private.secret_badge_view(p_badge public.secret_badge_definitions)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', p_badge.id, 'key', p_badge.key, 'spotify_id', p_badge.spotify_id, 'name', p_badge.name, 'description', p_badge.description,
           'image_url', p_badge.image_url, 'scope', p_badge.scope, 'created_at', p_badge.created_at, 'archived_at', p_badge.archived_at,
           'revoked_at', p_badge.revoked_at, 'revoked_reason', p_badge.revoked_reason, 'locked', p_badge.first_awarded_at is not null,
           'awards', count(b.badge_key), 'members', count(distinct coalesce(b.user_id::text, 'legacy:' || b.legacy_user_name)))
    from (select 1) one left join public.user_badges b on b.badge_key in (p_badge.key, private.secret_twin_key(p_badge.key))
$$;
revoke all on function private.secret_badge_view(public.secret_badge_definitions) from public, anon, authenticated, service_role;

create function public.admin_secret_badges()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('badges.manage');
  return coalesce((select jsonb_agg(private.secret_badge_view(d) order by d.created_at, d.id) from public.secret_badge_definitions d), '[]'::jsonb);
end;
$$;
comment on function public.admin_secret_badges() is
  'Everybody who may manage secret badges: all of them, with how many awards and members each has. Nobody who holds one is named.';
revoke all on function public.admin_secret_badges() from public, anon, authenticated, service_role;
grant execute on function public.admin_secret_badges() to authenticated;

create function public.create_secret_badge(p_spotify_id text, p_name text, p_description text, p_image_url text, p_scope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_description text := btrim(coalesce(p_description, ''));
  v_picture text := nullif(btrim(coalesce(p_image_url, '')), '');
  v_key text;
  v_badge public.secret_badge_definitions;
begin
  perform private.require_permission('badges.manage');
  if p_spotify_id is null or p_spotify_id !~ '^[A-Za-z0-9]{22}$' or char_length(v_name) not between 1 and 100 or char_length(v_description) not between 1 and 300
     or p_scope is null or p_scope not in ('lifetime', 'year') then
    raise exception using errcode = '22023', message = 'A secret badge needs an artist, a name, a description and how it is unlocked.', hint = 'fields';
  end if;
  if not private.secret_badge_picture_ok(v_picture) then
    raise exception using errcode = '22023', message = 'The picture must be the artist''s from Spotify or lie in our own store.', hint = 'picture';
  end if;
  v_key := 'secret_' || btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'), '_');
  if v_key = 'secret_' or v_key like 'secret\_merch\_%' then
    raise exception using errcode = '22023', message = 'Choose a name with letters or numbers that does not start with "merch".', hint = 'name';
  end if;
  -- An artist or a name that already has a badge is answered with it, so that a revoked one is reactivated and not made a second time.
  select * into v_badge from public.secret_badge_definitions d where d.spotify_id = p_spotify_id or d.key = v_key order by (d.spotify_id = p_spotify_id) desc limit 1;
  if found then
    return jsonb_build_object('status', 'exists', 'existing', jsonb_build_object('id', v_badge.id, 'name', v_badge.name, 'revoked', v_badge.revoked_at is not null));
  end if;
  insert into public.secret_badge_definitions (key, spotify_id, name, description, image_url, scope)
    values (v_key, p_spotify_id, v_name, v_description, v_picture, p_scope) returning * into v_badge;
  return jsonb_build_object('status', 'created', 'definition', private.secret_badge_view(v_badge));
end;
$$;
comment on function public.create_secret_badge(text, text, text, text, text) is 'badges.manage: a new secret badge for one artist, or the one the artist or the name already has.';
revoke all on function public.create_secret_badge(text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_secret_badge(text, text, text, text, text) to authenticated;

create function public.change_secret_badge(p_id uuid, p_name text default null, p_description text default null, p_scope text default null, p_archived boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_badge public.secret_badge_definitions;
begin
  perform private.require_permission('badges.manage');
  if (p_name is not null and char_length(btrim(p_name)) not between 1 and 100) or (p_description is not null and char_length(btrim(p_description)) not between 1 and 300)
     or p_scope not in ('lifetime', 'year') then
    raise exception using errcode = '22023', message = 'This is not a name, a description or a way to unlock a badge.', hint = 'fields';
  end if;
  select * into v_badge from public.secret_badge_definitions d where d.id = p_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'secret_badge_not_found';
  end if;
  -- What stays the same is no change: the form of an awarded badge sends its own unlock type again.
  if (p_name is not null and btrim(p_name) is distinct from v_badge.name) or (p_description is not null and btrim(p_description) is distinct from v_badge.description)
     or (p_scope is not null and p_scope is distinct from v_badge.scope) or (p_archived is not null and p_archived <> (v_badge.archived_at is not null)) then
    update public.secret_badge_definitions d
       set name = coalesce(btrim(p_name), d.name), description = coalesce(btrim(p_description), d.description), scope = coalesce(p_scope, d.scope),
           archived_at = case when p_archived is null or p_archived = (d.archived_at is not null) then d.archived_at when p_archived then clock_timestamp() end
     where d.id = p_id returning * into v_badge;
  end if;
  return private.secret_badge_view(v_badge);
end;
$$;
comment on function public.change_secret_badge(uuid, text, text, text, boolean) is 'badges.manage: changes, archives or restores a secret badge. What is left out stays. What may change when is decided by the triggers of the table.';
revoke all on function public.change_secret_badge(uuid, text, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.change_secret_badge(uuid, text, text, text, boolean) to authenticated;

create function public.delete_secret_badge(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('badges.manage');
  delete from public.secret_badge_definitions d where d.id = p_id;
  return found;
end;
$$;
comment on function public.delete_secret_badge(uuid) is 'badges.manage: deletes a secret badge that nobody was ever awarded (the trigger refuses any other). False when it is gone already.';
revoke all on function public.delete_secret_badge(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_secret_badge(uuid) to authenticated;

-- One release long both ways: the person's own session asks for badges.revoke, the server's key names an administrator as before.
create function private.require_badge_revoker()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor record;
begin
  if coalesce(current_setting('role', true), 'none') <> 'service_role' then
    perform private.require_permission('badges.revoke');
    return;
  end if;
  select a.kind, a.is_admin into v_actor from private.audit_actor() a;
  if v_actor.kind is distinct from 'member' or not coalesce(v_actor.is_admin, false) then
    raise exception using errcode = '42501', message = 'Only an administrator can revoke or reactivate a secret badge.';
  end if;
end;
$$;
revoke all on function private.require_badge_revoker() from public, anon, authenticated, service_role;

create or replace function public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_definition public.secret_badge_definitions;
  v_awards integer;
  v_members integer;
  v_at timestamptz;
begin
  perform private.require_badge_revoker();
  if p_id is null or p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then
    raise exception using errcode = '22023', message = 'A revocation needs a reason of 3 to 300 characters.';
  end if;

  -- Award writers hold the epoch lock until they commit: wait for any in flight, then hold the definition.
  perform 1 from private.badge_input_epoch where singleton for update;
  select * into v_definition from public.secret_badge_definitions d where d.id = p_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'secret_badge_not_found';
  end if;
  if v_definition.revoked_at is not null then
    return jsonb_build_object('already_revoked', true, 'awards', 0, 'members', 0, 'revoked_at', v_definition.revoked_at);
  end if;

  select count(*)::integer, count(distinct coalesce(b.user_id::text, 'legacy:' || b.legacy_user_name))::integer
    into v_awards, v_members
    from public.user_badges b
   where b.badge_key in (v_definition.key, private.secret_twin_key(v_definition.key));
  if v_awards is distinct from p_expected_awards or v_members is distinct from p_expected_members then
    raise exception using errcode = 'PT409', message = 'revocation_changed',
      detail = jsonb_build_object('awards', v_awards, 'members', v_members)::text;
  end if;

  delete from public.user_badges b where b.badge_key in (v_definition.key, private.secret_twin_key(v_definition.key));

  v_at := clock_timestamp();
  update public.secret_badge_definitions d
     set archived_at = coalesce(d.archived_at, v_at), revoked_at = v_at, revoked_reason = btrim(p_reason)
   where d.id = p_id;

  update private.audit_changes c
     set changes = c.changes || jsonb_build_object('revoked_awards', jsonb_build_object('to', v_awards),
                                                   'revoked_members', jsonb_build_object('to', v_members))
   where c.event_id = private.audit_event() and c.entity_type = 'secret_badge' and c.entity_id = p_id;

  return jsonb_build_object('already_revoked', false, 'awards', v_awards, 'members', v_members, 'revoked_at', v_at);
end;
$function$;
grant execute on function public.revoke_secret_badge(uuid, text, integer, integer) to authenticated;

create or replace function public.reactivate_secret_badge(p_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_definition public.secret_badge_definitions;
begin
  perform private.require_badge_revoker();
  if p_id is null or p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then
    raise exception using errcode = '22023', message = 'A reactivation needs a reason of 3 to 300 characters.';
  end if;

  -- Award writers hold the epoch lock until they commit: wait for any in flight, then hold the definition.
  perform 1 from private.badge_input_epoch where singleton for update;
  select * into v_definition from public.secret_badge_definitions d where d.id = p_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'secret_badge_not_found';
  end if;
  if v_definition.revoked_at is null then
    return jsonb_build_object('reactivated', false);
  end if;

  perform set_config('show_tracker.badge_reactivation', p_id::text, true);
  update public.secret_badge_definitions d
     set revoked_at = null, revoked_reason = null, archived_at = null
   where d.id = p_id;
  perform set_config('show_tracker.badge_reactivation', '', true);

  update private.audit_changes c
     set changes = c.changes || jsonb_build_object('reactivation_reason', jsonb_build_object('to', btrim(p_reason)))
   where c.event_id = private.audit_event() and c.entity_type = 'secret_badge' and c.entity_id = p_id;

  return jsonb_build_object('reactivated', true, 'revoked_at', v_definition.revoked_at);
end;
$function$;
grant execute on function public.reactivate_secret_badge(uuid, text) to authenticated;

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
