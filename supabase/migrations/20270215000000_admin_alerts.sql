-- MIG-180 (provisional number): operational alerts to the administrator, for Pushover. Prepared only: off, nothing reports to it yet.
--
-- The application decides what is worth an alert and words it (lib/admin-alerts). The database keeps what several servers at once cannot know:
-- what was already said, what is waiting, and how much was sent. No key, recipient, text or member is stored here, only names from the application's
-- list of categories, small facts it has checked (numbers and words from fixed lists), times and outcomes.
--
-- private.admin_alert_switches    what an administrator turned on or off: `pushover` is the channel, every other name a category. No row: the channel is
--                                 off, and a category has the default the application passes (off, unless the owner approved otherwise).
-- private.admin_alert_states      one row for each subject of a category that failed, or for which something new happened: how often, since when, whether it was
--                                 told, and what is still owed. While the channel or the category is off nothing is kept, so turning it on starts afresh.
-- private.admin_alert_deliveries  one row for each attempt: outcome and time, kept 60 days.
--
-- public.report_admin_alert(...)      service role: something failed, happened or is over. Answers whether to send now, as a claim with a number.
-- public.claim_admin_alert(...)       service role: the oldest message that is owed and due, one at a time.
-- public.finish_admin_alert(...)      service role: how the attempt ended. What did not arrive stays owed, later each time.
-- public.admin_alert_status()         administrators: switches, newest attempts and totals.
-- public.set_admin_alert_switch(...)  administrators, audited.
-- public.claim_admin_alert_test()     administrators, audited: one test a minute, also while the channel is off.
-- No role can read or write the three tables. "Administrators" is private.is_admin(): somebody with single permissions only is none.
--
-- Against floods: a category names the reports it takes and the pause between two messages about one subject; the channel has at most 10 attempts in an hour and
-- 40 in a day, one at a time; after a refusal by the service nothing is tried for an hour.
--
-- Compatibility: additive; the previous application does not know it. Rollback: drop the functions and tables of this file.
begin;
set local lock_timeout = '5s';

create table private.admin_alert_switches (
  name text not null,
  enabled boolean not null,
  changed_at timestamp with time zone not null default now(),
  changed_by uuid,
  constraint admin_alert_switches_pkey primary key (name),
  constraint admin_alert_switches_changed_by_fkey foreign key (changed_by) references auth.users (id) on delete set null,
  constraint admin_alert_switches_name_check check (name ~ '^[a-z][a-z_]{1,39}$')
);
comment on table private.admin_alert_switches is
  'What an administrator chose for operational alerts: pushover is the channel, every other name a category of lib/admin-alerts. No key or recipient.';

create table private.admin_alert_states (
  category text not null,
  subject text not null,
  open boolean not null default false,
  told boolean not null default false,
  reports integer not null default 0,
  recent_events text[] not null default '{}',
  facts jsonb not null default '{}',
  first_at timestamp with time zone not null default now(),
  last_at timestamp with time zone not null default now(),
  sent_at timestamp with time zone,
  owed text,
  owed_at timestamp with time zone,
  attempts integer not null default 0,
  cooldown interval not null default interval '0',
  forget_after interval not null default interval '24 hours',
  constraint admin_alert_states_pkey primary key (category, subject),
  constraint admin_alert_states_names_check check (category ~ '^[a-z][a-z_]{1,39}$' and subject ~ '^[a-z][a-z0-9_-]{0,39}$'),
  constraint admin_alert_states_facts_check check (jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 1000),
  constraint admin_alert_states_owed_check check ((owed is null and owed_at is null) or (owed in ('alert', 'reminder', 'recovery') and owed_at is not null))
);
comment on table private.admin_alert_states is
  'What is wrong or new now, for each subject of an alert category. told: a message about it was accepted, or is on its way. owed: the message that still has to go. reports: for something wrong, how often in a row; for something new, how many are not told yet.';

