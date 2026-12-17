-- Show Tracker V2 · unified notification engine, Notification Center and Web Push (FT-0226, FT-0227), shared background
-- job ledger (FT-0295)
--
-- Before: the only in-app notification is the achievement unlock toast (claim_badge_notifications), delivered once and not
-- kept; reminders and show posts belong to the Discord bots. A member has nowhere to read what they missed, control what
-- they are told, or receive anything outside the application.
-- After, six tables and a handful of service-role functions, each with one job:
--
-- 1. public.notifications: the history. One row is one notification for one member: what it says, where it leads, why they
--    got it, and its read and dismissed state. A unique (member, dedup key) makes producing the same event twice a no-op.
--    Rows with in_app = false are silent records kept only so a push can be planned and deduplicated; members never see them.
--    visible_at lets a producer schedule a reminder: it does not exist for the member before then. Cancelled rows vanish.
-- 2. public.notification_preferences: a member's explicit in-app and push choice per category. No row means the category's
--    default, which lives in the application's registry (lib/notifications/categories.ts), not here.
-- 3. public.notification_settings: a member's quiet hours, time zone, show-reminder timing and lock-screen detail choice.
-- 4. public.push_subscriptions: one row per browser or installed web app a member enabled push on. The endpoint and keys are
--    delivery credentials: no API role can read them (a SHA-256 digest of the endpoint lets the client recognise its own
--    device). Registration goes through register_push_subscription, which also moves a device from the previous member on a
--    shared device.
-- 5. public.notification_deliveries: the delivery history of the push channel, one row per notification and device: when
--    it is due (quiet hours move it), its attempts and outcome code. Never any content. The row is leased while a worker
--    sends it, retried with back-off, and left as the record of what happened.
-- 6. public.job_runs: the run ledger shared by scheduled jobs (FT-0295): one running run per job (a lease), outcome, duration
--    and a small counts-only summary.
--
-- private.notification_events is a transactional outbox: the shows trigger writes one row when an upcoming show's start,
-- venue or city changes, in the same transaction as the edit, and the scheduled job turns it into notifications later.
-- The editor therefore needs no elevated privilege, and a rolled-back edit notifies no one.
--
-- Privileges (DATABASE §2, DEC-081): every object is revoked from PUBLIC and the API roles before its minimal grant; RLS is
-- on with policies gated on private.is_member(). Members read and change only their own rows. The job functions are granted
-- to service_role only and are SECURITY INVOKER (the table grants and RLS decide) except where a private table or a private
-- helper is involved. The SECURITY DEFINER functions, each with a fixed empty search_path and each justified at its definition:
-- the shows trigger function (it only inserts an outbox row), register_push_subscription (it checks membership inside and writes
-- only the caller's own row), the three outbox and retention functions (the outbox is a private table no role can touch), and
-- the three active-member readers (private.account_is_active is granted to no API role; they read and return members only), and
-- claim_notification_deliveries (it cancels what is still pending for a frozen or consolidated account, which needs that same
-- private helper; it takes only two bounded integers and returns what the sender needs for the deliveries it leased).
--
-- Compatibility: new objects, plus one AFTER UPDATE trigger on public.shows that only inserts into the outbox and one added
-- block in private.consolidate_accounts (section 8). The application in production reads none of them and the Discord bot's
-- dependency on shows and rsvps is untouched.

-- One transaction: a failure leaves nothing applied.
begin;

-- 1. History -------------------------------------------------------------------------------------------------------------

create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  category     text not null,
  kind         text not null,
  title        text not null,
  body         text,
  url          text not null default '/notifications',
  reason       text not null,
  topic        text,
  dedup_key    text not null,
  in_app       boolean not null default true,
  urgent       boolean not null default false,
  visible_at   timestamp with time zone not null default now(),
  planned_at   timestamp with time zone,
  read_at      timestamp with time zone,
  dismissed_at timestamp with time zone,
  cancelled_at timestamp with time zone,
  created_at   timestamp with time zone not null default now(),
  constraint notifications_user_dedup_key unique (user_id, dedup_key),
  constraint notifications_category_format check (category ~ '^[a-z][a-z_]{0,39}$'),
  constraint notifications_kind_format check (kind ~ '^[a-z][a-z_]{0,29}(\.[a-z][a-z_]{0,29}){0,2}$'),
  constraint notifications_title_length check (title = btrim(title) and char_length(title) between 1 and 120),
  constraint notifications_body_length check (body is null or (body = btrim(body) and char_length(body) between 1 and 300)),
  constraint notifications_reason_length check (reason = btrim(reason) and char_length(reason) between 1 and 200),
  constraint notifications_topic_length check (topic is null or char_length(topic) between 1 and 120),
  constraint notifications_dedup_key_length check (char_length(dedup_key) between 1 and 200),
  -- A deep link is a path inside the application, never an address elsewhere: it starts with one slash, not two, and holds
  -- no whitespace or backslash.
  constraint notifications_url_internal check (
    char_length(url) between 1 and 300 and left(url, 1) = '/' and substr(url, 2, 1) <> '/'
    and url !~ '[[:space:]]' and position(chr(92) in url) = 0
  )
);
create index notifications_member_feed on public.notifications (user_id, visible_at desc)
  where in_app and cancelled_at is null;
create index notifications_member_unread on public.notifications (user_id)
  where in_app and cancelled_at is null and read_at is null and dismissed_at is null;
create index notifications_unplanned on public.notifications (visible_at) where planned_at is null and cancelled_at is null;
create index notifications_topic on public.notifications (user_id, topic) where topic is not null;
create index notifications_created on public.notifications (created_at); -- retention's 90-day delete
comment on table public.notifications is
  'Notification history (FT-0226, FT-0227): one row per member and event. dedup_key makes a repeated event a no-op. in_app = false is a silent record kept only to plan and deduplicate a push. visible_at schedules a reminder; cancelled_at withdraws one. Members read and mark their own; producers insert through the notification engine.';
comment on column public.notifications.reason is
  'Why the member received it, shown on the notification (for example "You are going to this show").';
comment on column public.notifications.topic is
  'The subject the notification is about (for example show:<uuid>), so obsolete reminders for it can be cancelled together.';
comment on column public.notifications.urgent is
  'A time-critical notification: its push ignores quiet hours.';

alter table public.notifications enable row level security;
revoke all on table public.notifications from public, anon, authenticated, service_role;
grant select, delete on table public.notifications to authenticated;
grant update (read_at, dismissed_at) on table public.notifications to authenticated;
-- A member may record only their own achievement unlocks themselves (the existing unlock toast, kept once across devices);
-- every other producer is the notification engine, which holds service_role.
grant insert (user_id, category, kind, title, body, url, reason, topic, dedup_key, in_app) on table public.notifications to authenticated;
grant select, insert, update, delete on table public.notifications to service_role;

create policy notifications_select_own on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()) and in_app and cancelled_at is null and visible_at <= now());
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()) and in_app and cancelled_at is null and visible_at <= now())
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy notifications_delete_own on public.notifications
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy notifications_insert_own_achievement on public.notifications
  for insert to authenticated
  with check (
    user_id = (select auth.uid()) and (select private.is_member())
    and category = 'achievements' and kind = 'achievement.unlocked'
  );

-- 2. Preferences and settings --------------------------------------------------------------------------------------------

