-- Provisional (V2.3.9): no number and no pin until it is integrated. It needs private.spotify_refresh_release_checks (20270201000000) and none of
-- the provisional files before it.
--
-- An old release whose release date Spotify corrects to these days is not announced as new, whoever writes the correction. Until now only the Spotify
-- refresh looked at this; a member's "Check for new releases" and the Music Bot write to the table themselves. So the table decides.
--
-- What tells an old release from a new one that had a wrong date at first is how long Show Tracker has known it:
--   * It was stored before the eve of its new date, with a date that had passed the two days of the announcements: it was out already. Not announced.
--   * It was stored on the eve or later: it is new, and the first date was wrong (Spotify first said only the year, for example). Announced as before.
--     The eve, because a release is out in the east some hours before its day begins in New York.
-- The refresh itself keeps its own rule in record_spotify_release_refresh, which is the same here: it reads no release that is less than six and a half
-- days old. A correction to a day still to come ends the silence, and the release is announced on that day.
--
-- Compatibility: one function and one trigger, no table, column or right. No row that exists changes, and an announcement already sent stays as it is.
-- The application and the bots need no change. Rollback: drop trigger release_date_corrected on public.releases; drop function
-- private.release_date_corrected().
begin;
set local lock_timeout = '5s';

create function private.release_date_corrected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/New_York')::date;
begin
  if new.release_date > v_today then
    update private.spotify_refresh_release_checks c set suppress_announcement = false, updated_at = now()
     where c.release_id = new.id and c.suppress_announcement;
  elsif old.release_date < v_today - 2
    and coalesce((new.created_at at time zone 'America/New_York')::date < new.release_date - 1, true) then
    -- A row that is new here was not read by anybody yet, so it has no time of a check.
    insert into private.spotify_refresh_release_checks as c (release_id, suppress_announcement) values (new.id, true)
    on conflict (release_id) do update set suppress_announcement = true, updated_at = now() where not c.suppress_announcement;
  end if;
  return null;
end;
$$;
comment on function private.release_date_corrected() is
  'After a release date changed: an old release that Show Tracker knew before the eve of its corrected date is not announced as new (FT-0316).';
revoke all on function private.release_date_corrected() from public, anon, authenticated, service_role;

create trigger release_date_corrected after update of release_date on public.releases
  for each row when (old.release_date is distinct from new.release_date)
  execute function private.release_date_corrected();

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