create table private.admin_alert_deliveries (
  id bigint generated always as identity not null,
  category text,
  subject text,
  stage text not null,
  amount integer not null default 1,
  status text not null default 'sending',
  failure text,
  provider_request text,
  requested_at timestamp with time zone not null default now(),
  finished_at timestamp with time zone,
  constraint admin_alert_deliveries_pkey primary key (id),
  constraint admin_alert_deliveries_stage_check check (stage in ('alert', 'reminder', 'recovery', 'test') and (stage = 'test') = (category is null) and (category is null) = (subject is null)),
  constraint admin_alert_deliveries_status_check check (status in ('sending', 'sent', 'failed', 'unknown') and (status = 'sending') = (finished_at is null)),
  constraint admin_alert_deliveries_failure_check check (failure is null or failure ~ '^[a-z_]{1,40}$'),
  constraint admin_alert_deliveries_request_check check (provider_request is null or provider_request ~ '^[A-Za-z0-9-]{1,64}$')
);
create index admin_alert_deliveries_requested on private.admin_alert_deliveries (requested_at);
comment on table private.admin_alert_deliveries is
  'Attempts to send an operational alert: which subject, which kind of message and how it ended. sent: Pushover accepted it. unknown: it may have arrived. Never the text. Kept 60 days.';

alter table private.admin_alert_switches enable row level security;
alter table private.admin_alert_states enable row level security;
alter table private.admin_alert_deliveries enable row level security;
revoke all on table private.admin_alert_switches, private.admin_alert_states, private.admin_alert_deliveries from public, anon, authenticated, service_role;
revoke all on sequence private.admin_alert_deliveries_id_seq from public, anon, authenticated, service_role;

create function private.admin_alerts_on(p_name text, p_default boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select s.enabled from private.admin_alert_switches s where s.name = p_name), p_default, false); $$;