create table public.notification_preferences (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  category   text not null,
  in_app     boolean not null,
  push       boolean not null,
  updated_at timestamp with time zone not null default now(),
  constraint notification_preferences_pkey primary key (user_id, category),
  constraint notification_preferences_category_format check (category ~ '^[a-z][a-z_]{0,39}$')
);
comment on table public.notification_preferences is
  'A member''s explicit in-app and push choice for one notification category; the two are independent. No row: the category''s default from the application registry.';
create trigger update_notification_preferences_updated_at before update on public.notification_preferences
  for each row execute function public.update_updated_at_column();

alter table public.notification_preferences enable row level security;
revoke all on table public.notification_preferences from public, anon, authenticated, service_role;
grant select, delete on table public.notification_preferences to authenticated;
grant insert (user_id, category, in_app, push), update (in_app, push) on table public.notification_preferences to authenticated;
grant select on table public.notification_preferences to service_role;

create policy notification_preferences_select_own on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy notification_preferences_insert_own on public.notification_preferences
  for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy notification_preferences_update_own on public.notification_preferences
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy notification_preferences_delete_own on public.notification_preferences
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

create table public.notification_settings (
  user_id             uuid primary key references public.profiles (id) on delete cascade,
  quiet_enabled       boolean not null default true,
  quiet_start         time without time zone not null default '22:00',
  quiet_end           time without time zone not null default '08:00',
  timezone            text not null default 'America/New_York',
  reminder_lead       text not null default 'evening_before',
  lock_screen_details boolean not null default true,
  updated_at          timestamp with time zone not null default now(),
  constraint notification_settings_quiet_span check (quiet_start <> quiet_end),
  -- An IANA zone name as the browser reports it (the application checks it against the runtime's own zone database).
  constraint notification_settings_timezone_format check (
    char_length(timezone) between 1 and 64 and timezone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$'
  ),
  constraint notification_settings_reminder_lead check (reminder_lead in ('off', 'evening_before', 'morning_of'))
);
comment on table public.notification_settings is
  'A member''s notification timing and privacy choices: quiet hours (they hold pushes, never the in-app history), the time zone those and reminders use, when a show reminder arrives, and whether a push may name the show on the lock screen. No row: the defaults above.';
create trigger update_notification_settings_updated_at before update on public.notification_settings
  for each row execute function public.update_updated_at_column();

alter table public.notification_settings enable row level security;
revoke all on table public.notification_settings from public, anon, authenticated, service_role;
grant select, delete on table public.notification_settings to authenticated;
grant insert (user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details),
      update (quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details)
  on table public.notification_settings to authenticated;
grant select on table public.notification_settings to service_role;

create policy notification_settings_select_own on public.notification_settings
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy notification_settings_insert_own on public.notification_settings
  for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy notification_settings_update_own on public.notification_settings
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy notification_settings_delete_own on public.notification_settings
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

-- 3. Push devices --------------------------------------------------------------------------------------------------------

create table public.push_subscriptions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  endpoint         text not null,
  p256dh           text not null,
  auth             text not null,
  label            text,
  endpoint_digest  text not null,
  created_at       timestamp with time zone not null default now(),
  last_success_at  timestamp with time zone,
  last_failure_at  timestamp with time zone,
  failure_count    integer not null default 0,
  constraint push_subscriptions_endpoint_key unique (endpoint),
  constraint push_subscriptions_endpoint_https check (endpoint ~ '^https://[^[:space:]]+$' and char_length(endpoint) <= 2048),
  constraint push_subscriptions_keys_format check (
    p256dh ~ '^[A-Za-z0-9_-]{60,100}$' and auth ~ '^[A-Za-z0-9_-]{16,50}$'
  ),
  constraint push_subscriptions_label_length check (label is null or (label = btrim(label) and char_length(label) between 1 and 80)),
  constraint push_subscriptions_digest_format check (endpoint_digest ~ '^[0-9a-f]{64}$'),
  constraint push_subscriptions_failures check (failure_count >= 0)
);
create index push_subscriptions_user on public.push_subscriptions (user_id);
comment on table public.push_subscriptions is
  'Web Push devices (FT-0227). endpoint, p256dh and auth are delivery credentials: no API role reads them; endpoint_digest lets a browser recognise its own row. Written only by register_push_subscription; a member removes their own rows.';

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from public, anon, authenticated, service_role;
grant select (id, user_id, label, endpoint_digest, created_at, last_success_at), delete on table public.push_subscriptions to authenticated;
grant select, update, delete on table public.push_subscriptions to service_role;

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

-- A member enables push on this device. If another account on the same browser held the endpoint, it moves to the signed-in
-- member (the previous member stops receiving here, which is the shared-device protection). At most 10 devices a member.
-- SECURITY DEFINER because moving the endpoint changes a row the caller does not own; it takes the member from auth.uid()
-- only, requires membership, and fixes search_path.
create function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
  v_id uuid;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can turn on notifications.';
  end if;
  if v_label is not null and char_length(v_label) > 80 then
    v_label := left(v_label, 80);
  end if;
  -- Serializes concurrent registrations of one member so the device limit holds.
  perform pg_advisory_xact_lock(hashtextextended('push_subscriptions:' || v_user::text, 0));
  delete from public.push_subscriptions s where s.endpoint = p_endpoint and s.user_id <> v_user;
  select s.id into v_id from public.push_subscriptions s where s.endpoint = p_endpoint and s.user_id = v_user;
  if v_id is null and (select count(*) from public.push_subscriptions s where s.user_id = v_user) >= 10 then
    raise exception using errcode = '22023', hint = 'notifications', message = 'You can turn notifications on for up to 10 devices. Remove one first.';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, endpoint_digest, p256dh, auth, label)
  values (v_user, p_endpoint, encode(sha256(convert_to(p_endpoint, 'UTF8')), 'hex'), p_p256dh, p_auth, v_label)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, label = coalesce(excluded.label, public.push_subscriptions.label),
        failure_count = 0, last_failure_at = null
  returning id into v_id;
  return v_id;
end;
$$;
comment on function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text) is
  'A member turns on Web Push on this device. Moves the endpoint from any other account on the same browser. SECURITY DEFINER: takes the member from auth.uid() only and writes only that member''s row. Returns the device id.';

-- 4. Delivery history ----------------------------------------------------------------------------------------------------

create table public.notification_deliveries (
  id              uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  subscription_id uuid references public.push_subscriptions (id) on delete set null,
  channel         text not null default 'push',
  status          text not null default 'pending',
  attempts        smallint not null default 0,
  scheduled_for   timestamp with time zone not null,
  leased_until    timestamp with time zone,
  sent_at         timestamp with time zone,
  error_code      text,
  created_at      timestamp with time zone not null default now(),
  constraint notification_deliveries_channel check (channel in ('push')),
  constraint notification_deliveries_status check (status in ('pending', 'sending', 'sent', 'failed', 'expired', 'cancelled')),
  constraint notification_deliveries_error_code check (error_code is null or error_code ~ '^[a-z0-9_]{1,40}$'),
  constraint notification_deliveries_attempts check (attempts >= 0),
  constraint notification_deliveries_once unique (notification_id, subscription_id)
);
create index notification_deliveries_due on public.notification_deliveries (scheduled_for)
  where status in ('pending', 'sending');
