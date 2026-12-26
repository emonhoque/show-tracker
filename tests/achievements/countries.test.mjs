// The country achievements (Around the World, MIG-103): 2, 3, 4 and 5 different countries. The shows are read by the real evaluator
// (lib/badges.ts) from synthetic rows, and the same rows build the Passport, so the two counts are compared on what each really derives.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { embedPaths, selectRows } from '../helpers/app/postgrest-embeds.mjs'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { shortCircuit: true, url: 'data:text/javascript,export {}' }
    if (specifier === '@/lib/supabase/admin') return { shortCircuit: true, url: 'data:text/javascript,export const createSupabaseAdminClient = () => globalThis.__countriesDb' }
    return next(specifier, context)
  },
})

const { evaluateAllForOwnAchievements, getOwnAchievements } = await import('../../lib/badges.ts')
const { attendedFacts } = await import('../../lib/goal-facts.ts')
const { buildPassport } = await import('../../lib/passport.ts')
const { ACTIVE_DEFINITIONS } = await import('../../lib/achievements/catalogue.ts')
const { currentQualifyingRecords } = await import('../../lib/achievements/qualifying.ts')
const present = await import('../../lib/achievements/present.ts')

const ME = '00000000-0000-4000-8000-0000000000aa'
const NOW = new Date('2027-01-01T12:00:00Z')
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const KEYS = ['countries_2', 'countries_3', 'countries_4', 'countries_5']

const PLACES = {
  boston: { city: 'Boston', region: 'MA', country: 'US' },
  bostonText: { city: 'Boston, MA', region: null, country: null },
  austin: { city: 'Austin', region: 'Texas', country: 'US' },
  toronto: { city: 'Toronto', region: 'ON', country: 'CA' },
  montreal: { city: 'Montreal', region: 'Quebec', country: 'CA' },
  torontoText: { city: 'Toronto, ON', region: null, country: null },
  london: { city: 'London', region: 'England', country: 'GB' },
  londonNoRegion: { city: 'London', region: null, country: 'GB' },
  paris: { city: 'Paris', region: 'Ile-de-France', country: 'FR' },
  tokyo: { city: 'Tokyo', region: 'Tokyo', country: 'JP' },
  berlin: { city: 'Berlin', region: 'Berlin', country: 'DE' },
  singapore: { city: 'Singapore', region: null, country: 'SG' },
  unset: { city: 'Lisbon', region: null, country: null },
  unnamedUs: { city: 'TBD', region: 'NY', country: 'US' },
  unnamedCa: { city: 'TBD', region: 'BC', country: 'CA' },
}

/** The rows of one member: a show per place, one day apart, at a venue of its own. `over` changes one show. */
function world(places, over = {}) {
  const venues = places.map((place, i) => ({ id: uuid(1000 + i), name: `Hall ${i}`, image_url: null, ...PLACES[place] }))
  const shows = places.map((_, i) => ({
    id: uuid(i + 1), title: null, date_time: `2026-03-${String(i + 1).padStart(2, '0')}T23:00:00Z`, time_local: '19:00', venue: `Hall ${i}`,
    city: venues[i].city, venue_id: venues[i].id, series_id: null, recycled_at: null, status: 'going', ...over[i],
  }))
  return { venues, shows }
}

/** Enough of the client for the evaluator: the member's tables, the filters it uses, and the writers. Records every table it reads. */
function fakeDb({ venues, shows }, held = []) {
  const reads = [], corrections = []
  const store = {
    shows, venues, get user_badges() { return held.map((row) => ({ user_id: ME, ...row })) }, show_lineup: [], show_series: [], legacy_identities: [],
    rsvps: shows.map((show) => ({ id: show.id, show_id: show.id, user_id: ME, name: null, status: show.status })),
  }
  return {
    reads, held, corrections,
    from(table) {
      const params = new URLSearchParams()
      reads.push(table)
      let window = null
      const filter = (op) => (column, value) => { params.append(column, `${op}.${value}`); return query }
      const query = {
        select(columns) { params.set('select', columns); for (const path of embedPaths(columns)) if (path === 'venues') reads.push('venues'); return query },
        order: () => query, overrideTypes: () => query, eq: filter('eq'), is: filter('is'), lt: filter('lt'),
        in(column, values) { params.append(column, `in.(${values.join(',')})`); return query },
        range(from, to) { window = [from, to + 1]; return query },
        then(resolve, reject) {
          const rows = selectRows(store, table, params)
          return Promise.resolve({ data: window ? rows.slice(...window) : rows, error: null, count: rows.length }).then(resolve, reject)
        },
      }
      return query
    },
    async rpc(name, args) {
      if (name === 'read_badge_input_epoch') return { data: 'e1', error: null }
      if (name === 'badge_holds_of') return { data: [], error: null }
      if (name === 'correct_badge_dates') { corrections.push(...args.p_corrections); return { data: 'e2', error: null } }
      if (name === 'award_badges') {
        for (const award of args.p_awards) held.push({ ...award, unlocked_at: NOW.toISOString() })
        return { data: true, error: null }
      }
      return { data: null, error: null }
    },
  }
}

