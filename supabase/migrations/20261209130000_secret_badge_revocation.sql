-- MAINT-19F (MIG-048, DEC-297): global revocation of one secret badge by an administrator.
--
--   secret_badge_definitions   revoked_at and revoked_reason. A revoked definition is always archived (constraint), so
--                              the MIG-040 award writer already ignores it. Revocation is permanent here: the revocation
--                              columns never change again and archived_at can never be cleared, so an ordinary Restore
--                              is refused (secret_badge_revoked). Deliberate reactivation would be a separate, future
--                              decision. A definition can only become revoked once no award of its key or merchandise
--                              twin remains. The definition, its key reservation and first_awarded_at (the artist and
--                              unlock-type lock) are kept.
--   user_badges                A trigger refuses any award of a revoked key or its twin, from every writer: the award
--                              writer, the legacy claim, a backfill, the Phase 9 import and the future reconciliation
--                              writer included.
--   public.revoke_secret_badge  SECURITY DEFINER, service_role only (the badge administration route, after
--                              requireAdmin, names the administrator in x-audit-actor; the function confirms that the
--                              named actor is an administrator). Under the badge input epoch lock it refuses a stale
--                              confirmation (PT409 revocation_changed), removes every award of the key and its twin
--                              (every member, every yearly edition, claimed or not), and marks the definition revoked
--                              and archived. A repeated request for a revoked badge changes nothing.
--   audit                      The definition update is recorded by the existing row trigger (archived, revoked, reason),
--                              with the removed award and member counts added to the same change. No member is named.
--
-- Data written by this migration: none (two nullable columns are added).
-- Apply before deploying the MAINT-19 application (its badge administration reads revoked_at and calls the function).
-- The application deployed before it keeps working against it.
-- Recovery (forward), only while no definition is revoked: drop function public.revoke_secret_badge(uuid, text, integer,
-- integer); drop trigger refuse_revoked_secret_award on public.user_badges; drop trigger secret_badge_revocation on
-- public.secret_badge_definitions; drop both private functions; restore the MIG-043 private.audit_rules() body; drop
-- the two constraints and the two columns. Once a definition is revoked, its removed awards exist only as counts in the
-- audit log: recovery of the awards is re-evaluation after a deliberate reactivation, never a restore of rows.

begin;

alter table public.secret_badge_definitions
  add column revoked_at timestamptz,
  add column revoked_reason text,
  add constraint secret_badge_definitions_revoked_archived check (revoked_at is null or archived_at is not null),
  add constraint secret_badge_definitions_revoked_reason check (
    (revoked_at is null) = (revoked_reason is null)
    and (revoked_reason is null or char_length(btrim(revoked_reason)) between 3 and 300));
comment on column public.secret_badge_definitions.revoked_at is
  'Set when an administrator revoked every award of this badge (MIG-048). Permanent: the badge stays archived and can never be awarded again.';
comment on column public.secret_badge_definitions.revoked_reason is
  'The administrator''s reason for the revocation, kept for the audit record (MIG-048).';

-- Revocation is one-way, and only a badge with no remaining award can become revoked.
create function private.secret_badge_revocation() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.revoked_at is not null then
    if new.revoked_at is distinct from old.revoked_at or new.revoked_reason is distinct from old.revoked_reason
       or new.archived_at is null then
      raise exception using errcode = '23514', message = 'secret_badge_revoked';
    end if;
  elsif new.revoked_at is not null
        and exists (select 1 from public.user_badges b where b.badge_key in (old.key, private.secret_twin_key(old.key))) then
    raise exception using errcode = '23514', message = 'secret_badge_awards_remain';
  end if;
  return new;
end;
$$;
revoke all on function private.secret_badge_revocation() from public, anon, authenticated, service_role;
create trigger secret_badge_revocation before update on public.secret_badge_definitions
  for each row execute function private.secret_badge_revocation();

-- No writer can award a revoked key or its merchandise twin again.
create function private.refuse_revoked_secret_award() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.badge_key like 'secret\_%' and exists (
       select 1 from public.secret_badge_definitions d
        where d.revoked_at is not null and new.badge_key in (d.key, private.secret_twin_key(d.key))) then
    raise exception using errcode = '23514', message = 'secret_badge_revoked';
  end if;
  return new;
end;
$$;
revoke all on function private.refuse_revoked_secret_award() from public, anon, authenticated, service_role;
create trigger refuse_revoked_secret_award before insert or update of badge_key on public.user_badges
  for each row execute function private.refuse_revoked_secret_award();

