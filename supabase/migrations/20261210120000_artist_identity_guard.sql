-- MIG-053 · Artist identity guard (WP-02, B-91, G-04a, SEC-026) — NOT APPLIED TO ANY HOSTED PROJECT
--
-- The approved model (DEC-326 FD-A3, DEC-332 (10)): members track artists where no identity conflict exists and may
-- confirm that a possibly matching same-name artist is a different identity; only administrators associate a Spotify
-- identity with an existing manual artist, consolidate or resolve. Nothing is merged by name. The rule is enforced on
-- the server for every caller.
--
-- Finding SEC-026 (2026-12-10): the rule was not enforced. Members hold INSERT and UPDATE column grants on
-- artists.spotify_id and spotify_url (MIG-029 section 3), so a member could set, change or clear a Spotify identity
-- through PATCH /api/artists/[id] or straight through the Data API.
--
-- Why a trigger and not a column-grant removal (the specification section 3.3 proposed the latter). Administrators and
-- members share the `authenticated` database role; the difference is `private.is_admin()`, which a grant cannot see.
-- Removing the grant would also remove it from administrators, and two administrator paths write the column as
-- themselves: the bulk show import (public.run_show_import, SECURITY INVOKER) and the Spotify link route. Re-issuing
-- those long functions to fix that would be a larger and riskier change than the defect. A BEFORE trigger sees the
-- role, the old and the new row, and can ask private.is_admin(), so it enforces exactly the rule. Paths that are
-- allowed on purpose: administrators (their own authority), the service role (server code after its own session and
-- guard checks: the guarded creation routes, the release refresh, the Discord bots), and SECURITY DEFINER functions
-- (they run as their owner and carry their own checks).
--
-- Objects:
--   private.guard_artist_spotify_identity + trigger artists_guard_spotify_identity
--                                     Refuses a member's (API role, not an administrator) INSERT of, or UPDATE that
--                                     changes, spotify_id or spotify_url. 42501.
--   public.artist_identity_decisions  Append-only record of a person's explicit choice about a possibly matching
--                                     artist ("this is a different artist", or an administrator's link). Backend-only:
--                                     RLS on, no policy, no member grant. A member's choice stays `open` until an
--                                     administrator reviews it. Never deleted; the snapshot of what the person saw is
--                                     immutable.
--   public.create_artist_with_decision  SERVICE ROLE ONLY. Creates the identity and its decision record in one
--                                     transaction, so a split can never exist without its record.
--   public.link_artist_spotify        SECURITY DEFINER, administrators only (private.is_admin() inside): associates a
--                                     Spotify id with an existing manual artist with a stale check and a conflict
--                                     check, optionally recording the decision.
--   public.list_artist_identity_decisions, public.review_artist_identity_decision
--                                     SECURITY DEFINER, administrators only: the review list and the two actions of
--                                     option A (keep separate, dismiss). Consolidation (option B) is not part of this.
--
-- Not changed: the member INSERT policy (is_active false), the member UPDATE grants, the auto-follow and slug triggers,
-- the audit rules. The decision table is not registered in the audit log: private.audit_rules() is one table that every
-- audit migration re-issues whole, and the decision record is itself the provenance (who decided, what they saw, who
-- reviewed it and when; never deleted). That choice is recorded in DEC-353.
--
-- Data written by this migration: none. Apply before deploying the WP-02 application (the application depends on the
-- two functions the routes call). The application deployed before it keeps working against it, except that a member
-- can no longer write a Spotify id directly, which is the purpose.
-- Recovery (forward): drop the trigger and the four functions; the table may be kept (it holds records) or dropped
-- while empty. Nothing else changes.

begin;

-- 1. The guard ------------------------------------------------------------------------------------------------------
create function private.guard_artist_spotify_identity()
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
  raise exception using errcode = '42501',
    message = 'Only administrators can link or change an artist''s Spotify profile.';
end;
$$;
revoke all on function private.guard_artist_spotify_identity() from public, anon, authenticated, service_role;

create trigger artists_guard_spotify_identity
  before insert or update on public.artists
  for each row execute function private.guard_artist_spotify_identity();

-- 2. The decision record --------------------------------------------------------------------------------------------
create table public.artist_identity_decisions (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  decided_by   uuid references auth.users (id) on delete set null,
  decided_role text not null,
  decision     text not null,
  spotify_id   text not null,
  artist_id    uuid references public.artists (id) on delete set null,
  candidates   jsonb not null,
  status       text not null,
  reviewed_by  uuid references auth.users (id) on delete set null,
  reviewed_at  timestamptz,
  review_note  text,
  constraint artist_identity_decisions_role check (decided_role in ('member', 'administrator')),
  constraint artist_identity_decisions_decision check (decision in ('separate', 'link')),
  constraint artist_identity_decisions_spotify_id check (spotify_id ~ '^[A-Za-z0-9]{22}$'),
  constraint artist_identity_decisions_candidates check (jsonb_typeof(candidates) = 'array' and jsonb_array_length(candidates) between 1 and 50),
  constraint artist_identity_decisions_status check (status in ('open', 'confirmed_separate', 'linked', 'consolidated', 'dismissed')),
  constraint artist_identity_decisions_note_length check (review_note is null or char_length(review_note) <= 500),
  -- A link is an administrator's act and is closed at creation. Only a member's `separate` can be open.
  constraint artist_identity_decisions_link_is_admin check (decision <> 'link' or (decided_role = 'administrator' and status = 'linked')),
  constraint artist_identity_decisions_open_is_unreviewed check ((status = 'open') = (reviewed_at is null))
);
comment on table public.artist_identity_decisions is
  'A person''s explicit choice about a possibly matching artist (MIG-053, B-91). Append-only; the candidates snapshot is what they saw. Written only by public.create_artist_with_decision (service role) and public.link_artist_spotify; read only through public.list_artist_identity_decisions (administrators).';
create index artist_identity_decisions_status on public.artist_identity_decisions (status, created_at desc);
create index artist_identity_decisions_artist on public.artist_identity_decisions (artist_id) where artist_id is not null;

alter table public.artist_identity_decisions enable row level security;
revoke all on table public.artist_identity_decisions from public, anon, authenticated, service_role;
grant insert on public.artist_identity_decisions to service_role;

-- Never deleted; the snapshot and its author are immutable. A foreign-key action may clear artist_id, decided_by or
-- reviewed_by (a later deletion of the identity or the account must not destroy the record).
create function private.protect_artist_identity_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'Identity decisions are never deleted.';
  end if;
  if new.id is distinct from old.id
     or new.created_at is distinct from old.created_at
     or new.decided_role is distinct from old.decided_role
     or new.decision is distinct from old.decision
     or new.spotify_id is distinct from old.spotify_id
     or new.candidates is distinct from old.candidates
     or (new.decided_by is distinct from old.decided_by and new.decided_by is not null)
     or (new.artist_id is distinct from old.artist_id and new.artist_id is not null)
     or (old.status <> 'open' and new.status is distinct from old.status)
  then
    raise exception using errcode = '42501', message = 'An identity decision cannot be rewritten.';
  end if;
  return new;
end;
$$;
revoke all on function private.protect_artist_identity_decision() from public, anon, authenticated, service_role;
create trigger artist_identity_decisions_protect
  before update or delete on public.artist_identity_decisions
  for each row execute function private.protect_artist_identity_decision();

-- 3. Creation with its record (service role only) ---------------------------------------------------------------------
-- p_artist: the columns of the new identity (artist_name, disambiguation, spotify_id, spotify_url, image_url, genres,
-- popularity, followers_count, created_by, is_active). p_actor and p_role come from the server's session, never from the
-- request body. p_candidates is the snapshot the person saw: [{ id, name, disambiguation, tier, lineup_count, ... }].
create function public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.artists;
  v_artist uuid;
  v_decision uuid;
begin
  if p_actor is null or p_role not in ('member', 'administrator') then
    raise exception using errcode = '22023', message = 'A decision needs the signed-in person and their role.';
  end if;
  if p_candidates is null or jsonb_typeof(p_candidates) <> 'array' or jsonb_array_length(p_candidates) = 0 then
    raise exception using errcode = '22023', message = 'A decision needs the candidates the person saw.';
  end if;
  r := jsonb_populate_record(null::public.artists, p_artist);
  if r.spotify_id is null then
    raise exception using errcode = '22023', message = 'A decision is recorded for a Spotify-identified artist.';
  end if;

  insert into public.artists (artist_name, disambiguation, spotify_id, spotify_url, image_url, genres, popularity,
                              followers_count, created_by, is_active)
  values (r.artist_name, r.disambiguation, r.spotify_id, r.spotify_url, r.image_url, r.genres, r.popularity,
          r.followers_count, r.created_by, coalesce(r.is_active, false))
  returning id into v_artist;

  -- The id is generated here, not read back with RETURNING: RETURNING needs SELECT, and the service role deliberately
  -- has INSERT only on this table.
  v_decision := gen_random_uuid();
  insert into public.artist_identity_decisions (id, decided_by, decided_role, decision, spotify_id, artist_id, candidates, status, reviewed_by, reviewed_at)
  values (v_decision, p_actor, p_role, 'separate', r.spotify_id, v_artist, p_candidates,
          case when p_role = 'member' then 'open' else 'confirmed_separate' end,
          case when p_role = 'member' then null else p_actor end,
          case when p_role = 'member' then null else now() end);

  return jsonb_build_object('artist_id', v_artist, 'decision_id', v_decision);
end;
$$;
revoke all on function public.create_artist_with_decision(jsonb, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_artist_with_decision(jsonb, uuid, text, jsonb) to service_role;

-- 4. Associating a Spotify identity (administrators) --------------------------------------------------------------
-- p_expected_* are what the administrator saw (stale check, as MAINT-18). p_image_url null leaves the image alone.
-- p_candidates, when given, records the administrator's `link` decision in the same transaction. Returns a jsonb object
-- whose "status" is one of: linked, stale, conflict, invalid, not_found.
create function public.link_artist_spotify(
  p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text,
  p_image_url text, p_candidates jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_id text;
  v_current_image text;
  v_holder uuid;
  v_holder_name text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can link an artist to a Spotify profile.';
  end if;
  if p_artist_id is null or p_spotify_id is null or p_spotify_id !~ '^[A-Za-z0-9]{22}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select a.spotify_id, a.image_url into v_current_id, v_current_image
    from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_current_id is distinct from p_expected_spotify_id or v_current_image is distinct from p_expected_image_url then
    return jsonb_build_object('status', 'stale');
  end if;

  if p_spotify_id is distinct from v_current_id then
    select a.id, a.artist_name into v_holder, v_holder_name
      from public.artists a where a.spotify_id = p_spotify_id and a.id <> p_artist_id;
    if found then
      return jsonb_build_object('status', 'conflict', 'holder', jsonb_build_object('id', v_holder, 'artist_name', v_holder_name));
    end if;
  end if;

  update public.artists
     set spotify_id = p_spotify_id,
         spotify_url = 'https://open.spotify.com/artist/' || p_spotify_id,
         image_url = coalesce(p_image_url, image_url)
   where id = p_artist_id;

  if p_candidates is not null then
    insert into public.artist_identity_decisions (decided_by, decided_role, decision, spotify_id, artist_id, candidates, status, reviewed_by, reviewed_at)
    values (auth.uid(), 'administrator', 'link', p_spotify_id, p_artist_id, p_candidates, 'linked', auth.uid(), now());
  end if;
  return jsonb_build_object('status', 'linked');
exception
  when unique_violation then
    return jsonb_build_object('status', 'conflict');
  when check_violation then
    return jsonb_build_object('status', 'invalid');
end;
$$;
revoke all on function public.link_artist_spotify(uuid, text, text, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.link_artist_spotify(uuid, text, text, text, text, jsonb) to authenticated;

-- 5. The administrator review list (option A) -------------------------------------------------------------------------
create function public.list_artist_identity_decisions(p_status text default 'open', p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review identity decisions.';
  end if;
  if p_status is not null and p_status not in ('open', 'confirmed_separate', 'linked', 'consolidated', 'dismissed') then
    raise exception using errcode = '22023', message = 'Unknown decision status.';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc)
    from (
      select d.id, d.created_at, d.decision, d.decided_role, d.status, d.spotify_id, d.candidates, d.review_note, d.reviewed_at,
             d.artist_id, a.artist_name, a.slug as artist_slug, a.disambiguation as artist_disambiguation,
             p.display_name as decided_by_name, rp.display_name as reviewed_by_name
      from public.artist_identity_decisions d
      left join public.artists a on a.id = d.artist_id
      left join public.profiles p on p.id = d.decided_by
      left join public.profiles rp on rp.id = d.reviewed_by
      where p_status is null or d.status = p_status
      order by d.created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.list_artist_identity_decisions(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_artist_identity_decisions(text, integer) to authenticated;

-- p_action: keep_separate (confirmed_separate) or dismiss (dismissed). Only an open decision can be reviewed.
-- Returns { status: confirmed_separate | dismissed | stale | not_found }.
create function public.review_artist_identity_decision(p_id uuid, p_action text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_new text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review identity decisions.';
  end if;
  if p_action not in ('keep_separate', 'dismiss') then
    raise exception using errcode = '22023', message = 'Choose keep separate or dismiss.';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception using errcode = '22023', message = 'A note is at most 500 characters.';
  end if;
  select d.status into v_status from public.artist_identity_decisions d where d.id = p_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'stale', 'current', v_status);
  end if;
  v_new := case p_action when 'keep_separate' then 'confirmed_separate' else 'dismissed' end;
  update public.artist_identity_decisions
     set status = v_new, reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '')
   where id = p_id;
  return jsonb_build_object('status', v_new);
end;
$$;
revoke all on function public.review_artist_identity_decision(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.review_artist_identity_decision(uuid, text, text) to authenticated;

commit;
