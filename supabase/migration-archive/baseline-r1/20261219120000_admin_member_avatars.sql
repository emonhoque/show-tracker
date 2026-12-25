-- Show Tracker V2 · FT-0031 · Member avatars in the administrative member directory
--
-- Before: Administration > Registration and Members listed each member with initials only, because the directory function
-- returned no photo.
-- After: each member in the page carries their profile `avatar_url` (null when they have none). Nothing else changes: the same
-- members, the same order and page size, the same fields and the same administrator-only check. The application shows the photo
-- only after its own trusted-host check (lib/avatar-url.ts); the column is already constrained by profiles_avatar_url_trusted.
--
-- The return type stays jsonb, so this is a CREATE OR REPLACE of the private implementation. Its owner, its privileges and the
-- public SECURITY INVOKER wrapper `public.list_registration_members(integer)` (which calls it) are unchanged.
--
-- Why SECURITY DEFINER (unchanged): the function reads auth.users and auth.identities, which no API role can. It checks
-- private.is_admin() first and has a fixed empty search_path. An avatar address is information any signed-in member can already
-- read on another member's profile, so an administrator learns nothing new.

begin;

create or replace function private.list_registration_members(p_offset integer)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'Invalid member list offset.';
  end if;

  return (
    with members as (
      select p.id, p.display_name, p.username, p.avatar_url, p.created_at as joined_at,
        u.last_sign_in_at, u.email_confirmed_at is not null as email_verified,
        a.user_id is not null as is_admin,
        p.id = (select auth.uid()) as is_self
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
      'members', coalesce(jsonb_agg(to_jsonb(page) order by joined_at desc, id desc), '[]'::jsonb)
    )
    from page
  );
end;
$function$;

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
