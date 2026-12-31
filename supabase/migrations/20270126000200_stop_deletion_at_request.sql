-- PROVISIONAL, without a MIG number: the file name and the number are given when the branch is integrated.
--
-- A member who is suspended or locked out asks an administrator to stop the deletion they had planned themselves (V2.3.9).
--
--   * public.admin_stop_deletion_for_member: a full administrator stops it at the member's request. The suspension or the lock stays. The administrator says
--     how they checked that the request came from the member; the audit log keeps that as the reason, as it keeps the reason of a suspension.
--     Only while the member cannot sign in: whoever can decides it themselves, as before. public.admin_stop_deletion is not changed.
--   * private.is_locked_out: an account that was locked by hand and is not suspended. The list of members, the reminder two days before and the answer to
--     "Review deletion" say so, for the menu and for the emails.
--
-- account_condition, claim_account_reminders and admin_release_deletion are those of MIG-178 with one more fact in their answers. No row changes.
-- Order: this file, then the application. The application before it leaves the new facts out.
-- Way back: the three functions as they are in MIG-178, then drop the two new ones.
begin;
set local lock_timeout = '5s';

create function private.is_locked_out(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.users u where u.id = p_user and u.banned_until > now())
     and not exists (select 1 from private.account_suspensions s where s.user_id = p_user)
$$;
revoke all on function private.is_locked_out(uuid) from public, anon, authenticated, service_role;
comment on function private.is_locked_out(uuid) is 'An account that was locked by hand: it cannot sign in, and it is not suspended.';

create function public.admin_stop_deletion_for_member(p_user uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_by_member boolean;
begin
  perform private.require_account_admin(p_user);
  if char_length(v_reason) not between 1 and 300 then raise exception using errcode = '22023', message = 'A reason has 1 to 300 characters.', hint = 'reason'; end if;
  select d.by_member into v_by_member from private.account_deletions d where d.user_id = p_user for update;
  if not found then return jsonb_build_object('status', 'already'); end if;
  -- One that an administrator planned is stopped with admin_stop_deletion.
  if not v_by_member then return jsonb_build_object('status', 'administrator'); end if;
  if not exists (select 1 from auth.users u where u.id = p_user and u.banned_until > now()) then return jsonb_build_object('status', 'can_sign_in'); end if;
  -- As when the member stops it: the plan goes, with its hold and what they wrote; the record says stopped. Then the entry says who asked and who did it.
  perform private.keep_account(p_user);
  perform private.audit_account(p_user, jsonb_build_object('deletion', jsonb_build_object('from', 'planned by the member', 'to', 'stopped at their request'),
    'reason', jsonb_build_object('from', null, 'to', v_reason)));
  return jsonb_build_object('status', 'stopped', 'suspended', exists (select 1 from private.account_suspensions s where s.user_id = p_user));
end;
$$;
comment on function public.admin_stop_deletion_for_member(uuid, text) is
  'Full administrators: stops the deletion that a member planned themselves, at that member''s request, while the member is suspended or locked out. That stays. p_reason: how the request was checked, for the audit log.';
revoke all on function public.admin_stop_deletion_for_member(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_stop_deletion_for_member(uuid, text) to authenticated;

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
                   'waits', private.appeal_is_open(p_user), 'held', private.deletion_held(p_user), 'failed', case when d.failed_at is not null then true end,
                   'locked', case when private.is_locked_out(p_user) then true end)
                   from private.account_deletions d where d.user_id = p_user),
    'appeal', (select a.id from private.account_appeals a where a.user_id = p_user and a.state = 'open'),
    'joined', case when exists (select 1 from private.account_consolidations c where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex')) then true end)), '{}'::jsonb)
$$;

create or replace function public.admin_release_deletion(p_user uuid)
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
    'suspended', exists (select 1 from private.account_suspensions s where s.user_id = p_user), 'locked', private.is_locked_out(p_user));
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
           'suspended', exists (select 1 from private.account_suspensions s where s.user_id = due.user_id), 'locked', private.is_locked_out(due.user_id))), '[]'::jsonb) into v_leaving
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

