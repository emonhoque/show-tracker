-- Show Tracker V2 · FT-0314 · Presales are managed in Show Tracker and delivered through a ledger
--
-- Before: a presale exists only as a row of public.presale_reminders, written by the presale bot's Discord commands. The
-- application has no presale record, no link to a show, and members cannot add, correct or cancel one.
-- After: public.presales is the one record of a presale (entered in Show Tracker for a show, or created in Discord without one),
-- public.presale_deliveries the ledger of its announcement and its
-- reminder, public.presale_subscribers the Discord members to ping. Members use save_show_presale, cancel_show_presale and
-- list_show_presales; the bot service uses the claim, finish and bot_* functions and writes no presale table. The upcoming
-- reminders and their subscribers are copied, and every privilege on the old tables is revoked (tables and data stay).
--
-- Also here, because every ledger uses it: the one Discord server and the one configuration (private.discord_server and
-- private.discord_destinations), which replace public.presale_guild_settings.
--
-- Contract: docs/operations/BOT-SERVICE-CONTRACT.md version 4, sections 2, 3, 3A, 4 and 9.1. Nothing here calls Discord.
--
-- NOT backward compatible with the old presale bot, by design (contract 9, 11): stop it before this migration. To return to
-- it, run supabase/recovery/bot-contract-stage1-recovery.sql.
--
-- Every presale gets its deliveries; nothing is claimed until an administrator has set the server and a channel.
--
-- Why SECURITY DEFINER (DATABASE §2): every new table is deny-all, so the only access is through these functions. A member
-- function takes the member from auth.uid() (never from an argument), requires private.is_member() first and lets only the
-- presale's creator or an administrator change it; it is executable by authenticated only. A bot function is executable by
-- service_role only. Every definer function has a fixed empty search_path.

begin;

