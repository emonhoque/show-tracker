-- Show Tracker V2 · MIG-061 · invitation email delivery and link regeneration (B-122, DEC-466, FC-046)
--
-- 1. public.invitations.token_issued_at: when the current signup link was issued. A new link can be issued on the same
--    invitation (regeneration), so the expiry window is measured from it, not from the invitation's creation.
-- 2. private.invitation_email_sends: one row per attempt to submit an invitation email, with what the provider answered.
--    It holds no address, no link and no note: the recipient is the invitation's own address. Granted to no role.
-- 3. Four service-role functions: the allowance and latest attempts (read), the guarded claim of one email (daily limit,
--    cooldown, one attempt in flight), the attempt's result, and the regeneration of a signup link, which is audited.
-- 4. The audit log accepts the record type 'invitation'.
--
-- Hash-only tokens are unchanged: the database receives and keeps the SHA-256 of a link, never the link.
-- Every object is revoked from PUBLIC and the API roles before its minimal grant (DATABASE §2, DEC-081).

-- One transaction: a failure leaves nothing applied.
begin;

-- ====================================================================================================================
-- 1. Link issue time and the expiry window
-- ====================================================================================================================

alter table public.invitations add column token_issued_at timestamp with time zone;
update public.invitations set token_issued_at = created_at;
alter table public.invitations alter column token_issued_at set not null;
comment on column public.invitations.token_issued_at is
  'When the current signup link was issued: the creation time, or the last regeneration. The expiry window starts here.';

-- A new invitation's link is issued when the invitation is created, including rows written with an explicit creation time.
create function private.invitation_token_issued() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  new.token_issued_at := coalesce(new.token_issued_at, new.created_at);
  return new;
end;
$$;
create trigger invitations_token_issued before insert on public.invitations
  for each row execute function private.invitation_token_issued();

alter table public.invitations drop constraint invitations_expiry_window;
alter table public.invitations add constraint invitations_expiry_window check (
  token_issued_at >= created_at
  and expires_at > token_issued_at
  and expires_at <= token_issued_at + '30 days'::interval);

-- ====================================================================================================================
-- 2. Email attempts
-- ====================================================================================================================

create table private.invitation_email_sends (
  id                  bigint generated always as identity not null,
  invitation_id       uuid not null,
  attempt             integer not null,
  token_issued_at     timestamp with time zone not null,
  requested_by        uuid,
  requested_at        timestamp with time zone default now() not null,
  status              text default 'sending' not null,
  failure             text,
  provider_message_id text,
  finished_at         timestamp with time zone,
  constraint invitation_email_sends_pkey primary key (id),
  constraint invitation_email_sends_attempt_key unique (invitation_id, attempt),
  constraint invitation_email_sends_invitation_fkey foreign key (invitation_id) references public.invitations (id) on delete cascade,
  constraint invitation_email_sends_attempt_positive check (attempt > 0),
  constraint invitation_email_sends_status check (status in ('sending', 'submitted', 'failed', 'unknown')),
  constraint invitation_email_sends_failure_format check (failure is null or failure ~ '^[a-z_]{1,40}$'),
  constraint invitation_email_sends_message_id_format check (provider_message_id is null or provider_message_id ~ '^[A-Za-z0-9._:-]{1,100}$'),
  constraint invitation_email_sends_finished check ((status = 'sending') = (finished_at is null))
);
alter table private.invitation_email_sends enable row level security;
create index invitation_email_sends_requested_at on private.invitation_email_sends (requested_at);
comment on table private.invitation_email_sends is
  'One attempt to submit an invitation email to the provider. submitted = accepted by the provider, not delivered. No address, link or note is kept.';

-- An attempt counts against the daily allowance unless the provider definitely refused it.
create function private.invitation_email_counted(p_status text) returns boolean
language sql immutable set search_path = ''
as $$ select p_status in ('sending', 'submitted', 'unknown') $$;

-- Only an administrator, named by the audited actor of the request, may send or regenerate.
create function private.require_invitation_admin() returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor record;
begin
  select a.kind, a.id, a.is_admin into v_actor from private.audit_actor() a;
  if v_actor.kind is distinct from 'member' or not coalesce(v_actor.is_admin, false) then
    raise exception using errcode = '42501', message = 'Only an administrator can manage invitations.';
  end if;
  return v_actor.id;
end;
$$;

-- ====================================================================================================================
-- 3. Functions for the server (service role only)
-- ====================================================================================================================

