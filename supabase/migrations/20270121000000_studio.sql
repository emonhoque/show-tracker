-- MIG-154: Studio (V2.3.5): ticket stubs and dream festivals, private creations of a member (FT-0390, FT-0395, DEC-1008).
--
-- public.studio_creations holds both kinds. A member reads only their own rows, administrators included; nobody writes a row directly. The
-- functions below write, and they check before they write, so that no database error repeats a member's words in a log. No picture is stored:
-- the application draws a creation from what stands here. The Journal keeps its own tables, photos and limits.
--
-- A stub is a keepsake of one show the member went to. `facts` is the show as it was when the ticket was torn, with the number of the visit,
-- and `document` its design. Both stay as they are for good (private.studio_keeps_stub), whatever happens to the show; only the note in the
-- document can be written again. When the show is deleted, only the link goes (on delete set null).
--
-- A festival is invented. Its row has no show and names no show or venue; its artists are names. An artist chosen from the search also carries its
-- number as plain text, without a reference. Nothing here is attendance, and no statistic, badge or goal reads this table.
--
-- Compatibility: additive; the previous application knows none of it. Rollback: drop the functions and the table, as long as no member has
-- made anything.
begin;
set local lock_timeout = '5s';

-- What a document may hold, by kind. Immutable, because the table checks its rows with them.
create function private.studio_line(p_value jsonb, p_most integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_value) = 'string' and char_length(p_value #>> '{}') <= p_most and (p_value #>> '{}') !~ '[[:cntrl:]]', false)
$$;
create function private.studio_number(p_value jsonb, p_from integer, p_to integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p_value) = 'number' and p_value::text ~ '^[0-9]{1,6}$' then p_value::text::integer between p_from and p_to else false end
$$;

create function private.studio_stub_ok(p_document jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_document) is distinct from 'object' or octet_length(p_document::text) > 2048
     or p_document - array['format', 'design', 'color', 'note', 'printed'] <> '{}'::jsonb then return false; end if;
  if not (private.studio_number(p_document -> 'format', 1, 99) and private.studio_number(p_document -> 'color', 0, 9)
          and private.studio_line(p_document -> 'note', 60) and private.studio_line(p_document -> 'design', 20)
          and p_document ->> 'design' ~ '^[a-z]+$') then return false; end if;
  -- The four colors the stub was printed in when it was torn, some taken from the show's poster: a later change of the designs leaves them alone.
  if jsonb_typeof(p_document -> 'printed') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_document -> 'printed') <> 4 then return false; end if;
  return not exists (select 1 from jsonb_array_elements(p_document -> 'printed') c where jsonb_typeof(c) <> 'string' or c #>> '{}' !~ '^#[0-9a-f]{6}$');
end;
$$;

create function private.studio_facts_ok(p_facts jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_facts) is distinct from 'object' or octet_length(p_facts::text) > 16384
     or p_facts - array['showName', 'day', 'venue', 'city', 'code', 'artists', 'stamp', 'no', 'visit', 'again', 'posterUrl'] <> '{}'::jsonb then return false; end if;
  if jsonb_typeof(p_facts -> 'showName') is distinct from 'string' or jsonb_typeof(p_facts -> 'venue') is distinct from 'string'
     or jsonb_typeof(p_facts -> 'city') is distinct from 'string' or jsonb_typeof(p_facts -> 'artists') is distinct from 'array'
     or coalesce(p_facts ->> 'day', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  if not (private.studio_number(p_facts -> 'no', 1, 999999) and private.studio_number(p_facts -> 'visit', 0, 999999)) then return false; end if;
  if jsonb_typeof(p_facts -> 'again') = 'object' then
    if jsonb_typeof(p_facts #> '{again,artist}') is distinct from 'string' or not private.studio_number(p_facts #> '{again,times}', 2, 999999) then return false; end if;
  elsif jsonb_typeof(p_facts -> 'again') is distinct from 'null' then return false;
  end if;
  return jsonb_typeof(p_facts -> 'posterUrl') = 'null' or private.studio_line(p_facts -> 'posterUrl', 2048);
end;
$$;

-- One to eight artists of one set; more than one play it back to back.
create function private.studio_together_ok(p_artists jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_artists) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_artists) not between 1 and 8 then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(p_artists) f
     where case when jsonb_typeof(f) = 'object' then not (
             f - array['name', 'artist', 'spotify'] = '{}'::jsonb
             and private.studio_line(f -> 'name', 60) and btrim(f ->> 'name') <> ''
             and (not f ? 'artist' or private.studio_line(f -> 'artist', 36)) and (not f ? 'spotify' or private.studio_line(f -> 'spotify', 22))) else true end);
end;
$$;

create function private.studio_festival_ok(p_document jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_document) is distinct from 'object' or octet_length(p_document::text) > 114688
     or p_document - array['format', 'name', 'design', 'color', 'order', 'days', 'acts'] <> '{}'::jsonb then return false; end if;
  if not (private.studio_number(p_document -> 'format', 1, 99) and private.studio_number(p_document -> 'color', 0, 9)
          and private.studio_number(p_document -> 'days', 1, 4) and private.studio_line(p_document -> 'name', 40)
          and private.studio_line(p_document -> 'design', 20) and p_document ->> 'design' ~ '^[a-z]+$'
          and coalesce(p_document ->> 'order', '') in ('billing', 'az')) then return false; end if;
  if jsonb_typeof(p_document -> 'acts') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_document -> 'acts') > 120 then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(p_document -> 'acts') a
     where case when jsonb_typeof(a) = 'object' then not (
             a - array['id', 'artists', 'label', 'tier', 'day'] = '{}'::jsonb
             and private.studio_number(a -> 'id', 1, 120) and private.studio_number(a -> 'tier', 0, 2) and private.studio_number(a -> 'day', 0, 3)
             and (not a ? 'label' or (private.studio_line(a -> 'label', 40) and btrim(a ->> 'label') <> ''))
             and private.studio_together_ok(a -> 'artists')) else true end);
