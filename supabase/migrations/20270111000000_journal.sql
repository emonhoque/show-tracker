-- MIG-135 (V2.3.0): the Journal, a private card of a member's own for a concert (FT-0077, FT-0079, DEC-998, DEC-999).
--
-- public.journal_cards holds the cards, public.journal_photos the names of their pictures. A member reads only their own rows, administrators
-- included; nobody writes a row directly. The functions below write, and they check before they write, so that no database error repeats
-- a member's words in a log.
--
-- A card belongs to its member and not to the show: it keeps the facts of the show itself, and when the show is deleted for good only
-- the link goes (on delete set null).
--
-- A photo is reserved, sent to the private store (MIG-136), confirmed, and belongs to a card once a save names it. Every way a photo
-- row can go (a save without it, a deleted card, a removed member) puts its file on private.journal_file_removals through one trigger.
-- A row that is gone never comes back, so a file on that list can never be a photo of a saved card. The file itself goes a day later,
-- through the Storage service: a backup copies the database first and the files after it, and finds every file it names.
--
-- Limits (private.journal_settings): megabytes for each member, set by administrators; notice at 70 percent of the whole store, no new
-- photos at 90. Small pictures of whole cards are never refused, so a saved card can always be changed.
--
-- Compatibility: additive; the previous application knows none of it. Rollback: drop the functions, the tables and the settings, as long
-- as no member has a card.
begin;

create table public.journal_cards (
  id         uuid primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  show_id    uuid references public.shows (id) on delete set null,
  facts      jsonb not null,
  layout     jsonb not null,
  notes      text not null default '',
  revision   integer not null default 1,
  last_save  uuid not null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint journal_cards_one_for_a_show unique (user_id, show_id),
  constraint journal_cards_notes_length check (char_length(notes) <= 10000),
  constraint journal_cards_layout_size check (jsonb_typeof(layout) = 'object' and octet_length(layout::text) <= 81920),
  constraint journal_cards_facts_size check (jsonb_typeof(facts) = 'object' and octet_length(facts::text) <= 16384)
);
create index journal_cards_show_id on public.journal_cards (show_id) where show_id is not null;
comment on table public.journal_cards is
  'One Journal card of a member (FT-0077, MIG-135). Private: only its member reads it. show_id is empty when the show was deleted for good; facts keeps what the card says about it.';

create table public.journal_photos (
  id         uuid primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  meant_for  uuid not null,
  card_id    uuid references public.journal_cards (id) on delete cascade,
  kind       text not null,
  file       uuid not null default gen_random_uuid() unique,
  bytes      integer not null,
  arrived    boolean not null default false,
  created_at timestamp with time zone not null default now(),
  constraint journal_photos_kind check (kind in ('photo', 'preview')),
  constraint journal_photos_bytes check (bytes between 1 and 1048576),
  constraint journal_photos_kept_arrived check (card_id is null or arrived)
);
create index journal_photos_user_id on public.journal_photos (user_id);
create index journal_photos_card_id on public.journal_photos (card_id) where card_id is not null;
create index journal_photos_waiting on public.journal_photos (created_at) where card_id is null;
comment on table public.journal_photos is
  'A picture of the Journal (FT-0079, MIG-135). Without card_id it waits for a save and is tidied away after a day. file names the object in the private bucket "journal".';

alter table public.journal_cards enable row level security;
alter table public.journal_photos enable row level security;
revoke all on table public.journal_cards, public.journal_photos from public, anon, authenticated, service_role;
grant select on table public.journal_cards, public.journal_photos to authenticated;
create policy journal_cards_select_own on public.journal_cards for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy journal_photos_select_own on public.journal_photos for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

create table private.journal_file_removals (
  file       uuid primary key,
  bytes      integer not null,
  due_at     timestamp with time zone not null default now() + interval '1 day',
  taken_at   timestamp with time zone,
  attempts   integer not null default 0
);
create index journal_file_removals_due_at on private.journal_file_removals (due_at);
alter table private.journal_file_removals enable row level security;
revoke all on table private.journal_file_removals from public, anon, authenticated, service_role;
comment on table private.journal_file_removals is
  'Files of the Journal that belong to no photo any more and are deleted from the store (MIG-135). It names no member and no card.';

