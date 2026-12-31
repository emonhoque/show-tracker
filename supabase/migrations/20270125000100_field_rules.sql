-- MIG-181 (V2.3.9): the rules of a show's fields and of a timetable's times hold for every write (FT-0297).
--
-- Why. The forms and routes check these fields already (lib/validation.ts, lib/companion/schedule-schemas.ts). Artists, venues, groups, profiles
-- and notifications have the same kind of rule in the database; shows, merchandise, expense notes and timetable times get theirs here, so a
-- record looks the same whichever way it was written.
--
-- What. Three functions, each called by triggers:
--   private.check_show_fields       title 1 to 100 characters, venue 200, city 100 (the lengths of public.venues, which a linked show copies),
--                                   notes 500, links 500 and http(s), the clock HH:MM, the start between 2000 and 2100
--   private.check_own_record_fields merchandise and expense texts, lengths as in the application
--   private.check_schedule_times    a timetable entry is a real time, from 24 hours before to 36 hours after its show, as save_show_schedule asks
--
-- Existing records stay. Only a value that is new or changes is looked at, so an older record that does not meet a rule keeps its value and can
-- still be edited in every other field. That is why these are triggers: a CHECK, also one that is NOT VALID, refuses every later edit of such a row.
-- For the same reason a write with no signed-in person behind it (a restore, an import by the owner, a migration, the service role) is let through.
--
-- check_schedule_times runs when the transaction ends. A function that moves a show and its timetable together may do so in either order.
--
-- Compatibility: additive, no row, grant or policy changes. The previous application works: it sends nothing these rules refuse, and shows their
-- message where they do (22023, as from every other function).
-- Rollback: drop the triggers shows_field_rules, merch_items_field_rules, merch_item_images_field_rules, show_costs_field_rules and
-- show_schedule_items_times, then the three functions.
begin;
set local lock_timeout = '5s';

create function private.check_show_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_new boolean := tg_op = 'INSERT';
  v_link text;
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if (v_new or new.title is distinct from old.title) and char_length(btrim(new.title)) not between 1 and 100 then
    raise exception using errcode = '22023', hint = 'field_rules', message = 'Title must be 1 to 100 characters.';
  end if;
  if (v_new or new.venue is distinct from old.venue) and char_length(btrim(new.venue)) not between 1 and 200 then
    raise exception using errcode = '22023', hint = 'field_rules', message = 'Venue must be 1 to 200 characters.';
  end if;
  if (v_new or new.city is distinct from old.city) and char_length(btrim(new.city)) not between 1 and 100 then
    raise exception using errcode = '22023', hint = 'field_rules', message = 'City must be 1 to 100 characters.';
  end if;
  if (v_new or new.notes is distinct from old.notes) and char_length(new.notes) > 500 then
    raise exception using errcode = '22023', hint = 'field_rules', message = 'Notes must be 500 characters or fewer.';
  end if;
  if (v_new or new.time_local is distinct from old.time_local) and new.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception using errcode = '22023', hint = 'field_rules', message = 'Enter a valid time (HH:MM).';
  end if;
  -- One day earlier than 2000: midnight there on the first day of 2000 is still 1999 in UTC east of Greenwich.
  if (v_new or new.date_time is distinct from old.date_time)
     and (new.date_time < '1999-12-31T00:00:00Z'::timestamp with time zone or new.date_time >= '2100-01-01T00:00:00Z'::timestamp with time zone) then
    raise exception using errcode = '22023', hint = 'field_rules', message = 'Date must be between 2000 and 2099.';
  end if;
  foreach v_link in array array[
    case when v_new or new.ticket_url is distinct from old.ticket_url then new.ticket_url end,
    case when v_new or new.google_photos_url is distinct from old.google_photos_url then new.google_photos_url end,
    case when v_new or new.poster_url is distinct from old.poster_url then new.poster_url end,
    case when v_new or new.spotify_url is distinct from old.spotify_url then new.spotify_url end,
    case when v_new or new.apple_music_url is distinct from old.apple_music_url then new.apple_music_url end] loop
    if char_length(v_link) > 500 or v_link !~* '^https?:' or v_link ~ '[[:cntrl:]]' then
      raise exception using errcode = '22023', hint = 'field_rules', message = 'A link must start with http or https and have 500 characters or fewer.';
    end if;
  end loop;
  return new;
end;
$function$;
comment on function private.check_show_fields() is
  'MIG-181: the lengths and formats of a show''s own fields, for each value a signed-in person adds or changes. Unchanged values are never looked at.';

create function private.check_own_record_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_rule record;
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  -- The arguments of the trigger are pairs: a column and its greatest length.
  for v_rule in select tg_argv[n - 1] as field, tg_argv[n]::integer as longest from generate_series(1, tg_nargs - 1, 2) n loop
    if char_length(v_new ->> v_rule.field) > v_rule.longest and (v_old is null or v_new -> v_rule.field is distinct from v_old -> v_rule.field) then
      raise exception using errcode = '22023', hint = 'field_rules',
        message = format('%s must be %s characters or fewer.', initcap(replace(v_rule.field, '_', ' ')), v_rule.longest);
    end if;
  end loop;
  return new;
end;
$function$;
comment on function private.check_own_record_fields() is
  'MIG-181: the greatest length of the named text columns, for each value a signed-in person adds or changes.';

create function private.check_schedule_times()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_start timestamp with time zone;
begin
  if (select auth.uid()) is null
     or (tg_op = 'UPDATE' and (new.show_id, new.starts_at, new.ends_at) is not distinct from (old.show_id, old.starts_at, old.ends_at)) then
    return null;
  end if;
  if not isfinite(new.starts_at) or not isfinite(new.ends_at) then
    raise exception using errcode = '22023', hint = 'field_rules', message = 'Each entry needs a real start and end time.';
  end if;
  select s.date_time into v_start from public.shows s where s.id = new.show_id;
  -- Gone or in the recycling bin by now: nothing to compare with, and nobody sees it.
  if not found then
    return null;
  end if;
  if new.starts_at between v_start - interval '24 hours' and v_start + interval '36 hours' then
    return null;
  end if;
  -- A timetable that was already away from its show moves with it when an administrator corrects the show's clock or date.
  if tg_op = 'UPDATE' and (select private.is_admin()) then
    return null;
  end if;
  raise exception using errcode = '22023', hint = 'field_rules', message = 'Schedule times must be within a day of the show.';
end;
$function$;
comment on function private.check_schedule_times() is
  'MIG-181: a timetable entry has real times near its show, checked when the transaction ends. The same bounds as public.save_show_schedule.';

revoke all on function private.check_show_fields(), private.check_own_record_fields(), private.check_schedule_times()
  from public, anon, authenticated, service_role;

create trigger shows_field_rules
  before insert or update of title, venue, city, notes, time_local, date_time, ticket_url, google_photos_url, poster_url, spotify_url, apple_music_url
  on public.shows for each row execute function private.check_show_fields();
create trigger merch_items_field_rules
  before insert or update of name, artist_name, variant, notes on public.merch_items
  for each row execute function private.check_own_record_fields('name', '150', 'artist_name', '100', 'variant', '100', 'notes', '500');
create trigger merch_item_images_field_rules
  before insert or update of image_url on public.merch_item_images
  for each row execute function private.check_own_record_fields('image_url', '500');
create trigger show_costs_field_rules
  before insert or update of note on public.show_costs
  for each row execute function private.check_own_record_fields('note', '200');
create constraint trigger show_schedule_items_times
  after insert or update on public.show_schedule_items
  deferrable initially deferred
  for each row execute function private.check_schedule_times();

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