async function evaluate(rows, held) {
  const db = fakeDb(rows, held)
  globalThis.__countriesDb = db
  const { granted, inputs } = await evaluateAllForOwnAchievements(ME, NOW, 'badges')
  const reads = [...db.reads]
  const own = await getOwnAchievements(db, ME, NOW, inputs)
  const passport = buildPassport(attendedFacts({
    userId: ME, now: NOW, lineup: [], venues: new Map(rows.venues.map((venue) => [venue.id, venue])),
    shows: rows.shows.filter((show) => !show.recycled_at).map((show) => ({ ...show, rsvps: [{ user_id: ME, name: null, status: show.status }] })),
  }))
  return { db, reads, own, tiers: granted.filter((key) => key.startsWith('countries_')), count: own.details.figures.countries, passport: passport.totals.countries }
}

test('four tiers at 2, 3, 4 and 5 countries, starting at two', () => {
  const tiers = ACTIVE_DEFINITIONS.filter((d) => d.tier?.track === 'around_the_world')
  assert.deepEqual(tiers.map((d) => [d.key, d.tier.tier, d.tier.threshold, d.name]), [
    ['countries_2', 1, 2, 'Border Crossing'], ['countries_3', 2, 3, 'Stamp Collector'], ['countries_4', 3, 4, 'Frequent Flyer'], ['countries_5', 4, 5, 'Mr. Worldwide'],
  ])
  const names = ACTIVE_DEFINITIONS.filter((d) => d.tier?.track !== 'new_territory').map((d) => d.name.toLowerCase())
  assert.equal(new Set(names).size, names.length, 'no name is used twice')
})

test('1 to 6 countries: each threshold awards its tier, and the count is the Passport\'s', async () => {
  const route = ['boston', 'toronto', 'london', 'paris', 'tokyo', 'berlin']
  for (let n = 1; n <= 6; n++) {
    const result = await evaluate(world(route.slice(0, n)))
    assert.deepEqual(result.tiers, KEYS.slice(0, Math.max(0, n - 1)), `${n} countries`)
    assert.equal(result.count, n)
    assert.equal(result.passport, n)
  }
  const five = await evaluate(world(route))
  const metadata = five.db.held.find((row) => row.badge_key === 'countries_3').metadata
  assert.equal(metadata.achievedOn, '2026-03-03', 'dated by the show that brought the third country')
  assert.deepEqual(metadata.evidence, { shows: [uuid(3)] })
})

test('several cities and spellings in one country are one country', async () => {
  const same = await evaluate(world(['boston', 'austin', 'bostonText', 'boston']))
  assert.deepEqual([same.tiers, same.count, same.passport], [[], 1, 1])
  const two = await evaluate(world(['boston', 'austin', 'toronto', 'montreal', 'torontoText']))
  assert.deepEqual([two.tiers, two.count, two.passport], [['countries_2'], 2, 2])
})

test('a venue saved with only a country counts for it, once with a venue of that country that has a region', async () => {
  const alone = await evaluate(world(['boston', 'singapore']))
  assert.deepEqual([alone.tiers, alone.count, alone.passport], [['countries_2'], 2, 2])
  const both = await evaluate(world(['london', 'londonNoRegion', 'singapore']))
  assert.deepEqual([both.tiers, both.count, both.passport], [['countries_2'], 2, 2])
})

