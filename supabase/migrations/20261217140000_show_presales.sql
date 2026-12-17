-- Show Tracker V2 · FT-0314 · Presale reminders are managed in Show Tracker
--
-- Before: a presale reminder exists only when someone runs the presale bot's command in Discord. The application has no
-- presale record, no link to a show, and members cannot add, correct or cancel one.
-- After: members add a presale to a show (type, start with an explicit time zone, provider, link, optional shareable code),
-- correct it or cancel it before it is delivered. Each presale owns at most one row of the existing bot table
-- public.presale_reminders, the table the deployed presale bot reads and writes (reminder 15 minutes before the start). The
-- database contract is rows, statuses and timestamps only: it assumes nothing about how a bot service is built or how it
-- finds due rows. No bot is changed or deployed by this migration.
--
-- Additive and backward compatible with the bot that is running (it reads and writes presale_reminders, subscribers and
-- guild settings directly): no existing table, column, constraint, index, trigger or privilege is changed. The application
-- writes presale_reminders only with the same columns, value shapes and status values the bot's own rows have, and only
-- ever changes a row while it is still 'pending' (the bot claims a row with a conditional update from 'pending' to
-- 'sending', so a row it has claimed is never touched here).
--
-- Contract: docs/operations/BOT-SERVICE-CONTRACT.md section 3. Additive columns on the bot's tables (all nullable, no
-- existing column, constraint, status or grant changes; service_role's table-level grant already covers them):
--   public.presale_guild_settings.channel_id       the default announcement channel (the one guild row that has one)
--   public.presale_reminders.announcement_state    NULL = not managed by the application (the bot's own flow, unchanged);
--                                                  pending, claiming, announced, update_pending, cancel_pending, cancelled, failed
--   public.presale_reminders.announcement_claimed_at
-- New objects
--   public.show_presales                  the presale as members entered it. Deny-all: nobody reads or writes it directly.
--   public.save_show_presale / cancel_show_presale / list_show_presales   the only access, for signed-in members.
--   private.* helpers and one delete trigger.
--
-- Why SECURITY DEFINER (DATABASE §2): the functions must write public.presale_reminders, which authenticated holds no
-- privilege on (it is the bot's table), and read its status. Each takes the member from auth.uid() (never from an
-- argument), requires private.is_member() first, lets only the presale's creator or an administrator change it, and has a
-- fixed empty search_path. They are executable by authenticated only.

begin;

create table public.show_presales (
  id             uuid primary key default gen_random_uuid(),
  show_id        uuid not null references public.shows (id) on delete cascade,
  presale_type   text not null,
  starts_at      timestamptz not null,
  time_zone      text not null,
  provider       text not null,
  link           text,
  shareable_code text,
  created_by     uuid references auth.users (id) on delete set null,
  reminder_id    uuid references public.presale_reminders (id) on delete set null,
  cancelled_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint show_presales_type_check check (presale_type in ('artist', 'fan_club', 'venue', 'card', 'general_sale', 'other')),
  constraint show_presales_zone_check check (char_length(time_zone) between 1 and 64),
  constraint show_presales_provider_check check (char_length(provider) between 1 and 60),
  constraint show_presales_link_check check (link is null or (char_length(link) <= 500 and link ~ '^https://[^/\s@<>]+(/[^\s<>]*)?$')),
  constraint show_presales_code_check check (shareable_code is null or shareable_code ~ '^[A-Za-z0-9_-]{2,40}$')
);
comment on table public.show_presales is
  'Presales members entered for a show (FT-0314). Reached only through save_show_presale, cancel_show_presale and list_show_presales. reminder_id is the bot''s presale_reminders row, kept for the life of the presale so a schedule change updates that row instead of adding another.';
comment on column public.show_presales.shareable_code is
  'A code that is safe to show the whole group and is posted to Discord. Never a personal or single-use code (the form says so and requires a confirmation).';

-- One live entry per show, type, provider and start: a double click or a repeated entry is refused (23505).
create unique index show_presales_no_duplicate on public.show_presales (show_id, presale_type, lower(provider), starts_at)
  where cancelled_at is null;
create unique index show_presales_reminder_key on public.show_presales (reminder_id) where reminder_id is not null;
create index show_presales_show_idx on public.show_presales (show_id, starts_at);

alter table public.show_presales enable row level security;
revoke all on table public.show_presales from public, anon, authenticated, service_role;

-- Additive columns on the bot's tables (contract 3.2).
alter table public.presale_guild_settings add column channel_id text;
alter table public.presale_guild_settings add constraint presale_guild_settings_channel_id_check
  check (channel_id is null or channel_id ~ '^[0-9]{15,25}$');
comment on column public.presale_guild_settings.channel_id is
  'The default announcement channel for presales created in Show Tracker (FT-0314). Set by the bot''s configuration command. A presale is scheduled only when exactly one guild row has a channel.';

alter table public.presale_reminders add column announcement_state text;
alter table public.presale_reminders add column announcement_claimed_at timestamptz;
alter table public.presale_reminders add constraint presale_reminders_announcement_state_check
  check (announcement_state is null or announcement_state in ('pending', 'claiming', 'announced', 'update_pending', 'cancel_pending', 'cancelled', 'failed'));
comment on column public.presale_reminders.announcement_state is
  'NULL: the row is not managed by Show Tracker and the bot''s own flow applies unchanged. Otherwise the state of the announcement message (contract 3.4); the application moves it on add, edit and cancel, the bot on claim and delivery.';
create index presale_reminders_announcement_idx on public.presale_reminders (announcement_state, created_at)
  where announcement_state in ('pending', 'update_pending', 'cancel_pending', 'claiming');

-- Text that goes into a Discord message: no mention or channel syntax, one line.
create function private.presale_discord_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(translate(coalesce(p_text, ''), '<>@', '   '), '\s+', ' ', 'g'));
$$;