create index notification_deliveries_member on public.notification_deliveries (user_id, created_at desc);
create index notification_deliveries_recent on public.notification_deliveries (created_at desc);
comment on table public.notification_deliveries is
  'Delivery history of the push channel (FT-0226): one row per notification and device, when it is due, its attempts and outcome code. Never any content. The in-app channel is the notification row itself.';

alter table public.notification_deliveries enable row level security;
revoke all on table public.notification_deliveries from public, anon, authenticated, service_role;
grant select (id, user_id, channel, status, attempts, scheduled_for, sent_at, error_code, created_at) on table public.notification_deliveries to authenticated;
grant select, insert, update, delete on table public.notification_deliveries to service_role;

create policy notification_deliveries_select_own on public.notification_deliveries
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy notification_deliveries_select_admins on public.notification_deliveries
  for select to authenticated using ((select private.is_member()) and (select private.is_admin()));

-- 5. Job ledger ----------------------------------------------------------------------------------------------------------

create table public.job_runs (
  id          uuid primary key default gen_random_uuid(),
  job         text not null,
  status      text not null default 'running',
  started_at  timestamp with time zone not null default now(),
  lease_until timestamp with time zone not null,
  finished_at timestamp with time zone,
  summary     jsonb not null default '{}'::jsonb,
  error_code  text,
  constraint job_runs_job_format check (job ~ '^[a-z][a-z0-9_-]{0,39}$'),
  constraint job_runs_status check (status in ('running', 'succeeded', 'failed', 'skipped')),
  constraint job_runs_summary_object check (jsonb_typeof(summary) = 'object' and pg_column_size(summary) <= 4000),
  constraint job_runs_error_code check (error_code is null or error_code ~ '^[a-z0-9_]{1,40}$')
);
create index job_runs_job_started on public.job_runs (job, started_at desc);
create unique index job_runs_one_running on public.job_runs (job) where status = 'running';
comment on table public.job_runs is
  'Shared run ledger of scheduled jobs (FT-0295): at most one running run per job (the lease), its outcome, duration and a small counts-only summary. Never member content.';

alter table public.job_runs enable row level security;
revoke all on table public.job_runs from public, anon, authenticated, service_role;
grant select on table public.job_runs to authenticated;
grant select, insert, update, delete on table public.job_runs to service_role;
create policy job_runs_select_admins on public.job_runs
  for select to authenticated using ((select private.is_member()) and (select private.is_admin()));

-- Starts a run of one job, or returns null when a run of it holds a live lease. A run whose lease has passed is closed as
-- failed (lease_expired) first, so a crashed run never blocks the job.
create function public.start_job_run(p_job text, p_lease_seconds integer default 120)
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_job is null or p_job !~ '^[a-z][a-z0-9_-]{0,39}$' then
    raise exception using errcode = '22023', message = 'A job name is lower case letters, digits, hyphens and underscores.';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 10 and 900 then
    raise exception using errcode = '22023', message = 'A lease is 10 to 900 seconds.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('job_run:' || p_job, 0));
  update public.job_runs r
     set status = 'failed', finished_at = now(), error_code = 'lease_expired'
   where r.job = p_job and r.status = 'running' and r.lease_until < now();
  if exists (select 1 from public.job_runs r where r.job = p_job and r.status = 'running') then
    return null;
  end if;
  insert into public.job_runs (job, lease_until) values (p_job, now() + make_interval(secs => p_lease_seconds))
  returning id into v_id;
  return v_id;
end;
$$;
comment on function public.start_job_run(p_job text, p_lease_seconds integer) is
  'Opens a run of a scheduled job unless a run holds a live lease (then null). Service role only.';

create function public.finish_job_run(p_id uuid, p_status text, p_summary jsonb default '{}'::jsonb, p_error text default null)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('succeeded', 'failed', 'skipped') then
    raise exception using errcode = '22023', message = 'A run finishes as succeeded, failed or skipped.';
  end if;
  update public.job_runs r
     set status = p_status, finished_at = now(), summary = coalesce(p_summary, '{}'::jsonb), error_code = p_error
   where r.id = p_id and r.status = 'running';
  return found;
end;
$$;
comment on function public.finish_job_run(p_id uuid, p_status text, p_summary jsonb, p_error text) is
  'Closes a running run with its outcome and a small counts-only summary. Service role only.';

-- 6. Delivery worker functions -------------------------------------------------------------------------------------------

-- Leases up to p_limit due push deliveries and returns what the sender needs (the endpoint and keys, and the text). Before
-- leasing it settles what no longer needs sending: a delivery more than a day late is expired, one whose device was removed
-- fails, one whose notification the member already read or dismissed, or the producer withdrew, is cancelled (the push would
-- only repeat what they have seen), and a lease that ran out three times is failed. FOR UPDATE SKIP LOCKED lets two workers
-- share the queue.
create function public.claim_notification_deliveries(p_limit integer default 25, p_lease_seconds integer default 90)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
    raise exception using errcode = '22023', message = 'The limit is 1 to 100 and the lease 10 to 600 seconds.';
  end if;

  update public.notification_deliveries d
     set status = 'expired', leased_until = null, error_code = coalesce(d.error_code, 'expired')
   where d.status in ('pending', 'sending') and d.scheduled_for < now() - interval '24 hours';
  update public.notification_deliveries d
     set status = 'failed', leased_until = null, error_code = 'subscription_gone'
   where d.status in ('pending', 'sending') and d.subscription_id is null;
  update public.notification_deliveries d
     set status = 'failed', leased_until = null, error_code = 'attempts_exhausted'
   where d.status = 'sending' and d.leased_until < now() and d.attempts >= 3;
  update public.notification_deliveries d
     set status = 'cancelled', leased_until = null
    from public.notifications n
   where n.id = d.notification_id and d.status = 'pending'
     and (n.cancelled_at is not null or n.read_at is not null or n.dismissed_at is not null
          -- The member turned push off for the category after it was planned (for example while quiet hours held it).
          or exists (select 1 from public.notification_preferences p
                      where p.user_id = d.user_id and p.category = n.category and p.push = false));
  -- A frozen account, or one retired by consolidation, receives nothing more, whatever was planned for it earlier.
  update public.notification_deliveries d
     set status = 'cancelled', leased_until = null
   where d.status = 'pending' and not private.account_is_active(d.user_id);

  with due as (
    select d.id
      from public.notification_deliveries d
     where d.scheduled_for <= now()
       and (d.status = 'pending' or (d.status = 'sending' and d.leased_until < now()))
     order by d.scheduled_for, d.created_at
     limit p_limit
       for update of d skip locked
  ), claimed as (
    update public.notification_deliveries d
       set status = 'sending', attempts = d.attempts + 1, leased_until = now() + make_interval(secs => p_lease_seconds)
      from due
     where d.id = due.id
    returning d.id, d.notification_id, d.user_id, d.subscription_id, d.attempts, d.scheduled_for
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'delivery_id', c.id,
           'attempts', c.attempts,
           'user_id', c.user_id,
           'notification', jsonb_build_object('id', n.id, 'category', n.category, 'kind', n.kind, 'title', n.title,
                                              'body', n.body, 'url', n.url, 'dedup_key', n.dedup_key, 'urgent', n.urgent),
           'subscription', jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth),
           'lock_screen_details', coalesce(st.lock_screen_details, true)
         ) order by c.scheduled_for), '[]'::jsonb)
    into v_result
    from claimed c
    join public.notifications n on n.id = c.notification_id
    join public.push_subscriptions s on s.id = c.subscription_id
    left join public.notification_settings st on st.user_id = c.user_id;
  return v_result;
