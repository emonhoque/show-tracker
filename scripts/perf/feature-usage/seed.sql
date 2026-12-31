-- Invented records for the Feature Usage benchmark. __N__ is the scale: 1 is the application at the end of December 2026, 10 and 100 are multiples of it.
-- Members, shows, artists and every record grow together, so one member has about the same history at every scale.
-- Everything follows from row numbers through md5, so two runs give the same rows apart from the day of the run. No real name, no real record.
--
-- Measured in the live database in December 2026: 267 shows, 696 answers, 353 artists, about 10 members. All other numbers are assumptions.
-- Triggers and foreign keys rest while it loads: the rows are consistent by construction, and the checks of the tables still apply.
set session_replication_role = replica;
set synchronous_commit = off;

-- 0 <= roll < 1, always the same for the same words.
create schema bench;
create function bench.roll(text) returns double precision language sql immutable parallel safe as $$ select ((('x' || substr(md5($1), 1, 8))::bit(32)::bigint) & 4294967295) / 4294967296.0 $$;

-- weight: how much this member keeps, from a fifth of the average to three times it. Member 1 is the administrator.
create table bench.members as
  select g as k, md5('member' || g)::uuid as id, 0.2 + 2.8 * power(bench.roll('weight' || g), 2.5) as weight from generate_series(1, 10 * __N__) g;
update bench.members set weight = weight / (select avg(weight) from bench.members);
alter table bench.members add primary key (k);
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  select id, 'member' || k || '@example.test', now(), '{"provider":"email"}', jsonb_build_object('display_name', 'Member ' || k) from bench.members;
insert into public.profiles (id, display_name, username, created_at, updated_at) select id, 'Member ' || k, 'member' || k, now() - interval '400 days', now() from bench.members;
insert into public.member_usernames (username, user_id, claim_number) select 'member' || k, id, 1 from bench.members;
insert into public.member_attendance_state (user_id, version) select id, 1 from bench.members;
insert into public.app_admins (user_id) select id from bench.members where k = 1;

insert into public.venues (id, name, city, slug, stamp_design) select md5('venue' || g)::uuid, 'Synthetic Hall ' || g, 'City ' || g % 20, 'synthetic-hall-' || g, 1 from generate_series(1, 64 * __N__) g;
insert into public.artists (id, artist_name, slug, is_active) select md5('artist' || g)::uuid, 'Synthetic Artist ' || g, 'synthetic-artist-' || g, false from generate_series(1, 353 * __N__) g;
insert into public.show_series (id, name, type, slug) select md5('series' || g)::uuid, 'Synthetic Festival ' || g, 'festival', 'synthetic-festival-' || g from generate_series(1, 6 * __N__) g;

-- Nine of ten shows are past, over three years. The last tenth is to come; every second one of those is left without records, for the measured saves.
create table bench.shows as
  select g as k, md5('show' || g)::uuid as id, g > 240 * __N__ as upcoming, g > 240 * __N__ and g % 2 = 0 as free,
         case when g <= 240 * __N__ then now() - (1 + (g - 1) * 1095.0 / (240 * __N__)) * interval '1 day' else now() + (2 + (g - 240 * __N__) * 200.0 / (27 * __N__)) * interval '1 day' end as at
    from generate_series(1, 267 * __N__) g;
alter table bench.shows add primary key (k);
insert into public.shows (id, title, date_time, venue, city, venue_id, time_local, slug, created_at, series_id)
  select id, 'Synthetic Night ' || k, at, 'Synthetic Hall ' || (1 + k % (64 * __N__)), 'City', md5('venue' || (1 + k % (64 * __N__)))::uuid, '20:00', 'synthetic-night-' || k, least(at, now()) - interval '30 days',
         case when k % 20 = 0 then md5('series' || (1 + k % (6 * __N__)))::uuid end from bench.shows;
insert into private.show_creators (show_id, created_by, registered_at)
  select id, md5('member' || (1 + floor(power(bench.roll('creator' || k), 3) * 10 * __N__)::int))::uuid, least(at, now()) - interval '30 days' from bench.shows;
insert into public.show_lineup (id, show_id, slot, billed_name, billing, artist_id)
  select md5('entry' || s.k || '-' || p)::uuid, s.id, p, 'Synthetic Artist', case p when 0 then 'Headliner' else 'Support' end, md5('artist' || (1 + (s.k * 7 + p * 13) % (353 * __N__)))::uuid
    from bench.shows s cross join generate_series(0, 2) p;
insert into public.show_schedule_items (id, show_id, kind, label, starts_at)
  select md5('item' || s.k || '-' || p)::uuid, s.id, 'set', 'Set ' || p, s.at + p * interval '1 hour' from bench.shows s cross join generate_series(0, 7) p where s.k % 20 = 0;

