-- Provisional, no MIG number and no pin yet (V2.3.9, after 20270202000000).
-- A database role for each of the two Discord bots: bot_music and bot_presale. Each holds exactly what that bot uses
-- (tests/db/bot-roles.test.mjs lists it). A new table or function is never open to them unless a migration grants it.
--   * bot_music:   reads artists (by column) and releases, notes when an artist was checked, adds releases and corrects their facts, keeps the yearly
--                  posts; eight functions.
--   * bot_presale: no table; fifteen functions for presales, their settings and the requested show announcements.
-- Row level security applies to both (no BYPASSRLS), so each table has a policy for bot_music. Neither role can sign in by itself: the Data API changes
-- to it, as it does to the other API roles, for a key or token that names it.
-- This only adds. Nothing that works today is taken away or changed, and no row is touched.
begin;
set local lock_timeout = '5s';

-- Roles belong to the whole server, not to one database, so a role can be there already (a local reset). Then it must be as plain as a new one.
do $$
declare
  v_role text;
begin
  foreach v_role in array array['bot_music', 'bot_presale'] loop
    if not exists (select 1 from pg_catalog.pg_roles where rolname = v_role) then
      execute format('create role %I nologin noinherit', v_role);
    elsif exists (select 1 from pg_catalog.pg_roles r where r.rolname = v_role
                    and (r.rolcanlogin or r.rolinherit or r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication))
       or exists (select 1 from pg_catalog.pg_auth_members m join pg_catalog.pg_roles r on r.oid = m.member where r.rolname = v_role) then
      raise exception using errcode = '42710', message = format('The role %s exists with other rights than this migration gives it.', v_role);
    end if;
    -- The Data API connects as authenticator. The in-process test database has no such role.
    if exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticator') then
      execute format('grant %I to authenticator', v_role);
    end if;
  end loop;
end $$;

grant usage on schema public to bot_music, bot_presale;

-- Tables: the music bot only.
grant select (id, artist_name, spotify_id, spotify_url, image_url, is_active, last_checked), update (last_checked) on table public.artists to bot_music;
grant select,
  insert (artist_id, spotify_id, name, release_type, release_date, spotify_url, image_url, total_tracks, external_urls, artists),
  update (name, release_type, release_date, spotify_url, image_url, total_tracks, external_urls, artists)
  on table public.releases to bot_music;
grant select, insert (id, event_key, event_year, guild_id, channel_id), delete on table public.discord_annual_posts to bot_music;

create policy artists_select_bot_music on public.artists for select to bot_music using (true);
create policy artists_update_bot_music on public.artists for update to bot_music using (true) with check (true);
create policy releases_select_bot_music on public.releases for select to bot_music using (true);
create policy releases_insert_bot_music on public.releases for insert to bot_music with check (true);
create policy releases_update_bot_music on public.releases for update to bot_music using (true) with check (true);
create policy discord_annual_posts_select_bot_music on public.discord_annual_posts for select to bot_music using (true);
create policy discord_annual_posts_insert_bot_music on public.discord_annual_posts for insert to bot_music with check (true);
create policy discord_annual_posts_delete_bot_music on public.discord_annual_posts for delete to bot_music using (true);

-- Functions. Both bots read the settings and settle old claims.
grant execute on function
  public.bot_get_discord_settings(),
  public.recover_stale_announcement_claims()
  to bot_music, bot_presale;

grant execute on function
  public.claim_release_announcements(integer),
  public.finish_release_announcement(uuid, text, text, text, text),
  public.release_links_waiting(),
  public.claim_release_link_updates(integer),
  public.finish_release_link_update(uuid, text, text, text),
  public.bot_mark_spotify_releases_read(text[])
  to bot_music;

grant execute on function
  public.bot_set_presale_settings(text, text, boolean, text, text, text),
  public.bot_create_presale(text, text, text, timestamp with time zone, text, text),
  public.bot_set_presale_code(text, integer, text, boolean, text),
  public.bot_list_presales(text, integer),
  public.bot_subscribe_presale(text, text, text),
  public.bot_unsubscribe_presale(text, text, text),
  public.bot_list_presale_subscribers(text, text),
  public.bot_cancel_presale_reminder(text, integer, text, boolean),
  public.claim_presale_deliveries(integer),
  public.finish_presale_delivery(uuid, text, text, text),
  public.claim_requested_show_announcements(integer),
  public.show_announcement_payload(uuid),
  public.finish_show_announcement_job(uuid, text, text, text)
  to bot_presale;

-- Who changed something: a bot is the system, as before, not an operator at the database. Unlike the application's server, it cannot name a member.
create or replace function private.audit_actor(OUT kind text, OUT id uuid, OUT name text, OUT username text, OUT is_admin boolean)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_role text := coalesce(current_setting('role', true), 'none');
  v_header text;
  v_id uuid;
begin
  if v_role = 'authenticated' then
    v_id := (select auth.uid());
    kind := case when v_id is null then 'system' else 'member' end;
  elsif v_role = 'service_role' then
    v_header := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-audit-actor';
    if v_header ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_id := (select p.id from public.profiles p where p.id = v_header::uuid);
    end if;
    kind := case when v_id is null then 'system' else 'member' end;
  elsif v_role in ('anon', 'bot_music', 'bot_presale') then
    kind := 'system';
  else
    kind := 'operator';
  end if;
  id := v_id;
  name := (select p.display_name from public.profiles p where p.id = v_id);
  username := (select p.username from public.profiles p where p.id = v_id);
  is_admin := exists (select 1 from public.app_admins a where a.user_id = v_id);
end;
$function$;

commit;
