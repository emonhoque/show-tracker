-- Administrative audit log (MIG-039).
--
-- Records changes to shows, lineups, groups, artists and venues inside the transaction that makes them: if recording
-- fails, the change fails. Both tables are private: no API role has any privilege on them, administrators read through
-- two checked functions, and nothing in the application can edit or delete a record. The database owner can.
--
--   * One event per transaction, one change row per affected record. A save that changes nothing leaves no event.
--   * Only the fields named in private.audit_rules() are stored, already reduced: note text and the hidden parts of
--     links never reach the tables.
--   * The actor comes from the request's database role and verified token, never from the request body. A server
--     request made with the secret key may name the member it acts for in the x-audit-actor header. The username is
--     stored with the name, because a member chooses their display name and could copy anyone's.
--
-- No existing table, column, policy or grant changes. public.set_show_lineup is replaced with the same body plus a
-- note of which new entry replaced which old one.

begin;

create table private.audit_events (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default now(),
  tx             xid8 not null default pg_current_xact_id(),
  actor_kind     text not null constraint audit_events_actor_kind check (actor_kind in ('member', 'system', 'operator', 'migration')),
  actor_id       uuid,
  actor_name     text,
  actor_username text,
  actor_is_admin boolean not null default false,
  summary        jsonb
);
create index audit_events_newest on private.audit_events (occurred_at desc, id desc);
comment on table private.audit_events is 'One audited transaction. No foreign key to people, so history survives account deletion.';

create table private.audit_changes (
  id            bigint generated always as identity primary key,
  event_id      bigint not null references private.audit_events (id),
  entity_type   text not null constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist', 'venue')),
  entity_id     uuid not null,
  entity_label  text not null,
  entity_detail text,
  operation     text not null constraint audit_changes_operation check (operation in ('created', 'updated', 'deleted')),
  changes       jsonb not null,
  replaced      jsonb,
  constraint audit_changes_one_per_record unique (event_id, entity_type, entity_id)
);
create index audit_changes_entity on private.audit_changes (entity_id);
comment on table private.audit_changes is 'One record affected by an audited transaction. No foreign key to it, so history survives deletion.';

alter table private.audit_events enable row level security;
alter table private.audit_changes enable row level security;
revoke all on table private.audit_events, private.audit_changes from public, anon, authenticated, service_role;
revoke all on sequence private.audit_events_id_seq, private.audit_changes_id_seq from public, anon, authenticated, service_role;

