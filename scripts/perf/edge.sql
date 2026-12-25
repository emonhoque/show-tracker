-- The rare cases a performance change is most likely to get wrong, added to a seeded bench (scripts/perf/stack.mjs edge): partial, full,
-- empty and outdated attendance selections, back-to-back and specialty sets, name-only answers (claimed, approved, unknown and duplicated),
-- shows in the recycling bin, earlier bucket list listings, listener figures and secret badges. Few rows, so the timings stay comparable.
-- For scripts/perf/same.mjs: two builds must answer the same about these too. Synthetic only.
\set ON_ERROR_STOP on
set session_replication_role = replica;

create temporary table past as
  select s.id, s.date_time, row_number() over (order by s.date_time, s.id) as g from public.shows s where s.date_time < now() - interval '2 days' and s.recycled_at is null;

-- Joint sets on the first two entries of every 9th show, a specialty label on every 11th, an artist billed twice on every 23rd.
update public.show_lineup l set b2b_group = 1 from past where past.id = l.show_id and past.g % 9 = 0 and l.slot <= 1;
update public.show_lineup l set set_tag = 'Sunrise set' from past where past.id = l.show_id and past.g % 11 = 0 and l.slot = 0;
insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id, added_revision)
  select l.show_id, 9, l.billed_name, 'Local', l.artist_id, 2 from public.show_lineup l join past on past.id = l.show_id where past.g % 23 = 0 and l.slot = 0;

-- Every 7th Going answer of a member with an account has a selection: one entry, every entry, or none, in turn.
create temporary table chosen as
  select r.user_id, r.show_id, row_number() over (partition by r.user_id order by past.g) as k from public.rsvps r join past on past.id = r.show_id
  where r.user_id is not null and r.status = 'going' and past.g % 7 = 0;
insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) select user_id, show_id, 1 from chosen on conflict do nothing;
insert into public.show_attendance_entries (user_id, show_id, entry_id)
  select c.user_id, c.show_id, l.id from chosen c join public.show_lineup l on l.show_id = c.show_id where (c.k % 3 = 0 and l.slot = c.k % 2) or c.k % 3 = 1 on conflict do nothing;

-- Four V1 names: claimed by the ordinary member, approved for the large one, unclaimed, and one that is only a name.
insert into public.legacy_identities (legacy_name, user_id, claimed_at)
  select 'bench old ordinary', m.id, now() from private.bench_members m where m.name = 'ordinary' union all select 'bench old large', null, null union all select 'bench old nobody', null, null;
with invited as (insert into public.invitations (email, token_hash, created_at, token_issued_at, expires_at, used_at, used_by)
  select 'bench-old-large@example.test', repeat('ab', 32), now(), now(), now() + interval '7 days', now(), m.id from private.bench_members m where m.name = 'large' returning id)
insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) select invited.id, l.id from invited, public.legacy_identities l where l.legacy_name = 'bench old large';
insert into public.rsvps (show_id, name, status)
  select past.id, n.name, case when past.g % 10 = 0 then 'maybe' else 'going' end
  from past cross join (values ('bench old ordinary', 13), ('bench old large', 17), ('bench old nobody', 19), ('bench unknown', 29)) n(name, every) where past.g % n.every = 0;

-- Three shows in the bin, answers and all.
update public.shows s set recycled_at = now() from past where past.id = s.id and past.g in (150, 151, 400);

insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at)
  select b.user_id, b.artist_id, now() - interval '5 years', now() - interval '1 year' from (select user_id, artist_id, row_number() over (partition by user_id order by artist_id) as k from public.artist_bucket_list) b where b.k <= 3;
insert into public.artist_popularity (artist_id, year, provider, spotify_id, spotify_listeners)
  select a.id, y, 'songstats', a.spotify_id, 1000 * (1 + (row_number() over (order by a.artist_name, y))) from public.artists a cross join generate_series(extract(year from now())::int - 1, extract(year from now())::int) y
  where a.spotify_id is not null and length(a.spotify_id) = 22 on conflict do nothing;
insert into public.secret_badge_definitions (key, spotify_id, name, description, scope, archived_at)
  select 'secret_bench_' || k, spotify_id, 'Bench secret ' || k, 'Synthetic', case when k % 2 = 0 then 'year' else 'lifetime' end, case when k = 4 then now() end
  from (select spotify_id, row_number() over (order by artist_name) as k from public.artists where spotify_id is not null) a where k <= 5;
-- The kinds of goal the seed has none of, for two members.
insert into public.member_goals (user_id, kind, target, artist_id, period_kind)
  select m.id, k.kind, k.target, case when k.kind = 'artist' then (select b.artist_id from public.artist_bucket_list b where b.user_id = m.id order by b.artist_id limit 1) end, 'lifetime'
  from private.bench_members m cross join (values ('artist', 5), ('bucket_list', 8), ('new_venues', 30), ('cities', 12), ('festivals', 3)) k(kind, target) where m.name in ('small', 'large');
-- Event companions: day-of information (one taken out of the tab), who plans which set, arrivals, checklists, an entry that is not a set, and
-- the festival's reference entries; and merchandise with and without a show.
insert into public.show_companion (show_id, details, hidden)
  select i.show_id, 'Synthetic gate information', row_number() over (order by i.show_id) % 3 = 0 from (select distinct show_id from public.show_schedule_items) i on conflict do nothing;
insert into public.show_schedule_items (show_id, kind, label, starts_at) select s.show_id, 'doors', 'Doors', min(s.starts_at) - interval '1 hour' from public.show_schedule_items s group by s.show_id;
insert into public.companion_set_picks (user_id, item_id, created_at)
  select m.id, i.id, now() - (row_number() over (order by i.id, m.id)) * interval '1 minute' from public.show_schedule_items i join private.bench_members m on (hashtext(i.id::text || m.name) % 3) = 0 on conflict do nothing;
insert into public.companion_arrivals (user_id, show_id) select m.id, c.show_id from private.bench_members m cross join public.show_companion c where m.name <> 'small' on conflict do nothing;
insert into public.companion_checklist_items (user_id, show_id, builtin, label, done)
  select m.id, c.show_id, k.builtin, k.label, k.builtin is not null from private.bench_members m cross join public.show_companion c cross join (values ('transport', null), (null, 'Synthetic item')) k(builtin, label) on conflict do nothing;
insert into public.merch_items (user_id, artist_name, artist_id, show_id, name, quantity, purchase_date, is_signed)
  select m.id, a.artist_name, a.id, case when a.k % 2 = 0 then (select r.show_id from public.rsvps r join public.shows s on s.id = r.show_id where r.user_id = m.id and s.date_time < now() order by s.date_time desc, s.id offset a.k limit 1) end,
    'Synthetic shirt ' || a.k, 1 + a.k % 3, case when a.k % 3 = 0 then current_date - (a.k * 100)::int end, a.k % 4 = 0
  from private.bench_members m cross join (select id, artist_name, row_number() over (order by artist_name) as k from public.artists limit 9) a;
set session_replication_role = origin;
