-- MIG-166: Studio (V2.3.5): a dream festival may say where it takes place (FT-0395).
-- private.studio_festival_ok of MIG-154, with two more keys: "location", 1 to 60 characters on one line, in the member's own words, and "locationAt",
-- whether the poster says it at the top or at the bottom. It names no venue and is not looked up. Nothing else about the function changes, and neither do its rights or the constraint that asks it.
--
-- Compatibility: additive; every festival there is stays valid, and an application that does not know the keys keeps working. No data changes.
-- Rollback: put the function of MIG-154 back, once no festival has a location (a festival with one could not be changed any more).
begin;
set local lock_timeout = '5s';

create or replace function private.studio_festival_ok(p_document jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_document) is distinct from 'object' or octet_length(p_document::text) > 114688
     or p_document - array['format', 'name', 'location', 'locationAt', 'design', 'color', 'order', 'days', 'acts'] <> '{}'::jsonb then return false; end if;
  if not (private.studio_number(p_document -> 'format', 1, 99) and private.studio_number(p_document -> 'color', 0, 9)
          and private.studio_number(p_document -> 'days', 1, 4) and private.studio_line(p_document -> 'name', 40)
          and private.studio_line(p_document -> 'design', 20) and p_document ->> 'design' ~ '^[a-z]+$'
          and coalesce(p_document ->> 'order', '') in ('billing', 'az')) then return false; end if;
  if p_document ? 'location' and not (private.studio_line(p_document -> 'location', 60) and btrim(p_document ->> 'location') <> '') then return false; end if;
  if p_document ? 'locationAt' and coalesce(p_document ->> 'locationAt', '') not in ('top', 'bottom') then return false; end if;
  if jsonb_typeof(p_document -> 'acts') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_document -> 'acts') > 120 then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(p_document -> 'acts') a
     where case when jsonb_typeof(a) = 'object' then not (
             a - array['id', 'artists', 'label', 'tier', 'day'] = '{}'::jsonb
             and private.studio_number(a -> 'id', 1, 120) and private.studio_number(a -> 'tier', 0, 2) and private.studio_number(a -> 'day', 0, 3)
             and (not a ? 'label' or (private.studio_line(a -> 'label', 40) and btrim(a ->> 'label') <> ''))
             and private.studio_together_ok(a -> 'artists')) else true end);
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
