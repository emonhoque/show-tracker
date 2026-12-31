-- Provisional (V2.3.9): what the member's offline copy is made of, in one short text (DR-474 (5), FT-0275).
--
-- Why. An open application asks every 15 to 60 minutes whether its offline copy is still current. Until now the server built the whole copy to find
-- out, and threw it away when nothing had changed.
--
-- What.
--   public.offline_copy_version  a digest of the rows the caller's copy is made of. Two equal answers mean an equal copy; it holds nothing readable.
--
-- SECURITY INVOKER on purpose: it reads with the member's own rights, so whatever changes what they may see (a policy, a feature, a leaving member)
-- changes the answer too, exactly as it changes the copy. It names the columns the copy shows. lib/offline/snapshot.server.ts is the reader it
-- stands for; tests/offline/offline-version.test.mjs changes every column of every table that reader touches and fails when this function misses one.
--
-- What does not change: no table, no row, no policy, no write, no trigger.
-- Compatibility: the application before this one does not call it, and this application builds the whole copy, as before, where it is missing.
-- Rollback: drop the function.
begin;
set local lock_timeout = '5s';

create function public.offline_copy_version(p_from timestamp with time zone, p_to timestamp with time zone, p_edition_after timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
  with planned as (
    select s.id, s.series_id from public.shows s join public.rsvps r on r.show_id = s.id
     where r.user_id = (select auth.uid()) and r.status in ('going', 'maybe', 'not_going') and s.date_time between p_from and p_to
  ), festivals as (
    select g.id from public.show_series g where g.type = 'festival' and g.id in (select p.series_id from planned p)
  ), copied as materialized (
    -- The days of every edition: which edition the copy is about depends on the days that are not over (p_edition_after).
    select s.* from public.shows s where s.id in (select p.id from planned p) or s.series_id in (select f.id from festivals f)
  ), items as materialized (
    select i.* from public.show_schedule_items i where i.show_id in (select c.id from copied c)
  ), lineup as materialized (
    select l.* from public.show_lineup l where l.show_id in (select c.id from copied c)
  ), parts(part) as (
    select jsonb_build_array('planned', p.id) from planned p
    union all select jsonb_build_array('show', to_jsonb(c), c.date_time > p_edition_after) from copied c
    union all select jsonb_build_array('group', g.id, g.slug, g.name, g.description, g.artwork_url, g.type) from public.show_series g where g.id in (select c.series_id from copied c)
    union all select jsonb_build_array('venue', v.id, v.slug, v.name, v.address, v.city, v.region, v.country, v.time_zone) from public.venues v where v.id in (select c.venue_id from copied c)
    union all select jsonb_build_array('answer', r.id, r.show_id, r.user_id, r.name, r.status) from public.rsvps r where r.show_id in (select c.id from copied c)
    union all select jsonb_build_array('claimed', d.rsvp_id) from public.claimed_duplicate_rsvps(array(select c.id from copied c)) d
    union all select jsonb_build_array('guests', g.show_id, g.user_id, g.guests) from public.rsvp_guests g where g.show_id in (select c.id from copied c)
    union all select jsonb_build_array('ticket', t.show_id, t.user_id, t.status) from public.show_ticket_status t where t.show_id in (select c.id from copied c)
    union all select jsonb_build_array('my ticket', t.show_id, t.question_state, t.provider_override, t.access_method) from public.show_ticket_private t
      where t.user_id = (select auth.uid()) and t.show_id in (select c.id from copied c)
    union all select jsonb_build_array('lineup', l.id, l.show_id, l.slot, l.billed_name, l.billing, l.artist_id) from lineup l
    union all select jsonb_build_array('artist', a.id, a.artist_name, a.slug, a.spotify_id, a.spotify_url, a.image_url) from public.artists a where a.id in (select l.artist_id from lineup l)
    union all select jsonb_build_array('details', d.show_id, d.details) from public.show_companion d where d.show_id in (select c.id from copied c)
    union all select jsonb_build_array('time', i.id, i.show_id, i.kind, i.label, i.entry_id, i.stage, i.starts_at, i.ends_at) from items i
    union all select jsonb_build_array('changed by', e.show_id, e.edited_by, e.edited_at) from public.show_schedule_edits e where e.show_id in (select c.id from copied c)
    union all select jsonb_build_array('plan', p.user_id, p.item_id, p.created_at) from public.companion_set_picks p where p.item_id in (select i.id from items i)
    union all select jsonb_build_array('checklist', k.id, k.show_id, k.builtin, k.label, k.done, k.created_at) from public.companion_checklist_items k
      where k.user_id = (select auth.uid()) and k.show_id in (select c.id from copied c)
    union all select jsonb_build_array('information', n.id, n.series_id, n.kind, n.title, n.body, n.url, n.sort_order, n.created_at) from public.festival_info_items n where n.series_id in (select f.id from festivals f)
    union all select jsonb_build_array('look', b.series_id, b.accent, b.logo_url, b.banner_url, b.stage_colors) from public.festival_branding b where b.series_id in (select f.id from festivals f)
    union all select jsonb_build_array('member', m.id, m.display_name, m.username, m.avatar_url) from public.profiles m
    union all select jsonb_build_array('features', public.my_features())
  )
  select encode(sha256(convert_to(string_agg(part::text, E'\n' order by part::text collate "C"), 'UTF8')), 'hex') from parts
$function$;
comment on function public.offline_copy_version(p_from timestamp with time zone, p_to timestamp with time zone, p_edition_after timestamp with time zone) is
  'A digest of everything the signed-in member''s offline copy is made of (FT-0275), so an unchanged copy is recognized without building it. SECURITY INVOKER: row-level security decides what counts, as in the copy itself.';
revoke all on function public.offline_copy_version(p_from timestamp with time zone, p_to timestamp with time zone, p_edition_after timestamp with time zone) from public, anon, authenticated, service_role;
grant execute on function public.offline_copy_version(p_from timestamp with time zone, p_to timestamp with time zone, p_edition_after timestamp with time zone) to authenticated;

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
