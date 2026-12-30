-- MIG-173 (V2.3.7): suspended accounts, planned deletions, confirmation codes and appeals (FT-0022, DEC-1051, DEC-1052, DEC-1068, DEC-1073).
--
-- What an account may be, besides active:
--   suspended          by a full administrator. Auth refuses every sign-in (auth.users.banned_until), all sessions are deleted, and a token issued before
--                      is refused by the database, also after the suspension is lifted (private.session_cutoffs).
--   planned deletion   by the member (a code from their email) or by a full administrator. 14 days. The member can sign in, but the database answers
--                      nothing except their own state, keeping the account, one appeal, and the export of their own data. Others do not see them.
-- private.account_is_active() is false for both, so private.is_member() and every policy and function that asks it refuse them. The application reads the
-- same from auth.users.raw_app_meta_data.account = 'leaving', which only the database writes.
--
-- An appeal is about one decision of an administrator. It opens nothing by itself. While an appeal against a deletion is open, that deletion waits; after
-- the answer at least 7 days are left. A suspended member has no session: they prove their address with a code and get a pass of 30 minutes that can only
-- read the state of the account, send the appeal, and keep an account they had themselves planned to delete.
--
-- The deletion itself is MIG-174. Nothing here deletes anything of a member.
--
-- Compatibility: additive. Without a row in the new tables every check answers as before, and the previous application works unchanged.
-- Rollback: lift every suspension and stop every deletion with the functions below, drop the policies "..._hide_leaving", create the replaced functions and
-- the view from their earlier files again (private.is_member, private.account_is_active, private.list_registration_members, public.member_badges, public.member_hall_of_fame,
-- public.show_sets_of_the_night, public.show_attendance_public_summary), then drop the new functions and tables.
begin;
set local lock_timeout = '5s';

create table private.account_suspensions (
  user_id      uuid not null references auth.users (id) on delete cascade,
  id           uuid not null default gen_random_uuid(),
  suspended_at timestamp with time zone not null default now(),
  suspended_by uuid references auth.users (id) on delete set null,
  reason       text not null,
  constraint account_suspensions_pkey primary key (user_id),
  constraint account_suspensions_id_key unique (id),
  constraint account_suspensions_reason check (reason = btrim(reason) and char_length(reason) between 1 and 300)
);
create index account_suspensions_suspended_by on private.account_suspensions (suspended_by) where suspended_by is not null;
comment on table private.account_suspensions is
  'Accounts a full administrator has suspended, and why. The reason is for full administrators; the member is not told it. No API role has any right on it.';

create table private.account_deletions (
  user_id       uuid not null references auth.users (id) on delete cascade,
  id            uuid not null default gen_random_uuid(),
  by_member     boolean not null,
  planned_at    timestamp with time zone not null default now(),
  due_at        timestamp with time zone not null,
  planned_by    uuid references auth.users (id) on delete set null,
  reason        text,
  feedback      text,
  reminded_at   timestamp with time zone,
  reminder_fails smallint not null default 0,
  failed_at     timestamp with time zone,
  failure       text,
  export_sha256 text,
  export_until  timestamp with time zone,
  constraint account_deletions_pkey primary key (user_id),
  constraint account_deletions_id_key unique (id),
  constraint account_deletions_due check (due_at > planned_at),
  constraint account_deletions_reason check (case when by_member then reason is null else reason = btrim(reason) and char_length(reason) between 1 and 300 end),
  constraint account_deletions_feedback check (feedback is null or (by_member and feedback = btrim(feedback) and char_length(feedback) between 1 and 300)),
  constraint account_deletions_export check ((export_sha256 is null) = (export_until is null)),
  constraint account_deletions_failure check ((failed_at is null) = (failure is null))
);
create index account_deletions_planned_by on private.account_deletions (planned_by) where planned_by is not null;
create index account_deletions_due_at on private.account_deletions (due_at);
comment on table private.account_deletions is
  'Accounts that are planned to be deleted, one row until the account goes or is kept. feedback is what the member said on leaving: nobody reads it here, and it is kept without them only once the account is gone. failed_at, failure: the scheduled job could not delete it; the kind of error and the table, nothing of the person. export_*: the one-time key with which the server reads the member''s own data for a download.';

create table private.session_cutoffs (
  user_id  uuid not null references auth.users (id) on delete cascade,
  ended_at timestamp with time zone not null,
  constraint session_cutoffs_pkey primary key (user_id)
);
comment on table private.session_cutoffs is
  'Accounts whose sessions were ended by a suspension or a planned deletion, and when. For them the database asks whether the session of a token still exists: a token stays valid until it expires (at most an hour), a session that was ended does not.';

create table private.account_codes (
  id           uuid not null default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  session_id   uuid not null,
  network      text,
  action       text not null,
  code_sha256  text not null,
  attempts     smallint not null default 0,
  sent_at      timestamp with time zone not null default now(),
  expires_at   timestamp with time zone not null,
  used_at      timestamp with time zone,
  pass_sha256  text,
  pass_until   timestamp with time zone,
  constraint account_codes_pkey primary key (id),
  constraint account_codes_action check (action in ('delete', 'appeal', 'connect', 'remove')),
  constraint account_codes_network check (network is null or (action = 'appeal' and network ~ '^[0-9a-f]{64}$')),
  constraint account_codes_pass check ((pass_sha256 is null) = (pass_until is null) and (pass_sha256 is null or action = 'appeal')),
  constraint account_codes_hashes check (code_sha256 ~ '^[0-9a-f]{64}$' and (pass_sha256 is null or pass_sha256 ~ '^[0-9a-f]{64}$'))
);
create index account_codes_user on private.account_codes (user_id, action, sent_at desc);
create index account_codes_sent_at on private.account_codes (sent_at);
create unique index account_codes_pass_key on private.account_codes (pass_sha256) where pass_sha256 is not null;
comment on table private.account_codes is
  'Codes sent to the confirmed address of an account before something that cannot be taken back. Only hashes. A code belongs to one member, one action and the session that asked; 10 minutes, five attempts, once. An appeal has no session: session_id is a random number of the browser that asked, network a keyed hash of where it came from, kept for a day; its code gives a pass of 30 minutes.';

create table private.account_appeals (
  id          uuid not null default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  about       text not null,
  decision_id uuid not null,
  message     text not null,
  state       text not null default 'open',
  sent_at     timestamp with time zone not null default now(),
  answer      text,
  answered_by uuid references auth.users (id) on delete set null,
  answered_at timestamp with time zone,
  reminded_at timestamp with time zone,
  constraint account_appeals_pkey primary key (id),
  constraint account_appeals_about check (about in ('suspension', 'deletion')),
  constraint account_appeals_state check (state in ('open', 'resolved', 'declined')),
  constraint account_appeals_message check (message = btrim(message) and char_length(message) between 1 and 1000),
  constraint account_appeals_answer check (answer is null or (answer = btrim(answer) and char_length(answer) between 1 and 1000)),
  constraint account_appeals_answered check ((state = 'open') = (answered_at is null))
);
create unique index account_appeals_one_open on private.account_appeals (user_id) where state = 'open';
create index account_appeals_user on private.account_appeals (user_id, sent_at desc);
create index account_appeals_answered_by on private.account_appeals (answered_by) where answered_by is not null;
comment on table private.account_appeals is
  'What a member writes against their suspension or against a deletion an administrator planned, and the answer. Full administrators only; never mixed with corrections. It goes with the account.';

create table private.account_functions (
  name  text not null,
  is_on boolean not null default false,
  constraint account_functions_pkey primary key (name),
  constraint account_functions_known check (name in ('deletion', 'linking', 'picture_cleanup'))
);
insert into private.account_functions (name) values ('deletion') on conflict (name) do nothing;
insert into private.account_functions (name) values ('linking') on conflict (name) do nothing;
insert into private.account_functions (name) values ('picture_cleanup') on conflict (name) do nothing;
comment on table private.account_functions is
  'Functions that are finished but wait for the owner: planning and carrying out deletions, connecting sign-in methods, deleting unused pictures. All off. Turned on only in the database, by whoever operates it; no screen and no API role can.';

