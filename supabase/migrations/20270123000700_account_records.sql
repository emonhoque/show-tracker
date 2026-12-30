-- MIG-178 (V2.3.7, FT-0022, DR-550): what happened to an account is recorded in two stores outside the database, suspensions too.
--
--   * Records: a suspension and its end are recorded like a planned, stopped or finished deletion. A record is a hash of the account's number, a state and
--     dates: no name, no address, no reason. One row for each account and kind, always the latest.
--   * Two stores: the private bucket of this Supabase project and a private store at another provider. A record counts as copied once it is in both.
--   * Comparison: the scheduled job compares both stores with this table, daily and right before a deletion. A record that is missing there is written again.
--     A record there that is newer than the one here means that this database is an older one, brought back from a backup: nothing is deleted then.
--   * Restoring: private.reapply_account_records brings a restored backup up to date, before the application is opened.
--   * A restored database knows that it is one (private.database_seal) and deletes nobody. After the step every planned deletion waits for an administrator.
--   * A deletion also waits while the account is suspended, until an administrator lets it go ahead (A-05).
--   * Three accounts of one person, joined one after the other: the first is no longer recorded as deleted when the second is removed (R-21).
--   * From the independent audit: "Remove member" makes the entries about an account nameless (A-01), 2.3.6 is not handed entries it cannot show (A-02),
--     earlier removals get their record (A-04), attendance_overrides hides leaving members (A-06), lifting a suspension leaves an earlier lock (A-07).
--
-- Order: this file, then the application. The application before it wrote to one store only; the comparison finds what it left out.
-- Existing rows: suspensions that exist and members who were removed earlier get their record. Nothing else is changed.
-- Way back: the application of 2.3.6 runs unchanged on it.
begin;
set local lock_timeout = '5s';

create table private.suspension_records (
  user_sha256 text not null,
  state       text not null,
  noted_at    timestamp with time zone not null default clock_timestamp(),
  written_at  timestamp with time zone,
  constraint suspension_records_pkey primary key (user_sha256),
  constraint suspension_records_state check (state in ('suspended', 'lifted')),
  constraint suspension_records_hash check (user_sha256 ~ '^[0-9a-f]{64}$')
);
comment on table private.suspension_records is
  'For each account that was ever suspended: a hash of its number, suspended or lifted, and when. No name and no reason. written_at: copied to both stores outside the database.';

create table private.account_record_check (
  id          boolean not null default true,
  compared_at timestamp with time zone,
  agreed      boolean not null default false,
  problem     text,
  since       timestamp with time zone,
  constraint account_record_check_pkey primary key (id),
  constraint account_record_check_one_row check (id),
  constraint account_record_check_problem check (problem is null or problem ~ '^[a-z_]{1,40}$')
);
insert into private.account_record_check (id) values (true) on conflict (id) do nothing;
comment on table private.account_record_check is
  'The last comparison of the records of accounts with their two stores. One row. Without one that agreed in the last ten minutes no account is deleted. problem, since: what is wrong, and how long already.';

alter table private.suspension_records enable row level security;
alter table private.account_record_check enable row level security;
revoke all on table private.suspension_records, private.account_record_check from public, anon, authenticated, service_role;

-- ---- Records --------------------------------------------------------------------------------------------------------------------------------

-- Every newer state gets a later time than the one before, whatever the clock of a new server says: the latest record is the one that counts.
create function private.note_suspension()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.suspension_records (user_sha256, state)
    values (encode(sha256(convert_to(coalesce(new.user_id, old.user_id)::text, 'UTF8')), 'hex'), case when tg_op = 'INSERT' then 'suspended' else 'lifted' end)
  on conflict (user_sha256) do update set state = excluded.state, written_at = null,
    noted_at = greatest(clock_timestamp(), private.suspension_records.noted_at + interval '1 microsecond');
  return null;
end;
$$;
revoke all on function private.note_suspension() from public, anon, authenticated, service_role;
create trigger account_suspensions_noted after insert or delete on private.account_suspensions for each row execute function private.note_suspension();
insert into private.suspension_records (user_sha256, state, noted_at)
  select encode(sha256(convert_to(s.user_id::text, 'UTF8')), 'hex'), 'suspended', s.suspended_at from private.account_suspensions s
  on conflict (user_sha256) do nothing;

