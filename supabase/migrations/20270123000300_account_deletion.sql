-- MIG-174 (V2.3.7): an account that is planned to be deleted goes for good (FT-0022, DEC-1051, DEC-1064), and pictures nobody uses are listed (FT-0115).
--
-- public.delete_due_account() removes one account whose day has come, everything in one transaction, called by the scheduled job. It does nothing while
-- the function 'deletion' is off, while an appeal is open, before the plan has been copied outside the database, or for a full administrator.
--   goes    everything that belongs to the person: see private.erase_account. Rows still under an old name of V1 go as well, and that name can never be
--           claimed again. An account that was joined into this one goes with it.
--   stays   shows, artists, venues, groups and every other shared record, without who added them; the audit log without the name.
--   free    all usernames of the account. Names retired when two accounts were joined stay retired.
--   kept    what the person said on leaving, with nothing that leads to them, not even when.
-- Pictures: the profile picture is listed for deletion when the account goes. Merchandise pictures are listed when no record uses them any more. The
-- list is only a report until 'picture_cleanup' is turned on, because Preview and production share one store.
-- private.reapply_deletions(records) is for a restored backup: it deletes again who was deleted, plans again who was waiting, and drops the plan of who had stayed.
--
-- Compatibility: the previous application works unchanged. Its "Remove member" goes on until 'deletion' is turned on, and is refused after that.
-- Rollback: turn 'deletion' off and drop the functions, triggers and tables below; create private.protect_badge_archive and public.admin_remove_member from
-- the baseline again. Not possible for accounts that are gone.
begin;
set local lock_timeout = '5s';

create table private.deletion_feedback (
  id        uuid not null default gen_random_uuid(),
  shown     boolean not null default false,
  feedback  text not null,
  constraint deletion_feedback_pkey primary key (id),
  constraint deletion_feedback_length check (char_length(feedback) between 1 and 300)
);
comment on table private.deletion_feedback is 'What members said when they deleted their account, without who or when. Administrators see an entry only together with at least two others that are new to them (shown), so that one departure does not say whose it is.';

create table private.unused_pictures (
  url         text not null,
  kind        text not null,
  user_sha256 text,
  listed_at   timestamp with time zone not null default now(),
  taken_at    timestamp with time zone,
  attempts    integer not null default 0,
  constraint unused_pictures_pkey primary key (url),
  constraint unused_pictures_kind check (kind in ('avatar', 'merch')),
  constraint unused_pictures_owner check ((kind = 'avatar') = (user_sha256 is not null))
);
comment on table private.unused_pictures is
  'Stored pictures no record uses any more. avatar: of a deleted account, named by a hash of its number. merch: left behind when an item, a picture of it or an account went.';
alter table private.deletion_feedback enable row level security;
alter table private.unused_pictures enable row level security;
revoke all on table private.deletion_feedback, private.unused_pictures from public, anon, authenticated, service_role;

-- Where the records of deletions are copied, outside the tables a backup would bring back: one small file for each account, named by a hash of its number.
-- The bucket has no policy, so only the server's key reads or writes it. A database without the Storage service is left alone, as in MIG-136.
do $store$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'No Storage service here: records of deletions are not copied.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('account-records', 'account-records', false, 4096, array['application/json']);
end;
$store$;

create function private.merch_picture_is_used(p_url text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.merch_item_images i where i.image_url = p_url)
      or exists (select 1 from public.studio_creations c where position(p_url in c.document::text) > 0 or position(p_url in c.facts::text) > 0)
$$;
revoke all on function private.merch_picture_is_used(text) from public, anon, authenticated, service_role;

create function private.list_unused_merch_picture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op <> 'DELETE' then
    delete from private.unused_pictures u where u.url = new.image_url;
  end if;
  -- Only an address the upload route could have made; the store decides again whether it is ours. Before 'picture_cleanup' is turned on, each environment needs
  -- files of its own: they share one store, and a member can write any address here (DR-560).
  if tg_op <> 'INSERT' and old.image_url ~ '^https://[a-z0-9.-]+/merch/([0-9]{4}/[0-9]{2}/)?[0-9]+-[a-z0-9]+\.[a-z]{3,4}$' and not private.merch_picture_is_used(old.image_url) then
    insert into private.unused_pictures (url, kind) values (old.image_url, 'merch') on conflict (url) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.list_unused_merch_picture() from public, anon, authenticated, service_role;
