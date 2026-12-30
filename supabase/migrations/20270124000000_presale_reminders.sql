-- Provisional number (V2.3.8): presale reminders in Show Tracker (FT-0314, DEC-1053).
--
-- One function for the scheduled notification job: which members to remind of a presale that is about to start. The Discord reminder is not touched: its
-- ledger (public.presale_deliveries) is neither read nor written here, so the two channels never wait for each other.
--
-- Who: active members who answered Going or Maybe and whose ticket is not secured. What is left out by itself: a cancelled presale, a show in the
-- recycling bin (which cancels its presales too), a cancelled show. A postponed show can still go on sale, so its presales stay.
-- The shareable code and the link are not returned: a notification may stand on a lock screen, and both are on the show's page.
--
-- Compatibility: the application before this one does not call it. Rollback: drop the function.
begin;
set local lock_timeout = '5s';

create function public.notification_presale_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(presale_id uuid, show_id uuid, title text, presale_type text, provider text, starts_at timestamp with time zone, time_zone text, user_id uuid, answer text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id, s.id, s.title, p.presale_type, p.provider, p.starts_at, p.time_zone, r.user_id, r.status
    from public.presales p
    join public.shows s on s.id = p.show_id
    join public.rsvps r on r.show_id = s.id
   where p.cancelled_at is null and p.starts_at > p_from and p.starts_at <= p_to and p_to - p_from <= interval '48 hours'
     and s.recycled_at is null and s.lifecycle_status is distinct from 'cancelled'
     and r.status in ('going', 'maybe') and r.user_id is not null
     and private.account_is_active(r.user_id)
     and not exists (select 1 from public.show_ticket_status t where t.show_id = s.id and t.user_id = r.user_id and t.status = 'secured')
   order by p.starts_at, p.id, r.user_id
   limit 5000;
$function$;
comment on function public.notification_presale_candidates(p_from timestamp with time zone, p_to timestamp with time zone) is
  'Active members who answered Going or Maybe, without a secured ticket, for each live presale that starts in a window of at most 48 hours, for the service-role presale step (FT-0314). Excludes recycled and cancelled shows. SECURITY DEFINER: it reads across members; service role only.';
revoke all on function public.notification_presale_candidates(p_from timestamp with time zone, p_to timestamp with time zone) from public, anon, authenticated, service_role;
grant execute on function public.notification_presale_candidates(p_from timestamp with time zone, p_to timestamp with time zone) to service_role;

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