-- The end of one attempt. What was not accepted is owed again after 5, 15, 45 and then 60 minutes, unless it no longer matters.
create function private.settle_admin_alert(p_id bigint, p_status text, p_failure text, p_request text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  d private.admin_alert_deliveries;
  s private.admin_alert_states;
  v_again timestamp with time zone;
begin
  update private.admin_alert_deliveries x
     set status = p_status, failure = case when p_status = 'sent' then null else p_failure end, provider_request = p_request, finished_at = now()
   where x.id = p_id and x.status = 'sending' returning * into d;
  if not found then return false; end if;
  if d.stage = 'test' then return true; end if;
  select * into s from private.admin_alert_states x where x.category = d.category and x.subject = d.subject for update;
  if not found then return true; end if; -- turned off meanwhile

  if p_status = 'sent' then
    update private.admin_alert_states x
       set sent_at = now(), attempts = 0, owed_at = case when x.owed = 'alert' then greatest(x.owed_at, now() + x.cooldown) else x.owed_at end
     where x.category = s.category and x.subject = s.subject;
    return true;
  end if;
  v_again := now() + make_interval(mins => (least(60, 5 * power(3, least(s.attempts, 5))))::integer);
  if cardinality(s.recent_events) > 0 then
    -- News: what was in this message counts again, together with what came since.
    update private.admin_alert_states x set reports = x.reports + d.amount, owed = 'alert', owed_at = v_again, attempts = x.attempts + 1
     where x.category = s.category and x.subject = s.subject;
  elsif d.stage = 'alert' then
    -- Over before anybody was told: nothing to say any more.
    update private.admin_alert_states x set told = false, attempts = x.attempts + 1,
           owed = case when x.open then 'alert' end, owed_at = case when x.open then v_again end
     where x.category = s.category and x.subject = s.subject;
  elsif s.owed is null and (d.stage = 'recovery') = (not s.open) then
    update private.admin_alert_states x set owed = d.stage, owed_at = v_again, attempts = x.attempts + 1
     where x.category = s.category and x.subject = s.subject;
  end if;
  return true;
end;
$$;

-- One at a time for everything that decides or records: the limits hold for all servers together, and nothing is told twice by two at once.
-- The work under the lock is a few rows; the request to the service is made outside it. An attempt whose server stopped before it could say how it ended is
-- closed here first: it may have arrived, and its message is owed again.
create function private.lock_admin_alerts()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lost bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show-tracker:admin-alerts', 0));
  for v_lost in select x.id from private.admin_alert_deliveries x where x.status = 'sending' and x.requested_at < now() - interval '1 minute' loop
    perform private.settle_admin_alert(v_lost, 'unknown', 'interrupted', null);
  end loop;
end;
$$;

-- Takes the message a subject is owed, or says why not now. The caller holds the lock.
create function private.take_admin_alert(p_category text, p_subject text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.admin_alert_states;
  v_last private.admin_alert_deliveries;
  v_id bigint;
begin
  select * into s from private.admin_alert_states x where x.category = p_category and x.subject = p_subject for update;
  if not found or s.owed is null then return jsonb_build_object('status', 'nothing'); end if;
  if s.last_at < now() - s.forget_after then
    delete from private.admin_alert_states x where x.category = p_category and x.subject = p_subject;
    return jsonb_build_object('status', 'nothing');
  end if;
  if s.owed_at > now() then return jsonb_build_object('status', 'held', 'reason', case when s.attempts > 0 then 'retry' else 'cooldown' end); end if;
  if exists (select 1 from private.admin_alert_deliveries x where x.status = 'sending') then return jsonb_build_object('status', 'held', 'reason', 'busy'); end if;

  select * into v_last from private.admin_alert_deliveries x order by x.id desc limit 1;
  if v_last.failure in ('rejected', 'quota') and v_last.finished_at > now() - interval '1 hour' then
    return jsonb_build_object('status', 'held', 'reason', 'paused');
  end if;
  if (select count(*) from private.admin_alert_deliveries x where x.stage <> 'test' and x.requested_at > now() - interval '1 hour') >= 10
     or (select count(*) from private.admin_alert_deliveries x where x.stage <> 'test' and x.requested_at > now() - interval '24 hours') >= 40 then
    return jsonb_build_object('status', 'held', 'reason', 'limit');
  end if;

  delete from private.admin_alert_deliveries x where x.requested_at < now() - interval '60 days';
  insert into private.admin_alert_deliveries (category, subject, stage, amount) values (p_category, p_subject, s.owed, greatest(1, s.reports)) returning id into v_id;
  -- Told from here on, so that the end of it is told as well even when it comes while this message is on its way.
  update private.admin_alert_states x
     set told = x.open and x.recent_events = '{}', owed = null, owed_at = null, reports = case when x.recent_events = '{}' then x.reports else 0 end
   where x.category = p_category and x.subject = p_subject;
  return jsonb_build_object('status', 'send', 'delivery', v_id, 'category', s.category, 'subject', s.subject, 'stage', s.owed, 'reports', greatest(1, s.reports),
    'minutes', greatest(0, floor(extract(epoch from s.last_at - s.first_at) / 60))::integer, 'facts', s.facts);
end;
$$;

-- p_kind: `failing` something is wrong (again), `over` it works again, `news` one thing happened, named by p_event so that it counts once.
-- p_rule: reports and minutes (how much it takes), cooldown, remind and forget in minutes, recovery. Its numbers are checked here, its values are the application's.
create function public.report_admin_alert(p_category text, p_subject text, p_kind text, p_event text, p_facts jsonb, p_rule jsonb, p_default boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  s private.admin_alert_states;
  v_reports integer := (p_rule ->> 'reports')::integer;
  v_minutes integer := (p_rule ->> 'minutes')::integer;
  v_cooldown interval := make_interval(mins => (p_rule ->> 'cooldown')::integer);
  v_remind interval := make_interval(mins => (p_rule ->> 'remind')::integer);
  v_forget interval := make_interval(mins => (p_rule ->> 'forget')::integer);
begin
  -- `pushover` is the channel itself: a failure of it is never an alert.
  if p_category is null or p_category = 'pushover' or p_subject is null or p_kind is null or p_kind not in ('failing', 'over', 'news') or (p_kind = 'news') <> (p_event is not null) or char_length(p_event) not between 1 and 80
     or v_reports is null or v_reports not between 1 and 1000 or v_minutes < 1 or v_cooldown is null or v_cooldown < interval '5 minutes'
     or v_remind < interval '1 hour' or v_forget is null or v_forget < interval '1 hour' then
    raise exception using errcode = '22023', message = 'That is not a valid administrator alert.';
  end if;
  perform private.lock_admin_alerts();
  if not private.admin_alerts_on('pushover', false) or not private.admin_alerts_on(p_category, p_default) then
    delete from private.admin_alert_states x where x.category = p_category and x.subject = p_subject;
    return jsonb_build_object('status', 'off', 'reason', case when private.admin_alerts_on('pushover', false) then 'category' else 'channel' end);
  end if;

  select * into s from private.admin_alert_states x where x.category = p_category and x.subject = p_subject for update;
  if p_kind = 'over' then
    if s.category is null then return jsonb_build_object('status', 'nothing'); end if;
    if s.open then
      update private.admin_alert_states x set open = false, reports = 0, last_at = now(), attempts = 0, told = false,
             owed = case when s.told and (p_rule ->> 'recovery')::boolean then 'recovery' end,
             owed_at = case when s.told and (p_rule ->> 'recovery')::boolean then now() end
       where x.category = p_category and x.subject = p_subject;
    end if;
    return private.take_admin_alert(p_category, p_subject);
  end if;

  if s.category is null then
    insert into private.admin_alert_states (category, subject, cooldown, forget_after) values (p_category, p_subject, v_cooldown, v_forget) returning * into s;
  end if;
  s.cooldown := v_cooldown;
  s.forget_after := v_forget;
  if p_kind = 'news' then
    if p_event = any (s.recent_events) then return jsonb_build_object('status', 'known'); end if;
    if s.reports = 0 or s.last_at < now() - v_forget then s.reports := 0; s.first_at := now(); end if;
    s.recent_events := (array_prepend(p_event, s.recent_events))[1:100];
    s.reports := s.reports + 1;
    if s.owed is null then s.owed := 'alert'; s.owed_at := greatest(now(), s.sent_at + v_cooldown); end if;
  else
    if not s.open or s.last_at < now() - v_forget then
      -- Wrong again before "it works again" could be said: for the administrator it never stopped.
      s.told := not s.open and s.owed is not distinct from 'recovery';
      s.open := true; s.reports := 0; s.first_at := now(); s.owed := null; s.owed_at := null;
    end if;
    s.reports := s.reports + 1;
    if s.owed is null and not s.told and (s.reports >= v_reports or (s.reports > 1 and s.first_at <= now() - make_interval(mins => v_minutes))) then
      s.owed := 'alert'; s.owed_at := greatest(now(), s.sent_at + v_cooldown);
    elsif s.owed is null and s.told and s.sent_at <= now() - v_remind then
      s.owed := 'reminder'; s.owed_at := now();
    end if;
  end if;
  update private.admin_alert_states x
     set (open, told, reports, recent_events, facts, first_at, last_at, owed, owed_at, cooldown, forget_after)
       = (s.open, s.told, s.reports, s.recent_events, coalesce(p_facts, '{}'), s.first_at, now(), s.owed, s.owed_at, s.cooldown, s.forget_after)
   where x.category = p_category and x.subject = p_subject;
  if s.owed is null then return jsonb_build_object('status', 'held', 'reason', case when s.told then 'told' else 'threshold' end); end if;
  return private.take_admin_alert(p_category, p_subject);
end;
$$;
comment on function public.report_admin_alert(text, text, text, text, jsonb, jsonb, boolean) is
  'Service role: an operational failure, its end, or one new thing for the administrator. Answers send with a delivery to finish, or off, held, known or nothing. It stores checked facts only, never a text.';

create function public.claim_admin_alert(p_categories text[], p_on_by_default text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  s record;
  v_taken jsonb;
begin
  perform private.lock_admin_alerts();
  if not private.admin_alerts_on('pushover', false) then return jsonb_build_object('status', 'off', 'reason', 'channel'); end if;
  for s in select x.category, x.subject from private.admin_alert_states x where x.owed_at <= now() and x.category = any (p_categories) order by x.owed_at, x.category, x.subject limit 50 loop
    if not private.admin_alerts_on(s.category, s.category = any (p_on_by_default)) then
      delete from private.admin_alert_states x where x.category = s.category and x.subject = s.subject;
      continue;
    end if;
    v_taken := private.take_admin_alert(s.category, s.subject);
    if v_taken ->> 'status' <> 'nothing' then return v_taken; end if;
  end loop;
  return jsonb_build_object('status', 'nothing');
end;
$$;
comment on function public.claim_admin_alert(text[], text[]) is
  'Service role: the oldest administrator alert that is owed and due, claimed for one attempt, or why none goes now.';

create function public.finish_admin_alert(p_delivery bigint, p_status text, p_failure text, p_request text)
returns boolean
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
begin
  if p_status is null or p_status not in ('sent', 'failed', 'unknown') then
    raise exception using errcode = '22023', message = 'An attempt ends as sent, failed or unknown.';
  end if;
  perform private.lock_admin_alerts();
  return private.settle_admin_alert(p_delivery, p_status, p_failure, p_request);
end;
$$;
comment on function public.finish_admin_alert(bigint, text, text, text) is
  'Service role: how one attempt ended. Once for each; what was not accepted is owed again later.';

create function public.admin_alert_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_last private.admin_alert_deliveries;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage administrator alerts.';
  end if;
  select * into v_last from private.admin_alert_deliveries x order by x.id desc limit 1;
  return jsonb_build_object(
    'switches', (select coalesce(jsonb_object_agg(x.name, x.enabled), '{}') from private.admin_alert_switches x),
    'last_sent_at', (select max(x.finished_at) from private.admin_alert_deliveries x where x.status = 'sent'),
    'last_day', (select coalesce(jsonb_object_agg(x.status, x.n), '{}') from (select y.status, count(*) n from private.admin_alert_deliveries y
                   where y.requested_at > now() - interval '24 hours' group by y.status) x),
    'waiting', (select count(*) from private.admin_alert_states x where x.owed is not null),
    'paused_until', case when v_last.failure in ('rejected', 'quota') and v_last.finished_at > now() - interval '1 hour' then v_last.finished_at + interval '1 hour' end,
    'deliveries', (select coalesce(jsonb_agg(jsonb_build_object('category', x.category, 'subject', x.subject, 'stage', x.stage, 'status', x.status, 'failure', x.failure,
                                                                'requested_at', x.requested_at, 'finished_at', x.finished_at) order by x.id desc), '[]')
                     from (select * from private.admin_alert_deliveries y order by y.id desc limit 20) x));
end;
$$;
comment on function public.admin_alert_status() is
  'Administrators: what is turned on, the newest attempts with their outcome, and what is waiting. No key, recipient or text exists here.';

create function public.set_admin_alert_switch(p_name text, p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage administrator alerts.';
  end if;
  if p_name is null or p_name !~ '^[a-z][a-z_]{1,39}$' or p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose a category and on or off.';
  end if;
  perform private.lock_admin_alerts();
  select x.enabled into v_before from private.admin_alert_switches x where x.name = p_name;
  if v_before is not distinct from p_enabled then return jsonb_build_object('status', 'unchanged', 'enabled', p_enabled); end if;
  insert into private.admin_alert_switches as x (name, enabled, changed_by) values (p_name, p_enabled, (select auth.uid()))
  on conflict (name) do update set enabled = excluded.enabled, changed_at = now(), changed_by = excluded.changed_by;
  if not p_enabled then
    -- What was wrong or new then is not told later; it is reported again if it lasts.
    delete from private.admin_alert_states x where p_name in ('pushover', x.category);
  end if;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting', md5('admin_alerts:' || p_name)::uuid,
            case when p_name = 'pushover' then 'Pushover alerts' else 'Pushover alerts: ' || replace(p_name, '_', ' ') end, 'updated',
            jsonb_build_object('alerts', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$$;
comment on function public.set_admin_alert_switch(text, boolean) is
  'Administrators: turns the Pushover channel (pushover) or one alert category on or off, with an entry in the audit log.';

create function public.claim_admin_alert_test()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamp with time zone;
  v_id bigint;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage administrator alerts.';
  end if;
  perform private.lock_admin_alerts();
  select max(x.requested_at) into v_last from private.admin_alert_deliveries x where x.stage = 'test';
  if v_last > now() - interval '1 minute' then
    return jsonb_build_object('status', 'held', 'retry_after', greatest(1, ceil(extract(epoch from v_last + interval '1 minute' - now())))::integer);
  end if;
  insert into private.admin_alert_deliveries (stage) values ('test') returning id into v_id;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting', md5('admin_alerts:pushover')::uuid, 'Pushover alerts', 'updated', '{"alert_test": {"from": null, "to": true}}');
  return jsonb_build_object('status', 'send', 'delivery', v_id);
end;
$$;
comment on function public.claim_admin_alert_test() is
  'Administrators: claims one test message, at most one a minute for all together, with an entry in the audit log. It works while the channel is off, so that it can be tried before.';

revoke all on function private.lock_admin_alerts(), private.admin_alerts_on(text, boolean), private.settle_admin_alert(bigint, text, text, text), private.take_admin_alert(text, text),
  public.report_admin_alert(text, text, text, text, jsonb, jsonb, boolean), public.claim_admin_alert(text[], text[]),
  public.finish_admin_alert(bigint, text, text, text), public.admin_alert_status(), public.set_admin_alert_switch(text, boolean), public.claim_admin_alert_test()
  from public, anon, authenticated, service_role;
grant execute on function public.report_admin_alert(text, text, text, text, jsonb, jsonb, boolean), public.claim_admin_alert(text[], text[]),
  public.finish_admin_alert(bigint, text, text, text) to service_role;
grant execute on function public.admin_alert_status(), public.set_admin_alert_switch(text, boolean), public.claim_admin_alert_test() to authenticated;

-- Carriage-return guard (DR-144). Every incremental migration ends with this block, unchanged, just before its `commit;`.
-- It refuses the whole migration if a function this transaction created or replaced holds a carriage return: from a file
-- saved with CRLF endings, or from a paste into the SQL editor (how MIG-061 reached V2 Prod, DR-336). Functions written
-- by earlier transactions are not looked at.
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
