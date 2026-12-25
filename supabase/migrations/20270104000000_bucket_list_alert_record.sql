-- MIG-109 (V2.2.1): a bucket list alert is sent once, however long ago it was (DR-484 L2).
--
-- Why: the only record that an alert had been sent was the notification, which is deleted after 90 days. A show announced a year
-- ahead could be alerted up to about five times.
--
-- private.bucket_list_alerts keeps member, artist and show of every alert, and nothing else. A trigger on public.notifications writes
-- it, so the job and the application do not change. public.notification_bucket_list_candidates leaves the recorded ones out. The
-- record follows an artist merge (with the artist's addresses) and an account consolidation (with the moved list entry), and goes
-- with the account, the artist or the show. The alerts whose notifications still exist are recorded here once.
--
-- Compatibility: additive. The previous application works unchanged.
-- Rollback: drop the three triggers, their functions and the table, and restore the function from 20261230100000.
begin;

create table private.bucket_list_alerts (
  user_id   uuid not null references auth.users (id) on delete cascade,
  artist_id uuid not null references public.artists (id) on delete cascade,
  show_id   uuid not null references public.shows (id) on delete cascade,
  sent_at   timestamp with time zone not null default now(),
  primary key (user_id, artist_id, show_id)
);
create index bucket_list_alerts_artist on private.bucket_list_alerts (artist_id);
create index bucket_list_alerts_show on private.bucket_list_alerts (show_id);
alter table private.bucket_list_alerts enable row level security;
revoke all on table private.bucket_list_alerts from public, anon, authenticated, service_role;
comment on table private.bucket_list_alerts is
  'Which bucket list alerts were ever sent (member, artist, show), so none is sent twice after its notification has been deleted (MIG-109). No API role reaches it.';

create function private.record_bucket_list_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_key text[];
begin
  -- The consumer's key: bucket-list:<member>:<artist>:<show>.
  v_key := regexp_match(new.dedup_key, '^bucket-list:[0-9a-f-]{36}:([0-9a-f-]{36}):([0-9a-f-]{36})$');
  if v_key is not null then
    insert into private.bucket_list_alerts (user_id, artist_id, show_id, sent_at)
    select new.user_id, a.id, s.id, new.created_at
      from public.artists a, public.shows s
     where a.id = v_key[1]::uuid and s.id = v_key[2]::uuid
    on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.record_bucket_list_alert() from public, anon, authenticated, service_role;
create trigger notifications_record_bucket_list_alert after insert on public.notifications
  for each row when (new.category = 'bucket_list') execute function private.record_bucket_list_alert();

-- An artist merge moves the old artist's addresses to the one that stays, before the old artist is deleted: nothing else moves them.
create function private.move_bucket_list_alerts_of_artist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.bucket_list_alerts (user_id, artist_id, show_id, sent_at)
  select x.user_id, new.entity_id, x.show_id, x.sent_at from private.bucket_list_alerts x where x.artist_id = old.entity_id
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function private.move_bucket_list_alerts_of_artist() from public, anon, authenticated, service_role;
create trigger entity_slugs_move_bucket_list_alerts after update of entity_id on public.entity_slugs
  for each row when (new.entity_type = 'artist' and old.entity_id is distinct from new.entity_id)
  execute function private.move_bucket_list_alerts_of_artist();

-- An account consolidation moves a list entry to the account that stays; what was already told about that artist goes with it.
create function private.move_bucket_list_alerts_of_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.bucket_list_alerts (user_id, artist_id, show_id, sent_at)
  select new.user_id, x.artist_id, x.show_id, x.sent_at from private.bucket_list_alerts x
   where x.user_id = old.user_id and x.artist_id = new.artist_id
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function private.move_bucket_list_alerts_of_member() from public, anon, authenticated, service_role;
create trigger artist_bucket_list_move_alerts after update of user_id on public.artist_bucket_list
  for each row when (old.user_id is distinct from new.user_id)
  execute function private.move_bucket_list_alerts_of_member();

insert into private.bucket_list_alerts (user_id, artist_id, show_id, sent_at)
select n.user_id, a.id, s.id, n.created_at
  from public.notifications n
 cross join lateral regexp_match(n.dedup_key, '^bucket-list:[0-9a-f-]{36}:([0-9a-f-]{36}):([0-9a-f-]{36})$') k
  join public.artists a on a.id = k[1]::uuid
  join public.shows s on s.id = k[2]::uuid
 where n.category = 'bucket_list'
on conflict do nothing;

create or replace function public.notification_bucket_list_candidates(p_now timestamp with time zone)
returns table (user_id uuid, artist_id uuid, artist_name text, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct b.user_id, b.artist_id, a.artist_name, s.id, s.title, s.venue, s.city, s.date_time
    from public.artist_bucket_list b
    join public.artists a on a.id = b.artist_id
    join public.show_lineup l on l.artist_id = b.artist_id
    join public.shows s on s.id = l.show_id and s.recycled_at is null
                       and s.date_time > p_now and s.date_time < p_now + interval '1 year'
   where b.alerts
     and private.account_is_active(b.user_id)
     and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = b.user_id and r.status in ('going', 'maybe'))
     and not exists (select 1 from private.bucket_list_alerts x where x.user_id = b.user_id and x.artist_id = b.artist_id and x.show_id = s.id)
   order by s.date_time, b.user_id
   limit 5000;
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
