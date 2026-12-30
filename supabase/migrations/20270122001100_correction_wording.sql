-- MIG-169 (V2.3.6, redesign): the notification about a correction says "Correction resolved" or "Correction declined" (FT-0408, DEC-1092).
--
-- One function, as in MIG-159, with two sentences changed: the title of the notification and why the member gets it. Who may answer, what is answered, who is
-- told and what the audit log keeps are the same. Notifications already made keep their words.
--
-- Compatibility: any application works with it. Rollback: restore public.answer_correction from MIG-159.
begin;
set local lock_timeout = '5s';

create or replace function public.answer_correction(p_id uuid, p_state text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one private.correction_requests;
  v_reason text := nullif(btrim(p_reason), '');
  v_record uuid;
  v_label text;
  v_ids uuid[];
begin
  if private.correction_kinds() = '{}' then
    raise exception using errcode = '42501', message = 'This needs a permission you do not have.';
  end if;
  if p_state is null or p_state not in ('done', 'declined') then
    raise exception using errcode = '22023', message = 'A correction is done or declined.';
  end if;
  if char_length(v_reason) > 300 then
    raise exception using errcode = '22023', message = 'A reason has at most 300 characters.';
  end if;
  select * into v_one from private.correction_requests q where q.id = p_id;
  -- Somebody who may not answer for this kind of record is not told whether the request exists.
  if not found or not (v_one.kind = any (private.correction_kinds())) then
    return jsonb_build_object('status', 'not_found');
  end if;
  perform private.require_permission(private.correction_permission(v_one.kind));

  -- Every open request with the same proposal for the same record, in a fixed order.
  v_record := coalesce(v_one.show_id, v_one.artist_id, v_one.venue_id, v_one.group_id, v_one.release_id);
  perform 1 from private.correction_requests q
    where q.id = p_id or (v_record is not null and v_one.proposed is not null and q.kind = v_one.kind and q.topic = v_one.topic and q.state = 'open'
          and v_record in (q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id) and q.proposed = v_one.proposed)
    order by q.id for update;
  select * into v_one from private.correction_requests q where q.id = p_id;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_one.state <> 'open' then
    return jsonb_build_object('status', 'answered', 'state', v_one.state);
  end if;
  v_record := coalesce(v_one.show_id, v_one.artist_id, v_one.venue_id, v_one.group_id, v_one.release_id);
  if v_record is null and p_state = 'done' and v_one.topic not in ('duplicate', 'delete') then
    raise exception using errcode = '22023', message = 'This record no longer exists. The request can only be closed.';
  end if;
  if p_state = 'declined' and v_reason is null then
    if v_record is not null then
      raise exception using errcode = '22023', message = 'Give a short reason. The member reads it.';
    end if;
    v_reason := 'It no longer exists.';
  end if;
  v_label := coalesce(private.correction_record(v_one.kind, v_record) ->> 'label', v_one.record_label);

  with answered as (
    update private.correction_requests q set state = p_state, answered_by = (select auth.uid()), answered_at = now(), reason = v_reason
     where q.state = 'open' and (q.id = p_id or (v_record is not null and v_one.proposed is not null and q.kind = v_one.kind and q.topic = v_one.topic
           and v_record in (q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id) and q.proposed = v_one.proposed))
    returning q.id, q.requester
  ), told as (
    -- One notification for each member, in this same step. Whoever turned the category off gets none; it is never pushed.
    insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
    select a.requester, 'corrections', case when p_state = 'done' then 'corrections.done' else 'corrections.declined' end,
           case when p_state = 'done' then 'Correction resolved: ' else 'Correction declined: ' end || left(v_label, 99),
           v_reason, '/profile/settings/your-corrections', 'You suggested a correction.', 'correction:' || a.id::text
      from answered a
     where private.account_is_active(a.requester)
       and coalesce((select n.in_app from public.notification_preferences n where n.user_id = a.requester and n.category = 'corrections'), true)
    on conflict (user_id, dedup_key) do nothing
    returning 1
  )
  select array_agg(a.id) into v_ids from answered a where (select count(*) from told) >= 0;

  -- The state only: the words of a member are not kept in the log.
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'correction', p_id, v_label, 'updated', jsonb_build_object(
    'correction_about', jsonb_build_object('to', v_one.kind || '.' || v_one.topic),
    'state', jsonb_build_object('from', 'open', 'to', p_state)) || case when cardinality(v_ids) > 1 then jsonb_build_object('requests', jsonb_build_object('to', cardinality(v_ids))) else '{}'::jsonb end);
  return jsonb_build_object('status', p_state, 'answered', cardinality(v_ids));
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