-- Who answered which show: 69.6 answers a member on average, the measured number.
create table bench.answers as
  with want as (select k, id, greatest(1, round(69.6 * weight))::int as n from bench.members),
  -- A stride that shares no factor with the number of shows never meets the same show twice.
  picked as (select w.k, w.id, 1 + ((floor(bench.roll('answer' || w.k) * 1000000)::bigint + i * 7919) % (254 * __N__))::int as pick from want w cross join lateral generate_series(1, w.n) i)
  select p.k, p.id as user_id, s.id as show_id, s.k as show, s.upcoming, s.at, p.k || '-' || s.k as pair from picked p join (select *, row_number() over (order by k) as nth from bench.shows where not free) s on s.nth = p.pick;
insert into public.rsvps (id, show_id, user_id, status, updated_at)
  select md5('answer' || pair)::uuid, show_id, user_id, case when upcoming and bench.roll('status' || pair) < 0.3 then 'maybe' when bench.roll('status' || pair) < 0.05 then 'not_going' else 'going' end, least(at, now()) - interval '3 days' from bench.answers;

-- a share of the answered shows has a record of each kind, kept by the members who use that feature at all.
create function bench.uses(p_member int, p_feature text, p_share double precision) returns boolean language sql immutable parallel safe as $$ select bench.roll('uses' || p_feature || p_member) < p_share $$;
insert into public.rsvp_guests (show_id, user_id, guests, updated_at) select show_id, user_id, 1, least(at, now()) - interval '3 days' from bench.answers where bench.uses(k, 'guests', 0.5) and bench.roll('guests' || pair) < 0.1;
insert into public.show_attendance_selections (user_id, show_id, reviewed_revision, updated_at) select user_id, show_id, 1, at + interval '1 day' from bench.answers where not upcoming and bench.uses(k, 'artists', 0.7) and bench.roll('artists' || pair) < 0.4;
insert into public.show_attendance_entries (user_id, show_id, entry_id) select x.user_id, x.show_id, l.id from public.show_attendance_selections x join public.show_lineup l on l.show_id = x.show_id and l.slot < 2;
insert into public.attendance_reviews (user_id, show_id, status, reviewed_at) select user_id, show_id, case when bench.roll('review' || pair) < 0.2 then 'confirmed' else 'dismissed' end, at + interval '1 day' from bench.answers where not upcoming and bench.uses(k, 'review', 0.6) and bench.roll('review' || pair) < 0.3;
insert into public.show_ticket_private (show_id, user_id, question_state, created_at) select show_id, user_id, 'answered', least(at, now()) - interval '3 days' from bench.answers where bench.uses(k, 'tickets', 0.8) and bench.roll('tickets' || pair) < 0.35;
insert into public.show_ticket_status (show_id, user_id, status) select show_id, user_id, 'secured' from public.show_ticket_private;
insert into public.show_costs (id, show_id, user_id, category, amount_minor, currency, created_at)
  select md5('cost' || pair || '-' || i)::uuid, show_id, user_id, (array['ticket', 'food_drink', 'rideshare'])[i]::public.cost_category, 1000 + 100 * i, 'USD', at + interval '1 day'
    from bench.answers cross join generate_series(1, 3) i where not upcoming and bench.uses(k, 'spending', 0.6) and bench.roll('cost' || pair || i) < 0.35;
insert into public.festival_costs (id, series_id, user_id, category, amount_minor, currency, created_at)
  select md5('fcost' || m.k || '-' || i)::uuid, md5('series' || i)::uuid, m.id, 'lodging', 9000, 'USD', now() - i * interval '90 days' from bench.members m cross join generate_series(1, 3) i where bench.uses(m.k, 'fcosts', 0.3);
insert into public.merch_items (id, user_id, artist_name, show_id, name, category, quantity, currency, created_at)
  select md5('merch' || pair)::uuid, user_id, 'Synthetic Artist', show_id, 'Synthetic shirt', 'shirt', 1, 'USD', at + interval '1 day' from bench.answers where not upcoming and bench.uses(k, 'merch', 0.5) and bench.roll('merch' || pair) < 0.15;
insert into public.member_goals (id, user_id, kind, target, period_kind, period_start, period_end, created_at)
  select md5('goal' || m.k || '-' || i)::uuid, m.id, (array['shows', 'unique_artists', 'cities'])[i], 10 * i, 'year', date_trunc('year', now())::date, (date_trunc('year', now()) + interval '1 year - 1 day')::date, now() - i * interval '40 days'
    from bench.members m cross join generate_series(1, 3) i where bench.uses(m.k, 'goals', 0.5);