-- The daily allowance and each invitation's latest attempt. An attempt still "sending" after two minutes was interrupted:
-- it is reported as unknown (it may have been sent) and keeps counting.
create function public.invitation_email_state(p_limit integer)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_used integer;
  v_next timestamptz;
begin
  perform private.require_invitation_admin();
  if p_limit is null or p_limit < 0 or p_limit > 1000 then
    raise exception using errcode = '22023', message = 'The daily invitation email limit must be between 0 and 1000.';
  end if;
  select count(*)::integer, min(s.requested_at) + interval '24 hours' into v_used, v_next
    from private.invitation_email_sends s
   where s.requested_at > now() - interval '24 hours' and private.invitation_email_counted(s.status);
  return jsonb_build_object(
    'allowance', jsonb_build_object('limit', p_limit, 'used', v_used, 'remaining', greatest(p_limit - v_used, 0),
                                    'next_slot_at', case when v_used >= p_limit then v_next end),
    'latest', coalesce((
      select jsonb_agg(jsonb_build_object(
               'invitation_id', l.invitation_id, 'attempt', l.attempt, 'requested_at', l.requested_at,
               'finished_at', l.finished_at, 'failure', l.failure,
               'current_link', l.token_issued_at = i.token_issued_at,
               'status', case when l.status = 'sending' and l.requested_at < now() - interval '2 minutes' then 'unknown' else l.status end))
        from (select distinct on (s.invitation_id) s.* from private.invitation_email_sends s
               order by s.invitation_id, s.attempt desc) l
        join public.invitations i on i.id = l.invitation_id), '[]'::jsonb));
end;
$$;

