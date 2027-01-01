-- MIG-194 (V2.3.9, DR-560 point 4): cancelled-show presales.
--
-- Refuse creating or editing presales for cancelled shows (matching set_my_rsvp / set_my_guests and
-- sync_show_lifecycle, which cancels upcoming presales when a show is cancelled), and ensure
-- claim_presale_deliveries drops any pending unposted/reminder delivery for a cancelled show while
-- still permitting retractions for already-posted announcements.
--
-- Compatibility: safe replacement of public.save_show_presale and public.claim_presale_deliveries;
-- no table/role/privilege changes. Rollback: restore both functions from 20270122000800 and 20270103000100.
begin;
set local lock_timeout = '5s';

create or replace function public.save_show_presale(p_show_id uuid, p_presale_id uuid, p_type text, p_starts_at timestamp with time zone, p_time_zone text, p_provider text, p_link text, p_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_lifecycle text;
  v_zone text := btrim(p_time_zone);
  v_provider text := btrim(p_provider);
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_code text := nullif(btrim(coalesce(p_code, '')), '');
  v_row public.presales;
  v_reminder public.presale_deliveries;
  v_announcement public.presale_deliveries;
  v_moved boolean := false;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- Row-level security does not apply in here: a caller who is not a member gets the answer for a show that is not there.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  -- Serialize with the lifecycle update, which locks the show before cancelling its presales.
  select s.lifecycle_status into v_lifecycle from public.shows s where s.id = p_show_id for share;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if v_lifecycle = 'cancelled' then
    raise exception 'presale_show_cancelled' using errcode = '55000';
  end if;
  if p_type is null or p_type not in ('artist', 'fan_club', 'venue', 'card', 'general_sale', 'other')
     or p_starts_at is null or v_zone is null or v_zone = '' or v_provider is null or v_provider = '' then
    raise exception 'Invalid presale' using errcode = '22023';
  end if;
  begin
    perform now() at time zone v_zone;
  exception when others then
    raise exception 'Invalid time zone' using errcode = '22023';
  end;

  if p_presale_id is null then
    -- The reminder goes out 15 minutes before the start.
    if p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    insert into public.presales (show_id, presale_type, starts_at, time_zone, provider, link, shareable_code, created_by)
      values (p_show_id, p_type, p_starts_at, v_zone, v_provider, v_link, v_code, v_user)
      returning * into v_row;
  else
    select * into v_row from public.presales p where p.id = p_presale_id and p.show_id = p_show_id for update;
    if not found then
      raise exception 'Presale not found' using errcode = 'P0002';
    end if;
    if v_row.created_by is distinct from v_user then
      if not (select private.may('shows.manage')) then
        raise exception 'Forbidden' using errcode = '42501';
      end if;
      perform private.require_permission('shows.manage');
      perform private.audit_show_note(v_row.show_id, jsonb_build_object('presale', jsonb_build_object('to', 'Changed')));
    end if;
    if v_row.cancelled_at is not null or v_row.starts_at <= now() then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
    select * into v_reminder from public.presale_deliveries d where d.presale_id = v_row.id and d.kind = 'reminder' for update;
    select * into v_announcement from public.presale_deliveries d where d.presale_id = v_row.id and d.kind = 'announcement' for update;
    if (v_reminder.id is not null and v_reminder.status <> 'pending') or v_announcement.status = 'claiming' then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
    v_moved := p_starts_at is distinct from v_row.starts_at;
    if v_moved and p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    update public.presales
      set presale_type = p_type, starts_at = p_starts_at, time_zone = v_zone, provider = v_provider, link = v_link,
          shareable_code = v_code
      where id = v_row.id;
  end if;

  if p_presale_id is null then
    perform private.schedule_presale_deliveries(v_row.id, p_starts_at);
  else
    -- The reminder moves with the start; its retry state is cleared when the start moved.
    update public.presale_deliveries
      set scheduled_for = p_starts_at - interval '15 minutes',
          attempts = case when v_moved then 0 else attempts end,
          next_attempt_at = case when v_moved then null else next_attempt_at end,
          last_error = case when v_moved then null else last_error end
      where id = v_reminder.id;
    -- A posted announcement is queued as an edit and a confirmed failed one as a new post; one not yet posted stays
    -- pending, and an uncertain post without a message is never queued again.
    update public.presale_deliveries
      set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null,
          guild_id = case when message_id is null then null else guild_id end,
          channel_id = case when message_id is null then null else channel_id end
      where id = v_announcement.id
        and (status in ('sent', 'failed') or (status = 'uncertain' and message_id is not null));
  end if;

  return v_row.id;
end;
$function$;

create or replace function public.claim_presale_deliveries(p_limit integer DEFAULT 1)
 RETURNS TABLE(delivery_id uuid, presale_id uuid, kind text, action text, guild_id text, channel_id text, role_id text, message_id text, announcement_message_id text, code text, display_number integer, title text, presale_type text, provider text, link text, shareable_code text, starts_at timestamp with time zone, time_zone text, venue text, city text, show_path text, origin text, image_url text, lineup_names text[], subscriptions_open boolean, subscriber_ids text[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_ids uuid[];
begin
  perform private.record_discord_claim('presales');
  -- The lateness and eligibility rules apply whether or not anything can be claimed.
  update public.presale_deliveries d set status = 'cancelled', next_attempt_at = null, last_error = 'stale'
    where d.id in (
      select x.id from public.presale_deliveries x
        join public.presales p on p.id = x.presale_id
        left join public.shows s on s.id = p.show_id
        where x.kind = 'reminder' and x.status = 'pending'
          and (now() > x.scheduled_for + interval '10 minutes' or now() >= p.starts_at or p.cancelled_at is not null or s.lifecycle_status = 'cancelled')
        for update of x skip locked);
  update public.presale_deliveries d set status = 'cancelled', next_attempt_at = null, last_error = 'obsolete'
    where d.id in (
      select a.id from public.presale_deliveries a
        join public.presales p on p.id = a.presale_id
        left join public.shows s on s.id = p.show_id
        where a.kind = 'announcement' and a.status = 'pending' and a.message_id is null
          and (p.cancelled_at is not null or s.lifecycle_status = 'cancelled' or p.starts_at <= now() or not exists (
            select 1 from public.presale_deliveries r
              where r.presale_id = a.presale_id and r.kind = 'reminder' and r.status in ('pending', 'claiming')))
        for update of a skip locked);

  -- Only rows of the authorized server, or of none yet, are claimed, so a row of another server is never delivered.
  with picked as (
    select d.id, t.guild_id as guild, t.channel_id as channel from public.presale_deliveries d
      join public.presales p on p.id = d.presale_id
      left join public.shows s on s.id = p.show_id
      cross join private.discord_destination('presales') t
      where d.status = 'pending' and d.scheduled_for <= now() and (d.next_attempt_at is null or d.next_attempt_at <= now())
        and (d.guild_id is null or d.guild_id = t.guild_id)
        and (s.lifecycle_status is distinct from 'cancelled' or (d.kind = 'announcement' and d.message_id is not null))
      order by (d.kind <> 'reminder'), d.scheduled_for, d.id
      limit least(greatest(coalesce(p_limit, 1), 1), 50)
      for update of d skip locked
  ), claimed as (
    update public.presale_deliveries d
      set status = 'claiming', claimed_at = now(), requeue = false,
          guild_id = coalesce(d.guild_id, picked.guild), channel_id = coalesce(d.channel_id, picked.channel)
      from picked where d.id = picked.id
      returning d.id
  )
  select array_agg(c.id) into v_ids from claimed c;

  -- A second statement, so the data returned is what stands now that the rows are held.
  return query
    select d.id, p.id, d.kind,
           case when d.kind = 'reminder' then 'remind'
                when d.message_id is null then 'post'
                when p.cancelled_at is not null then 'retract'
                else 'edit' end,
           d.guild_id, d.channel_id, t.role_id, d.message_id, a.message_id, r.code, r.display_number,
           private.discord_text(coalesce(s.title, p.title)), p.presale_type, private.discord_text(p.provider), p.link,
           private.discord_text(p.shareable_code), p.starts_at, p.time_zone,
           private.discord_text(s.venue), private.discord_text(s.city), '/shows/' || s.slug,
           -- The show fields are null or empty for a presale without a show, so the bot picks the standard or enriched format.
           p.origin, case when s.poster_url ~ '^https://[^\s<>]+$' then s.poster_url end,
           private.show_lineup_names(s.show_artists),
           coalesce(p.cancelled_at is null and p.starts_at > now() and r.status in ('pending', 'claiming'), false),
           case when d.kind = 'reminder'
             then coalesce((select array_agg(u.discord_user_id order by u.subscribed_at, u.discord_user_id)
                              from public.presale_subscribers u where u.presale_id = p.id), '{}'::text[])
             else '{}'::text[] end
      from public.presale_deliveries d
      join public.presales p on p.id = d.presale_id
      left join public.shows s on s.id = p.show_id
      left join public.presale_deliveries r on r.presale_id = p.id and r.kind = 'reminder'
      left join public.presale_deliveries a on a.presale_id = p.id and a.kind = 'announcement'
      left join private.discord_destination('presales') t on t.guild_id = d.guild_id
      where d.id = any (v_ids)
      order by (d.kind <> 'reminder'), d.scheduled_for, d.id;
end;
$function$;

-- Carriage-return guard (DR-144). Every incremental migration ends with this block, unchanged, just before its `commit;`.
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
