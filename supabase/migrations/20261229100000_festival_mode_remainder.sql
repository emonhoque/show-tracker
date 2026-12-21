-- Show Tracker V2 · V2.2 WS-F · FT-0174 · Festival Mode remainder (MIG-091)
--
-- STATUS: LOCAL. NOT PUSHED, NOT APPLIED to any hosted database. Pinned in the commit that is applied to hosted development. Roll forward only.
--
-- Owner decision D-06 (DEC-733): festival information, branding, a member-chosen stage-change reminder lead, and the producer's read.
-- Importer, GPS, chat and heatmaps stay excluded. Additive: new objects and one new column with a default; nothing existing changes.
--
-- 1. public.festival_info_items   administrator-written reference entries of one festival group: maps (links), transport, facilities,
--                                 policies, announcements. Plain text and https links only; members read, administrators write.
-- 2. public.festival_branding     optional accent colour and banner link of one festival group, used only inside Festival Mode.
-- 3. notification_settings.festival_lead_minutes   how long before a set on another stage a member is reminded (default 15).
-- 4. public.save_my_notification_settings        carries the new choice (copy of the latest body, one more column).
-- 5. public.notification_festival_candidates      service-role read for the stage-change reminder consumer.

begin;

-- 1. Festival information ------------------------------------------------------------------------------------------------

create table public.festival_info_items (
  id         uuid primary key default gen_random_uuid(),
  series_id  uuid not null references public.show_series (id) on delete cascade,
  kind       text not null,
  title      text not null,
  body       text,
  url        text,
  sort_order integer not null default 0,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint festival_info_items_kind_check check (kind in ('map', 'transport', 'facility', 'policy', 'announcement')),
  constraint festival_info_items_title_length check (title = btrim(title) and char_length(title) between 1 and 120),
  constraint festival_info_items_body_length check (body is null or (body = btrim(body) and char_length(body) between 1 and 2000)),
  constraint festival_info_items_url_format check (url is null or (char_length(url) <= 500 and url ~ '^https://[^[:space:]]+$')),
  constraint festival_info_items_sort_range check (sort_order between 0 and 9999)
);
create index festival_info_items_series on public.festival_info_items (series_id, kind, sort_order, created_at);
comment on table public.festival_info_items is
  'Reference information an administrator keeps for one festival group (Festival Mode, FT-0174): maps as links, transport, facilities, policies and announcements. Not a chat; plain text and https links only. Members read it.';

create trigger update_festival_info_items_updated_at before update on public.festival_info_items
  for each row execute function public.update_updated_at_column();

alter table public.festival_info_items enable row level security;
revoke all on table public.festival_info_items from public, anon, authenticated, service_role;
grant select, delete on table public.festival_info_items to authenticated;
grant insert (series_id, kind, title, body, url, sort_order),
      update (kind, title, body, url, sort_order)
  on table public.festival_info_items to authenticated;

create policy festival_info_items_select_members on public.festival_info_items
  for select to authenticated using ((select private.is_member()));
create policy festival_info_items_insert_admins on public.festival_info_items
  for insert to authenticated with check ((select private.is_member()) and (select private.is_admin()));
create policy festival_info_items_update_admins on public.festival_info_items
  for update to authenticated
  using ((select private.is_member()) and (select private.is_admin()))
  with check ((select private.is_member()) and (select private.is_admin()));
create policy festival_info_items_delete_admins on public.festival_info_items
  for delete to authenticated using ((select private.is_member()) and (select private.is_admin()));

-- 2. Festival branding ---------------------------------------------------------------------------------------------------

create table public.festival_branding (
  series_id  uuid primary key references public.show_series (id) on delete cascade,
  accent     text,
  banner_url text,
  updated_at timestamp with time zone not null default now(),
  constraint festival_branding_accent_format check (accent is null or accent ~ '^#[0-9a-fA-F]{6}$'),
  constraint festival_branding_banner_format check (banner_url is null or (char_length(banner_url) <= 500 and banner_url ~ '^https://[^[:space:]]+$'))
);
comment on table public.festival_branding is
  'Optional look of one festival group inside Festival Mode only (FT-0174): an accent colour and a banner image link. No row: the member''s own theme.';

create trigger update_festival_branding_updated_at before update on public.festival_branding
  for each row execute function public.update_updated_at_column();

alter table public.festival_branding enable row level security;
revoke all on table public.festival_branding from public, anon, authenticated, service_role;
grant select, delete on table public.festival_branding to authenticated;
grant insert (series_id, accent, banner_url), update (accent, banner_url) on table public.festival_branding to authenticated;

create policy festival_branding_select_members on public.festival_branding
  for select to authenticated using ((select private.is_member()));
create policy festival_branding_insert_admins on public.festival_branding
  for insert to authenticated with check ((select private.is_member()) and (select private.is_admin()));
