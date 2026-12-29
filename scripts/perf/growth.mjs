// What grows when ONE thing grows: more members, answers, shows, festival sets, artists, releases, badges, notifications or Journal cards.
//
//   node scripts/perf/growth.mjs [things=all] [member=ordinary] [reps=3]         needs the stack of README.md: started, seeded, built, running
//   node scripts/perf/growth.mjs answers,upcoming                                 only these two
//   PERF_GROWTH_SHOW=reads node scripts/perf/growth.mjs answers                   also what each page reads most
//
// Everything else stays as `seed` made it, so a page that grows shows which thing it grows with. Each step adds invented rows to the throwaway
// database, opens the pages concerned as the signed-in member, and the rows are taken away again at the end, also after Ctrl+C or an error.
// Rows are written without triggers (no audit log, no slugs history, no notifications), so the time of WRITING is not measured here.
// Bytes, calls and rounds carry over to a hosted database; milliseconds do not. No browser: `tags` counts the elements of the document, which
// is what a phone has to lay out first, and nothing more is said about drawing.
import { createServerClient } from '@supabase/ssr'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { APP, PROXY, bench, depth, dump, isMain, median, save } from './lib.mjs'
import { DIR, psql } from './stack.mjs'

const id = (kind, n) => `('${kind}0000000-0000-4000-8000-' || lpad((${n})::text, 12, '0'))::uuid`
const some = (text, of) => `(hashtext(${text}) & 2147483647) % ${of}`
const accounts = (from, to) => `
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select '00000000-0000-0000-0000-000000000000', ${id('a', 'g')}, 'authenticated', 'authenticated', 'growth' || g || '@example.test', now(), '{}', '{"profile_setup_complete": true}', now(), now() from generate_series(${from + 1}, ${to}) g;
  insert into public.profiles (id, display_name, username) select ${id('a', 'g')}, 'Growth Member ' || g, 'growth' || g from generate_series(${from + 1}, ${to}) g;`
const nights = (from, to, when) => `
  insert into public.shows (id, slug, title, date_time, time_local, venue, city, venue_id, show_artists)
    select ${id('b', 'g')}, 'growth-night-' || g, 'Growth night ' || g, date_trunc('hour', ${when}), '20:00', v.name, v.city, v.id, '[]'
      from generate_series(${from + 1}, ${to}) g join (select *, row_number() over (order by name) - 1 k from public.venues) v on v.k = g % 45;
  insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id)
    select ${id('b', 'g')}, p, a.artist_name, (array['Headliner','Support','Support'])[p + 1], a.id
      from generate_series(${from + 1}, ${to}) g, generate_series(0, 2) p join (select *, row_number() over (order by artist_name) - 1 k from public.artists where artist_name like 'Synthetic %') a on true where a.k = (g * 7 + p * 13) % 320;
  update public.shows s set show_artists = x.billing from (select show_id, jsonb_agg(jsonb_build_object('artist', billed_name, 'position', billing, 'artist_id', artist_id) order by slot) billing from public.show_lineup where show_id::text like 'b0000000%' group by show_id) x where x.show_id = s.id and s.show_artists = '[]';
  insert into public.rsvps (show_id, user_id, status) select ${id('b', 'g')}, p.id, 'going' from generate_series(${from + 1}, ${to}) g, public.profiles p left join private.bench_members m on m.id = p.id
     where case when m.id is null then ${some('g::text || p.username', 7)} = 0 else m.share >= 1 or ${some('g::text || m.name', 1000)} < m.share * 1000 end;`

/** A festival of three days that every member goes to. A lineup holds at most 200 names, so 600 sets is the most there can be. */
const festival = (start) => (from, to) => `
      insert into public.show_series (id, slug, name, type) values (${id('c', '1')}, 'growth-festival', 'Growth Festival', 'festival') on conflict do nothing;
      insert into public.shows (id, slug, title, date_time, time_local, venue, city, venue_id, series_id, show_artists) select ${id('c', 'd')}, 'growth-festival-day-' || d, 'Growth Festival Day ' || d, date_trunc('hour', now()) + ${start} + d * interval '1 day', '12:00', v.name, v.city, v.id, ${id('c', '1')}, '[]' from generate_series(1, 3) d, (select * from public.venues order by name limit 1) v on conflict do nothing;
      insert into public.rsvps (show_id, user_id, status) select ${id('c', 'd')}, p.id, 'going' from generate_series(1, 3) d, public.profiles p on conflict do nothing;
      insert into public.show_lineup (show_id, slot, billed_name, billing) select ${id('c', '1 + g % 3')}, (g - 1) / 3, 'Growth Artist ' || g, 'Support' from generate_series(${from + 1}, ${to}) g;
      insert into public.show_schedule_items (show_id, kind, label, stage, starts_at, ends_at) select s.id, 'set', 'Growth Artist ' || g, 'Stage ' || (g - 1) / 36, s.date_time + (g % 12) * interval '1 hour', s.date_time + (g % 12) * interval '1 hour' + interval '50 minutes' from generate_series(${from + 1}, ${to}) g join public.shows s on s.id = ${id('c', '1 + g % 3')};
      update public.shows s set show_artists = x.billing from (select show_id, jsonb_agg(jsonb_build_object('artist', billed_name, 'position', billing) order by slot) billing from public.show_lineup where show_id::text like 'c0000000%' group by show_id) x where x.show_id = s.id;`

