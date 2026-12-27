-- MIG-132 (V2.2.7): the Apple Music link is added to a release message that is already in Discord (FT-0228, bot service contract 4A).
--
-- Why: a release is announced at once, often before its Apple Music link is known. The bot needs to know which of its messages show
-- another link than the release has now.
--
-- private.release_message_links holds one row per message, made when the message is reported as sent. Messages posted before this exists
-- have none and are never offered. The delivery ledger, which prevents double posts, is not touched: a failing edit changes nothing there.
--   finish_release_announcement      one more optional argument, the Apple Music link the message shows;
--   claim_release_link_updates       messages whose link differs, newest first;
--   finish_release_link_update       what came of an edit;
--   release_links_waiting            how many messages of the last two days still have no link;
--   recover_stale_announcement_claims  also returns an edit claimed for more than 10 minutes. Its result keeps its three columns.
--
-- Compatibility: the running bot calls finish_release_announcement with four named arguments, which stay as they are, and none of the new
-- functions. Its messages count as showing no Apple Music link, which is what they show.
-- Rollback: drop the three new functions, the helper and the table, and restore the two others from 20270103000100 with their grants.
begin;

create table private.release_message_links (
  post_id         uuid primary key references public.discord_release_posts (id) on delete cascade,
  shown_link      text,
  tried_link      text,
  attempts        integer not null default 0,
  next_attempt_at timestamp with time zone,
  claimed_at      timestamp with time zone,
  gone_at         timestamp with time zone,
  last_error      text,
  constraint release_message_links_attempts check (attempts >= 0),
  constraint release_message_links_error check (char_length(last_error) <= 500)
);
alter table private.release_message_links enable row level security;
revoke all on table private.release_message_links from public, anon, authenticated, service_role;
comment on table private.release_message_links is
  'Which Apple Music link each release message in Discord shows, and the state of changing it (FT-0228, MIG-132). tried_link belongs to the attempts since the last change; gone_at ends it. No API role reaches it.';