create policy festival_branding_update_admins on public.festival_branding
  for update to authenticated
  using ((select private.is_member()) and (select private.is_admin()))
  with check ((select private.is_member()) and (select private.is_admin()));
create policy festival_branding_delete_admins on public.festival_branding
  for delete to authenticated using ((select private.is_member()) and (select private.is_admin()));

-- 3. The member's stage-change lead --------------------------------------------------------------------------------------

alter table public.notification_settings
  add column festival_lead_minutes integer not null default 15,
  add constraint notification_settings_festival_lead check (festival_lead_minutes between 5 and 60);
comment on column public.notification_settings.festival_lead_minutes is
  'Minutes before a planned set on a different stage than the previous planned set that the member is reminded (Festival Mode, FT-0174). Default 15.';
grant insert (festival_lead_minutes), update (festival_lead_minutes) on table public.notification_settings to authenticated;

-- The member's own save carries the new choice. Copy of the latest body (MIG-029 baseline) with one more column; an absent value keeps
-- the stored one, so clients that do not send it are unaffected. Grants are kept by create or replace.
create or replace function public.save_my_notification_settings(p_categories jsonb, p_settings jsonb)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_item jsonb;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change notification choices.';
  end if;
  if p_categories is not null then
    if jsonb_typeof(p_categories) <> 'array' or jsonb_array_length(p_categories) > 20 then
      raise exception using errcode = '22023', hint = 'notifications', message = 'The category choices must be a short list.';
    end if;
    for v_item in select e.value from jsonb_array_elements(p_categories) as e(value) loop
      insert into public.notification_preferences (user_id, category, in_app, push)
      values (v_user, v_item ->> 'category', (v_item ->> 'in_app')::boolean, (v_item ->> 'push')::boolean)
      on conflict (user_id, category) do update set in_app = excluded.in_app, push = excluded.push;
    end loop;
  end if;
  if p_settings is not null then
    if jsonb_typeof(p_settings) <> 'object' then
      raise exception using errcode = '22023', hint = 'notifications', message = 'The settings must be an object.';
    end if;
    insert into public.notification_settings (user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes)
    values (v_user, (p_settings ->> 'quiet_enabled')::boolean, (p_settings ->> 'quiet_start')::time, (p_settings ->> 'quiet_end')::time,
            p_settings ->> 'timezone', p_settings ->> 'reminder_lead', (p_settings ->> 'lock_screen_details')::boolean,
            coalesce((p_settings ->> 'festival_lead_minutes')::integer, 15))
    on conflict (user_id) do update
      set quiet_enabled = excluded.quiet_enabled, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
          timezone = excluded.timezone, reminder_lead = excluded.reminder_lead, lock_screen_details = excluded.lock_screen_details,
          festival_lead_minutes = coalesce((p_settings ->> 'festival_lead_minutes')::integer, public.notification_settings.festival_lead_minutes);
  end if;
end;
$$;

-- 5. The producer's read -------------------------------------------------------------------------------------------------

-- Planned sets that start inside the window, on a different stage than the member's previous planned set the same day. A set with
-- no stage, or no earlier planned set within 12 hours, needs no reminder. Shows in the recycling bin and accounts that are not
-- active are left out (the rule for every service-role show read).
create function public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
returns table (user_id uuid, item_id uuid, show_id uuid, label text, stage text, starts_at timestamp with time zone, prev_stage text, prev_label text)
language sql
stable
security definer
set search_path = ''
as $$
  with picks as (
    select p.user_id, i.id as item_id, i.show_id, i.label, i.stage, i.starts_at,
           lag(i.stage) over w as prev_stage, lag(i.label) over w as prev_label, lag(i.starts_at) over w as prev_start
      from public.companion_set_picks p
      join public.show_schedule_items i on i.id = p.item_id and i.kind = 'set'
      join public.shows s on s.id = i.show_id and s.recycled_at is null
     where p_to - p_from <= interval '48 hours'
       and i.starts_at >= p_from - interval '12 hours' and i.starts_at < p_to
    window w as (partition by p.user_id order by i.starts_at, i.id)
  )
  select k.user_id, k.item_id, k.show_id, k.label, k.stage, k.starts_at, k.prev_stage, k.prev_label
    from picks k
   where k.starts_at >= p_from
     and k.stage is not null and k.prev_stage is not null and k.prev_stage <> k.stage
     and k.prev_start > k.starts_at - interval '12 hours'
     and private.account_is_active(k.user_id)
   order by k.starts_at, k.user_id
   limit 5000;
$$;
comment on function public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone) is
  'Planned sets that start in a window of at most 48 hours on a different stage than the member''s previous planned set, for the service-role stage-change reminder step (FT-0174). Excludes recycled shows and inactive accounts. SECURITY DEFINER; service role only.';
revoke all on function public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
  from public, anon, authenticated, service_role;
grant execute on function public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone) to service_role;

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