test('a venue without a set country counts for no country and never makes one up', async () => {
  for (const place of ['unset', 'torontoText']) {
    const result = await evaluate(world(['boston', place]))
    assert.deepEqual([result.tiers, result.count, result.passport], [[], 1, 1], place)
  }
  const none = await evaluate(world(['unset', 'bostonText']))
  assert.deepEqual([none.count, none.passport], [0, 0])
})

test('the Passport agrees for a placeholder venue and for venues whose city is not named', async () => {
  const unnamed = await evaluate(world(['unnamedUs', 'unnamedCa']))
  assert.deepEqual([unnamed.tiers, unnamed.count, unnamed.passport], [['countries_2'], 2, 2])
  const placeholder = await evaluate(world(['boston', 'toronto'], { 1: { venue_id: null, venue: 'TBA' } }))
  assert.deepEqual([placeholder.tiers, placeholder.count, placeholder.passport], [[], 1, 1])
})

test('only attended shows count: not Going, not started and removed shows do not', async () => {
  for (const change of [{ status: 'maybe' }, { status: 'not_going' }, { date_time: '2027-06-01T23:00:00Z' }, { recycled_at: '2026-04-01T00:00:00Z' }]) {
    const result = await evaluate(world(['boston', 'toronto'], { 1: change }))
    assert.deepEqual([result.tiers, result.count, result.passport], [[], 1, 1], JSON.stringify(change))
  }
})

test('like every other track, an earned tier stays when attendance is removed; its date is withdrawn and the count falls', async () => {
  const before = await evaluate(world(['boston', 'toronto']))
  assert.deepEqual(before.tiers, ['countries_2'])
  const after = await evaluate(world(['boston', 'toronto'], { 1: { status: 'not_going' } }), before.db.held)
  assert.deepEqual(after.tiers, [])
  assert.ok(after.db.held.some((row) => row.badge_key === 'countries_2'), 'awards are permanent (DEC-118)')
  assert.deepEqual(after.db.corrections.filter((c) => c.badge_key === 'countries_2').map((c) => [c.achievedOn, c.withdraw]), [[null, true]])
  assert.deepEqual([after.count, after.passport], [1, 1])
})

test('no extra read: the venues come joined to the shows, once, with the city', async () => {
  const { reads } = await evaluate(world(['boston', 'toronto']))
  assert.equal(reads.filter((table) => table === 'venues').length, 1)
})

test('the card, Next up, the notification and the community profile state countries', async () => {
  const { own, db } = await evaluate(world(['boston', 'toronto', 'london']))
  const view = present.conceptViews(own.awards, own.details.figures).find((concept) => concept.id === 'around_the_world')
  assert.equal(view.category, 'exploration')
  assert.equal(view.status, 'Highest tier: Stamp Collector · 3 countries')
  assert.equal(view.progress.text, '3 of 4 countries')
  assert.deepEqual(view.tiers.map((tier) => tier.progress?.text ?? null), [null, null, '3 of 4 countries', '3 of 5 countries'])
  const next = present.closestToEarning([view], 1)[0]
  assert.deepEqual([next.name, next.trackName, next.artworkKey], ['Frequent Flyer', 'Around the World', 'countries_4'])
  const tiers = own.awards.filter((award) => award.tier?.track === 'around_the_world')
  assert.deepEqual(present.notificationItems(tiers).map((item) => [item.name, item.accomplishment]), [['Stamp Collector', '3 countries']])
  assert.deepEqual(present.profileEntries(tiers).map((entry) => [entry.name, entry.description]), [['Stamp Collector', '3 countries']])
  // An award without recorded evidence lists the countries by name.
  const legacy = present.toAwards([{ ...db.held.find((row) => row.badge_key === 'countries_2'), metadata: null }])
  const show = (n, countryKey) => ({ id: uuid(n), startsAt: `2026-03-0${n}T23:00:00Z`, date: `2026-03-0${n}`, time: null, venueKey: `venue:${n}`, venueId: null, cityKey: null, countryKey, groupId: null, groupType: null, artists: [], going: new Set([ME]) })
  const input = { userId: ME, shows: [show(1, 'US'), show(2, 'US'), show(3, 'CA'), show(4, null)], groups: new Map(), merch: [] }
  assert.deepEqual(currentQualifyingRecords(input, legacy), { 'countries_2|': [{ label: 'United States', count: 2 }, { label: 'Canada', count: 1 }] })
})
