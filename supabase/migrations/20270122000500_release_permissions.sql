-- MIG-161 (V2.3.6, phase 4b): the Apple Music links of releases are managed with a permission (FT-0408, DEC-1019).
--
--   releases.manage   the list of releases, the Apple Music link of one, and whether that one is searched automatically
-- Stays with full administrators: automatic matching itself (the switch, its status, running a batch, trying failed searches again).
-- Searching Apple Music spends one shared allowance, so whoever manages artists or releases may claim from it, and nobody else.
--
-- Compatibility: additive; for a full administrator every function answers as before.
-- Rollback: create the three functions from the baseline and claim_apple_music_request from MIG-160 again, and let private.grantable_permissions
-- answer the permissions of MIG-160.
begin;
set local lock_timeout = '5s';

create or replace function private.grantable_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage'] $$;

create or replace function public.admin_release_apple_music(p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_search text := nullif(btrim(coalesce(p_filter ->> 'search', '')), '');
  v_status text := coalesce(nullif(p_filter ->> 'status', ''), 'all');
  v_sort text := coalesce(nullif(p_filter ->> 'sort', ''), 'newest');
  v_offset integer := greatest(0, coalesce((p_filter ->> 'offset')::integer, 0));
  v_limit integer := least(100, greatest(1, coalesce((p_filter ->> 'limit')::integer, 50)));
  v_release uuid := nullif(p_filter ->> 'release_id', '')::uuid;
  v_pattern text;
  v_total integer;
  v_rows jsonb;
begin
  perform private.require_permission('releases.manage');
  if v_status not in ('all', 'linked', 'automatic', 'manual', 'unmatched', 'failed', 'not_searched', 'disabled')
     or v_sort not in ('newest', 'oldest', 'title', 'artist', 'searched') or char_length(coalesce(v_search, '')) > 100 then
    raise exception using errcode = '22023', message = 'Unknown filter.';
  end if;
  v_pattern := '%' || regexp_replace(coalesce(v_search, ''), '([\\%_])', '\\\1', 'g') || '%';

  with base as (
    select r.id, r.name, r.release_type, r.release_date, r.total_tracks, r.image_url, r.spotify_url, r.artists, r.created_at,
           r.apple_music_id, r.apple_music_url, r.apple_music_kind,
           s.link_method, coalesce(s.search_disabled, false) as search_disabled, s.searched_at, s.search_outcome, s.next_search_at,
           a.id as artist_id, a.artist_name, a.slug as artist_slug,
           coalesce((select string_agg(e ->> 'name', ', ' order by e.ordinality)
                       from jsonb_array_elements(case when jsonb_typeof(r.artists) = 'array' then r.artists else '[]'::jsonb end)
                            with ordinality e(e, ordinality)), a.artist_name, '') as credit_names,
           private.release_apple_music_status(r.apple_music_id, s.link_method, s.search_disabled, s.search_outcome) as status
      from public.releases r
      left join private.release_apple_music s on s.release_id = r.id
      left join public.artists a on a.id = r.artist_id
  ), filtered as (
    select b.* from base b
     where (v_search is null or b.name ilike v_pattern or b.credit_names ilike v_pattern)
       and (v_release is null or b.id = v_release)
       and case v_status
             when 'all' then true
             when 'linked' then b.apple_music_id is not null
             when 'disabled' then b.search_disabled
             else b.status = v_status end
  )
  select count(*)::integer,
         coalesce((select jsonb_agg((to_jsonb(p) - 'credit_names' - 'artists' - 'rn') || jsonb_build_object('credits', p.credit_names)
                                    order by p.rn)
                     from (select f.*, row_number() over (order by
                             case when v_sort = 'newest' then f.release_date end desc nulls last,
                             case when v_sort = 'oldest' then f.release_date end asc nulls last,
                             case when v_sort = 'title' then lower(f.name) end asc,
                             case when v_sort = 'artist' then lower(f.credit_names) end asc,
                             case when v_sort = 'searched' then f.searched_at end desc nulls last,
                             f.release_date desc, f.id) as rn
                             from filtered f) p
                    where p.rn > v_offset and p.rn <= v_offset + v_limit), '[]'::jsonb)
    into v_total, v_rows
    from filtered;

  return jsonb_build_object('releases', v_rows, 'total', v_total, 'offset', v_offset, 'limit', v_limit,
                            'counts', private.release_apple_music_counts(clock_timestamp()));
end;
$function$;

create or replace function public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id text;
  v_url text;
  v_kind text;
  v_state private.release_apple_music;
  v_status text;
  v_changes jsonb := '{}'::jsonb;
begin
  perform private.require_permission('releases.manage');
  if p_release_id is null then
    raise exception using errcode = '22023', message = 'Choose a release.';
  end if;

  select r.apple_music_id, r.apple_music_url, r.apple_music_kind into v_id, v_url, v_kind
    from public.releases r where r.id = p_release_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_id is distinct from p_expected_id then
    return jsonb_build_object('status', 'stale', 'apple_music_id', v_id, 'apple_music_url', v_url, 'apple_music_kind', v_kind);
  end if;
  insert into private.release_apple_music (release_id) values (p_release_id) on conflict (release_id) do nothing;
  select * into v_state from private.release_apple_music s where s.release_id = p_release_id for update;

  if p_id is null then
    if v_id is null and v_state.search_disabled = coalesce(p_search_disabled, false) then
      v_status := 'unchanged';
    else
      update public.releases set apple_music_id = null, apple_music_url = null, apple_music_kind = null where id = p_release_id;
      update private.release_apple_music s set link_method = null, search_disabled = coalesce(p_search_disabled, false),
             search_outcome = null, failures = 0, next_search_at = null, claim_token = null, claimed_until = null, changed_at = now()
       where s.release_id = p_release_id;
      if v_url is not null then
        v_changes := v_changes || jsonb_build_object('apple_music_url', private.audit_change('link', to_jsonb(v_url), null));
      end if;
      if v_state.search_disabled is distinct from coalesce(p_search_disabled, false) then
        v_changes := v_changes || jsonb_build_object('apple_music_search', jsonb_build_object(
          'from', case when v_state.search_disabled then 'off' else 'automatic' end,
          'to', case when coalesce(p_search_disabled, false) then 'off' else 'automatic' end));
      end if;
      v_status := case when v_id is not null then 'unlinked' else 'updated' end;
    end if;
  else
    if p_kind is null or p_kind not in ('album', 'song') or p_id !~ '^[1-9][0-9]{0,14}$' or p_url is null then
      return jsonb_build_object('status', 'invalid');
    end if;
    if p_id = v_id and p_url = v_url and p_kind = v_kind then
      v_status := 'unchanged';
    else
      begin
        update public.releases set apple_music_id = p_id, apple_music_url = p_url, apple_music_kind = p_kind where id = p_release_id;
      exception when check_violation then
        return jsonb_build_object('status', 'invalid');
      end;
      update private.release_apple_music s set link_method = 'manual', failures = 0, next_search_at = null,
             claim_token = null, claimed_until = null, changed_at = now()
       where s.release_id = p_release_id;
      v_changes := jsonb_build_object('apple_music_url', private.audit_change('link', to_jsonb(v_url), to_jsonb(p_url)));
      v_status := 'linked';
    end if;
  end if;

  perform private.audit_release_apple_music(p_release_id, v_changes);
  return jsonb_build_object('status', v_status) || (select jsonb_build_object('apple_music_id', r.apple_music_id,
    'apple_music_url', r.apple_music_url, 'apple_music_kind', r.apple_music_kind) from public.releases r where r.id = p_release_id);
end;
$function$;

create or replace function public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before boolean;
begin
  perform private.require_permission('releases.manage');
  if p_release_id is null or p_disabled is null then
    raise exception using errcode = '22023', message = 'Choose a release and a setting.';
  end if;
  perform 1 from public.releases r where r.id = p_release_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  insert into private.release_apple_music (release_id) values (p_release_id) on conflict (release_id) do nothing;
  select s.search_disabled into v_before from private.release_apple_music s where s.release_id = p_release_id for update;
  if v_before = p_disabled then
    return jsonb_build_object('status', 'unchanged', 'search_disabled', p_disabled);
  end if;
  update private.release_apple_music s
     set search_disabled = p_disabled, claim_token = null, claimed_until = null, changed_at = now(),
         next_search_at = case when p_disabled then s.next_search_at else null end,
         failures = case when p_disabled then s.failures else 0 end
   where s.release_id = p_release_id;
  perform private.audit_release_apple_music(p_release_id, jsonb_build_object('apple_music_search', jsonb_build_object(
    'from', case when v_before then 'off' else 'automatic' end, 'to', case when p_disabled then 'off' else 'automatic' end)));
  return jsonb_build_object('status', 'updated', 'search_disabled', p_disabled);
end;
$function$;

create or replace function public.claim_apple_music_request(p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not coalesce((select private.may('releases.manage')), false) then
    perform private.require_permission('artists.manage');
  end if;
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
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
