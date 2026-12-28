-- MIG-139 (V2.3.1): a file corrects the title, start, venue and lineup of shows, past ones included, after the effect on members was shown.
--
-- Until now run_data_import refused these fields (DEC-951), so a wrong time or an outdated venue name could only be corrected show by show in
-- Edit Show, without a preview. The checks of Edit Show still apply (save_show_details is called as before), and in addition:
--   the start, venue and city, and any lineup of a past show, are saved only with p_badge_epoch: the state of the records under which the
--     application worked out what changes for members and showed it. Anything that changed since refuses the import.
--   every value is compared with the one seen in the review, as for all other fields.
--   p_holds lists badges that only these corrections make possible, and badge dates that stay, as in MIG-127: nothing is awarded and no earned
--     badge is changed without a decision. It may only name shows this import touches.
--   a show at the same venue whose venue or city text is corrected tells nobody that its venue changed.
-- New shows still come only through the AI Importer, and nothing is deleted.
--
-- Edit Show follows the same rule when an administrator adds an artist to a past show: public.save_show_correction saves the show as
-- public.save_show_details does, under the epoch of the effect that was shown, and keeps the same holds in the same transaction.
--
--   private.check_import_epoch, private.keep_import_holds, private.quiet_show_text   the parts that need more rights than an administrator's session.
--
-- Compatibility: the new parameters have defaults, so the previous application's call with six named values still works and is still refused
-- for the fields above.
-- Rollback: drop the two functions and the three helpers; create run_data_import from 20270108000200 again with its comment and grants.
begin;