-- Claims one email for an invitation's current link, or says why not. Serialized by a transaction lock, so concurrent
-- requests cannot pass the daily limit, the cooldown or the one-attempt-in-flight rule together.
create function public.claim_invitation_email(p_invitation uuid, p_token_issued_at timestamptz, p_limit integer, p_cooldown_seconds integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := private.require_invitation_admin();
  v_inv public.invitations;
  v_used integer;
  v_last timestamptz;
  v_attempt integer;
  v_id bigint;
begin
  if p_limit is null or p_limit < 0 or p_limit > 1000 then
    raise exception using errcode = '22023', message = 'The daily invitation email limit must be between 0 and 1000.';
  end if;
  if p_cooldown_seconds is null or p_cooldown_seconds < 60 or p_cooldown_seconds > 3600 then
    raise exception using errcode = '22023', message = 'The resend cooldown must be between 60 and 3600 seconds.';
  end if;

  perform pg_advisory_xact_lock(hashtext('show-tracker:invitation-email-sends'));
  select * into v_inv from public.invitations i where i.id = p_invitation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_inv.used_at is not null then return jsonb_build_object('ok', false, 'reason', 'used'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if v_inv.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if p_token_issued_at is distinct from v_inv.token_issued_at then
    return jsonb_build_object('ok', false, 'reason', 'superseded');
  end if;

  -- An attempt left "sending" by an interrupted request becomes unknown: it may have been sent.
  update private.invitation_email_sends s set status = 'unknown', failure = 'interrupted', finished_at = now()
   where s.invitation_id = p_invitation and s.status = 'sending' and s.requested_at < now() - interval '2 minutes';
  if exists (select 1 from private.invitation_email_sends s where s.invitation_id = p_invitation and s.status = 'sending') then
    return jsonb_build_object('ok', false, 'reason', 'in_progress');
  end if;

  select max(s.requested_at) into v_last from private.invitation_email_sends s where s.invitation_id = p_invitation;
  if v_last is not null and v_last > now() - make_interval(secs => p_cooldown_seconds) then
    return jsonb_build_object('ok', false, 'reason', 'cooldown',
      'retry_after', ceil(extract(epoch from v_last + make_interval(secs => p_cooldown_seconds) - now()))::integer);
  end if;

  select count(*)::integer into v_used from private.invitation_email_sends s
   where s.requested_at > now() - interval '24 hours' and private.invitation_email_counted(s.status);
  if v_used >= p_limit then
    return jsonb_build_object('ok', false, 'reason', 'daily_limit', 'remaining', 0);
  end if;

  select coalesce(max(s.attempt), 0) + 1 into v_attempt from private.invitation_email_sends s where s.invitation_id = p_invitation;
  insert into private.invitation_email_sends (invitation_id, attempt, token_issued_at, requested_by)
    values (p_invitation, v_attempt, v_inv.token_issued_at, v_actor)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'send_id', v_id, 'attempt', v_attempt, 'remaining', greatest(p_limit - v_used - 1, 0));
end;
$$;

-- Records the provider's answer for a claimed attempt. Only an attempt still in flight changes.
create function public.finish_invitation_email(p_send_id bigint, p_status text, p_failure text, p_message_id text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_n integer;
begin
  perform private.require_invitation_admin();
  if p_status not in ('submitted', 'failed', 'unknown') then
    raise exception using errcode = '22023', message = 'An attempt ends as submitted, failed or unknown.';
  end if;
  update private.invitation_email_sends s
     set status = p_status,
         failure = case when p_status = 'submitted' then null else p_failure end,
         provider_message_id = case when p_status = 'submitted' then p_message_id end,
         finished_at = now()
   where s.id = p_send_id and s.status = 'sending';
  get diagnostics v_n = row_count;
  return v_n = 1;
end;
$$;

-- Issues a new signup link on the same invitation: the previous link stops working at once, the legacy identity mappings and
-- the note stay. Refused for a used or revoked invitation and while an email of the current link is being sent. The row
-- lock orders it against registration (private.guard_registration_insert locks the same row): whichever commits first wins.
create function public.regenerate_invitation_link(p_invitation uuid, p_token_hash text, p_days integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invitations;
  v_at timestamptz := now();
  v_label text;
begin
  perform private.require_invitation_admin();
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'A link is stored as its SHA-256 hash.';
  end if;
  if p_days is null or p_days not in (1, 3, 7, 14, 30) then
    raise exception using errcode = '22023', message = 'A link is valid for 1, 3, 7, 14 or 30 days.';
  end if;

  select * into v_inv from public.invitations i where i.id = p_invitation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_inv.used_at is not null then return jsonb_build_object('ok', false, 'reason', 'used'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if exists (select 1 from private.invitation_email_sends s
              where s.invitation_id = p_invitation and s.status = 'sending' and s.requested_at >= now() - interval '2 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'in_progress');
  end if;

  update public.invitations i
     set token_hash = p_token_hash, token_issued_at = v_at, expires_at = v_at + make_interval(days => p_days)
   where i.id = p_invitation;

  -- The audit label masks the address (first character and domain), so the log never keeps a full address that member
  -- removal later anonymises on the invitation. Neither link nor hash is recorded.
  v_label := case when position('@' in v_inv.email) > 1
                  then left(v_inv.email, 1) || chr(8230) || substr(v_inv.email, position('@' in v_inv.email))
                  else 'Invitation' end;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  values (private.audit_event(), 'invitation', v_inv.id, v_label, null, 'updated',
          jsonb_build_object('token_issued_at', jsonb_build_object('from', v_inv.token_issued_at, 'to', v_at),
                             'expires_at', jsonb_build_object('from', v_inv.expires_at, 'to', v_at + make_interval(days => p_days))))
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);

  return jsonb_build_object('ok', true, 'token_issued_at', v_at, 'expires_at', v_at + make_interval(days => p_days));
end;
$$;

-- ====================================================================================================================
-- 4. The audit log's record types
-- ====================================================================================================================

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist',
  'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation'));

-- ====================================================================================================================
-- Privileges
-- ====================================================================================================================

revoke all on table private.invitation_email_sends from public, anon, authenticated, service_role;
revoke all on sequence private.invitation_email_sends_id_seq from public, anon, authenticated, service_role;
revoke all on function private.invitation_token_issued(),
  private.invitation_email_counted(p_status text),
  private.require_invitation_admin(),
  public.invitation_email_state(p_limit integer),
  public.claim_invitation_email(p_invitation uuid, p_token_issued_at timestamptz, p_limit integer, p_cooldown_seconds integer),
  public.finish_invitation_email(p_send_id bigint, p_status text, p_failure text, p_message_id text),
  public.regenerate_invitation_link(p_invitation uuid, p_token_hash text, p_days integer)
  from public, anon, authenticated, service_role;
grant execute on function public.invitation_email_state(p_limit integer),
  public.claim_invitation_email(p_invitation uuid, p_token_issued_at timestamptz, p_limit integer, p_cooldown_seconds integer),
  public.finish_invitation_email(p_send_id bigint, p_status text, p_failure text, p_message_id text),
  public.regenerate_invitation_link(p_invitation uuid, p_token_hash text, p_days integer)
  to service_role;

commit;
