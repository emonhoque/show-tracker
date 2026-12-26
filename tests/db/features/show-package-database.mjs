// V2.2.5 (DEC-946, DEC-951): an AI show package is saved in one step or not at all (run_show_package): shows with lineups, set times, doors and chosen
// presales, details of venues and artists, and additions to existing shows, never over a newer value. Synthetic data only.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `22520000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), BEN = id(1)
const STORE = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'
const digest = (n) => String(n).padStart(64, '0')

export async function showPackageChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, [[ADA, 'sp-0', 'Ada Admin'], [BEN, 'sp-1', 'Ben Member']].map(([user, mail, name]) => ({ id: user, email: `${mail}@example.test`, name })), [ADA])

  let next = 100
  const entry = (name, extra = {}) => ({ artist: null, name, position: 'Support', set_tag: null, b2b_group: null, ...extra })
  const begin = (operation, d, count, posters = []) => member(ADA, async () => (await one('select public.begin_show_import($1, $2, $3, $4) r', [operation, d, count, posters])).r)
  const run = async (batch, { operation = id(next++), user = ADA, d = digest(next++), started = false } = {}) => {
    const full = { venues: [], artists: [], groups: [], shows: [], updates: [], ...batch }
    if (!started) await begin(operation, d, full.shows.length + full.updates.length, [...full.shows, ...full.updates].flatMap((s) => s.poster ?? []))
    return member(user, async () => (await one('select public.run_show_package($1, $2, $3::jsonb) r', [operation, d, JSON.stringify(full)])).r)
  }
  const count = async (table, where = 'true', args = []) => (await one(`select count(*)::int c from ${table} where ${where}`, args)).c
  const refusal = async (attempt) => { const e = await failure(attempt); return e ? `${e.code}: ${e.message}` : 'saved' }
  const row = (table, key) => one(`select * from public.${table} where id = $1`, [key])
  const lineup = (show) => q('select id, slot, billed_name, billing, artist_id, set_tag, b2b_group from public.show_lineup where show_id = $1 order by slot', [show])
  const items = (show) => q(`select i.id, i.kind, i.label, i.stage, l.billed_name as artist, to_char(i.starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') starts, to_char(i.ends_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') ends
    from public.show_schedule_items i left join public.show_lineup l on l.id = i.entry_id where i.show_id = $1 order by i.starts_at`, [show])
  const newShow = (extra = {}, show = {}) => ({ import_id: `n${next++}`, date: '2028-06-12', zone: 'America/Chicago', venue: 'pier', group: null, poster: null, lineup: [], sets: [], schedule: [], presales: [], separate: [],
    show: { title: 'Fest Day 1', date_time: '2028-06-12T20:00:00Z', time_local: '15:00', venue: 'Pier Hall', city: 'Chicago', ticket_url: null, ticket_provider: null, google_photos_url: null, notes: null, ...show }, ...extra })
  const pier = { key: 'pier', set: { name: 'Pier Hall', city: 'Chicago', address: null, region: 'IL', country: 'US', time_zone: 'America/Chicago', aliases: ['The Pier'] } }

  let fest
  await step('a festival day with a new venue, artists, a group, two sets of one artist, a shared set, doors, a poster and a presale', async () => {
    const operation = id(next++), d = digest(next++), poster = 'a'.repeat(64)
    await begin(operation, d, 1, [poster])
    await member(ADA, () => q('select public.record_show_import_poster($1, $2, $3)', [operation, poster, `${STORE}/posters/import-${operation}-${poster.slice(0, 16)}.jpg`]))
    const answer = await run({
      venues: [pier], groups: [{ key: 'fest', set: { name: 'Pier Fest', type: 'festival', description: null } }],
      artists: [{ key: 'nova', set: { artist_name: 'Nova Lane', disambiguation: null, spotify_id: 'N'.repeat(22), image_url: 'https://i.scdn.co/image/x', apple_music_url: null, soundcloud_url: 'https://soundcloud.com/novalane' } },
        { key: 'low', set: { artist_name: 'Low Tide', disambiguation: 'Boston', spotify_id: null, apple_music_url: null, soundcloud_url: null } }],
      shows: [newShow({ group: 'fest', poster,
        lineup: [entry('Nova Lane', { artist: 'nova', position: 'Headliner' }), entry('Nova Lane', { artist: 'nova', set_tag: 'Late set', b2b_group: 1 }), entry('Low Tide', { artist: 'low', b2b_group: 1 }), entry('Unlinked Act', { position: 'Local' })],
        sets: [{ slot: 0, starts_at: '2028-06-13T02:30:00Z', ends_at: '2028-06-13T04:00:00Z', stage: 'Main' }, { slot: 1, starts_at: '2028-06-13T05:30:00Z', ends_at: null, stage: 'Tent' }],
        schedule: [{ kind: 'doors', label: 'Doors', starts_at: '2028-06-12T19:00:00Z', ends_at: null, stage: null }],
        presales: [{ type: 'artist', starts_at: '2028-02-03T16:00:00Z', time_zone: 'America/Chicago', provider: 'Dice', link: null, code: 'PIER28' }] })],
    }, { operation, d, started: true })
    const show = await row('shows', answer.shows[0].id)
    fest = show
    const venue = await row('venues', show.venue_id), bill = await lineup(show.id), rows = await items(show.id)
    const presale = await one('select * from public.presales where show_id = $1', [show.id])
    const deliveries = await count('public.presale_deliveries', 'presale_id = $1', [presale?.id])
    const event = await one(`select count(distinct event_id)::int events from private.audit_changes where entity_id = any ($1::uuid[])`, [[operation, show.id, venue.id]])
    const aliases = await count('public.venue_aliases', 'venue_id = $1', [venue.id])
    return (answer.counts.shows === 1 && answer.counts.venues === 1 && answer.counts.artists === 2 && answer.counts.groups === 1 && answer.counts.posters === 1 && answer.counts.presales === 1 && answer.counts.details === 0
      && venue.region === 'IL' && venue.time_zone === 'America/Chicago' && aliases === 1 && show.poster_url.includes(operation) && show.series_id !== null
      && bill.map((l) => `${l.billed_name}/${l.billing}/${l.set_tag}/${l.b2b_group}/${l.artist_id !== null}`).join() === 'Nova Lane/Headliner/null/null/true,Nova Lane/Support/Late set/1/true,Low Tide/Support/null/1/true,Unlinked Act/Local/null/null/false'
      && rows.map((r) => `${r.kind} ${r.label} ${r.artist} ${r.stage} ${r.starts} ${r.ends}`).join() === 'doors Doors null null 2028-06-12 19:00 null,set Nova Lane Nova Lane Main 2028-06-13 02:30 2028-06-13 04:00,set Nova Lane Nova Lane Tent 2028-06-13 05:30 null'
      && presale.provider === 'Dice' && presale.shareable_code === 'PIER28' && deliveries === 2 && event.events === 1) || [answer, bill, rows, presale, deliveries, event, aliases]
  })
  const existing = (extra = {}) => ({ key: 'pier', id: fest.venue_id, ...extra })

  await step('a second run of the same operation changes nothing; the same package under another number returns the first result', async () => {
    const operation = id(next++), d = digest(next++)
    const batch = { venues: [existing()], shows: [newShow({ date: '2028-07-01' }, { title: 'Once', date_time: '2028-07-01T20:00:00Z' })] }
    const first = await run(batch, { operation, d })
    const again = await run(batch, { operation, d, started: true })
    const other = await begin(id(next++), d, 1)
    return (other.status === 'completed' && other.result.shows[0].id === first.shows[0].id && again.replayed === true && again.shows[0].id === first.shows[0].id && await count('public.shows', "title = 'Once'") === 1) || [first, again]
  })
  await step('one refused part saves nothing: a set a week later, an unknown artist, a changed zone, a presale too soon, a bad timetable entry', async () => {
    const before = [await count('public.shows'), await count('public.venues'), await count('public.artists'), await count('public.presales')]
    const other = (extra, show) => ({ venues: [existing(), { key: 'new', set: { name: 'Left Over', city: 'Boston' } }], artists: [{ key: 'left', set: { artist_name: 'Left Over' } }], shows: [newShow({ date: '2028-08-01', ...extra }, { title: 'Refused', date_time: '2028-08-01T20:00:00Z', ...show })] })
    const answers = [
      await refusal(() => run(other({ lineup: [entry('A')], sets: [{ slot: 0, starts_at: '2028-08-09T20:00:00Z', ends_at: null, stage: null }] }))),
      await refusal(() => run(other({ lineup: [entry('A', { artist: 'nobody' })] }))),
      await refusal(() => run(other({ zone: 'America/New_York' }))),
      await refusal(() => run(other({ presales: [{ type: 'artist', starts_at: new Date(Date.now() + 5 * 60000).toISOString(), time_zone: 'America/Chicago', provider: 'Dice' }] }))),
      await refusal(() => run(other({ schedule: [{ kind: 'other', label: ' ', starts_at: '2028-08-01T20:00:00Z' }] }))),
      await refusal(() => run(other({ poster: 'b'.repeat(64) }))),
    ]
    const after = [await count('public.shows'), await count('public.venues'), await count('public.artists'), await count('public.presales')]
    return (answers.map((a) => a.slice(0, 5)).join() === '22023,22023,PT409,22023,22023,22023' && answers[3].endsWith('presale_too_soon') && String(before) === String(after)) || [answers, before, after]
  })
  await step('a show that is there already is refused, a possible one needs its own answer, and one in the recycling bin does not count', async () => {
    const same = () => ({ venues: [existing()], shows: [newShow()] })
    const possible = (separate = []) => ({ venues: [existing()], shows: [newShow({ separate }, { title: 'Another Night', time_local: '20:00', date_time: '2028-06-13T01:00:00Z' })] })
    const answers = [await refusal(() => run(same())), await refusal(() => run(possible())), await refusal(() => run(possible([fest.id])))]
    const twins = await refusal(() => run({ venues: [existing()], shows: [newShow({ import_id: 't1', date: '2028-09-01' }, { title: 'Twin', date_time: '2028-09-01T20:00:00Z' }), newShow({ import_id: 't2', date: '2028-09-01' }, { title: 'Twin', date_time: '2028-09-01T20:00:00Z' })] }))
    const pair = await refusal(() => run({ venues: [existing()], shows: [newShow({ import_id: 'p1', date: '2028-09-02' }, { title: 'Early', date_time: '2028-09-02T20:00:00Z' }), newShow({ import_id: 'p2', date: '2028-09-02', separate: ['pkg:p1'] }, { title: 'Late', time_local: '21:00', date_time: '2028-09-03T02:00:00Z' })] }))
    return (/already exists/.test(answers[0]) && /may duplicate/.test(answers[1]) && answers[2] === 'saved' && /already exists/.test(twins) && pair === 'saved') || [answers, twins, pair]
  })

  const update = async (show, extra = {}) => {
    const s = await row('shows', show), venue = await row('venues', s.venue_id)
    return { import_id: `u${next++}`, id: s.id, zone: venue.time_zone, revision: s.lineup_revision, expected: {}, set: {}, poster: null, lineup: [], sets: [], schedule: [], presales: [],
      match: { title: s.title, time_local: s.time_local, venue: s.venue, city: s.city, venue_id: s.venue_id, date_time: new Date(s.date_time).toISOString(), series_id: s.series_id }, ...extra }
  }
  await step('an existing show gains a ticket link, an artist with a set time, a set time for a saved artist and an entry, and keeps everything else', async () => {
    const before = await lineup(fest.id), times = await items(fest.id)
    const answer = await run({ artists: [{ key: 'echo', set: { artist_name: 'Echo Park Drive' } }], updates: [await update(fest.id, {
      set: { ticket_url: 'https://dice.fm/x', ticket_provider: 'dice' }, expected: { ticket_url: null, ticket_provider: null },
      lineup: [entry('Echo Park Drive', { artist: 'echo', set_tag: 'Live', b2b_group: 1 }), entry('Guest', { b2b_group: 1 })],
      sets: [{ added: 0, starts_at: '2028-06-12T21:00:00Z', ends_at: null, stage: null }, { entry_id: before[3].id, item_id: null, was: null, starts_at: '2028-06-12T20:00:00Z', ends_at: '2028-06-12T20:45:00Z', stage: 'Tent' }],
      schedule: [{ kind: 'other', label: 'Fireworks', starts_at: '2028-06-13T04:10:00Z', ends_at: null, stage: null }] })] })
    const after = await lineup(fest.id), show = await row('shows', fest.id), rows = await items(fest.id)
    return (answer.counts.updated === 1 && answer.counts.shows === 0 && JSON.stringify(after.slice(0, 4)) === JSON.stringify(before) && after.length === 6
      && after[4].set_tag === 'Live' && after[4].b2b_group === 2 && after[5].b2b_group === 2 && after[4].artist_id !== null && show.ticket_url === 'https://dice.fm/x' && show.title === 'Fest Day 1'
      && times.every((t) => rows.some((r) => r.id === t.id && r.starts === t.starts && r.stage === t.stage)) && rows.length === times.length + 3
      && rows.some((r) => r.artist === 'Echo Park Drive' && r.starts === '2028-06-12 21:00') && rows.some((r) => r.artist === 'Unlinked Act' && r.stage === 'Tent')) || [answer, before, after, rows]
  })
  await step('a set time is replaced only while it is the one that was seen', async () => {
    const [set] = (await items(fest.id)).filter((i) => i.artist === 'Unlinked Act'), place = (await lineup(fest.id))[3]
    const was = { starts_at: '2028-06-12T20:00:00Z', ends_at: '2028-06-12T20:45:00Z' }
    const change = async (extra) => run({ updates: [await update(fest.id, { sets: [{ entry_id: place.id, item_id: set.id, was, starts_at: '2028-06-12T20:10:00Z', ends_at: '2028-06-12T20:45:00Z', stage: 'Tent', ...extra }] })] })
    const stale = await refusal(() => change({ was: { ...was, starts_at: '2028-06-12T20:05:00Z' } }))
    const blind = await refusal(() => change({ item_id: null, was: null }))
    const saved = await refusal(() => change({}))
    const now = (await items(fest.id)).find((i) => i.id === set.id)
    return (stale.startsWith('PT409') && blind.startsWith('PT409') && saved === 'saved' && now.starts === '2028-06-12 20:10') || [stale, blind, saved, now]
  })
  await step('newer values, a changed lineup, an artist billed already, second doors, a repeated presale and a protected field are refused', async () => {
    const attempts = [
      { set: { ticket_url: 'https://dice.fm/y' }, expected: { ticket_url: null, ticket_provider: null } },
      { set: { ticket_url: 'https://dice.fm/y' }, expected: { ticket_url: 'https://dice.fm/x' } },
      { revision: 0, lineup: [entry('Late Guest')] },
      { lineup: [entry('unlinked act')] },
      { schedule: [{ kind: 'doors', label: 'Doors', starts_at: '2028-06-12T18:00:00Z' }] },
      { presales: [{ type: 'venue', starts_at: '2028-02-03T16:00:00Z', time_zone: 'America/Chicago', provider: 'dice' }] },
      { set: { title: 'Renamed' }, expected: { title: 'Fest Day 1' } },
    ]
    const answers = []
    for (const extra of attempts) answers.push((await refusal(async () => run({ updates: [await update(fest.id, extra)] }))).slice(0, 5))
    const moved = await update(fest.id, { set: { ticket_url: 'https://dice.fm/y' } }); moved.match.title = 'Older title'
    answers.push((await refusal(() => run({ updates: [moved] }))).slice(0, 5))
    return answers.join() === 'PT409,22023,PT409,PT409,PT409,PT409,22023,PT409' || answers
  })
  await step('a past show takes a photo link, but no artists, set times or entries', async () => {
    const past = (await member(ADA, () => one(`select * from public.save_show(null, $1, $2)`, [JSON.stringify({ title: 'Past', date_time: '2025-03-01T23:00:00Z', time_local: '17:00', venue: 'Pier Hall', city: 'Chicago', venue_id: fest.venue_id }), JSON.stringify([{ name: 'Old Act', position: 'Headliner' }])])))
    const saved = await refusal(async () => run({ updates: [await update(past.id, { set: { google_photos_url: 'https://photos.app.goo.gl/x' }, expected: { google_photos_url: null } })] }))
    const answers = [await refusal(async () => run({ updates: [await update(past.id, { lineup: [entry('New')] })] })), await refusal(async () => run({ updates: [await update(past.id, { schedule: [{ kind: 'doors', label: 'Doors', starts_at: '2025-03-01T22:00:00Z' }] })] }))]
    return (saved === 'saved' && (await row('shows', past.id)).google_photos_url === 'https://photos.app.goo.gl/x' && answers.every((a) => /has started/.test(a)) && (await lineup(past.id)).length === 1) || [saved, answers]
  })
  await step('details of a venue and an artist are added with the import, and refused when they changed since', async () => {
    const lane = await one("select id from public.artists where artist_name = 'Low Tide'")
    const batch = (expected) => ({ venues: [existing({ expected: { address: expected }, set: { address: '1 Lake Road' } })], artists: [{ key: 'low', id: lane.id, expected: { soundcloud_url: null }, set: { soundcloud_url: 'https://soundcloud.com/lowtide' } }],
      shows: [newShow({ date: '2028-10-01', lineup: [entry('Low Tide', { artist: 'low' })] }, { title: 'Details', date_time: '2028-10-01T20:00:00Z' })] })
    const stale = await refusal(() => run(batch('Elsewhere')))
    const kept = (await row('artists', lane.id)).soundcloud_url
    const answer = await run(batch(null))
    return (stale.startsWith('PT409') && kept === null && answer.counts.details === 2 && (await row('venues', fest.venue_id)).address === '1 Lake Road' && (await row('artists', lane.id)).soundcloud_url === 'https://soundcloud.com/lowtide') || [stale, kept, answer]
  })
  await step('members and visitors are refused', async () => {
    const operation = id(next++), d = digest(next++)
    const batch = { shows: [newShow({ date: '2028-11-01' }, { title: 'Members' })] }
    const answers = [await refusal(() => run(batch, { operation, d, user: BEN, started: true })), await refusal(() => as('anon', null, () => q('select public.run_show_package($1, $2, $3)', [operation, d, '{}']))),
      await refusal(() => member(BEN, () => q("select private.apply_directory_change('artists', null, null, '{\"artist_name\": \"x\"}')")))]
    return (answers.every((a) => a.startsWith('42501')) && await count('public.shows', "title = 'Members'") === 0) || answers
  })
}