end;
$$;
comment on function public.claim_notification_deliveries(p_limit integer, p_lease_seconds integer) is
  'Settles stale push deliveries, cancels what is pending for a frozen or consolidated account, then leases up to p_limit due ones and returns what the sender needs. Service role only; SECURITY DEFINER.';

-- Records the outcome of one leased delivery: sent; retry (back-off, at most three attempts); gone (the push service says the
-- device is unsubscribed, so it is removed); failed (a permanent refusal, the device is dropped after five in a row).
create function public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text default null, p_retry_seconds integer default null)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_row public.notification_deliveries%rowtype;
  v_code text := nullif(left(coalesce(p_error, ''), 40), '');
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'gone', 'failed') then
    raise exception using errcode = '22023', message = 'An outcome is sent, retry, gone or failed.';
  end if;
  if v_code is not null and v_code !~ '^[a-z0-9_]{1,40}$' then
    v_code := 'error';
  end if;
  select * into v_row from public.notification_deliveries d where d.id = p_id and d.status = 'sending' for update;
  if not found then
    return false;
  end if;

  if p_outcome = 'sent' then
    update public.notification_deliveries d set status = 'sent', sent_at = now(), leased_until = null, error_code = null where d.id = p_id;
    update public.push_subscriptions s set last_success_at = now(), failure_count = 0 where s.id = v_row.subscription_id;
  elsif p_outcome = 'retry' then
    if v_row.attempts >= 3 then
      update public.notification_deliveries d set status = 'failed', leased_until = null, error_code = 'attempts_exhausted' where d.id = p_id;
    else
      update public.notification_deliveries d
         set status = 'pending', leased_until = null, error_code = v_code,
             scheduled_for = now() + make_interval(secs => least(greatest(coalesce(p_retry_seconds, 60 * (2 ^ (v_row.attempts - 1))::integer), 30), 3600))
       where d.id = p_id;
    end if;
  elsif p_outcome = 'gone' then
    update public.notification_deliveries d set status = 'failed', leased_until = null, error_code = 'subscription_gone' where d.id = p_id;
    delete from public.push_subscriptions s where s.id = v_row.subscription_id;
  else
    update public.notification_deliveries d set status = 'failed', leased_until = null, error_code = coalesce(v_code, 'error') where d.id = p_id;
    update public.push_subscriptions s set failure_count = s.failure_count + 1, last_failure_at = now() where s.id = v_row.subscription_id;
    delete from public.push_subscriptions s where s.id = v_row.subscription_id and s.failure_count >= 5;
  end if;
  return true;
end;
$$;
comment on function public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text, p_retry_seconds integer) is
  'Records the outcome of one leased push delivery (sent, retry with back-off, gone, failed). Service role only; SECURITY INVOKER.';

-- 7. Show-change outbox --------------------------------------------------------------------------------------------------

create table private.notification_events (
  id            bigint generated always as identity primary key,
  kind          text not null,
  subject_id    uuid,
  actor_id      uuid,
  payload       jsonb not null default '{}'::jsonb,
  process_after timestamp with time zone not null,
  processed_at  timestamp with time zone,
  created_at    timestamp with time zone not null default now(),
  constraint notification_events_kind_format check (kind ~ '^[a-z][a-z_]{0,29}(\.[a-z][a-z_]{0,29}){0,2}$'),
  constraint notification_events_payload_object check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4000)
);
create index notification_events_due on private.notification_events (process_after) where processed_at is null;
comment on table private.notification_events is
  'Transactional outbox of things that may deserve a notification (FT-0226). Written by triggers in the same transaction as the change; read and completed by the scheduled notification job through the service-role functions. Holds only identifiers and the previous values of public show fields.';
alter table private.notification_events enable row level security;
revoke all on table private.notification_events from public, anon, authenticated, service_role;
revoke all on sequence private.notification_events_id_seq from public, anon, authenticated, service_role;
-- No API role holds a privilege on the outbox (the private relations are granted to no role, tests/local-auth/localreg.mjs LR-50b): the
-- scheduled job reaches it only through the three service-role functions below, which are SECURITY DEFINER for that reason.

-- A show that has not started yet had its start, venue or city changed. The edit is already authorized by the shows policies;
-- this function only records the previous values and who edited, for the job to settle (10 minutes, so quick successive edits
-- become one notice) and compare with the show as it is by then. SECURITY DEFINER because the editor holds no privilege on
-- the outbox; it writes nothing else.
create function private.record_show_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.notification_events (kind, subject_id, actor_id, payload, process_after)
  values ('show.changed', new.id, (select auth.uid()),
          jsonb_build_object('date_time', old.date_time, 'venue', old.venue, 'city', old.city),
          now() + interval '10 minutes');
  return new;
end;
$$;
revoke all on function private.record_show_change() from public, anon, authenticated, service_role;
create trigger shows_record_change after update of date_time, venue, city on public.shows
  for each row
  when (old.date_time > now() and (old.date_time is distinct from new.date_time or old.venue is distinct from new.venue or old.city is distinct from new.city))
  execute function private.record_show_change();

-- The due, unprocessed events (oldest first), as a JSON array.
create function public.read_due_notification_events(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception using errcode = '22023', message = 'The limit is 1 to 200.';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'subject_id', e.subject_id, 'actor_id', e.actor_id,
                                                 'payload', e.payload, 'created_at', e.created_at) order by e.id), '[]'::jsonb)
      from (select * from private.notification_events x
             where x.processed_at is null and x.process_after <= now() order by x.id limit p_limit) e
  );
end;
$$;
comment on function public.read_due_notification_events(p_limit integer) is
  'The due, unprocessed outbox events for the notification job. Service role only; SECURITY DEFINER because no role holds a privilege on private.notification_events; reads only.';