-- What is recorded -------------------------------------------------------------------------------------------------
-- value: as stored. link: path kept only for a recognised public structure. host: site only. image: our storage and
-- Spotify artwork, otherwise as link. presence: set or empty, never the text. group, venue: id and name.
-- Every column of these tables is listed; the database test fails when a new column has no rule.
create function private.audit_rules() returns table (table_name text, column_name text, rule text)
language sql immutable set search_path = ''
as $$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'),
    ('show_series', 'id', 'excluded'), ('show_series', 'name', 'value'), ('show_series', 'type', 'value'),
    ('show_series', 'description', 'value'), ('show_series', 'artwork_url', 'image'), ('show_series', 'created_at', 'excluded'),
    ('artists', 'id', 'excluded'), ('artists', 'artist_name', 'value'), ('artists', 'disambiguation', 'value'),
    ('artists', 'spotify_id', 'value'), ('artists', 'spotify_url', 'link'), ('artists', 'image_url', 'image'),
    ('artists', 'is_active', 'value'), ('artists', 'genres', 'excluded'), ('artists', 'popularity', 'excluded'),
    ('artists', 'followers_count', 'excluded'), ('artists', 'last_checked', 'excluded'), ('artists', 'created_by', 'excluded'),
    ('artists', 'created_at', 'excluded'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded')
$$;

-- Public page structures whose path identifies an event or catalogue item, matched case by case. The first group is
-- what is kept; whatever a pattern allows outside it is free text and is never stored. A path that matches none keeps
-- the site name only, whatever its length.
create function private.audit_safe_paths() returns table (host text, path text)
language sql immutable set search_path = ''
as $$
  values
    ('open.spotify.com', '^((?:/intl-[a-z]{2})?/(?:artist|album|track|playlist)/[A-Za-z0-9]{22})/?$'),
    ('music.apple.com', '^(/[a-z]{2}/(?:album|artist|song)(?:/(?:[a-z0-9._-]|%[0-9A-F]{2})+)?/(?:id)?[0-9]+)/?$'),
    ('ticketmaster.com', '^(?:/[a-z0-9]+(?:-[a-z0-9]+)+)?(/event/[0-9A-Fa-f]{16})/?$'),
    ('ticketmaster.ca', '^(?:/[a-z0-9]+(?:-[a-z0-9]+)+)?(/event/[0-9A-Fa-f]{16})/?$'),
    ('livenation.com', '^(/event/[A-Za-z0-9]{10,24})(?:/[^/]*)?/?$'),
    ('axs.com', '^(/events/[0-9]+)(?:/[^/]*)?/?$'),
    ('dice.fm', '^(/event/[a-z0-9]+(?:-[a-z0-9]+)*-tickets)/?$'),
    ('eventbrite.com', '^(/e/(?:[a-z0-9-]|%[0-9A-F]{2})+-[0-9]{9,})/?$'),
    ('ticketweb.com', '^(/event/[a-z0-9-]+/[0-9]+)/?$'),
    ('universe.com', '^(/events/[a-z0-9-]+-tickets(?:-[A-Za-z0-9]+)+)/?$'),
    ('ra.co', '^(/events/[0-9]+)/?$'),
    ('seetickets.us', '^(/event/[a-z0-9-]+(?:/[a-z0-9-]+)?/[0-9]+)/?$'),
    ('etix.com', '^(/ticket/p/[0-9]+)(?:/[^/]*)?/?$')
$$;

-- Scheme and host, plus the identifying path of a structure above. Sign-in parts, ports, queries and fragments are
-- dropped, and a path that hides one of their delimiters by percent-encoding is not trusted. An ellipsis (chr 8230,
-- written in ASCII) marks a path, or the end of one, that was not kept.
create function private.audit_link(p_url text, p_paths boolean default true) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_parts text[] := regexp_match(p_url, '^(https?)://([^/?#\\]*)([^?#]*)', 'i');
  v_host text;
  v_site text;
  v_path text;
  v_kept text;
begin
  if p_url is null then return null; end if;
  if v_parts is null then return 'unrecognised link'; end if;
  v_host := lower(regexp_replace(regexp_replace(v_parts[2], '^.*@', ''), ':[0-9]*$', ''));
  if v_host !~ '^[a-z0-9.-]+$' then return 'unrecognised link'; end if;
  v_site := lower(v_parts[1]) || '://' || v_host;
  v_path := coalesce(v_parts[3], '');
  if v_path in ('', '/') then return v_site; end if;
  if p_paths and v_path !~* '%(23|25|26|3b|3d|3f|40)' then
    select (regexp_match(v_path, s.path))[1] into v_kept from private.audit_safe_paths() s
     where s.host = regexp_replace(v_host, '^www\.', '') and v_path ~ s.path limit 1;
  end if;
  if v_kept is null then return v_site || '/' || chr(8230); end if;
  return v_site || v_kept || case when right(rtrim(v_path, '/'), length(v_kept)) = v_kept then '' else '/' || chr(8230) end;
end;
$$;

create function private.audit_image(p_url text) returns text
language sql immutable set search_path = ''
as $$
  select case
    when p_url ~* '^https://(dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com|i\.scdn\.co)/[^[:space:]]*$'
      then regexp_replace(p_url, '[?#].*$', '')
    else private.audit_link(p_url)
  end
$$;

create function private.audit_date(p_at timestamptz) returns text
language sql stable set search_path = ''
as $$ select to_char(p_at at time zone 'America/New_York', 'YYYY-MM-DD') $$;

-- The record's name now, or the last name the log saw for it (it may have just been deleted).
create function private.audit_name(p_type text, p_id uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    case p_type
      when 'show' then (select s.title from public.shows s where s.id = p_id)
      when 'group' then (select g.name from public.show_series g where g.id = p_id)
      when 'venue' then (select v.name from public.venues v where v.id = p_id)
      when 'artist' then (select a.artist_name from public.artists a where a.id = p_id)
    end,
    (select c.entity_label from private.audit_changes c
      where c.entity_id = p_id and c.entity_type = p_type order by c.id desc limit 1),
    'Unknown')
$$;

create function private.audit_show_date(p_id uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select private.audit_date(s.date_time) from public.shows s where s.id = p_id),
    (select c.entity_detail from private.audit_changes c
      where c.entity_id = p_id and c.entity_type = 'show' order by c.id desc limit 1))