-- When a failed edit is tried again: after 1, 5, 15 and 60 minutes, then daily until the message is 14 days old, then only for another link.
create function private.release_link_retry_at(p_attempts integer, p_sent_at timestamp with time zone)
returns timestamp with time zone
language sql stable set search_path = '' as $$
  select case
    when p_attempts <= 4 then now() + (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[p_attempts]
    when now() + interval '1 day' < p_sent_at + interval '14 days' then now() + interval '1 day' end;
$$;
revoke all on function private.release_link_retry_at(integer, timestamp with time zone) from public, anon, authenticated, service_role;

-- One function, not two of the same name: the call by name with four arguments stays unambiguous.
drop function public.finish_release_announcement(uuid, text, text, text);
create function public.finish_release_announcement(p_id uuid, p_outcome text, p_message_id text default null, p_error text default null, p_apple_music_url text default null)
returns text
language plpgsql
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
  if v_status = 'sent' then
    -- A link that is not Apple Music's is taken as none: a posted message is never reported as failed because of it.
    insert into private.release_message_links (post_id, shown_link)
      values (p_id, case when p_apple_music_url like 'https://music.apple.com/%' then p_apple_music_url end)
      on conflict (post_id) do nothing;
  end if;
  return v_status;
end;
$$;
revoke all on function public.finish_release_announcement(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.finish_release_announcement(uuid, text, text, text, text) to service_role;

create function public.claim_release_link_updates(p_limit integer default 1)
returns table (id uuid, guild_id text, channel_id text, message_id text, spotify_url text, apple_music_url text, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_guild text;
  v_ids uuid[];
begin
  select s.guild_id into v_guild from private.discord_server s;
  if v_guild is null then
    return;
  end if;

  with picked as (
    select l.post_id, r.apple_music_url as link
      from private.release_message_links l
      join public.discord_release_posts d on d.id = l.post_id and d.status = 'sent' and d.message_id is not null and d.guild_id = v_guild
      join public.releases r on r.spotify_id = d.release_spotify_id
     where l.gone_at is null and l.claimed_at is null
       and l.shown_link is distinct from r.apple_music_url
       and (l.attempts = 0 or l.tried_link is distinct from r.apple_music_url or l.next_attempt_at <= now())
     order by d.sent_at desc nulls last, d.id
     limit least(greatest(coalesce(p_limit, 1), 1), 50)
     for update of l skip locked
  ), claimed as (
    update private.release_message_links l
       set claimed_at = now(),
           attempts = case when l.tried_link is distinct from p.link then 0 else l.attempts end,
           tried_link = p.link,
           next_attempt_at = null
      from picked p where p.post_id = l.post_id
    returning l.post_id
  )
  select coalesce(array_agg(c.post_id), '{}'::uuid[]) into v_ids from claimed c;

  return query
    select d.id, d.guild_id, d.channel_id, d.message_id,
           case when r.spotify_url like 'https://%' then r.spotify_url end, l.tried_link, l.attempts
      from private.release_message_links l
      join public.discord_release_posts d on d.id = l.post_id
      join public.releases r on r.spotify_id = d.release_spotify_id
     where l.post_id = any (v_ids)
     order by d.sent_at desc nulls last, d.id;
end;
$$;
revoke all on function public.claim_release_link_updates(integer) from public, anon, authenticated;
grant execute on function public.claim_release_link_updates(integer) to service_role;

create function public.finish_release_link_update(p_id uuid, p_outcome text, p_shown_link text default null, p_error text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.release_message_links;
  v_sent_at timestamp with time zone;
begin
  if p_outcome is null or p_outcome not in ('updated', 'retry', 'gone')
     or (p_shown_link is not null and p_shown_link not like 'https://music.apple.com/%') then
    raise exception 'Invalid link update outcome' using errcode = '22023';
  end if;
  select * into v_row from private.release_message_links l where l.post_id = p_id for update;
  if not found then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;
  if v_row.claimed_at is null then
    raise exception 'The link update is not claimed' using errcode = '55000';
  end if;
  if p_outcome = 'updated' then
    update private.release_message_links l
       set shown_link = p_shown_link, tried_link = null, attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null
     where l.post_id = p_id;
  elsif p_outcome = 'gone' then
    update private.release_message_links l
       set gone_at = now(), next_attempt_at = null, claimed_at = null, last_error = left(p_error, 500)
     where l.post_id = p_id;
  else
    select d.sent_at into v_sent_at from public.discord_release_posts d where d.id = p_id;
    update private.release_message_links l
       set attempts = l.attempts + 1, next_attempt_at = private.release_link_retry_at(l.attempts + 1, v_sent_at), claimed_at = null,
           last_error = left(p_error, 500)
     where l.post_id = p_id;
  end if;
  return p_outcome;
end;
$$;
revoke all on function public.finish_release_link_update(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.finish_release_link_update(uuid, text, text, text) to service_role;

create function public.release_links_waiting()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
    from private.release_message_links l
    join public.discord_release_posts d on d.id = l.post_id
   where l.shown_link is null and l.gone_at is null and d.sent_at > now() - interval '2 days';
$$;
revoke all on function public.release_links_waiting() from public, anon, authenticated;
grant execute on function public.release_links_waiting() to service_role;

create or replace function public.recover_stale_announcement_claims()
returns table (presale_announcements integer, show_jobs integer, release_announcements integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_presales integer;
  v_more integer;
  v_jobs integer;
  v_releases integer;
begin
  -- Reminders first: closing one queues its posted announcement.
  update public.presale_deliveries d
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where d.kind = 'reminder' and d.status = 'claiming' and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_presales = row_count;
  update public.presale_deliveries d
    set status = case when d.attempts + 1 >= 5 and not d.requeue then 'failed' else 'pending' end,
        attempts = case when d.requeue then 0 else d.attempts + 1 end,
        next_attempt_at = null, claimed_at = null, requeue = false, last_error = 'claim expired'
    where d.kind = 'announcement' and d.status = 'claiming' and d.message_id is not null
      and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_more = row_count;
  v_presales := v_presales + v_more;
  update public.presale_deliveries d
    set status = 'uncertain', requeue = false, last_error = 'claim expired; outcome uncertain'
    where d.kind = 'announcement' and d.status = 'claiming' and d.message_id is null
      and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_more = row_count;
  v_presales := v_presales + v_more;

  update public.show_announcement_jobs j
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where j.status = 'claiming' and j.claimed_at < now() - interval '10 minutes';
  get diagnostics v_jobs = row_count;

  update public.discord_release_posts d
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where d.status = 'claiming' and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_releases = row_count;

  -- An edit is safe to repeat. The result keeps its three columns, so these are not counted.
  update private.release_message_links l
    set attempts = l.attempts + 1, next_attempt_at = private.release_link_retry_at(l.attempts + 1, d.sent_at), claimed_at = null, last_error = 'claim expired'
    from public.discord_release_posts d
    where d.id = l.post_id and l.claimed_at < now() - interval '10 minutes';

  return query select v_presales, v_jobs, v_releases;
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
