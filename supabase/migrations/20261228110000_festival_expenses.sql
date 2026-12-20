-- Show Tracker V2 · festival-wide expenses (MIG-089, FT-0097, DEC-573, V2.1.4)
--
-- STATUS: LOCAL. NOT PUSHED, NOT APPLIED to any hosted database. Pinned (tests/infrastructure/incremental-migrations.test.mjs) in the
-- commit that is applied to hosted development, never before. Roll forward only.
--
-- What it adds: public.festival_costs, one row for each expense a member recorded for a WHOLE festival (a festival pass, lodging, travel),
-- as opposed to public.show_costs, which stays the expense of one day. A festival is a group (public.show_series with type 'festival', MAINT-10).
--   * Counted once, at festival level. A festival-wide amount is never divided or copied into the days, so no total can count it twice
--     (the application reads both tables through one aggregation, lib/costs.ts). Day expenses are unchanged.
--   * Owner-private exactly like show_costs (DEC-012): the same grants, the same owner-only policies gated on private.is_member(), no
--     access for service_role, anon or any other member. There is no view, function or aggregate that reveals another member's rows, so
--     nobody can tell that someone else recorded one. Like show_costs it is not written to the administrative audit log (amounts are private).
--   * Only a festival group can hold them (a trigger refuses any other group type on insert). Deleting the group deletes them (cascade);
--     removing a show from the group, or recycling a show, never touches them. A later change of the group's type keeps the rows.
--   * public.save_festival_costs is the batch editor save, the same contract as public.save_show_costs (MIG-047): a SECURITY INVOKER
--     function for authenticated, one transaction, a stale list refused with PT409.
--   * Member removal (private.account_lifecycle_hold, private.member_removal_plan, private.remove_member_data): the rows are counted in the
--     preview, deleted under the approved count, and hold an account against a removal outside the lifecycle, as show_costs does.
--   * Account consolidation (private.consolidate_accounts): the newest definition (20261223100000, pronouns included, the statement marked
--     "Pronouns (V2.1 Task 8)" is kept) plus festival_costs: locked, counted before and after, moved to the kept account with a
--     possible_duplicate note, and verified. Any later migration that redefines the function must take its definition and keep the
--     statements that mention festival_costs, not choose one whole function.
-- Applied migrations are not changed. No backfill: no festival-wide expense exists before this file.

begin;

create table public.festival_costs (
  id           uuid default gen_random_uuid() not null,
  series_id    uuid not null,
  user_id      uuid not null,
  category     public.cost_category not null,
  amount_minor integer not null,
  currency     character(3) default 'USD'::bpchar not null,
  note         text,
  created_at   timestamp with time zone default now() not null,
  updated_at   timestamp with time zone default now() not null,
  constraint festival_costs_pkey primary key (id),
  constraint festival_costs_amount_minor_check check (amount_minor between 1 and 1000000000),
  constraint festival_costs_note_length check (note is null or char_length(note) <= 200),
  constraint festival_costs_series_id_fkey foreign key (series_id) references public.show_series (id) on delete cascade,
  constraint festival_costs_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict
);
create index idx_festival_costs_user_series on public.festival_costs using btree (user_id, series_id);
create index idx_festival_costs_series_id on public.festival_costs using btree (series_id);
comment on table public.festival_costs is
  'Owner-only expenses that apply to a whole festival (a group of type festival): a pass, lodging, travel (MIG-089, FT-0097). Counted once at festival level, never allocated to the days; day expenses stay in show_costs. Never readable by another member.';

alter table public.festival_costs enable row level security;
revoke all on table public.festival_costs from public, anon, authenticated, service_role;
grant select, delete on table public.festival_costs to authenticated;
grant insert (series_id, user_id) on table public.festival_costs to authenticated;
grant insert (category, amount_minor, currency, note), update (category, amount_minor, currency, note) on table public.festival_costs to authenticated;

create policy festival_costs_delete_own on public.festival_costs
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy festival_costs_insert_own on public.festival_costs
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy festival_costs_select_own on public.festival_costs
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy festival_costs_update_own on public.festival_costs
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));

