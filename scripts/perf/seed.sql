-- Synthetic catalogue for the throwaway performance stack (scripts/perf/stack.mjs). No real names, no real records.
-- Variables: shows (past shows), upcoming (coming shows). private.bench_members holds the measured members and the share of the past each went to.
-- Everything is derived from the row number, so two runs give the same data apart from ids and the day of the run.
\set ON_ERROR_STOP on

insert into public.profiles (id, display_name)
select u.id, coalesce(u.raw_user_meta_data ->> 'display_name', 'Member') from auth.users u on conflict (id) do nothing;
insert into public.member_usernames (username, user_id, claim_number)
select lower(replace(p.display_name, ' ', '')), p.id, 1 from public.profiles p on conflict do nothing;
update public.profiles p set display_name = 'Bench ' || m.name, username = 'bench' || m.name from private.bench_members m where m.id = p.id;
update public.profiles p set username = lower(replace(p.display_name, ' ', '')) where p.username is null;

insert into public.venues (name, city)
select 'Synthetic Hall ' || g, (array['Boston','Cambridge','Somerville','Providence','New York','Worcester','Montréal','Philadelphia'])[1 + g % 8] from generate_series(1, 45) g;
insert into public.artists (artist_name, is_active, spotify_id, spotify_url)
select 'Synthetic ' || (array['Echo','Cinder','Harbor','Violet','Static','Marble','Juniper','Quartz'])[1 + g % 8] || ' ' || g, g % 3 <> 0, lpad(g::text, 22, 'S'), 'https://open.spotify.com/artist/' || lpad(g::text, 22, 'S')
from generate_series(1, 320) g;
insert into public.show_series (name, type) select 'Synthetic Tour ' || g, (array['tour','other'])[1 + g % 2] from generate_series(1, 14) g;

create temporary table v as select id, name, city, row_number() over (order by name) - 1 as k from public.venues;
create temporary table a as select id, artist_name, row_number() over (order by artist_name) - 1 as k from public.artists;
create temporary table s as select id, row_number() over (order by name) - 1 as k from public.show_series;
create temporary table n as
  select g, g <= :shows as past, case when g <= :shows then now() - (1 + (g - 1) * 2190.0 / :shows) * interval '1 day' else now() + (2 + (g - :shows - 1) * 240.0 / :upcoming) * interval '1 day' end as at
  from generate_series(1, :shows + :upcoming) g;

insert into public.shows (title, date_time, time_local, venue, city, venue_id, series_id)
select 'Synthetic night ' || n.g, date_trunc('hour', n.at), '20:00', v.name, v.city, v.id, s.id
from n join v on v.k = n.g % 45 left join s on s.k = n.g % 112;

create temporary table sh as select id, title, date_time, substring(title from '[0-9]+$')::int as g from public.shows where title like 'Synthetic night %';
insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id)
select sh.id, p.slot, a.artist_name, (array['Headliner','Support','Support','Local'])[p.slot + 1], a.id
from sh cross join generate_series(0, 3) p(slot) join a on a.k = (sh.g * 7 + p.slot * 13) % 320
where p.slot <= 1 + sh.g % 3;
update public.shows t set show_artists = x.billing
from (select show_id, jsonb_agg(jsonb_build_object('artist', billed_name, 'position', billing, 'artist_id', artist_id) order by slot) as billing from public.show_lineup group by show_id) x
where x.show_id = t.id and coalesce(jsonb_array_length(t.show_artists), 0) = 0;

-- A two-day festival with four stages, starting today, so that Concert Day and Festival Mode have something to show.
with f as (insert into public.show_series (name, type) values ('Synthetic Festival', 'festival') returning id),
d as (insert into public.shows (title, date_time, time_local, venue, city, venue_id, series_id)
  select 'Synthetic Festival Day ' || (x + 1), date_trunc('hour', now()) + x * interval '1 day', '14:00', v.name, v.city, v.id, f.id from f, v, generate_series(0, 1) x where v.k = 0 returning id, date_time)