insert into public.artist_bucket_list (user_id, artist_id, created_at)
  select distinct on (m.id, a) m.id, md5('artist' || a)::uuid, now() - bench.roll('bucket' || m.k || i) * interval '300 days'
    from bench.members m cross join generate_series(1, 14) i cross join lateral (select 1 + floor(bench.roll('bucketartist' || m.k || i) * 300 * __N__)::int as a) p where bench.uses(m.k, 'bucket', 0.8) and i <= 10 * m.weight;
insert into public.artist_bucket_history (id, user_id, artist_id, listed_at, ended_at)
  select md5('ended' || m.k || '-' || i)::uuid, m.id, md5('artist' || i)::uuid, now() - interval '300 days', now() - i * interval '30 days' from bench.members m cross join generate_series(1, 3) i where bench.uses(m.k, 'bucket', 0.8);
insert into public.user_badges (user_id, badge_key, unlocked_at, metadata, scope_year)
  select m.id, 'synthetic_' || i, now() - bench.roll('badge' || m.k || i) * interval '700 days', '{"v":1}', 2024 + i % 3 from bench.members m cross join generate_series(1, 90) i where i <= 47 * m.weight;
insert into public.user_artists (id, user_id, artist_id, added_at)
  select md5('follow' || m.k || '-' || i)::uuid, m.id, md5('artist' || (1 + (m.k * 31 + i * 17) % (353 * __N__)))::uuid, now() - bench.roll('follow' || m.k || i) * interval '300 days' from bench.members m cross join generate_series(1, 15) i where bench.uses(m.k, 'follows', 0.7) and i <= 7 * m.weight;
insert into public.sets_of_the_night (user_id, show_id, entry_ids, label, chosen_at) select user_id, show_id, array[md5('entry' || show || '-0')::uuid], 'Synthetic Artist', at + interval '1 day' from bench.answers where not upcoming and bench.uses(k, 'night', 0.5) and bench.roll('night' || pair) < 0.15;
insert into public.companion_set_picks (user_id, item_id, created_at) select a.user_id, md5('item' || a.show || '-' || p)::uuid, least(a.at, now()) - interval '1 day' from bench.answers a cross join generate_series(0, 7, 2) p where a.show % 20 = 0 and bench.uses(a.k, 'picks', 0.6);
insert into public.companion_arrivals (user_id, show_id, arrived_at) select user_id, show_id, at from bench.answers where not upcoming and bench.uses(k, 'here', 0.4) and bench.roll('here' || pair) < 0.1;
insert into public.companion_checklist_items (id, user_id, show_id, label, done, created_at) select md5('check' || pair)::uuid, user_id, show_id, 'Synthetic reminder', true, least(at, now()) - interval '1 day' from bench.answers where bench.uses(k, 'check', 0.4) and bench.roll('check' || pair) < 0.1;
insert into public.notification_preferences (user_id, category, in_app, push, updated_at) select m.id, c, true, false, now() - interval '100 days' from bench.members m cross join unnest(array['presale', 'bucket_list', 'reminders', 'achievements']) c where bench.uses(m.k, 'notify', 0.6);
insert into public.push_subscriptions (id, user_id, endpoint, p256dh, auth, endpoint_digest, created_at)
  select md5('push' || m.k || '-' || i)::uuid, m.id, 'https://push.example.test/' || m.k || '-' || i, repeat('A', 87), repeat('A', 22), repeat(md5('push' || m.k || '-' || i), 2), now() - i * interval '60 days' from bench.members m cross join generate_series(1, 2) i where bench.uses(m.k, 'push' || i, 0.6);
insert into public.notifications (id, user_id, category, kind, title, url, reason, dedup_key, visible_at, created_at, read_at)
  select md5('notice' || m.k || '-' || i)::uuid, m.id, 'reminders', 'show.reminder', 'Synthetic reminder', '/shows', 'You are going', 'n' || i, now() - i * interval '2 days', now() - i * interval '2 days', now() from bench.members m cross join generate_series(1, 60) i;
insert into private.calendar_feed_credentials (user_id, token_hash, created_at, last_fetched_at) select id, repeat(md5('feed' || k), 2), now() - interval '200 days', now() - bench.roll('fetched' || k) * interval '60 days' from bench.members where bench.uses(k, 'calendar', 0.5);
insert into public.explore_progress (user_id, guide_key, revision, explored_at) select m.id, 'guide-' || i, 1, now() - i * interval '5 days' from bench.members m cross join generate_series(1, 6) i where bench.uses(m.k, 'explore', 0.4);
insert into private.personal_exports (user_id, made_at) select id, array[now() - interval '50 days'] from bench.members where bench.uses(k, 'export', 0.2);
insert into private.correction_requests (id, requester, kind, show_id, record_label, topic, note, state, created_at)
  select md5('correction' || m.k)::uuid, m.id, 'show', s.id, 'Synthetic Night', 'details', 'Synthetic note', 'open', now() - interval '20 days' from bench.members m join bench.shows s on s.k = m.k where bench.uses(m.k, 'corrections', 0.3);