-- What a restored backup has to be told. The scheduled job copies each row to the private file store, so that it outlives the database.
create table private.deletion_records (
  user_sha256 text not null,
  state       text not null,
  by_member   boolean not null,
  due_at      timestamp with time zone,
  noted_at    timestamp with time zone not null default clock_timestamp(),
  written_at  timestamp with time zone,
  constraint deletion_records_pkey primary key (user_sha256),
  constraint deletion_records_state check (state in ('planned', 'stopped', 'done')),
  constraint deletion_records_hash check (user_sha256 ~ '^[0-9a-f]{64}$')
);
comment on table private.deletion_records is
  'For each account that was planned to be deleted: a hash of its number, planned, stopped or done, and when. No name and no address. written_at: copied outside the database. Nothing is deleted before its plan has been copied.';

alter table private.account_functions enable row level security;
alter table private.deletion_records enable row level security;
alter table private.account_suspensions enable row level security;
alter table private.account_deletions enable row level security;
alter table private.session_cutoffs enable row level security;
alter table private.account_codes enable row level security;
alter table private.account_appeals enable row level security;
revoke all on table private.account_suspensions, private.account_deletions, private.session_cutoffs, private.account_codes, private.account_appeals, private.account_functions, private.deletion_records
  from public, anon, authenticated, service_role;

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist', 'venue', 'secret_badge',
  'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation', 'member_history', 'account_consolidation', 'discord_configuration', 'timetable',
  'feature_setting', 'data_import', 'data_export', 'member_permissions', 'administrator', 'feature_access', 'correction', 'account', 'account_appeal'));

-- ---- Who may do what ------------------------------------------------------------------------------------------------------------------------