end;
$$;
revoke all on function private.studio_line(jsonb, integer), private.studio_number(jsonb, integer, integer), private.studio_stub_ok(jsonb),
  private.studio_facts_ok(jsonb), private.studio_together_ok(jsonb), private.studio_festival_ok(jsonb) from public, anon, authenticated, service_role;

create table public.studio_creations (
  id         uuid primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null,
  show_id    uuid references public.shows (id) on delete set null,
  facts      jsonb,
  document   jsonb not null,
  revision   integer not null default 1,
  last_save  uuid not null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint studio_creations_kind check (kind in ('stub', 'festival')),
  constraint studio_creations_one_stub_for_a_show unique (user_id, show_id),
  constraint studio_creations_stub check (kind <> 'stub' or (facts is not null and private.studio_facts_ok(facts) and private.studio_stub_ok(document))),
  constraint studio_creations_festival check (kind <> 'festival' or (show_id is null and facts is null and private.studio_festival_ok(document)))
);
create index studio_creations_show_id on public.studio_creations (show_id) where show_id is not null;
comment on table public.studio_creations is
  'Ticket stubs and dream festivals of a member (FT-0390, FT-0395). Private: only their member reads them. facts keeps the show of a stub as it was when the ticket was torn; show_id is empty when that show was deleted for good, and for every festival.';

alter table public.studio_creations enable row level security;
revoke all on table public.studio_creations from public, anon, authenticated, service_role;
grant select on table public.studio_creations to authenticated;
create policy studio_creations_select_own on public.studio_creations for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- The last line behind the functions: whoever writes, a torn stub keeps its show, its count and its design. The link to the show may go.
create function private.studio_keeps_stub()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id or new.kind <> old.kind or new.created_at <> old.created_at
     or (old.kind = 'stub' and (new.facts is distinct from old.facts or new.document - 'note' <> old.document - 'note'
         or (new.show_id is not null and new.show_id is distinct from old.show_id))) then
    raise exception 'A torn ticket stub stays as it is' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.studio_keeps_stub() from public, anon, authenticated, service_role;