create table private.journal_settings (
  singleton      boolean primary key default true check (singleton),
  member_mb      integer not null default 250 check (member_mb between 1 and 1000),
  store_mb       integer not null default 1000 check (store_mb between 100 and 1000000),
  notice_percent integer not null default 70 check (notice_percent between 1 and 99),
  stop_percent   integer not null default 90 check (stop_percent between 2 and 100),
  tidied_at      timestamp with time zone,
  tidied_files   integer not null default 0,
  tidy_failures  integer not null default 0,
  constraint journal_settings_notice_first check (notice_percent < stop_percent)
);
alter table private.journal_settings enable row level security;
revoke all on table private.journal_settings from public, anon, authenticated, service_role;
insert into private.journal_settings default values;
comment on table private.journal_settings is 'The limits of the Journal''s store and what the last tidying did (MIG-135). One row.';

-- SECURITY DEFINER: it writes to a private list, whoever deletes the photo (a save, a removed account, a cascade).
create function private.journal_list_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.journal_file_removals (file, bytes) values (old.file, old.bytes) on conflict (file) do nothing;
  -- Supabase refuses to delete an account that owns files. The file no longer belongs to anybody.
  if to_regclass('storage.objects') is not null then
    update storage.objects o set owner = null, owner_id = null
     where o.bucket_id = 'journal' and o.name = old.file::text || '.jpg' and (o.owner is not null or o.owner_id is not null);
  end if;
  return null;
end;
$$;
revoke all on function private.journal_list_file() from public, anon, authenticated, service_role;
create trigger journal_photos_list_file after delete on public.journal_photos for each row execute function private.journal_list_file();

create function private.journal_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Off for members means still open to an administrator who tries it out ("Preview for me").
  select (select private.is_member())
     and (coalesce((select f.enabled from private.feature_settings f where f.feature = 'journal'), false) or (select private.is_admin()))
$$;
revoke all on function private.journal_open() from public, anon, authenticated, service_role;
grant execute on function private.journal_open() to authenticated;
comment on function private.journal_open() is 'Whether the caller may write to the Journal now (MIG-135). Reading and deleting one''s own cards never depends on it.';

-- Every writer of one member's cards waits here, so that two saves together cannot pass the limit.
create function private.journal_lock(p_user uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.journal:' || p_user::text, 0))
$$;
revoke all on function private.journal_lock(uuid) from public, anon, authenticated, service_role;

create function private.journal_store_bytes()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(p.bytes) from public.journal_photos p), 0) + coalesce((select sum(r.bytes) from private.journal_file_removals r), 0)
$$;
revoke all on function private.journal_store_bytes() from public, anon, authenticated, service_role;

create function public.my_journal_storage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_used bigint;
  s private.journal_settings;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Journal' using errcode = '42501';
  end if;
  select * into s from private.journal_settings;
  select coalesce(sum(p.bytes), 0) into v_used from public.journal_photos p where p.user_id = v_user and p.kind = 'photo' and p.card_id is not null;
  return jsonb_build_object('used', v_used, 'limit', s.member_mb::bigint * 1048576,
    'reason', case when private.journal_store_bytes() >= s.store_mb::bigint * 1048576 * s.stop_percent / 100 then 'store'
                   when v_used >= s.member_mb::bigint * 1048576 then 'member' end);
end;
$$;
comment on function public.my_journal_storage() is
  'What the caller''s Journal photos take, the limit, and why no photo can be added now (store, member or nothing) (MIG-135).';
revoke all on function public.my_journal_storage() from public, anon, authenticated, service_role;
grant execute on function public.my_journal_storage() to authenticated;