create or replace function private.note_deletion(p_user uuid, p_state text, p_by_member boolean, p_due timestamp with time zone)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.deletion_records (user_sha256, state, by_member, due_at)
  select h.hash, case when p_state = 'done' and exists (select 1 from private.account_consolidations c where c.secondary_sha256 = h.hash) then 'stopped' else p_state end, p_by_member, p_due
    from (select encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex') as hash) h
  on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = excluded.due_at, written_at = null,
    noted_at = greatest(clock_timestamp(), private.deletion_records.noted_at + interval '1 microsecond')
$$;

-- An account that goes and was itself joined into another: its person is still here, so what had been joined into it now belongs to that other account. It goes
-- for good with that one, not before. Otherwise with this account.
create or replace function private.note_joined_deletions(p_user uuid, p_by_member boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_heir uuid;
begin
  select c.canonical_user_id into v_heir from private.account_consolidations c
   where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex') order by c.performed_at desc limit 1;
  if v_heir is not null then
    update private.account_consolidations c set canonical_user_id = v_heir
     where c.canonical_user_id = p_user and not exists (select 1 from private.account_consolidations x where x.canonical_user_id = v_heir and x.secondary_sha256 = c.secondary_sha256);
    return;
  end if;
  insert into private.deletion_records (user_sha256, state, by_member)
  select c.secondary_sha256, 'done', p_by_member from private.account_consolidations c
   where c.canonical_user_id = p_user and not exists (select 1 from auth.users u where encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = c.secondary_sha256)
  on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = null, written_at = null,
    noted_at = greatest(clock_timestamp(), private.deletion_records.noted_at + interval '1 microsecond');
end;
$$;

-- ---- A deletion on hold ---------------------------------------------------------------------------------------------------------------------

-- Two things hold a deletion until a full administrator has looked at it: the account was suspended after the deletion was planned, or a backup was
-- restored, and nobody can know whether the member had changed their mind in the hours that are lost. locked_until: the account was locked by hand before
-- it was suspended, and is again afterwards.
alter table private.account_suspensions add column locked_until timestamp with time zone;
alter table private.account_deletions
  add column restored_at timestamp with time zone,
  add column reviewed_at timestamp with time zone,
  add column reviewed_by uuid references auth.users (id) on delete set null,
  add column review_told_at timestamp with time zone;
create index account_deletions_reviewed_by on private.account_deletions (reviewed_by) where reviewed_by is not null;
comment on column private.account_deletions.restored_at is 'When a backup was restored that has this plan. It is on hold until an administrator has reviewed it after that.';
comment on column private.account_deletions.reviewed_at is 'When a full administrator last let the deletion go ahead (admin_release_deletion).';

create function private.deletion_held(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when d.restored_at is not null and coalesce(d.reviewed_at < d.restored_at, true) then 'restored'
    -- An administrator who plans the deletion of a suspended account has decided it knowing that.
    when exists (select 1 from private.account_suspensions s where s.user_id = d.user_id
                   and s.suspended_at > coalesce(d.reviewed_at, case when not d.by_member then d.planned_at end, '-infinity')) then 'suspension'
  end from private.account_deletions d where d.user_id = p_user
$$;
revoke all on function private.deletion_held(uuid) from public, anon, authenticated, service_role;
comment on function private.deletion_held(uuid) is 'Why the planned deletion of this account waits for a full administrator (suspension, restored); null when it does not.';

create or replace function private.account_condition(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(jsonb_strip_nulls(jsonb_build_object(
    'suspended_at', (select s.suspended_at from private.account_suspensions s where s.user_id = p_user),
    'deletion', (select jsonb_build_object('due_at', d.due_at, 'by_member', d.by_member,
                   'waits', private.appeal_is_open(p_user), 'held', private.deletion_held(p_user), 'failed', case when d.failed_at is not null then true end)
                   from private.account_deletions d where d.user_id = p_user),
    'appeal', (select a.id from private.account_appeals a where a.user_id = p_user and a.state = 'open'),
    'joined', case when exists (select 1 from private.account_consolidations c where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex')) then true end)), '{}'::jsonb)
$$;

create or replace function private.account_status(p_user uuid)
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
    'deletion', (select jsonb_build_object('due_at', d.due_at, 'by_member', d.by_member, 'waits', private.appeal_is_open(p_user), 'held', private.deletion_held(p_user))
                   from private.account_deletions d where d.user_id = p_user),
    'appeal', (select jsonb_build_object('state', l.state, 'message', l.message, 'sent_at', l.sent_at, 'answer', l.answer, 'answered_at', l.answered_at) from last l),
    'can_appeal', exists (select 1 from decision) and (not exists (select 1 from last)
      or exists (select 1 from last l where l.state <> 'open' and l.about = 'suspension' and l.sent_at < now() - interval '30 days')),
    'journal_photos', exists (select 1 from public.journal_photos p where p.user_id = p_user and p.kind = 'photo' and p.card_id is not null))
$$;

create or replace function public.admin_suspend_account(p_user uuid, p_reason text)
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
  insert into private.account_suspensions (user_id, suspended_by, reason, locked_until)
    values (p_user, auth.uid(), v_reason, (select u.banned_until from auth.users u where u.id = p_user and u.banned_until > now())) on conflict (user_id) do nothing;
  if not found then return jsonb_build_object('status', 'already'); end if;
  update auth.users u set banned_until = now() + interval '100 years' where u.id = p_user;
  perform private.end_sessions(p_user);
  perform private.audit_account(p_user, jsonb_build_object('account_state', jsonb_build_object('from', null, 'to', 'suspended'), 'reason', jsonb_build_object('from', null, 'to', v_reason)));
  return jsonb_build_object('status', 'suspended', 'deletion_held', private.deletion_held(p_user) is not null);
end;
$$;

create or replace function public.admin_lift_suspension(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_locked timestamp with time zone;
  v_due timestamp with time zone;
begin
  perform private.require_account_admin(p_user);
  if private.account_condition(p_user) ? 'joined' then return jsonb_build_object('status', 'joined'); end if;
  delete from private.account_suspensions s where s.user_id = p_user returning s.locked_until into v_locked;
  -- An account that was locked by hand, without a suspension, is not opened from here.
  if not found then return jsonb_build_object('status', 'already'); end if;
  -- One that was locked by hand before the suspension stays locked.
  v_locked := case when v_locked > now() then v_locked end;
  update auth.users u set banned_until = v_locked where u.id = p_user;
  -- Nothing opened before comes back: whoever signs in now signs in anew.
  perform private.end_sessions(p_user);
  update private.account_codes c set expires_at = now(), pass_until = case when c.pass_until is null then null else now() end where c.user_id = p_user and c.action = 'appeal';
  perform private.close_appeals(p_user, 'suspension', 'Your suspension was lifted.');
  -- A deletion that was on hold goes on, with a week for the member, who could not sign in until now.
  v_due := private.deletion_after_appeal(p_user);
  perform private.audit_account(p_user, jsonb_build_object('account_state', jsonb_build_object('from', 'suspended', 'to', 'active')));
  return jsonb_build_object('status', 'lifted', 'locked', v_locked is not null, 'due_at', v_due, 'held', private.deletion_held(p_user) is not null,
    'by_member', (select d.by_member from private.account_deletions d where d.user_id = p_user));
end;
$$;

create function public.admin_release_deletion(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_held text;
  v_plan private.account_deletions;
begin
  perform private.require_account_admin(p_user);
  v_held := private.deletion_held(p_user);
  if v_held is null then return jsonb_build_object('status', 'already'); end if;
  if private.appeal_is_open(p_user) then return jsonb_build_object('status', 'appeal'); end if;
  update private.account_deletions d set reviewed_at = clock_timestamp(), reviewed_by = auth.uid(), review_told_at = null, failed_at = null, failure = null where d.user_id = p_user;
  perform private.deletion_after_appeal(p_user); -- at least a week from now
  select * into v_plan from private.account_deletions d where d.user_id = p_user;
  perform private.audit_account(p_user, jsonb_build_object('deletion_review', jsonb_build_object('from', 'on hold', 'to', 'goes ahead'),
    'deletion_day', jsonb_build_object('from', null, 'to', private.audit_date(v_plan.due_at))));
  return jsonb_build_object('status', 'released', 'due_at', v_plan.due_at, 'by_member', v_plan.by_member,
    'suspended', exists (select 1 from private.account_suspensions s where s.user_id = p_user));
end;
$$;
comment on function public.admin_release_deletion(uuid) is
  'Full administrators: lets a deletion that is on hold go ahead, never sooner than a week from now. Refused while an appeal is open.';

create or replace function public.admin_answer_appeal(p_id uuid, p_state text, p_answer text)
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
  return jsonb_build_object('status', 'answered_now', 'user_id', v_one.user_id, 'about', v_one.about, 'due_at', v_due, 'held', private.deletion_held(v_one.user_id) is not null);
end;
$$;

create or replace function public.claim_account_reminders()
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
       and d.reminder_fails < 5 and not private.appeal_is_open(d.user_id) and private.deletion_held(d.user_id) is null
    returning d.id, d.user_id, d.due_at, d.by_member
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', due.id, 'email', u.email, 'name', p.display_name, 'due_at', due.due_at, 'by_member', due.by_member,
           'suspended', exists (select 1 from private.account_suspensions s where s.user_id = due.user_id))), '[]'::jsonb) into v_leaving
    from due join auth.users u on u.id = due.user_id join public.profiles p on p.id = due.user_id;
  -- An appeal nobody answers is brought up again every week.
  for v_late in update private.account_appeals a set reminded_at = now()
                 where a.state = 'open' and coalesce(a.reminded_at, a.sent_at) < now() - interval '7 days' returning a.id loop
    perform private.tell_administrators(v_late, 'appeal:' || v_late::text || ':' || private.audit_date(now()));
  end loop;
  -- So is a deletion on hold that nobody has reviewed. It names nobody: the list of members shows whom it is about.
  for v_late in update private.account_deletions d set review_told_at = now()
                 where private.deletion_held(d.user_id) is not null and coalesce(d.review_told_at, '-infinity') < now() - interval '7 days' returning d.id loop
    insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
      select a.user_id, 'system', 'account.deletion_held', 'A deletion is waiting for your review', 'It stays on hold until a full administrator decides. Filter the members by “Needs review”.',
             '/profile/settings/admin/registration?tab=members', 'You are an administrator.', 'deletion-held:' || v_late::text || ':' || private.audit_date(now())
        from public.app_admins a where private.account_is_active(a.user_id)
      on conflict (user_id, dedup_key) do nothing;
  end loop;
  delete from private.account_codes c where c.sent_at < now() - interval '1 day' and coalesce(c.pass_until, c.expires_at) < now();
  return v_leaving;
end;
$$;

-- ---- What earlier removals left, and what others could still see -----------------------------------------------------------------------------

-- "Remove member" knows the entries about accounts as well.
create or replace function private.remove_member_data(p_user uuid, p_actor uuid, p_confirm text, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb;
  v_n bigint;
  v_audit bigint;
begin
  perform private.lock_member_for_removal(p_user);
  v_plan := private.member_removal_plan(p_user);
  if v_plan ->> 'status' <> 'ok' then
    raise exception using errcode = 'P0002', message = 'That account is not a member.', hint = 'not_found';
  end if;
  if p_actor is not null and p_actor = p_user then
    raise exception using errcode = '23503', message = 'You cannot remove your own account.', hint = 'self';
  end if;
  if (v_plan ->> 'is_admin')::boolean and not exists (select 1 from public.app_admins a where a.user_id <> p_user) then
    raise exception using errcode = '23503', message = 'The last administrator cannot be removed.', hint = 'last_admin';
  end if;
  if p_digest is distinct from private.member_removal_digest(v_plan) then
    raise exception using errcode = 'PT409', message = 'This member changed after the preview. Review the impact again.', hint = 'stale';
  end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> (v_plan ->> 'confirm_with') then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;

  -- Personal data: deleted. Awards, expenses, merchandise (with its image records), follows and private ticket records of the
  -- account, whether created natively or attached to it from a legacy identity. Each statement is held to the approved count.
  delete from public.merch_item_images where merch_item_id in (select m.id from public.merch_items m where m.user_id = p_user);
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,merch_images}');
  delete from public.merch_items where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,merch_items}');
  delete from public.show_costs where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,show_costs}');
  delete from public.festival_costs where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,festival_costs}');
  delete from public.user_badges where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,user_badges}');
  delete from public.user_artists where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,user_artists}');
  delete from public.show_ticket_status where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,ticket_status}');
  delete from public.show_ticket_private where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,ticket_private}');
  delete from public.show_attendance_selections where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,attendance_selections}');
  -- Native RSVPs belong only to the account; a claimed RSVP carries its legacy name and is history (detached below).
  delete from public.rsvps where user_id = p_user and name is null;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,rsvps}');
  update public.rsvps set user_id = null where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{detach,rsvps}');

  -- The claimed legacy identities return to the pool of unclaimed identities.
  update public.legacy_identities
     set user_id = null, claimed_at = null, claimed_via_invitation_id = null
   where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{release_legacy_identities}');

  -- What must stay, without the person.
  update public.invitations
     set email = 'removed-' || id::text || '@removed.invalid'
   where used_by = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{anonymise_invitations}');
  update private.audit_events
     set actor_name = 'Removed member', actor_username = null
   where actor_id = p_user;
  get diagnostics v_audit = row_count;
  -- Entries about the person's own rights and account keep what changed, without the name and without the reason (as private.erase_account does).
  update private.audit_changes c
     set entity_label = 'Removed member', changes = c.changes - 'reason'
   where c.entity_type in ('member_permissions', 'administrator', 'feature_access', 'account', 'account_appeal') and c.entity_id = p_user;
  -- What administrators were told about an appeal has the name in it.
  delete from public.notifications n using private.account_appeals q where q.user_id = p_user and n.kind = 'account.appeal' and n.dedup_key like 'appeal:' || q.id::text || '%';
  update private.registration_policy_audit
     set changed_by_name = 'Removed member'
   where changed_by = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_audit + v_n, v_plan, '{anonymise_audit_events}');

  -- The profile (preferences and attendance state cascade), then the usernames become tombstones.
  delete from public.profiles where id = p_user;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception using errcode = 'PT409', hint = 'stale', message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
  update public.member_usernames set user_id = null, retired_at = now() where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{retire_usernames}');

  insert into private.member_removals (removed_by, user_sha256, outcome)
  values (p_actor, encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'), v_plan - 'status' - 'confirm_with' - 'has_username');

  return v_plan;
end;
$function$;

-- Whoever was removed before these records existed is recorded too, so that a backup from before does not bring them back (A-04). Not an account that was
-- joined into another: its person is still here. Not a number that is an account again.
insert into private.deletion_records (user_sha256, state, by_member, noted_at)
  select distinct on (r.user_sha256) r.user_sha256, 'done', coalesce((r.outcome ->> 'by_member')::boolean, false), r.removed_at from private.member_removals r
   where not exists (select 1 from private.account_consolidations c where c.secondary_sha256 = r.user_sha256)
     and not exists (select 1 from auth.users u where encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = r.user_sha256)
   order by r.user_sha256, r.removed_at desc
  on conflict (user_sha256) do nothing;

-- A member who is leaving is hidden here as well.
create or replace function public.attendance_overrides(p_show_ids uuid[])
 RETURNS TABLE(show_id uuid, user_id uuid, entry_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with chosen as (
    select s.show_id, s.user_id
      from public.show_attendance_selections s
      join public.shows sh on sh.id = s.show_id and sh.date_time < now() and sh.recycled_at is null and sh.lifecycle_status is null
     where (select private.is_member()) and s.show_id = any (p_show_ids)
       and (s.user_id = (select auth.uid()) or not (s.user_id = any ((select private.leaving_member_ids())::uuid[])))
       and exists (select 1 from public.rsvps r
                    where r.show_id = s.show_id and r.user_id = s.user_id and r.status = 'going')
  ), billed as (
    select l.show_id, l.id as entry_id
      from public.show_lineup l
     where l.show_id in (select c.show_id from chosen c)
       and private.lineup_artist_key(l.artist_id, l.billed_name) is not null
  ), picked as (
    select c.show_id, c.user_id, a.entry_id
      from chosen c
      join public.show_attendance_entries a on a.show_id = c.show_id and a.user_id = c.user_id
      join billed b on b.show_id = a.show_id and b.entry_id = a.entry_id
  ), totals as (
    select b.show_id, count(*) as entries from billed b group by b.show_id
  ), picked_totals as (
    select x.show_id, x.user_id, count(*) as entries from picked x group by x.show_id, x.user_id
  ), partial as (
    select c.show_id, c.user_id
      from chosen c
      join totals t on t.show_id = c.show_id
      left join picked_totals n on n.show_id = c.show_id and n.user_id = c.user_id
     where coalesce(n.entries, 0) < t.entries
  )
  select p.show_id, p.user_id,
         coalesce(array_agg(x.entry_id order by x.entry_id) filter (where x.entry_id is not null), '{}'::uuid[])
    from partial p
    left join picked x on x.show_id = p.show_id and x.user_id = p.user_id
   group by p.show_id, p.user_id
$function$;

create or replace function public.admin_audit_log(p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_search text := nullif(btrim(p_filter ->> 'search'), '');
  v_record text := nullif(p_filter ->> 'record', '');
  v_action text := nullif(p_filter ->> 'action', '');
  v_actor uuid := nullif(p_filter ->> 'actor', '')::uuid;
  -- FT-0242: people whose events are left out. An event with no person (system, operator, migration) is never left out.
  v_exclude uuid[];
  v_from timestamptz := nullif(p_filter ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p_filter ->> 'to', '')::timestamptz;
  v_entity uuid := nullif(p_filter ->> 'entity', '')::uuid;
  v_before_at timestamptz := nullif(p_filter ->> 'before_at', '')::timestamptz;
  v_before_id bigint := nullif(p_filter ->> 'before_id', '')::bigint;
  v_page integer := 25;
  v_events jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  if p_filter ? 'exclude_actors' and jsonb_typeof(p_filter -> 'exclude_actors') <> 'null' then
    if jsonb_typeof(p_filter -> 'exclude_actors') <> 'array' or jsonb_array_length(p_filter -> 'exclude_actors') > 20 then
      raise exception using errcode = '22023', message = 'Exclude 20 people or fewer.';
    end if;
    select coalesce(array_agg(distinct x.value::uuid), '{}') into v_exclude from jsonb_array_elements_text(p_filter -> 'exclude_actors') x;
  end if;
  v_search := '%' || regexp_replace(v_search, '([\\%_])', '\\\1', 'g') || '%';

  with page as (
    select e.* from private.audit_events e
     where (v_before_at is null or (e.occurred_at, e.id) < (v_before_at, v_before_id))
       and (v_actor is null or e.actor_id = v_actor)
       and (v_exclude is null or e.actor_id is null or e.actor_id <> all (v_exclude))
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (v_action is distinct from 'import' or e.actor_kind = 'migration')
       -- V2.3.6: the kinds of record that came with it are only for an application that says it knows them. The one before it, back after a rollback,
       -- could not show such an entry and would fail on the whole page; nothing is lost, the entries are there again with the newer application.
       and (coalesce(p_filter ->> 'kinds' in ('all', 'all_and_accounts'), false)
            or not exists (select 1 from private.audit_changes c
                            where c.event_id = e.id and c.entity_type in ('member_permissions', 'administrator', 'feature_access', 'correction')))
       -- V2.3.7: the same for the entries about accounts. 2.3.6 says 'all' and cannot show them.
       and (p_filter ->> 'kinds' is not distinct from 'all_and_accounts'
            or not exists (select 1 from private.audit_changes c where c.event_id = e.id and c.entity_type in ('account', 'account_appeal')))
       and ((v_record is null and v_entity is null and (v_action is null or v_action = 'import'))
            or exists (select 1 from private.audit_changes c
                        where c.event_id = e.id
                          and (v_record is null or c.entity_type = v_record or (v_record = 'show' and c.entity_type in ('lineup', 'timetable')))
                          and (v_entity is null or c.entity_id = v_entity)
                          and (v_action is null or v_action = 'import' or c.operation = v_action)))
       and (v_search is null or e.actor_name ilike v_search or e.actor_username ilike v_search
            or e.summary ->> 'label' ilike v_search
            or exists (select 1 from private.audit_changes c where c.event_id = e.id and c.entity_label ilike v_search))
     order by e.occurred_at desc, e.id desc
     limit v_page + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'occurred_at', p.occurred_at, 'actor_kind', p.actor_kind, 'actor_id', p.actor_id,
           'actor_name', p.actor_name, 'actor_username', p.actor_username, 'actor_is_admin', p.actor_is_admin, 'permission', p.permission,
           'summary', p.summary,
           'changes', coalesce((select jsonb_agg(jsonb_build_object(
               'entity_type', c.entity_type, 'entity_id', c.entity_id, 'entity_label', c.entity_label,
               'entity_detail', c.entity_detail, 'operation', c.operation, 'changes', c.changes, 'replaced', c.replaced)
             order by c.id) from private.audit_changes c where c.event_id = p.id), '[]'::jsonb))
           order by p.occurred_at desc, p.id desc), '[]'::jsonb)
    into v_events from page p;

  return jsonb_build_object(
    'events', case when jsonb_array_length(v_events) > v_page then v_events - v_page else v_events end,
    'more', jsonb_array_length(v_events) > v_page);
end;
$function$;

-- ---- Is this still the same database? --------------------------------------------------------------------------------------------------------

-- A row keeps the number of the transaction that wrote it. This one also says that number itself, so a copy of it that was loaded from a backup gives itself
-- away: there another transaction wrote it. A restored database therefore deletes nobody, whoever forgets which step. (Not a copy of the whole server's
-- files; there the comparison with the stores is what notices.)
create table private.database_seal (
  id   boolean not null default true,
  seal text not null,
  constraint database_seal_pkey primary key (id),
  constraint database_seal_one_row check (id)
);
comment on table private.database_seal is
  'One row, written by private.seal_database. It fits only in the database it was written in. Without one that fits no account is deleted: the database was restored from a backup.';
alter table private.database_seal enable row level security;
revoke all on table private.database_seal from public, anon, authenticated, service_role;

create function private.seal_database()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.database_seal (id, seal) values (true, '') on conflict (id) do update set seal = '';
  update private.database_seal s set seal = s.xmin::text || ':' || s.tableoid::text where s.id;
end;
$$;
revoke all on function private.seal_database() from public, anon, authenticated, service_role;
comment on function private.seal_database() is 'For the step after a restore (private.reapply_account_records) and for a made-up dataset only: says that this database is settled.';

create function private.database_is_sealed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from private.database_seal s where s.seal = s.xmin::text || ':' || s.tableoid::text) $$;
revoke all on function private.database_is_sealed() from public, anon, authenticated, service_role;

