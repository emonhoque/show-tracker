-- Phase 4A (DEC-096, DEC-097, MIG-022): personal ticket status, shared and private halves.
--
-- Two relations, because RLS is row-level and column grants do not vary by row owner, so a single table
-- cannot show every member one column while hiding another from everyone but the owner:
--
--   public.show_ticket_status   COMMUNITY-readable. (show_id, user_id, status) and nothing else. Status is
--                               'secured' or 'not_yet'; "unspecified" is the absence of a row. Any member may read
--                               every row; a member writes only their own.
--   public.show_ticket_private  OWNER-only for every operation, including reads. Holds whether the one-time
--                               "Have you secured your ticket?" question has been answered or dismissed, an
--                               optional personal provider override, and an optional non-provider access method.
--
-- Neither table references rsvps or show_costs: removing or changing an RSVP, and recording or deleting an
-- expense, never touch them, and they never touch those. Both reference the show (ON DELETE CASCADE, like rsvps
-- and show_costs; show deletion is administrator-only, DEC-014) and the member (ON DELETE RESTRICT, DEC-021, so
-- removing an auth account is a deliberate administrative step that must clear its rows first). Existing members
-- and shows start with no rows: nothing is inferred from RSVPs or expenses.
--
-- Prompt rule: a row in show_ticket_private means the question is resolved (answered through Yes or Not yet,
-- through a manual edit, or dismissed). No row means never asked. Clearing a status deletes only the shared row;
-- the private row, and with it the resolved question, stays. Members cannot delete or reopen it.
--
-- Atomicity: public.save_my_ticket writes both relations in one statement-level transaction (SECURITY INVOKER,
-- so every row-level policy still applies to the caller; ownership is auth.uid(), never a parameter). Dismissing
-- the question touches only the private relation and is a single insert.
--
-- No service_role grant: the application reads and writes these tables with the member's own session.
--
-- Recovery (forward migration): drop function public.save_my_ticket(uuid, text, text, text); drop table
-- public.show_ticket_private; drop table public.show_ticket_status. This deletes every member's ticket records.

create table public.show_ticket_status (
  show_id uuid not null,
  user_id uuid not null,
  status text not null,
  updated_at timestamptz not null default now(),
  constraint show_ticket_status_pkey primary key (show_id, user_id),
  constraint show_ticket_status_status_check check (status in ('not_yet', 'secured')),
  constraint show_ticket_status_show_id_fkey foreign key (show_id) references public.shows (id) on delete cascade,
  constraint show_ticket_status_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict
);

create table public.show_ticket_private (
  show_id uuid not null,
  user_id uuid not null,
  question_state text not null,
  provider_override text,
  access_method text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint show_ticket_private_pkey primary key (show_id, user_id),
  constraint show_ticket_private_question_check check (question_state in ('answered', 'dismissed')),
  constraint show_ticket_private_provider_format
    check (provider_override is null or provider_override ~ '^[a-z][a-z0-9_]{0,31}$'),
  constraint show_ticket_private_access_check
    check (access_method is null or access_method in ('email', 'physical', 'guest_list', 'other')),
  constraint show_ticket_private_one_source check (provider_override is null or access_method is null),
  constraint show_ticket_private_show_id_fkey foreign key (show_id) references public.shows (id) on delete cascade,
  constraint show_ticket_private_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict
);

create index idx_show_ticket_status_user_id on public.show_ticket_status using btree (user_id);
create index idx_show_ticket_private_user_id on public.show_ticket_private using btree (user_id);

comment on table public.show_ticket_status is
  'Community-readable ticket status per member and show. Absent row = unspecified. Nothing private belongs here.';
comment on table public.show_ticket_private is
  'Owner-only ticket details and the one-time question state. A row means the question is resolved.';

alter table public.show_ticket_status enable row level security;
alter table public.show_ticket_private enable row level security;

revoke all on table public.show_ticket_status, public.show_ticket_private
  from public, anon, authenticated, service_role;

-- Shared status: every member reads; a member inserts, updates and deletes only their own row.
grant select, delete on public.show_ticket_status to authenticated;
grant insert (show_id, user_id, status, updated_at) on public.show_ticket_status to authenticated;
grant update (status, updated_at) on public.show_ticket_status to authenticated;

create policy show_ticket_status_select_members on public.show_ticket_status
  for select to authenticated
  using ((select private.is_member()));

create policy show_ticket_status_insert_own on public.show_ticket_status
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy show_ticket_status_update_own on public.show_ticket_status
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy show_ticket_status_delete_own on public.show_ticket_status
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- Private details: own rows only, for reading too. No delete grant (a member cannot reopen the question).
grant select on public.show_ticket_private to authenticated;
grant insert (show_id, user_id, question_state, provider_override, access_method)
  on public.show_ticket_private to authenticated;
grant update (provider_override, access_method, updated_at) on public.show_ticket_private to authenticated;

create policy show_ticket_private_select_own on public.show_ticket_private
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

create policy show_ticket_private_insert_own on public.show_ticket_private
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy show_ticket_private_update_own on public.show_ticket_private
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));

-- Replaces the caller's ticket record for one show in a single transaction: the shared status (NULL clears it),
-- the personal provider override and the non-provider access method. If the question was never resolved it is
-- recorded as answered; an existing 'answered' or 'dismissed' state is never changed. SECURITY INVOKER: the
-- caller's own privileges and row-level policies decide every write, and a non-member is refused by them.
create function public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;

  insert into public.show_ticket_private (show_id, user_id, question_state, provider_override, access_method)
  values (p_show_id, v_user, 'answered', p_provider, p_access)
  on conflict (show_id, user_id) do update
    set provider_override = excluded.provider_override,
        access_method = excluded.access_method,
        updated_at = now();

  if p_status is null then
    delete from public.show_ticket_status where show_id = p_show_id and user_id = v_user;
  else
    insert into public.show_ticket_status (show_id, user_id, status)
    values (p_show_id, v_user, p_status)
    on conflict (show_id, user_id) do update
      set status = excluded.status, updated_at = now();
  end if;
end;
$$;

revoke all on function public.save_my_ticket(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.save_my_ticket(uuid, text, text, text) to authenticated;