$$;

-- Who and when -----------------------------------------------------------------------------------------------------
-- The role is the one the request was given (SET ROLE), which SECURITY DEFINER does not change.
create function private.audit_actor(out kind text, out id uuid, out name text, out username text, out is_admin boolean)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_role text := coalesce(current_setting('role', true), 'none');
  v_header text;
  v_id uuid;
begin
  if v_role = 'authenticated' then
    v_id := (select auth.uid());
    kind := case when v_id is null then 'system' else 'member' end;
  elsif v_role = 'service_role' then
    v_header := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-audit-actor';
    if v_header ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_id := (select p.id from public.profiles p where p.id = v_header::uuid);
    end if;
    kind := case when v_id is null then 'system' else 'member' end;
  elsif v_role = 'anon' then
    kind := 'system';
  else
    kind := 'operator';
  end if;
  id := v_id;
  name := (select p.display_name from public.profiles p where p.id = v_id);
  username := (select p.username from public.profiles p where p.id = v_id);
  is_admin := exists (select 1 from public.app_admins a where a.user_id = v_id);
end;
$$;

-- The event of the current transaction, created when the first change needs it.
create function private.audit_event() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint := nullif(current_setting('audit.event', true), '')::bigint;
begin
  if v_id is not null and exists (select 1 from private.audit_events e where e.id = v_id and e.tx = pg_current_xact_id()) then
    return v_id;
  end if;
  insert into private.audit_events (actor_kind, actor_id, actor_name, actor_username, actor_is_admin)
    select a.kind, a.id, a.name, a.username, a.is_admin from private.audit_actor() a
    returning id into v_id;
  perform set_config('audit.event', v_id::text, true);
  return v_id;
end;
$$;

