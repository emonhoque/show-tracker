-- Show Tracker V2 · FT-0316 · Releases of every tracked artist are announced through a ledger; Discord follows are retired
--
-- Before: the music bot announces a release to the channels that follow one of its artists (public.discord_artist_follows,
-- filled by a trigger when an artist is tracked), and claims a post by inserting into public.discord_release_posts.
-- After: a release that credits any tracked artist is announced once, to one destination, through claim_release_announcements
-- and finish_release_announcement on discord_release_posts. Follows are no longer written or read; their rows stay.
--
-- Contract: docs/operations/BOT-SERVICE-CONTRACT.md version 4, sections 2, 3A, 4A and 9.1. Nothing here calls Discord, deletes a
-- row, or changes catalog synchronization, release processing or birthdays.
--
-- NOT backward compatible with the old music bot, by design (contract 9, 11): stop it before this migration. To return to
-- it, run supabase/recovery/bot-contract-stage1-recovery.sql.
--
-- Destination: the releases kind of the one configuration (contract 3A), with announce_from. Not set: nothing is announced.
--
-- Why SECURITY DEFINER: the service role loses its write privileges on the ledger, so these functions are the only way to
-- write it; each has a fixed empty search_path and is executable by service_role only.

begin;

-- ====================================================================================================================
-- The ledger: the existing history, which reads as sent
-- ====================================================================================================================
alter table public.discord_release_posts
  add column status          text not null default 'sent',
  add column attempts        integer not null default 0,
  add column next_attempt_at timestamptz,
  add column claimed_at      timestamptz,
  add column sent_at         timestamptz,
  add column last_error      text,
  add column message_id      text,
  add constraint discord_release_posts_status_check
    check (status in ('pending', 'claiming', 'sent', 'failed', 'uncertain', 'cancelled')),
  add constraint discord_release_posts_attempts_check check (attempts >= 0);
create index discord_release_posts_spotify_idx on public.discord_release_posts (release_spotify_id);
create index discord_release_posts_due_idx on public.discord_release_posts (status)
  where status in ('pending', 'claiming');

-- Whether a release credits any tracked artist, as its artist or among its artists.
create function private.release_credits_tracked_artist(p_artist_id uuid, p_artists jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.artists a
      where a.is_active is true
        and (a.id = p_artist_id
             or (a.spotify_id is not null and p_artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id)))));
$$;

-- Claims due work: first the retries, then releases nothing has handled yet (no ledger row for the Spotify id in any
-- channel), dated on or after announce_from, within the last two days and not in the future (New York). A pending retry that
-- left the window or lost its tracked artist is cancelled. One caller at a time, so a release has one row.
create function public.claim_release_announcements(p_limit integer default 1)
returns table (
  id uuid, guild_id text, channel_id text, attempts integer, release_spotify_id text, name text, release_type text,
  release_date date, spotify_url text, apple_music_url text, image_url text, total_tracks integer, artists jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_limit integer := least(greatest(coalesce(p_limit, 1), 1), 50);
  v_guild text;
  v_channel text;
  v_from date;
  v_ids uuid[];
  v_new uuid[];
begin
  perform private.record_discord_claim('releases');
  perform pg_advisory_xact_lock(hashtext('public.claim_release_announcements'));

  update public.discord_release_posts d set status = 'cancelled', next_attempt_at = null, last_error = 'obsolete'
    where d.status = 'pending' and not exists (
      select 1 from public.releases r
        where r.spotify_id = d.release_spotify_id and r.release_date between v_today - 2 and v_today
          and private.release_credits_tracked_artist(r.artist_id, r.artists));

  select t.guild_id, t.channel_id, t.announce_from into v_guild, v_channel, v_from from private.discord_destination('releases') t;
  if v_guild is null or v_channel is null or v_from is null then
    return;
  end if;

  with picked as (
    select d.id from public.discord_release_posts d
      where d.status = 'pending' and (d.next_attempt_at is null or d.next_attempt_at <= now())
      order by d.posted_at, d.id
      limit v_limit
      for update skip locked
  ), claimed as (
    -- A retry goes to the destination as it is now: nothing was posted before.
    update public.discord_release_posts d
      set status = 'claiming', claimed_at = now(), guild_id = v_guild, channel_id = v_channel
      from picked where d.id = picked.id
      returning d.id
  )
  select coalesce(array_agg(c.id), '{}'::uuid[]) into v_ids from claimed c;

  with fresh as (
    insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, release_id, status, claimed_at)
      select v_guild, v_channel, r.spotify_id, r.id, 'claiming', now()
        from public.releases r
        where r.release_date between greatest(v_from, v_today - 2) and v_today
          and private.release_credits_tracked_artist(r.artist_id, r.artists)
          and not exists (select 1 from public.discord_release_posts h where h.release_spotify_id = r.spotify_id)
        order by r.release_date, r.created_at, r.spotify_id
        limit v_limit - cardinality(v_ids)
      on conflict (guild_id, channel_id, release_spotify_id) do nothing
      returning id
  )
  select coalesce(array_agg(f.id), '{}'::uuid[]) into v_new from fresh f;

  return query
    select d.id, d.guild_id, d.channel_id, d.attempts, d.release_spotify_id, private.discord_text(r.name), r.release_type,
           r.release_date,
           case when r.spotify_url like 'https://%' then r.spotify_url end,
           r.apple_music_url,
           case when r.image_url like 'https://%' then r.image_url end,
           r.total_tracks,
           coalesce((select jsonb_agg(case when jsonb_typeof(e.value) = 'object' and e.value ? 'name'
                                        then e.value || jsonb_build_object('name', private.discord_text(e.value ->> 'name'))
                                        else e.value end order by e.ord)
                       from jsonb_array_elements(case when jsonb_typeof(r.artists) = 'array' then r.artists else '[]'::jsonb end)
                              with ordinality e(value, ord)), '[]'::jsonb)
      from public.discord_release_posts d
      join public.releases r on r.spotify_id = d.release_spotify_id
      where d.id = any (v_ids || v_new)
      order by r.release_date, d.release_spotify_id;
