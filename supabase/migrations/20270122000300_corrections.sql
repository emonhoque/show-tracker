-- MIG-159 (V2.3.6, phase 3): members ask for a correction, administrators answer (FT-0408, DEC-1019).
--
-- private.correction_requests holds one request each: who asks, the record (a show, an artist, a venue, a group or a release, as a real reference), what
-- is wrong, the proposed value, the value of that day, a note and a source. No API role reads or writes it; these functions do:
--   public.correction_form(kind, id)           what a member may report about a record, with today's values
--   public.send_correction(...)                an active member; the proposal is held to the rules of the field it is for
--   public.my_corrections(), withdraw_correction(id)   the member's own
--   public.admin_corrections(...), count_open_corrections()   for full administrators, and for a delegate the kinds of record they manage
--   public.answer_correction(...)              asks the "manage" permission of that kind; answers every open request with the same proposal
-- No function here changes a show, an artist, a venue, a group or a release. The editor saves by its own request, with its own checks.
--
-- Limits: one open request for each member, record and topic; 10 open and 20 a day for a member. The texts of a request are never written to the audit log.
-- Merging two artists or venues moves the requests to the one that stays. Accounts: requests go with a removed account and are carried over when two
-- accounts are joined, the same open request once.
-- Compatibility: additive. Rollback: restore the replaced functions from MIG-158 and their earlier files, then drop the new functions and the table.
begin;
set local lock_timeout = '5s';

create table private.correction_requests (
  id           uuid not null default gen_random_uuid(),
  requester    uuid not null references auth.users (id) on delete cascade,
  kind         text not null,
  show_id      uuid references public.shows (id) on delete set null,
  artist_id    uuid references public.artists (id) on delete set null,
  venue_id     uuid references public.venues (id) on delete set null,
  group_id     uuid references public.show_series (id) on delete set null,
  release_id   uuid references public.releases (id) on delete set null,
  record_label text not null,
  topic        text not null,
  proposed     jsonb,
  seen         jsonb,
  note         text,
  source_url   text,
  state        text not null default 'open',
  created_at   timestamp with time zone not null default now(),
  answered_by  uuid references auth.users (id) on delete set null,
  answered_at  timestamp with time zone,
  reason       text,
  constraint correction_requests_pkey primary key (id),
  constraint correction_requests_topic check ((kind || ' ' || topic) in (
    'show details', 'show lineup', 'show set_times', 'show duplicate', 'show delete', 'show concert_day', 'show presale',
    'artist apple_music', 'artist soundcloud', 'artist spotify', 'artist duplicate',
    'venue region', 'venue time_zone', 'venue arrival', 'venue alias', 'venue duplicate',
    'group information', 'group color', 'group duplicate',
    'release apple_music')),
  constraint correction_requests_record check (num_nonnulls(show_id, artist_id, venue_id, group_id, release_id)
    = num_nonnulls(case kind when 'show' then show_id when 'artist' then artist_id when 'venue' then venue_id when 'group' then group_id when 'release' then release_id end)),
  constraint correction_requests_label check (char_length(record_label) between 1 and 300),
  constraint correction_requests_says_something check (proposed is not null or note is not null),
  constraint correction_requests_proposed check (proposed is null or (jsonb_typeof(proposed) = 'object' and char_length(proposed::text) <= 2000)),
  constraint correction_requests_note check (note is null or (note = btrim(note) and char_length(note) between 1 and 500)),
  constraint correction_requests_source check (source_url is null or (source_url ~ '^https://[^[:space:]]+$' and char_length(source_url) <= 500)),
  constraint correction_requests_state check (state in ('open', 'done', 'declined', 'withdrawn')),
  constraint correction_requests_answered check ((state = 'open') = (answered_at is null)),
  constraint correction_requests_reason check (reason is null or (reason = btrim(reason) and char_length(reason) between 1 and 300))
);
create index correction_requests_requester on private.correction_requests (requester, created_at desc);
create index correction_requests_state on private.correction_requests (state, created_at);
create index correction_requests_show on private.correction_requests (show_id) where show_id is not null;
create index correction_requests_artist on private.correction_requests (artist_id) where artist_id is not null;
create index correction_requests_venue on private.correction_requests (venue_id) where venue_id is not null;
create index correction_requests_group on private.correction_requests (group_id) where group_id is not null;
create index correction_requests_release on private.correction_requests (release_id) where release_id is not null;
create index correction_requests_answered_by on private.correction_requests (answered_by) where answered_by is not null;
comment on table private.correction_requests is
  'What members report as wrong. A request never changes a record. The reference empties when the record is deleted; its name stays in record_label. Read and written only by the functions of MIG-159. No API role has any right on it.';
alter table private.correction_requests enable row level security;
revoke all on table private.correction_requests from public, anon, authenticated, service_role;