create function private.check_import_epoch(p_epoch text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_epoch text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import directories.';
  end if;
  select e.epoch::text into strict v_epoch from private.badge_input_epoch e where e.singleton for update;
  if v_epoch is distinct from p_epoch then
    raise exception using errcode = 'PT409', message = 'Something changed since you checked the effect. Check it again. Nothing was saved.', detail = 'import_effect_changed';
  end if;
end;
$$;

create function private.keep_import_holds(p_kind text, p_ids uuid[], p_holds jsonb, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import directories.';
  end if;
  if jsonb_typeof(p_holds) <> 'array' or p_kind not in ('shows', 'venues', 'groups') or exists (
    select 1 from jsonb_to_recordset(p_holds) h(shows uuid[]) cross join lateral unnest(h.shows) s(id)
     where not exists (select 1 from public.shows w where w.id = s.id and w.recycled_at is null and case p_kind when 'shows' then w.id when 'venues' then w.venue_id else w.series_id end = any (p_ids))) then
    raise exception using errcode = '22023', message = 'The held badges do not belong to this import.';
  end if;
  perform private.keep_badge_holds(p_holds, p_reason);
end;
$$;

create function private.quiet_show_text(p_show uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import directories.';
  end if;
  delete from private.notification_events e
   where e.kind = 'show.changed' and e.subject_id = p_show and e.xmin = pg_catalog.pg_current_xact_id()::xid;
end;
$$;
revoke all on function private.check_import_epoch(text), private.keep_import_holds(text, uuid[], jsonb, text), private.quiet_show_text(uuid) from public, anon, authenticated, service_role;
grant execute on function private.check_import_epoch(text), private.keep_import_holds(text, uuid[], jsonb, text), private.quiet_show_text(uuid) to authenticated;

drop function public.run_data_import(uuid, text, text, text, integer, jsonb);
-- p_changes as before. A show also takes "title", "date_time" with "time_local", "venue_id", "venue" and "city" in "set".
create function public.run_data_import(p_id uuid, p_kind text, p_format text, p_file_name text, p_rows integer, p_changes jsonb, p_holds jsonb default null, p_badge_epoch text default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_digest text;
  v_result jsonb;
  v_change jsonb;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_changed integer := 0;
  v_created integer := 0;
  v_show public.shows;
  v_answer jsonb;
  v_url text;
  v_label text;
  v_set jsonb;
  -- What decides which show a member was at, when, where and with whom: changed only after the effect on members was worked out.
  v_weighty constant text[] := array['date_time', 'time_local', 'venue_id', 'venue', 'city'];
  v_checked boolean := p_badge_epoch is not null;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import directories.';
  end if;
  if p_kind is null or p_kind not in ('artists', 'venues', 'groups', 'releases', 'shows') or p_format is null or p_format not in ('csv', 'json')
     or p_rows is null or p_rows not between 1 and 5000
     or p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'The import has no changes or too many.';
  end if;
  -- One import at a time, shared with the AI importer.
  perform pg_advisory_xact_lock(4170171);
  v_digest := encode(sha256(convert_to(jsonb_build_array(p_kind, p_changes)::text, 'UTF8')), 'hex');
  v_result := private.keep_data_transfer(p_id, 'import', p_kind, p_format, p_file_name, p_rows, v_digest, null);
  if v_result is not null then return v_result; end if;

  if exists (select 1 from jsonb_array_elements(p_changes) c where nullif(c ->> 'id', '') is not null group by c ->> 'id' having count(*) > 1) then
    raise exception using errcode = '22023', message = 'The import changes one record twice.';
  end if;

  -- The effect the administrator saw was worked out under this epoch. Any change of what badges are counted from since then means it has to be
  -- shown again. The row stays locked, so nothing can come between.
  if v_checked then
    perform private.check_import_epoch(p_badge_epoch);
  elsif p_holds is not null then
    raise exception using errcode = '22023', message = 'The import request is not valid.';
  end if;

  for v_change in select c.value from jsonb_array_elements(p_changes) c loop
    v_id := nullif(v_change ->> 'id', '')::uuid;
    if p_kind in ('artists', 'venues', 'groups') then
      v_id := private.apply_directory_change(p_kind, v_id, v_change -> 'expected', v_change -> 'set');
      if nullif(v_change ->> 'id', '') is null then v_created := v_created + 1; else v_changed := v_changed + 1; end if;

    elsif p_kind = 'releases' then
      if v_id is null or (v_change -> 'set') - 'apple_music_url' <> '{}'::jsonb or not ((v_change -> 'set') ? 'apple_music_url') then
        raise exception using errcode = '22023', message = 'A file changes only the Apple Music link of releases that exist.';
      end if;
      select r.name into v_label from public.releases r where r.id = v_id;
      if not found then raise exception using errcode = 'PT409', message = 'A release in this file no longer exists. Check the file again. Nothing was saved.'; end if;
      perform private.check_import_expected(v_label, (select jsonb_build_object('apple_music_url', r.apple_music_url) from public.releases r where r.id = v_id), v_change -> 'expected', v_change -> 'set');
      v_url := v_change -> 'set' ->> 'apple_music_url';
      v_answer := public.set_release_apple_music(v_id, coalesce(substring(v_url from 'i=([0-9]+)$'), substring(v_url from '([0-9]+)$')), v_url,
        case when v_url is null then null when v_url ~ 'i=[0-9]+$' then 'song' else 'album' end, (select r.apple_music_id from public.releases r where r.id = v_id));
      if v_answer ->> 'status' not in ('linked', 'unlinked', 'unchanged', 'updated') then
        raise exception using errcode = '22023', message = format('%s: the Apple Music link is not valid. Nothing was saved.', v_label);
      end if;
      v_changed := v_changed + 1;

    else
      if v_id is null then
        raise exception using errcode = '22023', message = 'New shows come only through the AI Importer.';
      end if;
      v_set := coalesce(v_change -> 'set', '{}'::jsonb);
      if v_set - array['title', 'date_time', 'time_local', 'venue_id', 'venue', 'city', 'ticket_url', 'ticket_provider', 'google_photos_url', 'notes', 'series_id'] <> '{}'::jsonb then
        raise exception using errcode = '22023', message = 'The import changes something of a show that a file cannot change.';
      end if;
      -- A start is an instant and the clock that is written: one without the other would leave the two apart.
      if (v_set ? 'date_time') <> (v_set ? 'time_local') then
        raise exception using errcode = '22023', message = 'The start of a show in this import is not complete.';
      end if;
      perform private.lock_checked_show_write();
      select * into v_show from public.shows s where s.id = v_id for no key update;
      if not found then raise exception using errcode = 'PT409', message = 'A show in this file no longer exists. Check the file again. Nothing was saved.'; end if;
      if v_show.recycled_at is not null then raise exception using errcode = 'PT409', message = format('%s is in the recycling bin. Nothing was saved.', v_show.title); end if;
      if not v_checked and (v_set ?| v_weighty or (jsonb_typeof(v_change -> 'lineup') = 'array' and v_show.date_time <= now())) then
        raise exception using errcode = '22023', message = format('%s: check first what this changes for members. Nothing was saved.', v_show.title);
      end if;
      if exists (select 1 from unnest(array['title', 'date_time', 'time_local', 'venue', 'city']) k where v_set ? k and nullif(btrim(v_set ->> k), '') is null) then
        raise exception using errcode = '22023', message = format('%s: a show needs a title, a date and time, a venue and a city.', v_show.title);
      end if;
      if jsonb_typeof(v_change -> 'lineup') = 'array' then
        if v_change ->> 'lineup_revision' is null then
          raise exception using errcode = '22023', message = format('%s: the lineup seen in the review is missing.', v_show.title);
        end if;
      end if;
      -- The start is compared as an instant: two spellings of one moment are the same.
      perform private.check_import_expected(v_show.title, to_jsonb(v_show), v_change -> 'expected', v_set - 'date_time');
      if v_set ? 'date_time' and (v_change #>> '{expected,date_time}')::timestamp with time zone is distinct from v_show.date_time then
        raise exception using errcode = 'PT409', message = format('%s changed since the review. Check the file again. Nothing was saved.', v_show.title);
      end if;
      if v_set ->> 'venue_id' is not null and not exists (select 1 from public.venues v where v.id = (v_set ->> 'venue_id')::uuid) then
        raise exception using errcode = 'PT409', message = format('%s: the venue no longer exists. Check the file again. Nothing was saved.', v_show.title);
      end if;
      if v_set ->> 'series_id' is not null and not exists (select 1 from public.show_series g where g.id = (v_set ->> 'series_id')::uuid) then
        raise exception using errcode = 'PT409', message = format('%s: the group no longer exists. Nothing was saved.', v_show.title);
      end if;
      perform public.save_show_details(v_id, v_set, case when jsonb_typeof(v_change -> 'lineup') = 'array' then v_change -> 'lineup' end,
        (v_change ->> 'lineup_revision')::integer,
        jsonb_build_object('ticket_url', v_show.ticket_url, 'ticket_provider', v_show.ticket_provider, 'poster_url', v_show.poster_url),
        case when jsonb_typeof(v_change -> 'set_times') = 'array' then v_change -> 'set_times' end, null);
      -- The same venue under its present name is no news for the members who are going.
      if v_set ?| array['venue', 'city'] and not v_set ?| array['date_time', 'venue_id'] and v_show.venue_id is not null then
        perform private.quiet_show_text(v_id);
      end if;
      v_changed := v_changed + 1;
    end if;
    v_ids := v_ids || v_id;
  end loop;

  if p_holds is not null and p_holds <> '[]'::jsonb then
    perform private.keep_import_holds(p_kind, v_ids, p_holds, 'Corrected with an import file');
  end if;

  return private.keep_data_transfer(p_id, 'import', p_kind, p_format, p_file_name, p_rows, v_digest,
    jsonb_build_object('operation', p_id, 'kind', p_kind, 'changed', v_changed, 'created', v_created, 'ids', to_jsonb(v_ids)));
end;
$$;
comment on function public.run_data_import(uuid, text, text, text, integer, jsonb, jsonb, text) is
  'Administrators: saves the approved changes of one directory or show file in one transaction, each compared with the value seen in the review. The start, venue and past lineup of a show need the badge epoch their effect was worked out under. Never deletes a record or creates a show (V2.2.5, V2.3.1).';
revoke all on function public.run_data_import(uuid, text, text, text, integer, jsonb, jsonb, text) from public, anon, service_role;
grant execute on function public.run_data_import(uuid, text, text, text, integer, jsonb, jsonb, text) to authenticated;

create function public.save_show_correction(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb, p_set_times jsonb, p_holds jsonb, p_badge_epoch text)
returns public.shows
language plpgsql
set search_path = ''
as $$
declare
  v_show public.shows;
begin
  perform private.check_import_epoch(p_badge_epoch);
  v_show := public.save_show_details(p_show_id, p_show, p_lineup, p_lineup_revision, p_expected, p_set_times, null);
  if p_holds is distinct from '[]'::jsonb then
    perform private.keep_import_holds('shows', array[p_show_id], p_holds, 'Corrected in Edit Show');
  end if;
  return v_show;
end;
$$;
comment on function public.save_show_correction(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb, text) is
  'Administrators: saves a past show whose lineup gets an artist, after the effect on members was shown: only under that badge epoch, with the badges it makes possible held and earned badge dates kept (V2.3.1).';
revoke all on function public.save_show_correction(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb, text) from public, anon, service_role;
grant execute on function public.save_show_correction(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb, text) to authenticated;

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