insert into public.journal_cards (id, user_id, show_id, facts, layout, notes, revision, last_save, created_at, updated_at)
  select md5('card' || pair)::uuid, user_id, show_id, '{"title":"Synthetic Night"}', jsonb_build_object('blocks', repeat(md5(pair), 60)), 'Synthetic words', 1, md5('save' || pair)::uuid, at + interval '2 days', now() from bench.answers where not upcoming and bench.uses(k, 'journal', 0.5) and bench.roll('journal' || pair) < 0.08;
-- The documents of Studio are checked in detail by the table; what is counted is the row, so those two checks are left out here.
alter table public.studio_creations drop constraint studio_creations_stub, drop constraint studio_creations_festival;
insert into public.studio_creations (id, user_id, kind, show_id, facts, document, revision, last_save, created_at, updated_at)
  select md5('stub' || pair)::uuid, user_id, 'stub', show_id, '{}', jsonb_build_object('stub', repeat(md5(pair), 20)), 1, md5('save' || pair)::uuid, at + interval '2 days', now() from bench.answers where not upcoming and bench.uses(k, 'stubs', 0.3) and bench.roll('stub' || pair) < 0.08;
insert into public.studio_creations (id, user_id, kind, document, revision, last_save, created_at, updated_at)
  select md5('dream' || m.k || '-' || i)::uuid, m.id, 'festival', jsonb_build_object('stages', repeat(md5('dream' || m.k), 80)), 1, md5('save' || m.k)::uuid, now() - i * interval '20 days', now() from bench.members m cross join generate_series(1, 5) i where bench.uses(m.k, 'dream', 0.15);

-- One row of choices for each member. Help me choose keeps every answer of a round, which makes it the largest value of the row (about 15 KB for 100 answers).
insert into public.member_preferences (user_id, hall_of_fame, showdown, passport_stamped, recap_posters, feature_visibility)
  select m.id,
    case when bench.uses(m.k, 'picks3', 0.4) then jsonb_build_object('concerts', jsonb_build_array(jsonb_build_object('show', md5('show1')::uuid), jsonb_build_object('show', md5('show2')::uuid)), 'artists', jsonb_build_array(jsonb_build_object('artist', md5('artist1')::uuid))) else '{}' end,
    case when bench.uses(m.k, 'showdown', 0.3) then jsonb_build_object('concerts', jsonb_build_object('r', 1, 'l', 10, 's', 7, 'p', 'all', 'a',
      (select jsonb_agg(jsonb_build_array('show:' || md5('a' || m.k || '-' || i)::uuid, 'show:' || md5('b' || m.k || '-' || i)::uuid, 'f')) from generate_series(1, 100) i))) else '{}' end,
    case when bench.uses(m.k, 'passport', 0.6) then array(select 'venue:' || md5('venue' || i)::uuid from generate_series(1, 20) i) end,
    case when bench.uses(m.k, 'posters', 0.2) then jsonb_build_object('2026', jsonb_build_object('order', jsonb_build_array(md5('show1')::uuid), 'left', '[]'::jsonb, 'all', false)) else '{}' end,
    case when bench.uses(m.k, 'hides', 0.2) then '{"merch":false,"goals":false}'::jsonb else '{}' end
  from bench.members m;

-- Every rule that takes something out of a figure has a case at every scale: a suspended member, one who is leaving, one who is locked for good,
-- one whose lock is over, a show in the recycling bin, a feature for selected members, and rows of the first version that nobody claimed.
insert into private.account_suspensions (user_id, id, suspended_at, reason) select id, md5('suspension' || k)::uuid, now(), 'Synthetic' from bench.members where k % 100 = 7;
insert into private.account_deletions (user_id, id, by_member, planned_at, due_at) select id, md5('deletion' || k)::uuid, true, now(), now() + interval '14 days' from bench.members where k % 100 = 8;
update auth.users u set banned_until = now() + interval '10 years' from bench.members m where m.id = u.id and m.k % 100 = 9;
update auth.users u set banned_until = now() - interval '1 day' from bench.members m where m.id = u.id and m.k % 100 = 6;
update public.shows s set recycled_at = now() from bench.shows b where b.id = s.id and b.k % 200 = 50 and not b.upcoming;
update private.feature_settings set audience = 'everyone' where feature in ('studio', 'journal', 'corrections', 'explore');
update private.feature_settings set audience = 'selected' where feature = 'dream_festivals';
insert into private.feature_access (feature, user_id) select 'dream_festivals', id from bench.members where k % 2 = 0;
insert into public.rsvps (id, show_id, name, status, updated_at) select md5('old' || k)::uuid, id, 'Old name', 'going', at from bench.shows where k % 40 = 1;

set session_replication_role = origin;
