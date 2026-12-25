-- MIG-111 (V2.2.1): one duplicate index goes, and the scheduler's job history is trimmed monthly (DR-511).
--
-- discord_release_posts had two indexes on release_spotify_id; discord_release_posts_spotify_idx stays. pg_cron records every run in
-- cron.job_run_details and never removes a row. Where pg_cron is installed, a monthly job keeps 30 days of it. Where it is not, only
-- the index changes; if pg_cron is installed later, run the block below again.
--
-- Compatibility: no application code depends on either. Rollback: create the index again; select cron.unschedule('show-tracker-job-history').
begin;

drop index if exists public.idx_drp_spotify_release;

do $history$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('show-tracker-job-history', '23 4 1 * *',
      $job$delete from cron.job_run_details where start_time < now() - interval '30 days'$job$);
  end if;
end;
$history$;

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