create trigger merch_item_images_list_unused after insert or delete or update of image_url on public.merch_item_images
  for each row execute function private.list_unused_merch_picture();

create function public.unused_pictures_report()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('waiting', count(*) filter (where u.listed_at > now() - interval '1 day'), 'ready', count(*) filter (where u.listed_at <= now() - interval '1 day'),
           'used_again', count(*) filter (where u.kind = 'merch' and private.merch_picture_is_used(u.url)), 'failed', count(*) filter (where u.attempts > 3))
    from private.unused_pictures u
$$;
comment on function public.unused_pictures_report() is 'Server only: how many stored pictures no record uses. Numbers, no addresses.';

-- A lease of 15 minutes, so that two runs never take the same one. An own profile picture of a deleted account goes always; merchandise only once turned on.
create function public.take_unused_pictures(p_limit integer default 50)
returns table (url text, kind text, user_sha256 text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.unused_pictures u where u.kind = 'merch' and private.merch_picture_is_used(u.url);
  return query
    with due as (
      select u.url from private.unused_pictures u
       where (u.kind = 'avatar' or (private.function_is_on('picture_cleanup') and u.listed_at < now() - interval '1 day'))
         and (u.taken_at is null or u.taken_at < now() - interval '15 minutes')
       order by u.listed_at, u.url limit least(greatest(coalesce(p_limit, 50), 1), 200) for update skip locked
    )
    update private.unused_pictures u set taken_at = now(), attempts = u.attempts + 1 from due where u.url = due.url returning u.url, u.kind, u.user_sha256;
end;
$$;
comment on function public.take_unused_pictures(integer) is 'Server only, by the scheduled job: pictures it deletes from the store now.';

create function public.finish_unused_pictures(p_urls text[])
returns void
language sql
security definer
set search_path = ''
as $$ delete from private.unused_pictures u where u.url = any (p_urls) and u.taken_at is not null $$;
comment on function public.finish_unused_pictures(text[]) is 'Server only: these pictures are gone from the store.';

create or replace function private.protect_badge_archive()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and old.user_id is not null and new.user_id is null
     and (to_jsonb(new) - 'user_id') = (to_jsonb(old) - 'user_id') then
    return new;
  end if;
  -- The copies of a person go with the person.
  if tg_op = 'DELETE' and current_setting('show_tracker.erasing', true) = 'on' then
    return old;
  end if;
  raise exception using errcode = '42501', message = 'Archived awards are never changed or removed.';
end;
$function$;

-- Everything of one account, in the caller's transaction. Never called for an account that may stay.
-- With an account that goes, the duplicates once joined into it go for good as well, also those removed long ago (private.note_deletion).
create function private.note_joined_deletions(p_user uuid, p_by_member boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.deletion_records (user_sha256, state, by_member)
  select c.secondary_sha256, 'done', p_by_member from private.account_consolidations c
   where c.canonical_user_id = p_user and not exists (select 1 from auth.users u where encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = c.secondary_sha256)
  on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = null, noted_at = clock_timestamp(), written_at = null
$$;
revoke all on function private.note_joined_deletions(uuid, boolean) from public, anon, authenticated, service_role;

create function private.erase_account(p_user uuid, p_by_member boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex');
  v_email text;
  v_avatar text;
  v_names text[];
  v_identities uuid[];
  v_invitations uuid[];
  v_joined uuid;
  v_counts jsonb;
begin
  if exists (select 1 from public.app_admins a where a.user_id = p_user) then
    raise exception using errcode = '23503', message = 'A full administrator cannot be deleted.', hint = 'administrator';
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = p_user;
  if not found then raise exception using errcode = 'P0002', message = 'Member not found.', hint = 'not_found'; end if;

  -- The account that was joined into this one still has an address, and copies of its rows.
  for v_joined in select u.id from private.account_consolidations c join auth.users u on encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = c.secondary_sha256
                   where c.canonical_user_id = p_user loop
    perform private.erase_account(v_joined, p_by_member);
  end loop;
  perform private.note_joined_deletions(p_user, p_by_member);
  delete from private.consolidation_archive a using private.account_consolidations c where a.consolidation_id = c.id and c.canonical_user_id = p_user;

  perform set_config('show_tracker.erasing', 'on', true);
  select p.avatar_url into v_avatar from public.profiles p where p.id = p_user;
  select coalesce(array_agg(l.legacy_name), '{}'), coalesce(array_agg(l.id), '{}') into v_names, v_identities from public.legacy_identities l where l.user_id = p_user;
  select coalesce(array_agg(i.id), '{}') into v_invitations from public.invitations i
   where i.used_by = p_user or i.email = v_email or i.email in (select lower(d.identity_data ->> 'email') from auth.identities d where d.user_id = p_user);
  v_counts := jsonb_build_object(
    'rsvps', (select count(*) from public.rsvps r where r.user_id = p_user or (r.user_id is null and r.name = any (v_names))),
    'badges', (select count(*) from public.user_badges b where b.user_id = p_user or (b.user_id is null and b.legacy_user_name = any (v_names))),
    'expenses', (select count(*) from public.show_costs c where c.user_id = p_user or (c.user_id is null and c.legacy_user_name = any (v_names))),
    'merch', (select count(*) from public.merch_items m where m.user_id = p_user or (m.user_id is null and m.legacy_user_name = any (v_names))));

  if v_avatar like 'https://%/avatars/' || v_hash || '/%' then
    insert into private.unused_pictures (url, kind, user_sha256) values (v_avatar, 'avatar', v_hash) on conflict (url) do nothing;
  end if;

  delete from public.merch_item_images i using public.merch_items m where m.id = i.merch_item_id and (m.user_id = p_user or (m.user_id is null and m.legacy_user_name = any (v_names)));
  delete from public.merch_items m where m.user_id = p_user or (m.user_id is null and m.legacy_user_name = any (v_names));
  delete from public.show_costs c where c.user_id = p_user or (c.user_id is null and c.legacy_user_name = any (v_names));
  delete from public.festival_costs c where c.user_id = p_user;
  delete from public.user_badges b where b.user_id = p_user or (b.user_id is null and b.legacy_user_name = any (v_names));
  delete from private.badge_archive b where b.user_id = p_user or b.identity_ids && v_identities;
  delete from public.user_artists a where a.user_id = p_user or (a.user_id is null and a.legacy_user_name = any (v_names));
  delete from public.show_ticket_status t where t.user_id = p_user;
  delete from public.show_ticket_private t where t.user_id = p_user;
  delete from public.show_attendance_selections x where x.user_id = p_user;
  delete from public.rsvp_guests g where g.user_id = p_user;
  delete from public.rsvps r where r.user_id = p_user or (r.user_id is null and r.name = any (v_names));
  -- Two tables of the old Discord bot, which a later release drops: this goes on working without them.
  if to_regclass('public.discord_rsvps') is not null and to_regclass('public.discord_user_mapping') is not null then
    delete from public.discord_rsvps r using public.discord_user_mapping m where m.discord_user_id = r.discord_user_id and m.user_name = any (v_names);
    delete from public.discord_user_mapping m where m.user_name = any (v_names);
  end if;

  -- The old names of V1 are gone with their rows: nobody can claim them again.
  delete from public.invitation_legacy_identities x where x.legacy_identity_id = any (v_identities);
  delete from public.legacy_identities l where l.id = any (v_identities);

  -- What stays, without the person.
  update public.invitations i set revoked_at = case when i.used_at is null then coalesce(i.revoked_at, now()) else i.revoked_at end, email = 'removed-' || i.id::text || '@removed.invalid', note = null
   where i.id = any (v_invitations);
  update private.audit_events e set actor_name = 'Removed member', actor_username = null where e.actor_id = p_user;
  update private.audit_changes c set entity_label = 'Removed member', changes = c.changes - 'reason'
   where c.entity_id = p_user and c.entity_type in ('member_permissions', 'administrator', 'feature_access', 'account', 'account_appeal');
  update private.audit_changes c set entity_label = 'Removed member', entity_detail = null, changes = '{}'::jsonb, replaced = null
   where (c.entity_type = 'member_history' and c.entity_id = any (v_identities)) or (c.entity_type = 'invitation' and c.entity_id = any (v_invitations));
  update private.registration_policy_audit g set changed_by_name = 'Removed member' where g.changed_by = p_user;
  insert into private.deletion_feedback (feedback) select d.feedback from private.account_deletions d where d.user_id = p_user and d.feedback is not null;
  update private.deletion_feedback f set shown = true where not f.shown and (select count(*) from private.deletion_feedback x where not x.shown) >= 3;

  -- What administrators were told about an appeal has the name in it.
  delete from public.notifications n using private.account_appeals q where q.user_id = p_user and n.kind = 'account.appeal' and n.dedup_key like 'appeal:' || q.id::text || '%';

  delete from public.profiles p where p.id = p_user;
  -- Free for anybody again, all of them; the profile pointed to one, so it goes first.
  delete from public.member_usernames m where m.user_id = p_user;

  -- Supabase Auth keeps a log of sign-ins and unfinished ones, with the address.
  if to_regclass('auth.audit_log_entries') is not null then
    execute 'delete from auth.audit_log_entries a where a.payload ->> ''actor_id'' = $1 or a.payload -> ''traits'' ->> ''user_id'' = $1' using p_user::text;
  end if;
  if to_regclass('auth.flow_state') is not null then
    execute 'delete from auth.flow_state f where f.user_id = $1' using p_user;
  end if;
  perform set_config('show_tracker.member_removal', p_user::text, true);
  delete from auth.users u where u.id = p_user;
  perform set_config('show_tracker.member_removal', '', true);
  perform set_config('show_tracker.erasing', '', true);
  insert into private.member_removals (removed_by, user_sha256, outcome) values (null, v_hash, v_counts || jsonb_build_object('by_member', p_by_member));
  perform private.note_deletion(p_user, 'done', p_by_member, null);
end;
$$;
comment on function private.erase_account(uuid, boolean) is
  'Deletes one account and everything of the person in the caller''s transaction (MIG-174). A new table with rows of a member has to be added here: tests/db/features/account-deletion-database.mjs refuses one that is not.';
revoke all on function private.erase_account(uuid, boolean) from public, anon, authenticated, service_role;

create function public.delete_due_account()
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
  for v_user in
    select d.user_id from private.account_deletions d
      join private.deletion_records r on r.user_sha256 = encode(sha256(convert_to(d.user_id::text, 'UTF8')), 'hex')
     where d.due_at <= now() and r.state = 'planned' and r.written_at is not null
       and (d.failed_at is null or d.failed_at < now() - interval '1 day')
       and not private.appeal_is_open(d.user_id)
       and not exists (select 1 from public.app_admins a where a.user_id = d.user_id)
     order by d.due_at limit 20
  loop
    -- The order of every change of an account: first the one lock of all of them, then the account. After the wait everything is asked again, so that
    -- "Keep my account", a stop or an appeal in the last second counts.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.member_removal', 0));
    continue when not private.lock_account(v_user);
    select * into v_plan from private.account_deletions d where d.user_id = v_user and d.due_at <= now() for update;
    continue when not found;
    continue when private.appeal_is_open(v_user);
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
comment on function public.delete_due_account() is
  'Server only, by the scheduled job: deletes one account whose day has come, all or nothing, and returns the address for one last email. Nothing else keeps it. One that fails is noted, counted and passed over for a day.';

create function public.deletion_records_to_write(p_limit integer default 100)
returns table (user_sha256 text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select r.user_sha256, r.state, r.by_member, r.due_at, r.noted_at from private.deletion_records r where r.written_at is null
   order by r.noted_at limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;
comment on function public.deletion_records_to_write(integer) is 'Server only: records of planned, stopped and finished deletions that are not yet copied outside the database.';

create function public.deletion_record_written(p_user_sha256 text, p_noted_at timestamp with time zone)
returns void
language sql
security definer
set search_path = ''
as $$ update private.deletion_records r set written_at = now() where r.user_sha256 = p_user_sha256 and r.noted_at = p_noted_at $$;
comment on function public.deletion_record_written(text, timestamp with time zone) is 'Server only: this version of the record is stored outside the database. A newer one still waits.';

-- For whoever restores a backup, before the application is opened again. p_records: the copied records, [{user_sha256, state, by_member, due_at, noted_at}].
-- Only a record newer than what the restored database knows counts. Who was deleted is deleted again. A plan is made again, or gets its later day; one whose day
-- has passed gets seven days more, because an appeal may be lost and nobody can say from here whether it was carried out. Who kept the account keeps it.
-- Run it with an empty list too: afterwards every record is copied again.
create function private.reapply_deletions(p_records jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one record;
  v_due timestamp with time zone;
  v_deleted integer := 0;
  v_planned integer := 0;
  v_kept integer := 0;
  v_administrators integer := 0;
begin
  if jsonb_typeof(p_records) is distinct from 'array' then raise exception using errcode = '22023', message = 'A list of records is needed.'; end if;
  for v_one in
    select r.*, u.id from jsonb_to_recordset(p_records) r (user_sha256 text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone)
      join auth.users u on encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = r.user_sha256
     where r.state in ('done', 'planned', 'stopped')
       and not exists (select 1 from private.deletion_records k where k.user_sha256 = r.user_sha256 and k.noted_at >= r.noted_at) order by r.user_sha256
  loop
    -- One that was joined into an account before may have gone with it.
    continue when not exists (select 1 from auth.users u where u.id = v_one.id);
    -- A full administrator in the backup is left as they are and counted. Take the role away and run this again: their record still counts.
    if v_one.state <> 'stopped' and exists (select 1 from public.app_admins a where a.user_id = v_one.id) then
      v_administrators := v_administrators + 1;
      continue;
    end if;
    if v_one.state = 'done' then
      perform private.erase_account(v_one.id, coalesce(v_one.by_member, true));
      v_deleted := v_deleted + 1;
    elsif v_one.state = 'stopped' then
      continue when not private.is_leaving(v_one.id);
      delete from private.account_deletions d where d.user_id = v_one.id;
      update auth.users u set raw_app_meta_data = u.raw_app_meta_data - 'account' where u.id = v_one.id;
      perform private.close_appeals(v_one.id, 'deletion', 'The deletion was stopped.');
      perform private.note_deletion(v_one.id, 'stopped', v_one.by_member, null);
      v_kept := v_kept + 1;
    else
      v_due := case when v_one.due_at <= now() then now() + interval '7 days' else v_one.due_at end;
      insert into private.account_deletions (user_id, by_member, planned_at, due_at, reason)
        values (v_one.id, v_one.by_member, least(now(), v_due - interval '14 days'), v_due, case when v_one.by_member then null else 'Planned before a backup was restored.' end)
        on conflict (user_id) do update set due_at = excluded.due_at, by_member = excluded.by_member, planned_at = excluded.planned_at, reminded_at = null,
          reason = case when excluded.by_member then null else coalesce(private.account_deletions.reason, excluded.reason) end,
          feedback = case when excluded.by_member then private.account_deletions.feedback end;
      update auth.users u set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"account": "leaving"}'::jsonb where u.id = v_one.id;
      perform private.end_sessions(v_one.id);
      perform private.note_deletion(v_one.id, 'planned', v_one.by_member, v_due);
      v_planned := v_planned + 1;
    end if;
  end loop;
  -- The store beside a restored database may be a new, empty one: every record is copied again, and nothing is deleted before that.
  update private.deletion_records r set written_at = null where r.written_at is not null;
  return jsonb_build_object('deleted', v_deleted, 'planned_again', v_planned, 'kept', v_kept, 'administrators_left', v_administrators);
end;
$$;
comment on function private.reapply_deletions(jsonb) is 'For the operator, after a backup was restored and before it is opened: deletes again who was deleted since, plans again who was waiting, and leaves alone who had kept the account. administrators_left: full administrators who should be deleted or are waiting; take the role away and run it again.';
revoke all on function private.reapply_deletions(jsonb) from public, anon, authenticated, service_role;

create function public.admin_deletion_feedback()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then raise exception using errcode = '42501', message = 'Only full administrators can read this.'; end if;
  -- In no order that would say who left when: by a random number.
  return coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'feedback', f.feedback) order by f.id) from private.deletion_feedback f where f.shown), '[]'::jsonb);