create trigger studio_creations_keeps_stub before update on public.studio_creations for each row execute function private.studio_keeps_stub();

create function private.studio_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Off for members means still open to an administrator who tries it out ("Preview for me").
  select (select private.is_member())
     and (coalesce((select f.enabled from private.feature_settings f where f.feature = 'studio'), false) or (select private.is_admin()))
$$;
revoke all on function private.studio_open() from public, anon, authenticated, service_role;
comment on function private.studio_open() is 'Whether the caller may make or change something in Studio now. Reading and deleting one''s own creations never depends on it.';

-- Every writer of one member's creations waits here, so that two saves together cannot pass the limit.
create function private.studio_lock(p_user uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.studio:' || p_user::text, 0))
$$;
revoke all on function private.studio_lock(uuid) from public, anon, authenticated, service_role;

-- SECURITY DEFINER for the four functions of a member: the table takes no direct write. Each asks who calls and touches only their rows.
create function public.tear_studio_stub(p_save uuid, p_stub uuid, p_show uuid, p_facts jsonb, p_document jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.studio_creations;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Studio' using errcode = '42501';
  end if;
  if p_save is null or p_stub is null or p_show is null or not private.studio_facts_ok(p_facts) or not private.studio_stub_ok(p_document) then
    raise exception 'This stub cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.studio_lock(v_user);
  select * into v_old from public.studio_creations c where c.id = p_stub;
  if found then
    if v_old.user_id <> v_user then return jsonb_build_object('status', 'not_found'); end if;
    -- The answer to this very save got lost: it is given again, and nothing is done twice. This holds also after Studio was turned off.
    if v_old.last_save = p_save then return jsonb_build_object('status', 'saved', 'revision', v_old.revision); end if;
    return jsonb_build_object('status', 'revision', 'revision', v_old.revision, 'save', v_old.last_save);
  end if;
  if not (select private.studio_open()) then return jsonb_build_object('status', 'off'); end if;
  -- A ticket is torn for a show the member went to, whose day at the venue has come and which was neither postponed nor cancelled (MIG-152). The show row is held until the stub stands.
  perform 1 from public.shows s where s.id = p_show and s.recycled_at is null for key share;
  if not found or not exists (
    select 1 from public.shows s join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
      left join public.venues v on v.id = s.venue_id
     where s.id = p_show and s.lifecycle_status is null
       and (s.date_time at time zone private.show_zone(v.time_zone))::date <= (now() at time zone private.show_zone(v.time_zone))::date) then
    return jsonb_build_object('status', 'not_attended');
  end if;
  if exists (select 1 from public.studio_creations c where c.user_id = v_user and c.show_id = p_show) then
    return jsonb_build_object('status', 'exists');
  end if;
  insert into public.studio_creations (id, user_id, kind, show_id, facts, document, last_save)
    values (p_stub, v_user, 'stub', p_show, p_facts, p_document, p_save);
  return jsonb_build_object('status', 'saved', 'revision', 1);
end;
$$;
revoke all on function public.tear_studio_stub(uuid, uuid, uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.tear_studio_stub(uuid, uuid, uuid, jsonb, jsonb) to authenticated;
comment on function public.tear_studio_stub(uuid, uuid, uuid, jsonb, jsonb) is
  'Makes the caller''s ticket stub for one show they went to. Its show, count and design never change afterwards.';

create function public.note_studio_stub(p_save uuid, p_stub uuid, p_base integer, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.studio_creations;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Studio' using errcode = '42501';
  end if;
  if p_save is null or p_stub is null or p_base is null or not private.studio_line(to_jsonb(p_note), 60) then
    raise exception 'This note cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.studio_lock(v_user);
  select * into v_old from public.studio_creations c where c.id = p_stub and c.user_id = v_user and c.kind = 'stub' for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_old.last_save = p_save then return jsonb_build_object('status', 'saved', 'revision', v_old.revision); end if;
  if v_old.revision <> p_base then return jsonb_build_object('status', 'revision', 'revision', v_old.revision, 'save', v_old.last_save); end if;
  if not (select private.studio_open()) then return jsonb_build_object('status', 'off'); end if;
  update public.studio_creations c set document = jsonb_set(c.document, '{note}', to_jsonb(p_note)), last_save = p_save, revision = c.revision + 1, updated_at = now()
   where c.id = p_stub;
  return jsonb_build_object('status', 'saved', 'revision', v_old.revision + 1);
end;
$$;
revoke all on function public.note_studio_stub(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.note_studio_stub(uuid, uuid, integer, text) to authenticated;
comment on function public.note_studio_stub(uuid, uuid, integer, text) is 'Writes the note on one stub of the caller; nothing else of a stub can change.';

create function public.save_studio_festival(p_save uuid, p_festival uuid, p_base integer, p_document jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.studio_creations;
  v_new boolean;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Studio' using errcode = '42501';
  end if;
  if p_save is null or p_festival is null or p_base is null or p_base < 0 or not private.studio_festival_ok(p_document) then
    raise exception 'This festival cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.studio_lock(v_user);
  select * into v_old from public.studio_creations c where c.id = p_festival for update;
  v_new := not found;
  if not v_new then
    if v_old.user_id <> v_user or v_old.kind <> 'festival' then return jsonb_build_object('status', 'not_found'); end if;
    if v_old.last_save = p_save then return jsonb_build_object('status', 'saved', 'revision', v_old.revision); end if;
    if v_old.revision <> p_base then return jsonb_build_object('status', 'revision', 'revision', v_old.revision, 'save', v_old.last_save); end if;
  elsif p_base <> 0 then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not (select private.studio_open()) then return jsonb_build_object('status', 'off'); end if;
  if v_new then
    -- A member may have more after two accounts were joined; those stay, and can be changed.
    if (select count(*) from public.studio_creations c where c.user_id = v_user and c.kind = 'festival') >= 50 then
      return jsonb_build_object('status', 'full');
    end if;
    insert into public.studio_creations (id, user_id, kind, document, last_save) values (p_festival, v_user, 'festival', p_document, p_save);
    return jsonb_build_object('status', 'saved', 'revision', 1);
  end if;
  update public.studio_creations c set document = p_document, last_save = p_save, revision = c.revision + 1, updated_at = now() where c.id = p_festival;
  return jsonb_build_object('status', 'saved', 'revision', v_old.revision + 1);
end;
$$;
revoke all on function public.save_studio_festival(uuid, uuid, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_studio_festival(uuid, uuid, integer, jsonb) to authenticated;
comment on function public.save_studio_festival(uuid, uuid, integer, jsonb) is
  'Saves one dream festival of the caller. The same save number is answered again and never carried out twice.';

create function public.delete_studio_creation(p_creation uuid, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.studio_creations;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Studio' using errcode = '42501';
  end if;
  perform private.studio_lock(v_user);
  select * into v_old from public.studio_creations c where c.id = p_creation and c.user_id = v_user for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_old.revision is distinct from p_revision then return jsonb_build_object('status', 'revision', 'revision', v_old.revision, 'save', v_old.last_save); end if;
  delete from public.studio_creations c where c.id = p_creation;
  return jsonb_build_object('status', 'deleted');
end;
$$;
revoke all on function public.delete_studio_creation(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.delete_studio_creation(uuid, integer) to authenticated;
comment on function public.delete_studio_creation(uuid, integer) is 'Deletes one stub or festival of the caller.';

create function public.studio_access(p_preview boolean default false)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not (select private.is_member()) then 'off'
    when coalesce((select f.enabled from private.feature_settings f where f.feature = 'studio'), false) then 'on'
    when p_preview and (select private.is_admin()) then 'preview'
    else 'off'
  end
$$;
comment on function public.studio_access(boolean) is
  'Whether the caller is shown Studio: on, preview (off for members, asked for by an administrator) or off. It says nothing about the Journal, which has its own switch.';
revoke all on function public.studio_access(boolean) from public, anon, authenticated, service_role;
grant execute on function public.studio_access(boolean) to authenticated;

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