create function private.presale_type_label(p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_type
    when 'artist' then 'Artist'
    when 'fan_club' then 'Fan club'
    when 'venue' then 'Venue'
    when 'card' then 'Card or sponsor'
    when 'general_sale' then 'General sale'
    else 'Other' end;
$$;

-- The reminder text (the bot's description column holds 1 to 200 characters). The link is added only when it fits.
create function private.presale_reminder_description(p_title text, p_type text, p_provider text, p_link text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_base text := left(private.presale_discord_text(p_title), 90) || ' - ' || private.presale_type_label(p_type)
    || ' presale (' || left(private.presale_discord_text(p_provider), 40) || ')';
begin
  if p_link is not null and char_length(v_base || ' ' || p_link) <= 200 then
    return v_base || ' ' || p_link;
  end if;
  return v_base;
end;
$$;

-- The announcement state after a cancellation (contract 3.4): an announcement that was never posted is simply cancelled; one
-- that was (or that failed after getting a message) is retracted by the bot (cancel_pending). NULL stays NULL.
create function private.presale_announcement_after_cancel(p_state text, p_message_id text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_state
    when 'pending' then 'cancelled'
    when 'announced' then 'cancel_pending'
    when 'update_pending' then 'cancel_pending'
    when 'failed' then case when p_message_id is null then 'cancelled' else 'cancel_pending' end
    else p_state end;
$$;

-- A presale that is removed (or whose show is deleted) must not be announced or reminded: its pending reminder is cancelled
-- the way the bot cancels one itself, and its announcement is cancelled or retracted. A reminder already claimed or sent is
-- left as it is, and so is an announcement the bot is posting right now (it finishes; the row then has no presale).
create function private.cancel_presale_reminder_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.reminder_id is not null then
    update public.presale_reminders
      set status = case when status = 'pending' then 'cancelled' else status end,
          claimed_at = case when status = 'pending' then null else claimed_at end,
          last_error = case when status = 'pending' then 'Removed from Show Tracker' else last_error end,
          announcement_state = private.presale_announcement_after_cancel(announcement_state, announcement_message_id)
      where id = old.reminder_id and (status = 'pending' or announcement_state is not null);
  end if;
  return old;
end;
$$;
create trigger show_presales_cancel_reminder before delete on public.show_presales
  for each row execute function private.cancel_presale_reminder_on_delete();

-- Adds or corrects a presale. p_presale_id null adds one; otherwise the presale is corrected (its creator or an
-- administrator). Returns the presale id. The reminder is the one row kept in presale_reminders for this presale: a
-- schedule change moves that row (subscriptions stay), it never adds a second. The announcement state follows the contract's
-- state machine: an edit of an announced presale is update_pending, of a pending one stays pending.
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
  v_title text;
  v_zone text := btrim(p_time_zone);
  v_provider text := btrim(p_provider);
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_code text := nullif(btrim(coalesce(p_code, '')), '');
  v_row public.show_presales;
  v_rem public.presale_reminders;
  v_guild text;
  v_channel text;
  v_role text;
  v_desc text;
  v_short text;
  v_changed boolean := false;
  v_n integer;
  v_tries integer := 0;
  v_new uuid;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- Row-level security does not apply in here: a caller who is not a member gets the answer for a show that is not there.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  select s.title into v_title from public.shows s where s.id = p_show_id;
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

  -- Where the reminder goes: the one guild row that has a channel. None, or several, means no reminder is scheduled.
  select count(*) into v_n from public.presale_guild_settings g where g.channel_id is not null;
  if v_n = 1 then
    select g.guild_id, g.channel_id, g.role_id into v_guild, v_channel, v_role
      from public.presale_guild_settings g where g.channel_id is not null;
  end if;
  v_desc := private.presale_reminder_description(v_title, p_type, v_provider, v_link);

  if p_presale_id is null then
    -- The reminder goes out 15 minutes before the start, and the bot refuses one that is more than 10 minutes late.
    if p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    insert into public.show_presales (show_id, presale_type, starts_at, time_zone, provider, link, shareable_code, created_by)
      values (p_show_id, p_type, p_starts_at, v_zone, v_provider, v_link, v_code, v_user)
      returning * into v_row;
  else
    select * into v_row from public.show_presales where id = p_presale_id and show_id = p_show_id for update;
    if not found then
      raise exception 'Presale not found' using errcode = 'P0002';
    end if;
    if v_row.created_by is distinct from v_user and not (select private.is_admin()) then
      raise exception 'Forbidden' using errcode = '42501';
    end if;
    -- A cancelled or started presale is history. A reminder that is no longer pending (claimed, sent, failed or cancelled
    -- by the bot) is final: the bot never resends one, so correcting the presale would not change what was delivered. An
    -- announcement being posted or removed cannot be edited either.
    if v_row.cancelled_at is not null or v_row.starts_at <= now() then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
    if v_row.reminder_id is not null then
      select * into v_rem from public.presale_reminders where id = v_row.reminder_id for update;
      if found and (v_rem.status <> 'pending' or v_rem.announcement_state in ('claiming', 'cancel_pending', 'cancelled')) then
        raise exception 'presale_locked' using errcode = '55000';
      end if;
    end if;
    v_changed := p_starts_at is distinct from v_row.starts_at;
    if v_changed and p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    update public.show_presales
      set presale_type = p_type, starts_at = p_starts_at, time_zone = v_zone, provider = v_provider, link = v_link,
          shareable_code = v_code, updated_at = now()
      where id = v_row.id
      returning * into v_row;
  end if;

  if v_rem.id is not null then
    -- The existing pending row moves with the presale; its id, display id, code and subscribers stay. A schedule change
    -- also clears the retry state, so the reminder is delivered at the new time and not by an old backoff.
    update public.presale_reminders
      set description = v_desc, event_at = p_starts_at, remind_at = p_starts_at - interval '15 minutes', timezone = v_zone,
          presale_code = v_code,
          attempts = case when v_changed then 0 else attempts end,
          next_attempt_at = case when v_changed then null else next_attempt_at end,
          last_error = case when v_changed then null else last_error end,
          announcement_state = case announcement_state
            when 'announced' then 'update_pending'
            when 'failed' then case when announcement_message_id is null then 'pending' else 'update_pending' end
            else announcement_state end
      where id = v_rem.id and status = 'pending'
        and (announcement_state is null or announcement_state not in ('claiming', 'cancel_pending', 'cancelled'));
    get diagnostics v_n = row_count;
    if v_n = 0 then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
  elsif v_guild is not null and p_starts_at >= now() + interval '20 minutes' then
    loop
      v_tries := v_tries + 1;
      v_short := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
      insert into public.presale_reminders
        (code, guild_id, channel_id, created_by, description, remind_at, timezone, role_id, event_at, presale_code, announcement_state)
        values (v_short, v_guild, v_channel, 'show-tracker', v_desc,
                p_starts_at - interval '15 minutes', v_zone, v_role, p_starts_at, v_code, 'pending')
        on conflict (code) do nothing
        returning id into v_new;
      exit when v_new is not null or v_tries >= 5;
    end loop;
    if v_new is null then
      raise exception 'Could not schedule the reminder' using errcode = '55000';
    end if;
    update public.show_presales set reminder_id = v_new where id = v_row.id;
  end if;

  return v_row.id;
end;
$$;

-- Cancels a presale. A reminder that is still pending is cancelled with it, and its announcement is cancelled or retracted;
-- a reminder being delivered, or an announcement being posted, cannot be stopped.
create function public.cancel_show_presale(p_presale_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.show_presales;
  v_rem public.presale_reminders;
  v_n integer;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.show_presales where id = p_presale_id for update;
  if not found then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  if v_row.created_by is distinct from v_user and not (select private.is_admin()) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if v_row.cancelled_at is not null then
    return;
  end if;
  if v_row.reminder_id is not null then
    select * into v_rem from public.presale_reminders where id = v_row.reminder_id for update;
    if found then
      if v_rem.status = 'sending' or v_rem.announcement_state = 'claiming' then
        raise exception 'presale_locked' using errcode = '55000';
      end if;
      update public.presale_reminders
        set status = case when status = 'pending' then 'cancelled' else status end,
            claimed_at = case when status = 'pending' then null else claimed_at end,
            last_error = case when status = 'pending' then 'Cancelled in Show Tracker' else last_error end,
            announcement_state = private.presale_announcement_after_cancel(announcement_state, announcement_message_id)
        where id = v_rem.id and status <> 'sending' and announcement_state is distinct from 'claiming';
      get diagnostics v_n = row_count;
      if v_n = 0 then
        raise exception 'presale_locked' using errcode = '55000';
      end if;
    end if;
  end if;
  update public.show_presales set cancelled_at = now(), updated_at = now() where id = v_row.id;
end;
$$;

-- A show's presales with the state of their reminders. reminder_state: scheduled, delivering, sent, failed (delivery
-- uncertain, never resent), not_sent (the bot cancelled it, for example because it was late), none (no reminder was
-- scheduled) or cancelled. announcement_state is the row's own state (null when there is no managed row). Every member sees
-- the same list; can_manage is true for the creator and for administrators.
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
           (p.created_by is not distinct from auth.uid()) or (select private.is_admin()),
           case when p.cancelled_at is not null then 'cancelled'
                when r.id is null then 'none'
                when r.status = 'pending' then 'scheduled'
                when r.status = 'sending' then 'delivering'
                when r.status = 'sent' then 'sent'
                when r.status = 'failed' then 'failed'
                else 'not_sent' end,
           r.remind_at,
           r.announcement_state
      from public.show_presales p
      left join public.presale_reminders r on r.id = p.reminder_id
      where p.show_id = p_show_id
      order by (p.cancelled_at is not null), p.starts_at, p.created_at;
end;
$$;

revoke all on function private.presale_discord_text(text), private.presale_type_label(text),
  private.presale_reminder_description(text, text, text, text), private.presale_announcement_after_cancel(text, text),
  private.cancel_presale_reminder_on_delete()
  from public, anon, authenticated, service_role;
revoke all on function public.save_show_presale(uuid, uuid, text, timestamptz, text, text, text, text),
  public.cancel_show_presale(uuid), public.list_show_presales(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.save_show_presale(uuid, uuid, text, timestamptz, text, text, text, text),
  public.cancel_show_presale(uuid), public.list_show_presales(uuid) to authenticated;

commit;
