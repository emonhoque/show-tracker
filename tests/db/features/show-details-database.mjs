// V2.2.5 (DEC-946): a show, its lineup, set times and a presale are saved together or not at all (save_show_details), and a member may
// give a new venue's region, country and time zone, but never change them later. Synthetic data only.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `22500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), BEN = id(1), CAL = id(2), OUTSIDER = id(0xff)

export async function showDetailsChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, [[ADA, 'sd-0', 'Ada Admin'], [BEN, 'sd-1', 'Ben Member'], [CAL, 'sd-2', 'Cal Member']].map(([user, mail, name]) => ({ id: user, email: `${mail}@example.test`, name })), [ADA])
  await db.query("update private.registration_policy set mode = 'open'")
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'sd-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])

  const START = new Date(Math.ceil(Date.now() / 3600000) * 3600000 + 20 * 86400000)
  const at = (hours) => new Date(START.getTime() + hours * 3600000).toISOString()
  const show = (extra = {}) => ({ title: 'Details Night', date_time: at(0), time_local: '20:00', venue: 'Hall', city: 'Boston', ...extra })
  const act = (name, extra = {}) => ({ name, position: 'Support', artist_id: null, ...extra })
  const presale = (extra = {}) => ({ type: 'artist', starts_at: at(-240), time_zone: 'America/Chicago', provider: 'Box office', link: null, code: null, ...extra })
  const save = (user, showId, { fields = show(), lineup = null, revision = null, times = null, sale = null, expected = {} } = {}) => member(user, () =>
    one('select * from public.save_show_details($1, $2::jsonb, $3::jsonb, $4, $5::jsonb, $6::jsonb, $7::jsonb)',
      [showId, JSON.stringify(fields), lineup && JSON.stringify(lineup), revision, JSON.stringify(expected), times && JSON.stringify(times), sale && JSON.stringify(sale)]))
  const items = (showId) => q('select * from public.show_schedule_items where show_id = $1 order by starts_at, label', [showId])
  const entries = (showId) => q('select id, billed_name, slot from public.show_lineup where show_id = $1 order by slot', [showId])
  const revisionOf = async (showId) => (await one('select lineup_revision r from public.shows where id = $1', [showId])).r
  const count = async (table) => (await one(`select count(*)::int c from ${table}`)).c
  const was = (item) => ({ starts_at: item.starts_at, ends_at: item.ends_at })
  const counts = async () => JSON.stringify([await count('public.shows'), await count('public.show_lineup'), await count('public.show_schedule_items'), await count('public.presales'), await count('public.presale_deliveries')])

  let night
  await step('a new show is saved with its lineup, set times after midnight and its presale in one call', async () => {
    night = (await save(BEN, null, { lineup: [act('Opener'), act('Main Act', { position: 'Headliner' }), act('Opener', { set_tag: 'Closing' })],
      times: [{ slot: 1, starts_at: at(2), ends_at: at(3.5) }, { slot: 2, starts_at: at(4.5), ends_at: null }], sale: presale() })).id
    const [lineup, rows] = [await entries(night), await items(night)]
    const sale = await one('select * from public.presales where show_id = $1', [night])
    const deliveries = (await one('select count(*)::int c from public.presale_deliveries where presale_id = $1', [sale.id])).c
    return (lineup.length === 3 && rows.length === 2 && rows[0].entry_id === lineup[1].id && rows[0].label === 'Main Act' && rows[1].entry_id === lineup[2].id
      && rows[1].ends_at === null && sale.created_by === BEN && deliveries === 2) || [lineup, rows, sale, deliveries]
  })
  await step('without a presale nothing is announced, and without set times the timetable stays empty', async () => {
    const before = [await count('public.presales'), await count('public.presale_deliveries'), await count('public.show_schedule_items')]
    await save(BEN, null, { lineup: [act('Quiet Act')] })
    const after = [await count('public.presales'), await count('public.presale_deliveries'), await count('public.show_schedule_items')]
    return before.join() === after.join() || [before, after]
  })
  await step('if the presale, a set time or an artist is refused, no part of the new show is saved', async () => {
    const before = await counts()
    const lineup = [act('Opener')]
    const refused = [
      await failure(() => save(BEN, null, { lineup, times: [{ slot: 0, starts_at: at(1), ends_at: null }], sale: presale({ starts_at: new Date(Date.now() + 60000).toISOString() }) })),
      await failure(() => save(BEN, null, { lineup, sale: presale({ time_zone: 'Mars/Olympus' }) })),
      await failure(() => save(BEN, null, { lineup, times: [{ slot: 0, starts_at: at(2), ends_at: at(1) }], sale: presale() })),
      await failure(() => save(BEN, null, { lineup, times: [{ slot: 0, starts_at: at(40), ends_at: null }] })),
      await failure(() => save(BEN, null, { lineup, times: [{ slot: 0, starts_at: null, ends_at: at(1) }] })),
      await failure(() => save(BEN, null, { lineup, times: [{ slot: 5, starts_at: at(1), ends_at: null }] })),
      await failure(() => save(BEN, null, { lineup, times: [{ slot: 0, starts_at: at(1) }, { slot: 0, starts_at: at(2) }] })),
      await failure(() => save(BEN, null, { lineup: [act('Ghost', { artist_id: id(0x999) })], times: [{ slot: 0, starts_at: at(1) }] })),
    ].map((e) => e?.code)
    return (refused.join() === '22023,22023,22023,22023,22023,PT409,22023,23503' && await counts() === before) || [refused, before, await counts()]
  })
  await step('an edit changes only the set times it sends; doors, stages, other sets, ids and members\' plans stay', async () => {
    await member(CAL, () => q(`insert into public.show_schedule_items (show_id, kind, label, starts_at) values ($1, 'doors', 'Doors', $2)`, [night, at(-1)]))
    await member(CAL, () => q(`update public.show_schedule_items set stage = 'Main' where show_id = $1 and label = 'Main Act'`, [night]))
    const before = await items(night)
    const main = before.find((row) => row.label === 'Main Act')
    await db.query('insert into public.companion_set_picks (item_id, user_id) values ($1, $2)', [main.id, CAL])
    await save(BEN, night, { times: [{ slot: 1, entry_id: main.entry_id, item_id: main.id, was: was(main), starts_at: at(2.25), ends_at: at(3.75) }] })
    const after = await items(night)
    const moved = after.find((row) => row.id === main.id)
    const picks = (await one('select count(*)::int c from public.companion_set_picks where item_id = $1', [main.id])).c
    return (after.length === 3 && moved.stage === 'Main' && new Date(moved.starts_at).toISOString() === at(2.25) && picks === 1
      && JSON.stringify(after.filter((row) => row.id !== main.id)) === JSON.stringify(before.filter((row) => row.id !== main.id))) || [before, after, picks]
  })
  await step('a set time another member changed, added or removed meanwhile refuses the whole save', async () => {
    const [main, last] = ['Main Act', 'Opener']
    const rows = await items(night)
    const mine = rows.find((row) => row.label === main), other = rows.find((row) => row.label === last)
    const opener = (await entries(night))[0]
    await member(CAL, () => q('update public.show_schedule_items set starts_at = $2 where id = $1', [mine.id, at(2.5)]))
    await member(CAL, () => q(`insert into public.show_schedule_items (show_id, kind, label, entry_id, starts_at) values ($1, 'set', 'Opener', $2, $3)`, [night, opener.id, at(1)]))
    const before = await counts()
    const changed = await failure(() => save(BEN, night, { fields: show({ title: 'Never saved' }), times: [{ entry_id: mine.entry_id, item_id: mine.id, was: was(mine), starts_at: at(3), ends_at: null }] }))
    const added = await failure(() => save(BEN, night, { fields: show({ title: 'Never saved' }), times: [{ entry_id: opener.id, starts_at: at(1.5), ends_at: null }] }))
    const wrong = await failure(() => save(BEN, night, { fields: show({ title: 'Never saved' }), times: [{ entry_id: opener.id, item_id: other.id, was: was(other), starts_at: at(1.5), ends_at: null }] }))
    const title = (await one('select title from public.shows where id = $1', [night])).title
    return ([changed, added, wrong].every((e) => e?.code === 'PT409' && e.detail === 'show_set_times_changed') && title === 'Details Night' && await counts() === before) || [changed, added, wrong, title]
  })
  await step('a set time is removed by naming it with no start; the show keeps the rest', async () => {
    const rows = await items(night)
    const main = rows.find((row) => row.label === 'Main Act')
    await save(BEN, night, { times: [{ entry_id: main.entry_id, item_id: main.id, was: was(main), starts_at: null, ends_at: null }] })
    const after = await items(night)
    return (after.length === rows.length - 1 && !after.some((row) => row.id === main.id)) || [rows, after]
  })
  await step('replacing an artist by a different act moves the set to the new act, keeps the stage and drops the plans for the old one', async () => {
    const stored = await entries(night)
    const [item] = await member(BEN, () => q(`insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at) values ($1, 'set', 'Main Act', $2, 'Tent', $3) returning *`, [night, stored[1].id, at(2)]))
    await db.query('insert into public.companion_set_picks (item_id, user_id) values ($1, $2)', [item.id, CAL])
    const lineup = stored.map((entry, i) => (i === 1 ? act('New Act', { entry_id: entry.id, same_act: false }) : act(entry.billed_name, { entry_id: entry.id })))
    await save(BEN, night, { lineup, revision: await revisionOf(night), times: [{ slot: 1, entry_id: stored[1].id, item_id: item.id, was: was(item), starts_at: at(2), ends_at: null }] })
    const now = await entries(night)
    const replaced = (await items(night)).filter((row) => row.stage === 'Tent')
    const picks = (await one('select count(*)::int c from public.companion_set_picks where item_id = $1', [item.id])).c
    return (replaced.length === 1 && replaced[0].label === 'New Act' && replaced[0].entry_id === now[1].id && now[1].id !== stored[1].id && picks === 0) || [replaced, now, picks]
  })
  await step('a stale lineup or stale ticket details still refuse the save, with the set times', async () => {
    const before = await counts()
    const stale = await failure(() => save(BEN, night, { lineup: [act('Somebody')], revision: 0, times: [{ slot: 0, starts_at: at(1) }] }))
    await member(CAL, () => q(`update public.shows set ticket_url = 'https://tickets.example.test/new' where id = $1`, [night]))
    const details = await failure(() => save(BEN, night, { fields: show({ ticket_url: 'https://tickets.example.test/mine' }), expected: { ticket_url: null, ticket_provider: null } }))
    return (stale?.code === 'PT409' && details?.code === 'PT409' && details.detail === 'show_details_changed' && await counts() === before) || [stale, details]
  })
  await step('only members can call it: not an account without a profile, not anon, not the server role', async () => {
    const codes = [await failure(() => save(OUTSIDER, null)), await failure(() => as('anon', null, () => q(`select public.save_show_details(null, '{}', null, null, null, null, null)`))),
      await failure(() => server(() => q(`select public.save_show_details(null, '{}', null, null, null, null, null)`)))].map((e) => e?.code)
    return codes.join() === '42501,42501,42501' || codes
  })
  await step('a show in the recycling bin takes no set times', async () => {
    const binned = (await save(BEN, null, { lineup: [act('Binned')] })).id
    const [entry] = await entries(binned)
    await member(ADA, () => q('select public.recycle_shows($1, null)', [[binned]]))
    const refused = await failure(() => save(BEN, binned, { times: [{ entry_id: entry.id, starts_at: at(1) }] }))
    return (Boolean(refused) && (await items(binned)).length === 0) || [refused, await items(binned)]
  })

  await step('a save that names what the form had loaded never replaces a detail somebody else changed meanwhile', async () => {
    const other = (await one(`insert into public.venues (name, city, time_zone) values ('Other Hall', 'Chicago', 'America/Chicago') returning id`)).id
    const group = (await one(`insert into public.show_series (name) values ('Meanwhile Tour') returning id`)).id
    const { id: shared } = await save(BEN, null, { fields: show({ title: 'Shared', notes: 'First' }) })
    const loaded = { title: 'Shared', notes: 'First', google_photos_url: null, series_id: null, date_time: at(0), time_local: '20:00', venue_id: null, venue: 'Hall', city: 'Boston' }
    const now = () => one('select title, notes, series_id, venue_id, venue, date_time from public.shows where id = $1', [shared])
    // Cal and Ben opened the same show. Cal saves the notes, then Ben the title: both stay.
    await save(CAL, shared, { fields: { notes: 'From Cal' }, expected: loaded })
    await save(BEN, shared, { fields: { title: 'From Ben' }, expected: loaded })
    const both = await now()
    // The same detail twice is refused, whole; a value that is already there is no conflict.
    const again = await failure(() => save(CAL, shared, { fields: { title: 'From Cal', series_id: group }, expected: loaded }))
    const untouched = await now()
    await save(CAL, shared, { fields: { title: 'From Ben' }, expected: loaded })
    // The start and the place are one decision, compared as the same moment however it is written.
    await save(BEN, shared, { fields: { date_time: at(24), time_local: '20:00', venue: 'Hall', city: 'Boston', venue_id: null }, expected: { ...loaded, date_time: at(0).replace('.000Z', '+00:00') } })
    const place = await failure(() => save(CAL, shared, { fields: { date_time: at(0), time_local: '20:00', venue_id: other, venue: 'Other Hall', city: 'Chicago' }, expected: loaded }))
    const last = await now()
    return (both.title === 'From Ben' && both.notes === 'From Cal' && again?.code === 'PT409' && again.detail === 'show_fields_changed' && untouched.series_id === null
      && place?.code === 'PT409' && place.detail === 'show_fields_changed' && last.venue === 'Hall' && new Date(last.date_time).toISOString() === at(24)) || [both, again, untouched, place, last]
  })
  await step('a save from the previous application, which names no loaded details, is answered as before', async () => {
    const { id: plain } = await save(BEN, null, { fields: show({ title: 'Plain' }) })
    await save(CAL, plain, { fields: { title: 'Second' } })
    const third = await save(BEN, plain, { fields: { title: 'Third' }, expected: { ticket_url: null, ticket_provider: null, poster_url: null } })
    return third.title === 'Third' || third
  })

  await step('a member adds a venue with its place and time zone; wrong values are refused', async () => {
    const add = (region, country, zone) => member(BEN, () => one(`insert into public.venues (name, city, region, country, time_zone) values ('Place Hall', 'Chicago', $1, $2, $3) returning id, region, country, time_zone`, [region, country, zone]))
    const good = await add('IL', 'US', 'America/Chicago')
    const bad = [await failure(() => add('IL', null, null)), await failure(() => add(null, 'USA', null)), await failure(() => add(null, 'us', null)), await failure(() => add(null, null, 'Mars/Olympus')), await failure(() => add('x'.repeat(61), 'US', null))]
    night = good.id
    return (good.region === 'IL' && good.time_zone === 'America/Chicago' && bad.every(Boolean)) || [good, bad.map((e) => e?.code)]
  })
  await step('nobody but an administrator changes them afterwards, not even the member who added the venue', async () => {
    const tries = []
    for (const column of ['region', 'country', 'time_zone']) tries.push((await failure(() => member(BEN, () => q(`update public.venues set ${column} = null where id = $1`, [night]))))?.code)
    tries.push((await failure(() => member(BEN, () => q('select public.set_venue_time_zone($1, $2)', [night, 'America/Denver']))))?.code)
    tries.push((await failure(() => member(BEN, () => q('select public.set_venue_region($1, $2, $3)', [night, 'CO', 'US']))))?.code)
    const upsert = await failure(() => member(BEN, () => q(`insert into public.venues (id, name, city, time_zone) values ($1, 'x', 'y', 'America/Denver') on conflict (id) do update set time_zone = excluded.time_zone`, [night])))
    return (tries.every((c) => c === '42501') && upsert?.code === '42501') || [tries, upsert?.code]
  })
  await step('the notification job can read a venue\'s time zone and still not its address', async () => {
    const zone = await server(() => one('select time_zone from public.venues where id = $1', [night]))
    const address = await failure(() => server(() => q('select address from public.venues')))
    return (zone.time_zone === 'America/Chicago' && address?.code === '42501') || [zone, address?.code]
  })
}
