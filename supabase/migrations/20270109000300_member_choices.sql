-- MIG-129 (V2.2.6): three choices a member keeps with the account (FT-0286, FT-0400), and Undo for the bucket list (DR-472).
--
-- music_service and maps_service: which service links open first ('spotify' or 'apple_music'; 'google' or 'apple'). Empty means that
-- the member never chose, and links keep the order they always had. The other service stays reachable everywhere: this orders links
-- and hides none.
--
-- recap_posters: the posters a member chose for the Poster Wall of each Recap, by its year or 'all': {"2026": {"order": [...],
-- "left": [...], "all": false}}. A poster is named by a show the member attended. Display only, and private: the application keeps
-- only shows that are in the member's own Recap when it reads the choice, so one no longer attended drops out by itself.
--
-- restore_bucket_artist puts an artist a member has just removed back on their list with the day they were listed, which an ordinary
-- insert cannot set. It concerns the caller's own, private list only.
--
-- Compatibility: additive; the previous application does not read the columns. Rollback: drop the three functions, then the columns.
begin;

alter table public.member_preferences
  add column music_service text,
  add column maps_service text,
  add column recap_posters jsonb default '{}'::jsonb not null;
alter table public.member_preferences
  add constraint member_preferences_music_service_known check (music_service in ('spotify', 'apple_music')),
  add constraint member_preferences_maps_service_known check (maps_service in ('google', 'apple')),
  add constraint member_preferences_recap_posters_shape check (jsonb_typeof(recap_posters) = 'object' and length(recap_posters::text) <= 100000);
comment on column public.member_preferences.music_service is
  'The music service whose links come first for the member: spotify or apple_music. Empty: never chosen (FT-0286). Never hides the other one.';
comment on column public.member_preferences.maps_service is
  'The maps app directions open first for the member: google or apple. Empty: never chosen (FT-0286). Never hides the other one.';
comment on column public.member_preferences.recap_posters is
  'The posters the member chose for the Poster Wall of each Recap, by year or "all" (FT-0400). Shows are named by id; one the member no longer attended is ignored when it is read.';
grant insert (music_service, maps_service, recap_posters), update (music_service, maps_service, recap_posters) on table public.member_preferences to authenticated;

create function public.set_my_link_service(p_kind text, p_service text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_saved text;
begin
  if not coalesce((p_kind = 'music' and p_service in ('spotify', 'apple_music')) or (p_kind = 'maps' and p_service in ('google', 'apple')), false) then
    raise exception 'Choose one of the services offered' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  -- One choice at a time: two devices that change different ones do not undo each other.
  if p_kind = 'music' then
    insert into public.member_preferences as m (user_id, music_service) values ((select auth.uid()), p_service)
    on conflict (user_id) do update set music_service = excluded.music_service
    returning m.music_service into v_saved;
  else
    insert into public.member_preferences as m (user_id, maps_service) values ((select auth.uid()), p_service)
    on conflict (user_id) do update set maps_service = excluded.maps_service
    returning m.maps_service into v_saved;
  end if;
  return v_saved;
end;
$$;
comment on function public.set_my_link_service(text, text) is
  'Saves which music service or maps app comes first for the caller and returns it. SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.set_my_link_service(text, text) from public, anon, service_role;
grant execute on function public.set_my_link_service(text, text) to authenticated;

create function public.set_my_recap_posters(p_recap text, p_choice jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_saved jsonb;
begin
  if p_recap is null or p_recap !~ '^(all|[12][0-9]{3})$' then
    raise exception 'Choose a Recap' using errcode = '22023';
  end if;
  -- Nothing given is the automatic choice again.
  if p_choice is not null and not coalesce(
    jsonb_typeof(p_choice) = 'object'
    and jsonb_typeof(p_choice -> 'order') = 'array' and jsonb_array_length(p_choice -> 'order') between 1 and 60
    and jsonb_typeof(p_choice -> 'left') = 'array' and jsonb_array_length(p_choice -> 'left') <= 60
    and jsonb_typeof(p_choice -> 'all') = 'boolean'
    and (p_choice - array['order', 'left', 'all']) = '{}'::jsonb
    and not exists (
      select 1 from jsonb_array_elements((p_choice -> 'order') || (p_choice -> 'left')) e
       where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    ), false) then
    raise exception 'This is not a choice of posters' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, recap_posters)
  values ((select auth.uid()), case when p_choice is null then '{}'::jsonb else jsonb_build_object(p_recap, p_choice) end)
  on conflict (user_id) do update set recap_posters = (m.recap_posters - p_recap) || excluded.recap_posters
  returning m.recap_posters -> p_recap into v_saved;
  return v_saved;
end;
$$;
comment on function public.set_my_recap_posters(text, jsonb) is
  'Saves the posters the caller chose for one Recap, or forgets them when nothing is given, and returns what is kept. SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.set_my_recap_posters(text, jsonb) from public, anon, service_role;
grant execute on function public.set_my_recap_posters(text, jsonb) to authenticated;

create function public.restore_bucket_artist(p_artist_id uuid, p_listed_at timestamp with time zone, p_alerts boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not (select private.is_member()) then
    raise exception 'Only members have a bucket list' using errcode = '42501';
  end if;
  if p_artist_id is null or p_listed_at is null or p_listed_at > now() then
    raise exception 'The day the artist was listed is missing or still to come' using errcode = '22023';
  end if;
  -- Listed again in the meantime: that entry stays as it is.
  insert into public.artist_bucket_list (user_id, artist_id, created_at, alerts)
  values (v_user, p_artist_id, p_listed_at, coalesce(p_alerts, false))
  on conflict (user_id, artist_id) do nothing;
  return found;
end;
$$;
comment on function public.restore_bucket_artist(uuid, timestamp with time zone, boolean) is
  'Undo of a removal from the bucket list (DR-472): the entry comes back with the day it was listed. False when the artist is listed already. Acts only for auth.uid().';
revoke all on function public.restore_bucket_artist(uuid, timestamp with time zone, boolean) from public, anon, service_role;
grant execute on function public.restore_bucket_artist(uuid, timestamp with time zone, boolean) to authenticated;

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
