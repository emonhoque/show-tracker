-- The large catalogue on top of scripts/perf/seed.sql, once (scripts/perf/stack.mjs scale). No real names, no real records.
-- A festival of three days with ten stages and twelve sets on each, 120 artists billed a day; 6,000 more artists; 300 more venues.
-- And a community of 400 more accounts, each with an answer to every tenth show: attendee lists, community reads and figures over all members grow.
-- These accounts have no password and cannot sign in. The measured members and their own records stay as `seed` made them.
\set ON_ERROR_STOP on

insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'scale' || g || '@example.test', now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('profile_setup_complete', true, 'display_name', 'Scale ' || g), now(), now()
from generate_series(1, 400) g;
insert into public.profiles (id, display_name) select u.id, u.raw_user_meta_data ->> 'display_name' from auth.users u where u.email like 'scale%@example.test' on conflict (id) do nothing;
insert into public.member_usernames (username, user_id, claim_number) select lower(replace(p.display_name, ' ', '')), p.id, 1 from public.profiles p where p.display_name like 'Scale %' on conflict do nothing;
update public.profiles p set username = lower(replace(p.display_name, ' ', '')) where p.username is null;
insert into public.rsvps (show_id, user_id, status)
select s.id, p.id, (array['going','going','going','maybe','not_going'])[1 + (hashtext(p.username || s.title) & 2147483647) % 5]
from public.shows s cross join public.profiles p where s.recycled_at is null and p.username like 'scale%' and (hashtext(s.title || p.username) & 2147483647) % 10 = 0 on conflict do nothing;

insert into public.artists (artist_name, is_active) select 'Scale Artist ' || g, false from generate_series(1, 6000) g;
insert into public.venues (name, city) select 'Scale Hall ' || g, (array['Boston','Lowell','Salem','Quincy','Hartford'])[1 + g % 5] from generate_series(1, 300) g;

create temporary table scale_artists as select id, artist_name, substring(artist_name from '[0-9]+$')::int as k from public.artists where artist_name like 'Scale Artist %';
create temporary table scale_days as
with f as (insert into public.show_series (name, type) values ('Scale Festival', 'festival') returning id),
v as (select id, name, city from public.venues where name = 'Scale Hall 1')
select x as day, f.id as series_id, v.id as venue_id, v.name as venue, v.city from f, v, generate_series(0, 2) x;

insert into public.shows (title, date_time, time_local, venue, city, venue_id, series_id)
select 'Scale Festival Day ' || (day + 1), date_trunc('hour', now()) + interval '30 days' + day * interval '1 day', '12:00', venue, city, venue_id, series_id from scale_days;
create temporary table scale_shows as select id, date_time, substring(title from '[0-9]+$')::int as day from public.shows where title like 'Scale Festival Day %';

insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id)
select d.id, a.k - (d.day - 1) * 120 - 1, a.artist_name, case when (a.k - 1) % 120 < 6 then 'Headliner' when (a.k - 1) % 120 < 60 then 'Support' else 'Local' end, a.id
from scale_shows d join scale_artists a on a.k between (d.day - 1) * 120 + 1 and d.day * 120;
update public.shows t set show_artists = x.billing
from (select show_id, jsonb_agg(jsonb_build_object('artist', billed_name, 'position', billing, 'artist_id', artist_id) order by slot) as billing from public.show_lineup where show_id in (select id from scale_shows) group by show_id) x
where x.show_id = t.id;
insert into public.show_schedule_items (show_id, kind, label, stage, starts_at, ends_at)
select d.id, 'set', 'Scale Artist ' || ((d.day - 1) * 120 + (st - 1) * 12 + k + 1), 'Stage ' || st, d.date_time + k * interval '60 minutes', d.date_time + k * interval '60 minutes' + interval '50 minutes'
from scale_shows d, generate_series(1, 10) st, generate_series(0, 11) k;
insert into public.rsvps (show_id, user_id, status) select d.id, p.id, 'going' from scale_shows d cross join public.profiles p on conflict do nothing;

analyze;
select json_build_object(
  'counts', json_build_object('artists', (select count(*) from public.artists), 'venues', (select count(*) from public.venues), 'shows', (select count(*) from public.shows), 'members', (select count(*) from public.profiles), 'rsvps', (select count(*) from public.rsvps),
    'bigLineup', (select count(*) from public.show_lineup where show_id in (select id from scale_shows)), 'bigSets', (select count(*) from public.show_schedule_items where show_id in (select id from scale_shows))),
  'festivalDay', (select json_build_object('id', s.id, 'slug', s.slug) from public.shows s where s.title = 'Scale Festival Day 1'),
  'festival', (select json_build_object('id', id, 'slug', slug) from public.show_series where name = 'Scale Festival'));
