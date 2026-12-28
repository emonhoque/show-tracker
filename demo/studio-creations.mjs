// The demo's ticket stubs and dream festivals (FT-0390, FT-0395), made by the application's own code from shows the two demo accounts went to. All
// names are made up. demo.shift_dates moves the day on a stub with its show. Needs the TypeScript loader, as demo/journal-cards.mjs does.
import { ARTISTS, GOING, SHOWS, USERS, referenceDate, zonedInstant } from './seed.mjs'
import { nightOf, q, stampsOf } from './journal-cards.mjs'
import { tornFrom } from '../lib/studio/draw/stub.ts'
import { addAct, moveAct, newFestival, splitDays } from '../lib/studio/festival.ts'
import { firstStub, visitsOf } from '../lib/studio/stub.ts'

// [member, show, design or null for the one its venue prints, note]
const STUBS = [
  ['jordan', 'p01', null, 'Balcony, by the rail'], ['jordan', 'p03', 'club', ''], ['jordan', 'p09', 'roll', 'gate 4'], ['jordan', 'p14', 'press', ''], ['jordan', 'p16', 'office', 'Row C, seat 12'], ['jordan', 'x10', null, ''],
  ['avery', 'p05', 'press', 'front row, left'], ['avery', 'x12', null, ''],
]
// [member, name, poster, colors, days, artists: the headliners first]
const FESTIVALS = [
  ['jordan', 'The Long Weekend', 'dusk', 0, 2, 3, Object.keys(ARTISTS).slice(0, 18)],
  ['avery', 'Small Hours', 'tide', 1, 1, 1, Object.keys(ARTISTS).slice(6, 15)],
]
const number = (kind, n) => `d340${kind}000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** Writes them into the seeded demo database and turns Studio on in it. */
export async function seedStudio(db) {
  const stamps = await stampsOf(db), sql = ["insert into private.feature_settings (feature, enabled) values ('studio', true) on conflict (feature) do update set enabled = true;"]
  const past = new Set(SHOWS.filter(([, , offset]) => offset < 0).map(([key]) => key))
  const visits = Object.fromEntries([...new Set(STUBS.map(([member]) => member))].map((member) => [member, visitsOf(GOING[member].filter((key) => past.has(key)).map((key) => {
    const { facts: { day, venue, artists }, startsAt } = nightOf(member, key, stamps)
    return { showId: key, day, startsAt, venue, artists: artists.map((name) => ({ key: name, name })) }
  }))]))
  STUBS.forEach(([member, key, design, note], i) => {
    const night = nightOf(member, key, stamps), visit = visits[member].get(key)
    if (!visit) throw new Error(`Demo studio: ${member} did not go to ${key}`)
    const facts = { ...night.facts, ...visit }, document = tornFrom({ document: { ...firstStub(facts, false), ...(design && { design }), note }, facts, poster: null })
    const at = `${q(zonedInstant(referenceDate(night.offset + 1), '12:30'))}::timestamptz`
    sql.push(`insert into public.studio_creations (id, user_id, kind, show_id, facts, document, last_save, created_at, updated_at)
      values (${q(number(1, i + 1))}, ${q(USERS[member])}, 'stub', ${night.showId}, ${q(JSON.stringify({ ...facts, posterUrl: null }))}::jsonb, ${q(JSON.stringify(document))}::jsonb, ${q(number(3, i + 1))}, ${at}, ${at});`)
  })
  FESTIVALS.forEach(([member, name, design, color, days, heads, artists], i) => {
    let festival = { ...newFestival(), name, design, color }
    for (const key of artists) festival = addAct(festival, { name: ARTISTS[key][0] }, 0)
    artists.forEach((key, at) => { festival = moveAct(festival, ARTISTS[key][0], at < heads ? 0 : at < heads + 5 ? 1 : 2, null) })
    const at = `${q(zonedInstant(referenceDate(-20 - i), '21:00'))}::timestamptz`
    sql.push(`insert into public.studio_creations (id, user_id, kind, document, last_save, created_at, updated_at)
      values (${q(number(2, i + 1))}, ${q(USERS[member])}, 'festival', ${q(JSON.stringify(splitDays(festival, days)))}::jsonb, ${q(number(4, i + 1))}, ${at}, ${at});`)
  })
  await db.exec(sql.join('\n'))
}