-- One place says which permission belongs to which kind of record.
create function private.correction_permission(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$ select case p_kind when 'show' then 'shows.manage' when 'artist' then 'artists.manage' when 'venue' then 'venues.manage' when 'group' then 'groups.manage' when 'release' then 'releases.manage' end $$;
revoke all on function private.correction_permission(text) from public, anon, authenticated, service_role;

-- The record as members see it: its name, its address, its picture. Null when it does not exist or is in the recycling bin.
create function private.correction_record(p_kind text, p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case p_kind
    when 'show' then (select jsonb_build_object('id', s.id, 'label', left(s.title, 300), 'detail', private.audit_date(s.date_time), 'slug', s.slug, 'image_url', s.poster_url)
                        from public.shows s where s.id = p_id and s.recycled_at is null)
    when 'artist' then (select jsonb_build_object('id', a.id, 'label', a.artist_name, 'detail', a.disambiguation, 'slug', a.slug, 'image_url', a.image_url) from public.artists a where a.id = p_id)
    when 'venue' then (select jsonb_build_object('id', v.id, 'label', v.name, 'detail', v.city, 'slug', v.slug, 'image_url', v.image_url) from public.venues v where v.id = p_id)
    when 'group' then (select jsonb_build_object('id', g.id, 'label', g.name, 'detail', g.type, 'slug', g.slug, 'image_url', g.artwork_url) from public.show_series g where g.id = p_id)
    when 'release' then (select jsonb_build_object('id', r.id, 'label', left(r.name, 300), 'detail', a.artist_name, 'slug', a.slug, 'image_url', r.image_url)
                           from public.releases r left join public.artists a on a.id = r.artist_id where r.id = p_id)
  end
$$;
revoke all on function private.correction_record(text, uuid) from public, anon, authenticated, service_role;

-- Today's value of what a request is about, in the shape of a proposal; null for the topics that are told in words.
create function private.correction_current(p_kind text, p_id uuid, p_topic text, p_field text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_topic = 'duplicate' then jsonb_build_object('id', p_id)
    when p_kind = 'artist' and p_topic in ('apple_music', 'soundcloud', 'spotify') then
      (select jsonb_build_object('value', case p_topic when 'apple_music' then a.apple_music_url when 'soundcloud' then a.soundcloud_url else a.spotify_url end) from public.artists a where a.id = p_id)
    when p_kind = 'venue' and p_topic = 'region' then (select jsonb_build_object('country', v.country, 'region', v.region) from public.venues v where v.id = p_id)
    when p_kind = 'venue' and p_topic = 'time_zone' then (select jsonb_build_object('value', v.time_zone) from public.venues v where v.id = p_id)
    when p_kind = 'venue' and p_topic = 'alias' then (select jsonb_build_object('values', private.venue_alias_list(v.id)) from public.venues v where v.id = p_id)
    when p_kind = 'venue' and p_topic = 'arrival' then
      (select jsonb_build_object('field', p_field, 'value', case p_field when 'transit_note' then v.transit_note when 'parking_note' then v.parking_note when 'entry_note' then v.entry_note
                when 'access_note' then v.access_note when 'website_url' then v.website_url when 'directions_url' then v.directions_url end) from public.venues v where v.id = p_id)
    when p_kind = 'group' and p_topic = 'color' then (select jsonb_build_object('value', lower(b.accent)) from public.show_series g left join public.festival_branding b on b.series_id = g.id where g.id = p_id)
    when p_kind = 'release' and p_topic = 'apple_music' then (select jsonb_build_object('value', r.apple_music_url) from public.releases r where r.id = p_id)
  end
$$;
revoke all on function private.correction_current(text, uuid, text, text) from public, anon, authenticated, service_role;

-- Whether the record already is as the request asks. Asked with the value of now, so it is also true for a request nobody has answered yet.
create function private.correction_met(p_kind text, p_id uuid, p_topic text, p_proposed jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_id is null then p_topic in ('duplicate', 'delete')
    when p_topic = 'delete' then exists (select 1 from public.shows s where s.id = p_id and s.recycled_at is not null)
    when p_proposed is null then false
    when p_topic = 'alias' then exists (select 1 from public.venues v where v.id = p_id and (private.venue_key(v.name) = private.venue_key(p_proposed ->> 'value')
        or exists (select 1 from public.venue_aliases a where a.venue_id = v.id and a.alias_key = private.venue_key(p_proposed ->> 'value'))))
    -- Apple's number says which profile or release it is; the rest of the address differs by country and name.
    when p_topic = 'apple_music' then coalesce(substring(p_proposed ->> 'value' from '([0-9]+)$') = substring(private.correction_current(p_kind, p_id, p_topic, null) ->> 'value' from '([0-9]+)$'), false)
    else p_proposed = private.correction_current(p_kind, p_id, p_topic, p_proposed ->> 'field')
  end
$$;
revoke all on function private.correction_met(text, uuid, text, jsonb) from public, anon, authenticated, service_role;

-- What a member may report about this record. Way there and entry only where the caller can see the guide; the color and the information only of a festival.
create function private.correction_topics(p_kind text, p_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case p_kind
    when 'show' then array['details', 'lineup', 'set_times', 'duplicate', 'delete', 'concert_day', 'presale']
    when 'artist' then array['apple_music', 'soundcloud', 'spotify', 'duplicate']
    when 'venue' then array['region', 'time_zone'] || case when (select private.feature_open('venue_guides')) then array['arrival'] else '{}'::text[] end || array['alias', 'duplicate']
    when 'group' then case when exists (select 1 from public.show_series g where g.id = p_id and g.type = 'festival') then array['information', 'color'] else '{}'::text[] end || array['duplicate']
    when 'release' then array['apple_music']
    else '{}'::text[] end
$$;
revoke all on function private.correction_topics(text, uuid) from public, anon, authenticated, service_role;

-- The proposal in its one shape, held to the rules of its field. Anything else is refused with a sentence the member reads.
create function private.correction_proposal(p_kind text, p_id uuid, p_topic text, p_proposed jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_value text;
  v_country text;
  v_field text;
  v_other uuid;
  v_right boolean;
begin
  if p_proposed is null or p_proposed = 'null'::jsonb then return null; end if;
  if jsonb_typeof(p_proposed) <> 'object' or char_length(p_proposed::text) > 2000
     or exists (select 1 from jsonb_each(p_proposed) e where jsonb_typeof(e.value) not in ('string', 'null')) then
    raise exception using errcode = '22023', message = 'This proposal cannot be read.';
  end if;
  if p_topic = 'duplicate' then
    if coalesce(p_proposed ->> 'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise exception using errcode = '22023', message = 'Choose the other record.';
    end if;
    v_other := (p_proposed ->> 'id')::uuid;
    if v_other = p_id or private.correction_record(p_kind, v_other) is null then
      raise exception using errcode = '22023', message = 'Choose the other record.';
    end if;
    return jsonb_build_object('id', v_other);
  end if;
  v_value := nullif(btrim(p_proposed ->> 'value'), '');
  if p_topic = 'region' then
    v_country := upper(nullif(btrim(p_proposed ->> 'country'), ''));
    v_value := nullif(btrim(regexp_replace(p_proposed ->> 'region', '\s+', ' ', 'g')), '');
    if v_country is null or v_country !~ '^[A-Z]{2}$' then
      raise exception using errcode = '22023', message = 'Choose a country.';
    end if;
    if char_length(v_value) > 60 then
      raise exception using errcode = '22023', message = 'A region has at most 60 characters.';
    end if;
    return jsonb_build_object('country', v_country, 'region', v_value);
  end if;
  if v_value is null then return null; end if;
  if p_topic = 'arrival' then
    v_field := p_proposed ->> 'field';
    if v_field is null or v_field not in ('transit_note', 'parking_note', 'entry_note', 'access_note', 'website_url', 'directions_url') then
      raise exception using errcode = '22023', message = 'Choose what the correction is about.';
    end if;
    if v_field in ('website_url', 'directions_url') and (v_value !~ '^https://[^[:space:]]+$' or char_length(v_value) > 500) then
      raise exception using errcode = '22023', message = 'Enter a full link that starts with https.';
    end if;
    if char_length(v_value) > 600 then
      raise exception using errcode = '22023', message = 'A note has at most 600 characters.';
    end if;
    return jsonb_build_object('field', v_field, 'value', v_value);
  end if;
  v_right := case p_kind || '.' || p_topic
    when 'artist.apple_music' then v_value ~ '^https://music\.apple\.com/[a-z]{2}/artist/([A-Za-z0-9%._~-]{1,200}/)?[1-9][0-9]{0,14}$'
    when 'artist.soundcloud' then v_value ~ '^https://soundcloud\.com/[a-z0-9_-]{3,25}$'
    when 'artist.spotify' then v_value ~ '^https://open\.spotify\.com/artist/[A-Za-z0-9]{22}$'
    when 'release.apple_music' then char_length(v_value) <= 500 and v_value ~ '^https://music\.apple\.com/[a-z]{2}/(album|song)/([A-Za-z0-9%._~-]{1,200}/)?[1-9][0-9]{0,14}(\?i=[1-9][0-9]{0,14})?$'
    when 'venue.time_zone' then exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v_value)
    when 'venue.alias' then char_length(v_value) <= 200
    when 'group.color' then v_value ~ '^#[0-9a-fA-F]{6}$'
    else false end;
  if not v_right then
    raise exception using errcode = '22023', message = case p_topic
      when 'time_zone' then 'That is not a time zone.' when 'alias' then 'A name has at most 200 characters.' when 'color' then 'That is not a color.'
      when 'apple_music' then 'That is not an Apple Music link.' when 'soundcloud' then 'That is not a SoundCloud profile.' when 'spotify' then 'That is not a Spotify artist.'
      else 'Describe this in a note.' end;
  end if;
  if p_topic = 'color' then v_value := lower(v_value); end if;
  if p_topic = 'alias' then v_value := btrim(regexp_replace(v_value, '\s+', ' ', 'g')); end if;
  return jsonb_build_object('value', v_value);
end;
$$;
revoke all on function private.correction_proposal(text, uuid, text, jsonb) from public, anon, authenticated, service_role;

create function public.correction_form(p_kind text, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_record jsonb;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only active members can report a correction.';
  end if;
  v_record := private.correction_record(p_kind, p_id);
  if v_record is null then return jsonb_build_object('status', 'not_found'); end if;
  return jsonb_build_object('status', 'ok', 'record', v_record,
    'topics', (select jsonb_agg(jsonb_build_object('topic', t.topic,
        'current', case when t.topic = 'arrival' then (select jsonb_object_agg(f.field, private.correction_current(p_kind, p_id, 'arrival', f.field) -> 'value')
                                                         from unnest(array['transit_note', 'parking_note', 'entry_note', 'access_note', 'website_url', 'directions_url']) f (field))
                        when t.topic <> 'duplicate' then private.correction_current(p_kind, p_id, t.topic, null) end,
        'mine', exists (select 1 from private.correction_requests q where q.requester = (select auth.uid()) and q.state = 'open' and q.kind = p_kind and q.topic = t.topic
                          and p_id in (q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id))) order by t.n)
      from unnest(private.correction_topics(p_kind, p_id)) with ordinality t (topic, n)));
end;
$$;
comment on function public.correction_form(text, uuid) is
  'An active member: what can be reported about this record, with today''s value of each and whether the caller already has an open request.';
revoke all on function public.correction_form(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.correction_form(text, uuid) to authenticated;

create function public.send_correction(p_kind text, p_id uuid, p_topic text, p_proposed jsonb default null, p_note text default null, p_source_url text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_record jsonb;
  v_proposed jsonb;
  v_note text := nullif(btrim(p_note), '');
  v_source text := nullif(btrim(p_source_url), '');
  v_id uuid;
  v_others boolean;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only active members can report a correction.';
  end if;
  -- Members have it once an administrator made it available (MIG-167).
  if not (select private.feature_open('corrections')) then
    raise exception using errcode = 'PT403', message = 'This is turned off at the moment.', hint = 'feature_off';
  end if;
  if p_kind is null or p_id is null or p_topic is null then
    raise exception using errcode = '22023', message = 'Choose what is wrong.';
  end if;
  -- One request of a member at a time, so that the limits hold.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.correction:' || v_user::text, 0));
  v_record := private.correction_record(p_kind, p_id);
  if v_record is null then return jsonb_build_object('status', 'not_found'); end if;
  if not (p_topic = any (private.correction_topics(p_kind, p_id))) then
    raise exception using errcode = '22023', message = 'Choose what is wrong.';
  end if;
  if char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'A note has at most 500 characters.';
  end if;
  if v_source is not null and (v_source !~ '^https://[^[:space:]]+$' or char_length(v_source) > 500) then
    raise exception using errcode = '22023', message = 'The source needs to be a full link that starts with https.';
  end if;
  v_proposed := private.correction_proposal(p_kind, p_id, p_topic, p_proposed);
  if v_proposed is null and v_note is null then
    raise exception using errcode = '22023', message = 'Say what is wrong, or what it should be.';
  end if;
  if v_proposed is not null and private.correction_met(p_kind, p_id, p_topic, v_proposed) then
    return jsonb_build_object('status', 'same');
  end if;
  if exists (select 1 from private.correction_requests q where q.requester = v_user and q.state = 'open' and q.kind = p_kind and q.topic = p_topic
               and p_id in (q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id)) then
    return jsonb_build_object('status', 'already_yours');
  end if;
  if (select count(*) from private.correction_requests q where q.requester = v_user and q.state = 'open') >= 10 then
    return jsonb_build_object('status', 'too_many_open', 'limit', 10);
  end if;
  if (select count(*) from private.correction_requests q where q.requester = v_user and q.created_at > now() - interval '24 hours') >= 20 then
    return jsonb_build_object('status', 'too_many_today', 'limit', 20);
  end if;
  v_others := exists (select 1 from private.correction_requests q where q.requester <> v_user and q.state = 'open' and q.kind = p_kind and q.topic = p_topic
                        and p_id in (q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id) and q.proposed is not distinct from v_proposed);
  insert into private.correction_requests (requester, kind, show_id, artist_id, venue_id, group_id, release_id, record_label, topic, proposed, seen, note, source_url)
  values (v_user, p_kind, case when p_kind = 'show' then p_id end, case when p_kind = 'artist' then p_id end, case when p_kind = 'venue' then p_id end,
          case when p_kind = 'group' then p_id end, case when p_kind = 'release' then p_id end, v_record ->> 'label', p_topic, v_proposed,
          case when p_topic <> 'duplicate' then private.correction_current(p_kind, p_id, p_topic, v_proposed ->> 'field') end, v_note, v_source)
  returning id into v_id;
  return jsonb_build_object('status', 'sent', 'id', v_id, 'already_reported', v_others);
end;
$$;
comment on function public.send_correction(text, uuid, text, jsonb, text, text) is
  'An active member reports what is wrong with a record. It changes no record. At most one open request for a record and topic, 10 open and 20 in 24 hours.';
revoke all on function public.send_correction(text, uuid, text, jsonb, text, text) from public, anon, authenticated, service_role;
grant execute on function public.send_correction(text, uuid, text, jsonb, text, text) to authenticated;

create function public.my_corrections()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only active members can see their corrections.';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'topic', q.topic, 'state', q.state, 'record_label', q.record_label,
      'record', private.correction_record(q.kind, coalesce(q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id)),
      'proposed', q.proposed, 'other', case when q.topic = 'duplicate' then private.correction_record(q.kind, (q.proposed ->> 'id')::uuid) end,
      'note', q.note, 'source_url', q.source_url, 'created_at', q.created_at, 'answered_at', q.answered_at, 'reason', q.reason) order by q.created_at desc, q.id), '[]'::jsonb)
    from (select * from private.correction_requests r where r.requester = (select auth.uid()) order by r.created_at desc, r.id limit 200) q);
end;
$$;
comment on function public.my_corrections() is
  'The caller''s own correction requests, newest first (at most 200). Who answered is not told.';
revoke all on function public.my_corrections() from public, anon, authenticated, service_role;
grant execute on function public.my_corrections() to authenticated;

create function public.withdraw_correction(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only active members can withdraw a correction.';
  end if;
  select q.state into v_state from private.correction_requests q where q.id = p_id and q.requester = (select auth.uid()) for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_state <> 'open' then return jsonb_build_object('status', 'answered', 'state', v_state); end if;
  update private.correction_requests q set state = 'withdrawn', answered_at = now() where q.id = p_id;
  return jsonb_build_object('status', 'withdrawn');
end;
$$;
comment on function public.withdraw_correction(uuid) is 'The caller takes back an open request of their own.';
revoke all on function public.withdraw_correction(uuid) from public, anon, authenticated, service_role;
grant execute on function public.withdraw_correction(uuid) to authenticated;

-- The kinds of record the caller answers for: all of them for a full administrator, otherwise those they manage. Empty for everybody else.
create function private.correction_kinds()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(k.kind), '{}'::text[]) from unnest(array['show', 'artist', 'venue', 'group', 'release']) k (kind)
   where (select private.is_admin()) or (select private.may(private.correction_permission(k.kind)))
$$;
revoke all on function private.correction_kinds() from public, anon, authenticated, service_role;

create function public.count_open_corrections()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_kinds text[] := private.correction_kinds();
begin
  if v_kinds = '{}' then
    raise exception using errcode = '42501', message = 'This needs a permission you do not have.';
  end if;
  return (select count(*)::integer from (select 1 from private.correction_requests q where q.state = 'open' and q.kind = any (v_kinds)
    group by q.kind, q.topic, coalesce(q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id, q.id), coalesce(q.proposed, to_jsonb(q.id))) g);
end;
$$;
comment on function public.count_open_corrections() is
  'How many open corrections wait for the caller, the same proposal of several members once. For full administrators and the delegates of a kind of record.';
revoke all on function public.count_open_corrections() from public, anon, authenticated, service_role;
grant execute on function public.count_open_corrections() to authenticated;

create function public.admin_corrections(p_state text default 'open', p_kind text default null, p_limit integer default 50, p_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_kinds text[] := private.correction_kinds();
begin
  if v_kinds = '{}' then
    raise exception using errcode = '42501', message = 'This needs a permission you do not have.';
  end if;
  if p_state is null or p_state not in ('open', 'answered') or p_limit is null or p_limit not between 1 and 200
     or (p_kind is not null and p_kind not in ('show', 'artist', 'venue', 'group', 'release')) then
    raise exception using errcode = '22023', message = 'That filter does not exist.';
  end if;
  return (
    with chosen as (
      select q.*, coalesce(q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id) as record_id
        from private.correction_requests q
       where q.kind = any (v_kinds) and (p_kind is null or q.kind = p_kind)
         and case when p_state = 'open' then q.state = 'open' else q.state in ('done', 'declined') end
    ), grouped as (
      -- The same proposal for the same record is one row. What is told only in words, or is about a record that is gone, stands for itself.
      select (array_agg(c.id order by c.created_at, c.id))[1] as id, c.kind, c.topic, c.state, c.record_id, c.proposed, min(c.created_at) as created_at, max(c.answered_at) as answered_at,
             (array_agg(c.record_label order by c.created_at desc, c.id))[1] as record_label, (array_agg(c.seen order by c.created_at, c.id))[1] as seen,
             (array_agg(c.reason order by c.created_at, c.id))[1] as reason, (array_agg(c.answered_by order by c.created_at, c.id))[1] as answered_by,
             jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(btrim(p.display_name), ''), 'Member'), 'username', p.username, 'avatar_url', p.avatar_url,
               'created_at', c.created_at, 'note', c.note, 'source_url', c.source_url) order by c.created_at, c.id) as requests
        from chosen c left join public.profiles p on p.id = c.requester
       group by c.kind, c.topic, c.state, c.record_id, c.proposed, coalesce(c.record_id, c.id), case when c.proposed is null then c.id end, date_trunc('milliseconds', c.answered_at)
    ), page as (
      select * from grouped g where p_id is null or exists (select 1 from jsonb_array_elements(g.requests) x where x.value ->> 'id' = p_id::text)
       order by case when p_state = 'open' then g.created_at end, g.answered_at desc, g.id limit p_limit
    )
    select jsonb_build_object('kinds', to_jsonb(v_kinds), 'total', (select count(*) from grouped), 'corrections', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'topic', g.topic, 'state', g.state,
          -- What a show was called that is in the recycling bin, or was deleted from there, is for whoever may open the bin.
          'record_label', case when g.kind = 'show' and private.correction_record(g.kind, g.record_id) is null and not (select private.may('shows.recycle')) then 'A removed show' else g.record_label end,
          'record', private.correction_record(g.kind, g.record_id),
          'gone', g.record_id is null, 'recycled', g.record_id is not null and private.correction_record(g.kind, g.record_id) is null,
          'proposed', g.proposed, 'other', case when g.topic = 'duplicate' then private.correction_record(g.kind, (g.proposed ->> 'id')::uuid) end,
          'seen', g.seen, 'current', case when g.record_id is not null and g.topic <> 'duplicate' then private.correction_current(g.kind, g.record_id, g.topic, g.proposed ->> 'field') end,
          'met', private.correction_met(g.kind, g.record_id, g.topic, g.proposed),
          'created_at', g.created_at, 'answered_at', g.answered_at, 'answered_by', (select p.display_name from public.profiles p where p.id = g.answered_by),
          'reason', g.reason, 'requests', g.requests)
        order by case when p_state = 'open' then g.created_at end, g.answered_at desc, g.id) from page g), '[]'::jsonb)));