insert into public.show_schedule_items (show_id, kind, label, stage, starts_at, ends_at)
select d.id, 'set', 'Synthetic Set ' || st || '-' || k, 'Stage ' || st, d.date_time + k * interval '70 minutes', d.date_time + k * interval '70 minutes' + interval '60 minutes'
from d, generate_series(1, 4) st, generate_series(0, 7) k;

-- Answers: the measured members by their share, the others for about a seventh of the shows each.
insert into public.rsvps (show_id, user_id, status)
select sh.id, m.id, case when sh.date_time > now() and sh.g % 3 = 0 then 'maybe' else 'going' end
from sh cross join private.bench_members m
where (sh.date_time <= now() and (m.share >= 1 or (hashtext(sh.g::text || m.name) & 2147483647) % 1000 < m.share * 1000)) or (sh.date_time > now() and sh.g % 4 = 0) on conflict do nothing;
insert into public.rsvps (show_id, user_id, status)
select sh.id, p.id, (array['going','going','going','maybe','not_going'])[1 + (hashtext(p.id::text || sh.g) & 2147483647) % 5]
from sh cross join public.profiles p where p.username like 'crowd%' and (hashtext(sh.g::text || p.username) & 2147483647) % 7 = 0 on conflict do nothing;
insert into public.rsvps (show_id, user_id, status) select s.id, p.id, 'going' from public.shows s cross join public.profiles p where s.title like 'Synthetic Festival%' on conflict do nothing;

insert into public.releases (artist_id, spotify_id, name, release_type, release_date)
select a.id, lpad(g::text, 22, 'R'), 'Synthetic Release ' || g, (array['single','album','ep'])[1 + g % 3], current_date - (g % 180) from generate_series(1, 1500) g join a on a.k = g % 320 on conflict do nothing;

insert into public.show_costs (show_id, user_id, category, amount_minor, currency)
select r.show_id, r.user_id, ((array['ticket','merch','food_drink','travel'])[1 + (hashtext(r.show_id::text) & 2147483647) % 4])::public.cost_category, 1000 + (hashtext(r.show_id::text) & 2147483647) % 9000, 'USD'
from public.rsvps r join private.bench_members m on m.id = r.user_id join sh on sh.id = r.show_id and sh.date_time < now() where r.status = 'going' and sh.g % 3 <> 0;
insert into public.artist_bucket_list (user_id, artist_id) select m.id, a.id from private.bench_members m join a on a.k % 27 = 0;
insert into public.member_goals (user_id, kind, target, period_kind, period_start, period_end)
select m.id, x.kind, x.target, 'year', date_trunc('year', now())::date, (date_trunc('year', now()) + interval '1 year - 1 day')::date
from private.bench_members m cross join (values ('shows', 40), ('unique_artists', 60)) x(kind, target);
insert into public.app_admins (user_id) select id from private.bench_members where name = 'large' on conflict do nothing;

analyze;
select json_build_object(
  'counts', json_build_object('shows', (select count(*) from public.shows), 'rsvps', (select count(*) from public.rsvps), 'lineup', (select count(*) from public.show_lineup),
    'attended', (select json_object_agg(m.name, (select count(*) from public.rsvps r join public.shows s on s.id = r.show_id where r.user_id = m.id and r.status = 'going' and s.date_time < now())) from private.bench_members m)),
  'show', (select json_build_object('id', t.id, 'slug', t.slug) from public.shows t join sh on sh.id = t.id where sh.date_time > now() order by sh.date_time limit 1),
  'past', (select json_build_object('id', t.id, 'slug', t.slug) from public.shows t join sh on sh.id = t.id where sh.g = 5),
  'festivalDay', (select json_build_object('id', id, 'slug', slug) from public.shows where title = 'Synthetic Festival Day 1'),
  'festival', (select json_build_object('id', id, 'slug', slug) from public.show_series where name = 'Synthetic Festival'),
  'group', (select json_build_object('id', id, 'slug', slug) from public.show_series where name = 'Synthetic Tour 3'),
  'venue', (select json_build_object('id', id, 'slug', slug) from public.venues where name = 'Synthetic Hall 7'),
  'artist', (select json_build_object('id', a.id, 'slug', a.slug) from public.artists a join public.show_lineup l on l.artist_id = a.id group by a.id order by count(*) desc, a.artist_name limit 1));
