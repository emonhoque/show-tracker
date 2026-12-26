-- MIG-120 (V2.2.4): a member may hide the optional features they do not use (FT-0384, DEC-940, DEC-944).
--
-- member_preferences.feature_visibility holds the member's own explicit choices only: {"spending": false}. A feature that is not
-- in it has its starting state, which the application's one list of features decides (lib/features.ts), so a later feature joins
-- without a migration and may start hidden. Hiding is a matter of display: no other row changes, and no policy or grant asks for it.
--
-- One thing outside the application's pages follows the choice: a member who hides the bucket list gets no new bucket list alerts.
-- Nothing is recorded for the shows left out, so one that is still ahead when the list is shown again is alerted once.
--
-- Compatibility: additive; the previous application does not read the column. Rollback: restore the function from MIG-109, then drop
-- set_my_feature_visibility and the column.
begin;

alter table public.member_preferences add column feature_visibility jsonb default '{}'::jsonb not null;
alter table public.member_preferences add constraint member_preferences_feature_visibility_shape
  check (jsonb_typeof(feature_visibility) = 'object' and length(feature_visibility::text) <= 1000);
comment on column public.member_preferences.feature_visibility is
  'Which optional features the member chose to show (true) or hide (false), by feature id (FT-0384). A feature that is absent has its starting state. Display only: never consulted for access.';
grant insert (feature_visibility), update (feature_visibility) on table public.member_preferences to authenticated;

create function public.set_my_feature_visibility(p_feature text, p_visible boolean)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_saved jsonb;
begin
  if p_visible is null or p_feature is null or p_feature !~ '^[a-z][a-z_]{0,39}$' then
    raise exception 'Choose a feature and whether it is shown' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  -- One feature at a time, merged in the row itself: two devices that change different features do not undo each other.
  insert into public.member_preferences as m (user_id, feature_visibility)
  values ((select auth.uid()), jsonb_build_object(p_feature, p_visible))
  on conflict (user_id) do update set feature_visibility = m.feature_visibility || excluded.feature_visibility
  returning m.feature_visibility into v_saved;
  return v_saved;
end;
$$;
comment on function public.set_my_feature_visibility(text, boolean) is
  'Shows or hides one optional feature for the caller and returns all of the caller''s choices. SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.set_my_feature_visibility(text, boolean) from public, anon, service_role;
grant execute on function public.set_my_feature_visibility(text, boolean) to authenticated;

-- As in MIG-109, without the members who hid the bucket list.
create or replace function public.notification_bucket_list_candidates(p_now timestamp with time zone)
returns table (user_id uuid, artist_id uuid, artist_name text, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct b.user_id, b.artist_id, a.artist_name, s.id, s.title, s.venue, s.city, s.date_time
    from public.artist_bucket_list b
    join public.artists a on a.id = b.artist_id
    join public.show_lineup l on l.artist_id = b.artist_id
    join public.shows s on s.id = l.show_id and s.recycled_at is null
                       and s.date_time > p_now and s.date_time < p_now + interval '1 year'
   where b.alerts
     and private.account_is_active(b.user_id)
     and not exists (select 1 from public.member_preferences m where m.user_id = b.user_id and m.feature_visibility -> 'bucket_list' = 'false'::jsonb)
     and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = b.user_id and r.status in ('going', 'maybe'))
     and not exists (select 1 from private.bucket_list_alerts x where x.user_id = b.user_id and x.artist_id = b.artist_id and x.show_id = s.id)
   order by s.date_time, b.user_id
   limit 5000;
$$;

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