-- Entries keep the order they were made in, as show_costs does (MIG-047): each insert is stamped after the member's earlier ones for the group.
create function private.stamp_festival_cost_created() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.created_at = now() then
    new.created_at := greatest(clock_timestamp(), (
      select max(c.created_at) + interval '1 microsecond' from public.festival_costs c
       where c.series_id = new.series_id and c.user_id = new.user_id));
  end if;
  return new;
end;
$$;
create trigger stamp_festival_cost_created before insert on public.festival_costs
  for each row execute function private.stamp_festival_cost_created();
create trigger update_festival_costs_updated_at before update on public.festival_costs
  for each row execute function public.update_updated_at_column();

-- Only a festival can hold festival-wide expenses. Runs as the caller; every member can read the group.
create function private.require_festival_group() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not exists (select 1 from public.show_series g where g.id = new.series_id and g.type = 'festival') then
    raise exception using errcode = '22023', message = 'Festival-wide expenses belong to a festival.', hint = 'not_festival';
  end if;
  return new;
end;
$$;
create trigger require_festival_group before insert on public.festival_costs
  for each row execute function private.require_festival_group();
revoke all on function private.stamp_festival_cost_created(), private.require_festival_group() from public, anon, authenticated, service_role;

-- The batch save of the expense editor for one festival: the contract of public.save_show_costs (MIG-047) over festival_costs.
-- SECURITY INVOKER, so the owner-only grants and policies above apply unchanged.
create function public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb)
returns setof public.festival_costs
language plpgsql security invoker set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_type text;
  v_inserts jsonb := coalesce(p_changes -> 'inserts', '[]'::jsonb);
  v_updates jsonb := coalesce(p_changes -> 'updates', '[]'::jsonb);
  v_deletes jsonb := coalesce(p_changes -> 'deletes', '[]'::jsonb);
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can record expenses.';
  end if;
  if p_series_id is null or p_expected is null or jsonb_typeof(p_expected) <> 'array' or p_changes is null
     or jsonb_typeof(p_changes) <> 'object' or jsonb_typeof(v_inserts) <> 'array' or jsonb_typeof(v_updates) <> 'array'
     or jsonb_typeof(v_deletes) <> 'array' then
    raise exception using errcode = '22023', message = 'The expense changes are incomplete.';
  end if;
  if jsonb_array_length(v_inserts) + jsonb_array_length(v_updates) + jsonb_array_length(v_deletes) > 200
     or jsonb_array_length(p_expected) > 500 then
    raise exception using errcode = '22023', message = 'Too many expense changes at once.';
  end if;
  -- CASE fixes the order of the checks, so an amount is read as a number only once it is one.
  if exists (select 1 from jsonb_array_elements(v_inserts || v_updates) x
              where case
                when jsonb_typeof(x.value) <> 'object' then true
                when jsonb_typeof(x.value -> 'amount_minor') is distinct from 'number' then true
                when coalesce(jsonb_typeof(x.value -> 'note'), 'null') not in ('null', 'string') then true
                when not exists (select 1 from unnest(enum_range(null::public.cost_category)) c
                                  where c::text = x.value ->> 'category') then true
                else (x.value ->> 'amount_minor')::numeric <> trunc((x.value ->> 'amount_minor')::numeric)
                  or (x.value ->> 'amount_minor')::numeric not between 1 and 1000000000
              end) then
    raise exception using errcode = '22023', message = 'Each expense needs a category and a positive whole amount in cents.';
  end if;
  if exists (select 1 from jsonb_array_elements(v_deletes) x where jsonb_typeof(x.value) <> 'string')
     or exists (select 1 from jsonb_array_elements(v_updates) x where jsonb_typeof(x.value -> 'id') is distinct from 'string') then
    raise exception using errcode = '22023', message = 'An expense change names no expense.';
  end if;
  select g.type into v_type from public.show_series g where g.id = p_series_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Group not found.';
  end if;
  -- Existing rows can always be edited or removed (a group's type may change later); new ones need a festival.
  if jsonb_array_length(v_inserts) > 0 and v_type is distinct from 'festival' then
    raise exception using errcode = '22023', message = 'Festival-wide expenses belong to a festival.', hint = 'not_festival';
  end if;

  -- One save at a time for this member and festival, then compare with what the editor loaded.
  perform pg_advisory_xact_lock(hashtextextended('festival_costs:' || v_user::text || ':' || p_series_id::text, 0));
  if exists (
       (select c.id, c.updated_at from public.festival_costs c where c.series_id = p_series_id and c.user_id = v_user)
       except
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)))
     or exists (
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz))
       except
       (select c.id, c.updated_at from public.festival_costs c where c.series_id = p_series_id and c.user_id = v_user)) then
    raise exception using errcode = 'PT409', message = 'expenses_changed';
  end if;

  -- Every edited or removed expense is one of the rows just compared, and none is named twice.
  if exists (
       select 1 from (select x.value #>> '{}' as id from jsonb_array_elements(v_deletes) x
                      union all select x.value ->> 'id' from jsonb_array_elements(v_updates) x) named
        group by named.id
       having count(*) > 1
           or not exists (select 1 from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)
                           where e.id::text = named.id)) then
    raise exception using errcode = '22023', message = 'An expense change names an expense that is not in this list.';
  end if;

  delete from public.festival_costs c
   where c.series_id = p_series_id and c.user_id = v_user
     and c.id::text in (select x.value #>> '{}' from jsonb_array_elements(v_deletes) x);

  update public.festival_costs c
     set category = u.category, amount_minor = u.amount_minor, note = u.note
    from (select (x.value ->> 'id')::uuid as id, (x.value ->> 'category')::public.cost_category as category,
                 (x.value ->> 'amount_minor')::integer as amount_minor,
                 nullif(left(btrim(x.value ->> 'note'), 200), '') as note
            from jsonb_array_elements(v_updates) x) u
   where c.id = u.id and c.series_id = p_series_id and c.user_id = v_user
     and (c.category, c.amount_minor, c.note) is distinct from (u.category, u.amount_minor, u.note);

  insert into public.festival_costs (series_id, user_id, category, amount_minor, currency, note)
  select p_series_id, v_user, (x.value ->> 'category')::public.cost_category, (x.value ->> 'amount_minor')::integer, 'USD',
         nullif(left(btrim(x.value ->> 'note'), 200), '')
    from jsonb_array_elements(v_inserts) with ordinality as x(value, ord)
   order by x.ord;

  return query
    select c.* from public.festival_costs c
     where c.series_id = p_series_id and c.user_id = v_user
     order by c.created_at, c.id;
end;
$$;
comment on function public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb) is
  'MIG-089 (FT-0097): saves the caller''s additions, edits and removals of their own festival-wide expenses for one festival atomically, refusing a stale list (PT409 expenses_changed).';