create function public.complete_notification_events(p_ids bigint[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_ids is null or cardinality(p_ids) > 500 then
    raise exception using errcode = '22023', message = 'Complete at most 500 events at a time.';
  end if;
  update private.notification_events e set processed_at = now() where e.id = any (p_ids) and e.processed_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.complete_notification_events(p_ids bigint[]) is
  'Marks outbox events as handled. Service role only; SECURITY DEFINER because no role holds a privilege on private.notification_events; sets processed_at on the named events and nothing else.';

-- 8. Retention and administrator view ------------------------------------------------------------------------------------

-- The history is kept 90 days, the delivery ledger and job runs 30, handled outbox events 7; a device the push service
-- rejected five times in a row is dropped. Returns what it removed.
create function public.run_notification_maintenance()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_notifications integer;
  v_deliveries integer;
  v_runs integer;
  v_events integer;
  v_devices integer;
begin
  delete from public.notifications n where n.created_at < now() - interval '90 days';
  get diagnostics v_notifications = row_count;
  delete from public.notification_deliveries d where d.created_at < now() - interval '30 days' and d.status not in ('pending', 'sending');
  get diagnostics v_deliveries = row_count;
  delete from public.job_runs r where r.started_at < now() - interval '30 days' and r.status <> 'running';
  get diagnostics v_runs = row_count;
  -- Handled events after 7 days; an event nobody handled (the scheduler was off) after 30, so the outbox is bounded either way.
  delete from private.notification_events e
   where (e.processed_at is not null and e.processed_at < now() - interval '7 days')
      or (e.processed_at is null and e.created_at < now() - interval '30 days');
  get diagnostics v_events = row_count;
  delete from public.push_subscriptions s where s.failure_count >= 5;
  get diagnostics v_devices = row_count;
  return jsonb_build_object('notifications', v_notifications, 'deliveries', v_deliveries, 'job_runs', v_runs, 'events', v_events, 'devices', v_devices);
end;
$$;
comment on function public.run_notification_maintenance() is
  'Retention for the notification tables: history 90 days, delivery ledger and job runs 30, handled outbox events 7 (unhandled 30), devices failing five times dropped. Service role only; SECURITY DEFINER because the outbox is a private table no role can touch; deletes by age and failure count only.';

-- Administrators: what the push channel and the scheduled jobs did in the last 7 days, without any member or content.
create function public.admin_notification_summary()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not (select private.is_member()) or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the notification summary.';
  end if;
  return jsonb_build_object(
    'deliveries', (select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb)
                     from (select d.status, count(*) n from public.notification_deliveries d where d.created_at > now() - interval '7 days' group by d.status) x),
    'errors', (select coalesce(jsonb_object_agg(x.error_code, x.n), '{}'::jsonb)
                 from (select d.error_code, count(*) n from public.notification_deliveries d
                        where d.created_at > now() - interval '7 days' and d.error_code is not null group by d.error_code) x),
    'members_reached', (select count(distinct d.user_id) from public.notification_deliveries d
                         where d.status = 'sent' and d.created_at > now() - interval '7 days'),
    'runs', (select coalesce(jsonb_agg(jsonb_build_object('job', r.job, 'status', r.status, 'started_at', r.started_at,
                                                          'finished_at', r.finished_at, 'error_code', r.error_code, 'summary', r.summary)
                                       order by r.started_at desc), '[]'::jsonb)
               from (select * from public.job_runs j order by j.started_at desc limit 10) r)
  );
end;
$$;
comment on function public.admin_notification_summary() is
  'Administrators: push outcomes and recent job runs of the last 7 days, no members and no content. SECURITY INVOKER: administrator-only RLS decides.';

-- A member saves their notification choices in one transaction: the per-category switches (an array of {category, in_app,
-- push}) and/or the timing and privacy settings (an object). Either may be null to leave it unchanged. SECURITY INVOKER: the
-- member's own-row policies and column grants decide every write, so this only makes the two tables change together and
-- gives the upsert the column grants allow (a plain Data API upsert would also try to update the key columns).
create function public.save_my_notification_settings(p_categories jsonb, p_settings jsonb)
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
    insert into public.notification_settings (user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details)
    values (v_user, (p_settings ->> 'quiet_enabled')::boolean, (p_settings ->> 'quiet_start')::time, (p_settings ->> 'quiet_end')::time,
            p_settings ->> 'timezone', p_settings ->> 'reminder_lead', (p_settings ->> 'lock_screen_details')::boolean)
    on conflict (user_id) do update
      set quiet_enabled = excluded.quiet_enabled, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
          timezone = excluded.timezone, reminder_lead = excluded.reminder_lead, lock_screen_details = excluded.lock_screen_details;
  end if;
end;
$$;
comment on function public.save_my_notification_settings(p_categories jsonb, p_settings jsonb) is
  'A member saves their notification category switches and timing settings together. SECURITY INVOKER: own-row policies and column grants apply.';

-- 9. Recipients (active members only) -------------------------------------------------------------------------------------

-- The notification job runs as service_role, which bypasses the policies that keep a frozen or merged-away account out of
-- the application (private.is_member()). These three functions give it the same answer: they return only active members.
-- SECURITY DEFINER because private.account_is_active is not granted to any API role; execute is granted to service_role
-- alone, they read and never write, and search_path is fixed.

-- Of the given accounts, the ones that are active members.
create function public.notification_active_members(p_ids uuid[])
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(p.id), '{}'::uuid[])
    from public.profiles p
   where p.id = any (coalesce(p_ids, '{}'::uuid[]))
     and cardinality(coalesce(p_ids, '{}'::uuid[])) <= 500
     and private.account_is_active(p.id);
$$;
comment on function public.notification_active_members(p_ids uuid[]) is
  'Of up to 500 accounts, the active members, for the service-role notification job. SECURITY DEFINER; service role only.';

-- The active members who answered Going or Maybe for one show.
create function public.notification_show_audience(p_show uuid)
returns table (user_id uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.user_id, r.status
    from public.rsvps r
    join public.profiles p on p.id = r.user_id
   where r.show_id = p_show and r.status in ('going', 'maybe') and r.user_id is not null
     and private.account_is_active(r.user_id);
$$;
comment on function public.notification_show_audience(p_show uuid) is
  'The active members who answered Going or Maybe for a show, for the service-role notification job. SECURITY DEFINER; service role only.';

-- Active members who are Going to a show that starts in the window, with when they last answered.
create function public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
returns table (show_id uuid, title text, date_time timestamp with time zone, venue text, city text, user_id uuid, rsvp_updated_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.title, s.date_time, s.venue, s.city, r.user_id, r.updated_at
    from public.shows s
    join public.rsvps r on r.show_id = s.id
    join public.profiles p on p.id = r.user_id
   where s.date_time > p_from and s.date_time <= p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$$;
comment on function public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone) is
  'Active members who are Going to a show starting within a window of at most 14 days, for the service-role reminder step. SECURITY DEFINER; service role only.';

-- 10. Function privileges -------------------------------------------------------------------------------------------------

revoke all on function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text),
  public.save_my_notification_settings(p_categories jsonb, p_settings jsonb),
  public.start_job_run(p_job text, p_lease_seconds integer),
  public.finish_job_run(p_id uuid, p_status text, p_summary jsonb, p_error text),
  public.claim_notification_deliveries(p_limit integer, p_lease_seconds integer),
  public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text, p_retry_seconds integer),
  public.read_due_notification_events(p_limit integer),
  public.complete_notification_events(p_ids bigint[]),
  public.run_notification_maintenance(),
  public.admin_notification_summary(),
  public.notification_active_members(p_ids uuid[]),
  public.notification_show_audience(p_show uuid),
  public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
  from public, anon, authenticated, service_role;
grant execute on function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text),
  public.save_my_notification_settings(p_categories jsonb, p_settings jsonb),
  public.admin_notification_summary()
  to authenticated;
grant execute on function public.start_job_run(p_job text, p_lease_seconds integer),
  public.finish_job_run(p_id uuid, p_status text, p_summary jsonb, p_error text),
  public.claim_notification_deliveries(p_limit integer, p_lease_seconds integer),
  public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text, p_retry_seconds integer),
  public.read_due_notification_events(p_limit integer),
  public.complete_notification_events(p_ids bigint[]),
  public.run_notification_maintenance(),
  public.notification_active_members(p_ids uuid[]),
  public.notification_show_audience(p_show uuid),
  public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
  to service_role;

-- 8. Account lifecycle ----------------------------------------------------------------------------------------------------
-- private.consolidate_accounts (last defined by 20261219150000, MIG-074) is replaced with one added block, marked below; everything
-- else is that definition, unchanged. Grants (none) and the comment are kept by CREATE OR REPLACE. Freezing needs no statement:
-- private.account_is_active() already excludes a banned or consolidated account from every audience query and from
-- claim_notification_deliveries. Removing a member deletes the profile, and every notification table cascades from it.