end;
$$;
comment on function public.admin_corrections(text, text, integer, uuid) is
  'The requests of the kinds of record the caller manages: open ones, the oldest first, or answered ones, the newest first. The same proposal for the same record is one row. With an id, only the row that holds this request.';
revoke all on function public.admin_corrections(text, text, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_corrections(text, text, integer, uuid) to authenticated;

create function public.answer_correction(p_id uuid, p_state text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one private.correction_requests;
  v_reason text := nullif(btrim(p_reason), '');
  v_record uuid;
  v_label text;
  v_ids uuid[];
begin
  if private.correction_kinds() = '{}' then
    raise exception using errcode = '42501', message = 'This needs a permission you do not have.';
  end if;
  if p_state is null or p_state not in ('done', 'declined') then
    raise exception using errcode = '22023', message = 'A correction is done or declined.';
  end if;
  if char_length(v_reason) > 300 then
    raise exception using errcode = '22023', message = 'A reason has at most 300 characters.';
  end if;
  select * into v_one from private.correction_requests q where q.id = p_id;
  -- Somebody who may not answer for this kind of record is not told whether the request exists.
  if not found or not (v_one.kind = any (private.correction_kinds())) then
    return jsonb_build_object('status', 'not_found');
  end if;
  perform private.require_permission(private.correction_permission(v_one.kind));

  -- Every open request with the same proposal for the same record, in a fixed order.
  v_record := coalesce(v_one.show_id, v_one.artist_id, v_one.venue_id, v_one.group_id, v_one.release_id);
  perform 1 from private.correction_requests q
    where q.id = p_id or (v_record is not null and v_one.proposed is not null and q.kind = v_one.kind and q.topic = v_one.topic and q.state = 'open'
          and v_record in (q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id) and q.proposed = v_one.proposed)
    order by q.id for update;
  select * into v_one from private.correction_requests q where q.id = p_id;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_one.state <> 'open' then
    return jsonb_build_object('status', 'answered', 'state', v_one.state);
  end if;
  v_record := coalesce(v_one.show_id, v_one.artist_id, v_one.venue_id, v_one.group_id, v_one.release_id);
  if v_record is null and p_state = 'done' and v_one.topic not in ('duplicate', 'delete') then
    raise exception using errcode = '22023', message = 'This record no longer exists. The request can only be closed.';
  end if;
  if p_state = 'declined' and v_reason is null then
    if v_record is not null then
      raise exception using errcode = '22023', message = 'Give a short reason. The member reads it.';
    end if;
    v_reason := 'It no longer exists.';
  end if;
  v_label := coalesce(private.correction_record(v_one.kind, v_record) ->> 'label', v_one.record_label);

  with answered as (
    update private.correction_requests q set state = p_state, answered_by = (select auth.uid()), answered_at = now(), reason = v_reason
     where q.state = 'open' and (q.id = p_id or (v_record is not null and v_one.proposed is not null and q.kind = v_one.kind and q.topic = v_one.topic
           and v_record in (q.show_id, q.artist_id, q.venue_id, q.group_id, q.release_id) and q.proposed = v_one.proposed))
    returning q.id, q.requester
  ), told as (
    -- One notification for each member, in this same step. Whoever turned the category off gets none; it is never pushed.
    insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
    select a.requester, 'corrections', case when p_state = 'done' then 'corrections.done' else 'corrections.declined' end,
           left('Your correction for ' || v_label, 100) || case when p_state = 'done' then ' is done' else ' was not taken over' end,
           v_reason, '/profile/settings/your-corrections', 'You reported a correction.', 'correction:' || a.id::text
      from answered a
     where private.account_is_active(a.requester)
       and coalesce((select n.in_app from public.notification_preferences n where n.user_id = a.requester and n.category = 'corrections'), true)
    on conflict (user_id, dedup_key) do nothing
    returning 1
  )
  select array_agg(a.id) into v_ids from answered a where (select count(*) from told) >= 0;

  -- The state only: the words of a member are not kept in the log.
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'correction', p_id, v_label, 'updated', jsonb_build_object(
    'correction_about', jsonb_build_object('to', v_one.kind || '.' || v_one.topic),
    'state', jsonb_build_object('from', 'open', 'to', p_state)) || case when cardinality(v_ids) > 1 then jsonb_build_object('requests', jsonb_build_object('to', cardinality(v_ids))) else '{}'::jsonb end);
  return jsonb_build_object('status', p_state, 'answered', cardinality(v_ids));
end;
$$;
comment on function public.answer_correction(uuid, text, text) is
  'Closes a request as done or declined, with every open request that proposes the same for the same record, and tells those members. It needs the "manage" permission of that kind of record and never changes the record.';
revoke all on function public.answer_correction(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.answer_correction(uuid, text, text) to authenticated;

-- When two artists or venues become one: the requests, and what they propose as the other record, name the one that stays.
create function private.move_corrections(p_kind text, p_source uuid, p_target uuid)
returns void
language sql
set search_path = ''
as $$
  update private.correction_requests q
     set artist_id = case when p_kind = 'artist' and q.artist_id = p_source then p_target else q.artist_id end,
         venue_id = case when p_kind = 'venue' and q.venue_id = p_source then p_target else q.venue_id end,
         proposed = case when q.topic = 'duplicate' and q.proposed ->> 'id' = p_source::text then jsonb_build_object('id', p_target) else q.proposed end
   where q.kind = p_kind and (p_source in (q.artist_id, q.venue_id) or (q.topic = 'duplicate' and q.proposed ->> 'id' = p_source::text))
$$;
revoke all on function private.move_corrections(text, uuid, uuid) from public, anon, authenticated, service_role;

-- Two accounts become one: the requests go along; the same open request is kept once.
create function private.join_corrections(p_consolidation uuid, p_canonical uuid, p_secondary uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  with gone as (
    delete from private.correction_requests s where s.requester = p_secondary and s.state = 'open' and exists (
      select 1 from private.correction_requests k where k.requester = p_canonical and k.state = 'open' and k.kind = s.kind and k.topic = s.topic
         and coalesce(k.show_id, k.artist_id, k.venue_id, k.group_id, k.release_id) = coalesce(s.show_id, s.artist_id, s.venue_id, s.group_id, s.release_id))
    returning s.*)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select p_consolidation, 'correction_requests', 'superseded', to_jsonb(g) from gone g;
  with moved as (update private.correction_requests s set requester = p_canonical where s.requester = p_secondary returning s.id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select p_consolidation, 'correction_requests', 'moved', jsonb_build_object('id', m.id) from moved m;
end;
$$;
revoke all on function private.join_corrections(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- Merges and accounts.
create or replace function public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb;
  v_s public.artists;
  v_t public.artists;
  v_conflict jsonb;
  v_choice text;
  v_spotify_id text;
  v_spotify_url text;
  v_apple_id text;
  v_apple_url text;
  v_soundcloud text;
  v_image text;
  v_dropped jsonb;
  v_show_ids uuid[];
  v_entries integer;
  v_releases integer;
  v_follow record;
  v_target_follow public.discord_artist_follows;
  v_followers_merged integer := 0;
  v_discord_merged integer := 0;
  v_lost_ids text[] := '{}';
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge artists.';
  end if;
  if p_expected is null or p_expected !~ '^[0-9a-f]{32}$' or p_resolution is null or jsonb_typeof(p_resolution) <> 'object' then
    raise exception using errcode = '22023', message = 'Invalid merge request.';
  end if;
  if p_source is null or p_target is null or p_source = p_target then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- One merge at a time; both rows in a fixed order so two opposite merges cannot deadlock.
  perform pg_advisory_xact_lock(hashtext('public.artists.merge'));
  perform 1 from public.artists a where a.id in (p_source, p_target) order by a.id for update;
  v_plan := private.artist_merge_plan(p_source, p_target);
  if v_plan ->> 'status' <> 'ready' then
    return jsonb_build_object('status', v_plan ->> 'status');
  end if;
  if v_plan ->> 'digest' <> p_expected then
    return jsonb_build_object('status', 'stale', 'plan', v_plan);
  end if;
  if jsonb_array_length(v_plan -> 'shared_shows') > 0 then
    return jsonb_build_object('status', 'blocked', 'reason', 'shared_shows', 'plan', v_plan);
  end if;

  select * into v_s from public.artists a where a.id = p_source;
  select * into v_t from public.artists a where a.id = p_target;

  -- The profiles the kept artist will hold. A difference needs an explicit choice.
  v_spotify_id := v_t.spotify_id; v_spotify_url := v_t.spotify_url;
  v_apple_id := v_t.apple_music_artist_id; v_apple_url := v_t.apple_music_url;
  v_soundcloud := v_t.soundcloud_url;
  for v_conflict in select * from jsonb_array_elements(v_plan -> 'profile_conflicts') loop
    v_choice := p_resolution ->> (v_conflict ->> 'field');
    if v_choice is null or v_choice not in ('source', 'target') then
      return jsonb_build_object('status', 'unresolved', 'field', v_conflict ->> 'field', 'plan', v_plan);
    end if;
  end loop;
  v_choice := p_resolution ->> 'spotify';
  if v_t.spotify_id is null then v_spotify_id := v_s.spotify_id; v_spotify_url := v_s.spotify_url;
  elsif v_s.spotify_id is not null and v_s.spotify_id <> v_t.spotify_id and v_choice = 'source' then v_spotify_id := v_s.spotify_id; v_spotify_url := v_s.spotify_url; end if;
  v_choice := p_resolution ->> 'apple_music';
  if v_t.apple_music_artist_id is null then v_apple_id := v_s.apple_music_artist_id; v_apple_url := v_s.apple_music_url;
  elsif v_s.apple_music_artist_id is not null and v_s.apple_music_artist_id <> v_t.apple_music_artist_id and v_choice = 'source' then v_apple_id := v_s.apple_music_artist_id; v_apple_url := v_s.apple_music_url; end if;
  v_choice := p_resolution ->> 'soundcloud';
  if v_t.soundcloud_url is null then v_soundcloud := v_s.soundcloud_url;
  elsif v_s.soundcloud_url is not null and v_s.soundcloud_url <> v_t.soundcloud_url and v_choice = 'source' then v_soundcloud := v_s.soundcloud_url; end if;
  v_image := coalesce(v_t.image_url, v_s.image_url);

  -- Profiles that are dropped are recorded, never silently lost.
  v_dropped := coalesce(v_plan -> 'dropped', '{}'::jsonb);
  if v_s.spotify_id is not null and v_spotify_id is distinct from v_s.spotify_id then
    v_dropped := v_dropped || jsonb_build_object('spotify_id', v_s.spotify_id); v_lost_ids := v_lost_ids || v_s.spotify_id;
  end if;
  if v_t.spotify_id is not null and v_spotify_id is distinct from v_t.spotify_id then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_spotify_id', v_t.spotify_id); v_lost_ids := v_lost_ids || v_t.spotify_id;
  end if;
  if v_s.apple_music_artist_id is not null and v_apple_id is distinct from v_s.apple_music_artist_id then
    v_dropped := v_dropped || jsonb_build_object('apple_music_artist_id', v_s.apple_music_artist_id);
  end if;
  if v_t.apple_music_artist_id is not null and v_apple_id is distinct from v_t.apple_music_artist_id then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_apple_music_artist_id', v_t.apple_music_artist_id);
  end if;
  if v_s.soundcloud_url is not null and v_soundcloud is distinct from v_s.soundcloud_url then
    v_dropped := v_dropped || jsonb_build_object('soundcloud_url', v_s.soundcloud_url);
  end if;
  if v_t.soundcloud_url is not null and v_soundcloud is distinct from v_t.soundcloud_url then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_soundcloud_url', v_t.soundcloud_url);
  end if;

  -- A secret achievement is tied to a Spotify profile: it must still belong to an artist after the merge.
  if cardinality(v_lost_ids) > 0 and exists (select 1 from public.secret_badge_definitions d where d.spotify_id = any (v_lost_ids)) then
    return jsonb_build_object('status', 'blocked', 'reason', 'secret_achievement', 'plan', v_plan);
  end if;

  -- 1. Lineups (every show, recycled ones included) and the saved lineup copy of each.
  select coalesce(array_agg(distinct l.show_id), '{}') into v_show_ids from public.show_lineup l where l.artist_id = p_source;
  update public.show_lineup l set artist_id = p_target where l.artist_id = p_source;
  get diagnostics v_entries = row_count;
  update public.shows s set lineup_revision = s.lineup_revision + 1,
    show_artists = (
      select coalesce(jsonb_agg(case when jsonb_typeof(e.value) = 'object' and e.value ->> 'artist_id' = p_source::text
                                     then e.value || jsonb_build_object('artist_id', p_target, 'spotify_id', coalesce(v_spotify_id, ''), 'spotify_url', coalesce(v_spotify_url, ''))
                                          || case when v_image is not null then jsonb_build_object('image_url', v_image) else '{}'::jsonb end
                                     else e.value end order by e.ord), '[]'::jsonb)
        from jsonb_array_elements(s.show_artists) with ordinality e(value, ord))
   where s.id = any (v_show_ids) and jsonb_typeof(s.show_artists) = 'array';

  -- 2. Releases and merchandise.
  update public.releases r set artist_id = p_target where r.artist_id = p_source;
  get diagnostics v_releases = row_count;
  update public.merch_items m set artist_id = p_target where m.artist_id = p_source;

  -- 3. Members' follows: one follow each, with the earlier date.
  for v_follow in select u.id, u.user_id, u.legacy_user_name, u.added_at from public.user_artists u where u.artist_id = p_source order by u.id loop
    if exists (select 1 from public.user_artists t where t.artist_id = p_target
                and ((v_follow.user_id is not null and t.user_id = v_follow.user_id)
                     or (v_follow.legacy_user_name is not null and t.legacy_user_name = v_follow.legacy_user_name))) then
      update public.user_artists t set added_at = least(t.added_at, v_follow.added_at)
       where t.artist_id = p_target
         and ((v_follow.user_id is not null and t.user_id = v_follow.user_id)
              or (v_follow.legacy_user_name is not null and t.legacy_user_name = v_follow.legacy_user_name));
      delete from public.user_artists u where u.id = v_follow.id;
      v_followers_merged := v_followers_merged + 1;
    else
      update public.user_artists u set artist_id = p_target where u.id = v_follow.id;
    end if;
  end loop;

  -- 3b. Bucket lists (WS-G, MIG-092): one entry per member, the earlier date, alerts on if either entry had them. Private rows are
  -- never read or reported here beyond this merge of the member's own two entries.
  -- Earlier listings (MIG-107) move as they are. Where the member listed either artist again after seeing them, the two entries are not
  -- one listing with the earlier date: the earlier one is closed at the later one's date, so neither the night it holds nor the wish to
  -- see them again is lost.
  insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at)
  select t.user_id, p_target, least(t.created_at, s.created_at), greatest(t.created_at, s.created_at)
    from public.artist_bucket_list s
    join public.artist_bucket_list t on t.user_id = s.user_id and t.artist_id = p_target
   where s.artist_id = p_source and s.created_at <> t.created_at
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_list t set created_at = greatest(t.created_at, s.created_at)
    from public.artist_bucket_list s
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_list s set created_at = t.created_at
    from public.artist_bucket_list t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id and s.created_at < t.created_at
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_history h set artist_id = p_target where h.artist_id = p_source;
  update public.artist_bucket_list t set alerts = t.alerts or s.alerts, created_at = least(t.created_at, s.created_at)
    from public.artist_bucket_list s
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  delete from public.artist_bucket_list s using public.artist_bucket_list t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  update public.artist_bucket_list b set artist_id = p_target where b.artist_id = p_source;

  -- 3c. Goals (WS-J, MIG-093): a member's goal about the removed artist moves to the kept artist; when the member already has the same goal
  -- for the kept artist, the removed artist's copy is dropped. Private rows are never read or reported here beyond this repointing.
  delete from public.member_goals s using public.member_goals t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id and t.kind = s.kind
     and t.period_kind = s.period_kind and t.period_start is not distinct from s.period_start and t.period_end is not distinct from s.period_end;
  update public.member_goals g set artist_id = p_target where g.artist_id = p_source;

  -- 3d. Top Picks (FT-0158, MIG-165): a member's pick of the removed artist becomes the kept artist, once.
  perform private.move_artist_picks(p_source, p_target);

  -- 4. Discord follows: a channel that follows both keeps the target's row, the later posted marker and every release type.
  for v_follow in select f.* from public.discord_artist_follows f where f.artist_id = p_source order by f.id loop
    select * into v_target_follow from public.discord_artist_follows t
     where t.artist_id = p_target and t.guild_id is not distinct from v_follow.guild_id and t.channel_id is not distinct from v_follow.channel_id;
    if found then
      update public.discord_artist_follows t set
        notify_types = (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(t.notify_types, '{}') || coalesce(v_follow.notify_types, '{}')) x),
        is_paused = coalesce(t.is_paused, false) and coalesce(v_follow.is_paused, false),
        latest_posted_release_date = case when v_follow.latest_posted_release_date is not null
                                           and (t.latest_posted_release_date is null or v_follow.latest_posted_release_date > t.latest_posted_release_date)
                                          then v_follow.latest_posted_release_date else t.latest_posted_release_date end,
        latest_posted_release_spotify_id = case when v_follow.latest_posted_release_date is not null
                                                 and (t.latest_posted_release_date is null or v_follow.latest_posted_release_date > t.latest_posted_release_date)
                                                then v_follow.latest_posted_release_spotify_id else t.latest_posted_release_spotify_id end
       where t.id = v_target_follow.id;
      delete from public.discord_artist_follows f where f.id = v_follow.id;
      v_discord_merged := v_discord_merged + 1;
    else
      update public.discord_artist_follows f set artist_id = p_target where f.id = v_follow.id;
    end if;
  end loop;

  -- 4b. What members reported about either artist (MIG-159).
  perform private.move_corrections('artist', p_source, p_target);

  -- 5. Old addresses of the source open the target.
  update public.entity_slugs es set entity_id = p_target where es.entity_type = 'artist' and es.entity_id = p_source;

  -- 6. The audit note (before the source disappears, so its name is recorded), then the source goes: nothing references it now.
  perform private.audit_artist_note(p_target, jsonb_build_object(
    'merged_artist', jsonb_build_object('to', v_s.artist_name || coalesce(' (' || v_s.disambiguation || ')', '')),
    'merged_entries', jsonb_build_object('to', v_entries),
    'merged_shows', jsonb_build_object('to', cardinality(v_show_ids)),
    'merged_releases', jsonb_build_object('to', v_releases))
    || case when v_dropped <> '{}'::jsonb then jsonb_build_object('merge_dropped', jsonb_build_object('to', v_dropped)) else '{}'::jsonb end);
  delete from public.artists a where a.id = p_source;

  -- 7. The kept artist takes the chosen profiles (the removed artist's unique values are free now), keeps tracking on if either had it.
  update public.artists a set
    spotify_id = v_spotify_id, spotify_url = v_spotify_url,
    apple_music_artist_id = v_apple_id, apple_music_url = v_apple_url,
    soundcloud_url = v_soundcloud, image_url = v_image,
    is_active = case when coalesce(a.is_active, false) or coalesce(v_s.is_active, false) then true else a.is_active end
   where a.id = p_target;

  return jsonb_build_object('status', 'merged', 'target', p_target, 'entries_moved', v_entries, 'shows_affected', cardinality(v_show_ids),
    'releases_moved', v_releases, 'followers_combined', v_followers_merged, 'discord_follows_combined', v_discord_merged,
    'dropped', v_dropped);
end;
$function$;

create or replace function public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_source public.venues;
  v_target public.venues;
  v_shows integer;
  v_moved integer;
  v_before jsonb;
  v_alias record;
  v_moved_aliases integer := 0;
  v_dropped text[] := '{}';
  v_kept_name boolean := false;
  v_key text;
  v_country text;
  v_region text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge venues.';
  end if;
  if p_source is null or p_target is null or p_source = p_target or p_expected_shows is null or p_expected_shows < 0 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  -- Both rows, always in the same order, so two opposite merges cannot deadlock.
  perform 1 from public.venues v where v.id in (p_source, p_target) order by v.id for update;
  select * into v_source from public.venues v where v.id = p_source;
  select * into v_target from public.venues v where v.id = p_target;
  if v_source.id is null or v_target.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- The count the administrator saw is the live shows; the update below moves recycled shows too, so a restored show never
  -- points at the removed venue.
  select count(*)::integer into v_shows from public.shows s where s.venue_id = p_source and s.recycled_at is null;
  if v_shows <> p_expected_shows then
    return jsonb_build_object('status', 'stale', 'show_count', v_shows);
  end if;

  -- Time zone (MIG-127): the shows of the source would be read on the destination's clock, so their dates could move without anyone seeing it.
  -- The administrator first gives the source the same zone, with its start times (correct_venue_dates).
  if private.show_zone(v_source.time_zone) <> private.show_zone(v_target.time_zone)
     and exists (select 1 from public.shows s where s.venue_id = p_source) then
    return jsonb_build_object('status', 'zone_conflict', 'source', v_source.time_zone, 'target', v_target.time_zone);
  end if;

  -- Region and country (MIG-095): a region either side lacks is carried to the destination; two different values are never
  -- overwritten, the administrator resolves it first by making the destination's region right in the venue editor.
  if v_source.country is not null and v_target.country is not null and v_source.country <> v_target.country
     or v_source.region is not null and v_target.region is not null
        and lower(btrim(v_source.region)) <> lower(btrim(v_target.region)) then
    return jsonb_build_object('status', 'region_conflict',
      'source', jsonb_build_object('region', v_source.region, 'country', v_source.country),
      'target', jsonb_build_object('region', v_target.region, 'country', v_target.country));
  end if;
  v_country := coalesce(v_target.country, v_source.country);
  v_region := coalesce(v_target.region, v_source.region);
  if v_country is distinct from v_target.country or v_region is distinct from v_target.region then
    update public.venues v set country = v_country, region = v_region where v.id = p_target;
  end if;

  -- Where it is and how to get there (MIG-128): what the destination lacks comes from the source, the five values of a place together.
  update public.venues v
     set (latitude, longitude, coordinates_source, coordinates_point, coordinates_checked_on) = (
           select p.latitude, p.longitude, p.coordinates_source, p.coordinates_point, p.coordinates_checked_on
             from public.venues p where p.id = case when v_target.latitude is null then p_source else p_target end),
         website_url = coalesce(v_target.website_url, v_source.website_url), directions_url = coalesce(v_target.directions_url, v_source.directions_url),
         stations = coalesce(v_target.stations, v_source.stations), parking_places = coalesce(v_target.parking_places, v_source.parking_places),
         places_source = coalesce(v_target.places_source, case when v_target.stations is null or v_target.parking_places is null then v_source.places_source end),
         transit_note = coalesce(v_target.transit_note, v_source.transit_note), parking_note = coalesce(v_target.parking_note, v_source.parking_note),
         entry_note = coalesce(v_target.entry_note, v_source.entry_note), access_note = coalesce(v_target.access_note, v_source.access_note),
         guide_checked_on = coalesce(least(v_target.guide_checked_on, v_source.guide_checked_on), v_target.guide_checked_on, v_source.guide_checked_on)
   where v.id = p_target and (v_source.latitude is not null or v_source.guide_checked_on is not null);

  v_before := private.venue_alias_list(p_target);

  -- Shows: only the venue identity moves. Each show keeps its own venue and city text (the historical record); the
  -- existing row triggers audit each change in this transaction's event.
  update public.shows s set venue_id = p_target where s.venue_id = p_source;
  get diagnostics v_moved = row_count;

  -- Aliases of the source move when the destination does not already answer to them and no other venue in the
  -- destination's city does; the rest are dropped and reported.
  for v_alias in select al.id, al.alias, al.alias_key from public.venue_aliases al where al.venue_id = p_source order by al.alias loop
    if v_alias.alias_key = private.venue_key(v_target.name)
       or exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_alias.alias_key) then
      delete from public.venue_aliases al where al.id = v_alias.id;
    elsif private.venue_name_taken(v_target.city, v_alias.alias_key, array[p_source, p_target]) is not null then
      delete from public.venue_aliases al where al.id = v_alias.id;
      v_dropped := v_dropped || v_alias.alias;
    else
      update public.venue_aliases al set venue_id = p_target where al.id = v_alias.id;
      v_moved_aliases := v_moved_aliases + 1;
    end if;
  end loop;

  -- The source's own name becomes an alias of the destination, so imports and searches still find it.
  v_key := private.venue_key(v_source.name);
  if v_key <> private.venue_key(v_target.name)
     and not exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_key)
     and private.venue_name_taken(v_target.city, v_key, array[p_source, p_target]) is null
     and char_length(btrim(v_source.name)) between 1 and 200 then
    insert into public.venue_aliases (venue_id, alias, alias_key) values (p_target, btrim(v_source.name), v_key);
    v_kept_name := true;
  end if;

  -- What members reported about either venue (MIG-159).
  perform private.move_corrections('venue', p_source, p_target);

  -- Old links: every slug the source ever had now opens the destination.
  update public.entity_slugs es set entity_id = p_target where es.entity_type = 'venue' and es.entity_id = p_source;

  perform private.audit_venue_note(p_target, jsonb_build_object(
    'merged_venue', jsonb_build_object('to', v_source.name || ', ' || v_source.city),
    'shows_moved', jsonb_build_object('to', v_moved))
    || case when private.venue_alias_list(p_target) is distinct from v_before
         then jsonb_build_object('aliases', jsonb_build_object('from', v_before, 'to', private.venue_alias_list(p_target)))
         else '{}'::jsonb end);

  delete from public.venues v where v.id = p_source;

  return jsonb_build_object('status', 'merged', 'target', p_target, 'shows_moved', v_moved,
    'aliases_moved', v_moved_aliases, 'aliases_dropped', to_jsonb(v_dropped), 'name_kept_as_alias', v_kept_name,
    'aliases', private.venue_alias_list(p_target), 'region_carried', v_country is distinct from v_target.country or v_region is distinct from v_target.region);
end;
$function$;

create or replace function private.member_removal_plan(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
                            + (select count(*) from private.registration_policy_audit where changed_by = p_user),
    -- Counts only (WS-Q). These rows go with the account through the foreign keys that cascade from it; the removal does not delete them
    -- itself, so the plan states them for the administrator and the removal does not compare them.
    'also_removed', jsonb_build_object(
      'permissions',         (select count(*) from private.admin_permissions where user_id = p_user),
      'feature_access',      (select count(*) from private.feature_access where user_id = p_user),
      'corrections',         (select count(*) from private.correction_requests where requester = p_user),
      'goals',               (select count(*) from public.member_goals where user_id = p_user),
      'bucket_list',         (select count(*) from public.artist_bucket_list where user_id = p_user)
                           + (select count(*) from public.artist_bucket_history where user_id = p_user),
      'explore_progress',    (select count(*) from public.explore_progress where user_id = p_user),
      'companion_items',     (select count(*) from public.companion_checklist_items where user_id = p_user)
                           + (select count(*) from public.companion_set_picks where user_id = p_user)
                           + (select count(*) from public.companion_arrivals where user_id = p_user),
      'festival_costs',      (select count(*) from public.festival_costs where user_id = p_user),
      'attendance_reviews',  (select count(*) from public.attendance_reviews where user_id = p_user),
      'notifications',       (select count(*) from public.notifications where user_id = p_user),
      'push_devices',        (select count(*) from public.push_subscriptions where user_id = p_user),
      'calendar_feed',       (select count(*) from private.calendar_feed_credentials where user_id = p_user))
  );
end;
$function$;

create or replace function private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  a         public.profiles;
  b         public.profiles;
  v_blocked text;
  v_done    private.account_consolidations;
begin
  if p_canonical is null or p_secondary is null or p_canonical = p_secondary then
    return jsonb_build_object('status', 'same_account');
  end if;
  select * into v_done from private.account_consolidations c
   where c.canonical_user_id = p_canonical and c.secondary_sha256 = encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex');
  if found then
    return jsonb_build_object('status', 'already_consolidated', 'consolidation_id', v_done.id, 'counts', v_done.counts);
  end if;
  select * into a from public.profiles p where p.id = p_canonical;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'canonical'); end if;
  select * into b from public.profiles p where p.id = p_secondary;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'secondary'); end if;

  v_blocked := case
    when exists (select 1 from public.app_admins x where x.user_id = p_secondary) then 'secondary_is_administrator'
    when exists (select 1 from auth.users u where u.id in (p_canonical, p_secondary) and (u.email_confirmed_at is null or u.is_anonymous)) then 'email_not_verified'
    when exists (select 1 from auth.users u where u.id = p_canonical and u.banned_until > now()) then 'canonical_is_frozen'
    when not exists (select 1 from auth.users u where u.id = p_secondary and u.banned_until > now()) then 'secondary_not_frozen'
    -- A frozen account cannot sign in or refresh, but a token issued before stays valid until it expires (at most one hour).
    when exists (select 1 from auth.sessions s where s.user_id = p_secondary
                  and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC') > now() - interval '1 hour') then 'recent_session'
    when (p_adopt_photo and (a.avatar_url is not null or b.avatar_url is null)) or (p_adopt_bio and (a.bio is not null or b.bio is null)) then 'nothing_to_adopt'
  end;

  return jsonb_build_object(
    'status', 'ok',
    'blocked', v_blocked,
    'confirm_with', format('keep %s retire %s', lower(coalesce(a.username, btrim(a.display_name))), lower(coalesce(b.username, btrim(b.display_name)))),
    'choices', jsonb_build_object('adopt_photo', p_adopt_photo, 'adopt_bio', p_adopt_bio),
    'offer', jsonb_build_object('photo', a.avatar_url is null and b.avatar_url is not null, 'bio', a.bio is null and b.bio is not null),
    'rsvps', jsonb_build_object(
      'secondary', (select count(*) from public.rsvps x where x.user_id = p_secondary),
      'both_answered', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary),
      'secondary_wins', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
                          where x.user_id = p_secondary and coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'))),
    'tickets', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_status x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'ticket_details', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_private x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_private x join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'attendance_choices', jsonb_build_object(
      'secondary', (select count(*) from public.show_attendance_selections x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_attendance_selections x join public.show_attendance_selections y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'expenses', jsonb_build_object(
      'secondary', (select count(*) from public.show_costs x where x.user_id = p_secondary),
      'possible_duplicates', (select count(*) from public.show_costs x where x.user_id = p_secondary and exists (
          select 1 from public.show_costs y where y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
             and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')))),
    'merchandise', jsonb_build_object(
      'secondary', (select count(*) from public.merch_items x where x.user_id = p_secondary),
      'images', (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_secondary)),
    'artists', jsonb_build_object(
      'secondary', (select count(*) from public.user_artists x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_artists x join public.user_artists y on y.artist_id = x.artist_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'achievements', jsonb_build_object(
      'secondary', (select count(*) from public.user_badges x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
                 and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0) where x.user_id = p_secondary)),
    -- WS-Q (MIG-099): the member-owned tables added in V2.2, counts only. Nothing here is dropped without being named: a goal that is
    -- not kept (the same goal with another target, or beyond the 12-goal limit) stays in the consolidation archive.
    'goals', jsonb_build_object(
      'secondary', (select count(*) from public.member_goals x where x.user_id = p_secondary),
      'identical', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target),
      'same_period_other_target', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target),
      'beyond_limit', greatest(
        (select count(*) from public.member_goals x where x.user_id = p_secondary and not exists (
            select 1 from public.member_goals y where y.user_id = p_canonical and y.kind = x.kind
               and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
               and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end))
        - greatest(12 - (select count(*) from public.member_goals y where y.user_id = p_canonical), 0), 0),
      -- One goal per kind, artist and period is the rule (member_goals_one_each). Said in words, so the preview explains the outcome.
      'explanation', concat_ws(' ',
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target) > 0
          then 'A goal of the retired account has the same kind, artist and period as a goal of the kept account with another target. A member keeps one such goal, so the kept account''s target stands and the other goal is saved, with its target, in the archive.' end,
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target) > 0
          then 'Identical goals are kept once.' end)),
    'bucket_list', jsonb_build_object(
      'secondary', (select count(*) from public.artist_bucket_list x where x.user_id = p_secondary),
      'both', (select count(*) from public.artist_bucket_list x join public.artist_bucket_list y on y.user_id = p_canonical and y.artist_id = x.artist_id where x.user_id = p_secondary),
      'earlier', (select count(*) from public.artist_bucket_history x where x.user_id = p_secondary)),
    'explore_progress', jsonb_build_object(
      'secondary', (select count(*) from public.explore_progress x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key where x.user_id = p_secondary),
      'secondary_ahead', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
                           where x.user_id = p_secondary and x.revision > y.revision)),
    'explore_dismissal', jsonb_build_object(
      'secondary', (select count(*) from public.explore_home_dismissal x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_home_dismissal x join public.explore_home_dismissal y on y.user_id = p_canonical where x.user_id = p_secondary)),
    'arrivals', jsonb_build_object(
      'secondary', (select count(*) from public.companion_arrivals x where x.user_id = p_secondary),
      'both', (select count(*) from public.companion_arrivals x join public.companion_arrivals y on y.user_id = p_canonical and y.show_id = x.show_id where x.user_id = p_secondary)),
    -- Rights are not carried over (DEC-1019): said before, so that they can be given again on purpose.
    'permissions', jsonb_build_object(
      'secondary', (select count(*) from private.admin_permissions x where x.user_id = p_secondary),
      'explanation', case when exists (select 1 from private.admin_permissions x where x.user_id = p_secondary)
        then 'The permissions of the retired account are taken away and not handed on.' else '' end),
    'feature_access', (select count(*) from private.feature_access x where x.user_id = p_secondary
      and not exists (select 1 from private.feature_access y where y.user_id = p_canonical and y.feature = x.feature)),
    'corrections', (select count(*) from private.correction_requests x where x.requester = p_secondary),
    'historical_identities', (select count(*) from public.legacy_identities x where x.user_id = p_secondary),
    'usernames_retired', (select count(*) from public.member_usernames x where x.user_id = p_secondary),
    -- What a later Remove member of the duplicate would anonymise, and approvals that only its address could claim.
    'secondary_invitations_used', (select count(*) from public.invitations i where i.used_by = p_secondary),
    'secondary_audit_events', (select count(*) from private.audit_events e where e.actor_id = p_secondary),
    'secondary_pending_approvals', (select count(*) from public.invitations i
        join public.invitation_legacy_identities l on l.invitation_id = i.id
        join public.legacy_identities li on li.id = l.legacy_identity_id and li.user_id is null
        join auth.users u on lower(u.email) = i.email and u.id = p_secondary
       where i.revoked_at is null),
    'state', private.consolidation_fingerprint(p_canonical) || private.consolidation_fingerprint(p_secondary));
end;
$function$;

create or replace function private.consolidation_fingerprint(p_user uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return encode(sha256(convert_to(concat_ws('|',
    (select to_jsonb(p)::text from public.profiles p where p.id = p_user),
    (select to_jsonb(m)::text from public.member_preferences m where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.rsvps x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_status x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_private x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_attendance_selections x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id, x.entry_id) from public.show_attendance_entries x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.show_costs x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.merch_items x where x.user_id = p_user),
    (select string_agg(to_jsonb(i)::text, ',' order by i.id) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.user_artists x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.badge_key, x.scope_year) from public.user_badges x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.legacy_identities x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.username) from public.member_usernames x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.member_goals x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.artist_id) from public.artist_bucket_list x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.artist_bucket_history x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.guide_key) from public.explore_progress x where x.user_id = p_user),
    (select to_jsonb(x)::text from public.explore_home_dismissal x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.companion_arrivals x where x.user_id = p_user),
    (select concat(lower(u.email), u.email_confirmed_at, u.banned_until) from auth.users u where u.id = p_user),
    (select 'administrator' from public.app_admins a where a.user_id = p_user),
    (select string_agg(x.permission, ',' order by x.permission) from private.admin_permissions x where x.user_id = p_user),
    (select string_agg(x.feature, ',' order by x.feature) from private.feature_access x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from private.correction_requests x where x.requester = p_user)
  ), 'UTF8')), 'hex');