revoke all on function public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb) to authenticated;

-- ====================================================================================================================
-- Member removal and account consolidation carry the new rows. Each function below is its newest definition plus the
-- statements that mention festival_costs; privileges and comments are kept by CREATE OR REPLACE.
-- ====================================================================================================================

create or replace function private.account_lifecycle_hold(p_user uuid)
 returns text
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select case
    when exists (select 1 from public.app_admins a where a.user_id = p_user) then 'administrator'
    when exists (select 1 from public.member_usernames m where m.user_id = p_user)
      or exists (select 1 from public.legacy_identities l where l.user_id = p_user)
      or exists (select 1 from public.rsvps r where r.user_id = p_user)
      or exists (select 1 from public.show_costs c where c.user_id = p_user)
      or exists (select 1 from public.festival_costs f where f.user_id = p_user)
      or exists (select 1 from public.merch_items i where i.user_id = p_user)
      or exists (select 1 from public.user_artists a where a.user_id = p_user)
      or exists (select 1 from public.user_badges b where b.user_id = p_user)
      or exists (select 1 from public.show_ticket_status s where s.user_id = p_user)
      or exists (select 1 from public.show_ticket_private t where t.user_id = p_user)
      or exists (select 1 from public.show_attendance_selections x where x.user_id = p_user)
      or exists (select 1 from public.invitations v where v.used_by = p_user)
      or exists (select 1 from private.audit_events e where e.actor_id = p_user)
      or exists (select 1 from private.registration_policy_audit g where g.changed_by = p_user)
      or exists (select 1 from public.profiles p where p.id = p_user and (p.username is not null or p.avatar_url is not null))
      then 'member'
  end
