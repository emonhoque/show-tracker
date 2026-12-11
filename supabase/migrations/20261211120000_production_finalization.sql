-- MIG-058 · Production schema finalization: two exact duplicate indexes and the platform function privilege (Bundle 4, BD-1, BD-4)
-- NOT APPLIED TO ANY HOSTED PROJECT
--
--   1. public.idx_artists_spotify_id and public.idx_releases_spotify_id index exactly the column of the unique constraints
--      artists_spotify_id_key and releases_spotify_id_key: same table, same single column, same access method (btree),
--      same operator class and collation, no predicate, no expression, no storage parameter, same tablespace. No constraint, foreign key,
--      view, function or rule depends on either (every foreign key into these tables targets the primary key), and the constraints'
--      own unique indexes serve the same equality and range lookups and the same ON CONFLICT (spotify_id) arbiter. The duplicates
--      add write cost and storage and nothing else. MIG-057 removed idx_shows_past on the same ground.
--   2. public.rls_auto_enable() is a Supabase PLATFORM function (the body of the event trigger ensure_rls). A new hosted project
--      grants EXECUTE on it to PUBLIC, anon and authenticated, which both Advisors flag. Hosted development was corrected by hand
--      (DEC-370). This file makes the same correction reproducible. Only privileges change: the body, the owner and the event
--      trigger are not touched, and the platform keeps working because an event trigger does not check EXECUTE on its function.
--      It is safe everywhere:
--        - absent (a local stack, a scratch database): nothing happens;
--        - present and already corrected, or applied twice: a revoke of a privilege that is not held changes nothing;
--        - present on a fresh hosted project: the three grants are removed; the owner and service_role keep theirs;
--        - present but owned by a role this migration's role may not administer: the revoke is skipped with a WARNING instead of
--          failing the whole migration, because the platform function is not this application's to force (the Advisor finding
--          then remains and is corrected by the platform owner, exactly as it was done by hand on development).
--
-- No data, table, column, policy, other function or other index changes. Idempotent. Recovery (forward): recreate the two indexes
-- (create index idx_artists_spotify_id on public.artists (spotify_id); the same for releases) and, only if ever wanted, grant EXECUTE
-- on the platform function again.

begin;

drop index if exists public.idx_artists_spotify_id;
drop index if exists public.idx_releases_spotify_id;

do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    begin
      revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
    exception when insufficient_privilege then
      raise warning 'MIG-058: public.rls_auto_enable() is not administered by this role; its privileges were left unchanged.';
    end;
  end if;
end
$$;

commit;
