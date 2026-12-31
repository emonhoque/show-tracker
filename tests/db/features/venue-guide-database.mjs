// Where a venue is and its guide (MIG-128): administrators write it, one by one or with a file; members read it; the audit log has it and a
// merge keeps it. All data is synthetic.
import { PREVIEW_SQL, SHOWN_SQL, SWITCH_SQL } from '../../helpers/database/features.mjs'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `e9000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(1), BEN = id(2)

export async function venueGuideChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db)
  const same = (title, got, wanted) => ok(title, JSON.stringify(got) === JSON.stringify(wanted), JSON.stringify(got))
  await seedMembers(db, [{ id: ADA, email: 'vg-ada@example.test', name: 'Ada Guide' }, { id: BEN, email: 'vg-ben@example.test', name: 'Ben Guide' }], [ADA])
  const venue = async (name) => (await one("insert into public.venues (name, city, country) values ($1, 'Lakeport', 'US') returning id", [name])).id
  const pier = await venue('Pier Rooms'), old = await venue('Pier Rooms Annex')
  const save = (key, expected, set, who = ADA) => member(who, () => one('select public.save_venue_guide($1, $2, $3) r', [key, JSON.stringify(expected), JSON.stringify(set)])).then((row) => row.r)
  const code = async (run) => (await failure(run))?.code ?? 'saved'

  const first = await save(pier, { coordinates: null, coordinates_source: null, stations: null }, { coordinates: '42.3467, -71.097199', coordinates_source: 'OpenStreetMap', stations: ['Kenmore; Green Line; 4', ' ', 'Fenway; Green Line D; 9'] })
  const today = (await one("select (now() at time zone 'America/New_York')::date::text d")).d
  same('a point keeps its source and the day it was checked, and the guide its own day', [first.latitude, first.longitude, first.coordinates_source, first.coordinates_checked_on, first.stations, first.guide_checked_on],
    [42.3467, -71.097199, 'OpenStreetMap', today, ['Kenmore; Green Line; 4', 'Fenway; Green Line D; 9'], today])
  const moved = await save(pier, { coordinates: '42.3467, -71.097199' }, { coordinates: '42.35, -71.1001' })
  same('another point loses the old source; the guide stays', [moved.coordinates_source, moved.stations.length], [null, 2])
  same('an outdated form, a member, a name, a point that is none, a source without a point and a missing venue are refused', [
    await code(() => save(pier, { coordinates: '42.3467, -71.097199' }, { coordinates: '1, 1' })), await code(() => save(pier, { transit_note: null }, { transit_note: 'x' }, BEN)),
    await code(() => save(pier, { name: 'Pier Rooms' }, { name: 'Other' })), await code(() => save(pier, { coordinates: '42.35, -71.1001' }, { coordinates: '95, 10' })),
    await code(() => save(pier, { coordinates: '42.35, -71.1001' }, { coordinates: 'north' })), await code(() => save(old, { coordinates_source: null }, { coordinates_source: 'A map' })),
    await save(id(99), {}, { transit_note: 'x' }), await code(() => member(BEN, () => q("update public.venues set website_url = 'https://example.test' where id = $1", [pier]))),
  ], ['PT409', '42501', '22023', '22023', '22023', '22023', null, '42501'])
  same('members read the guide', (await member(BEN, () => one('select stations[1] s from public.venues where id = $1', [pier]))).s, 'Kenmore; Green Line; 4')

  const file = await member(ADA, () => one("select public.run_data_import(gen_random_uuid(), 'venues', 'csv', 'x.csv', 2, $1) r", [JSON.stringify([
    { id: old, expected: { website_url: null, entry_note: null, parking_places: null, places_source: null }, set: { website_url: 'https://annex.example.test', entry_note: 'Small bags only.', parking_places: ['Annex Lot; 4'], places_source: 'openrouteservice' } },
    { id: null, set: { name: 'File Hall', city: 'Lakeport', coordinates: '42.4001, -71.2', parking_places: ['Lot A; ; 3'] } }])]))
  const made = await one('select latitude::float8 lat, coordinates_checked_on::text d, parking_places p from public.venues where id = $1', [file.r.ids[1]])
  same('a file writes the same fields, also for a new venue', [made.lat, made.d, made.p], [42.4001, today, ['Lot A; ; 3']])
  const log = (await q("select changes from private.audit_changes where entity_type = 'venue' and entity_id = any ($1) order by id", [[pier, old]])).map((row) => row.changes)
  same('the audit log names the source, and a note only as set', [log.some((change) => change.coordinates_source?.to === 'OpenStreetMap'), log.find((change) => change.entry_note)?.entry_note.to, JSON.stringify(log).includes('Small bags')], [true, 'set', false])

  const merged = (await member(ADA, () => one('select public.merge_venues($1, $2, 0) r', [old, pier]))).r
  const kept = await one('select latitude::float8 lat, website_url w, entry_note e, cardinality(stations) s, parking_places[1] p, places_source o from public.venues where id = $1', [pier])
  same('a merge carries what the destination lacks and keeps its own point', [merged.status, kept.lat, kept.w, kept.e, kept.s, kept.p, kept.o], ['merged', 42.35, 'https://annex.example.test', 'Small bags only.', 2, 'Annex Lot; 4', 'openrouteservice'])
  const cleared = await save(pier, { coordinates: '42.35, -71.1001', stations: ['Kenmore; Green Line; 4', 'Fenway; Green Line D; 9'] }, { coordinates: null, stations: null })
  same('clearing the point clears its day', [cleared.latitude, cleared.coordinates_checked_on, cleared.stations, cleared.guide_checked_on === null], [null, null, null, false])

  // What the point marks (MIG-138).
  const made0 = await venue('Pier Rooms Empty')
  const marks = async (key) => (await one('select coordinates_point p from public.venues where id = $1', [key])).p
  await save(pier, { coordinates: null, coordinates_point: null }, { coordinates: '42.5, -71.0512', coordinates_point: 'entrance' })
  const said = await marks(pier)
  await save(pier, { coordinates: '42.5, -71.0512' }, { coordinates: '42.5001, -71.0512' })
  same('what a point marks belongs to that point; another word and a kind without a point are refused', [said, await marks(pier),
    await code(() => save(pier, { coordinates_point: null }, { coordinates_point: 'roof' })), await code(() => save(made0, { coordinates_point: null }, { coordinates_point: 'venue' }))], ['entrance', null, '22023', '22023'])
  const spare = await venue('Pier Rooms Spare')
  await save(spare, { coordinates: null, coordinates_point: null }, { coordinates: '42.51, -71.06', coordinates_point: 'venue' })
  await member(ADA, () => one('select public.merge_venues($1, $2, 0) r', [spare, made0]))
  same('a merge carries it with the point', await marks(made0), 'venue')

  // The switch (MIG-130): off without a row, for members and administrators alike; a preview is an administrator's own.
  const access = async (who) => (await member(who, () => one(SHOWN_SQL, ['venue_guides']))).r
  const preview = async (on) => member(ADA, () => q(PREVIEW_SQL, ['venue_guides', on]))
  const seen = async () => { const out = [await access(BEN), await access(ADA)]; await preview(true); out.push(await access(ADA)); await preview(false); return out }
  const turn = async (enabled, who = ADA) => (await member(who, () => one(SWITCH_SQL, ['venue_guides', enabled]))).r.status
  same('the guides start off; only an administrator can preview them', await seen(), ['off', 'off', 'preview'])
  same('a member cannot turn them on, and nobody signed out is shown them', [await code(() => turn(true, BEN)), (await one(SHOWN_SQL, ['venue_guides'])).r], ['42501', 'off'])
  const explore = async () => (await member(BEN, () => one(SHOWN_SQL, ['explore']))).r
  const before = await explore()
  same('an administrator turns them on for everyone, once, and Explore stays as it was', [await turn(true), await turn(true), await seen(), await explore() === before], ['updated', 'unchanged', ['on', 'on', 'on'], true])
  same('off again hides them and keeps what was written', [await turn(false), await seen(), (await one('select entry_note e from public.venues where id = $1', [pier])).e], ['updated', ['off', 'off', 'preview'], 'Small bags only.'])
  same('both changes are in the audit log under their own name', (await q("select entity_label l, changes->'enabled'->>'to' t from private.audit_changes where entity_type = 'feature_setting' and entity_label = 'Venue guides' and changes ? 'enabled' order by id")).map((row) => [row.l, row.t]), [['Venue guides', 'true'], ['Venue guides', 'false']])
}