/** `steps` are totals; `fill` adds the rows between two of them. `open` are the pages that could notice. */
const THINGS = {
  members: { unit: 'accounts that never answer', steps: [0, 200, 1000, 3000], fill: accounts, open: ['/', '/shows', '/shows/:show', '/shows/history', '/api/recap?year=all', '/api/offline/snapshot', '/api/search?q=growth'] },
  answers: { unit: 'accounts that answer every tenth show', steps: [0, 200, 400, 1000, 3000],
    fill: (from, to) => accounts(from, to) + `insert into public.rsvps (show_id, user_id, status) select s.id, ${id('a', 'g')}, (array['going','going','going','maybe','not_going'])[1 + ${some("g::text || s.title", 5)}] from generate_series(${from + 1}, ${to}) g, public.shows s where ${some('s.title || g', 10)} = 0;`,
    open: ['/', '/shows', '/api/shows/upcoming', '/shows/:show', '/shows/history', '/api/my-shows?year=all', '/api/recap?year=all', '/api/costs/shows?year=all&include=summary', '/profile/badges', '/api/offline/snapshot'] },
  upcoming: { unit: 'coming shows', steps: [0, 60, 160, 460], fill: (from, to) => nights(from, to, `now() + interval '3 days' + g * interval '300 days' / ${to}`), open: ['/', '/shows', '/api/shows/upcoming', '/shows/history', '/notifications', '/api/offline/snapshot'] },
  past: { unit: 'past shows', steps: [0, 700, 1700, 4700], fill: (from, to) => nights(from, to, `now() - interval '3 days' - g * interval '3000 days' / ${to}`), open: ['/', '/shows', '/api/shows/past', '/api/shows/past?search=night+7', '/api/shows/past?search=zzzz', '/api/shows/past?rsvp=going', '/api/shows/past?rsvp=none', '/shows/history', '/api/my-shows?year=all', '/profile/recap', '/api/recap?year=all', '/profile/badges', '/profile/passport', '/api/costs/summary?year=all'] },
  history: { unit: 'past shows, all of them attended by the member', steps: [0, 700, 1700, 4700], fill: (from, to) => nights(from, to, `now() - interval '3 days' - g * interval '3000 days' / ${to}`), open: ['/', '/profile', '/shows/history', '/api/my-shows?year=all', '/profile/recap', '/api/recap?year=all', '/profile/badges', '/api/badges', '/api/goals', '/profile/passport', '/api/costs/summary?year=all', '/api/offline/snapshot'], member: 'extreme' },
  sets: { unit: 'sets at one festival of three days, in three weeks', steps: [0, 60, 180, 360, 600], fill: festival("interval '20 days'"),
    open: ['/', '/shows', '/profile', '/notifications', '/api/companion', '/shows/growth-festival-day-1', '/series/growth-festival', '/series/growth-festival/festival', '/api/offline/snapshot'] },
  week: { unit: 'sets at one festival of three days, this week', steps: [0, 60, 180, 360, 600], fill: festival("interval '1 day'"), open: ['/', '/shows', '/notifications', '/api/companion', '/profile/settings'] },
  artists: { unit: 'artists in the catalogue', steps: [0, 2000, 10000, 30000], fill: (from, to) => `insert into public.artists (id, slug, artist_name, is_active) select ${id('d', 'g')}, 'growth-artist-' || g, 'Growth Artist ' || g, false from generate_series(${from + 1}, ${to}) g;`,
    open: ['/music', '/api/search?q=growth', '/api/search?q=cinder', '/api/artists/identities?q=growth', '/api/artists/directory', '/profile/settings/admin/artists'], member: 'large' },
  releases: { unit: 'releases', steps: [0, 3000, 13000], fill: (from, to) => `insert into public.releases (artist_id, spotify_id, name, release_type, release_date) select a.id, 'growthrelease' || lpad(g::text, 9, '0'), 'Growth Release ' || g, 'single', current_date - (g % 180) from generate_series(${from + 1}, ${to}) g join (select id, row_number() over (order by artist_name) - 1 k from public.artists where artist_name like 'Synthetic %') a on a.k = g % 320;`,
    open: ['/', '/music', '/api/releases'] },
  badges: { unit: 'badges of the member', steps: [0, 60, 200, 600], fill: (from, to, member) => `insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) select '${member}', k.badge_key, 1000 + g, now() - g * interval '1 day', k.metadata from generate_series(${from + 1}, ${to}) g join (select badge_key, metadata, row_number() over (order by badge_key) - 1 k, count(*) over () n from (select distinct on (badge_key) badge_key, metadata from public.user_badges where scope_year is null or scope_year > 2000 order by badge_key) b) k on k.k = g % k.n;`,
    open: ['/', '/profile', '/profile/badges', '/api/badges', '/profile/recap'] },
  notifications: { unit: 'notifications of the member', steps: [0, 1000, 5000, 20000], fill: (from, to, member) => `insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key, visible_at, created_at) select '${member}', 'show_reminders', 'show.reminder', 'Growth reminder ' || g, 'Synthetic Hall', '/shows', 'You asked for a reminder.', 'growth:' || g, now() - g * interval '1 minute', now() from generate_series(${from + 1}, ${to}) g;`,
    open: ['/', '/notifications', '/api/notifications'] },
  journal: { unit: 'Journal cards of the member', steps: [0, 50, 200, 600], before: "insert into private.feature_settings (feature, enabled) values ('journal', true) on conflict (feature) do update set enabled = true;", after: "update private.feature_settings set enabled = false where feature = 'journal';",
    fill: (from, to, member) => `insert into public.journal_cards (id, user_id, show_id, facts, layout, last_save) select ${id('e', 'g')}, '${member}', null, jsonb_build_object('showName', 'Growth night ' || g, 'day', to_char(now() - g * interval '3 days', 'YYYY-MM-DD'), 'venue', 'Synthetic Hall', 'city', 'Boston', 'code', 'BOS', 'artists', jsonb_build_array('Synthetic Echo ' || g, 'Synthetic Cinder'), 'stamp', 1),
      jsonb_build_object('format', 1, 'pieces', (select jsonb_agg(jsonb_build_object('id', 'p' || n, 'kind', 'text', 'x', 500, 'y', 600, 'w', 300, 'h', 80, 'rot', 0, 'note', repeat('Synthetic words. ', 12))) from generate_series(1, 30) n)), gen_random_uuid() from generate_series(${from + 1}, ${to}) g;`,
    open: ['/', '/profile', '/profile/journal', '/api/journal'] },
}

