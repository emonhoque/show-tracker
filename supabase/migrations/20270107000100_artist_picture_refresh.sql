-- MIG-119 (V2.2.4): artist pictures are read from Spotify again about once a week (FT-0396).
--
-- Artists change their Spotify picture. A daily job of the application (app/api/cron/artist-pictures) asks for the artists that are due,
-- reads each from Spotify and hands the answer back. When an artist was last read is kept here, apart from artists.last_checked, which
-- belongs to the release check and its cooldown. Only the picture can change, never the name, and an uploaded picture is never touched:
-- an artist who has one is not even asked for.
--
-- Both functions are SECURITY DEFINER because the table is private, and only the service role may call them; the route calls them after it
-- has verified the job secret. A changed picture is recorded in the audit log by the trigger on artists, like every other change.
--
-- Compatibility: the previous application uses none of this. Without a schedule nothing runs. Rollback: remove the schedule, then drop the
-- two functions and the table.
begin;

create table private.artist_picture_checks (
  artist_id  uuid primary key references public.artists (id) on delete cascade,
  checked_at timestamptz not null default now()
);
comment on table private.artist_picture_checks is 'When the Spotify picture of an artist was last read by the scheduled job (FT-0396, MIG-119).';
alter table private.artist_picture_checks enable row level security;
revoke all on table private.artist_picture_checks from public, anon, authenticated, service_role;

create function public.artist_pictures_due()
returns table (id uuid, spotify_id text, image_url text)
language sql
stable
security definer
set search_path = ''
as $function$
  with linked as (
    select a.id, a.spotify_id, a.image_url
      from public.artists a
     where a.spotify_id is not null
       and (a.image_url is null or a.image_url ~* '^https://i\.scdn\.co/')
  )
  select l.id, l.spotify_id, l.image_url
    from linked l
    left join private.artist_picture_checks c on c.artist_id = l.id
   where c.checked_at is null or c.checked_at < now() - interval '6 days 12 hours'
   order by c.checked_at nulls first, l.id
   limit least(100, greatest(10, (select ceil(count(*) / 6.0)::integer from linked)))
$function$;
comment on function public.artist_pictures_due() is
  'The artist picture job only (service_role): linked artists without an uploaded picture that were not read for about a week, longest ago first; about a sixth of them all, 10 to 100, so a daily run reaches each within the week.';
revoke all on function public.artist_pictures_due() from public, anon, authenticated, service_role;
grant execute on function public.artist_pictures_due() to service_role;

create function public.record_artist_picture(p_artist_id uuid, p_spotify_id text, p_expected text, p_image text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_artist record;
  v_result text := 'unchanged';
begin
  if p_image is not null and p_image !~* '^https://i\.scdn\.co/[^[:space:]]+$' then
    raise exception using errcode = '22023', message = 'That is not a Spotify picture.';
  end if;
  select a.spotify_id, a.image_url into v_artist from public.artists a where a.id = p_artist_id for update;
  -- Linked to another profile, given another picture or removed since it was asked for: that is newer, so nothing is written.
  if not found or v_artist.spotify_id is distinct from p_spotify_id or v_artist.image_url is distinct from p_expected
     or (v_artist.image_url is not null and v_artist.image_url !~* '^https://i\.scdn\.co/') then
    return 'moved_on';
  end if;
  if p_image is not null and p_image is distinct from v_artist.image_url then
    update public.artists set image_url = p_image where id = p_artist_id;
    v_result := 'changed';
  end if;
  insert into private.artist_picture_checks as c (artist_id, checked_at) values (p_artist_id, now())
    on conflict (artist_id) do update set checked_at = excluded.checked_at;
  return v_result;
end;
$function$;
comment on function public.record_artist_picture(uuid, text, text, text) is
  'The artist picture job only (service_role): what Spotify answered for one artist. Stores a changed picture while the artist still has the profile and the picture it was asked for with, and marks it as read. No picture at Spotify (null) keeps the stored one. Answers changed, unchanged or moved_on.';
revoke all on function public.record_artist_picture(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_artist_picture(uuid, text, text, text) to service_role;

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
