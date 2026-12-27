-- V2.2.5 (DEC-946): a member who adds a venue may give its region, country and time zone at that moment.
--
-- Only INSERT is granted. Members still cannot change them on a venue that exists: that stays with set_venue_region and
-- set_venue_time_zone, for administrators. The present checks apply to what a member enters: a two-letter country, a region of at most 60
-- characters that needs a country, and a time zone the database knows (venues_country_code, venues_region_length,
-- venues_region_has_country, venues_time_zone_valid).
--
-- service_role may read the time zone, so a notification can name the time on the venue's clock (DR-519). Without it they stay in Eastern.
--
-- Compatibility: additive; the previous application sends none of these when it adds a venue.
-- Rollback: revoke insert (region, country, time_zone) on public.venues from authenticated;
--           revoke select (time_zone) on public.venues from service_role;
begin;

-- service_role reads region and country already. Its grant is given back in the same transaction only so that every column of venues lists the two
-- roles in one order, as the baseline generator writes them.
revoke select (region, country) on table public.venues from service_role;
grant insert (region, country, time_zone) on table public.venues to authenticated;
grant select (region, country, time_zone) on table public.venues to service_role;

comment on column public.venues.region is
  'State, province or similar of the venue (WS-J, MIG-094). Null means not set; it is never inferred. Given by the member who adds the venue, changed only by an administrator (set_venue_region).';
comment on column public.venues.country is
  'ISO 3166 alpha-2 country code of the venue (WS-J, MIG-094). Null means not set; it is never inferred. Given by the member who adds the venue, changed only by an administrator (set_venue_region).';
comment on column public.venues.time_zone is
  'IANA time zone name of the venue (FT-0321, MIG-090). Null means unknown: the application then uses its one show zone and writes calendar files in UTC. Given by the member who adds the venue, changed only by an administrator (set_venue_time_zone).';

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
