-- MIG-170 (provisional number): Edit Show refuses to replace a detail that somebody else changed while the form was open.
--
-- public.save_show_checked compared the ticket link, the provider and the poster with what the form had loaded. It now does the same for every
-- detail whose loaded value the caller sends in p_expected: the title, the notes, the photos link and the group each on their own; the day, the
-- clock and the place together, because a start is read in the time zone of its place. A detail that the caller sends as it already is never
-- conflicts. Everything else is as in 20270103000100: the lock, the three first details, public.save_show and its rights.
--
-- SECURITY INVOKER, the same signature, comment and grants (create or replace keeps them).
-- Compatibility: a caller that sends only the three first keys, as the previous application does, is answered as before. The new application
-- on a database without this file leaves unchanged details out by itself and is only not told about two changes of the same detail.
-- Rollback: create the function again from 20270103000100.
begin;
set local lock_timeout = '5s';

create or replace function public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb)
returns public.shows
language plpgsql
set search_path = ''
as $$
declare
  v_current jsonb;
  v_key text;
  v_keys text[];
begin
  perform private.lock_checked_show_write();
  select to_jsonb(s) into v_current from public.shows s where s.id = p_show_id for no key update;
  if not found then raise exception using errcode = 'P0002', message = 'Show not found.'; end if;
  foreach v_key in array array['ticket_url', 'ticket_provider', 'poster_url'] loop
    if p_show ? v_key and (p_show -> v_key) is distinct from (v_current -> v_key)
       and ((p_expected -> v_key) is distinct from (v_current -> v_key)
         or (v_key in ('ticket_url', 'ticket_provider') and
           ((p_expected -> 'ticket_url') is distinct from (v_current -> 'ticket_url')
             or (p_expected -> 'ticket_provider') is distinct from (v_current -> 'ticket_provider')))) then
      raise exception using errcode = 'PT409', message = 'The ticket information or poster changed. Reload the show before replacing it.',
        detail = 'show_details_changed';
    end if;
  end loop;

  -- Each list is one decision: it conflicts when the caller changes part of it and any part is no longer what the caller had loaded.
  for v_keys in select g.keys from (values (array['title']), (array['notes']), (array['google_photos_url']), (array['series_id']),
                                           (array['date_time', 'time_local', 'venue_id', 'venue', 'city'])) as g(keys) loop
    if exists (select 1 from unnest(v_keys) as k where p_show ? k and p_expected ? k and case when k = 'date_time'
                 then (p_show ->> k)::timestamp with time zone is distinct from (v_current ->> k)::timestamp with time zone
                 else (p_show ->> k) is distinct from (v_current ->> k) end)
       and exists (select 1 from unnest(v_keys) as k where p_expected ? k and case when k = 'date_time'
                 then (p_expected ->> k)::timestamp with time zone is distinct from (v_current ->> k)::timestamp with time zone
                 else (p_expected ->> k) is distinct from (v_current ->> k) end) then
      raise exception using errcode = 'PT409', message = 'Somebody else changed this show since you opened it. Nothing was saved.',
        detail = 'show_fields_changed';
    end if;
  end loop;
  return public.save_show(p_show_id, p_show, p_lineup, p_lineup_revision);
end;
$$;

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