$function$;

create or replace function private.member_removal_plan(p_user uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_name text;
  v_username text;
  v_avatar text;
  v_has_profile boolean := false;
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user and not u.is_anonymous) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select true, p.display_name, p.username, p.avatar_url into v_has_profile, v_name, v_username, v_avatar
    from public.profiles p where p.id = p_user;
  if not coalesce(v_has_profile, false) then
    return jsonb_build_object('status', 'not_a_member');
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'is_admin', exists (select 1 from public.app_admins a where a.user_id = p_user),
    'confirm_with', lower(coalesce(v_username, btrim(v_name))),
    'has_username', v_username is not null,
    'delete', jsonb_build_object(
      'show_costs',     (select count(*) from public.show_costs   where user_id = p_user),
      'show_costs_claimed', (select count(*) from public.show_costs where user_id = p_user and legacy_user_name is not null),
      'festival_costs', (select count(*) from public.festival_costs where user_id = p_user),
      'merch_items',    (select count(*) from public.merch_items  where user_id = p_user),
      'merch_claimed',  (select count(*) from public.merch_items  where user_id = p_user and legacy_user_name is not null),
      'merch_images',   (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
      'user_badges',    (select count(*) from public.user_badges  where user_id = p_user),
      'user_artists',   (select count(*) from public.user_artists where user_id = p_user),
      'rsvps',          (select count(*) from public.rsvps        where user_id = p_user and name is null),
      'ticket_status',  (select count(*) from public.show_ticket_status  where user_id = p_user),
      'ticket_private', (select count(*) from public.show_ticket_private where user_id = p_user),
      'attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_user),
      'profile_photo',  case when v_avatar is null then 0 else 1 end),
    'detach', jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_user and name is not null)),
    'shared_shows', (
      select count(distinct r.show_id) from public.rsvps r
       where r.user_id = p_user and r.name is null and r.status = 'going'
         and exists (select 1 from public.rsvps o where o.show_id = r.show_id and o.status = 'going' and o.id <> r.id)),
    'release_legacy_identities', (select count(*) from public.legacy_identities where user_id = p_user),
    'retire_usernames', (select count(*) from public.member_usernames where user_id = p_user),
    'anonymise_invitations', (select count(*) from public.invitations where used_by = p_user),
    'anonymise_audit_events', (select count(*) from private.audit_events where actor_id = p_user)
                            + (select count(*) from private.registration_policy_audit where changed_by = p_user)
  );
end;
$function$;

