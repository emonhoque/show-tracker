-- MIG-162 (provisional number): the audit log stays quick and light as it grows (FT-0241, DR-537).
--
-- Why. The log keeps everything for good (DEC-1023). A page was always 25 events with every change of each, so a few file imports of a thousand
-- records made one very large answer; and a filter or a search that finds little read the whole log.
--
-- What.
--   public.admin_audit_log(jsonb)    the same events in the same order for every filter. Two optional keys: 'compact' sends at most the first 50
--                                    changes of an event with more than ten, with the number of all and what its headline needs, and says for each
--                                    change whether its record still exists; 'limit' asks for fewer than 25 events
--   public.admin_audit_changes(bigint, integer, jsonb)    the other changes of one event, in the same order, a part at a time
--   public.admin_audit_actors()      the same list, read from an index
--   Seven indexes, two of them for text (pg_trgm)
--
-- How a page is found: the log is walked from the newest entry, as before, which is quick for anything common. For anything rare (a kind of record, an
-- action, one record, a text) that walk used to go through the whole log, so the few events that can match are now looked up in an index first.
--
-- What does not change: no entry, no rule of what is recorded, nobody's right to read. Nothing is deleted, shortened or expired.
--
-- pg_trgm is part of every Supabase project. Where a database does not offer it (the in-memory engine of the tests and of the Demo), the two text
-- indexes are left out: the answers are the same, a search is only slower.
--
-- Compatibility: additive. The previous application sends neither key and gets whole events as before.
-- Rollback: create or replace admin_audit_log and admin_audit_actors from the baseline (20270103000100); drop function public.admin_audit_changes and the
-- four private functions; the indexes may stay or be dropped.
begin;

create index audit_events_actor on private.audit_events (actor_id, occurred_at desc, id desc) where actor_id is not null;
create index audit_events_migration on private.audit_events (occurred_at desc, id desc) where actor_kind = 'migration';
create index audit_events_summary on private.audit_events (id) where summary is not null;
create index audit_changes_type on private.audit_changes (entity_type, event_id desc);
create index audit_changes_deleted on private.audit_changes (event_id desc) where operation = 'deleted';

do $text$
begin
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_trgm') then
    create extension if not exists pg_trgm with schema extensions;
    create index audit_changes_label on private.audit_changes using gin (entity_label extensions.gin_trgm_ops);
    create index audit_events_person on private.audit_events using gin (actor_name extensions.gin_trgm_ops, actor_username extensions.gin_trgm_ops);
  end if;
end;
$text$;

-- The order in which a long event shows its changes: what its headline is made of, then the record or the text that was asked for, then the others,
-- each as they were written.
create function private.audit_change_rank(p_type text, p_changes jsonb, p_asked boolean)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when p_type in ('show_import', 'data_import', 'data_export', 'account_consolidation', 'badge_backfill') then 0
              when p_changes ?| array['merged_venue', 'merged_artist'] then 1
              when p_type = 'group' then 2
              when p_asked then 3 else 4 end
$function$;