end;
$$;

-- The outcome of a claimed announcement: sent (with the message id), retry (a confirmed failure: after 1, 5, 15 and 60
-- minutes, the fifth ends failed), uncertain (never retried) or cancelled. Returns the status the row now has.
create function public.finish_release_announcement(p_id uuid, p_outcome text, p_message_id text default null, p_error text default null)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.discord_release_posts;
  v_status text;
  v_attempts integer;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'uncertain', 'cancelled')
     or (p_message_id is not null and p_message_id !~ '^[0-9]{15,25}$')
     or (p_outcome = 'sent' and p_message_id is null) then
    raise exception 'Invalid announcement outcome' using errcode = '22023';
  end if;
  select * into v_row from public.discord_release_posts d where d.id = p_id for update;
  if not found then
    raise exception 'Announcement not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'claiming' then
    raise exception 'The announcement is not claimed' using errcode = '55000';
  end if;
  v_attempts := v_row.attempts + case when p_outcome = 'retry' then 1 else 0 end;
  v_status := case
    when p_outcome <> 'retry' then p_outcome
    when v_attempts >= 5 then 'failed'
    else 'pending' end;
  update public.discord_release_posts d
    set status = v_status,
        attempts = v_attempts,
        next_attempt_at = case when v_status = 'pending'
          then now() + (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[v_attempts] end,
        claimed_at = case when v_status = 'pending' then null else d.claimed_at end,
        sent_at = case when v_status = 'sent' then now() else d.sent_at end,
        posted_at = case when v_status = 'sent' then now() else d.posted_at end,
        message_id = case when p_outcome in ('sent', 'uncertain') then p_message_id else d.message_id end,
        last_error = case when p_outcome = 'sent' then null else left(p_error, 500) end
    where d.id = p_id;
  return v_status;
end;
$$;

revoke all on function private.release_credits_tracked_artist(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.claim_release_announcements(integer), public.finish_release_announcement(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_release_announcements(integer), public.finish_release_announcement(uuid, text, text, text)
  to service_role;

-- ====================================================================================================================
-- Follows retired (contract 4A, 9.1)
-- ====================================================================================================================
drop trigger trigger_auto_follow_artist on public.artists;
drop function public.auto_follow_new_artist();

revoke insert, update, delete on table public.discord_release_posts from service_role;
revoke all on table public.discord_artist_follows from public, anon, authenticated, service_role;

-- As before, except that a follow no longer keeps an artist: a follow row goes with its artist (the foreign key cascades).
create or replace function public.delete_unused_artist(p_artist_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_spotify text;
  v_active boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can delete an artist.';
  end if;
  -- The row lock makes the checks and the delete one decision: a concurrent lineup save waits and then fails its
  -- foreign key.
  select a.spotify_id, a.is_active into v_spotify, v_active from public.artists a where a.id = p_artist_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Artist not found.';
  end if;
  if v_active is true then
    raise exception using errcode = '23503', message = 'This artist is tracked for new releases. Stop tracking it first.';
  end if;
  if exists (select 1 from public.show_lineup l where l.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'This artist is on a show lineup.';
  end if;
  if exists (select 1 from public.releases r where r.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'This artist has release history.';
  end if;
  if exists (select 1 from public.user_artists u where u.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Members follow this artist.';
  end if;
  if exists (select 1 from public.merch_items m where m.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Merchandise is linked to this artist.';
  end if;
  if v_spotify is not null and exists (select 1 from public.secret_badge_definitions s where s.spotify_id = v_spotify) then
    raise exception using errcode = '23503', message = 'A badge definition references this artist.';
  end if;
  delete from public.artists a where a.id = p_artist_id;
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