/** Opening a page gives the member the badges the added shows earn, with a notification for each: what was there before is kept aside and put back. */
const KEEP = `do $$ begin if to_regclass('private.growth_badges') is null then create table private.growth_badges as table public.user_badges; create table private.growth_notes as select id from public.notifications; end if; end $$;`
const PUT_BACK = `do $$ begin if to_regclass('private.growth_badges') is not null then
    delete from public.user_badges; insert into public.user_badges select * from private.growth_badges; delete from public.notifications where kind = 'achievement.unlocked' and id not in (select id from private.growth_notes);
    drop table private.growth_badges, private.growth_notes; end if; end $$;`

/** Takes every row of this file away again, whatever was written before an error. */
const CLEAN = `set session_replication_role = replica;
  delete from public.rsvps where user_id::text like 'a0000000%' or show_id::text like 'b0000000%' or show_id::text like 'c0000000%';
  delete from public.show_lineup where show_id::text like 'b0000000%' or show_id::text like 'c0000000%';
  delete from public.show_schedule_items where show_id::text like 'c0000000%'; delete from public.shows where id::text like 'b0000000%' or id::text like 'c0000000%'; delete from public.show_series where id::text like 'c0000000%';
  delete from public.profiles where id::text like 'a0000000%'; delete from auth.users where id::text like 'a0000000%'; delete from public.artists where id::text like 'd0000000%'; delete from public.releases where spotify_id like 'growthrelease%';
  delete from public.user_badges where scope_year between 1001 and 2000; delete from public.notifications where dedup_key like 'growth:%'; delete from public.journal_cards where id::text like 'e0000000%';
  ${THINGS.journal.after}
  ${PUT_BACK}`

/** What one more of the thing adds to a page, over the last step: where it is flat, a limit holds. */
export const each = (steps, values) => (steps.length < 2 ? 0 : (values.at(-1) - values.at(-2)) / (steps.at(-1) - steps.at(-2)))

