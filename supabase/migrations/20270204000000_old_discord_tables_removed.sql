-- V2.3.9, provisional (no number, no pin): the six tables of the old Discord bots go (DR-032, DR-390, second stage after MIG-177).
--
-- What goes: discord_rsvps and discord_user_mapping with their two triggers that do nothing since MIG-054; presale_reminders,
-- presale_reminder_subscribers and presale_guild_settings, replaced by the presales of V2.1; discord_artist_follows, which no function reads
-- since MIG-177 (V2.3.7). Their three trigger functions go with them. ITS ROWS ARE GONE FOR GOOD: take a verified backup first.
--
-- It refuses to run, and then changes nothing:
--   when a function still names one of the tables. Deleting an account does, and asks first whether they are there;
--   when the old answers of a name that nobody has claimed yet say something its attendance does not. That history is kept (DEC-1057);
--   when a view, a rule or a foreign key of another table depends on one of them (drop ... restrict).
--
-- Compatibility: V2.3.7 and later use none of it, so going back to one of them still works. The bots of today use none of it.
-- Rollback: forward only. The tables and rows come back only from the backup made just before.
-- Locks: dropping a foreign key locks shows and artists for a moment.
begin;
set local lock_timeout = '5s';

do $check$
declare
  v_names text;
  v_rows integer;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into v_names
    from pg_catalog.pg_proc p
   where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
     and p.oid <> 'private.erase_account(uuid, boolean)'::regprocedure
     and p.proname not in ('sync_discord_rsvp_to_main', 'remove_discord_rsvp_from_main', 'assign_presale_reminder_display_id')
     and regexp_replace(p.prosrc, '--[^\n]*', '', 'g') ~ '\y(discord_rsvps|discord_user_mapping|presale_reminders|presale_reminder_subscribers|presale_guild_settings|discord_artist_follows)\y';
  if v_names is not null then
    raise exception 'the old Discord tables are still used, nothing was removed: %', v_names;
  end if;

  select count(*) into v_rows
    from public.discord_rsvps d
    join public.discord_user_mapping m on m.discord_user_id = d.discord_user_id
    join public.legacy_identities l on l.legacy_name = m.user_name and l.user_id is null
   where not exists (select 1 from public.rsvps r where r.show_id = d.show_id and r.name = l.legacy_name);
  if v_rows > 0 then
    raise exception 'the old Discord answers of an unclaimed name are not all in its attendance, nothing was removed: % row(s)', v_rows;
  end if;
end;
$check$;

drop table public.discord_rsvps;
drop table public.discord_user_mapping;
drop table public.presale_reminder_subscribers;
drop table public.presale_reminders;
drop table public.presale_guild_settings;
drop table public.discord_artist_follows;
drop function public.sync_discord_rsvp_to_main();
drop function public.remove_discord_rsvp_from_main();
drop function public.assign_presale_reminder_display_id();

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