-- Audit coverage: the MIG-043 rules with the two revocation columns.
create or replace function private.audit_rules() returns table (table_name text, column_name text, rule text)
language sql immutable set search_path = ''
as $$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'), ('shows', 'slug', 'excluded'),
    ('show_series', 'id', 'excluded'), ('show_series', 'name', 'value'), ('show_series', 'type', 'value'),
    ('show_series', 'description', 'value'), ('show_series', 'artwork_url', 'image'), ('show_series', 'created_at', 'excluded'),
    ('show_series', 'slug', 'excluded'),
    ('artists', 'id', 'excluded'), ('artists', 'artist_name', 'value'), ('artists', 'disambiguation', 'value'),
    ('artists', 'spotify_id', 'value'), ('artists', 'spotify_url', 'link'), ('artists', 'image_url', 'image'),
    ('artists', 'is_active', 'value'), ('artists', 'genres', 'excluded'), ('artists', 'popularity', 'excluded'),
    ('artists', 'followers_count', 'excluded'), ('artists', 'last_checked', 'excluded'), ('artists', 'created_by', 'excluded'),
    ('artists', 'created_at', 'excluded'), ('artists', 'slug', 'excluded'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded'),
    ('secret_badge_definitions', 'id', 'excluded'), ('secret_badge_definitions', 'key', 'excluded'),
    ('secret_badge_definitions', 'spotify_id', 'value'), ('secret_badge_definitions', 'name', 'value'),
    ('secret_badge_definitions', 'description', 'presence'), ('secret_badge_definitions', 'image_url', 'image'),
    ('secret_badge_definitions', 'created_at', 'excluded'), ('secret_badge_definitions', 'scope', 'value'),
    ('secret_badge_definitions', 'archived_at', 'value'), ('secret_badge_definitions', 'first_awarded_at', 'excluded'),
    ('secret_badge_definitions', 'revoked_at', 'value'), ('secret_badge_definitions', 'revoked_reason', 'value')
$$;
revoke all on function private.audit_rules() from public, anon, authenticated, service_role;

-- SECURITY DEFINER: members and the secret-key client cannot delete awards (MIG-035), and the definition's revocation
-- columns change only here. Authorization: execute is granted to service_role only, and the audited actor must be an
-- administrator (the route names the signed-in administrator after requireAdmin()).
create function public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor record;
  v_definition public.secret_badge_definitions;
  v_awards integer;
  v_members integer;
  v_at timestamptz;
begin
  select a.kind, a.is_admin into v_actor from private.audit_actor() a;
  if v_actor.kind is distinct from 'member' or not coalesce(v_actor.is_admin, false) then
    raise exception using errcode = '42501', message = 'Only an administrator can revoke a secret badge.';
  end if;
  if p_id is null or p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then
    raise exception using errcode = '22023', message = 'A revocation needs a reason of 3 to 300 characters.';
  end if;

  -- Award writers hold the epoch lock until they commit: wait for any in flight, then hold the definition.
  perform 1 from private.badge_input_epoch where singleton for update;
  select * into v_definition from public.secret_badge_definitions d where d.id = p_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'secret_badge_not_found';
  end if;
  if v_definition.revoked_at is not null then
    return jsonb_build_object('already_revoked', true, 'awards', 0, 'members', 0, 'revoked_at', v_definition.revoked_at);
  end if;

  select count(*)::integer, count(distinct coalesce(b.user_id::text, 'legacy:' || b.legacy_user_name))::integer
    into v_awards, v_members
    from public.user_badges b
   where b.badge_key in (v_definition.key, private.secret_twin_key(v_definition.key));
  if v_awards is distinct from p_expected_awards or v_members is distinct from p_expected_members then
    raise exception using errcode = 'PT409', message = 'revocation_changed',
      detail = jsonb_build_object('awards', v_awards, 'members', v_members)::text;
  end if;

  delete from public.user_badges b where b.badge_key in (v_definition.key, private.secret_twin_key(v_definition.key));

  v_at := clock_timestamp();
  update public.secret_badge_definitions d
     set archived_at = coalesce(d.archived_at, v_at), revoked_at = v_at, revoked_reason = btrim(p_reason)
   where d.id = p_id;

  update private.audit_changes c
     set changes = c.changes || jsonb_build_object('revoked_awards', jsonb_build_object('to', v_awards),
                                                   'revoked_members', jsonb_build_object('to', v_members))
   where c.event_id = private.audit_event() and c.entity_type = 'secret_badge' and c.entity_id = p_id;

  return jsonb_build_object('already_revoked', false, 'awards', v_awards, 'members', v_members, 'revoked_at', v_at);
end;
$$;
comment on function public.revoke_secret_badge(uuid, text, integer, integer) is
  'MAINT-19F (MIG-048): an administrator removes every award of one secret badge and its merchandise twin and revokes it permanently, atomically and audited.';
revoke all on function public.revoke_secret_badge(uuid, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.revoke_secret_badge(uuid, text, integer, integer) to service_role;

commit;