-- A search as `ilike` takes it: found anywhere in a name, and `%`, `_` and `\` are themselves.
create function private.audit_search_pattern(p_search text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select '%' || regexp_replace(nullif(btrim(p_search), ''), '([\\%_])', '\\\1', 'g') || '%'
$function$;

-- The changes of one event as the page reads them. Without `p_most` all of them, as they were written. With it, the ones after the first `p_after`
-- in the order above: at most `p_most`, and fewer once they reach about `p_bytes`, but always one. `p_presence`: also whether the record of a change
-- still exists, for the records that have a page of their own.
create function private.audit_changes_part(p_event bigint, p_presence boolean, p_after integer, p_most integer, p_bytes integer, p_entity uuid, p_pattern text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with part as materialized (
    select c.*, case when p_most is null then 0 else private.audit_change_rank(c.entity_type, c.changes, c.entity_id = p_entity or c.entity_label ilike p_pattern) end as rank
      from private.audit_changes c where c.event_id = p_event
     order by rank, c.id offset p_after limit p_most
  ), sized as (
    select p.*, case when p_most is null then 0 else sum(200 + octet_length(p.changes::text) + coalesce(octet_length(p.replaced::text), 0))
                  over (order by p.rank, p.id rows between unbounded preceding and 1 preceding) end as before
      from part p
  )
  select coalesce(jsonb_agg(jsonb_build_object('entity_type', s.entity_type, 'entity_id', s.entity_id, 'entity_label', s.entity_label,
             'entity_detail', s.entity_detail, 'operation', s.operation, 'changes', s.changes, 'replaced', s.replaced)
           || case when not p_presence or s.operation = 'deleted' then '{}'::jsonb
                   when s.entity_type in ('show', 'lineup', 'timetable') then jsonb_build_object('entity_present', exists (select 1 from public.shows x where x.id = s.entity_id and x.recycled_at is null))
                   when s.entity_type = 'group' then jsonb_build_object('entity_present', exists (select 1 from public.show_series x where x.id = s.entity_id))
                   when s.entity_type = 'artist' then jsonb_build_object('entity_present', exists (select 1 from public.artists x where x.id = s.entity_id))
                   when s.entity_type = 'venue' then jsonb_build_object('entity_present', exists (select 1 from public.venues x where x.id = s.entity_id))
                   else '{}'::jsonb end
           order by s.rank, s.id), '[]'::jsonb)
    from sized s where coalesce(s.before, 0) < coalesce(p_bytes, 1)
$function$;

create or replace function public.admin_audit_log(p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare
  v_search text := private.audit_search_pattern(p_filter ->> 'search');
  v_record text := nullif(p_filter ->> 'record', '');
  v_action text := nullif(p_filter ->> 'action', '');
  v_actor uuid := nullif(p_filter ->> 'actor', '')::uuid;
  -- FT-0242: people whose events are left out. An event with no person (system, operator, migration) is never left out.
  v_exclude uuid[];
  v_from timestamptz := nullif(p_filter ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p_filter ->> 'to', '')::timestamptz;
  v_entity uuid := nullif(p_filter ->> 'entity', '')::uuid;
  v_before_at timestamptz := nullif(p_filter ->> 'before_at', '')::timestamptz;
  v_before_id bigint := nullif(p_filter ->> 'before_id', '')::bigint;
  v_page integer := least(25, greatest(1, coalesce(nullif(p_filter ->> 'limit', '')::integer, 25)));
  v_compact boolean := coalesce((p_filter ->> 'compact')::boolean, false);
  -- What a change has to be. Null: no question about the changes.
  v_types text[] := case when v_record = 'show' then array['show', 'lineup', 'timetable'] when v_record is not null then array[v_record] end;
  v_operation text := case when v_action <> 'import' then v_action end;
  v_of_changes boolean := v_types is not null or v_operation is not null or v_entity is not null;
  -- The only events that can match, when they are few enough to hold. Null: too many, or not known.
  v_only bigint[];
  v_few constant integer := 5000;
  v_found integer;
  v_ids bigint[];
  v_events jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  if p_filter ? 'exclude_actors' and jsonb_typeof(p_filter -> 'exclude_actors') <> 'null' then
    if jsonb_typeof(p_filter -> 'exclude_actors') <> 'array' or jsonb_array_length(p_filter -> 'exclude_actors') > 20 then
      raise exception using errcode = '22023', message = 'Exclude 20 people or fewer.';
    end if;
    select coalesce(array_agg(distinct x.value::uuid), '{}') into v_exclude from jsonb_array_elements_text(p_filter -> 'exclude_actors') x;
  end if;
  -- Something rare is looked up first, so that the log is not walked from end to end for it. What is common is met soon by walking from the newest.
  if v_of_changes then
    select array_agg(distinct f.event_id), count(*) into v_only, v_found from (
      select c.event_id from private.audit_changes c
       where (v_entity is null or c.entity_id = v_entity)
         and (v_types is null or c.entity_type = any (v_types))
         and (v_operation is null or c.operation = v_operation)
       limit v_few + 1) f;
    v_only := case when v_found <= v_few then coalesce(v_only, '{}') end;
  end if;
  if v_only is null and v_search is not null then
    select array_agg(distinct f.id), count(*) into v_only, v_found from (
      (select c.event_id as id from private.audit_changes c where c.entity_label ilike v_search limit v_few + 1)
      union all
      (select e.id from private.audit_events e where e.actor_name ilike v_search or e.actor_username ilike v_search limit v_few + 1)
      union all
      (select e.id from private.audit_events e where e.summary is not null and e.summary ->> 'label' ilike v_search limit v_few + 1)) f;
    v_only := case when v_found <= v_few then coalesce(v_only, '{}') end;
  end if;

  -- Every condition is asked here, whatever was looked up above. `offset 0` keeps each question about an event's changes to that one event: without it
  -- the planner may first read the changes of the whole log.
  select array_agg(f.id order by f.occurred_at desc, f.id desc) into v_ids from (
    select e.id, e.occurred_at from private.audit_events e
     where (v_only is null or e.id = any (v_only))
       and (v_before_at is null or (e.occurred_at, e.id) < (v_before_at, v_before_id))
       and (v_actor is null or e.actor_id = v_actor)
       and (v_exclude is null or e.actor_id is null or e.actor_id <> all (v_exclude))
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (v_action is distinct from 'import' or e.actor_kind = 'migration')
       and (not v_of_changes
            or exists (select 1 from private.audit_changes c where c.event_id = e.id
                          and (v_types is null or c.entity_type = any (v_types))
                          and (v_entity is null or c.entity_id = v_entity)
                          and (v_operation is null or c.operation = v_operation) offset 0))
       and (v_search is null or e.actor_name ilike v_search or e.actor_username ilike v_search
            or e.summary ->> 'label' ilike v_search
            or exists (select 1 from private.audit_changes c where c.event_id = e.id and c.entity_label ilike v_search offset 0))
     order by e.occurred_at desc, e.id desc
     limit v_page + 1) f;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'occurred_at', e.occurred_at, 'actor_kind', e.actor_kind, 'actor_id', e.actor_id,
           'actor_name', e.actor_name, 'actor_username', e.actor_username, 'actor_is_admin', e.actor_is_admin,
           'summary', e.summary, 'changes', x.changes)
           || case when x.total > jsonb_array_length(x.changes) then jsonb_build_object('counts', private.audit_event_counts(e.id)) else '{}'::jsonb end
           order by e.occurred_at desc, e.id desc), '[]'::jsonb)
    into v_events
    from private.audit_events e
    cross join lateral (select count(*) as total from private.audit_changes c where c.event_id = e.id) t
    cross join lateral (select t.total, case when v_compact and t.total > 10 then private.audit_changes_part(e.id, true, 0, 50, 60000, v_entity, v_search)
      else private.audit_changes_part(e.id, v_compact, 0, null, null, null, null) end as changes) x
   where e.id = any (v_ids[1:v_page]);

  return jsonb_build_object('events', v_events, 'more', coalesce(cardinality(v_ids), 0) > v_page);
end;
$function$;

-- What the headline of a long event needs to know of the changes that were not sent. `kinds`: how many records of each kind it touched, in the
-- order they were first written; a lineup and a timetable count as their show.
create function private.audit_event_counts(p_event bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with c as materialized (
    select x.id, x.entity_type, x.entity_id, case when x.entity_type in ('lineup', 'timetable') then 'show' else x.entity_type end as kind,
           x.entity_type = 'show' and x.operation = 'updated' and x.changes ? 'series_id' and x.changes - 'series_id' = '{}'::jsonb as moved,
           x.changes
      from private.audit_changes x where x.event_id = p_event
  )
  select jsonb_build_object('total', count(*),
           'history', count(*) filter (where c.entity_type = 'member_history'),
           'shows', count(*) filter (where c.entity_type = 'show'),
           'beside', count(*) filter (where c.entity_type <> 'lineup'),
           'moved', count(*) filter (where c.moved),
           'released', count(*) filter (where c.moved and coalesce(c.changes #> '{series_id,to}', 'null'::jsonb) = 'null'::jsonb),
           'purged', count(*) filter (where c.entity_type = 'show' and c.changes ? 'purged'),
           'recycled', count(*) filter (where c.entity_type = 'show' and c.changes ? 'recycled'),
           'kinds', (select jsonb_agg(jsonb_build_array(k.kind, k.records) order by k.first)
                       from (select d.kind, count(distinct d.entity_id) as records, min(d.id) as first from c d group by d.kind) k))
    from c
$function$;

-- `p_filter`: the 'entity' and 'search' that the page was asked with, so that the order is the one its first changes came in.
create function public.admin_audit_changes(p_event bigint, p_after integer, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_after integer := greatest(coalesce(p_after, 0), 0);
  v_changes jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  v_changes := private.audit_changes_part(p_event, true, v_after, 200, 250000,
    nullif(p_filter ->> 'entity', '')::uuid, private.audit_search_pattern(p_filter ->> 'search'));
  return jsonb_build_object('changes', v_changes,
    'more', v_after + jsonb_array_length(v_changes) < (select count(*) from private.audit_changes c where c.event_id = p_event));
end;
$function$;

-- Everyone who ever changed something, under the newest name the log holds: one step through the index for each person.
create or replace function public.admin_audit_actors()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  return (
    with recursive people as (
      (select e.actor_id from private.audit_events e where e.actor_id is not null order by e.actor_id limit 1)
      union all
      select (select e.actor_id from private.audit_events e where e.actor_id > p.actor_id order by e.actor_id limit 1) from people p where p.actor_id is not null
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', a.actor_id, 'name', a.actor_name, 'username', a.actor_username)
             order by a.actor_name, a.actor_username), '[]'::jsonb)
      from (select p.actor_id, n.actor_username, coalesce(n.actor_name, 'Unnamed member') as actor_name
              from people p cross join lateral (select e.actor_name, e.actor_username from private.audit_events e where e.actor_id = p.actor_id
                                                 order by e.occurred_at desc, e.id desc limit 1) n
             where p.actor_id is not null) a);
end;
$function$;

revoke all on function private.audit_change_rank(text, jsonb, boolean),
  private.audit_search_pattern(text),
  private.audit_changes_part(bigint, boolean, integer, integer, integer, uuid, text), private.audit_event_counts(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_audit_changes(bigint, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.admin_audit_changes(bigint, integer, jsonb) to authenticated;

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
