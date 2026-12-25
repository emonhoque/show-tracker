-- MIG-106 (V2.2): achievement reveals (FT-0187). A newly earned award keeps its place in a list until the member has seen its reveal on
-- the Badges page.
--
-- Why: public.member_preferences.badges_acknowledged_through is one time for every award, and any surface moves it. Home's check
-- claims a new award for its small notice, so by the time the member opens Badges nothing says it is still to be revealed there;
-- and awards recorded together share one time, so a member who leaves after the first of several could not be shown the rest.
--
-- 1. public.member_preferences.badges_to_reveal: the awards ("key|year", the id the application uses) still waiting, oldest first.
--    Presentation only. Members read their own row (existing policy) and have no grant to write the column.
-- 2. public.claim_badge_notifications(): unchanged in what it delivers and when; in the same transaction it now also adds what it
--    delivered to the list, and returns the list as "to_reveal". What counts as new stays the one rule here: version 1 awards
--    recorded since the last claim, never a backfill or history. So no award a member already holds is ever announced by this
--    migration: every list starts empty.
-- 3. public.complete_badge_reveals(p_ids): takes awards the member has seen off their own list. SECURITY DEFINER because the column
--    has no member grant (a member can only shorten the list, never write to it); it acts only for auth.uid(), checks membership and
--    has an empty search path.
--
-- Account consolidation (MIG-100) keeps the kept account's list; the duplicate's is not carried over.
-- Compatibility: the application in production reads neither, and ignores the added key, so it keeps working. Additive.
begin;

alter table public.member_preferences
  add column badges_to_reveal text[] default '{}'::text[] not null;
comment on column public.member_preferences.badges_to_reveal is
  'Awards ("key|year") whose reveal on the Badges page the member has not seen yet, oldest first (FT-0187). Written only by public.claim_badge_notifications() and public.complete_badge_reveals().';

create or replace function public.claim_badge_notifications() returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_through timestamptz;
  v_items jsonb;
  v_newest timestamptz;
  v_reveal text[];
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have achievements.';
  end if;
  perform 1 from private.badge_input_epoch e where e.singleton for share;
  insert into public.member_preferences (user_id) values (v_user) on conflict (user_id) do nothing;
  select m.badges_acknowledged_through into v_through
    from public.member_preferences m where m.user_id = v_user for update;

  with unseen as (
    select b.badge_key, b.scope_year, b.unlocked_at, b.metadata ->> 'achievedOn' as achieved_on,
           b.metadata ->> 'image_url' as recorded_image
      from public.user_badges b
     where b.user_id = v_user
       and b.unlocked_at > coalesce(v_through, '-infinity'::timestamptz)
       and b.metadata ->> 'v' = '1'
       and coalesce(b.metadata ->> 'origin', '') <> 'backfill'
  ), shown as (
    select u.*, null::text as secret_kind, null::text as secret_name, null::text as secret_image_url
      from unseen u
     where u.badge_key in (select r.key from private.badge_registry() r where r.status in ('active', 'superseded'))
    union all
    select u.*, 'artist', d.name, coalesce(d.image_url, u.recorded_image)
      from unseen u join public.secret_badge_definitions d on d.key = u.badge_key
    union all
    select u.*, 'merch', d.name, coalesce(d.image_url, u.recorded_image)
      from unseen u join public.secret_badge_definitions d on private.secret_twin_key(d.key) = u.badge_key
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'badge_key', s.badge_key, 'scope_year', s.scope_year, 'unlocked_at', s.unlocked_at,
           'achieved_on', s.achieved_on, 'secret_kind', s.secret_kind, 'secret_name', s.secret_name,
           'secret_image_url', s.secret_image_url))
           order by s.unlocked_at, s.badge_key, s.scope_year), '[]'::jsonb),
         max(s.unlocked_at)
    into v_items, v_newest
    from shown s;

  -- What still waits for its reveal on the Badges page: the earlier ones, then what this claim delivered, oldest first. An award
  -- that has gone since (a correction, a revoked secret) leaves the list here.
  select coalesce(array_agg(w.id order by w.n), '{}'::text[]) into v_reveal
    from (
      select p.id, min(p.n) as n
        from (
          select e.id, e.n from public.member_preferences m, unnest(m.badges_to_reveal) with ordinality e(id, n) where m.user_id = v_user
          union all
          select (i.item ->> 'badge_key') || '|' || coalesce(i.item ->> 'scope_year', ''), 1000000 + i.n
            from jsonb_array_elements(v_items) with ordinality i(item, n)
        ) p
       where exists (select 1 from public.user_badges b
                      where b.user_id = v_user and b.badge_key || '|' || coalesce(b.scope_year::text, '') = p.id)
       group by p.id
    ) w;

  update public.member_preferences m
     set badges_acknowledged_through = coalesce(v_newest, m.badges_acknowledged_through), badges_to_reveal = v_reveal
   where m.user_id = v_user and (v_newest is not null or m.badges_to_reveal is distinct from v_reveal);
  return jsonb_build_object('items', v_items, 'through', coalesce(v_newest, v_through), 'to_reveal', to_jsonb(v_reveal));
end;
$$;

create function public.complete_badge_reveals(p_ids text[]) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have achievements.';
  end if;
  update public.member_preferences m
     set badges_to_reveal = array(select e.id from unnest(m.badges_to_reveal) with ordinality e(id, n) where e.id <> all (p_ids) order by e.n)
   where m.user_id = v_user and m.badges_to_reveal && p_ids;
end;
$$;
comment on function public.complete_badge_reveals(text[]) is
  'Takes awards off the caller''s own list of reveals still to be seen (FT-0187). Acts only for auth.uid(); the list can only get shorter.';

revoke all on function public.complete_badge_reveals(text[]) from public, anon, authenticated, service_role;
grant execute on function public.complete_badge_reveals(text[]) to authenticated;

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