-- ====================================================================================================================
-- One server, one configuration (contract 3A). Private: written only by the administrator and bot functions.
-- ====================================================================================================================
create table private.discord_server (
  singleton  boolean primary key default true check (singleton),
  guild_id   text not null check (guild_id ~ '^[0-9]{15,25}$'),
  time_zone  text not null check (char_length(time_zone) between 1 and 64),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table private.discord_server is
  'The one authorized Discord server (FT-0314, DEC-607). No row: nothing is claimed and every bot function refuses.';

create table private.discord_destinations (
  kind          text primary key check (kind in ('shows', 'presales', 'releases', 'birthdays')),
  channel_id    text check (channel_id ~ '^[0-9]{15,25}$'),
  role_id       text check (role_id ~ '^[0-9]{15,25}$'),
  announce_from date,
  time_zone     text check (char_length(time_zone) between 1 and 64),
  updated_by    uuid references auth.users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  constraint discord_destinations_announce_from_check check (kind = 'releases' or announce_from is null),
  constraint discord_destinations_birthdays_check check (case when kind = 'birthdays' then role_id is null else time_zone is null end)
);
comment on table private.discord_destinations is
  'Where each kind of announcement goes (DEC-607). presales with no channel of its own uses the shows channel. No role: no mention. birthdays has a time zone of its own (null: the server''s) and no role.';

-- When each bot last asked for work: it shows that its delivery loop ran, not that Discord is reachable.
create table private.discord_activity (
  kind          text primary key check (kind in ('shows', 'presales', 'releases')),
  last_claim_at timestamptz not null
);

alter table private.discord_server enable row level security;
alter table private.discord_destinations enable row level security;
alter table private.discord_activity enable row level security;
revoke all on table private.discord_server, private.discord_destinations, private.discord_activity
  from public, anon, authenticated, service_role;

-- The one place a kind is resolved to a server and channel. No row: no server, or no channel, so nothing is claimed.
create function private.discord_destination(p_kind text)
returns table (guild_id text, channel_id text, role_id text, announce_from date)
language sql
stable
set search_path = ''
as $$
  select s.guild_id, coalesce(d.channel_id, f.channel_id), d.role_id, d.announce_from
    from private.discord_server s
    left join private.discord_destinations d on d.kind = p_kind
    left join private.discord_destinations f on f.kind = 'shows' and p_kind = 'presales'
    where coalesce(d.channel_id, f.channel_id) is not null;
$$;

-- Every bot function that is given a server refuses any other one, and every one while none is set.
create function private.require_discord_server(p_guild_id text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if coalesce(btrim(p_guild_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if not exists (select 1 from private.discord_server s where s.guild_id = p_guild_id) then
    raise exception 'Not the authorized server' using errcode = '42501';
  end if;
end;
$$;

create function private.record_discord_claim(p_kind text)
returns void
language sql
volatile
set search_path = ''
as $$
  insert into private.discord_activity (kind, last_claim_at) values (p_kind, now())
  on conflict (kind) do update set last_claim_at = excluded.last_claim_at;
$$;

-- ====================================================================================================================
-- Tables (contract 4.1)
-- ====================================================================================================================
create table public.presales (
  id                 uuid primary key default gen_random_uuid(),
  show_id            uuid references public.shows (id) on delete set null,
  title              text,
  presale_type       text,
  starts_at          timestamptz not null,
  time_zone          text not null,
  provider           text,
  link               text,
  shareable_code     text,
  origin             text not null default 'app',
  created_by         uuid references auth.users (id) on delete set null,
  discord_created_by text,
  cancelled_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint presales_origin_check check (origin in ('app', 'discord')),
  constraint presales_type_check check (presale_type in ('artist', 'fan_club', 'venue', 'card', 'general_sale', 'other')),
  -- The title is kept only for a presale that has no show (a migrated Discord presale, or a deleted show).
  constraint presales_title_check check ((show_id is null) = (title is not null)),
  -- What a member enters is checked here; a reminder copied from Discord keeps whatever the old bot accepted.
  constraint presales_app_fields_check check (origin <> 'app' or (
    presale_type is not null and provider is not null
    and char_length(provider) between 1 and 60 and char_length(time_zone) between 1 and 64
    and (link is null or (char_length(link) <= 500 and link ~ '^https://[^/\s@<>]+(/[^\s<>]*)?$'))
    and (shareable_code is null or shareable_code ~ '^[A-Za-z0-9_-]{2,40}$')))
);
comment on table public.presales is
  'The one record of a presale (FT-0314). No Discord destination or message field: those are on public.presale_deliveries. Members reach it only through save_show_presale, cancel_show_presale and list_show_presales.';
comment on column public.presales.shareable_code is
  'A code that is safe to show the whole group and is posted to Discord. Never a personal or single-use code (the form says so and requires a confirmation).';

-- One live presale per show, type, provider and start: a double click or a repeated entry is refused (23505).
create unique index presales_no_duplicate on public.presales (show_id, presale_type, lower(provider), starts_at)
  where cancelled_at is null and show_id is not null;
create index presales_show_idx on public.presales (show_id, starts_at);
create index presales_created_by_idx on public.presales (created_by) where created_by is not null;
create trigger presales_updated_at before update on public.presales
  for each row execute function public.update_updated_at_column();

create table public.presale_deliveries (
  id              uuid primary key default gen_random_uuid(),
  presale_id      uuid not null references public.presales (id) on delete cascade,
  kind            text not null,
  scheduled_for   timestamptz not null,
  status          text not null default 'pending',
  attempts        integer not null default 0,
  next_attempt_at timestamptz,
  claimed_at      timestamptz,
  sent_at         timestamptz,
  last_error      text,
  -- Null until a claim records the server and channel used.
  guild_id        text,
  channel_id      text,
  message_id      text,
  code            text,
  display_number  integer,
  -- Something changed while this announcement was claimed, so finishing the claim queues it once more (contract 4.7).
  requeue         boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint presale_deliveries_presale_kind_key unique (presale_id, kind),
  constraint presale_deliveries_code_key unique (code),
  constraint presale_deliveries_number_key unique (guild_id, display_number),
  constraint presale_deliveries_kind_check check (kind in ('announcement', 'reminder')),
  constraint presale_deliveries_status_check check (status in ('pending', 'claiming', 'sent', 'failed', 'uncertain', 'cancelled')),
  constraint presale_deliveries_attempts_check check (attempts >= 0),
  constraint presale_deliveries_code_check check (code is null or code ~ '^[a-f0-9]{8}$'),
  constraint presale_deliveries_reminder_fields_check check (
    (kind = 'reminder') = (code is not null) and (kind = 'reminder') = (display_number is not null))
);
comment on table public.presale_deliveries is
  'Delivery ledger of a presale: one announcement and one reminder (FT-0314). failed means confirmed not posted; uncertain means a post may have happened and is never re-posted. Changed only by the application''s functions.';
create index presale_deliveries_due_idx on public.presale_deliveries (status, scheduled_for)
  where status in ('pending', 'claiming');
create trigger presale_deliveries_updated_at before update on public.presale_deliveries
  for each row execute function public.update_updated_at_column();

create table public.presale_subscribers (
  presale_id      uuid not null references public.presales (id) on delete cascade,
  discord_user_id text not null,
  subscribed_at   timestamptz not null default now(),
  primary key (presale_id, discord_user_id)
);
comment on table public.presale_subscribers is
  'Discord members to ping on a presale reminder (FT-0314). Changed only by the bot_ subscribe functions.';

alter table public.presales enable row level security;
alter table public.presale_deliveries enable row level security;
alter table public.presale_subscribers enable row level security;
revoke all on table public.presales, public.presale_deliveries, public.presale_subscribers
  from public, anon, authenticated, service_role;

-- ====================================================================================================================
-- Helpers
-- ====================================================================================================================
-- Text that goes into a Discord message: no mention or channel syntax, one line (contract 7). Null stays null.
create function private.discord_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(translate(p_text, '<>@', '   '), '\s+', ' ', 'g'));
$$;

-- The announcement (due now) and the reminder (15 minutes before the start) of a presale that has no delivery yet.
create function private.schedule_presale_deliveries(p_presale_id uuid, p_starts_at timestamptz)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_number integer;
  v_id uuid;
begin
  insert into public.presale_deliveries (presale_id, kind, scheduled_for) values (p_presale_id, 'announcement', now());
  -- New display numbers are unique across all rows.
  perform pg_advisory_xact_lock(hashtext('public.presale_deliveries.display_number'));
  select coalesce(max(x.display_number), 0) + 1 into v_number from public.presale_deliveries x;
  for i in 1..5 loop
    insert into public.presale_deliveries (presale_id, kind, scheduled_for, code, display_number)
      values (p_presale_id, 'reminder', p_starts_at - interval '15 minutes',
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), v_number)
      on conflict (code) do nothing
      returning id into v_id;
    exit when v_id is not null;
  end loop;
  if v_id is null then
    raise exception 'Could not schedule the reminder' using errcode = '55000';
  end if;
end;
$$;

-- The billed names of a show in order, as they may go into a Discord message. Used by both announcement kinds.
create function private.show_lineup_names(p_show_artists jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce((select array_agg(left(private.discord_text(e.value ->> 'artist'), 200) order by e.ord)
                     from jsonb_array_elements(case when jsonb_typeof(p_show_artists) = 'array' then p_show_artists else '[]'::jsonb end)
                            with ordinality e(value, ord)
                    where jsonb_typeof(e.value) = 'object' and coalesce(btrim(e.value ->> 'artist'), '') <> ''), '{}'::text[]);
$$;

-- Cancels a live presale (contract 4.2): a pending reminder is cancelled; an announcement that has a message is queued to be
-- retracted, one never posted is cancelled, an uncertain post stays as it is, and a claimed one is queued again when its claim
-- finishes. A reminder already claimed or closed is not changed.
create function private.cancel_presale(p_presale_id uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  -- Reminder first, then announcement: every path locks in this order.
  perform 1 from public.presale_deliveries d where d.presale_id = p_presale_id order by d.kind desc for update;
  update public.presales set cancelled_at = now() where id = p_presale_id and cancelled_at is null;
  update public.presale_deliveries
    set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null
    where presale_id = p_presale_id and kind = 'announcement' and message_id is not null and status <> 'claiming';
  update public.presale_deliveries
    set status = 'cancelled', next_attempt_at = null
    where presale_id = p_presale_id and kind = 'announcement' and message_id is null and status in ('pending', 'failed');
  update public.presale_deliveries
    set requeue = true
    where presale_id = p_presale_id and kind = 'announcement' and status = 'claiming';
  update public.presale_deliveries
    set status = 'cancelled', next_attempt_at = null, last_error = 'cancelled in Show Tracker'
    where presale_id = p_presale_id and kind = 'reminder' and status = 'pending';
end;
$$;

-- Whatever closes a reminder, a posted announcement is queued again so that its next claim is an edit with subscriptions
-- closed (contract 4.7). One that is claimed right now is queued once more when the claim finishes. A cancelled presale is
-- left to cancel_presale, which has already queued the retraction.
create function private.finalize_presale_announcement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.presale_deliveries a
    set requeue = true
    where a.presale_id = new.presale_id and a.kind = 'announcement' and a.status = 'claiming'
      and exists (select 1 from public.presales p where p.id = a.presale_id and p.cancelled_at is null);
  update public.presale_deliveries a
    set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null
    where a.presale_id = new.presale_id and a.kind = 'announcement' and a.message_id is not null
      and a.status in ('pending', 'sent', 'failed', 'uncertain');
  return null;
end;
$$;
create trigger presale_deliveries_finalize_announcement after update of status on public.presale_deliveries
  for each row when (new.kind = 'reminder' and old.status in ('pending', 'claiming')
                     and new.status in ('sent', 'failed', 'uncertain', 'cancelled'))
  execute function private.finalize_presale_announcement();

-- A deleted show cancels its presales as a member would; each keeps the show's title.
create function private.release_presales_of_deleted_show()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_presale record;
begin
  for v_presale in select p.id, p.cancelled_at from public.presales p where p.show_id = old.id order by p.id for update loop
    if v_presale.cancelled_at is null then
      perform private.cancel_presale(v_presale.id);
    end if;
    update public.presales set title = old.title, show_id = null where id = v_presale.id;
  end loop;
  return old;
end;
$$;
create trigger shows_release_presales before delete on public.shows
  for each row execute function private.release_presales_of_deleted_show();

-- Account consolidation (MIG-064): presales the retired account added belong to the kept account. The consolidation record
-- holds only a hash of the retired account id, so the rows are matched by it.
create function private.move_consolidated_presales()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with moved as (
    update public.presales set created_by = new.canonical_user_id
      where created_by is not null and encode(sha256(convert_to(created_by::text, 'UTF8')), 'hex') = new.secondary_sha256
      returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select new.id, 'presales', 'moved', jsonb_build_object('id', m.id) from moved m;
  return null;
end;
$$;
create trigger account_consolidations_move_presales after insert on private.account_consolidations
  for each row execute function private.move_consolidated_presales();

-- ====================================================================================================================
-- Member functions (contract 4.2)
-- ====================================================================================================================
-- Adds (p_presale_id null) or corrects (its creator or an administrator) a presale. Returns the presale id. A presale keeps
-- its one announcement and one reminder for life: a schedule change moves them, it never adds another.
create function public.save_show_presale(
  p_show_id uuid, p_presale_id uuid, p_type text, p_starts_at timestamptz, p_time_zone text,
  p_provider text, p_link text, p_code text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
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
  perform 1 from public.shows s where s.id = p_show_id;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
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
    if v_row.created_by is distinct from v_user and not (select private.is_admin()) then
      raise exception 'Forbidden' using errcode = '42501';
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
$$;

create function public.cancel_show_presale(p_presale_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.presales;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.presales p where p.id = p_presale_id for update;
  if not found then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  if v_row.created_by is distinct from v_user and not (select private.is_admin()) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if v_row.cancelled_at is null then
    perform private.cancel_presale(v_row.id);
  end if;
end;
$$;

-- A show's presales with the state of their deliveries. reminder_state: scheduled, delivering, sent, failed (confirmed not
-- sent), uncertain, not_sent (cancelled without the presale being cancelled, for example late), none or cancelled.
-- announcement_state: pending, claiming, announced, update_pending, cancel_pending, cancelled (removed), failed, uncertain,
-- or null when there is no message and none is coming. Every member sees the same list.
create function public.list_show_presales(p_show_id uuid)
returns table (
  id uuid, show_id uuid, presale_type text, starts_at timestamptz, time_zone text, provider text, link text,
  shareable_code text, cancelled_at timestamptz, can_manage boolean, reminder_state text, reminder_at timestamptz,
  announcement_state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  return query
    select p.id, p.show_id, p.presale_type, p.starts_at, p.time_zone, p.provider, p.link, p.shareable_code, p.cancelled_at,
           coalesce(p.created_by = auth.uid(), false) or (select private.is_admin()),
           case when p.cancelled_at is not null then 'cancelled'
                when r.id is null then 'none'
                when r.status = 'pending' then 'scheduled'
                when r.status = 'claiming' then 'delivering'
                when r.status = 'cancelled' then 'not_sent'
                else r.status end,
           r.scheduled_for,
           case when a.id is null then null
                when a.status = 'pending' and a.message_id is null then 'pending'
                when a.status = 'pending' and p.cancelled_at is not null then 'cancel_pending'
                when a.status = 'pending' then 'update_pending'
                when a.status = 'sent' then 'announced'
                when a.status = 'cancelled' and a.message_id is null then null
                else a.status end
      from public.presales p
      left join public.presale_deliveries r on r.presale_id = p.id and r.kind = 'reminder'
      left join public.presale_deliveries a on a.presale_id = p.id and a.kind = 'announcement'
      where p.show_id = p_show_id
      order by (p.cancelled_at is not null), p.starts_at, p.created_at;
end;
$$;

-- ====================================================================================================================
-- Bot functions (contract 4.3 to 4.7), service_role only
-- ====================================================================================================================
-- Claims due work, reminders first. Before claiming, a reminder more than 10 minutes late or at or after the start is
-- cancelled as stale, and an announcement never posted whose presale can no longer be subscribed to is cancelled.
create function public.claim_presale_deliveries(p_limit integer default 1)
returns table (
  delivery_id uuid, presale_id uuid, kind text, action text, guild_id text, channel_id text, role_id text, message_id text,
  announcement_message_id text, code text, display_number integer, title text, presale_type text, provider text, link text,
  shareable_code text, starts_at timestamptz, time_zone text, venue text, city text, show_path text,
  origin text, image_url text, lineup_names text[], subscriptions_open boolean, subscriber_ids text[])
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ids uuid[];
begin
  perform private.record_discord_claim('presales');
  -- The lateness and eligibility rules apply whether or not anything can be claimed.
  update public.presale_deliveries d set status = 'cancelled', next_attempt_at = null, last_error = 'stale'
    where d.id in (
      select x.id from public.presale_deliveries x join public.presales p on p.id = x.presale_id
        where x.kind = 'reminder' and x.status = 'pending'
          and (now() > x.scheduled_for + interval '10 minutes' or now() >= p.starts_at or p.cancelled_at is not null)
        for update of x skip locked);
  update public.presale_deliveries d set status = 'cancelled', next_attempt_at = null, last_error = 'obsolete'
    where d.id in (
      select a.id from public.presale_deliveries a join public.presales p on p.id = a.presale_id
        where a.kind = 'announcement' and a.status = 'pending' and a.message_id is null
          and (p.cancelled_at is not null or p.starts_at <= now() or not exists (
            select 1 from public.presale_deliveries r
              where r.presale_id = a.presale_id and r.kind = 'reminder' and r.status in ('pending', 'claiming')))
        for update of a skip locked);

  -- Only rows of the authorized server, or of none yet, are claimed, so a row of another server is never delivered.
  with picked as (
    select d.id, t.guild_id as guild, t.channel_id as channel from public.presale_deliveries d
      cross join private.discord_destination('presales') t
      where d.status = 'pending' and d.scheduled_for <= now() and (d.next_attempt_at is null or d.next_attempt_at <= now())
        and (d.guild_id is null or d.guild_id = t.guild_id)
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
$$;

-- The outcome of a claimed delivery: sent, retry (a confirmed failure; the fifth ends failed), uncertain or cancelled. The
-- attempts and backoff rules live here only. Returns the status the row now has.
create function public.finish_presale_delivery(p_id uuid, p_outcome text, p_message_id text default null, p_error text default null)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.presale_deliveries;
  v_cancelled boolean;
  v_message text;
  v_status text;
  v_attempts integer;
  v_wait interval;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'uncertain', 'cancelled')
     or (p_message_id is not null and p_message_id !~ '^[0-9]{15,25}$') then
    raise exception 'Invalid delivery outcome' using errcode = '22023';
  end if;
  select * into v_row from public.presale_deliveries d where d.id = p_id for update;
  if not found then
    raise exception 'Delivery not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'claiming' then
    raise exception 'The delivery is not claimed' using errcode = '55000';
  end if;
  if p_outcome = 'sent' and v_row.kind = 'announcement' and v_row.message_id is null and p_message_id is null then
    raise exception 'A posted announcement needs its message id' using errcode = '22023';
  end if;
  select p.cancelled_at is not null into v_cancelled from public.presales p where p.id = v_row.presale_id;
  v_message := coalesce(v_row.message_id, case when p_outcome in ('sent', 'uncertain') then p_message_id end);
  v_attempts := v_row.attempts + case when p_outcome = 'retry' then 1 else 0 end;
  v_status := case
    when p_outcome <> 'retry' then p_outcome
    when v_cancelled and v_message is null then 'cancelled'
    when v_attempts >= 5 then 'failed'
    else 'pending' end;
  if v_row.kind = 'announcement' then
    if v_row.requeue and v_message is not null
       and (p_outcome in ('sent', 'uncertain') or (p_outcome = 'cancelled' and v_cancelled)) then
      -- What changed during the claim is delivered by one more edit, or the retraction.
      v_status := 'pending';
      v_attempts := 0;
    elsif p_outcome = 'sent' and v_cancelled then
      v_status := 'cancelled'; -- the retraction is done
    end if;
  end if;
  if v_status = 'pending' and p_outcome = 'retry' then
    v_wait := case v_row.kind
      when 'reminder' then (array[interval '30 seconds', interval '1 minute', interval '2 minutes', interval '4 minutes'])[v_attempts]
      else (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[v_attempts] end;
  end if;
  update public.presale_deliveries d
    set status = v_status,
        attempts = v_attempts,
        next_attempt_at = now() + v_wait,
        claimed_at = case when v_status = 'pending' then null else d.claimed_at end,
        sent_at = case when p_outcome = 'sent' then now() else d.sent_at end,
        message_id = v_message,
        -- A post that will be tried again goes to the server and channel configured then. A Discord reminder keeps the channel it
        -- has: a copied one must go where its subscribers asked for it.
        guild_id = case when v_status = 'pending' and v_message is null and (d.kind = 'announcement'
                            or exists (select 1 from public.presales p where p.id = d.presale_id and p.origin = 'app'))
                          then null else d.guild_id end,
        channel_id = case when v_status = 'pending' and v_message is null and (d.kind = 'announcement'
                            or exists (select 1 from public.presales p where p.id = d.presale_id and p.origin = 'app'))
                          then null else d.channel_id end,
        requeue = false,
        last_error = case when p_outcome = 'sent' then null else left(p_error, 500) end
    where d.id = p_id;
  return v_status;
end;
$$;

-- The reminder of a server's button code. P0002 when there is none.
create function private.presale_reminder_by_code(p_guild_id text, p_code text)
returns public.presale_deliveries
language plpgsql
stable
set search_path = ''
as $$
declare
  v_row public.presale_deliveries;
begin
  perform private.require_discord_server(p_guild_id);
  if coalesce(btrim(p_code), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  select * into v_row from public.presale_deliveries d
    where d.kind = 'reminder' and (d.guild_id is null or d.guild_id = p_guild_id) and d.code = lower(btrim(p_code));
  if not found then
    raise exception 'Reminder not found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- Whether a presale still takes subscriptions (contract 4.7).
create function private.presale_takes_subscriptions(p_reminder public.presale_deliveries)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_reminder.status in ('pending', 'claiming')
    and exists (select 1 from public.presales p
                  where p.id = p_reminder.presale_id and p.cancelled_at is null and p.starts_at > now());
$$;

-- A presale created by a Discord command (contract 4.6): the same record, ledger and destination as one entered in Show
-- Tracker, without a show. No show is created. The bot applies its command permission before calling.
create function public.bot_create_presale(
  p_guild_id text, p_actor_user_id text, p_description text, p_starts_at timestamptz, p_time_zone text default null,
  p_presale_code text default null)
returns table (display_number integer, code text, starts_at timestamptz, time_zone text, remind_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_description text := private.discord_text(p_description);
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
  v_id uuid;
begin
  perform private.require_discord_server(p_guild_id);
  if coalesce(btrim(p_actor_user_id), '') = '' or coalesce(v_description, '') = '' or p_starts_at is null
     or p_starts_at <= now() + interval '15 minutes' then
    raise exception 'Invalid presale' using errcode = '22023';
  end if;
  if v_zone is null then
    select s.time_zone into v_zone from private.discord_server s;
  end if;
  begin
    perform now() at time zone v_zone;
  exception when others then
    raise exception 'Invalid time zone' using errcode = '22023';
  end;
  insert into public.presales (title, starts_at, time_zone, shareable_code, origin, discord_created_by)
    values (v_description, p_starts_at, v_zone, nullif(btrim(coalesce(p_presale_code, '')), ''), 'discord', p_actor_user_id)
    returning id into v_id;
  perform private.schedule_presale_deliveries(v_id, p_starts_at);
  return query
    select d.display_number, d.code, p.starts_at, p.time_zone, d.scheduled_for
      from public.presales p join public.presale_deliveries d on d.presale_id = p.id and d.kind = 'reminder'
      where p.id = v_id;
end;
$$;

-- Sets the code of a Discord presale while its reminder is still pending (contract 4.6); an empty code removes it. A posted
-- announcement is queued for an edit; nothing new is posted.
create function public.bot_set_presale_code(
  p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean, p_presale_code text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_code text := nullif(btrim(coalesce(p_presale_code, '')), '');
  v_reminder public.presale_deliveries;
  v_row public.presales;
begin
  perform private.require_discord_server(p_guild_id);
  if p_display_number is null or coalesce(btrim(p_actor_user_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  -- Reminder first, then announcement: every path locks in this order.
  select * into v_reminder from public.presale_deliveries d
    where d.kind = 'reminder' and (d.guild_id is null or d.guild_id = p_guild_id) and d.display_number = p_display_number
    for update;
  if not found then
    raise exception 'Reminder not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.presales p where p.id = v_reminder.presale_id for update;
  if p_actor_can_manage is not true and v_row.discord_created_by is distinct from p_actor_user_id then
    raise exception 'Not allowed to change this presale' using errcode = '42501';
  end if;
  if v_row.origin <> 'discord' then
    raise exception 'This presale is edited in Show Tracker' using errcode = '55000';
  end if;
  if v_reminder.status <> 'pending' or v_row.cancelled_at is not null then
    return 'not_pending';
  end if;
  if v_code is distinct from v_row.shareable_code then
    update public.presales set shareable_code = v_code where id = v_row.id;
    -- One claimed right now is queued once more when the claim finishes.
    update public.presale_deliveries set requeue = true
      where presale_id = v_row.id and kind = 'announcement' and status = 'claiming';
    update public.presale_deliveries
      set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null
      where presale_id = v_row.id and kind = 'announcement' and message_id is not null and status in ('sent', 'failed', 'uncertain');
  end if;
  return 'updated';
end;
$$;

create function public.bot_list_presales(p_guild_id text, p_limit integer default 10)
returns table (
  display_number integer, code text, title text, presale_type text, provider text, link text, shareable_code text,
  starts_at timestamptz, time_zone text, remind_at timestamptz, subscriber_count integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_discord_server(p_guild_id);
  return query
    select d.display_number, d.code, private.discord_text(coalesce(s.title, p.title)), p.presale_type,
           private.discord_text(p.provider), p.link, private.discord_text(p.shareable_code), p.starts_at, p.time_zone,
           d.scheduled_for,
           (select count(*)::integer from public.presale_subscribers u where u.presale_id = p.id)
      from public.presale_deliveries d
      join public.presales p on p.id = d.presale_id
      left join public.shows s on s.id = p.show_id
      where d.kind = 'reminder' and d.status = 'pending' and (d.guild_id is null or d.guild_id = p_guild_id)
        and p.starts_at > now() and now() <= d.scheduled_for + interval '10 minutes'
      order by d.scheduled_for, d.display_number
      limit least(greatest(coalesce(p_limit, 10), 1), 50);
end;
$$;

create function public.bot_subscribe_presale(p_guild_id text, p_code text, p_discord_user_id text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reminder public.presale_deliveries := private.presale_reminder_by_code(p_guild_id, p_code);
begin
  if p_discord_user_id is null or p_discord_user_id !~ '^[0-9]{15,25}$' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if not private.presale_takes_subscriptions(v_reminder) then
    return 'closed';
  end if;
  insert into public.presale_subscribers (presale_id, discord_user_id) values (v_reminder.presale_id, p_discord_user_id)
    on conflict (presale_id, discord_user_id) do nothing;
  return case when found then 'subscribed' else 'already' end;
end;
$$;

create function public.bot_unsubscribe_presale(p_guild_id text, p_code text, p_discord_user_id text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reminder public.presale_deliveries := private.presale_reminder_by_code(p_guild_id, p_code);
begin
  if p_discord_user_id is null or p_discord_user_id !~ '^[0-9]{15,25}$' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if not private.presale_takes_subscriptions(v_reminder) then
    return 'closed';
  end if;
  delete from public.presale_subscribers u where u.presale_id = v_reminder.presale_id and u.discord_user_id = p_discord_user_id;
  return case when found then 'unsubscribed' else 'not_subscribed' end;
end;
$$;

create function public.bot_list_presale_subscribers(p_guild_id text, p_code text)
returns table (discord_user_id text, subscribed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_reminder public.presale_deliveries := private.presale_reminder_by_code(p_guild_id, p_code);
begin
  return query
    select u.discord_user_id, u.subscribed_at from public.presale_subscribers u
      where u.presale_id = v_reminder.presale_id
      order by u.subscribed_at, u.discord_user_id;
end;
$$;

-- Cancels a pending reminder and an announcement never posted; the presale's details are not changed. Refused (42501) unless
-- the bot's own Discord permission check passed, or the actor created the presale in Discord (contract 4.5).
create function public.bot_cancel_presale_reminder(
  p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reminder public.presale_deliveries;
begin
  perform private.require_discord_server(p_guild_id);
  if p_display_number is null or coalesce(btrim(p_actor_user_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  select * into v_reminder from public.presale_deliveries d
    where d.kind = 'reminder' and (d.guild_id is null or d.guild_id = p_guild_id) and d.display_number = p_display_number
    for update;
  if not found then
    raise exception 'Reminder not found' using errcode = 'P0002';
  end if;
  if p_actor_can_manage is not true and not exists (
       select 1 from public.presales p
         where p.id = v_reminder.presale_id and p.origin = 'discord' and p.discord_created_by = p_actor_user_id) then
    raise exception 'Not allowed to cancel this reminder' using errcode = '42501';
  end if;
  if v_reminder.status <> 'pending' then
    return 'not_pending';
  end if;
  update public.presale_deliveries set status = 'cancelled', next_attempt_at = null, last_error = 'cancelled in Discord'
    where id = v_reminder.id;
  update public.presale_deliveries set status = 'cancelled', next_attempt_at = null
    where presale_id = v_reminder.presale_id and kind = 'announcement' and message_id is null and status in ('pending', 'failed');
  return 'cancelled';
end;
$$;

revoke all on function private.discord_destination(text), private.require_discord_server(text),
  private.record_discord_claim(text), private.discord_text(text),
  private.schedule_presale_deliveries(uuid, timestamptz), private.cancel_presale(uuid), private.show_lineup_names(jsonb),
  private.finalize_presale_announcement(), private.release_presales_of_deleted_show(), private.move_consolidated_presales(),
  private.presale_reminder_by_code(text, text), private.presale_takes_subscriptions(public.presale_deliveries)
  from public, anon, authenticated, service_role;
revoke all on function public.save_show_presale(uuid, uuid, text, timestamptz, text, text, text, text),
  public.cancel_show_presale(uuid), public.list_show_presales(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.save_show_presale(uuid, uuid, text, timestamptz, text, text, text, text),
  public.cancel_show_presale(uuid), public.list_show_presales(uuid) to authenticated;
revoke all on function public.claim_presale_deliveries(integer), public.finish_presale_delivery(uuid, text, text, text),
  public.bot_list_presales(text, integer), public.bot_subscribe_presale(text, text, text),
  public.bot_unsubscribe_presale(text, text, text), public.bot_list_presale_subscribers(text, text),
  public.bot_cancel_presale_reminder(text, integer, text, boolean),
  public.bot_create_presale(text, text, text, timestamptz, text, text),
  public.bot_set_presale_code(text, integer, text, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_presale_deliveries(integer), public.finish_presale_delivery(uuid, text, text, text),
  public.bot_list_presales(text, integer), public.bot_subscribe_presale(text, text, text),
  public.bot_unsubscribe_presale(text, text, text), public.bot_list_presale_subscribers(text, text),
  public.bot_cancel_presale_reminder(text, integer, text, boolean),
  public.bot_create_presale(text, text, text, timestamptz, text, text),
  public.bot_set_presale_code(text, integer, text, boolean, text)
  to service_role;

-- ====================================================================================================================
-- Stage 1 (contract 9.1): bring over the upcoming reminders only, then close the old tables. Nothing is deleted.
-- Every other old reminder, with its subscribers and delivery history, stays where it is and is not imported, so nothing of
-- the past can be sent again. presale_guild_settings is not imported: the configuration above is set once.
-- ====================================================================================================================
lock table public.presale_reminders, public.presale_reminder_subscribers in share row exclusive mode;

insert into public.presales (id, title, starts_at, time_zone, shareable_code, origin, discord_created_by, created_at, updated_at)
  select r.id, r.description, r.event_at, r.timezone, r.presale_code, 'discord', r.created_by, r.created_at, r.created_at
    from public.presale_reminders r
    where r.status = 'pending' and r.remind_at > now();

insert into public.presale_deliveries (presale_id, kind, scheduled_for, guild_id, channel_id, code, display_number, created_at, updated_at)
  select r.id, 'reminder', r.remind_at, r.guild_id, r.channel_id, r.code, r.display_id, r.created_at, r.created_at
    from public.presale_reminders r join public.presales p on p.id = r.id;

-- An old announcement counts as posted; without a message id it is cancelled, so nothing old is posted again.
insert into public.presale_deliveries (presale_id, kind, scheduled_for, status, guild_id, channel_id, message_id, created_at, updated_at)
  select r.id, 'announcement', r.created_at, case when r.announcement_message_id is null then 'cancelled' else 'sent' end,
         r.guild_id, r.channel_id, r.announcement_message_id, r.created_at, r.created_at
    from public.presale_reminders r join public.presales p on p.id = r.id;

insert into public.presale_subscribers (presale_id, discord_user_id, subscribed_at)
  select u.reminder_id, u.user_id, u.subscribed_at
    from public.presale_reminder_subscribers u join public.presales p on p.id = u.reminder_id;

revoke all on table public.presale_reminders, public.presale_reminder_subscribers, public.presale_guild_settings
  from public, anon, authenticated, service_role;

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
