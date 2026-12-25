-- MIG-115 (V2.2.1): a newly found release without an Apple Music match is searched again sooner (DR-017, DEC-903).
--
-- Until now every unmatched or ambiguous release waited 23 hours. Now, in the first two days after a release was stored, the
-- searches follow about 1 and 6 hours after the first one, then every 23 hours as before. Older releases stay daily. Failures
-- (15 minutes to 6 hours), "Don't search", manual links, the claim and the lease behave as before: only the wait after an
-- answer without a match changes.
--
-- SECURITY DEFINER as before: the matching state is granted to no role; the grant (service role only) is the authorization.
-- Compatibility: same signature and results; the application does not depend on it. Rollback: restore the function from
-- 20270103000100. Due times already stored are not touched.
begin;

create or replace function public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text, p_id text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_kind text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_state private.release_apple_music;
  v_current text;
  v_stored timestamptz;
  v_wait interval := interval '23 hours';
  v_result text;
begin
  if p_outcome is null or p_outcome not in ('matched', 'unmatched', 'ambiguous', 'failed') or p_release_id is null or p_claim is null then
    raise exception using errcode = '22023', message = 'Invalid worker result.';
  end if;
  select r.apple_music_id, r.created_at into v_current, v_stored from public.releases r where r.id = p_release_id for update;
  if not found then
    v_result := 'stale';
  else
    select * into v_state from private.release_apple_music s where s.release_id = p_release_id for update;
    if v_state.claim_token is distinct from p_claim then
      v_result := 'stale';
    elsif v_current is not null or v_state.search_disabled then
      update private.release_apple_music s set claim_token = null, claimed_until = null where s.release_id = p_release_id;
      v_result := 'stale';
    elsif p_outcome = 'matched' then
      begin
        if p_kind is null or p_kind not in ('album', 'song') or p_id is null or p_url is null then
          raise exception using errcode = '23514';
        end if;
        update public.releases set apple_music_id = p_id, apple_music_url = p_url, apple_music_kind = p_kind where id = p_release_id;
        update private.release_apple_music s set link_method = 'automatic', searched_at = v_now, search_outcome = 'matched',
               failures = 0, next_search_at = null, claim_token = null, claimed_until = null, changed_at = v_now
         where s.release_id = p_release_id;
        v_result := 'linked';
      exception when check_violation then
        update private.release_apple_music s set searched_at = v_now, search_outcome = 'failed', failures = s.failures + 1,
               next_search_at = v_now + interval '6 hours', claim_token = null, claimed_until = null, changed_at = v_now
         where s.release_id = p_release_id;
        v_result := 'invalid';
      end;
    elsif p_outcome = 'failed' then
      update private.release_apple_music s set searched_at = v_now, search_outcome = 'failed', failures = s.failures + 1,
             next_search_at = v_now + least(interval '6 hours', interval '15 minutes' * power(2, least(s.failures, 5))),
             claim_token = null, claimed_until = null, changed_at = v_now
       where s.release_id = p_release_id;
      v_result := 'recorded';
    else
      -- MIG-115: Apple often lists a new release some hours after Spotify. In the first two days after it was stored, the
      -- first answer without a match is followed by a search after 1 hour, that one by a search 5 hours later. The wait just
      -- served tells which step this is; a search that failed in between starts the steps again, within the same two days.
      if v_stored > v_now - interval '2 days' then
        if v_state.search_outcome is null or v_state.search_outcome = 'failed' then
          v_wait := interval '1 hour';
        elsif v_state.next_search_at - v_state.searched_at = interval '1 hour' then
          v_wait := interval '5 hours';
        end if;
      end if;
      update private.release_apple_music s set searched_at = v_now, search_outcome = p_outcome, failures = 0,
             next_search_at = v_now + v_wait, claim_token = null, claimed_until = null, changed_at = v_now
       where s.release_id = p_release_id;
      v_result := 'recorded';
    end if;
  end if;

  update private.apple_music_release_runs x set
    linked = x.linked + (v_result = 'linked')::integer,
    unmatched = x.unmatched + (v_result = 'recorded' and p_outcome = 'unmatched')::integer,
    ambiguous = x.ambiguous + (v_result = 'recorded' and p_outcome = 'ambiguous')::integer,
    failed = x.failed + (v_result = 'invalid' or (v_result = 'recorded' and p_outcome = 'failed'))::integer,
    stale = x.stale + (v_result = 'stale')::integer
   where x.id = p_run;
  return v_result;
end;
$function$;
revoke all on function public.apple_music_release_worker_record(bigint, uuid, uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.apple_music_release_worker_record(bigint, uuid, uuid, text, text, text, text) to service_role;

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