create or replace function private.consolidate_accounts(
  p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text,
  p_adopt_photo boolean default false, p_adopt_bio boolean default false) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_plan    jsonb;
  v_counts  jsonb;
  v_id      uuid;
  v_event   bigint;
  v_b_wins  uuid[];
  v_guests  jsonb;
  v_touched uuid[];
  v_before  jsonb;
  v_after   jsonb;
  v_dropped jsonb;
  b         public.profiles;
begin
  if p_administrator is null or p_administrator in (p_canonical, p_secondary)
     or not exists (select 1 from public.app_admins x where x.user_id = p_administrator) then
    raise exception using errcode = '42501', message = 'Name the administrator doing this. It cannot be either of the two accounts.';
  end if;
  if p_ownership_basis is null or p_ownership_basis not in ('signed_in_to_both', 'requested_from_both_addresses') then
    raise exception using errcode = '22023', message = 'State how common ownership was verified.', hint = 'ownership';
  end if;

  -- Locks, in the order every writer meets them: removals, claims, the award epoch, the accounts, then the rows.
  perform pg_advisory_xact_lock(hashtextextended('show_tracker.member_removal', 0));
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || least(p_canonical, p_secondary)::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || greatest(p_canonical, p_secondary)::text, 0));
  perform 1 from private.badge_input_epoch e where e.singleton for update;
  perform 1 from auth.users u where u.id in (p_canonical, p_secondary) order by u.id for update;
  perform 1 from public.profiles p where p.id in (p_canonical, p_secondary) order by p.id for update;
  perform 1 from public.app_admins x for update;
  -- A change to an existing row takes no lock on the account, so the rows themselves are held too.
  perform 1 from public.member_preferences x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.rsvps x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.rsvp_guests x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_ticket_status x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_ticket_private x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_attendance_selections x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_costs x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.merch_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_artists x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_badges x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.legacy_identities x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_set_picks x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_checklist_items x where x.user_id in (p_canonical, p_secondary) for update;

  v_plan := private.consolidation_plan(p_canonical, p_secondary, p_adopt_photo, p_adopt_bio);
  -- Running it again changes nothing and returns what was done.
  if v_plan ->> 'status' = 'already_consolidated' then return v_plan; end if;
  if v_plan ->> 'status' <> 'ok' then
    raise exception using errcode = 'P0002', message = 'These two accounts cannot be consolidated.', hint = v_plan ->> 'status';
  end if;
  if v_plan ->> 'blocked' is not null then
    raise exception using errcode = '23503', message = 'Consolidation is refused: ' || (v_plan ->> 'blocked') || '.', hint = v_plan ->> 'blocked';
  end if;
  if p_digest is distinct from encode(sha256(convert_to(v_plan::text, 'UTF8')), 'hex') then
    raise exception using errcode = 'PT409', message = 'Something changed after the preview. Preview again.', hint = 'stale';
  end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> (v_plan ->> 'confirm_with') then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;

  v_counts := v_plan - array['status', 'blocked', 'confirm_with', 'state', 'offer'];
  insert into private.account_consolidations (canonical_user_id, secondary_sha256, performed_by, ownership_basis, counts)
  values (p_canonical, encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex'), p_administrator, p_ownership_basis, v_counts)
  returning id into v_id;

  -- Rows held by the two accounts before, per table: every one is afterwards on the kept account or in the archive.
  select jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id in (p_canonical, p_secondary)),
      'rsvp_guests', (select count(*) from public.rsvp_guests where user_id in (p_canonical, p_secondary)),
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id in (p_canonical, p_secondary)),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id in (p_canonical, p_secondary)),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id in (p_canonical, p_secondary)),
      'show_costs', (select count(*) from public.show_costs where user_id in (p_canonical, p_secondary)),
      'merch_items', (select count(*) from public.merch_items where user_id in (p_canonical, p_secondary)),
      'user_artists', (select count(*) from public.user_artists where user_id in (p_canonical, p_secondary)),
      'user_badges', (select count(*) from public.user_badges where user_id in (p_canonical, p_secondary)),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id in (p_canonical, p_secondary)),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id in (p_canonical, p_secondary)),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id in (p_canonical, p_secondary)))
    into v_before;

  -- The shows where the duplicate has anything, and those where its answer wins (or it is the only one that answered).
  select coalesce(array_agg(distinct s), '{}') into v_touched from (
    select show_id as s from public.rsvps where user_id = p_secondary
    union all select show_id from public.show_ticket_status where user_id = p_secondary
    union all select show_id from public.show_ticket_private where user_id = p_secondary
    union all select show_id from public.show_attendance_selections where user_id = p_secondary) t;
  select coalesce(array_agg(x.show_id), '{}') into v_b_wins from public.rsvps x
    left join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
   where x.user_id = p_secondary and (y.id is null or coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'));

  -- Guest counts (FT-0315), decided now, while both accounts' answers are as they were. For each show the standing answer is the
  -- duplicate's where it wins (v_b_wins) and the kept account's otherwise; a count survives only on a Going answer, and is that
  -- answer's own count, else the other account's. Both accounts' counts are taken off before the answers move (the trigger
  -- on rsvps would otherwise clear them, unrecorded); the chosen ones are put back on the kept account after the answers have moved.
  select coalesce(jsonb_agg(jsonb_build_object('show_id', k.show_id, 'user_id', k.user_id, 'guests', k.guests, 'updated_at', k.updated_at)
                            order by k.show_id), '[]'::jsonb)
    into v_guests
    from (
      select distinct on (g.show_id) g.show_id, g.user_id, g.guests, g.updated_at
        from public.rsvp_guests g
        join public.rsvps r on r.show_id = g.show_id and r.status = 'going'
         and r.user_id = case when g.show_id = any (v_b_wins) then p_secondary else p_canonical end
       where g.user_id in (p_canonical, p_secondary)
       order by g.show_id, (g.user_id = case when g.show_id = any (v_b_wins) then p_secondary else p_canonical end) desc) k;
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvp_guests', case when c.show_id is not null then 'moved' else 'superseded' end,
         case when c.show_id is not null then jsonb_build_object('show_id', g.show_id, 'guests', g.guests) else to_jsonb(g) end
    from public.rsvp_guests g
    left join jsonb_to_recordset(v_guests) as c(show_id uuid, user_id uuid) on c.show_id = g.show_id and c.user_id = g.user_id
   where g.user_id in (p_canonical, p_secondary) and not (c.show_id is not null and g.user_id = p_canonical);
  delete from public.rsvp_guests g where g.user_id in (p_canonical, p_secondary);

  -- Ticket details first: which side "secured" is decided by the statuses as they are now. A secured side wins; otherwise the
  -- more recently changed details, the kept account's on a tie.
  with clash as (
    select x.show_id,
           case when coalesce(sb.status, '') = 'secured' and coalesce(sa.status, '') <> 'secured' then true
                when coalesce(sa.status, '') = 'secured' and coalesce(sb.status, '') <> 'secured' then false
                else x.updated_at > y.updated_at end as b_wins
      from public.show_ticket_private x
      join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical
      left join public.show_ticket_status sa on sa.show_id = x.show_id and sa.user_id = p_canonical
      left join public.show_ticket_status sb on sb.show_id = x.show_id and sb.user_id = p_secondary
     where x.user_id = p_secondary
  ), gone as (
    delete from public.show_ticket_private t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_private', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.show_ticket_private set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_private', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Ticket status: secured beats not yet; equal values keep the kept account's row.
  with clash as (
    select x.show_id, (x.status = 'secured' and y.status <> 'secured') as b_wins
      from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical
     where x.user_id = p_secondary
  ), gone as (
    delete from public.show_ticket_status t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.show_ticket_status set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Attendance choices follow the winning answer. A choice made on only one side is kept whichever answer won.
  with gone as (
    select x.user_id, x.show_id from public.show_attendance_selections x
     where x.user_id in (p_canonical, p_secondary)
       and x.user_id = case when x.show_id = any (v_b_wins) then p_canonical else p_secondary end
       and exists (select 1 from public.show_attendance_selections o where o.show_id = x.show_id
                    and o.user_id = case when x.user_id = p_canonical then p_secondary else p_canonical end)
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_attendance_selections', 'superseded', to_jsonb(x) || jsonb_build_object('entries',
           coalesce((select jsonb_agg(e.entry_id order by e.entry_id) from public.show_attendance_entries e where e.user_id = x.user_id and e.show_id = x.show_id), '[]'::jsonb))
    from gone g join public.show_attendance_selections x on x.user_id = g.user_id and x.show_id = g.show_id;
  delete from public.show_attendance_selections x
   using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'show_attendance_selections' and k.reason = 'superseded'
     and x.user_id = (k.row_data ->> 'user_id')::uuid and x.show_id = (k.row_data ->> 'show_id')::uuid;
  -- Entries point at their selection, so the selection is created for the kept account before they are.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_attendance_selections', 'moved', jsonb_build_object('show_id', x.show_id) from public.show_attendance_selections x where x.user_id = p_secondary;
  insert into public.show_attendance_selections (user_id, show_id, reviewed_revision, updated_at)
  select p_canonical, x.show_id, x.reviewed_revision, x.updated_at from public.show_attendance_selections x where x.user_id = p_secondary;
  insert into public.show_attendance_entries (user_id, show_id, entry_id)
  select p_canonical, e.show_id, e.entry_id from public.show_attendance_entries e where e.user_id = p_secondary;
  delete from public.show_attendance_selections where user_id = p_secondary;

  -- Answers. The loser of a show both answered is archived; a historical one stays as history under its name, a native one goes.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvps', 'superseded', to_jsonb(x) from public.rsvps x
   where x.user_id in (p_canonical, p_secondary)
     and x.user_id = case when x.show_id = any (v_b_wins) then p_canonical else p_secondary end
     and exists (select 1 from public.rsvps o where o.show_id = x.show_id and o.user_id = case when x.user_id = p_canonical then p_secondary else p_canonical end);
  update public.rsvps r set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'rsvps' and k.reason = 'superseded' and r.id = (k.row_data ->> 'id')::uuid and r.name is not null;
  delete from public.rsvps r using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'rsvps' and k.reason = 'superseded' and r.id = (k.row_data ->> 'id')::uuid and r.name is null;
  with moved as (update public.rsvps set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvps', 'moved', jsonb_build_object('id', m.id) from moved m;
  -- The chosen guest counts go back on the kept account's one answer for each show (a Going one, by the choice above).
  insert into public.rsvp_guests (show_id, user_id, guests, updated_at)
  select c.show_id, p_canonical, c.guests, c.updated_at
    from jsonb_to_recordset(v_guests) as c(show_id uuid, guests smallint, updated_at timestamptz);

  -- Not going and a ticket status cannot both stand (the same rule as answering Not going in the app).
  with gone as (
    delete from public.show_ticket_status t using public.rsvps r
     where t.user_id = p_canonical and t.show_id = any (v_touched) and r.user_id = p_canonical and r.show_id = t.show_id and r.status = 'not_going'
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'superseded', to_jsonb(g) from gone g;
  update public.show_ticket_private t set question_state = 'reopened', updated_at = now() from public.rsvps r
   where t.user_id = p_canonical and t.show_id = any (v_touched) and t.question_state <> 'reopened'
     and r.user_id = p_canonical and r.show_id = t.show_id and r.status = 'not_going';

  -- Expenses and merchandise are all kept. Likely double entries are noted for the member, never removed.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_costs', 'possible_duplicate', jsonb_build_object('moved_id', x.id, 'kept_id', y.id)
    from public.show_costs x join public.show_costs y on y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
      and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')
   where x.user_id = p_secondary;
  with moved as (update public.show_costs set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_costs', 'moved', jsonb_build_object('id', m.id) from moved m;
  with moved as (update public.merch_items set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'merch_items', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Followed artists: the earlier follow stands.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_artists', 'superseded', to_jsonb(case when coalesce(x.added_at, 'infinity') < coalesce(y.added_at, 'infinity') then y else x end)
    from public.user_artists x join public.user_artists y on y.user_id = p_canonical and y.artist_id = x.artist_id
   where x.user_id = p_secondary;
  update public.user_artists t set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_artists' and k.reason = 'superseded' and t.id = (k.row_data ->> 'id')::uuid and t.legacy_user_name is not null;
  delete from public.user_artists t using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_artists' and k.reason = 'superseded' and t.id = (k.row_data ->> 'id')::uuid and t.legacy_user_name is null;
  with moved as (update public.user_artists set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_artists', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Awards: the earlier one stands; one the account earned once is never taken away here. Counting awards that rested on the
  -- duplicate are judged by the existing reconciliation, which runs again because its markers are cleared below.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_badges', 'superseded', to_jsonb(case when x.unlocked_at < y.unlocked_at then y else x end)
    from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
      and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0)
   where x.user_id = p_secondary;
  update public.user_badges t set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_badges' and k.reason = 'superseded' and t.legacy_user_name is not null
     and t.user_id = (k.row_data ->> 'user_id')::uuid and t.badge_key = k.row_data ->> 'badge_key'
     and coalesce(t.scope_year, 0) = coalesce((k.row_data ->> 'scope_year')::int, 0);
  delete from public.user_badges t using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_badges' and k.reason = 'superseded' and t.legacy_user_name is null
     and t.user_id = (k.row_data ->> 'user_id')::uuid and t.badge_key = k.row_data ->> 'badge_key'
     and coalesce(t.scope_year, 0) = coalesce((k.row_data ->> 'scope_year')::int, 0);
  with moved as (update public.user_badges set user_id = p_canonical where user_id = p_secondary returning badge_key, scope_year)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_badges', 'moved', jsonb_build_object('badge_key', m.badge_key, 'scope_year', m.scope_year) from moved m;

  with moved as (update public.legacy_identities set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'legacy_identities', 'moved', jsonb_build_object('id', m.id) from moved m;
  delete from private.legacy_reconciliations where user_id in (p_canonical, p_secondary);
  insert into private.history_releases (user_id, legacy_identity_id, released_by, released_at)
  select p_canonical, r.legacy_identity_id, r.released_by, r.released_at from private.history_releases r
   where r.user_id = p_secondary
     and not exists (select 1 from public.legacy_identities li where li.id = r.legacy_identity_id and li.user_id = p_canonical)
  on conflict (user_id, legacy_identity_id) do nothing;
  delete from private.history_releases where user_id = p_secondary;

  -- Event Companion (MIG-067, DR-404). Planned sets and checklists are all kept. A set both accounts planned stays once. A
  -- built-in checklist item both hold, or an own reminder with the same words (ignoring case) for the same show, stays once
  -- as the kept account's row (its earliest, on a tie the lowest id), ticked if either was ticked. Every other row moves,
  -- even past the 20-reminder limit, which applies to adding reminders, not to moving them. Planned sets are never
  -- attendance (DEC-117), so nothing here touches statistics.
  with gone as (
    delete from public.companion_set_picks x using public.companion_set_picks y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.item_id = x.item_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_set_picks', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_set_picks set user_id = p_canonical where user_id = p_secondary returning item_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_set_picks', 'moved', jsonb_build_object('item_id', m.item_id) from moved m;

  with clash as (
    select distinct on (x.id) x.id as b_id, x.done as b_done, y.id as a_id
      from public.companion_checklist_items x
      join public.companion_checklist_items y on y.user_id = p_canonical and y.show_id = x.show_id
       and (case when x.builtin is not null then y.builtin = x.builtin
                 else y.builtin is null and lower(y.label) = lower(x.label) end)
     where x.user_id = p_secondary
     order by x.id, y.created_at, y.id
  ), ticked as (
    update public.companion_checklist_items t set done = true
     where not t.done and t.id in (select c.a_id from clash c where c.b_done)
    returning t.id
  ), gone as (
    delete from public.companion_checklist_items t using clash c where t.id = c.b_id
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_checklist_items', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_checklist_items set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_checklist_items', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Preferences are the kept account's, with three exceptions: the marks that stop old news being shown again carry over
  -- (the introduction, and the account checklist a member hid, FT-0018), and a name-sharing opt-out on either account stays (FT-0305).
  insert into public.member_preferences (user_id) values (p_canonical) on conflict (user_id) do nothing;
  update public.member_preferences t set badges_acknowledged_through = greatest(t.badges_acknowledged_through, o.badges_acknowledged_through),
         introduction_claimed_at = coalesce(t.introduction_claimed_at, o.introduction_claimed_at),
         account_checklist_dismissed_at = coalesce(t.account_checklist_dismissed_at, o.account_checklist_dismissed_at),
         share_attendance_names = t.share_attendance_names and o.share_attendance_names
    from public.member_preferences o where t.user_id = p_canonical and o.user_id = p_secondary;
  insert into public.member_attendance_state as s (user_id, version) values (p_canonical, 1)
  on conflict (user_id) do update set version = s.version + 1;

  -- Profile: the kept account's. The duplicate's username is retired for good.
  select * into b from public.profiles where id = p_secondary;
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data) values (v_id, 'profiles', 'superseded', to_jsonb(b));
  if p_adopt_photo then
    update public.profiles set avatar_url = b.avatar_url where id = p_canonical;
    -- Removing the duplicate later deletes its stored photo: it must no longer name the one now in use.
    update public.profiles set avatar_url = null where id = p_secondary;
  end if;
  if p_adopt_bio then
    update public.profiles set bio = b.bio where id = p_canonical;
  end if;
  update public.profiles set username = null where id = p_secondary and username is not null;
  update public.member_usernames set user_id = null, retired_at = now() where user_id = p_secondary;

  -- Calendar feed (FT-0053): the retired duplicate's subscription link is revoked for good. The duplicate is frozen, which already
  -- ends its feed, but a link must not come back to life if the account is ever thawed. Only a digest is stored: nothing to archive.
  delete from private.calendar_feed_credentials where user_id = p_secondary;

  -- Notifications (FT-0226, FT-0227): the retired duplicate's devices and choices go, and anything still waiting for it is
  -- withdrawn. Devices and pending notifications are never moved to the kept account: a device registered by the duplicate may
  -- be someone else's, and what was waiting was written for that account. The kept account's choices stand. The duplicate's
  -- history of notifications it already received stays with it, unread by anyone, and is not merged.
  delete from public.push_subscriptions where user_id = p_secondary;
  delete from public.notification_preferences where user_id = p_secondary;
  delete from public.notification_settings where user_id = p_secondary;
  update public.notifications set cancelled_at = now()
   where user_id = p_secondary and cancelled_at is null and visible_at > now();
  update public.notification_deliveries set status = 'cancelled', leased_until = null
   where user_id = p_secondary and status in ('pending', 'sending');

  -- Reconciliation. Anything that does not add up undoes the whole consolidation.
  select coalesce(jsonb_object_agg(source, n), '{}') into v_dropped from (
    select source, count(*) as n from private.consolidation_archive k
     where k.consolidation_id = v_id and k.reason = 'superseded' and k.source <> 'profiles' group by source) d;
  select jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_canonical),
      'rsvp_guests', (select count(*) from public.rsvp_guests where user_id = p_canonical),
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id = p_canonical),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id = p_canonical),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_canonical),
      'show_costs', (select count(*) from public.show_costs where user_id = p_canonical),
      'merch_items', (select count(*) from public.merch_items where user_id = p_canonical),
      'user_artists', (select count(*) from public.user_artists where user_id = p_canonical),
      'user_badges', (select count(*) from public.user_badges where user_id = p_canonical),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id = p_canonical),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id = p_canonical),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id = p_canonical))
    into v_after;
  if exists (select 1 from jsonb_each_text(v_before) t
              where t.value::bigint <> (v_after ->> t.key)::bigint + coalesce((v_dropped ->> t.key)::bigint, 0))
     or exists (select 1 from public.rsvps where user_id = p_secondary)
     or exists (select 1 from public.rsvp_guests where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_status where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_private where user_id = p_secondary)
     or exists (select 1 from public.show_attendance_selections where user_id = p_secondary)
     or exists (select 1 from public.show_costs where user_id = p_secondary)
     or exists (select 1 from public.merch_items where user_id = p_secondary)
     or exists (select 1 from public.user_artists where user_id = p_secondary)
     or exists (select 1 from public.user_badges where user_id = p_secondary)
     or exists (select 1 from public.legacy_identities where user_id = p_secondary)
     or exists (select 1 from public.companion_set_picks where user_id = p_secondary)
     or exists (select 1 from public.companion_checklist_items where user_id = p_secondary)
     or exists (select 1 from public.member_usernames where user_id = p_secondary) then
    raise exception using errcode = 'PT409', hint = 'reconciliation',
      message = 'The rows do not add up after consolidating. Nothing was changed.';
  end if;

  -- A distinct event. Earlier events and their actors are left exactly as they were.
  insert into private.audit_events (actor_kind, actor_id, actor_name, actor_username, actor_is_admin)
  select 'member', p.id, p.display_name, p.username, true from public.profiles p where p.id = p_administrator
  returning id into v_event;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  values (v_event, 'account_consolidation', v_id, 'Duplicate account', null, 'updated', jsonb_build_object(
    'basis', jsonb_build_object('to', p_ownership_basis),
    'accounts', jsonb_build_object('from', encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex'),
                                   'to', encode(sha256(convert_to(p_canonical::text, 'UTF8')), 'hex'))));

  return jsonb_build_object('status', 'consolidated', 'consolidation_id', v_id, 'counts', v_counts,
    'superseded_rows', v_dropped);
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