end;
$function$;

create or replace function private.consolidate_accounts(p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text, p_adopt_photo boolean DEFAULT false, p_adopt_bio boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  perform private.journal_lock(least(p_canonical, p_secondary));
  perform private.journal_lock(greatest(p_canonical, p_secondary));
  perform private.studio_lock(least(p_canonical, p_secondary));
  perform private.studio_lock(greatest(p_canonical, p_secondary));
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
  perform 1 from public.journal_cards x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.studio_creations x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_artists x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_badges x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.legacy_identities x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_set_picks x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_checklist_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.attendance_reviews x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.member_goals x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.artist_bucket_list x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.artist_bucket_history x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.explore_progress x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.explore_home_dismissal x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_arrivals x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.sets_of_the_night x where x.user_id in (p_canonical, p_secondary) for update;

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
      'journal_cards', (select count(*) from public.journal_cards where user_id in (p_canonical, p_secondary)),
      'journal_photos', (select count(*) from public.journal_photos where user_id in (p_canonical, p_secondary)),
      'studio_creations', (select count(*) from public.studio_creations where user_id in (p_canonical, p_secondary)),
      'user_artists', (select count(*) from public.user_artists where user_id in (p_canonical, p_secondary)),
      'user_badges', (select count(*) from public.user_badges where user_id in (p_canonical, p_secondary)),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id in (p_canonical, p_secondary)),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id in (p_canonical, p_secondary)),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id in (p_canonical, p_secondary)),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id in (p_canonical, p_secondary)),
      'member_goals', (select count(*) from public.member_goals where user_id in (p_canonical, p_secondary)),
      'artist_bucket_list', (select count(*) from public.artist_bucket_list where user_id in (p_canonical, p_secondary)),
      'artist_bucket_history', (select count(*) from public.artist_bucket_history where user_id in (p_canonical, p_secondary)),
      'explore_progress', (select count(*) from public.explore_progress where user_id in (p_canonical, p_secondary)),
      'explore_home_dismissal', (select count(*) from public.explore_home_dismissal where user_id in (p_canonical, p_secondary)),
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id in (p_canonical, p_secondary)),
      'sets_of_the_night', (select count(*) from public.sets_of_the_night where user_id in (p_canonical, p_secondary)))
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
  -- Journal cards are all kept (MIG-137). Where both accounts have one for the same show, the duplicate's becomes a keepsake without a
  -- show, as after a show was deleted. Its files need not move: their names hold no member.
  update public.journal_cards x set show_id = null
   where x.user_id = p_secondary and exists (select 1 from public.journal_cards y where y.user_id = p_canonical and y.show_id = x.show_id);
  with moved as (update public.journal_cards set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'journal_cards', 'moved', jsonb_build_object('id', m.id) from moved m;
  update public.journal_photos set user_id = p_canonical where user_id = p_secondary;
  -- Ticket stubs and dream festivals are all kept too, in the same way: the duplicate's stub of a show both have one for loses its link only.
  update public.studio_creations x set show_id = null
   where x.user_id = p_secondary and exists (select 1 from public.studio_creations y where y.user_id = p_canonical and y.show_id = x.show_id);
  with moved as (update public.studio_creations set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'studio_creations', 'moved', jsonb_build_object('id', m.id) from moved m;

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

  -- V2.2 member data (WS-Q, MIG-099, Q-03, Q-11, Q-15). Nothing is dropped without a record: every row either moves to the kept account or is
  -- archived here as superseded, and the reconciliation below counts both.
  -- Goals (FT-0201): the kept account's goal stands where both hold the same kind, artist and period (the unique index allows one);
  -- one the duplicate has with the same target is identical and its celebration, if the kept account's was not yet shown, carries
  -- over so the member is not congratulated twice. Every other goal moves, oldest first, up to the 12-goal limit; any beyond it is
  -- archived (reason over_limit) and named in the preview. Progress is derived, so nothing is stored for it.
  with same as (
    select x.id as b_id, y.id as a_id, (y.target = x.target) as identical, x.celebrated_at as b_celebrated
      from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
       and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
       and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
     where x.user_id = p_secondary
  ), carried as (
    update public.member_goals t set celebrated_at = s.b_celebrated from same s
     where t.id = s.a_id and s.identical and t.celebrated_at is null and s.b_celebrated is not null
    returning t.id
  ), gone as (
    delete from public.member_goals t using same s where t.id = s.b_id
    returning t.*, s.identical as identical_to_kept
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'superseded', to_jsonb(g) || jsonb_build_object('detail', case when g.identical_to_kept then 'identical' else 'same_period_other_target' end) from gone g;
  with ranked as (
    select g.id, row_number() over (order by g.created_at, g.id) as rn from public.member_goals g where g.user_id = p_secondary
  ), gone as (
    delete from public.member_goals t using ranked r
     where t.id = r.id and r.rn > greatest(12 - (select count(*) from public.member_goals k where k.user_id = p_canonical), 0)
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'superseded', to_jsonb(g) || jsonb_build_object('detail', 'over_limit') from gone g;
  with moved as (update public.member_goals set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Bucket list (FT-0140): private. Where both accounts list an artist, the kept account's entry stands as it is (its listing date and
  -- its alert choice), so the member's existing intention is not changed; the duplicate's entry is archived. Every other entry moves with its date.
  with gone as (
    delete from public.artist_bucket_list x using public.artist_bucket_list y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.artist_id = x.artist_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_list', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.artist_bucket_list set user_id = p_canonical where user_id = p_secondary returning artist_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_list', 'moved', jsonb_build_object('artist_id', m.artist_id) from moved m;
  -- Earlier listings (MIG-107): every one moves with its dates. Both accounts may have listed the same artist at the same time; the
  -- reader lets a night complete one listing only, so nothing is counted twice.
  with moved as (update public.artist_bucket_history set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_history', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Explore progress (FT-0329): a guide opened on either account stays opened, at the higher revision. The Expert achievement is an
  -- ordinary award and is handled with the other awards above (never taken away; the next guide visit awards it if the union completes it).
  -- A row's account cannot be changed by an update (its guard keeps the owner), so rows move by being written to the kept account and
  -- removed from the duplicate. Where both hold a guide, the higher revision's row stands (the kept account's on a tie) and the other is archived.
  with clash as (
    select x.guide_key, (x.revision > y.revision) as b_wins
      from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
     where x.user_id = p_secondary
  ), gone as (
    delete from public.explore_progress t using clash c
     where t.guide_key = c.guide_key and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_progress', 'superseded', to_jsonb(g) from gone g;
  with taken as (delete from public.explore_progress t where t.user_id = p_secondary returning t.*),
  moved as (
    insert into public.explore_progress (user_id, guide_key, revision, explored_at)
    select p_canonical, k.guide_key, k.revision, k.explored_at from taken k returning guide_key
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_progress', 'moved', jsonb_build_object('guide_key', m.guide_key) from moved m;

  -- The closed Home Explore entry stays closed if either account closed it.
  with gone as (
    delete from public.explore_home_dismissal x using public.explore_home_dismissal y where x.user_id = p_secondary and y.user_id = p_canonical
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_home_dismissal', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.explore_home_dismissal set user_id = p_canonical where user_id = p_secondary returning user_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_home_dismissal', 'moved', jsonb_build_object('user_id', m.user_id) from moved m;

  -- "I'm Here" check-ins (FT-0320): a show both accounts checked in to keeps the kept account's; the others move. Not attendance (DEC-117).
  with gone as (
    delete from public.companion_arrivals x using public.companion_arrivals y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.show_id = x.show_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_arrivals', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_arrivals set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_arrivals', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Preferences are the kept account's, with three exceptions: the marks that stop old news being shown again carry over
  -- (the introduction, and the account checklist a member hid, FT-0018), and a name-sharing opt-out on either account stays (FT-0305).
  insert into public.member_preferences (user_id) values (p_canonical) on conflict (user_id) do nothing;
  update public.member_preferences t set badges_acknowledged_through = greatest(t.badges_acknowledged_through, o.badges_acknowledged_through),
         introduction_claimed_at = coalesce(t.introduction_claimed_at, o.introduction_claimed_at),
         account_checklist_dismissed_at = coalesce(t.account_checklist_dismissed_at, o.account_checklist_dismissed_at),
         share_attendance_names = t.share_attendance_names and o.share_attendance_names
    from public.member_preferences o where t.user_id = p_canonical and o.user_id = p_secondary;
  -- Favorites (V2.3.3): the Sets of the Night, the Hall of Fame and Showdown.
  perform private.join_favorites(v_id, p_canonical, p_secondary, v_b_wins);
  perform private.join_access(v_id, p_canonical, p_secondary);
  perform private.join_corrections(v_id, p_canonical, p_secondary);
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
      'journal_cards', (select count(*) from public.journal_cards where user_id = p_canonical),
      'journal_photos', (select count(*) from public.journal_photos where user_id = p_canonical),
      'studio_creations', (select count(*) from public.studio_creations where user_id = p_canonical),
      'user_artists', (select count(*) from public.user_artists where user_id = p_canonical),
      'user_badges', (select count(*) from public.user_badges where user_id = p_canonical),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id = p_canonical),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id = p_canonical),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id = p_canonical),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id = p_canonical),
      'member_goals', (select count(*) from public.member_goals where user_id = p_canonical),
      'artist_bucket_list', (select count(*) from public.artist_bucket_list where user_id = p_canonical),
      'artist_bucket_history', (select count(*) from public.artist_bucket_history where user_id = p_canonical),
      'explore_progress', (select count(*) from public.explore_progress where user_id = p_canonical),
      'explore_home_dismissal', (select count(*) from public.explore_home_dismissal where user_id = p_canonical),
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id = p_canonical),
      'sets_of_the_night', (select count(*) from public.sets_of_the_night where user_id = p_canonical))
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
     or exists (select 1 from public.journal_cards where user_id = p_secondary)
     or exists (select 1 from public.journal_photos where user_id = p_secondary)
     or exists (select 1 from public.studio_creations where user_id = p_secondary)
     or exists (select 1 from public.user_artists where user_id = p_secondary)
     or exists (select 1 from public.user_badges where user_id = p_secondary)
     or exists (select 1 from public.legacy_identities where user_id = p_secondary)
     or exists (select 1 from public.companion_set_picks where user_id = p_secondary)
     or exists (select 1 from public.companion_checklist_items where user_id = p_secondary)
     or exists (select 1 from public.attendance_reviews where user_id = p_secondary)
     or exists (select 1 from public.member_goals where user_id = p_secondary)
     or exists (select 1 from public.artist_bucket_list where user_id = p_secondary)
     or exists (select 1 from public.artist_bucket_history where user_id = p_secondary)
     or exists (select 1 from public.explore_progress where user_id = p_secondary)
     or exists (select 1 from public.explore_home_dismissal where user_id = p_secondary)
     or exists (select 1 from public.companion_arrivals where user_id = p_secondary)
     or exists (select 1 from public.sets_of_the_night where user_id = p_secondary)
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
$function$;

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
