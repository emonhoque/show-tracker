-- Show Tracker V2 · recovery of the old Discord bots after stage 1 (BOT-SERVICE-CONTRACT.md section 9.3)
--
-- NOT a migration. Run it by hand, once, as the database owner, only to return to the legacy presale and music bots, and only
-- before stage 2. It needs the owner's authorization for that database (contract 9). Order: stop the new containers concerned,
-- run this file, then redeploy the legacy images.
--
-- It (a) cancels every old reminder, so nothing is replayed or sent after being cancelled in Show Tracker, (b) records every
-- release the new service handled as posted in each followed channel, so the old music bot offers none of them again, and
-- (c) restores the old privileges and the auto-follow trigger. The new tables and functions stay. Upcoming presales and their
-- subscriptions are then recreated by hand with the old bot's commands (public.presales and public.presale_subscribers
-- say what they were).

begin;

lock table public.presale_reminders, public.discord_release_posts in share row exclusive mode;

-- (a)
update public.presale_reminders set status = 'cancelled', claimed_at = null, next_attempt_at = null
  where status <> 'cancelled';

-- (b) A row the new service claimed or queued (claimed_at set, or a status other than the history's 'sent').
insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, release_id)
  select f.guild_id, f.channel_id, h.release_spotify_id, h.release_id
    from (select distinct on (p.release_spotify_id) p.release_spotify_id, p.release_id
            from public.discord_release_posts p
            where p.claimed_at is not null or p.status <> 'sent'
            order by p.release_spotify_id, p.posted_at) h
    cross join (select distinct guild_id, channel_id from public.discord_artist_follows
                  where guild_id is not null and channel_id is not null) f
  on conflict (guild_id, channel_id, release_spotify_id) do nothing;

-- (c) The privileges and the trigger as the baseline had them.
grant delete, insert, select, update on table public.presale_reminders, public.presale_reminder_subscribers,
  public.presale_guild_settings, public.discord_artist_follows, public.discord_release_posts to service_role;

create function public.auto_follow_new_artist()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  insert into discord_artist_follows (artist_id, notify_types, is_paused)
  values (new.id, array['album', 'single'], false);
  -- guild_id/channel_id stay NULL until configured for the environment
  return new;
end;
$$;
revoke all on function public.auto_follow_new_artist() from public, anon, authenticated, service_role;
create trigger trigger_auto_follow_artist after insert on public.artists
  for each row when (((new.is_active is true) and (new.spotify_id is not null)))
  execute function public.auto_follow_new_artist();

commit;