-- Import mode ------------------------------------------------------------------------------------------------------
-- For the production import only, over a direct database connection, in the transaction that loads the data. Changes
-- are counted into one migration event instead of being recorded one by one, and no person is named.
create function private.audit_begin_import(p_label text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if session_user = 'authenticator' or coalesce(current_setting('role', true), 'none') in ('anon', 'authenticated', 'service_role') then
    raise exception using errcode = '42501', message = 'Import mode is available only to the database owner.';
  end if;
  if coalesce(btrim(p_label), '') = '' then
    raise exception using errcode = '22023', message = 'Name the import.';
  end if;
  insert into private.audit_events (actor_kind, summary)
    values ('migration', jsonb_build_object('label', btrim(p_label), 'counts', '{}'::jsonb))
    returning id into v_id;
  perform set_config('audit.import', v_id::text, true);
  return v_id;
end;
$$;

-- True when the change was counted into an import and needs no record of its own.
create function private.audit_count_import(p_table text, p_operation text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint := nullif(current_setting('audit.import', true), '')::bigint;
begin
  if v_id is null or coalesce(current_setting('role', true), 'none') in ('anon', 'authenticated', 'service_role') then
    return false;
  end if;
  update private.audit_events e
     set summary = jsonb_set(e.summary, array['counts', p_table],
           coalesce(e.summary -> 'counts' -> p_table, '{}'::jsonb)
           || jsonb_build_object(p_operation, coalesce((e.summary -> 'counts' -> p_table ->> p_operation)::integer, 0) + 1))
   where e.id = v_id and e.tx = pg_current_xact_id() and e.actor_kind = 'migration';
  return found;
end;
$$;

-- An import that changed nothing leaves no event.
create function private.audit_import_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.audit_events e where e.id = new.id and e.summary -> 'counts' = '{}'::jsonb;
  return null;
end;
$$;
create constraint trigger audit_import_close after insert on private.audit_events
  deferrable initially deferred for each row when (new.actor_kind = 'migration')
  execute function private.audit_import_close();

-- Shows, groups, artists and venues --------------------------------------------------------------------------------
create function private.audit_change(p_rule text, p_from jsonb, p_to jsonb) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case p_rule
    when 'presence' then jsonb_build_object('redacted', true,
      'from', case when p_from is null then 'empty' else 'set' end, 'to', case when p_to is null then 'empty' else 'set' end)
    else jsonb_strip_nulls(jsonb_build_object(
      'from', case when p_from is null then null else case p_rule
        when 'link' then to_jsonb(private.audit_link(p_from #>> '{}'))
        when 'host' then to_jsonb(private.audit_link(p_from #>> '{}', false))
        when 'image' then to_jsonb(private.audit_image(p_from #>> '{}'))
        when 'group' then jsonb_build_object('id', p_from, 'name', private.audit_name('group', (p_from #>> '{}')::uuid))
        when 'venue' then jsonb_build_object('id', p_from, 'name', private.audit_name('venue', (p_from #>> '{}')::uuid))
        else p_from end end,
      'to', case when p_to is null then null else case p_rule
        when 'link' then to_jsonb(private.audit_link(p_to #>> '{}'))
        when 'host' then to_jsonb(private.audit_link(p_to #>> '{}', false))
        when 'image' then to_jsonb(private.audit_image(p_to #>> '{}'))
        when 'group' then jsonb_build_object('id', p_to, 'name', private.audit_name('group', (p_to #>> '{}')::uuid))
        when 'venue' then jsonb_build_object('id', p_to, 'name', private.audit_name('venue', (p_to #>> '{}')::uuid))
        else p_to end end))
  end
$$;

-- A record changed twice in one transaction keeps its first "from" and its last "to".
create function private.audit_merge(p_first jsonb, p_next jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select p_first || coalesce(jsonb_object_agg(n.key,
    case when p_first ? n.key
      then (n.value - 'from') || case when p_first -> n.key ? 'from'
        then jsonb_build_object('from', p_first -> n.key -> 'from') else '{}'::jsonb end
      else n.value end), '{}'::jsonb)
  from jsonb_each(p_next) n
$$;

create function private.audit_row() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_type text := case tg_table_name when 'shows' then 'show' when 'show_series' then 'group'
    when 'artists' then 'artist' else 'venue' end;
  v_label text := case tg_table_name when 'shows' then 'title' when 'artists' then 'artist_name' else 'name' end;
  v_operation text := case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  v_row jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_rule record;
  v_from jsonb;
  v_to jsonb;
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  v_row := case when tg_op = 'DELETE' then v_old else v_new end;

  for v_rule in select r.column_name, r.rule from private.audit_rules() r
                 where r.table_name = tg_table_name and r.rule <> 'excluded' loop
    v_from := nullif(nullif(v_old -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    v_to := nullif(nullif(v_new -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    continue when v_from is not distinct from v_to;
    v_changes := v_changes || jsonb_build_object(v_rule.column_name, private.audit_change(v_rule.rule, v_from, v_to));
  end loop;

  if (tg_op <> 'UPDATE' or v_changes <> '{}'::jsonb) and not private.audit_count_import(tg_table_name, v_operation) then
    insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    values (private.audit_event(), v_type, (v_row ->> 'id')::uuid, coalesce(nullif(v_row ->> v_label, ''), 'Untitled'),
            case when v_type = 'show' then private.audit_date((v_row ->> 'date_time')::timestamptz) end,
            v_operation, v_changes)
    on conflict (event_id, entity_type, entity_id) do update set
      entity_label = excluded.entity_label,
      entity_detail = excluded.entity_detail,
      operation = case when c.operation = 'created' and excluded.operation <> 'deleted' then 'created' else excluded.operation end,
      changes = private.audit_merge(c.changes, excluded.changes);
  end if;

  -- Deletions are recorded before the row goes, so names are still there for the records its removal changes.
  if tg_op = 'DELETE' then return old; end if;
  return null;
end;
$$;

-- Lineups ----------------------------------------------------------------------------------------------------------
-- The whole ordered lineup before the first change and at commit. Slot numbers are not stored, so renumbering without
-- a change of order is not a change. An entry with no artist profile carries its own artwork and Spotify link in the
-- show's billing copy, which the application displays, so they are part of the lineup here. (A linked entry takes them
-- from the profile, which is recorded as an artist.) set_show_lineup writes that copy after the entries, so the first
-- snapshot still sees the old one.
create function private.audit_lineup_snapshot(p_show_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with billing as (
    select distinct on (e ->> 'entry_id') e ->> 'entry_id' as id, e as element
      from public.shows s
     cross join lateral jsonb_array_elements(
             case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end) e
     where s.id = p_show_id)
  select coalesce(jsonb_agg(
           jsonb_build_object('id', l.id, 'name', l.billed_name, 'billing', l.billing,
             'artist_id', l.artist_id, 'artist', a.artist_name)
           || case when l.artist_id is null then jsonb_strip_nulls(jsonb_build_object(
                'spotify_id', substring(b.element ->> 'spotify_id' from '^[A-Za-z0-9]{22}$'),
                'spotify_url', private.audit_link(nullif(b.element ->> 'spotify_url', '')),
                'image', private.audit_image(nullif(b.element ->> 'image_url', ''))))
              else '{}'::jsonb end
           order by l.slot), '[]'::jsonb)
    from public.show_lineup l
    left join public.artists a on a.id = l.artist_id
    left join billing b on b.id = l.id::text
   where l.show_id = p_show_id
$$;

create function private.audit_lineup() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_show uuid;
  v_event bigint;
  v_real boolean := true;
begin
  if tg_op = 'DELETE' then
    v_show := old.show_id;
  else
    v_show := new.show_id;
  end if;
  if tg_op = 'UPDATE' then
    v_real := (old.billed_name, old.billing, old.artist_id) is distinct from (new.billed_name, new.billing, new.artist_id);
  end if;

  if nullif(current_setting('audit.import', true), '') is null
     or not (not v_real or private.audit_count_import('show_lineup',
               case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end)) then
    v_event := private.audit_event();
    if not exists (select 1 from private.audit_changes c
                    where c.event_id = v_event and c.entity_type = 'lineup' and c.entity_id = v_show) then
      insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
      values (v_event, 'lineup', v_show, 'Lineup', 'updated',
              jsonb_build_object('from', private.audit_lineup_snapshot(v_show)));
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create function private.audit_lineup_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_noted jsonb;
  v_replaced jsonb;
begin
  select c.changes -> 'from', c.replaced into v_before, v_noted from private.audit_changes c where c.id = new.id;
  if not found then return null; end if;
  v_after := private.audit_lineup_snapshot(new.entity_id);

  if v_before = v_after then
    delete from private.audit_changes c where c.id = new.id;
    delete from private.audit_events e where e.id = new.event_id and e.summary is null
      and not exists (select 1 from private.audit_changes c where c.event_id = e.id);
    return null;
  end if;

  -- A replacement is kept only when the stored lineups bear it out: the old entry left, the new one arrived, and
  -- neither is claimed twice.
  with before_ids as (select e ->> 'id' as id from jsonb_array_elements(v_before) e),
       after_ids as (select e ->> 'id' as id from jsonb_array_elements(v_after) e),
       real_pairs as (
         select p ->> 'from' as old_id, p ->> 'to' as new_id from jsonb_array_elements(coalesce(v_noted, '[]'::jsonb)) p
          where p ->> 'from' in (select id from before_ids) and p ->> 'from' not in (select id from after_ids)
            and p ->> 'to' in (select id from after_ids) and p ->> 'to' not in (select id from before_ids)),
       one_old as (select distinct on (old_id) old_id, new_id from real_pairs order by old_id, new_id),
       one_new as (select distinct on (new_id) old_id, new_id from one_old order by new_id, old_id)
  select jsonb_agg(jsonb_build_object('from', old_id, 'to', new_id)) into v_replaced from one_new;

  update private.audit_changes c set
    changes = jsonb_build_object('from', v_before, 'to', v_after),
    replaced = v_replaced,
    entity_label = private.audit_name('show', c.entity_id),
    entity_detail = private.audit_show_date(c.entity_id),
    operation = coalesce((select s.operation from private.audit_changes s
                           where s.event_id = c.event_id and s.entity_type = 'show' and s.entity_id = c.entity_id), 'updated')
  where c.id = new.id;
  return null;
end;
$$;

create function private.audit_note_replacement(p_show_id uuid, p_old uuid, p_new uuid) returns void
language sql security definer set search_path = ''
as $$
  update private.audit_changes c
     set replaced = coalesce(c.replaced, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('from', p_old, 'to', p_new))
    from private.audit_events e
   where e.id = c.event_id and e.tx = pg_current_xact_id()
     and c.entity_type = 'lineup' and c.entity_id = p_show_id
$$;

create trigger audit_write after insert or update on public.shows for each row execute function private.audit_row();
create trigger audit_delete before delete on public.shows for each row execute function private.audit_row();
create trigger audit_write after insert or update on public.show_series for each row execute function private.audit_row();
create trigger audit_delete before delete on public.show_series for each row execute function private.audit_row();
create trigger audit_write after insert or update on public.artists for each row execute function private.audit_row();
create trigger audit_delete before delete on public.artists for each row execute function private.audit_row();
create trigger audit_write after insert or update on public.venues for each row execute function private.audit_row();
create trigger audit_delete before delete on public.venues for each row execute function private.audit_row();
create trigger audit_lineup before insert or update or delete on public.show_lineup
  for each row execute function private.audit_lineup();
create constraint trigger audit_lineup_close after insert on private.audit_changes
  deferrable initially deferred for each row when (new.entity_type = 'lineup')
  execute function private.audit_lineup_close();

-- The one lineup writer, as MIG-034, plus the replacement note -----------------------------------------------------
create or replace function public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_slot integer := 0;
  v_name text;
  v_position text;
  v_artist_id uuid;
  v_artist record;
  v_old record;
  v_id uuid;
  v_kept uuid[] := '{}';
  v_element jsonb;
  v_url text;
  v_image text;
  v_result jsonb := '[]'::jsonb;
  v_billing jsonb;
  v_revision integer;
  v_changed boolean;
  v_replaced uuid;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a lineup.';
  end if;
  if p_lineup is null or jsonb_typeof(p_lineup) <> 'array' then
    raise exception using errcode = '22023', message = 'The lineup must be a list.';
  end if;
  if jsonb_array_length(p_lineup) > 200 then
    raise exception using errcode = '22023', message = 'A lineup can list at most 200 artists.';
  end if;

  -- Proves the show exists and serializes concurrent saves of one lineup.
  select s.lineup_revision, s.show_artists into v_revision, v_billing
    from public.shows s where s.id = p_show_id for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  v_changed :=
    (select coalesce(jsonb_agg(jsonb_build_array(l.billed_name, l.billing, l.artist_id) order by l.slot), '[]'::jsonb)
       from public.show_lineup l where l.show_id = p_show_id)
    is distinct from
    (select coalesce(jsonb_agg(jsonb_build_array(btrim(coalesce(e.value ->> 'name', '')), e.value ->> 'position',
              nullif(e.value ->> 'artist_id', '')::uuid) order by e.ord), '[]'::jsonb)
       from jsonb_array_elements(p_lineup) with ordinality e(value, ord));

  if not v_changed then
    -- Nothing to change. A caller that has not seen the current revision must not rewrite anything.
    if p_expected_revision is distinct from v_revision then
      return coalesce(v_billing, '[]'::jsonb);
    end if;
  else
    -- A page that has not seen the current lineup may not replace it, including one that was deliberately cleared.
    if p_expected_revision is distinct from v_revision
       and (v_revision > 0 or exists (select 1 from public.show_lineup l where l.show_id = p_show_id)) then
      raise exception using errcode = 'PT409', message = 'The lineup changed since you opened it. Reload and try again.';
    end if;
    v_revision := v_revision + 1;
  end if;

  for v_entry in select e.value from jsonb_array_elements(p_lineup) with ordinality as e(value, ord) order by e.ord loop
    if jsonb_typeof(v_entry) <> 'object' then
      raise exception using errcode = '22023', message = 'Each lineup entry must be an object.';
    end if;
    v_name := btrim(coalesce(v_entry ->> 'name', ''));
    if char_length(v_name) not between 1 and 200 then
      raise exception using errcode = '22023', message = 'Each artist needs a billed name of 1 to 200 characters.';
    end if;
    v_position := v_entry ->> 'position';
    if v_position is null or v_position not in ('Headliner', 'Support', 'Local') then
      raise exception using errcode = '22023', message = 'Each artist needs a billing position: Headliner, Support or Local.';
    end if;
    v_artist_id := nullif(v_entry ->> 'artist_id', '')::uuid;

    if v_artist_id is not null then
      select a.id, a.spotify_id, a.spotify_url, a.image_url into v_artist from public.artists a where a.id = v_artist_id;
      if not found then
        raise exception using errcode = '23503', message = 'An artist in this lineup no longer exists.';
      end if;
      v_element := jsonb_build_object('artist', v_name, 'position', v_position, 'artist_id', v_artist.id,
        'spotify_id', coalesce(v_artist.spotify_id, ''), 'spotify_url', coalesce(v_artist.spotify_url, ''));
      if v_artist.image_url is not null then
        v_element := v_element || jsonb_build_object('image_url', v_artist.image_url);
      end if;
    else
      -- Unresolved: keep the entry's own Spotify fields and artwork only when they have a trusted shape.
      v_url := nullif(v_entry ->> 'spotify_url', '');
      v_image := nullif(v_entry ->> 'image_url', '');
      v_element := jsonb_build_object('artist', v_name, 'position', v_position,
        'spotify_id', case when coalesce(v_entry ->> 'spotify_id', '') ~ '^[A-Za-z0-9]{22}$' then v_entry ->> 'spotify_id' else '' end,
        'spotify_url', case when v_url ~ '^https://open\.spotify\.com/artist/[A-Za-z0-9]{22}$' then v_url else '' end);
      if char_length(v_image) <= 2048 and (v_image ~* '^https://i\.scdn\.co/[^[:space:]]*$'
          or v_image ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$') then
        v_element := v_element || jsonb_build_object('image_url', v_image);
      end if;
    end if;

    -- Which existing entry is this? An unchanged lineup matches in order (historical slots may have gaps); an edit by
    -- the id the editor sent.
    v_id := null;
    v_replaced := null;
    if not v_changed then
      -- Earlier turns have already renumbered the first v_slot rows to 0..v_slot-1, so order still holds.
      select l.id into v_id from public.show_lineup l where l.show_id = p_show_id order by l.slot offset v_slot limit 1;
    elsif nullif(v_entry ->> 'entry_id', '') is not null then
      select l.id, l.billed_name, l.artist_id into v_old from public.show_lineup l
       where l.show_id = p_show_id and l.id = (v_entry ->> 'entry_id')::uuid;
      if not found then
        raise exception using errcode = 'PT409', message = 'The lineup changed since you opened it. Reload and try again.';
      end if;
      if v_old.id = any (v_kept) then
        raise exception using errcode = '22023', message = 'A lineup entry was sent twice.';
      end if;
      -- Same act: spelling, billing, order, linking and unlinking keep the entry. A different name, or a move from one
      -- artist to another, keeps it only when the editor says it is the same act.
      if coalesce((v_entry ->> 'same_act')::boolean, false)
         or (private.artist_name_key(v_old.billed_name) collate "C" = private.artist_name_key(v_name) collate "C"
             and not coalesce(v_old.artist_id <> v_artist_id, false))
         or coalesce(v_old.artist_id = v_artist_id, false) then
        v_id := v_old.id;
      else
        v_replaced := v_old.id;
      end if;
    end if;

    if v_id is null then
      insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id, added_revision)
        values (p_show_id, v_slot, v_name, v_position, v_artist_id, v_revision)
        returning id into v_id;
      if v_replaced is not null then
        perform private.audit_note_replacement(p_show_id, v_replaced, v_id);
      end if;
    else
      update public.show_lineup set slot = v_slot, billed_name = v_name, billing = v_position, artist_id = v_artist_id
       where id = v_id;
    end if;
    v_kept := v_kept || v_id;
    v_result := v_result || jsonb_build_array(v_element || jsonb_build_object('entry_id', v_id));
    v_slot := v_slot + 1;
  end loop;

  delete from public.show_lineup l where l.show_id = p_show_id and not (l.id = any (v_kept));
  update public.shows set show_artists = v_result, lineup_revision = v_revision where id = p_show_id;
  return v_result;
end;
$$;

-- Reading ----------------------------------------------------------------------------------------------------------
-- SECURITY DEFINER because no API role can read the private tables. Both check the signed-in administrator first.
create function public.admin_audit_log(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_search text := nullif(btrim(p_filter ->> 'search'), '');
  v_record text := nullif(p_filter ->> 'record', '');
  v_action text := nullif(p_filter ->> 'action', '');
  v_actor uuid := nullif(p_filter ->> 'actor', '')::uuid;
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
  v_search := '%' || regexp_replace(v_search, '([\\%_])', '\\\1', 'g') || '%';

  with page as (
    select e.* from private.audit_events e
     where (v_before_at is null or (e.occurred_at, e.id) < (v_before_at, v_before_id))
       and (v_actor is null or e.actor_id = v_actor)
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (v_action is distinct from 'import' or e.actor_kind = 'migration')
       and ((v_record is null and v_entity is null and (v_action is null or v_action = 'import'))
            or exists (select 1 from private.audit_changes c
                        where c.event_id = e.id
                          and (v_record is null or c.entity_type = v_record or (v_record = 'show' and c.entity_type = 'lineup'))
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
           'actor_name', p.actor_name, 'actor_username', p.actor_username, 'actor_is_admin', p.actor_is_admin,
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
$$;

create function public.admin_audit_actors() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.actor_id, 'name', a.actor_name, 'username', a.actor_username)
                  order by a.actor_name, a.actor_username), '[]'::jsonb)
            from (select distinct on (e.actor_id) e.actor_id, e.actor_username,
                         coalesce(e.actor_name, 'Unnamed member') as actor_name
                    from private.audit_events e where e.actor_id is not null
                   order by e.actor_id, e.occurred_at desc, e.id desc) a);
end;
$$;

revoke all on function private.audit_rules() from public, anon, authenticated, service_role;
revoke all on function private.audit_safe_paths() from public, anon, authenticated, service_role;
revoke all on function private.audit_link(text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.audit_image(text) from public, anon, authenticated, service_role;
revoke all on function private.audit_date(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.audit_name(text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.audit_show_date(uuid) from public, anon, authenticated, service_role;
revoke all on function private.audit_actor() from public, anon, authenticated, service_role;
revoke all on function private.audit_event() from public, anon, authenticated, service_role;
revoke all on function private.audit_begin_import(text) from public, anon, authenticated, service_role;
revoke all on function private.audit_count_import(text, text) from public, anon, authenticated, service_role;
revoke all on function private.audit_import_close() from public, anon, authenticated, service_role;
revoke all on function private.audit_change(text, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.audit_merge(jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.audit_row() from public, anon, authenticated, service_role;
revoke all on function private.audit_lineup_snapshot(uuid) from public, anon, authenticated, service_role;
revoke all on function private.audit_lineup() from public, anon, authenticated, service_role;
revoke all on function private.audit_lineup_close() from public, anon, authenticated, service_role;
revoke all on function private.audit_note_replacement(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_audit_log(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.admin_audit_actors() from public, anon, authenticated, service_role;
grant execute on function public.admin_audit_log(jsonb) to authenticated;
grant execute on function public.admin_audit_actors() to authenticated;

commit;