-- A database that has never planned a deletion has none that could be out of date: it is sealed with its first one, or by its first comparison.
create function private.seal_with_first_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from private.database_seal s) and not exists (select 1 from private.account_deletions d) then perform private.seal_database(); end if;
  return null;
end;
$$;
revoke all on function private.seal_with_first_plan() from public, anon, authenticated, service_role;
create trigger account_deletions_seal before insert on private.account_deletions for each statement execute function private.seal_with_first_plan();

-- ---- Copying and comparing (the server only) ------------------------------------------------------------------------------------------------

-- A record's version is its time to the microsecond, in UTC: a later one sorts after an earlier one. It is part of the name of the file, so that a slow
-- writer can never put an older state over a newer one.
create function private.record_version(p_noted_at timestamp with time zone)
returns text
language sql
stable
set search_path = ''
as $$ select to_char(p_noted_at at time zone 'UTC', 'YYYYMMDD"T"HH24MISSUS') $$;
revoke all on function private.record_version(timestamp with time zone) from public, anon, authenticated, service_role;

-- A suspension that ended and a deletion that was stopped are forgotten after 400 days. The others stay as long as they are true; a deletion is always true.
create function private.account_records()
returns table (kind text, user_sha256 text, version text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone, written_at timestamp with time zone, is_over boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select 'deletion', r.user_sha256, private.record_version(r.noted_at), r.state, r.by_member, r.due_at, r.noted_at, r.written_at, r.state = 'stopped' and r.noted_at < now() - interval '400 days'
    from private.deletion_records r
  union all
  select 'suspension', r.user_sha256, private.record_version(r.noted_at), r.state, null, null, r.noted_at, r.written_at, r.state = 'lifted' and r.noted_at < now() - interval '400 days'
    from private.suspension_records r
$$;
revoke all on function private.account_records() from public, anon, authenticated, service_role;

drop function public.deletion_records_to_write(integer);
drop function public.deletion_record_written(text, timestamp with time zone);

create function public.account_records_to_write(p_limit integer default 100)
returns table (name text, record jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select r.kind || '-' || r.user_sha256 || '-' || r.version || '.json',
         jsonb_strip_nulls(jsonb_build_object('kind', r.kind, 'user_sha256', r.user_sha256, 'state', r.state, 'by_member', r.by_member, 'due_at', r.due_at, 'noted_at', r.noted_at))
    from private.account_records() r where r.written_at is null and not r.is_over order by r.noted_at limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;
comment on function public.account_records_to_write(integer) is 'Server only: records of suspensions and deletions that are not yet in both stores outside the database, and the name of the file for each.';

create function public.account_record_written(p_name text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.deletion_records r set written_at = now() where p_name = 'deletion-' || r.user_sha256 || '-' || private.record_version(r.noted_at) || '.json';
  update private.suspension_records r set written_at = now() where p_name = 'suspension-' || r.user_sha256 || '-' || private.record_version(r.noted_at) || '.json';
$$;
comment on function public.account_record_written(text) is 'Server only: this version of a record is in both stores. A newer one still waits.';

create function public.account_records_next()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('due', d.is_due, 'compare', d.is_due or not exists (select 1 from private.account_record_check c where c.compared_at > now() - interval '23 hours'))
    from (select private.function_is_on('deletion') and exists (select 1 from private.account_deletions x
      where x.due_at <= now() and (x.failed_at is null or x.failed_at < now() - interval '1 day') and not private.appeal_is_open(x.user_id) and private.deletion_held(x.user_id) is null) as is_due) d
$$;
comment on function public.account_records_next() is 'Server only: whether the day of an account has come (due), and whether the stores of records are to be compared now: before a deletion, and once a day.';

create function private.record_problem(p_problem text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_since timestamp with time zone;
begin
  update private.account_record_check c set agreed = false, problem = p_problem, since = case when c.problem is null then now() else c.since end where c.id returning c.since into v_since;
  -- A store that does not answer once is no news: administrators hear of it after six hours. That the database is an older one they hear at once. While there is no
  -- second store and deletion is off, nothing is missing that anybody was promised.
  if p_problem not in ('behind', 'restored') and v_since > now() - interval '6 hours' then return; end if;
  if p_problem = 'not_set_up' and not private.function_is_on('deletion') then return; end if;
  insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
    select a.user_id, 'system', 'account.records', case when p_problem in ('behind', 'restored') then 'Account deletions are on hold' else 'A safety copy isn’t working' end,
           case when p_problem in ('behind', 'restored') then 'The app was restored from a backup, and newer decisions about accounts may be missing. Nobody is deleted until that is settled.'
             else 'Suspensions and deletions can’t be copied to their safe place. It is tried again every hour. Nobody is deleted until it works.' end,
           '/profile/settings/admin/registration?tab=members', 'You are an administrator.', 'account-records:' || p_problem || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD')
      from public.app_admins a where private.account_is_active(a.user_id)
    on conflict (user_id, dedup_key) do nothing;
end;
$$;
revoke all on function private.record_problem(text) from public, anon, authenticated, service_role;

create function public.account_records_failed(p_problem text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_problem is null or p_problem not in ('not_set_up', 'copying', 'comparing') then raise exception using errcode = '22023', message = 'Unknown problem.'; end if;
  perform private.record_problem(p_problem);
end;
$$;
comment on function public.account_records_failed(text) is 'Server only: the records could not be copied or compared. No account is deleted until a comparison agrees; administrators are told when it lasts.';

-- p_supabase and p_second: the names of all files in each store. Answers what the server may take away there: older versions of a record that is safe in both, and
-- records that are over.
create function public.compare_account_records(p_supabase text[], p_second text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahead integer;
  v_missing integer := 0;
  v_more integer;
  v_strange integer;
  v_remove jsonb;
  v_sealed boolean;
begin
  if p_supabase is null or p_second is null then raise exception using errcode = '22023', message = 'The names of both stores are needed.'; end if;
  create temporary table if not exists record_files (store text, name text, kind text, user_sha256 text, version text) on commit drop;
  truncate pg_temp.record_files;
  insert into pg_temp.record_files
    select f.store, f.name, m[1], m[2], m[3] from (select 'supabase' as store, unnest(p_supabase) as name union all select 'second', unnest(p_second)) f
      left join lateral regexp_match(f.name, '^(deletion|suspension)-([0-9a-f]{64})-([0-9]{8}T[0-9]{12})\.json$') m on true;
  select count(*) into v_strange from pg_temp.record_files f where f.kind is null;

  select count(distinct (f.kind, f.user_sha256)) into v_ahead from pg_temp.record_files f left join private.account_records() r on r.kind = f.kind and r.user_sha256 = f.user_sha256
   where f.kind is not null and (r.version is null or r.version < f.version);

  -- Copied once, and not there any more.
  update private.deletion_records r set written_at = null where r.written_at is not null and exists (select 1 from private.account_records() x where x.kind = 'deletion' and x.user_sha256 = r.user_sha256
    and not x.is_over and (select count(distinct f.store) from pg_temp.record_files f where f.kind = x.kind and f.user_sha256 = x.user_sha256 and f.version = x.version) < 2);
  get diagnostics v_more = row_count; v_missing := v_missing + v_more;
  update private.suspension_records r set written_at = null where r.written_at is not null and exists (select 1 from private.account_records() x where x.kind = 'suspension' and x.user_sha256 = r.user_sha256
    and not x.is_over and (select count(distinct f.store) from pg_temp.record_files f where f.kind = x.kind and f.user_sha256 = x.user_sha256 and f.version = x.version) < 2);
  get diagnostics v_more = row_count; v_missing := v_missing + v_more;

  -- As with the first plan. Later only the step after a restore makes a new seal.
  if not exists (select 1 from private.database_seal s) and not exists (select 1 from private.account_deletions d) then perform private.seal_database(); end if;
  v_sealed := private.database_is_sealed();

  select jsonb_build_object('supabase', coalesce(jsonb_agg(f.name) filter (where f.store = 'supabase'), '[]'::jsonb), 'second', coalesce(jsonb_agg(f.name) filter (where f.store = 'second'), '[]'::jsonb)) into v_remove
    from pg_temp.record_files f join private.account_records() r on r.kind = f.kind and r.user_sha256 = f.user_sha256
   where v_ahead = 0 and v_sealed and (r.is_over or (f.version < r.version and r.written_at is not null));

  -- A record that is over leaves the database last, once no store has it.
  if v_ahead = 0 and v_sealed then
    delete from private.deletion_records d using private.account_records() r where r.kind = 'deletion' and r.user_sha256 = d.user_sha256 and r.is_over
      and not exists (select 1 from pg_temp.record_files f where f.kind = r.kind and f.user_sha256 = r.user_sha256);
    delete from private.suspension_records d using private.account_records() r where r.kind = 'suspension' and r.user_sha256 = d.user_sha256 and r.is_over
      and not exists (select 1 from pg_temp.record_files f where f.kind = r.kind and f.user_sha256 = r.user_sha256);
  end if;

  if v_ahead > 0 then
    perform private.record_problem('behind');
  elsif not v_sealed then
    perform private.record_problem('restored');
  else
    update private.account_record_check c set agreed = v_missing = 0, problem = null, since = null where c.id;
  end if;
  update private.account_record_check c set compared_at = now() where c.id;
  return jsonb_build_object('ahead', v_ahead, 'missing', v_missing, 'strange', v_strange, 'remove', v_remove);
end;
$$;
comment on function public.compare_account_records(text[], text[]) is
  'Server only: compares the names of all files in both stores with the records here. ahead: accounts of which a store knows something newer, so this database is an older one and nobody is deleted. missing: records that are written again.';

create or replace function public.delete_due_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_plan private.account_deletions;
  v_email text;
  v_name text;
  v_state text;
  v_table text;
  v_failed integer := 0;
begin
  if not private.function_is_on('deletion') then return jsonb_build_object('status', 'off'); end if;
  -- Both stores of records were compared a moment ago and knew nothing newer than this database, and it was not loaded from a backup.
  if not private.database_is_sealed() or not exists (select 1 from private.account_record_check c where c.agreed and c.compared_at > now() - interval '10 minutes') then
    return jsonb_build_object('status', 'unchecked');
  end if;
  for v_user in
    select d.user_id from private.account_deletions d
      join private.deletion_records r on r.user_sha256 = encode(sha256(convert_to(d.user_id::text, 'UTF8')), 'hex')
     where d.due_at <= now() and r.state = 'planned' and r.written_at is not null
       and (d.failed_at is null or d.failed_at < now() - interval '1 day')
       and not private.appeal_is_open(d.user_id) and private.deletion_held(d.user_id) is null
       and not exists (select 1 from public.app_admins a where a.user_id = d.user_id)
     order by d.due_at limit 20
  loop
    -- The order of every change of an account: first the one lock of all of them, then the account. After the wait everything is asked again, so that
    -- "Keep my account", a stop or an appeal in the last second counts.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.member_removal', 0));
    continue when not private.lock_account(v_user);
    select * into v_plan from private.account_deletions d where d.user_id = v_user and d.due_at <= now() for update;
    continue when not found;
    continue when private.appeal_is_open(v_user) or private.deletion_held(v_user) is not null;
    continue when exists (select 1 from public.app_admins a where a.user_id = v_user);
    select u.email, p.display_name into v_email, v_name from auth.users u join public.profiles p on p.id = u.id where u.id = v_user;
    -- One that cannot be deleted does not hold up the others. Nothing of it is changed; it is tried again a day later, and administrators are told.
    begin
      perform private.erase_account(v_user, v_plan.by_member);
    exception when query_canceled or others then -- 'others' leaves out an account that takes longer than a call may
      get stacked diagnostics v_state = returned_sqlstate, v_table = table_name;
      update private.account_deletions d set failed_at = now(), failure = left(v_state || coalesce(' ' || nullif(v_table, ''), ''), 200) where d.user_id = v_user;
      insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
        select a.user_id, 'system', 'account.deletion_failed', 'An account could not be deleted', 'Its day has come, but something still depends on it. It is tried again every day.',
               '/profile/settings/admin/registration?tab=members', 'You are an administrator.', 'deletion-failed:' || v_plan.id::text
          from public.app_admins a where private.account_is_active(a.user_id)
        on conflict (user_id, dedup_key) do nothing;
      v_failed := v_failed + 1;
      continue;
    end;
    return jsonb_build_object('status', 'deleted', 'email', v_email, 'name', v_name, 'failed', v_failed);
  end loop;
  return jsonb_build_object('status', 'none', 'failed', v_failed);
end;
$$;

-- ---- After a restored backup ----------------------------------------------------------------------------------------------------------------

drop function private.reapply_deletions(jsonb);
-- For whoever restores a backup, before the application is opened again. p_records: the records of both stores and, if there is one, of the replaced database:
-- [{kind, user_sha256, state, by_member, due_at, noted_at}], in any order and also twice. For each account and kind only the latest counts, and only when it is
-- newer than what the restored database knows. Run it with an empty list too.
create function private.reapply_account_records(p_records jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one record;
  v_id uuid;
  v_locked timestamp with time zone;
  v_deleted integer := 0;
  v_planned integer := 0;
  v_kept integer := 0;
  v_suspended integer := 0;
  v_lifted integer := 0;
  v_held integer := 0;
  v_administrators integer := 0;
  v_started timestamp with time zone := clock_timestamp();
begin
  if jsonb_typeof(p_records) is distinct from 'array' then raise exception using errcode = '22023', message = 'A list of records is needed.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_records) r (kind text, user_sha256 text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone)
              where r.noted_at is null or r.user_sha256 is null or r.user_sha256 !~ '^[0-9a-f]{64}$' or not coalesce(
                (r.kind = 'deletion' and r.by_member is not null and (r.state in ('stopped', 'done') or (r.state = 'planned' and r.due_at is not null))) or (r.kind = 'suspension' and r.state in ('suspended', 'lifted')), false)) then
    raise exception using errcode = '22023', message = 'A record cannot be read. Nothing was changed.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.member_removal', 0));
  -- Whoever restores turns them on again, once everything is settled.
  update private.account_functions f set is_on = false where f.is_on;
  -- Sessions and codes of the backup are over: also one that was signed out since, or belonged to somebody with an older password.
  delete from auth.sessions s where s.id is not null;
  update private.account_codes c set expires_at = least(c.expires_at, now()), pass_until = case when c.pass_until is null then null else least(c.pass_until, now()) end where c.expires_at > now() or c.pass_until > now();

  for v_one in
    select distinct on (r.kind, r.user_sha256) r.* from jsonb_to_recordset(p_records) r (kind text, user_sha256 text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone)
     where not exists (select 1 from private.account_records() k where k.kind = r.kind and k.user_sha256 = r.user_sha256 and k.noted_at >= r.noted_at)
     -- Deletions first. Two states of one moment cannot happen; if they do, the stricter one counts.
     order by r.kind, r.user_sha256, r.noted_at desc, array_position(array['done', 'planned', 'suspended', 'stopped', 'lifted'], r.state)
  loop
    select u.id into v_id from auth.users u where encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = v_one.user_sha256;
    -- A full administrator in the backup is left as they are and counted. Take the role away and run this again: their record still counts.
    if v_id is not null and v_one.state in ('done', 'planned', 'suspended') and exists (select 1 from public.app_admins a where a.user_id = v_id) then
      v_administrators := v_administrators + 1;
      continue;
    end if;

    -- The database learns every record, also of accounts that the backup does not know.
    if v_one.kind = 'deletion' then
      insert into private.deletion_records (user_sha256, state, by_member, due_at, noted_at) values (v_one.user_sha256, v_one.state, v_one.by_member, case when v_one.state = 'planned' then v_one.due_at end, v_one.noted_at)
        on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = excluded.due_at, noted_at = excluded.noted_at, written_at = null
        where private.deletion_records.noted_at < excluded.noted_at;
    else
      insert into private.suspension_records (user_sha256, state, noted_at) values (v_one.user_sha256, v_one.state, v_one.noted_at)
        on conflict (user_sha256) do update set state = excluded.state, noted_at = excluded.noted_at, written_at = null where private.suspension_records.noted_at < excluded.noted_at;
    end if;
    continue when v_id is null;

    if v_one.state = 'done' then
      perform private.erase_account(v_id, v_one.by_member);
      v_deleted := v_deleted + 1;
    elsif v_one.state = 'stopped' then
      continue when not private.is_leaving(v_id);
      delete from private.account_deletions d where d.user_id = v_id;
      update auth.users u set raw_app_meta_data = u.raw_app_meta_data - 'account' where u.id = v_id;
      perform private.close_appeals(v_id, 'deletion', 'The deletion was stopped.');
      v_kept := v_kept + 1;
    elsif v_one.state = 'planned' then
      insert into private.account_deletions (user_id, by_member, planned_at, due_at, reason)
        values (v_id, v_one.by_member, least(now(), v_one.due_at - interval '14 days'), v_one.due_at, case when v_one.by_member then null else 'Planned before a backup was restored.' end)
        on conflict (user_id) do update set due_at = excluded.due_at, by_member = excluded.by_member, planned_at = excluded.planned_at, reminded_at = null,
          restored_at = null, reviewed_at = null, reviewed_by = null,
          reason = case when excluded.by_member then null else coalesce(private.account_deletions.reason, excluded.reason) end,
          feedback = case when excluded.by_member then private.account_deletions.feedback end;
      update auth.users u set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"account": "leaving"}'::jsonb where u.id = v_id;
      perform private.end_sessions(v_id);
      v_planned := v_planned + 1;
    elsif v_one.state = 'suspended' then
      insert into private.account_suspensions (user_id, suspended_at, reason, locked_until)
        values (v_id, v_one.noted_at, 'Suspended before a backup was restored.', (select u.banned_until from auth.users u where u.id = v_id and u.banned_until > now())) on conflict (user_id) do nothing;
      continue when not found;
      update auth.users u set banned_until = now() + interval '100 years' where u.id = v_id;
      perform private.end_sessions(v_id);
      v_suspended := v_suspended + 1;
    else
      delete from private.account_suspensions s where s.user_id = v_id returning s.locked_until into v_locked;
      continue when not found;
      update auth.users u set banned_until = case when v_locked > now() then v_locked end where u.id = v_id;
      perform private.end_sessions(v_id);
      update private.account_codes c set expires_at = now(), pass_until = case when c.pass_until is null then null else now() end where c.user_id = v_id and c.action = 'appeal';
      perform private.close_appeals(v_id, 'suspension', 'Your suspension was lifted.');
      v_lifted := v_lifted + 1;
    end if;
  end loop;

  -- The step itself is no decision: a suspension it repeated keeps the time of the decision. So a record that turns up later, of something that was not copied
  -- in time, still counts when this is run again with it.
  update private.suspension_records k set noted_at = r.noted_at, written_at = null
    from (select distinct on (x.user_sha256) x.* from jsonb_to_recordset(p_records) x (kind text, user_sha256 text, state text, noted_at timestamp with time zone)
           where x.kind = 'suspension' order by x.user_sha256, x.noted_at desc, array_position(array['suspended', 'lifted'], x.state)) r
   where k.user_sha256 = r.user_sha256 and k.state = r.state and k.noted_at >= v_started and r.noted_at < v_started;

  -- Every deletion that is planned waits for an administrator. The member may have kept the account in the hours nobody has a record of, and no date can know that.
  update private.account_deletions d set restored_at = clock_timestamp(), review_told_at = null, reminded_at = null, reminder_fails = 0, failed_at = null, failure = null
   where private.deletion_held(d.user_id) is distinct from 'restored';
  get diagnostics v_held = row_count;

  -- The stores beside a restored database may be new and empty: every record is copied again, and nothing is deleted before that.
  update private.deletion_records r set written_at = null where r.written_at is not null;
  update private.suspension_records r set written_at = null where r.written_at is not null;
  update private.account_record_check c set agreed = false, compared_at = null, problem = null, since = null where c.id;
  perform private.seal_database();
  return jsonb_build_object('deleted', v_deleted, 'planned_again', v_planned, 'kept', v_kept, 'suspended_again', v_suspended, 'lifted_again', v_lifted, 'on_hold', v_held, 'administrators_left', v_administrators);
end;
$$;
comment on function private.reapply_account_records(jsonb) is
  'For the operator, after a backup was restored and before it is opened: deletes again who was deleted since, plans and suspends again, and leaves alone who had kept the account or was let in again. Every planned deletion then waits for a review, all sessions end, and deletion, linking and picture clean-up are off. administrators_left: full administrators with such a record; take the role away and run it again.';
revoke all on function private.reapply_account_records(jsonb) from public, anon, authenticated, service_role;

revoke all on function public.account_records_to_write(integer), public.account_record_written(text), public.account_records_next(), public.account_records_failed(text),
  public.compare_account_records(text[], text[]), public.admin_release_deletion(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_release_deletion(uuid) to authenticated;
grant execute on function public.account_records_to_write(integer), public.account_record_written(text), public.account_records_next(), public.account_records_failed(text),
  public.compare_account_records(text[], text[]) to service_role;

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