create or replace function private.remove_member_data(p_user uuid, p_actor uuid, p_confirm text, p_digest text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
  perform 1 from public.festival_costs x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.merch_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_artists x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_badges x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.legacy_identities x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_set_picks x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_checklist_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.attendance_reviews x where x.user_id in (p_canonical, p_secondary) for update;

  v_plan := private.consolidation_plan(p_canonical, p_secondary, p_adopt_photo, p_adopt_bio);
  -- Running it again changes nothing and returns what was done.
  if v_plan ->> 'status' = 'already_consolidated' then return v_plan; end if;
  -- A show in the recycling bin does not stop its rows moving: the insert guard honours this setting until the function ends.
  perform set_config('show_tracker.recycled_writes', 'consolidation', true);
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
      'festival_costs', (select count(*) from public.festival_costs where user_id in (p_canonical, p_secondary)),
      'merch_items', (select count(*) from public.merch_items where user_id in (p_canonical, p_secondary)),
      'user_artists', (select count(*) from public.user_artists where user_id in (p_canonical, p_secondary)),
      'user_badges', (select count(*) from public.user_badges where user_id in (p_canonical, p_secondary)),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id in (p_canonical, p_secondary)),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id in (p_canonical, p_secondary)),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id in (p_canonical, p_secondary)),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id in (p_canonical, p_secondary)))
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
  -- Festival-wide expenses (MIG-089, FT-0097) follow the same rule: all kept, likely double entries noted and never removed.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'festival_costs', 'possible_duplicate', jsonb_build_object('moved_id', x.id, 'kept_id', y.id)
    from public.festival_costs x join public.festival_costs y on y.user_id = p_canonical and y.series_id = x.series_id and y.category = x.category
      and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')
   where x.user_id = p_secondary;
  with moved as (update public.festival_costs set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'festival_costs', 'moved', jsonb_build_object('id', m.id) from moved m;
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

  -- Post-show review (FT-0074, MIG-076). A review answer only stops a prompt: it is not attendance and changes none (DEC-117), so
  -- nothing here touches the answers, the selections or statistics. Both accounts are one person, so what either answered stands:
  -- a show reviewed on one side only is moved to the kept account, and where both answered the stronger answer stays (confirmed
  -- over dismissed; the kept account's on a tie). The kept account is therefore never asked again about a show either account
  -- already answered, and never twice about one show. A not yet visible review notification of the duplicate is withdrawn below
  -- with its other waiting notifications; the notification job withdraws the kept account's own once a review row exists.
  with clash as (
    select x.show_id, (x.status = 'confirmed' and y.status = 'dismissed') as b_wins
      from public.attendance_reviews x join public.attendance_reviews y on y.show_id = x.show_id and y.user_id = p_canonical
     where x.user_id = p_secondary
  ), gone as (
    delete from public.attendance_reviews t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'attendance_reviews', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.attendance_reviews set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'attendance_reviews', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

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
  -- Pronouns (V2.1 Task 8): the kept account's own are never replaced and two values are never combined; a value only the duplicate
  -- has moves across, whole, with no choice to make (the duplicate's profile row is archived above either way).
  update public.profiles set pronouns = b.pronouns where id = p_canonical and pronouns is null and b.pronouns is not null;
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
      'festival_costs', (select count(*) from public.festival_costs where user_id = p_canonical),
      'merch_items', (select count(*) from public.merch_items where user_id = p_canonical),
      'user_artists', (select count(*) from public.user_artists where user_id = p_canonical),
      'user_badges', (select count(*) from public.user_badges where user_id = p_canonical),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id = p_canonical),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id = p_canonical),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id = p_canonical),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id = p_canonical))
    into v_after;
  if exists (select 1 from jsonb_each_text(v_before) t
              where t.value::bigint <> (v_after ->> t.key)::bigint + coalesce((v_dropped ->> t.key)::bigint, 0))
     or exists (select 1 from public.rsvps where user_id = p_secondary)
     or exists (select 1 from public.rsvp_guests where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_status where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_private where user_id = p_secondary)
     or exists (select 1 from public.show_attendance_selections where user_id = p_secondary)
     or exists (select 1 from public.show_costs where user_id = p_secondary)
     or exists (select 1 from public.festival_costs where user_id = p_secondary)
     or exists (select 1 from public.merch_items where user_id = p_secondary)
     or exists (select 1 from public.user_artists where user_id = p_secondary)
     or exists (select 1 from public.user_badges where user_id = p_secondary)
     or exists (select 1 from public.legacy_identities where user_id = p_secondary)
     or exists (select 1 from public.companion_set_picks where user_id = p_secondary)
     or exists (select 1 from public.companion_checklist_items where user_id = p_secondary)
     or exists (select 1 from public.attendance_reviews where user_id = p_secondary)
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

  perform set_config('show_tracker.recycled_writes', '', true);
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
