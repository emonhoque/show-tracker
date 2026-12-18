-- Show Tracker V2 · V2.1 Task 7 · FT-0242 · Exclude people from the audit log
--
-- Before: the administrative audit log could be narrowed to one person (actor) but not widened by leaving someone out, so an
-- administrator reading the log had to scroll past their own routine edits.
-- After: admin_audit_log also accepts exclude_actors, an array of up to 20 account ids. Events made by those people are left
-- out of the page; events with no person (system, operator, migration) are never left out; combined with actor, the two narrow
-- the same list. Everything else is unchanged: the answer is still read-only, administrators only (checked inside, 42501 for
-- anyone else), 25 events a page, newest first, and nothing in the audit tables is written, changed or removed by it.
--
-- The function keeps its signature, privileges (authenticated only) and SECURITY DEFINER with an empty search_path; it is a copy
-- of the baseline function with the exclusion added (CREATE OR REPLACE keeps the grants).
--
-- Roll forward only. Nothing is migrated.

begin;

create or replace function public.admin_audit_log(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_search text := nullif(btrim(p_filter ->> 'search'), '');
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
  v_page integer := 25;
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
  v_search := '%' || regexp_replace(v_search, '([\\%_])', '\\\1', 'g') || '%';

  with page as (
    select e.* from private.audit_events e
     where (v_before_at is null or (e.occurred_at, e.id) < (v_before_at, v_before_id))
       and (v_actor is null or e.actor_id = v_actor)
       and (v_exclude is null or e.actor_id is null or e.actor_id <> all (v_exclude))
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (v_action is distinct from 'import' or e.actor_kind = 'migration')
       and ((v_record is null and v_entity is null and (v_action is null or v_action = 'import'))
            or exists (select 1 from private.audit_changes c
                        where c.event_id = e.id
                          and (v_record is null or c.entity_type = v_record or (v_record = 'show' and c.entity_type = 'lineup'))
                          and (v_entity is null or c.entity_id = v_entity)
                          and (v_action is null or v_action = 'import' or c.operation = v_action)))
       and (v_search is null or e.actor_name ilike v_search or e.actor_username ilike v_search
            or e.summary ->> 'label' ilike v_search
            or exists (select 1 from private.audit_changes c where c.event_id = e.id and c.entity_label ilike v_search))
     order by e.occurred_at desc, e.id desc
     limit v_page + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'occurred_at', p.occurred_at, 'actor_kind', p.actor_kind, 'actor_id', p.actor_id,
           'actor_name', p.actor_name, 'actor_username', p.actor_username, 'actor_is_admin', p.actor_is_admin,
           'summary', p.summary,
           'changes', coalesce((select jsonb_agg(jsonb_build_object(
               'entity_type', c.entity_type, 'entity_id', c.entity_id, 'entity_label', c.entity_label,
               'entity_detail', c.entity_detail, 'operation', c.operation, 'changes', c.changes, 'replaced', c.replaced)
             order by c.id) from private.audit_changes c where c.event_id = p.id), '[]'::jsonb))
           order by p.occurred_at desc, p.id desc), '[]'::jsonb)
    into v_events from page p;

  return jsonb_build_object(
    'events', case when jsonb_array_length(v_events) > v_page then v_events - v_page else v_events end,
    'more', jsonb_array_length(v_events) > v_page);
end;
$$;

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