const agent = new http.Agent({ keepAlive: true })
/** The bench member signed in without a browser, and the requests of the session as a phone would send them. */
async function signIn(member) {
  const jar = new Map()
  const key = /^export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='(.*)'$/m.exec(fs.readFileSync(path.join(DIR, 'app.env'), 'utf8'))[1]
  const client = createServerClient(PROXY, key, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))) } })
  const { error } = await client.auth.signInWithPassword({ email: `${member}@example.test`, password: bench.password })
  if (error) throw new Error(`Sign-in of ${member}: ${error.message}`)
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
  return (address) => new Promise((resolve, reject) => {
    const started = performance.now()
    http.get(APP + address, { agent, headers: { cookie, 'accept-encoding': 'br, gzip', 'user-agent': 'show-tracker-perf Mobile' } }, (answer) => {
      const parts = []
      answer.on('data', (part) => parts.push(part)).on('error', reject).on('end', () => {
        const wire = Buffer.concat(parts), kind = answer.headers['content-encoding']
        const body = kind === 'br' ? zlib.brotliDecompressSync(wire) : kind === 'gzip' ? zlib.gunzipSync(wire) : wire
        resolve({ status: answer.statusCode, ms: performance.now() - started, sent: wire.length / 1024, kb: body.length / 1024, tags: address.startsWith('/api/') ? 0 : (body.toString('utf8').match(/<[a-z]/g) ?? []).length })
      })
    }).on('error', reject)
  })
}

async function measure(open, member, address, reps) {
  const runs = []
  for (let i = 0; i <= reps; i++) {
    await dump(member)
    const answer = await open(address)
    const rows = await dump(member)
    runs.push({ ...answer, calls: rows.length, rounds: depth(rows), db: Math.max(0, ...rows.map((row) => row.db)), read: rows.reduce((sum, row) => sum + row.bytes, 0) / 1024, failed: rows.filter((row) => row.status >= 400).length, most: rows.sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((row) => `${row.kind} ${Math.round(row.bytes / 1024)} KB ${row.query.slice(0, 90)}`) })
  }
  const kept = runs.slice(1) // the first one warms the page up
  return { ...Object.fromEntries(['status', 'ms', 'sent', 'kb', 'tags', 'calls', 'rounds', 'db', 'read', 'failed'].map((key) => [key, median(kept.map((run) => run[key]))])), most: kept.at(-1).most }
}

async function main([things = 'all', chosen = 'ordinary', reps = '3']) {
  const names = things === 'all' ? Object.keys(THINGS) : things.split(',')
  for (const name of names) if (!THINGS[name]) throw new Error(`Unknown: ${name}. One of ${Object.keys(THINGS).join(', ')}`)
  process.on('SIGINT', () => { psql(CLEAN); process.exit(1) })
  psql(CLEAN)
  const out = {}
  try {
    for (const name of names) {
      const { unit, steps, fill, open: pages, before = '', member = chosen } = THINGS[name]
      const open = await signIn(member)
      psql(KEEP + before)
      console.log(`\n${name}: ${unit}, seen by ${member}`)
      const table = Object.fromEntries(pages.map((page) => [page, []]))
      for (const [i, total] of steps.entries()) {
        if (total) psql(`set session_replication_role = replica; begin; ${fill(steps[i - 1], total, bench.users[member])} commit; analyze;`)
        for (const page of pages) table[page].push(await measure(open, member, page.replace(':show', bench.show.slug), Number(reps)))
      }
      psql(CLEAN)
      const line = (key, values, digits = 0) => `    ${key.padEnd(10)}${values.map((value) => value.toFixed(digits).padStart(9)).join('')}`
      console.log(`    ${'+'.padEnd(10)}${steps.map((step) => String(step).padStart(9)).join('')}`)
      for (const [page, runs] of Object.entries(table)) {
        // A festival that is not there yet answers 404: the step before the first one says nothing about it.
        console.log(`  ${page}${runs.some((run) => run.status !== 200) ? `   status ${runs.map((run) => run.status).join(' ')}` : ''}${runs.some((run) => run.failed) ? '   DATABASE CALLS FAILED' : ''}   one more: ${(each(steps, runs.map((run) => run.sent)) * 1024).toFixed(0)} bytes sent, ${(each(steps, runs.map((run) => run.read)) * 1024).toFixed(0)} read`)
        console.log(line('sent KB', runs.map((run) => run.sent), 1)); console.log(line('whole KB', runs.map((run) => run.kb))); console.log(line('read KB', runs.map((run) => run.read)))
        console.log(line('ms', runs.map((run) => run.ms))); console.log(line('calls', runs.map((run) => run.calls))); console.log(line('rounds', runs.map((run) => run.rounds)))
        if (!page.startsWith('/api/')) console.log(line('tags', runs.map((run) => run.tags)))
        if (process.env.PERF_GROWTH_SHOW === 'reads') for (const most of runs.at(-1).most) console.log(`      ${most}`)
      }
      out[name] = { unit, steps, member, table }
    }
  } finally { psql(CLEAN + ' analyze;') }
  save(`growth-${names.join('-')}`, { out })
}
if (isMain(import.meta.url)) await main(process.argv.slice(2))
