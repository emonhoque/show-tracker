// V2.2.5 (DEC-951): a directory file is saved in one step or not at all (run_data_import), never over a newer value, and the history lists
// imports and exports for administrators. Synthetic data only.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `22510000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), EVE = id(0xae), BEN = id(1)
const SPOTIFY = (n) => String(n).padStart(22, 'S')

export async function dataTransferChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, [[ADA, 'dt-0', 'Ada Admin'], [EVE, 'dt-1', 'Eve Admin'], [BEN, 'dt-2', 'Ben Member']].map(([user, mail, name]) => ({ id: user, email: `${mail}@example.test`, name })), [ADA, EVE])

  let next = 100
  const run = (kind, changes, { user = ADA, operation = id(next++), format = 'csv', rows = changes?.length || 1 } = {}) => member(user, async () =>
    (await one('select public.run_data_import($1, $2, $3, $4, $5, $6::jsonb) r', [operation, kind, format, `${kind}.${format}`, rows, JSON.stringify(changes)])).r)
  const artist = async (name, extra = {}) => (await one(`insert into public.artists (artist_name, disambiguation, spotify_id, spotify_url, soundcloud_url, is_active) values ($1, $2, $3, 'https://open.spotify.com/artist/' || $3, $4, $5) returning id`,
    [name, extra.note ?? null, extra.spotify ?? null, extra.soundcloud ?? null, extra.active ?? false])).id
  const row = (table, key) => one(`select * from public.${table} where id = $1`, [key])
  const codes = async (list) => { const out = []; for (const attempt of list) out.push((await failure(attempt))?.code ?? 'saved'); return out.join() }

  const lane = await artist('Nova Lane'), tide = await artist('Low Tide', { note: 'Boston', spotify: SPOTIFY(1), soundcloud: 'https://soundcloud.com/lowtide' })
  await step('an artist file fills links and a note, creates an artist, keeps ids, and the audit log shows one event', async () => {
    const operation = id(next++)
    const answer = await run('artists', [
      { id: lane, expected: { disambiguation: null, soundcloud_url: null, apple_music_url: null, spotify_id: null },
        set: { disambiguation: 'Chicago', soundcloud_url: 'https://soundcloud.com/novalane', apple_music_url: 'https://music.apple.com/us/artist/nova-lane/123456', spotify_id: SPOTIFY(2), image_url: 'https://i.scdn.co/image/abc' } },
      { id: null, set: { artist_name: 'Echo Park Drive', soundcloud_url: 'https://soundcloud.com/echoparkdrive' } },
    ], { operation })
    const [saved, made] = [await row('artists', lane), await row('artists', answer.ids[1])]
    const event = await one(`select count(distinct event_id)::int events, count(*)::int changes from private.audit_changes where event_id = (select event_id from private.audit_changes where entity_type = 'data_import' and entity_id = $1)`, [operation])
    return (answer.changed === 1 && answer.created === 1 && answer.ids[0] === lane && saved.disambiguation === 'Chicago' && saved.apple_music_artist_id === '123456'
      && saved.spotify_url === `https://open.spotify.com/artist/${SPOTIFY(2)}` && saved.image_url === 'https://i.scdn.co/image/abc' && saved.artist_name === 'Nova Lane'
      && made.artist_name === 'Echo Park Drive' && made.spotify_url === null && made.is_active === false && event.events === 1 && event.changes === 3) || [answer, saved, made, event]
  })
  await step('one value changed since the review refuses the whole file', async () => {
    const before = [await row('artists', lane), await row('artists', tide)]
    const code = await codes([() => run('artists', [
      { id: lane, expected: { disambiguation: 'Chicago' }, set: { disambiguation: 'Illinois' } },
      { id: tide, expected: { soundcloud_url: null }, set: { soundcloud_url: 'https://soundcloud.com/another' } }])])
    return (code === 'PT409' && JSON.stringify(before) === JSON.stringify([await row('artists', lane), await row('artists', tide)])) || code
  })
  await step('a link of another artist, an unknown field, a missing seen value, an empty name, a lost record and a record twice are refused', async () => {
    const list = await codes([
      () => run('artists', [{ id: lane, expected: { soundcloud_url: 'https://soundcloud.com/novalane' }, set: { soundcloud_url: 'https://soundcloud.com/lowtide' } }]),
      () => run('artists', [{ id: null, set: { artist_name: 'Copy', spotify_id: SPOTIFY(1) } }]),
      () => run('artists', [{ id: lane, expected: { is_active: false }, set: { is_active: true } }]),
      () => run('artists', [{ id: lane, set: { disambiguation: 'x' } }]),
      () => run('artists', [{ id: lane, expected: { artist_name: 'Nova Lane' }, set: { artist_name: null } }]),
      () => run('artists', [{ id: lane, expected: { artist_name: 'Nova Lane' }, set: { artist_name: '  ' } }]),
      () => run('artists', [{ id: id(0x999), expected: { artist_name: 'x' }, set: { artist_name: 'y' } }]),
      () => run('artists', [{ id: lane, expected: { disambiguation: 'Chicago' }, set: { disambiguation: 'a' } }, { id: lane, expected: { disambiguation: 'Chicago' }, set: { disambiguation: 'b' } }]),
      () => run('artists', []),
    ])
    return list === 'PT409,PT409,22023,22023,22023,22023,PT409,22023,22023' || list
  })
  await step('clearing works field by field; the Spotify profile of a tracked artist stays', async () => {
    const tracked = await artist('Tracked', { spotify: SPOTIFY(3), active: true })
    await run('artists', [{ id: tide, expected: { soundcloud_url: 'https://soundcloud.com/lowtide', disambiguation: 'Boston' }, set: { soundcloud_url: null, disambiguation: null } }])
    const saved = await row('artists', tide)
    const code = await codes([() => run('artists', [{ id: tracked, expected: { spotify_id: SPOTIFY(3) }, set: { spotify_id: null } }])])
    return (saved.soundcloud_url === null && saved.disambiguation === null && saved.spotify_id === SPOTIFY(1) && code === '22023') || [saved, code]
  })
  await step('repeating a request saves nothing twice, and the same number cannot carry another file', async () => {
    const operation = id(next++)
    const change = [{ id: null, set: { artist_name: 'Only Once' } }]
    const first = await run('artists', change, { operation })
    const again = await run('artists', change, { operation })
    const code = await codes([() => run('artists', [{ id: null, set: { artist_name: 'Another' } }], { operation }), () => run('artists', change, { operation, user: EVE })])
    const made = (await one(`select count(*)::int c from public.artists where artist_name in ('Only Once', 'Another')`)).c
    return (made === 1 && again.replayed === true && again.ids[0] === first.ids[0] && code === 'PT409,PT409') || [made, again, code]
  })

  let hall
  await step('other names count as the same in any order, and 1000 changes are saved in one go', async () => {
    const venue = (await one(`insert into public.venues (name, city) values ('Order Hall', 'Boston') returning id`)).id
    for (const name of ['Alpha Room', 'Beta Room']) await q(`insert into public.venue_aliases (venue_id, alias, alias_key) values ($1, $2, private.venue_key($2))`, [venue, name])
    const answer = await run('venues', [{ id: venue, expected: { aliases: ['Beta Room', 'Alpha Room'] }, set: { aliases: ['Gamma Room', 'Beta Room', 'Alpha Room'] } }])
    const names = (await one('select count(*)::int c from public.venue_aliases where venue_id = $1', [venue])).c
    const rows = await q(`insert into public.artists (artist_name, is_active) select 'Many ' || n, false from generate_series(1, 1000) n returning id`)
    const many = await run('artists', rows.map(({ id: key }) => ({ id: key, expected: { disambiguation: null }, set: { disambiguation: 'Note' } })))
    const saved = (await one(`select count(*)::int c from public.artists where artist_name like 'Many %' and disambiguation = 'Note'`)).c
    await q(`delete from public.artists where artist_name like 'Many %'`)
    return (answer.changed === 1 && names === 3 && many.changed === 1000 && saved === 1000) || [answer, names, many.changed, saved]
  })
  await step('a venue file sets place, zone and other names; a second venue of that name is refused; old shows keep their text', async () => {
    hall = (await one(`insert into public.venues (name, city) values ('Lakeside', 'Chicago') returning id`)).id
    await q(`insert into public.venue_aliases (venue_id, alias, alias_key) values ($1, 'Old Lakeside', private.venue_key('Old Lakeside'))`, [hall])
    const show = (await one(`insert into public.shows (title, date_time, time_local, venue, city, venue_id) values ('Old Night', now() - interval '90 days', '20:00', 'Lakeside', 'Chicago', $1) returning *`, [hall]))
    // The clock of a venue with shows moves only with their start times (MIG-127); a venue without shows takes a zone from a file.
    const zoneOf = (key) => run('venues', [{ id: key, expected: { time_zone: null }, set: { time_zone: 'America/Chicago' } }])
    const refused = (await failure(() => zoneOf(hall)))?.code
    const empty = (await one(`insert into public.venues (name, city) values ('Empty Hall', 'Chicago') returning id`)).id
    await zoneOf(empty)
    await run('venues', [{ id: hall, expected: { name: 'Lakeside', region: null, country: null, aliases: ['Old Lakeside'] },
      set: { name: 'Lakeside Ballroom', region: 'IL', country: 'US', aliases: ['Old Lakeside', 'The Lake'] } }])
    const saved = await row('venues', hall)
    const names = (await q('select alias from public.venue_aliases where venue_id = $1 order by alias', [hall])).map((r) => r.alias).join()
    const after = await row('shows', show.id)
    const code = await codes([
      () => run('venues', [{ id: null, set: { name: 'lakeside  ballroom', city: 'chicago' } }]),
      () => run('venues', [{ id: hall, expected: { country: 'US' }, set: { country: null } }]),
      () => run('venues', [{ id: empty, expected: { time_zone: 'America/Chicago' }, set: { time_zone: 'Mars/Olympus' } }]),
      () => run('venues', [{ id: null, set: { name: 'The Lake', city: 'Chicago', aliases: ['Old Lakeside'] } }]),
      () => run('venues', [{ id: hall, expected: { aliases: ['Old Lakeside'] }, set: { aliases: [] } }])])
    return (saved.name === 'Lakeside Ballroom' && saved.region === 'IL' && saved.time_zone === null && refused === 'PT409' && (await row('venues', empty)).time_zone === 'America/Chicago' && names === 'Old Lakeside,The Lake'
      && after.venue === 'Lakeside' && String(after.date_time) === String(show.date_time) && code === 'PT409,22023,22023,PT409,PT409') || [saved, names, after, code, refused]
  })
  await step('groups and release links are changed the same way, and a release is never created', async () => {
    const tour = (await one(`insert into public.show_series (name, type) values ('Signal Tour', 'tour') returning id`)).id
    const release = (await one(`insert into public.releases (artist_id, spotify_id, name, release_type, release_date) values ($1, 'relSpotifyIdForTransfers', 'First Light', 'album', '2026-05-01') returning id`, [lane])).id
    await run('groups', [{ id: tour, expected: { description: null }, set: { description: 'Two nights' } }, { id: null, set: { name: 'Lake Fest', type: 'festival' } }])
    const link = 'https://music.apple.com/us/album/first-light/998877'
    await run('releases', [{ id: release, expected: { apple_music_url: null }, set: { apple_music_url: link } }])
    const saved = await row('releases', release)
    const code = await codes([() => run('releases', [{ id: null, set: { apple_music_url: link } }]), () => run('releases', [{ id: release, expected: { apple_music_url: link, name: 'First Light' }, set: { name: 'x' } }]),
      () => run('releases', [{ id: release, expected: { apple_music_url: null }, set: { apple_music_url: null } }])])
    return ((await row('show_series', tour)).description === 'Two nights' && saved.apple_music_id === '998877' && saved.apple_music_kind === 'album' && code === '22023,22023,PT409') || [saved, code]
  })
  await step('without a checked effect a show file changes no start, venue or past lineup, and never adds a show', async () => {
    const show = (offset, extra = '') => one(`insert into public.shows (title, date_time, time_local, venue, city) values ('Transfer Night${extra}', now() + interval '${offset} days', '20:00', 'Hall', 'Boston') returning *`)
    const soon = await show(30), old = await show(-30, ' old')
    const before = await row('shows', soon.id)
    await member(ADA, () => q(`select public.set_show_lineup($1, $2::jsonb, null)`, [soon.id, JSON.stringify([{ name: 'Nova Lane', position: 'Headliner', artist_id: lane }])]))
    const entry = await one('select l.*, s.lineup_revision from public.show_lineup l join public.shows s on s.id = l.show_id where l.show_id = $1', [soon.id])
    const start = new Date(new Date(soon.date_time).getTime() + 3600000).toISOString()
    await run('shows', [{ id: soon.id, expected: { notes: null, ticket_url: null }, set: { notes: 'All ages', ticket_url: 'https://tickets.example.com/1' }, lineup_revision: entry.lineup_revision,
      lineup: [{ entry_id: entry.id, name: 'Nova Lane', position: 'Headliner', artist_id: lane }, { name: 'Low Tide', position: 'Support', artist_id: tide }],
      set_times: [{ slot: 1, starts_at: start, ends_at: null }] }], { format: 'json' })
    const after = await row('shows', soon.id)
    const lineup = await q('select id, billed_name from public.show_lineup where show_id = $1 order by slot', [soon.id])
    const times = await q('select entry_id from public.show_schedule_items where show_id = $1', [soon.id])
    const revision = after.lineup_revision
    const code = await codes([
      () => run('shows', [{ id: null, set: { notes: 'x' } }]),
      () => run('shows', [{ id: soon.id, expected: { date_time: before.date_time }, set: { date_time: start } }]),
      () => run('shows', [{ id: soon.id, expected: { venue: 'Hall' }, set: { venue: 'Other' } }]),
      () => run('shows', [{ id: old.id, expected: {}, set: {}, lineup_revision: 0, lineup: [{ name: 'New', position: 'Support' }] }]),
      () => run('shows', [{ id: soon.id, expected: { notes: null }, set: { notes: 'Late' } }]),
      () => run('shows', [{ id: soon.id, expected: {}, set: {}, lineup_revision: revision - 1, lineup: [] }]),
      () => run('shows', [{ id: soon.id, expected: { series_id: null }, set: { series_id: id(0x998) } }])])
    return (after.notes === 'All ages' && after.title === before.title && String(after.date_time) === String(before.date_time) && lineup.length === 2 && lineup[0].id === entry.id
      && times.length === 1 && times[0].entry_id === lineup[1].id && code === '22023,22023,22023,22023,PT409,PT409,PT409') || [after, lineup, times, code]
  })

  // V2.3.1 (MIG-139): the start, venue and past lineup of a show, with the state their effect was worked out under.
  const epoch = async () => (await one('select epoch::text e from private.badge_input_epoch')).e
  const correct = (changes, { user = ADA, operation = id(next++), holds = [], at, kind = 'shows' } = {}) => member(user, async () =>
    (await one('select public.run_data_import($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8) r', [operation, kind, 'json', `${kind}.json`, changes.length, JSON.stringify(changes), JSON.stringify(holds), at])).r)
  await step('a checked file corrects title, start, venue and lineup of a past show and keeps what hangs on it', async () => {
    const barn = (await one(`insert into public.venues (name, city) values ('New Barn', 'Boston') returning id`)).id
    const show = await one(`insert into public.shows (title, date_time, time_local, venue, city) values ('Barn Nite', now() - interval '400 days', '00:00', 'Old Barn', 'Boston') returning *`)
    await q(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [show.id, BEN])
    await q(`insert into public.user_badges (user_id, badge_key, unlocked_at) values ($1, 'first_show', now() - interval '399 days')`, [BEN])
    const kept = async () => JSON.stringify([await q('select * from public.rsvps where show_id = $1', [show.id]), await q('select * from public.user_badges where user_id = $1', [BEN])])
    const before = await kept()
    const start = new Date(new Date(show.date_time).getTime() + 20 * 3600000).toISOString()
    const change = { id: show.id, expected: { title: 'Barn Nite', date_time: show.date_time, time_local: '00:00', venue_id: null, venue: 'Old Barn', city: 'Boston' },
      set: { title: 'Barn Night', date_time: start, time_local: '20:00', venue_id: barn, venue: 'New Barn', city: 'Boston' }, lineup_revision: show.lineup_revision, lineup: [{ name: 'Nova Lane', position: 'Headliner', artist_id: lane }] }
    const at = await epoch()
    const refused = await codes([
      () => run('shows', [change]), () => correct([change], { at: String(Number(at) - 1) }), () => correct([change], { at, user: BEN }),
      () => correct([{ ...change, set: { ...change.set, venue_id: id(0x997) } }], { at }), () => correct([{ ...change, set: { ...change.set, title: ' ' } }], { at }),
      () => correct([{ ...change, expected: { ...change.expected, date_time: start } }], { at }), () => correct([{ ...change, expected: { ...change.expected, venue: 'Another Barn' } }], { at }),
      () => correct([change], { at, holds: [{ user_id: BEN, badge_key: 'shows_10', scope_year: null, kind: 'award', shows: [id(0x996)] }] })])
    const untouched = JSON.stringify(await row('shows', show.id)) === JSON.stringify(show)
    const operation = id(next++)
    const holds = [{ user_id: BEN, badge_key: 'shows_10', scope_year: null, kind: 'award', shows: [show.id] }]
    await correct([change], { at, holds, operation })
    const again = await correct([change], { at, holds, operation })
    const after = await row('shows', show.id)
    const names = (await q('select billed_name, artist_id from public.show_lineup where show_id = $1', [show.id]))
    const held = await one('select kind, shows, reason from private.badge_holds where user_id = $1', [BEN])
    const logged = (await q(`select changes from private.audit_changes where entity_type = 'show' and entity_id = $1`, [show.id])).map((r) => JSON.stringify(r.changes)).join()
    return (refused === '22023,PT409,42501,PT409,22023,PT409,PT409,22023' && untouched && again.replayed === true && after.title === 'Barn Night' && new Date(after.date_time).toISOString() === start
      && after.time_local === '20:00' && after.venue_id === barn && names.length === 1 && names[0].artist_id === lane && await kept() === before
      && held.kind === 'award' && held.shows.join() === show.id && held.reason === 'Corrected with an import file' && logged.includes('Old Barn') && logged.includes('Barn Nite')) || [refused, untouched, again, after, names, held, logged]
  })
  await step('the present name of the same venue tells nobody; a new start or another venue does', async () => {
    const venue = async (name) => (await one(`insert into public.venues (name, city) values ($1, 'Boston') returning id`, [name])).id
    const quay = await venue('Quay Hall'), dock = await venue('Dock Hall')
    const make = () => one(`insert into public.shows (title, date_time, time_local, venue, city, venue_id) values ('Quay Night', now() + interval '60 days', '20:00', 'Old Quay', 'Boston', $1) returning *`, [quay])
    const told = async (show) => (await one(`select count(*)::int c from private.notification_events where kind = 'show.changed' and subject_id = $1`, [show.id])).c
    const save = async (show, set) => { await correct([{ id: show.id, expected: Object.fromEntries(Object.keys(set).map((key) => [key, show[key]])), set }], { at: await epoch() }); return told(show) }
    const [named, moved, later] = [await make(), await make(), await make()]
    const start = new Date(new Date(later.date_time).getTime() + 3600000).toISOString()
    const counts = [await save(named, { venue: 'Quay Hall' }), await save(moved, { venue: 'Dock Hall', venue_id: dock }), await save(later, { date_time: start, time_local: '21:00' })]
    return counts.join() === '0,1,1' || counts
  })

  await step('members reach none of it, and nobody reads the table directly', async () => {
    const before = (await one('select count(*)::int c from private.data_transfers')).c
    const code = await codes([
      () => run('artists', [{ id: null, set: { artist_name: 'No' } }], { user: BEN }),
      () => member(BEN, () => q(`select public.record_data_export($1, 'artists', 'csv', 'a.csv', 3)`, [id(next++)])),
      () => member(BEN, () => q('select public.admin_data_transfers()')),
      () => member(BEN, () => q(`select private.apply_directory_change('artists', $1, '{}', '{"disambiguation":"x"}')`, [lane])),
      () => member(ADA, () => q('select * from private.data_transfers')),
      () => member(BEN, () => q(`select private.check_import_epoch('1')`)), () => member(BEN, () => q(`select private.keep_import_holds('shows', '{}', '[]', 'x')`)), () => member(BEN, () => q(`select public.save_show_correction(gen_random_uuid(), '{}', null, null, null, null, '[]', '1')`)),
      () => member(BEN, () => q('select private.quiet_show_text($1)', [lane]))])
    return (code === '42501,42501,42501,42501,42501,42501,42501,42501,42501' && (await one('select count(*)::int c from private.data_transfers')).c === before) || code
  })
  await step('the history lists exports, file imports and finished AI imports, newest first, without contents', async () => {
    await member(EVE, () => q(`select public.record_data_export($1, 'artists', 'csv', 'artists.csv', 184)`, [id(next++)]))
    await db.query(`insert into private.show_imports (id, created_by, created_at, batch_digest, show_count, status, completed_at, result)
      values ($1, $2, now() - interval '2 years', repeat('a', 64), 4, 'completed', now() - interval '2 years', '{"counts":{"shows":4,"artists":2}}')`, [id(next++), ADA])
    const pages = await member(ADA, async () => {
      const first = (await one('select public.admin_data_transfers() r')).r
      const last = first.transfers.at(-1)
      return [first, (await one('select public.admin_data_transfers($1, $2) r', [last.at, last.id])).r]
    })
    const rows = pages[0].transfers
    const text = JSON.stringify(pages)
    return (rows[0].direction === 'export' && rows[0].by === 'Eve Admin' && rows[0].rows === 184 && rows.at(-1).direction === 'package' && rows.at(-1).counts.shows === 4
      && rows.some((r) => r.direction === 'import' && r.counts.changed === 1) && pages[1].transfers.length === 0 && !text.includes('Nova') && !text.includes('soundcloud')) || pages
  })
}