create or replace function private.account_is_active(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not exists (select 1 from auth.users u where u.id = p_user and u.banned_until > statement_timestamp())
     and not exists (select 1 from private.account_consolidations c
                      where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'))
     and not exists (select 1 from private.account_suspensions s where s.user_id = p_user)
     and not exists (select 1 from private.account_deletions d where d.user_id = p_user);
$function$;

create function private.is_leaving(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from private.account_deletions d where d.user_id = p_user) $$;
comment on function private.is_leaving(uuid) is 'Whether this account is planned to be deleted. Other members do not see it: every function that returns other members asks this.';
revoke all on function private.is_leaving(uuid) from public, anon, authenticated, service_role;

create function private.leaving_member_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$ select coalesce(array_agg(d.user_id), '{}'::uuid[]) from private.account_deletions d $$;
comment on function private.leaving_member_ids() is 'The accounts planned to be deleted, for the policies that hide them. The private schema is not reachable through the API.';
revoke all on function private.leaving_member_ids() from public, anon, authenticated, service_role;
grant execute on function private.leaving_member_ids() to authenticated;

-- plpgsql, so that a database without Supabase's sessions table can be installed.
create function private.session_is_open(p_user uuid, p_session uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$ begin return exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = p_user); end; $$;
revoke all on function private.session_is_open(uuid, uuid) from public, anon, authenticated, service_role;

-- An ordinary session of a member whose account was not suspended or joined to another. Once sessions of an account were ended, only one that still exists counts.
create function private.is_account_holder()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and private.has_primary_session()
     and exists (select 1 from public.profiles p where p.id = auth.uid())
     and not exists (select 1 from auth.users u where u.id = auth.uid() and u.banned_until > statement_timestamp())
     and not exists (select 1 from private.account_suspensions s where s.user_id = auth.uid())
     and not exists (select 1 from private.account_consolidations c where c.secondary_sha256 = encode(sha256(convert_to(auth.uid()::text, 'UTF8')), 'hex'))
     and (not exists (select 1 from private.session_cutoffs c where c.user_id = auth.uid())
          or private.session_is_open(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid))
$$;
comment on function private.is_account_holder() is
  'The caller is signed in to their own account, which may be planned to be deleted. Only for what such a member may still do; everything else asks private.is_member().';
revoke all on function private.is_account_holder() from public, anon, authenticated, service_role;

-- The server's one-time key for the download of a member who is leaving. The key never reaches the browser, so the member's own token opens nothing.
create function private.export_is_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.account_deletions d
                  where d.user_id = auth.uid() and d.export_until > statement_timestamp()
                    and d.export_sha256 = encode(sha256(convert_to(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-show-tracker-export', ''), 'UTF8')), 'hex'))
$$;
revoke all on function private.export_is_open() from public, anon, authenticated, service_role;

create or replace function private.is_member()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.is_account_holder() and (private.account_is_active(auth.uid()) or private.export_is_open());
$function$;

-- ---- What others see ------------------------------------------------------------------------------------------------------------------------

create policy profiles_hide_leaving on public.profiles as restrictive for select to authenticated
  using (id is null or id = (select auth.uid()) or not (id = any ((select private.leaving_member_ids())::uuid[])));
create policy member_usernames_hide_leaving on public.member_usernames as restrictive for select to authenticated
  using (user_id is null or user_id = (select auth.uid()) or not (user_id = any ((select private.leaving_member_ids())::uuid[])));
create policy rsvps_hide_leaving on public.rsvps as restrictive for select to authenticated
  using (user_id is null or user_id = (select auth.uid()) or not (user_id = any ((select private.leaving_member_ids())::uuid[])));
create policy rsvp_guests_hide_leaving on public.rsvp_guests as restrictive for select to authenticated
  using (user_id is null or user_id = (select auth.uid()) or not (user_id = any ((select private.leaving_member_ids())::uuid[])));
create policy show_ticket_status_hide_leaving on public.show_ticket_status as restrictive for select to authenticated
  using (user_id is null or user_id = (select auth.uid()) or not (user_id = any ((select private.leaving_member_ids())::uuid[])));
create policy user_artists_hide_leaving on public.user_artists as restrictive for select to authenticated
  using (user_id is null or user_id = (select auth.uid()) or not (user_id = any ((select private.leaving_member_ids())::uuid[])));
create policy companion_arrivals_hide_leaving on public.companion_arrivals as restrictive for select to authenticated
  using (user_id is null or user_id = (select auth.uid()) or not (user_id = any ((select private.leaving_member_ids())::uuid[])));
create policy companion_set_picks_hide_leaving on public.companion_set_picks as restrictive for select to authenticated
  using (user_id is null or user_id = (select auth.uid()) or not (user_id = any ((select private.leaving_member_ids())::uuid[])));
create policy show_schedule_edits_hide_leaving on public.show_schedule_edits as restrictive for select to authenticated
  using (edited_by is null or edited_by = (select auth.uid()) or not (edited_by = any ((select private.leaving_member_ids())::uuid[])));

create or replace function public.show_sets_of_the_night(p_show_id uuid)
 RETURNS TABLE(user_id uuid, entry_ids uuid[], state text, label text, chosen_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.user_id, v.entry_ids, v.state, v.label, v.updated_at
    from (select t.user_id, t.entry_ids, t.label, t.updated_at, private.set_of_the_night_state(t.user_id, t.show_id, t.entry_ids) as state
            from public.sets_of_the_night t
            join public.shows s on s.id = t.show_id and s.recycled_at is null
           where t.show_id = p_show_id and (select private.feature_open('set_of_the_night')) and not private.is_leaving(t.user_id)
             and (t.user_id = (select auth.uid()) or (select private.is_admin()) or private.member_has_feature('set_of_the_night', t.user_id))) v
   where v.state = 'current' or v.user_id = (select auth.uid())
   order by v.updated_at, v.user_id
$function$;

create or replace function public.member_badges(p_member uuid)
 RETURNS TABLE(badge_key text, scope_year integer, unlocked_at timestamp with time zone, secret_kind text, secret_name text, secret_description text, secret_image_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with earned as (
    select b.badge_key, b.scope_year, b.unlocked_at, b.metadata
    from public.user_badges b
    where (select private.is_member()) and (select private.feature_open('badges'))
      and (p_member = (select auth.uid()) or (select private.is_admin()) or private.member_has_feature('badges', p_member))
      and b.user_id = p_member
      and exists (select 1 from public.profiles p where p.id = p_member) and not private.is_leaving(p_member)
  )
  select e.badge_key, e.scope_year, e.unlocked_at, null::text, null::text, null::text, null::text
  from earned e
  where e.badge_key in (select r.key from private.badge_registry() r where r.status in ('active', 'superseded'))
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'artist', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on d.key = e.badge_key and (d.scope = 'year') = (e.scope_year is not null)
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'merch', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on e.badge_key = private.secret_twin_key(d.key) and e.scope_year is null
  order by 3 desc, 1, 2 nulls first;
$function$;

create or replace function public.member_hall_of_fame(p_member uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.hall_of_fame_kept(m.user_id, m.hall_of_fame)
    from public.member_preferences m
   where m.user_id = p_member and (select private.feature_open('top_picks')) and not private.is_leaving(p_member)
     and (p_member = (select auth.uid()) or (select private.is_admin()) or private.member_has_feature('top_picks', p_member))
$function$;

create or replace view public.show_attendance_public_summary with (security_invoker = false) as
 SELECT r.show_id,
    (count(*))::integer AS going_count,
    COALESCE(array_agg(p.display_name ORDER BY r.updated_at, r.id) FILTER (WHERE COALESCE(m.share_attendance_names, true)), '{}'::text[]) AS shared_names
   FROM (((public.rsvps r
     JOIN public.shows sh ON (((sh.id = r.show_id) AND (sh.recycled_at IS NULL))))
     JOIN public.profiles p ON ((p.id = r.user_id)))
     LEFT JOIN public.member_preferences m ON ((m.user_id = r.user_id)))
  WHERE ((r.status = 'going'::text) AND (r.user_id IS NOT NULL) AND (NOT (EXISTS ( SELECT 1
           FROM auth.users u
          WHERE ((u.id = r.user_id) AND (u.banned_until > statement_timestamp()))))) AND (NOT (EXISTS ( SELECT 1
           FROM private.account_consolidations c
          WHERE (c.secondary_sha256 = encode(sha256(convert_to((r.user_id)::text, 'UTF8'::name)), 'hex'::text)))))
    AND (NOT (EXISTS ( SELECT 1 FROM private.account_suspensions s WHERE (s.user_id = r.user_id))))
    AND (NOT (EXISTS ( SELECT 1 FROM private.account_deletions d WHERE (d.user_id = r.user_id)))))
  GROUP BY r.show_id;

-- ---- Two accounts into one ------------------------------------------------------------------------------------------------------------------

-- Joining is refused while either account is suspended or planned to be deleted: the job would delete everything that was moved.
create or replace function private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  a         public.profiles;
  b         public.profiles;
  v_blocked text;
  v_done    private.account_consolidations;
begin
  if p_canonical is null or p_secondary is null or p_canonical = p_secondary then
    return jsonb_build_object('status', 'same_account');
  end if;
  select * into v_done from private.account_consolidations c
   where c.canonical_user_id = p_canonical and c.secondary_sha256 = encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex');
  if found then
    return jsonb_build_object('status', 'already_consolidated', 'consolidation_id', v_done.id, 'counts', v_done.counts);
  end if;
  select * into a from public.profiles p where p.id = p_canonical;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'canonical'); end if;
  select * into b from public.profiles p where p.id = p_secondary;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'secondary'); end if;

  v_blocked := case
    when exists (select 1 from private.account_deletions x where x.user_id in (p_canonical, p_secondary)) then 'deletion_is_planned'
    when exists (select 1 from private.account_suspensions x where x.user_id in (p_canonical, p_secondary)) then 'account_is_suspended'
    when exists (select 1 from public.app_admins x where x.user_id = p_secondary) then 'secondary_is_administrator'
    when exists (select 1 from auth.users u where u.id in (p_canonical, p_secondary) and (u.email_confirmed_at is null or u.is_anonymous)) then 'email_not_verified'
    when exists (select 1 from auth.users u where u.id = p_canonical and u.banned_until > now()) then 'canonical_is_frozen'
    when not exists (select 1 from auth.users u where u.id = p_secondary and u.banned_until > now()) then 'secondary_not_frozen'
    -- A frozen account cannot sign in or refresh, but a token issued before stays valid until it expires (at most one hour).
    when exists (select 1 from auth.sessions s where s.user_id = p_secondary
                  and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC') > now() - interval '1 hour') then 'recent_session'
    when (p_adopt_photo and (a.avatar_url is not null or b.avatar_url is null)) or (p_adopt_bio and (a.bio is not null or b.bio is null)) then 'nothing_to_adopt'
  end;

  return jsonb_build_object(
    'status', 'ok',
    'blocked', v_blocked,
    'confirm_with', format('keep %s retire %s', lower(coalesce(a.username, btrim(a.display_name))), lower(coalesce(b.username, btrim(b.display_name)))),
    'choices', jsonb_build_object('adopt_photo', p_adopt_photo, 'adopt_bio', p_adopt_bio),
    'offer', jsonb_build_object('photo', a.avatar_url is null and b.avatar_url is not null, 'bio', a.bio is null and b.bio is not null),
    'rsvps', jsonb_build_object(
      'secondary', (select count(*) from public.rsvps x where x.user_id = p_secondary),
      'both_answered', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary),
      'secondary_wins', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
                          where x.user_id = p_secondary and coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'))),
    'tickets', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_status x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'ticket_details', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_private x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_private x join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'attendance_choices', jsonb_build_object(
      'secondary', (select count(*) from public.show_attendance_selections x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_attendance_selections x join public.show_attendance_selections y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'expenses', jsonb_build_object(
      'secondary', (select count(*) from public.show_costs x where x.user_id = p_secondary),
      'possible_duplicates', (select count(*) from public.show_costs x where x.user_id = p_secondary and exists (
          select 1 from public.show_costs y where y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
             and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')))),
    'merchandise', jsonb_build_object(
      'secondary', (select count(*) from public.merch_items x where x.user_id = p_secondary),
      'images', (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_secondary)),
    'artists', jsonb_build_object(
      'secondary', (select count(*) from public.user_artists x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_artists x join public.user_artists y on y.artist_id = x.artist_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'achievements', jsonb_build_object(
      'secondary', (select count(*) from public.user_badges x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
                 and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0) where x.user_id = p_secondary)),
    -- WS-Q (MIG-099): the member-owned tables added in V2.2, counts only. Nothing here is dropped without being named: a goal that is
    -- not kept (the same goal with another target, or beyond the 12-goal limit) stays in the consolidation archive.
    'goals', jsonb_build_object(
      'secondary', (select count(*) from public.member_goals x where x.user_id = p_secondary),
      'identical', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target),
      'same_period_other_target', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target),
      'beyond_limit', greatest(
        (select count(*) from public.member_goals x where x.user_id = p_secondary and not exists (
            select 1 from public.member_goals y where y.user_id = p_canonical and y.kind = x.kind
               and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
               and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end))
        - greatest(12 - (select count(*) from public.member_goals y where y.user_id = p_canonical), 0), 0),
      -- One goal per kind, artist and period is the rule (member_goals_one_each). Said in words, so the preview explains the outcome.
      'explanation', concat_ws(' ',
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target) > 0
          then 'A goal of the retired account has the same kind, artist and period as a goal of the kept account with another target. A member keeps one such goal, so the kept account''s target stands and the other goal is saved, with its target, in the archive.' end,
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target) > 0
          then 'Identical goals are kept once.' end)),
    'bucket_list', jsonb_build_object(
      'secondary', (select count(*) from public.artist_bucket_list x where x.user_id = p_secondary),
      'both', (select count(*) from public.artist_bucket_list x join public.artist_bucket_list y on y.user_id = p_canonical and y.artist_id = x.artist_id where x.user_id = p_secondary),
      'earlier', (select count(*) from public.artist_bucket_history x where x.user_id = p_secondary)),
    'explore_progress', jsonb_build_object(
      'secondary', (select count(*) from public.explore_progress x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key where x.user_id = p_secondary),
      'secondary_ahead', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
                           where x.user_id = p_secondary and x.revision > y.revision)),
    'explore_dismissal', jsonb_build_object(
      'secondary', (select count(*) from public.explore_home_dismissal x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_home_dismissal x join public.explore_home_dismissal y on y.user_id = p_canonical where x.user_id = p_secondary)),
    'arrivals', jsonb_build_object(
      'secondary', (select count(*) from public.companion_arrivals x where x.user_id = p_secondary),
      'both', (select count(*) from public.companion_arrivals x join public.companion_arrivals y on y.user_id = p_canonical and y.show_id = x.show_id where x.user_id = p_secondary)),
    -- Rights are not carried over (DEC-1019): said before, so that they can be given again on purpose.
    'permissions', jsonb_build_object(
      'secondary', (select count(*) from private.admin_permissions x where x.user_id = p_secondary),
      'explanation', case when exists (select 1 from private.admin_permissions x where x.user_id = p_secondary)
        then 'The permissions of the retired account are taken away and not handed on.' else '' end),
    'feature_access', (select count(*) from private.feature_access x where x.user_id = p_secondary
      and not exists (select 1 from private.feature_access y where y.user_id = p_canonical and y.feature = x.feature)),
    'corrections', (select count(*) from private.correction_requests x where x.requester = p_secondary),
    'historical_identities', (select count(*) from public.legacy_identities x where x.user_id = p_secondary),
    'usernames_retired', (select count(*) from public.member_usernames x where x.user_id = p_secondary),
    -- What a later Remove member of the duplicate would anonymise, and approvals that only its address could claim.
    'secondary_invitations_used', (select count(*) from public.invitations i where i.used_by = p_secondary),
    'secondary_audit_events', (select count(*) from private.audit_events e where e.actor_id = p_secondary),
    'secondary_pending_approvals', (select count(*) from public.invitations i
        join public.invitation_legacy_identities l on l.invitation_id = i.id
        join public.legacy_identities li on li.id = l.legacy_identity_id and li.user_id is null
        join auth.users u on lower(u.email) = i.email and u.id = p_secondary
       where i.revoked_at is null),
    'state', private.consolidation_fingerprint(p_canonical) || private.consolidation_fingerprint(p_secondary));
end;
$function$;

create function private.function_is_on(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select f.is_on from private.account_functions f where f.name = p_name), false) $$;
revoke all on function private.function_is_on(text) from public, anon, authenticated, service_role;

create function public.account_functions()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select jsonb_build_object('deletion', private.function_is_on('deletion'), 'linking', private.function_is_on('linking')) $$;
comment on function public.account_functions() is 'Which account functions are turned on, so that a page offers only those. Every function asks again.';

-- ---- Shared steps ---------------------------------------------------------------------------------------------------------------------------

-- Ends every session of an account, except one that is kept.
create function private.end_sessions(p_user uuid, p_keep uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.sessions s where s.user_id = p_user and s.id is distinct from p_keep;
  insert into private.session_cutoffs (user_id, ended_at) values (p_user, clock_timestamp())
    on conflict (user_id) do update set ended_at = excluded.ended_at;
end;
$$;
revoke all on function private.end_sessions(uuid, uuid) from public, anon, authenticated, service_role;

create function private.audit_account(p_user uuid, p_changes jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'account', p_user, coalesce((select nullif(btrim(p.display_name), '') from public.profiles p where p.id = p_user), 'Member'), 'updated', p_changes)
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_changes.changes || excluded.changes
$$;
revoke all on function private.audit_account(uuid, jsonb) from public, anon, authenticated, service_role;

-- Locks an account another administrator, the member or the scheduled job may be changing at this moment. Always the first step.
create function private.lock_account(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from auth.users u where u.id = p_user and not u.is_anonymous for update;
  return found and exists (select 1 from public.profiles p where p.id = p_user);
end;
$$;
revoke all on function private.lock_account(uuid) from public, anon, authenticated, service_role;

-- Who may act on an account: a full administrator, never on themselves, never on another full administrator. Checked again after the wait for the lock.
create function private.require_account_admin(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only full administrators can change an account.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.member_removal', 0));
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Only full administrators can change an account.';
  end if;
  if p_user is null or not private.lock_account(p_user) then
    raise exception using errcode = 'P0002', message = 'Member not found.', hint = 'not_found';
  end if;
  if p_user = auth.uid() then
    raise exception using errcode = '23503', message = 'You cannot do this to your own account.', hint = 'self';
  end if;
  if exists (select 1 from public.app_admins a where a.user_id = p_user) then
    raise exception using errcode = '23503', message = 'A full administrator cannot be suspended or deleted. Their role has to be removed first.', hint = 'administrator';
  end if;
end;
$$;
revoke all on function private.require_account_admin(uuid) from public, anon, authenticated, service_role;

-- The last full administrator stays one, whichever way the row would go.
create function private.keep_last_administrator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.last_administrator', 0));
  if not exists (select 1 from public.app_admins a) and exists (select 1 from gone) then
    raise exception using errcode = '23503', message = 'The last full administrator cannot be removed.', hint = 'last_admin';
  end if;
  return null;
end;
$$;
revoke all on function private.keep_last_administrator() from public, anon, authenticated, service_role;
create trigger app_admins_keep_last after delete on public.app_admins referencing old table as gone for each statement execute function private.keep_last_administrator();

-- And nobody becomes one while the account is suspended or planned to be deleted.
create function private.require_open_administrator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_account(new.user_id);
  if exists (select 1 from private.account_suspensions s where s.user_id = new.user_id) or exists (select 1 from private.account_deletions d where d.user_id = new.user_id) then
    raise exception using errcode = '23503', message = 'This account is suspended or planned to be deleted. End that first.', hint = 'account_not_open';
  end if;
  return new;
end;
$$;
revoke all on function private.require_open_administrator() from public, anon, authenticated, service_role;
create trigger app_admins_open_account before insert or update of user_id on public.app_admins for each row execute function private.require_open_administrator();

-- One appeal at a time, whichever decision it is about. While it is open nothing of the person is deleted.
create function private.appeal_is_open(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from private.account_appeals a where a.user_id = p_user and a.state = 'open') $$;
revoke all on function private.appeal_is_open(uuid) from public, anon, authenticated, service_role;

-- What an administrator sees of an account that is not simply active; null when it is.
create function private.account_condition(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(jsonb_strip_nulls(jsonb_build_object(
    'suspended_at', (select s.suspended_at from private.account_suspensions s where s.user_id = p_user),
    'deletion', (select jsonb_build_object('due_at', d.due_at, 'by_member', d.by_member,
                   'waits', private.appeal_is_open(p_user), 'failed', case when d.failed_at is not null then true end)
                   from private.account_deletions d where d.user_id = p_user),
    'appeal', (select a.id from private.account_appeals a where a.user_id = p_user and a.state = 'open'),
    'joined', case when exists (select 1 from private.account_consolidations c where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex')) then true end)), '{}'::jsonb)
$$;
revoke all on function private.account_condition(uuid) from public, anon, authenticated, service_role;

create or replace function private.list_registration_members(p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'Invalid member list offset.';
  end if;

  return (
    with members as (
      select p.id, p.display_name, p.username, p.avatar_url, p.created_at as joined_at,
        u.last_sign_in_at, u.email_confirmed_at is not null as email_verified,
        a.user_id is not null as is_admin,
        private.account_condition(p.id) as condition,
        p.id = (select auth.uid()) as is_self
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.app_admins a on a.user_id = p.id
      where not u.is_anonymous
      order by p.created_at desc, p.id desc
      limit 26 offset p_offset
    ), page as (
      select m.*, coalesce((
        select jsonb_agg(distinct i.provider order by i.provider)
        from auth.identities i
        where i.user_id = m.id and i.provider in ('email', 'google', 'discord')
      ), '[]'::jsonb) as providers
      from members m
      order by m.joined_at desc, m.id desc
      limit 25
    )
    select jsonb_build_object(
      'has_more', (select count(*) > 25 from members),
      'members', coalesce(jsonb_agg(to_jsonb(page) order by joined_at desc, id desc), '[]'::jsonb)
    )
    from page
  );
end;
$function$;

-- ---- Codes from an email --------------------------------------------------------------------------------------------------------------------

-- Notes a new code and says where to send it. At most five in an hour for a member and an action. It replaces only an earlier code of the same session, so that
-- nobody else's request can end it.
create function private.issue_code(p_user uuid, p_session uuid, p_action text, p_code_sha256 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_first timestamp with time zone;
  v_count integer;
begin
  select min(c.sent_at), count(*) into v_first, v_count from private.account_codes c
   where c.user_id = p_user and c.action = p_action and c.sent_at > now() - interval '1 hour';
  if v_count >= 5 then
    return jsonb_build_object('status', 'wait', 'seconds', greatest(1, ceil(extract(epoch from v_first + interval '1 hour' - now())))::integer);
  end if;
  update private.account_codes c set expires_at = now() where c.user_id = p_user and c.action = p_action and c.session_id = p_session and c.used_at is null and c.expires_at > now();
  insert into private.account_codes (user_id, session_id, action, code_sha256, expires_at) values (p_user, p_session, p_action, p_code_sha256, now() + interval '10 minutes');
  return (select jsonb_build_object('status', 'sent', 'email', u.email, 'name', p.display_name) from auth.users u join public.profiles p on p.id = u.id where u.id = p_user);
end;
$$;
revoke all on function private.issue_code(uuid, uuid, text, text) from public, anon, authenticated, service_role;

-- 'ok' once for the right code, otherwise why not. It never raises, so that a wrong attempt is counted.
create function private.take_code(p_user uuid, p_session uuid, p_action text, p_code_sha256 text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code private.account_codes;
begin
  select * into v_code from private.account_codes c
   where c.user_id = p_user and c.action = p_action and c.session_id = p_session and c.used_at is null
   order by c.sent_at desc limit 1 for update;
  if not found or v_code.expires_at <= now() then return 'expired'; end if;
  if v_code.attempts >= 5 then return 'expired'; end if;
  if v_code.code_sha256 is distinct from p_code_sha256 then
    update private.account_codes c set attempts = c.attempts + 1 where c.id = v_code.id;
    return case when v_code.attempts >= 4 then 'expired' else 'wrong' end;
  end if;
  update private.account_codes c set used_at = now() where c.id = v_code.id;
  return 'ok';
end;
$$;
revoke all on function private.take_code(uuid, uuid, text, text) from public, anon, authenticated, service_role;

-- ---- A member deletes their own account -----------------------------------------------------------------------------------------------------

create function public.request_deletion_code(p_user uuid, p_session uuid, p_code_sha256 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.function_is_on('deletion') then return jsonb_build_object('status', 'off'); end if;
  if not private.lock_account(p_user) or not private.account_is_active(p_user) or not private.session_is_open(p_user, p_session) then
    return jsonb_build_object('status', 'signed_out');
  end if;
  if exists (select 1 from public.app_admins a where a.user_id = p_user) then return jsonb_build_object('status', 'administrator'); end if;
  return private.issue_code(p_user, p_session, 'delete', p_code_sha256);
end;
$$;
comment on function public.request_deletion_code(uuid, uuid, text) is
  'Server only: notes the code that the server sends to the confirmed address before a member can plan the deletion of their own account.';

-- A duplicate that was joined into another account counts as kept when it goes: a backup from before the joining still has the person's history in it, and
-- they are still here. It is joined again after such a restore.
create function private.note_deletion(p_user uuid, p_state text, p_by_member boolean, p_due timestamp with time zone)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.deletion_records (user_sha256, state, by_member, due_at)
  select h.hash, case when p_state = 'done' and exists (select 1 from private.account_consolidations c where c.secondary_sha256 = h.hash) then 'stopped' else p_state end, p_by_member, p_due
    from (select encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex') as hash) h
  on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = excluded.due_at, noted_at = clock_timestamp(), written_at = null
$$;
revoke all on function private.note_deletion(uuid, text, boolean, timestamp with time zone) from public, anon, authenticated, service_role;

create function private.plan_deletion(p_user uuid, p_by_member boolean, p_actor uuid, p_reason text, p_feedback text, p_keep uuid)
returns timestamp with time zone
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due timestamp with time zone := now() + interval '14 days';
begin
  insert into private.account_deletions (user_id, by_member, due_at, planned_by, reason, feedback) values (p_user, p_by_member, v_due, p_actor, p_reason, p_feedback);
  update auth.users u set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"account": "leaving"}'::jsonb where u.id = p_user;
  perform private.end_sessions(p_user, p_keep);
  perform private.note_deletion(p_user, 'planned', p_by_member, v_due);
  perform private.audit_account(p_user, jsonb_build_object('deletion', jsonb_build_object('from', null, 'to', case when p_by_member then 'planned by the member' else 'planned' end),
    'deletion_day', jsonb_build_object('from', null, 'to', private.audit_date(v_due))) || case when p_reason is null then '{}'::jsonb else jsonb_build_object('reason', jsonb_build_object('from', null, 'to', p_reason)) end);
  return v_due;
end;
$$;
revoke all on function private.plan_deletion(uuid, boolean, uuid, text, text, uuid) from public, anon, authenticated, service_role;

create function public.plan_own_deletion(p_user uuid, p_session uuid, p_code_sha256 text, p_feedback text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_due timestamp with time zone;
begin
  if not private.function_is_on('deletion') then return jsonb_build_object('status', 'off'); end if;
  if not private.lock_account(p_user) or not private.session_is_open(p_user, p_session) then return jsonb_build_object('status', 'signed_out'); end if;
  if private.is_leaving(p_user) then
    return (select jsonb_build_object('status', 'planned', 'due_at', d.due_at) from private.account_deletions d where d.user_id = p_user);
  end if;
  if not private.account_is_active(p_user) then return jsonb_build_object('status', 'signed_out'); end if;
  if exists (select 1 from public.app_admins a where a.user_id = p_user) then return jsonb_build_object('status', 'administrator'); end if;
  if char_length(btrim(coalesce(p_feedback, ''))) > 300 then raise exception using errcode = '22023', message = 'At most 300 characters.'; end if;
  v_code := private.take_code(p_user, p_session, 'delete', p_code_sha256);
  if v_code <> 'ok' then return jsonb_build_object('status', v_code); end if;
  v_due := private.plan_deletion(p_user, true, null, null, nullif(btrim(p_feedback), ''), p_session);
  return (select jsonb_build_object('status', 'planned', 'due_at', v_due, 'email', u.email, 'name', p.display_name, 'new', true)
            from auth.users u join public.profiles p on p.id = u.id where u.id = p_user);
end;
$$;
comment on function public.plan_own_deletion(uuid, uuid, text, text) is
  'Server only: with the right code, plans the deletion of the member''s own account in 14 days, ends their other sessions and hides them from other members.';

-- ---- What a member may still do while the account is suspended or planned to be deleted -------------------------------------------------------

create function private.account_status(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with decision as (
    select s.id, 'suspension' as about from private.account_suspensions s
     where s.user_id = p_user and not exists (select 1 from private.account_deletions d where d.user_id = p_user and not d.by_member)
    union all
    select d.id, 'deletion' from private.account_deletions d where d.user_id = p_user and not d.by_member
  ), last as (
    -- The one that is open counts, also when it is about an earlier decision; otherwise the last one about this decision.
    select a.* from private.account_appeals a where a.user_id = p_user and (a.state = 'open' or a.decision_id in (select c.id from decision c)) order by (a.state = 'open') desc, a.sent_at desc limit 1
  )
  select jsonb_build_object(
    'suspended', exists (select 1 from private.account_suspensions s where s.user_id = p_user),
    'deletion', (select jsonb_build_object('due_at', d.due_at, 'by_member', d.by_member, 'waits', private.appeal_is_open(p_user))
                   from private.account_deletions d where d.user_id = p_user),
    'appeal', (select jsonb_build_object('state', l.state, 'message', l.message, 'sent_at', l.sent_at, 'answer', l.answer, 'answered_at', l.answered_at) from last l),
    'can_appeal', exists (select 1 from decision) and (not exists (select 1 from last)
      or exists (select 1 from last l where l.state <> 'open' and l.about = 'suspension' and l.sent_at < now() - interval '30 days')),
    'journal_photos', exists (select 1 from public.journal_photos p where p.user_id = p_user and p.kind = 'photo' and p.card_id is not null))
$$;
revoke all on function private.account_status(uuid) from public, anon, authenticated, service_role;

create function private.send_appeal(p_user uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message text := btrim(coalesce(p_message, ''));
  v_about text;
  v_decision uuid;
  v_id uuid;
begin
  if char_length(v_message) not between 1 and 1000 then raise exception using errcode = '22023', message = 'An appeal has 1 to 1000 characters.'; end if;
  perform private.lock_account(p_user);
  if not (private.account_status(p_user) ->> 'can_appeal')::boolean then return jsonb_build_object('status', 'not_now'); end if;
  select 'deletion', d.id into v_about, v_decision from private.account_deletions d where d.user_id = p_user and not d.by_member;
  if not found then select 'suspension', s.id into v_about, v_decision from private.account_suspensions s where s.user_id = p_user; end if;
  insert into private.account_appeals (user_id, about, decision_id, message) values (p_user, v_about, v_decision, v_message) returning id into v_id;
  perform private.tell_administrators(v_id, 'appeal:' || v_id::text);
  return jsonb_build_object('status', 'sent');
end;
$$;
revoke all on function private.send_appeal(uuid, text) from public, anon, authenticated, service_role;

-- Every full administrator gets one notification. It holds the name and what it is about, never the text of the appeal.
create function private.tell_administrators(p_appeal uuid, p_key text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
  select a.user_id, 'system', 'account.appeal', left(coalesce(nullif(btrim(p.display_name), ''), 'A member'), 60) || ' appealed a decision',
         case q.about when 'suspension' then 'It is about their suspension.' else 'Their account is not deleted while the appeal is open.' end,
         '/profile/settings/admin/registration?tab=appeals', 'You are an administrator.', p_key
    from private.account_appeals q join public.profiles p on p.id = q.user_id cross join public.app_admins a
   where q.id = p_appeal and private.account_is_active(a.user_id)
  on conflict (user_id, dedup_key) do nothing
$$;
revoke all on function private.tell_administrators(uuid, text) from public, anon, authenticated, service_role;

-- An appeal was answered or closed. A deletion that waited for it goes on, never sooner than a week from now, so that there is time to read the answer and to
-- appeal that decision too. Returns its day.
create function private.deletion_after_appeal(p_user uuid)
returns timestamp with time zone
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan private.account_deletions;
begin
  update private.account_deletions d set due_at = greatest(d.due_at, now() + interval '7 days'), reminded_at = null, reminder_fails = 0 where d.user_id = p_user returning d.* into v_plan;
  if not found then return null; end if;
  perform private.note_deletion(p_user, 'planned', v_plan.by_member, v_plan.due_at);
  return v_plan.due_at;
end;
$$;
revoke all on function private.deletion_after_appeal(uuid) from public, anon, authenticated, service_role;

create function private.keep_account(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_by_member boolean;
begin
  if not private.lock_account(p_user) then return jsonb_build_object('status', 'gone'); end if;
  select d.by_member into v_by_member from private.account_deletions d where d.user_id = p_user for update;
  if not found then return jsonb_build_object('status', 'kept'); end if;
  if not v_by_member then return jsonb_build_object('status', 'administrator'); end if;
  delete from private.account_deletions d where d.user_id = p_user;
  update auth.users u set raw_app_meta_data = u.raw_app_meta_data - 'account' where u.id = p_user;
  perform private.note_deletion(p_user, 'stopped', v_by_member, null);
  perform private.audit_account(p_user, jsonb_build_object('deletion', jsonb_build_object('from', 'planned by the member', 'to', 'stopped')));
  return (select jsonb_build_object('status', 'kept', 'email', u.email, 'name', p.display_name) from auth.users u join public.profiles p on p.id = u.id where u.id = p_user);
end;
$$;
revoke all on function private.keep_account(uuid) from public, anon, authenticated, service_role;

create function public.my_account_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_account_holder() then raise exception using errcode = '42501', message = 'Sign in again.'; end if;
  return private.account_status(auth.uid());
end;
$$;
comment on function public.my_account_status() is 'The caller''s own account: whether it is planned to be deleted, and their appeal. One of the few functions a member can call while it is.';

create function public.keep_my_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_account_holder() then raise exception using errcode = '42501', message = 'Sign in again.'; end if;
  return private.keep_account(auth.uid()) - 'email' - 'name';
end;
$$;
comment on function public.keep_my_account() is 'Stops the deletion the caller planned themselves. One that an administrator planned stays (status administrator).';

create function public.appeal_my_deletion(p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_account_holder() then raise exception using errcode = '42501', message = 'Sign in again.'; end if;
  return private.send_appeal(auth.uid(), p_message);
end;
$$;
comment on function public.appeal_my_deletion(text) is 'The caller''s appeal against the deletion of their account that an administrator planned: one for each decision.';

create function public.open_account_export(p_user uuid, p_key_sha256 text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_key_sha256 is null or p_key_sha256 !~ '^[0-9a-f]{64}$' then raise exception using errcode = '22023', message = 'Invalid key.'; end if;
  update private.account_deletions d set export_sha256 = p_key_sha256, export_until = now() + interval '2 minutes' where d.user_id = p_user;
  return found;
end;
$$;
comment on function public.open_account_export(uuid, text) is
  'Server only: for two minutes, requests of this leaving member that also carry the server''s key may read what the member may read, so that the ordinary export works.';

-- Without a session: the address, a code, a pass.
create function private.appealing_account(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u join public.profiles p on p.id = u.id
   where lower(u.email) = lower(btrim(p_email)) and u.email_confirmed_at is not null
     and exists (select 1 from private.account_suspensions s where s.user_id = u.id)
   limit 1
$$;
revoke all on function private.appealing_account(text) from public, anon, authenticated, service_role;

create function public.request_appeal_code(p_email text, p_code_sha256 text, p_asker uuid, p_network text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.appealing_account(p_email);
  v_answer jsonb;
begin
  if p_asker is null or p_network is null or p_network !~ '^[0-9a-f]{64}$' then raise exception using errcode = '22023', message = 'Who asks is missing.'; end if;
  if v_user is null then return jsonb_build_object('status', 'none'); end if;
  -- One at a time, so that the limits below hold. From one network 3 in an hour and 6 in a day, for one account 10 in a day, for everybody 30 in a
  -- day: the emails share an allowance with password resets.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.appeal_codes', 0));
  if not private.lock_account(v_user) then return jsonb_build_object('status', 'none'); end if;
  if (select count(*) from private.account_codes c where c.network = p_network and c.sent_at > now() - interval '1 hour') >= 3
     or (select count(*) from private.account_codes c where c.network = p_network and c.sent_at > now() - interval '1 day') >= 6
     or (select count(*) from private.account_codes c where c.user_id = v_user and c.action = 'appeal' and c.sent_at > now() - interval '1 day') >= 10
     or (select count(*) from private.account_codes c where c.action = 'appeal' and c.sent_at > now() - interval '1 day') >= 30 then
    return jsonb_build_object('status', 'wait');
  end if;
  v_answer := private.issue_code(v_user, p_asker, 'appeal', p_code_sha256);
  update private.account_codes c set network = p_network where c.user_id = v_user and c.action = 'appeal' and c.session_id = p_asker and c.network is null;
  return v_answer;
end;
$$;
comment on function public.request_appeal_code(text, text, uuid, text) is
  'Server only: notes a code for a suspended account with this address, for the browser p_asker alone. The server tells the visitor the same whatever this answers.';

create function public.enter_appeal_code(p_email text, p_code_sha256 text, p_pass_sha256 text, p_asker uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.appealing_account(p_email);
  v_code text;
begin
  if v_user is null or not private.lock_account(v_user) then return 'wrong'; end if;
  v_code := private.take_code(v_user, p_asker, 'appeal', p_code_sha256);
  if v_code = 'ok' then
    update private.account_codes c set pass_sha256 = p_pass_sha256, pass_until = now() + interval '30 minutes'
     where c.id = (select x.id from private.account_codes x where x.user_id = v_user and x.action = 'appeal' and x.session_id = p_asker and x.used_at is not null order by x.used_at desc, x.sent_at desc limit 1);
  end if;
  return case when v_code = 'expired' then 'wrong' else v_code end;
end;
$$;
comment on function public.enter_appeal_code(text, text, text, uuid) is 'Server only: exchanges the right code, in the browser that asked for it, for a pass of 30 minutes. It is no session and opens only the three functions below.';

create function private.pass_holder(p_pass_sha256 text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.user_id from private.account_codes c
   where c.pass_sha256 = p_pass_sha256 and c.pass_until > now() and exists (select 1 from private.account_suspensions s where s.user_id = c.user_id)
$$;
revoke all on function private.pass_holder(text) from public, anon, authenticated, service_role;

create function public.appeal_status(p_pass_sha256 text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select case when private.pass_holder(p_pass_sha256) is not null then private.account_status(private.pass_holder(p_pass_sha256)) end $$;
comment on function public.appeal_status(text) is 'Server only: the state of the account a pass is for, or null.';

create function public.appeal_with_pass(p_pass_sha256 text, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.pass_holder(p_pass_sha256);
begin
  if v_user is null then return jsonb_build_object('status', 'signed_out'); end if;
  return private.send_appeal(v_user, p_message);
end;
$$;
comment on function public.appeal_with_pass(text, text) is 'Server only: the appeal of a suspended member who holds a pass.';

create function public.keep_account_with_pass(p_pass_sha256 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.pass_holder(p_pass_sha256);
begin
  if v_user is null then return jsonb_build_object('status', 'signed_out'); end if;
  return private.keep_account(v_user) - 'email' - 'name';
end;
$$;
comment on function public.keep_account_with_pass(text) is 'Server only: a suspended member stops the deletion they had planned themselves. The suspension stays.';

-- ---- Full administrators --------------------------------------------------------------------------------------------------------------------

create function public.admin_suspend_account(p_user uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_account_admin(p_user);
  if char_length(v_reason) not between 1 and 300 then raise exception using errcode = '22023', message = 'A reason has 1 to 300 characters.'; end if;
  if private.account_condition(p_user) ? 'joined' then return jsonb_build_object('status', 'joined'); end if;
  insert into private.account_suspensions (user_id, suspended_by, reason) values (p_user, auth.uid(), v_reason) on conflict (user_id) do nothing;
  if not found then return jsonb_build_object('status', 'already'); end if;
  update auth.users u set banned_until = now() + interval '100 years' where u.id = p_user;
  perform private.end_sessions(p_user);
  perform private.audit_account(p_user, jsonb_build_object('account_state', jsonb_build_object('from', null, 'to', 'suspended'), 'reason', jsonb_build_object('from', null, 'to', v_reason)));
  return jsonb_build_object('status', 'suspended');
end;
$$;
comment on function public.admin_suspend_account(uuid, text) is
  'Full administrators: locks an account out at once. Auth refuses it, its sessions are deleted and tokens issued before are refused. Its data stays.';

create function private.close_appeals(p_user uuid, p_about text, p_answer text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.account_appeals a set state = 'resolved', answer = p_answer, answered_by = auth.uid(), answered_at = now()
   where a.user_id = p_user and a.about = p_about and a.state = 'open'
$$;
revoke all on function private.close_appeals(uuid, text, text) from public, anon, authenticated, service_role;

create function public.admin_lift_suspension(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_account_admin(p_user);
  if private.account_condition(p_user) ? 'joined' then return jsonb_build_object('status', 'joined'); end if;
  delete from private.account_suspensions s where s.user_id = p_user;
  -- An account that was locked by hand, without a suspension, is not opened from here.
  if not found then return jsonb_build_object('status', 'already'); end if;
  update auth.users u set banned_until = null where u.id = p_user;
  -- Nothing opened before comes back: whoever signs in now signs in anew.
  perform private.end_sessions(p_user);
  update private.account_codes c set expires_at = now(), pass_until = case when c.pass_until is null then null else now() end where c.user_id = p_user and c.action = 'appeal';
  if private.appeal_is_open(p_user) then
    perform private.close_appeals(p_user, 'suspension', 'Your suspension was lifted.');
    if not private.appeal_is_open(p_user) then perform private.deletion_after_appeal(p_user); end if;
  end if;
  perform private.audit_account(p_user, jsonb_build_object('account_state', jsonb_build_object('from', 'suspended', 'to', 'active')));
  return jsonb_build_object('status', 'lifted');
end;
$$;
comment on function public.admin_lift_suspension(uuid) is 'Full administrators: lets a suspended member sign in again. Refused for an account that was joined to another.';

create function public.admin_plan_deletion(p_user uuid, p_confirm text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_account_admin(p_user);
  if not private.function_is_on('deletion') then return jsonb_build_object('status', 'off'); end if;
  if char_length(v_reason) not between 1 and 300 then raise exception using errcode = '22023', message = 'A reason has 1 to 300 characters.', hint = 'reason'; end if;
  if lower(btrim(coalesce(p_confirm, ''))) is distinct from (select lower(coalesce(p.username, btrim(p.display_name))) from public.profiles p where p.id = p_user) then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;
  if private.account_condition(p_user) ? 'joined' then return jsonb_build_object('status', 'joined'); end if;
  if private.is_leaving(p_user) then return jsonb_build_object('status', 'already'); end if;
  return jsonb_build_object('status', 'planned', 'due_at', private.plan_deletion(p_user, false, auth.uid(), v_reason, null, null));
end;
$$;
comment on function public.admin_plan_deletion(uuid, text, text) is 'Full administrators: plans the deletion of an account in 14 days and ends its sessions. Only a full administrator can stop it.';

create function public.admin_stop_deletion(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_by_member boolean;
begin
  perform private.require_account_admin(p_user);
  select d.by_member into v_by_member from private.account_deletions d where d.user_id = p_user for update;
  if not found then return jsonb_build_object('status', 'already'); end if;
  if v_by_member then return jsonb_build_object('status', 'by_member'); end if;
  delete from private.account_deletions d where d.user_id = p_user;
  update auth.users u set raw_app_meta_data = u.raw_app_meta_data - 'account' where u.id = p_user;
  perform private.note_deletion(p_user, 'stopped', v_by_member, null);
  perform private.close_appeals(p_user, 'deletion', 'The deletion of your account was stopped.');
  perform private.audit_account(p_user, jsonb_build_object('deletion', jsonb_build_object('from', 'planned', 'to', 'stopped')));
  return jsonb_build_object('status', 'stopped');
end;
$$;
comment on function public.admin_stop_deletion(uuid) is 'Full administrators: stops a deletion that an administrator planned. One that the member planned is theirs to stop.';

create function public.admin_note_password_reset(p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then raise exception using errcode = '42501', message = 'Only full administrators can change an account.'; end if;
  if p_user is null or not private.lock_account(p_user) then return 'not_found'; end if;
  if not private.account_is_active(p_user) and not private.is_leaving(p_user) then return 'suspended'; end if;
  if (select count(*) from private.audit_changes c join private.audit_events e on e.id = c.event_id
       where c.entity_type = 'account' and c.entity_id = p_user and c.changes ? 'password_reset' and e.occurred_at > now() - interval '1 day') >= 3 then return 'wait'; end if;
  perform private.audit_account(p_user, jsonb_build_object('password_reset', jsonb_build_object('from', null, 'to', 'email requested')));
  return 'ok';
end;
$$;
comment on function public.admin_note_password_reset(uuid) is
  'Full administrators: notes that the usual password reset email is sent to a member, at most three times a day. It returns neither the address nor a link.';

create function public.admin_appeals(p_state text default 'open', p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then raise exception using errcode = '42501', message = 'Only full administrators can read appeals.'; end if;
  if p_state is null or p_state not in ('open', 'answered') or p_limit is null or p_limit not between 1 and 200 then
    raise exception using errcode = '22023', message = 'That filter does not exist.';
  end if;
  return jsonb_build_object('open', (select count(*) from private.account_appeals a where a.state = 'open'), 'appeals', coalesce((
    select jsonb_agg(to_jsonb(t) order by case when p_state = 'open' then t.sent_at end, t.answered_at desc, t.id) from (
      select a.id, a.user_id, coalesce(nullif(btrim(p.display_name), ''), 'Member') as name, p.username, p.avatar_url, a.about, a.message, a.state, a.sent_at, a.answer, a.answered_at,
             (select r.display_name from public.profiles r where r.id = a.answered_by) as answered_by,
             coalesce(s.suspended_at, d.planned_at) as decided_at, coalesce(s.reason, d.reason) as decision_reason,
             (select r.display_name from public.profiles r where r.id = coalesce(s.suspended_by, d.planned_by)) as decided_by, d.due_at
        from private.account_appeals a join public.profiles p on p.id = a.user_id
        left join private.account_suspensions s on s.id = a.decision_id
        left join private.account_deletions d on d.id = a.decision_id
       where (a.state = 'open') = (p_state = 'open')
       order by case when p_state = 'open' then a.sent_at end, a.answered_at desc, a.id limit p_limit) t), '[]'::jsonb));
end;
$$;
comment on function public.admin_appeals(text, integer) is 'Full administrators: appeals that wait for an answer (oldest first) or were answered (newest first), with the decision each is about.';

create function public.admin_answer_appeal(p_id uuid, p_state text, p_answer text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_answer text := btrim(coalesce(p_answer, ''));
  v_one private.account_appeals;
  v_due timestamp with time zone;
begin
  if not (select private.is_admin()) then raise exception using errcode = '42501', message = 'Only full administrators can answer an appeal.'; end if;
  if p_state is null or p_state not in ('resolved', 'declined') or char_length(v_answer) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'An answer has 1 to 1000 characters.';
  end if;
  select * into v_one from private.account_appeals a where a.id = p_id;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  -- The account first, as everywhere, so that this and the deletion never wait for each other.
  perform private.lock_account(v_one.user_id);
  select * into v_one from private.account_appeals a where a.id = p_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_one.state <> 'open' then return jsonb_build_object('status', 'answered', 'state', v_one.state); end if;
  update private.account_appeals a set state = p_state, answer = v_answer, answered_by = auth.uid(), answered_at = now() where a.id = p_id;
  v_due := private.deletion_after_appeal(v_one.user_id);
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'account_appeal', v_one.user_id, coalesce((select nullif(btrim(p.display_name), '') from public.profiles p where p.id = v_one.user_id), 'Member'), 'updated',
    jsonb_build_object('appeal_about', jsonb_build_object('from', null, 'to', v_one.about), 'state', jsonb_build_object('from', 'open', 'to', p_state)));
  return jsonb_build_object('status', 'answered_now', 'user_id', v_one.user_id, 'about', v_one.about, 'due_at', v_due);
end;
$$;
comment on function public.admin_answer_appeal(uuid, text, text) is
  'Full administrators: answers an appeal. It changes nothing about the account: lifting a suspension or stopping a deletion is a step of its own. The texts are never written to the audit log.';

-- ---- The scheduled job ----------------------------------------------------------------------------------------------------------------------

create function public.claim_account_reminders()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_leaving jsonb;
  v_late uuid;
begin
  with due as (
    update private.account_deletions d set reminded_at = now()
     where d.reminded_at is null and d.due_at between now() and now() + interval '2 days'
       and d.reminder_fails < 5 and not private.appeal_is_open(d.user_id)
    returning d.id, d.user_id, d.due_at, d.by_member
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', due.id, 'email', u.email, 'name', p.display_name, 'due_at', due.due_at, 'by_member', due.by_member)), '[]'::jsonb) into v_leaving
    from due join auth.users u on u.id = due.user_id join public.profiles p on p.id = due.user_id;
  -- An appeal nobody answers is brought up again every week.
  for v_late in update private.account_appeals a set reminded_at = now()
                 where a.state = 'open' and coalesce(a.reminded_at, a.sent_at) < now() - interval '7 days' returning a.id loop
    perform private.tell_administrators(v_late, 'appeal:' || v_late::text || ':' || private.audit_date(now()));
  end loop;
  delete from private.account_codes c where c.sent_at < now() - interval '1 day' and coalesce(c.pass_until, c.expires_at) < now();
  return v_leaving;
end;
$$;
comment on function public.claim_account_reminders() is
  'Server only, by the scheduled job: whom to remind two days before their account is deleted (each once), a weekly reminder of open appeals for administrators, and the end of old codes.';

create function public.account_reminder_failed(p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$ update private.account_deletions d set reminded_at = null, reminder_fails = d.reminder_fails + 1 where d.id = p_id and d.reminded_at is not null $$;
comment on function public.account_reminder_failed(uuid) is 'Server only, by the scheduled job: the email did not go out, so the next run tries again, five times at most.';

revoke all on function public.account_functions(), public.request_deletion_code(uuid, uuid, text), public.plan_own_deletion(uuid, uuid, text, text), public.my_account_status(), public.keep_my_account(),
  public.appeal_my_deletion(text), public.open_account_export(uuid, text), public.request_appeal_code(text, text, uuid, text), public.enter_appeal_code(text, text, text, uuid), public.appeal_status(text),
  public.appeal_with_pass(text, text), public.keep_account_with_pass(text), public.admin_suspend_account(uuid, text), public.admin_lift_suspension(uuid),
  public.admin_plan_deletion(uuid, text, text), public.admin_stop_deletion(uuid), public.admin_note_password_reset(uuid), public.admin_appeals(text, integer),
  public.admin_answer_appeal(uuid, text, text), public.claim_account_reminders(), public.account_reminder_failed(uuid) from public, anon, authenticated, service_role;
grant execute on function public.account_functions(), public.my_account_status(), public.keep_my_account(), public.appeal_my_deletion(text), public.admin_suspend_account(uuid, text), public.admin_lift_suspension(uuid),
  public.admin_plan_deletion(uuid, text, text), public.admin_stop_deletion(uuid), public.admin_note_password_reset(uuid), public.admin_appeals(text, integer),
  public.admin_answer_appeal(uuid, text, text) to authenticated;
grant execute on function public.request_deletion_code(uuid, uuid, text), public.plan_own_deletion(uuid, uuid, text, text), public.open_account_export(uuid, text), public.request_appeal_code(text, text, uuid, text),
  public.enter_appeal_code(text, text, text, uuid), public.appeal_status(text), public.appeal_with_pass(text, text), public.keep_account_with_pass(text), public.claim_account_reminders(),
  public.account_reminder_failed(uuid),
  public.account_functions() to service_role;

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