-- SECURITY DEFINER for the four functions of a member: the tables take no direct write. Each asks who calls and touches only their rows.
create function public.reserve_journal_photo(p_photo uuid, p_card uuid, p_kind text, p_bytes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.journal_photos;
  v_file uuid;
  v_used bigint;
  s private.journal_settings;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Journal' using errcode = '42501';
  end if;
  if not (select private.journal_open()) then return jsonb_build_object('status', 'off'); end if;
  if p_photo is null or p_card is null or p_kind is null or p_kind not in ('photo', 'preview') or p_bytes is null or p_bytes < 1 then
    raise exception 'Name the photo, its card and its size' using errcode = '22023';
  end if;
  if p_bytes > 1048576 then return jsonb_build_object('status', 'too_large'); end if;
  perform private.journal_lock(v_user);
  select * into v_old from public.journal_photos p where p.id = p_photo;
  if found then
    -- The same photo sent again after a broken connection goes on where it was; anything else is somebody else's or another card's number.
    if v_old.user_id <> v_user or v_old.meant_for <> p_card or v_old.kind <> p_kind then return jsonb_build_object('status', 'conflict'); end if;
    return jsonb_build_object('status', 'ok', 'file', v_old.file, 'arrived', v_old.arrived, 'bytes', v_old.bytes);
  end if;
  if exists (select 1 from public.journal_cards c where c.id = p_card and c.user_id <> v_user) then
    return jsonb_build_object('status', 'conflict');
  end if;
  if (select count(*) from public.journal_photos p where p.user_id = v_user and p.card_id is null) >= 100 then
    return jsonb_build_object('status', 'too_many_waiting');
  end if;
  if p_kind = 'photo' then
    select * into s from private.journal_settings;
    if private.journal_store_bytes() + p_bytes > s.store_mb::bigint * 1048576 * s.stop_percent / 100 then
      return jsonb_build_object('status', 'store_full');
    end if;
    -- 12 MB more than the limit may wait, so that a new photo can arrive before the save lets the old one go. The save counts exactly.
    select coalesce(sum(p.bytes), 0) into v_used from public.journal_photos p where p.user_id = v_user and p.kind = 'photo';
    if v_used + p_bytes > s.member_mb::bigint * 1048576 + 12 * 1048576 then return jsonb_build_object('status', 'member_full'); end if;
  end if;
  insert into public.journal_photos (id, user_id, meant_for, kind, bytes) values (p_photo, v_user, p_card, p_kind, p_bytes) returning file into v_file;
  return jsonb_build_object('status', 'ok', 'file', v_file, 'arrived', false, 'bytes', p_bytes);
end;
$$;
revoke all on function public.reserve_journal_photo(uuid, uuid, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.reserve_journal_photo(uuid, uuid, text, integer) to authenticated;
comment on function public.reserve_journal_photo(uuid, uuid, text, integer) is
  'Reserves a place in the private store for one photo of the caller and names its file (MIG-135). Asked again for the same photo it answers the same.';

create function public.confirm_journal_photo(p_photo uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_photo public.journal_photos;
  v_bytes bigint;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Journal' using errcode = '42501';
  end if;
  if not (select private.journal_open()) then return jsonb_build_object('status', 'off'); end if;
  perform private.journal_lock(v_user);
  select * into v_photo from public.journal_photos p where p.id = p_photo and p.user_id = v_user;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if v_photo.arrived then return jsonb_build_object('status', 'ok', 'bytes', v_photo.bytes); end if;
  if to_regclass('storage.objects') is null then return jsonb_build_object('status', 'missing'); end if;
  -- The size is what the store holds, never what a browser says. The file stops belonging to the account, which could not be removed otherwise.
  update storage.objects o set owner = null, owner_id = null
   where o.bucket_id = 'journal' and o.name = v_photo.file::text || '.jpg'
  returning (o.metadata ->> 'size')::bigint into v_bytes;
  if v_bytes is null or v_bytes not between 1 and 1048576 then return jsonb_build_object('status', 'missing'); end if;
  update public.journal_photos set arrived = true, bytes = v_bytes::integer where id = p_photo;
  return jsonb_build_object('status', 'ok', 'bytes', v_bytes);
end;
$$;
revoke all on function public.confirm_journal_photo(uuid) from public, anon, authenticated, service_role;
grant execute on function public.confirm_journal_photo(uuid) to authenticated;
comment on function public.confirm_journal_photo(uuid) is
  'Records that a reserved photo of the caller is in the store, with the size the store holds (MIG-135).';

create function private.journal_saved(p_card public.journal_cards)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('status', 'saved', 'save', p_card.last_save, 'card', p_card.id, 'revision', p_card.revision,
    'photos', coalesce((select jsonb_agg(p.id order by p.id) from public.journal_photos p where p.card_id = p_card.id and p.kind = 'photo'), '[]'::jsonb))
$$;
revoke all on function private.journal_saved(public.journal_cards) from public, anon, authenticated, service_role;

create function public.save_journal_card(p_save uuid, p_card uuid, p_show uuid, p_base integer, p_facts jsonb, p_layout jsonb, p_notes text, p_preview uuid, p_photos uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_card public.journal_cards;
  v_new boolean;
  v_other uuid;
  v_names uuid[] := coalesce(p_photos, '{}') || p_preview;
  v_missing uuid[];
  v_before bigint;
  v_after bigint;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Journal' using errcode = '42501';
  end if;
  if p_save is null or p_card is null or p_base is null or p_base < 0 or p_preview is null or p_notes is null or char_length(p_notes) > 10000
     or cardinality(coalesce(p_photos, '{}')) > 12
     or (select count(distinct n) from unnest(v_names) n) <> cardinality(v_names)
     or not coalesce(jsonb_typeof(p_layout) = 'object' and octet_length(p_layout::text) <= 81920, false)
     or not coalesce(jsonb_typeof(p_facts) = 'object' and octet_length(p_facts::text) <= 16384, false) then
    raise exception 'This card cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.journal_lock(v_user);
  select * into v_card from public.journal_cards c where c.id = p_card for update;
  v_new := not found;
  if not v_new then
    if v_card.user_id <> v_user then return jsonb_build_object('status', 'not_found'); end if;
    -- The answer to this very save got lost: it is given again, and nothing is done twice. This holds also after the Journal was turned off.
    if v_card.last_save = p_save then return private.journal_saved(v_card); end if;
    if v_card.revision <> p_base then return jsonb_build_object('status', 'revision', 'revision', v_card.revision); end if;
  elsif p_base <> 0 then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not (select private.journal_open()) then return jsonb_build_object('status', 'off'); end if;

  if v_new then
    -- A new card is for a show the member went to, whose day at the venue has come. The show row is held until the card stands.
    perform 1 from public.shows s where s.id = p_show and s.recycled_at is null for key share;
    if not found or not exists (
      select 1 from public.shows s join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
        left join public.venues v on v.id = s.venue_id
       where s.id = p_show
         and (s.date_time at time zone private.show_zone(v.time_zone))::date <= (now() at time zone private.show_zone(v.time_zone))::date) then
      return jsonb_build_object('status', 'not_attended');
    end if;
    select c.id into v_other from public.journal_cards c where c.user_id = v_user and c.show_id = p_show;
    if found then return jsonb_build_object('status', 'card_exists', 'card', v_other); end if;
  end if;

  -- Every photo the card names must have arrived and be meant for this card. A photo that is gone is sent again under a new number.
  select coalesce(array_agg(n), '{}') into v_missing from unnest(v_names) n
   where not exists (select 1 from public.journal_photos p
                      where p.id = n and p.user_id = v_user and p.meant_for = p_card and p.arrived and p.kind = case when n = p_preview then 'preview' else 'photo' end);
  if cardinality(v_missing) > 0 then return jsonb_build_object('status', 'missing_photos', 'photos', to_jsonb(v_missing)); end if;

  -- The limit counts what the member's photos take after this save. A save that takes no more room than before always passes.
  select coalesce(sum(p.bytes), 0), coalesce(sum(p.bytes) filter (where p.card_id <> p_card or p.id = any (v_names)), 0)
    into v_before, v_after
    from public.journal_photos p where p.user_id = v_user and p.kind = 'photo' and (p.card_id is not null);
  select v_after + coalesce(sum(p.bytes), 0) into v_after
    from public.journal_photos p where p.id = any (v_names) and p.kind = 'photo' and p.card_id is null;
  if v_after > v_before and v_after > (select s.member_mb::bigint * 1048576 from private.journal_settings s) then
    return jsonb_build_object('status', 'member_full');
  end if;

  if v_new then
    insert into public.journal_cards (id, user_id, show_id, facts, layout, notes, last_save)
      values (p_card, v_user, p_show, p_facts, p_layout, p_notes, p_save) returning * into v_card;
  else
    update public.journal_cards c set facts = p_facts, layout = p_layout, notes = p_notes, last_save = p_save,
           revision = c.revision + 1, updated_at = now()
     where c.id = p_card returning * into v_card;
  end if;
  update public.journal_photos p set card_id = p_card where p.id = any (v_names) and p.card_id is null;
  delete from public.journal_photos p where p.card_id = p_card and p.id <> all (v_names);
  return private.journal_saved(v_card);
end;
$$;
revoke all on function public.save_journal_card(uuid, uuid, uuid, integer, jsonb, jsonb, text, uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.save_journal_card(uuid, uuid, uuid, integer, jsonb, jsonb, text, uuid, uuid[]) to authenticated;
comment on function public.save_journal_card(uuid, uuid, uuid, integer, jsonb, jsonb, text, uuid, uuid[]) is
  'Saves one card of the caller, all or nothing (MIG-135): words, layout and exactly the photos it names. The same save number is answered again and never carried out twice.';

create function public.delete_journal_card(p_card uuid, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_card public.journal_cards;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Journal' using errcode = '42501';
  end if;
  perform private.journal_lock(v_user);
  select * into v_card from public.journal_cards c where c.id = p_card and c.user_id = v_user for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_card.revision is distinct from p_revision then return jsonb_build_object('status', 'revision', 'revision', v_card.revision); end if;
  delete from public.journal_cards c where c.id = p_card;
  return jsonb_build_object('status', 'deleted');
end;
$$;
revoke all on function public.delete_journal_card(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.delete_journal_card(uuid, integer) to authenticated;
comment on function public.delete_journal_card(uuid, integer) is 'Deletes one card of the caller with its notes; its files go on the list to delete (MIG-135).';

-- The tidying, for the scheduled job only. It takes files under a lease of 15 minutes, so that two runs never take the same one.
create function public.take_journal_files_to_delete(p_limit integer default 100)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_files uuid[];
begin
  -- Photos sent for a card that was never saved. The device still has them and sends them again. Under the member's lock: never beside a save.
  for v_user in
    select distinct p.user_id from public.journal_photos p where p.card_id is null and p.created_at < now() - interval '1 day' order by p.user_id limit 50
  loop
    perform private.journal_lock(v_user);
    delete from public.journal_photos p where p.user_id = v_user and p.card_id is null and p.created_at < now() - interval '1 day';
  end loop;
  with due as (
    select r.file from private.journal_file_removals r
     where r.due_at <= now() and (r.taken_at is null or r.taken_at < now() - interval '15 minutes')
     order by r.due_at, r.file limit least(greatest(coalesce(p_limit, 100), 1), 500) for update skip locked
  ), taken as (
    update private.journal_file_removals r set taken_at = now(), attempts = r.attempts + 1 from due where r.file = due.file returning r.file
  )
  select coalesce(array_agg(t.file), '{}') into v_files from taken t;
  return v_files;
end;
$$;
revoke all on function public.take_journal_files_to_delete(integer) from public, anon, authenticated, service_role;
grant execute on function public.take_journal_files_to_delete(integer) to service_role;
comment on function public.take_journal_files_to_delete(integer) is
  'Files of the Journal the scheduled job deletes from the store now, each for one run only (MIG-135).';

create function public.finish_journal_tidying(p_deleted uuid[], p_failures integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gone integer;
begin
  -- A file that is still in the store stays on the list, whatever the job says.
  if to_regclass('storage.objects') is not null then
    delete from private.journal_file_removals r where r.file = any (coalesce(p_deleted, '{}'))
       and not exists (select 1 from storage.objects o where o.bucket_id = 'journal' and o.name = r.file::text || '.jpg');
  else
    delete from private.journal_file_removals r where r.file = any (coalesce(p_deleted, '{}'));
  end if;
  get diagnostics v_gone = row_count;
  update private.journal_settings set tidied_at = now(), tidied_files = v_gone, tidy_failures = greatest(coalesce(p_failures, 0), 0)
   where singleton;
end;
$$;
revoke all on function public.finish_journal_tidying(uuid[], integer) from public, anon, authenticated, service_role;
grant execute on function public.finish_journal_tidying(uuid[], integer) to service_role;
comment on function public.finish_journal_tidying(uuid[], integer) is 'Takes deleted files off the list and records what the tidying did (MIG-135).';

-- For administrators: the whole store in numbers. Nothing here tells of a member, a card or a picture.
create function public.admin_journal_store()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s private.journal_settings;
  v_used bigint;
  v_full bigint;
  v_waiting record;
  v_strays bigint;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can see how full the store is' using errcode = '42501';
  end if;
  select * into s from private.journal_settings;
  v_used := private.journal_store_bytes();
  v_full := s.store_mb::bigint * 1048576;
  select count(*) as files, coalesce(sum(r.bytes), 0) as bytes, count(*) filter (where r.due_at < now() - interval '2 days') as late into v_waiting
    from private.journal_file_removals r;
  -- Files in the store that no photo and no list names. Shown and never deleted: after a restore they may be somebody's.
  if to_regclass('storage.objects') is not null then
    select count(*) into v_strays from storage.objects o
     where o.bucket_id = 'journal' and o.created_at < now() - interval '1 day'
       and not exists (select 1 from public.journal_photos p where p.file::text || '.jpg' = o.name)
       and not exists (select 1 from private.journal_file_removals r where r.file::text || '.jpg' = o.name);
  end if;
  return jsonb_build_object(
    'member_mb', s.member_mb, 'store_mb', s.store_mb, 'notice_percent', s.notice_percent, 'stop_percent', s.stop_percent,
    'used', v_used,
    'state', case when v_used >= v_full * s.stop_percent / 100 then 'stopped' when v_used >= v_full * s.notice_percent / 100 then 'notice' else 'free' end,
    'tidying', jsonb_build_object('waiting_files', v_waiting.files, 'waiting_bytes', v_waiting.bytes, 'late_files', v_waiting.late,
      'last_run', s.tidied_at, 'last_deleted', s.tidied_files, 'last_failures', s.tidy_failures, 'stray_files', coalesce(v_strays, 0)));
end;
$$;
revoke all on function public.admin_journal_store() from public, anon, authenticated, service_role;
grant execute on function public.admin_journal_store() to authenticated;
comment on function public.admin_journal_store() is 'How full the Journal''s store is and what the tidying does, for administrators, in totals only (MIG-135).';

create function public.set_journal_limits(p_member_mb integer, p_store_mb integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old private.journal_settings;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can change the limits' using errcode = '42501';
  end if;
  if p_member_mb is null or p_member_mb not between 1 and 1000 or p_store_mb is null or p_store_mb not between 100 and 1000000 then
    raise exception 'Choose 1 to 1,000 MB for a member and 100 to 1,000,000 MB for the store' using errcode = '22023';
  end if;
  select * into v_old from private.journal_settings for update;
  if v_old.member_mb = p_member_mb and v_old.store_mb = p_store_mb then return public.admin_journal_store(); end if;
  update private.journal_settings set member_mb = p_member_mb, store_mb = p_store_mb where singleton;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting', '00000000-0000-4000-8000-000000000104', 'Journal limits', 'updated',
            jsonb_strip_nulls(jsonb_build_object(
              'member_mb', case when v_old.member_mb <> p_member_mb then jsonb_build_object('from', v_old.member_mb, 'to', p_member_mb) end,
              'store_mb', case when v_old.store_mb <> p_store_mb then jsonb_build_object('from', v_old.store_mb, 'to', p_store_mb) end)));
  return public.admin_journal_store();
end;
$$;
revoke all on function public.set_journal_limits(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_journal_limits(integer, integer) to authenticated;
comment on function public.set_journal_limits(integer, integer) is
  'Changes the megabytes for each member and the size of the store, by an administrator, written to the audit log (MIG-135). A lower limit deletes nothing.';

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
