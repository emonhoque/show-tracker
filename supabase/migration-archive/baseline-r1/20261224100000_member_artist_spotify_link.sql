-- Show Tracker V2 · members link or replace an artist's Spotify profile (V2.1 acceptance feedback; MIG-081)
--
-- Before: private.guard_artist_spotify_identity() (WP-02, MIG-053) refused every change to an artist's Spotify identity
-- (spotify_id, spotify_url) from a signed-in member: "Only administrators can link or change an artist's Spotify profile."
-- After: a member may LINK an artist that has no Spotify profile, or REPLACE the profile of a linked one, by an UPDATE
-- through their own session. Everything else keeps the old rule and stays administrators' (and trusted server code's):
--
--   * Creating an artist WITH a Spotify identity (INSERT): unchanged, administrators only. Members create such an artist
--     only through public.create_artist_with_decision (a definer path that records the decision, MIG-053).
--   * Clearing a Spotify identity (spotify_id or spotify_url set to null): administrators only. A member can replace a
--     profile, never remove one.
--   * A member's new identity must be a complete pair: spotify_id and a spotify_url that is exactly that profile's
--     address. The column checks (format) and the unique index on spotify_id still apply, so a profile already used by
--     another artist is refused by the database too (23505); the application checks and names the holder first.
--
-- Auditing is unchanged and needs nothing new: the audit trigger on artists already records spotify_id ('value') and
-- spotify_url ('link') changes with the signed-in actor, so a member's relink appears in the Audit Log under their name.
-- Privileges are unchanged: members already hold UPDATE on spotify_id and spotify_url (column grants), and row level
-- security still requires an active member. The function stays SECURITY INVOKER with an empty search_path and is not
-- executable by any API role.
-- Compatibility: the production application never writes these columns as a member; behaviour for administrators and
-- for the service role is identical. Reversible by restoring the MIG-053 definition (administrators only).
begin;

create or replace function private.guard_artist_spotify_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only the API roles are policed. The service role and function owners (definer paths) are trusted server code.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.spotify_id is null and new.spotify_url is null then
      return new;
    end if;
  elsif new.spotify_id is not distinct from old.spotify_id and new.spotify_url is not distinct from old.spotify_url then
    return new;
  end if;
  if (select private.is_admin()) then
    return new;
  end if;
  -- A member may link or replace on an existing artist, with a complete and consistent identity (never clear one).
  if tg_op = 'UPDATE'
     and (select private.is_member())
     and new.spotify_id is not null
     and new.spotify_url is not distinct from 'https://open.spotify.com/artist/' || new.spotify_id then
    return new;
  end if;
  raise exception using errcode = '42501',
    message = 'Only administrators can link or change an artist''s Spotify profile.';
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