end;
$$;
comment on function public.admin_deletion_feedback() is 'Full administrators: what members said when they deleted their account, without who or when, and only from the third new entry on.';

create or replace function public.admin_remove_member(p_user uuid, p_confirm text, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_avatar text;
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can remove a member.';
  end if;
  -- One removal at a time, so two administrators can never remove each other and leave none. Authorization is checked again
  -- after the wait, because the previous removal may have been this actor.
  perform pg_advisory_xact_lock(hashtextextended('show_tracker.member_removal', 0));
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can remove a member.';
  end if;

  if private.function_is_on('deletion') then
    raise exception using errcode = '55000', message = 'An account is deleted after 14 days now. Reload the page.', hint = 'planned_only';
  end if;
  if p_user is null then
    raise exception using errcode = 'P0002', message = 'Member not found.', hint = 'not_found';
  end if;
  if p_user = v_actor then
    raise exception using errcode = '23503', message = 'You cannot remove your own account.', hint = 'self';
  end if;
  -- Locks in the documented order (section 4); everything below, the plan included, is read after them.
  perform private.lock_member_for_removal(p_user);

  if private.appeal_is_open(p_user) then
    raise exception using errcode = '23503', message = 'This member has appealed. Answer the appeal first.', hint = 'appeal_open';
  end if;
  select p.avatar_url into v_avatar from public.profiles p where p.id = p_user;
  v_result := private.remove_member_data(p_user, v_actor, p_confirm, p_digest);

  perform set_config('show_tracker.member_removal', p_user::text, true);
  perform private.note_joined_deletions(p_user, false);
  delete from auth.users where id = p_user;
  if not found then
    raise exception using errcode = 'PT409', hint = 'stale', message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
  perform set_config('show_tracker.member_removal', '', true);
  -- A backup from before knows this person: the record says to delete them again.
  perform private.note_deletion(p_user, 'done', false, null);

  return (v_result - 'status' - 'confirm_with' - 'has_username') || jsonb_build_object('status', 'removed', 'profile_photo_url', v_avatar);
end;
$function$;

-- Usernames that earlier removals had reserved for good are free as well (DEC-1064). Those of joined accounts stay retired: they are not in this list.
delete from public.member_usernames m where m.user_id is null and exists (select 1 from private.member_removals r where r.removed_at = m.retired_at);

revoke all on function public.unused_pictures_report(), public.take_unused_pictures(integer), public.finish_unused_pictures(text[]), public.delete_due_account(),
  public.deletion_records_to_write(integer), public.deletion_record_written(text, timestamp with time zone), public.admin_deletion_feedback() from public, anon, authenticated, service_role;
grant execute on function public.unused_pictures_report(), public.take_unused_pictures(integer), public.finish_unused_pictures(text[]), public.delete_due_account(),
  public.deletion_records_to_write(integer), public.deletion_record_written(text, timestamp with time zone) to service_role;
grant execute on function public.admin_deletion_feedback() to authenticated;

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

