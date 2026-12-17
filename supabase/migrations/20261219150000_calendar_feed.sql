-- Show Tracker V2 · personal Going calendar subscription feed (FT-0053, B-85)
--
-- Before: a member can download one show at a time; nothing keeps an external calendar up to date.
-- After: a member may enable ONE private, revocable feed credential. A calendar application subscribes to a URL that carries
-- it and then receives the member's Going shows, refreshing on its own schedule. This file adds the credential store and the
-- four functions behind it; the route, the Settings category and the gateway are in the application.
--
-- What is stored (private.calendar_feed_credentials): the SHA-256 digest of a 256-bit random token, never the token, so
-- nothing the database holds can open a feed. Issuing a credential again replaces the digest in one statement (the old link
-- stops working at once); revoking deletes the row. last_fetched_at records, at most every 30 minutes, that some calendar
-- application used the credential, so Settings can tell "set up" from "not used yet". No address, agent or request detail.
--
-- What the feed may return (calendar_feed_events): for the member who owns the credential, and only while their account is
-- an active member's (a profile that is not frozen or consolidated away): the id, title, venue, city, start and local start
-- time of the shows they marked Going, from twelve calendar months ago (UTC) onward. Nothing else: no notes, no ticket
-- record, no expenses, no lineup, no other member.
--
-- Prototype objects (DR-256): the unregistered MIG-037 prototype used private.calendar_subscriptions and the functions
-- manage_calendar_subscription(text, text) and calendar_subscription_events(text). Fresh databases never had them; a database
-- that kept them gets them removed here, so no leftover privilege remains. The prototype table is dropped only if it is empty;
-- if it holds a row it is left alone and a notice says so.
--
-- SECURITY DEFINER is needed because the credential table has no privileges for any API role (its digests must never be
-- readable or writable directly). Each member function derives the owner from auth.uid() after private.is_member(); the
-- feed function is executable by service_role only and answers only for a digest that matches a stored one. All four set an
-- empty search_path.
--
-- Compatibility: new objects only. The application in production reads none of them.

begin;

-- 0. Prototype cleanup ---------------------------------------------------------------------------------------------------

drop function if exists public.manage_calendar_subscription(text, text);
drop function if exists public.calendar_subscription_events(text);

do $cleanup$
begin
  if to_regclass('private.calendar_subscriptions') is not null then
    if exists (select 1 from private.calendar_subscriptions) then
      raise notice 'private.calendar_subscriptions is not empty and was left in place (calendar feed prototype)';
    else
      drop table private.calendar_subscriptions;
    end if;
  end if;
end
$cleanup$;

-- 1. The credential ------------------------------------------------------------------------------------------------------

create table private.calendar_feed_credentials (
  user_id         uuid primary key references public.profiles (id) on delete cascade,
  token_hash      text not null,
  created_at      timestamp with time zone not null default now(),
  last_fetched_at timestamp with time zone,
  constraint calendar_feed_credentials_token_hash_key unique (token_hash),
  constraint calendar_feed_credentials_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$')
);
comment on table private.calendar_feed_credentials is
  'One personal calendar feed credential per member (FT-0053): the SHA-256 digest of the token, never the token. Replacing the digest or deleting the row revokes the old link. No API role has any privilege on it.';
comment on column private.calendar_feed_credentials.last_fetched_at is
  'When a calendar application last used the credential, updated at most every 30 minutes. Not a request log.';

alter table private.calendar_feed_credentials enable row level security;
revoke all on table private.calendar_feed_credentials from public, anon, authenticated, service_role;

-- 2. The member's own controls -------------------------------------------------------------------------------------------

create function public.get_my_calendar_feed()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row private.calendar_feed_credentials;
begin
  if not private.is_member() then
    raise exception 'Membership required' using errcode = '42501';
  end if;
  select * into v_row from private.calendar_feed_credentials c where c.user_id = auth.uid();
  if not found then
    return jsonb_build_object('active', false);
  end if;
  return jsonb_build_object('active', true, 'created_at', v_row.created_at, 'last_fetched_at', v_row.last_fetched_at);
end;
$$;
comment on function public.get_my_calendar_feed() is
  'The caller''s own calendar feed status: whether a credential exists, when it was issued and when a calendar application last used it. Never returns the digest.';

create function public.rotate_my_calendar_feed(p_token_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row private.calendar_feed_credentials;
begin
  if not private.is_member() then
    raise exception 'Membership required' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid calendar feed digest' using errcode = '22023';
  end if;
  -- One atomic statement: a link issued earlier stops working the moment this commits.
  insert into private.calendar_feed_credentials as c (user_id, token_hash)
  values (auth.uid(), p_token_hash)
  on conflict (user_id) do update
    set token_hash = excluded.token_hash, created_at = now(), last_fetched_at = null
  returning c.* into v_row;
  return jsonb_build_object('active', true, 'created_at', v_row.created_at, 'last_fetched_at', v_row.last_fetched_at);
end;
$$;
comment on function public.rotate_my_calendar_feed(text) is
  'Issues (or replaces) the caller''s own calendar feed credential from the SHA-256 digest of a token generated by the application. The previous digest stops working at once.';

create function public.revoke_my_calendar_feed()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.is_member() then
    raise exception 'Membership required' using errcode = '42501';
  end if;
  delete from private.calendar_feed_credentials c where c.user_id = auth.uid();
  return jsonb_build_object('active', false);
end;
$$;
comment on function public.revoke_my_calendar_feed() is
  'Deletes the caller''s own calendar feed credential. Idempotent.';

-- 3. The feed ------------------------------------------------------------------------------------------------------------

create function public.calendar_feed_events(p_token_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select c.user_id into v_user
    from private.calendar_feed_credentials c
    join public.profiles p on p.id = c.user_id
   where c.token_hash = p_token_hash
     and private.account_is_active(c.user_id);
  -- An unknown, replaced or revoked digest and an inactive account all answer the same: null.
  if v_user is null then
    return null;
  end if;
  update private.calendar_feed_credentials c
     set last_fetched_at = now()
   where c.user_id = v_user
     and (c.last_fetched_at is null or c.last_fetched_at < now() - interval '30 minutes');
  -- An active credential with nothing to show is an empty array, distinguishable from null.
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'title', s.title, 'venue', s.venue, 'city', s.city,
             'date_time', s.date_time, 'time_local', s.time_local
           ) order by s.date_time, s.id)
      from public.rsvps r
      join public.shows s on s.id = r.show_id
     where r.user_id = v_user
       and r.status = 'going'
       and s.date_time >= ((now() at time zone 'UTC' - interval '12 months') at time zone 'UTC')
  ), '[]'::jsonb);
end;
$$;
comment on function public.calendar_feed_events(text) is
  'The calendar feed route only (service_role): for a stored credential digest of an active member, the Going shows from twelve months ago onward, restricted to id, title, venue, city, start and local start time. Null for any digest that is not currently valid.';

-- 4. Privileges ----------------------------------------------------------------------------------------------------------

revoke all on function public.get_my_calendar_feed() from public, anon, authenticated, service_role;
revoke all on function public.rotate_my_calendar_feed(text) from public, anon, authenticated, service_role;
revoke all on function public.revoke_my_calendar_feed() from public, anon, authenticated, service_role;
revoke all on function public.calendar_feed_events(text) from public, anon, authenticated, service_role;
grant execute on function public.get_my_calendar_feed() to authenticated;
grant execute on function public.rotate_my_calendar_feed(text) to authenticated;
grant execute on function public.revoke_my_calendar_feed() to authenticated;
grant execute on function public.calendar_feed_events(text) to service_role;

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
