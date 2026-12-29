// Historical achieved dates: pure rules and correction planning with synthetic fixtures only. The database side of
// corrections (MIG-042) is in tests/db/features/achieved-dates-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { ACTIVE_DEFINITIONS } = await import('../../lib/achievements/catalogue.ts')
const { qualifications, LEGACY_PREFIX } = await import('../../lib/achievements/rules.ts')
const { currentQualifyingRecords } = await import('../../lib/achievements/qualifying.ts')
const { goingPeople } = await import('../../lib/achievements/going.ts')
const { dateCorrections, dateDifferences, datedRecordsOnly, datingReport, ruleOf, CORRECTION_BATCH } = await import('../../lib/achievements/corrections.ts')
const { toAwards } = await import('../../lib/achievements/present.ts')

const ME = '00000000-0000-4000-8000-0000000000aa'
let n = 0
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
/** yyyy-MM-dd plus whole days, on the plain calendar (independent of the rules' own helpers). */
const plus = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const show = (date, extra = {}) => ({
  id: uid(), startsAt: `${date}T23:00:00Z`, date, time: '20:00', venueKey: null, venueId: null, cityKey: null,
  groupId: null, groupType: null, artists: [], going: new Set([ME]), ...extra,
})
const daily = (count, start, extra = () => ({})) => Array.from({ length: count }, (_, i) => show(plus(start, i), extra(i)))
const artist = (key, billing = 'Support', artistId = null) => ({ key: `artist:${key}`, artistId, name: key, billing })
const item = (purchaseDate, extra = {}) => ({
  id: uid(), artistKey: null, artistId: null, spotifyId: null, signed: false, limited: false, custom: false, purchaseDate, ...extra,
})
const run = ({ shows = [], merch = [], groups = new Map() }) => qualifications({ userId: ME, shows, groups, merch })
/** The evaluator's correction context for one input: qualifications from dated records only, and the secrets it covered. */
const contextOf = ({ shows = [], merch = [], groups = new Map() }, secrets = []) =>
  ({ datedOnly: qualifications(datedRecordsOnly({ userId: ME, shows, groups, merch })), secrets: new Set(secrets) })
/** dateCorrections exactly as the evaluator calls it. */
const correct = (input, held, secrets) => dateCorrections(run(input), held, contextOf(input, secrets))
/** What the records say besides, as a preview reads it. Never written. */
const differ = (input, held, secrets) => dateDifferences(run(input), held, contextOf(input, secrets))
const editions = (qs, key) => qs.filter((q) => q.key === key).map((q) => `${q.scopeYear ?? 'life'}@${q.achievedOn}`).sort()
const normal = (qs) => JSON.stringify([...qs].sort((a, b) => `${a.key}|${a.scopeYear}`.localeCompare(`${b.key}|${b.scopeYear}`)))

// ---- Every definition, the expected date, identically on repeated and reordered input --------------------
const RECURRING = '10000000-0000-4000-8000-000000000001'
const histories = (() => {
  const h = {}
  const counts = daily(250, '2020-01-01')
  for (const [key, nth] of [['first_show', 1], ['shows_5', 5], ['shows_10', 10], ['shows_25', 25], ['shows_50', 50], ['shows_100', 100], ['shows_250', 250]]) {
    h[key] = [{ shows: counts }, [`life@${plus('2020-01-01', nth - 1)}`]]
  }
  // Five new artists a night: the Nth distinct artist arrives on night ceil(N / 5).
  const discovery = daily(200, '2019-01-01', (i) => ({ artists: Array.from({ length: 5 }, (_, k) => artist(`d${i * 5 + k}`)) }))
  for (const [key, count] of [['diverse_taste_5', 5], ['diverse_taste', 25], ['diverse_taste_50', 50], ['diverse_taste_100', 100],
    ['diverse_taste_250', 250], ['diverse_taste_500', 500], ['diverse_taste_1000', 1000]]) {
    h[key] = [{ shows: discovery }, [`life@${plus('2019-01-01', Math.ceil(count / 5) - 1)}`]]
  }
  const venues = daily(100, '2018-01-01', (i) => ({ venueKey: `venue:${i}` }))
  for (const [key, count] of [['venue_explorer', 10], ['venue_collector', 25], ['venue_master', 50], ['venues_100', 100]]) {
    h[key] = [{ shows: venues }, [`life@${plus('2018-01-01', count - 1)}`]]
  }
  const cities = daily(10, '2017-03-01', (i) => ({ cityKey: `city:${i}` }))
  h.cities_5 = [{ shows: cities }, ['life@2017-03-05']]
  h.cities_10 = [{ shows: cities }, ['life@2017-03-10']]
  // One country for four nights, then a new one each night: the second country arrives on night 5.
  const countries = daily(8, '2016-03-01', (i) => ({ venueKey: `venue:c${i}`, countryKey: ['US', 'US', 'US', 'US', 'CA', 'GB', 'FR', 'JP'][i] }))
  for (const [key, night] of [['countries_2', 5], ['countries_3', 6], ['countries_4', 7], ['countries_5', 8]]) {
    h[key] = [{ shows: countries }, [`life@${plus('2016-03-01', night - 1)}`]]
  }
  h.yearly_warrior = [{ shows: daily(12, '2021-03-01') }, ['2021@2021-03-12']]
  // The recurring artist on nights 1, 3, 4, 6 and 7: the third is night 4, the fifth night 7.
  const recurring = daily(7, '2022-01-01', (i) => ({ artists: [1, 3, 4, 6, 7].includes(i + 1) ? [artist('rec', 'Support', RECURRING)] : [artist(`o${i}`)] }))
  h.artist_devotee = [{ shows: recurring }, ['life@2022-01-07']]
  h.artist_fan = [{ shows: recurring }, ['2022@2022-01-04']]
  h.headliner_collector = [{ shows: daily(10, '2022-05-01', (i) => ({ artists: [artist(`h${i}`, 'Headliner')] })) }, ['2022@2022-05-10']]
  h.local_champion = [{ shows: daily(10, '2022-06-01', (i) => ({ artists: [artist(`l${i}`, 'Local')] })) }, ['2022@2022-06-10']]
  h.then_and_now = [{ shows: [show('2020-03-01', { artists: [artist('t', 'Headliner', RECURRING)] }), show('2025-03-01', { artists: [artist('t', 'Headliner', RECURRING)] })] }, ['life@2025-03-01']]
  h.moved_up = [{ shows: [show('2023-01-01', { artists: [artist('m', 'Support', RECURRING)] }), show('2023-02-01', { artists: [artist('m', 'Headliner', RECURRING)] })] }, ['life@2023-02-01']]
  h.venue_regular = [{ shows: daily(5, '2023-04-01', () => ({ venueKey: 'venue:home' })) }, ['2023@2023-04-05']]
  h.city_hopper = [{ shows: daily(3, '2023-05-01', (i) => ({ cityKey: `city:h${i}` })) }, ['2023@2023-05-03']]
  h.home_turf = [{ shows: daily(10, '2023-06-01', () => ({ cityKey: 'city:home' })) }, ['2023@2023-06-10']]
  h.festival_debut = [{ shows: [show('2024-01-05'), show('2024-07-01', { groupId: 'g-fest', groupType: 'festival' })] }, ['life@2024-07-01']]
  const fest = [show('2024-07-01', { groupId: 'g-fest', groupType: 'festival' }), show('2024-07-02', { groupId: 'g-fest', groupType: 'festival' })]
  h.festival_finisher = [{ shows: fest, groups: new Map([['g-fest', { dates: ['2024-07-01', '2024-07-02'], hasFuture: false }]]) }, ['2024@2024-07-02']]
  h.on_the_road = [{ shows: [show('2024-08-01', { groupId: 'g-tour', groupType: 'tour' }), show('2024-08-09', { groupId: 'g-tour', groupType: 'tour' })] }, ['2024@2024-08-09']]
  const streak = daily(3, '2024-05-01')
  h.back_to_back_v2 = [{ shows: streak }, ['2024@2024-05-02']]
  h.marathon = [{ shows: streak }, ['2024@2024-05-03']]
  h.three_in_a_week_v2 = [{ shows: [show('2024-05-01'), show('2024-05-04'), show('2024-05-07')] }, ['2024@2024-05-07']]
  // 2026-01-02 is a Friday.
  h.weekend_warrior = [{ shows: ['2026-01-02', '2026-01-03', '2026-01-04', '2026-01-06', '2026-01-09', '2026-01-10'].map((d) => show(d)) }, ['2026@2026-01-10']]
  h.monthly_streak_3 = [{ shows: [show('2024-01-15'), show('2024-02-15'), show('2024-03-15')] }, ['2024@2024-03-15']]
  h.night_owl = [{ shows: [show('2024-09-01', { time: '21:59' }), show('2024-09-02', { time: '22:00' })] }, ['2024@2024-09-02']]
  h.early_bird_v2 = [{ shows: [show('2024-09-03', { time: '15:00', groupType: 'festival', groupId: 'g-fest' }), show('2024-09-04', { time: '15:59' })] }, ['2024@2024-09-04']]
  h.doubleheader = [{ shows: [show('2024-10-01'), show('2024-10-02'), show('2024-10-02', { startsAt: '2024-10-03T01:00:00Z' })] }, ['2024@2024-10-02']]
  h.twelve_months = [{ shows: Array.from({ length: 12 }, (_, m) => show(`2023-${String(m + 1).padStart(2, '0')}-15`)) }, ['2023@2023-12-15']]
  h.new_years_eve = [{ shows: [show('2023-12-30'), show('2023-12-31')] }, ['2023@2023-12-31']]
  const friend = '00000000-0000-4000-8000-0000000000f1'
  const together = daily(10, '2025-02-01', () => ({ going: new Set([ME, friend]) }))
  h.dynamic_duo = [{ shows: together }, ['life@2025-02-05']]
  h.inseparable = [{ shows: together }, ['life@2025-02-10']]
  const crew = daily(6, '2025-03-01', (i) => ({ going: new Set([ME, `00000000-0000-4000-8000-0000000000c${i}`]) }))
  h.the_crew = [{ shows: crew }, ['life@2025-03-05']]
  h.social_butterfly = [{ shows: crew }, ['2025@2025-03-06']]
  h.solo_adventurer = [{ shows: [show('2025-04-01', { going: new Set([ME, friend]) }), show('2025-04-02')] }, ['2025@2025-04-02']]
  h.squad_goals = [{ shows: [show('2025-04-03', { going: new Set([ME, 'a', 'b', 'c', 'd']) }), show('2025-04-04', { going: new Set([ME, 'a', 'b', 'c', 'd', 'e']) })] }, ['2025@2025-04-04']]
  const items = Array.from({ length: 50 }, (_, i) => item(plus('2025-01-01', i)))
  for (const [key, nth] of [['first_merch', 1], ['merch_10', 10], ['merch_25', 25], ['merch_50', 50]]) h[key] = [{ merch: items }, [`life@${plus('2025-01-01', nth - 1)}`]]
  const signed = [item('2025-06-01'), ...Array.from({ length: 5 }, (_, i) => item(plus('2025-06-02', i), { signed: true }))]
  h.merch_signed = [{ merch: signed }, ['life@2025-06-02']]
  h.merch_signed_5 = [{ merch: signed }, ['life@2025-06-06']]
  const variety = Array.from({ length: 10 }, (_, i) => item(plus('2025-07-01', i), { artistKey: `artist:v${i}` }))
  h.merch_artist_variety = [{ merch: variety }, ['life@2025-07-05']]
  h.merch_artist_variety_10 = [{ merch: variety }, ['life@2025-07-10']]
  h.merch_limited = [{ merch: [item('2025-08-01'), item('2025-08-02', { limited: true })] }, ['life@2025-08-02']]
  h.merch_custom = [{ merch: [item('2025-08-03', { custom: true })] }, ['life@2025-08-03']]
  return h
})()

const reversed = ({ shows = [], merch = [], groups = new Map() }) => ({
  shows: [...shows].reverse().map((s) => ({ ...s, going: new Set([...s.going].reverse()), artists: [...s.artists].reverse() })),
  merch: [...merch].reverse(),
  groups: new Map([...groups].reverse()),
})

test('every active definition has a history giving its expected date, identically on repeated and reordered input', () => {
  // Show Tracker Expert is awarded by Explore Show Tracker (MIG-097), never by the evaluator, so it has no attendance history.
  assert.deepEqual(Object.keys(histories).sort(), ACTIVE_DEFINITIONS.map((d) => d.key).filter((key) => key !== 'show_tracker_expert').sort(), 'one history per evaluated definition')
  for (const [key, [input, expected]] of Object.entries(histories)) {
    const first = run(input)
    assert.deepEqual(editions(first, key), expected, key)
    assert.equal(normal(run(input)), normal(first), `${key}: repeated`)
    assert.equal(normal(run(reversed(input))), normal(first), `${key}: reordered`)
  }
})

// ---- Insufficient evidence yields no date, never a recording date ----------------------------------------
test('insufficient evidence gives no date; an undated item without an artist no longer hides artist variety', () => {
  assert.deepEqual(editions(run({ merch: [item('2025-01-01'), item(null)] }), 'first_merch'), ['life@null'])
  // Gap 3: only items that name an artist decide whether artist variety is dated.
  const variety = Array.from({ length: 5 }, (_, i) => item(plus('2025-07-01', i), { artistKey: `artist:v${i}` }))
  assert.deepEqual(editions(run({ merch: [...variety, item(null)] }), 'merch_artist_variety'), ['life@2025-07-05'])
  assert.deepEqual(editions(run({ merch: [...variety, item(null, { artistKey: 'artist:v9' })] }), 'merch_artist_variety'), ['life@null'])
  // A show without a listed time is not a late show: no award, and certainly no recording date.
  assert.deepEqual(editions(run({ shows: [show('2024-09-02', { time: null })] }), 'night_owl'), [])
  // An undated qualification whose dated records still give the stored date is a temporary lack of evidence: kept.
  const held = [{ badge_key: 'first_merch', scope_year: null, unlocked_at: '2025-03-01T00:00:00Z', metadata: { v: 1, achievedOn: '2025-01-01', evidence: {}, rule: 'first_merch@1', origin: 'merch' } }]
  assert.deepEqual(correct({ merch: [item('2025-01-01'), item(null)] }, held), [])
  assert.deepEqual(correct({ merch: [item(null)] }, [{ ...held[0], metadata: null }]), [], 'a legacy award with no supported date stays undated')
})

// ---- Claim and sign-in order -------------------------------------------------------------------------------
test('unclaimed attendees count once through the pinned identity, whatever the claim order', () => {
  const ALEX = '00000000-0000-4000-8000-00000000a1e0'
  const shows = daily(6, '2026-02-01', () => ({}))
  const ids = { alex: uid(), sam: uid(), kai: uid(), ren: uid(), jo: uid() }
  const legacy = Object.keys(ids)
  // Every show: me plus the five legacy names; the last show also has an RSVP whose name no identity covers.
  const rows = (claims) => shows.flatMap((s, i) => [
    { id: uid(), show_id: s.id, user_id: ME, name: null },
    ...legacy.map((name) => ({ id: uid(), show_id: s.id, user_id: claims[name] && claims.rowsMoved ? claims[name] : null, name: claims[name] && claims.rowsMoved ? null : name })),
    ...(i === 5 ? [{ id: uid(), show_id: s.id, user_id: null, name: 'Never Seeded' }] : []),
  ])
  const identities = (claims) => legacy.map((name) => ({ id: ids[name], legacy_name: name, user_id: claims[name] ?? null }))
  const evaluate = (claims) => {
    const going = goingPeople(rows(claims), identities(claims))
    return run({ shows: shows.map((s) => ({ ...s, going: new Set([ME, ...going.get(s.id).people]), unnamedGoing: going.get(s.id).unnamed })) })
  }
  const social = (qs) => normal(qs.filter((q) => ['dynamic_duo', 'inseparable', 'the_crew', 'solo_adventurer', 'squad_goals', 'social_butterfly'].includes(q.key))
    .map(({ key, scopeYear, achievedOn }) => ({ key, scopeYear, achievedOn })))
  const nobody = evaluate({})
  const claimedLeftover = evaluate({ alex: ALEX }) // claimed, but this history's rows still carry the name (leftovers)
  const claimedMoved = evaluate({ alex: ALEX, rowsMoved: true }) // claimed and the rows moved to the account
  assert.equal(social(claimedLeftover), social(nobody))
  assert.equal(social(claimedMoved), social(nobody))
  assert.deepEqual(editions(nobody, 'squad_goals'), ['2026@2026-02-01'], 'five unclaimed friends make six people')
  assert.deepEqual(editions(nobody, 'dynamic_duo'), ['life@2026-02-05'])
  assert.deepEqual(editions(nobody, 'the_crew'), ['life@2026-02-01'])
  assert.deepEqual(editions(nobody, 'solo_adventurer'), [], 'never solo with others present')

  // A claimed person with both an account RSVP and a leftover named RSVP on one show is one person.
  const s = show('2026-03-01')
  const going = goingPeople([
    { id: uid(), show_id: s.id, user_id: ME, name: null },
    { id: uid(), show_id: s.id, user_id: ALEX, name: null },
    { id: uid(), show_id: s.id, user_id: null, name: 'alex' },
  ], [{ id: ids.alex, legacy_name: 'alex', user_id: ALEX }])
  assert.deepEqual([...going.get(s.id).people].sort(), [ALEX, ME].sort())
  assert.equal(going.get(s.id).unnamed, 0)
  // Names are matched exactly to the pinned identity, never loosely to each other.
  const loose = goingPeople([{ id: uid(), show_id: s.id, user_id: null, name: 'Alex ' }], [{ id: ids.alex, legacy_name: 'alex', user_id: null }])
  assert.deepEqual([...loose.get(s.id).people], [])
  assert.equal(loose.get(s.id).unnamed, 1)
  // An RSVP no identity covers keeps a show from being solo but never forms a pair, a crew or a butterfly.
  const unnamedOnly = run({ shows: daily(6, '2026-04-01', () => ({ unnamedGoing: 1 })) })
  assert.deepEqual(editions(unnamedOnly, 'solo_adventurer'), [])
  assert.deepEqual(editions(unnamedOnly, 'dynamic_duo'), [])
  assert.deepEqual(editions(unnamedOnly, 'the_crew'), [])
})

test('the award detail names members and only counts people who have no account yet', () => {
  const friend = '00000000-0000-4000-8000-0000000000f1'
  const legacyPerson = `${LEGACY_PREFIX}00000000-0000-4000-8000-0000000000e1`
  const shows = daily(5, '2026-05-01', () => ({ going: new Set([ME, friend, legacyPerson]) }))
  const input = { userId: ME, shows, groups: new Map(), merch: [] }
  const awards = toAwards([{ badge_key: 'dynamic_duo', scope_year: null, unlocked_at: '2026-05-06T00:00:00Z', metadata: null }])
  const records = currentQualifyingRecords(input, awards)
  const list = Object.values(records)[0]
  assert.deepEqual(list.map((record) => ('id' in record ? record.id : record.label)), [friend, '1 person without an account yet'])
  assert.ok(!JSON.stringify(records).includes(LEGACY_PREFIX), 'no legacy identity leaves the evaluator')
})

// ---- Corrections -------------------------------------------------------------------------------------------
const v1 = (achievedOn, extra = {}) => ({ v: 1, achievedOn, evidence: { shows: ['x'] }, rule: 'r', origin: 'badges', ...extra })
test('an earned date stays as it was first recorded, whatever the records say later', () => {
  const nights = daily(5, '2026-01-10')
  const held = [{ badge_key: 'shows_5', scope_year: null, unlocked_at: '2026-01-14T20:00:00Z', metadata: v1('2026-01-14') }]
  // An older show entered, a night moved to another day, a night removed or no longer attended, everything gone.
  const corrected = { 'back-dated': [show('2025-06-01'), ...nights], moved: [...nights.slice(0, 4), show('2026-03-01')], removed: nights.slice(0, 4), gone: [] }
  for (const [why, shows] of Object.entries(corrected)) assert.deepEqual(correct({ shows }, held), [], why)
  assert.deepEqual(Object.entries(corrected).map(([why, shows]) => [why, differ({ shows }, held).map((c) => c.achievedOn)]),
    [['back-dated', ['2026-01-13']], ['moved', ['2026-03-01']], ['removed', [null]], ['gone', [null]]], 'a preview can still tell the difference')
})

test('moving a show between groups leaves the dates of the badges its old group earned', () => {
  const days = ['2024-07-01', '2024-07-02']
  const fest = days.map((date) => show(date, { groupId: 'g', groupType: 'festival' }))
  const groups = (dates) => new Map([['g', { dates, hasFuture: false }]])
  const awards = (input, keys) => run(input).filter((q) => keys.includes(q.key)).map((q) => ({ badge_key: q.key, scope_year: q.scopeYear, unlocked_at: '2024-07-03T12:00:00Z', metadata: v1(q.achievedOn) }))
  const festival = awards({ shows: fest, groups: groups(days) }, ['festival_debut', 'festival_finisher'])
  assert.deepEqual(festival.map((row) => row.metadata.achievedOn).sort(), ['2024-07-01', '2024-07-02'])
  const alone = (day) => ({ ...day, groupId: null, groupType: null })
  // A day leaves, both days leave, and another day that was held joins.
  assert.deepEqual(correct({ shows: [alone(fest[0]), fest[1]], groups: groups([days[1]]) }, festival), [])
  assert.deepEqual(correct({ shows: fest.map(alone) }, festival), [])
  assert.deepEqual(correct({ shows: fest, groups: groups([...days, '2024-07-03']) }, festival), [])
  const nights = ['2024-08-01', '2024-08-09'].map((date) => show(date, { groupId: 't', groupType: 'tour' }))
  const tour = awards({ shows: nights }, ['on_the_road'])
  assert.equal(tour.length, 1)
  assert.deepEqual(correct({ shows: [nights[0], alone(nights[1])] }, tour), [])
  // Early Bird counts outside a festival only: an afternoon show that becomes a festival day keeps the badge's date.
  const afternoon = show('2024-09-04', { time: '15:00' })
  const early = awards({ shows: [afternoon] }, ['early_bird_v2'])
  assert.equal(early.length, 1)
  assert.deepEqual(correct({ shows: [{ ...afternoon, groupId: 'g', groupType: 'festival' }] }, early), [])
})

test('an award without a date gains its first one, with only the date, evidence and rule', () => {
  const nights = daily(5, '2026-01-10')
  const [first, ...rest] = correct({ shows: nights }, [{ badge_key: 'shows_5', scope_year: null, unlocked_at: '2026-01-14T20:00:00Z', metadata: v1(null) }])
  assert.deepEqual(rest, [])
  assert.deepEqual(first, { badge_key: 'shows_5', scope_year: null, achievedOn: '2026-01-14', evidence: { shows: [nights[4].id] }, rule: ruleOf('shows_5') }, 'never a recorded date, owner or origin')
})

test('what is never corrected, and the order corrections are sent in', () => {
  const shows = daily(12, '2026-01-01', (i) => ({ time: i === 3 ? '15:00' : '20:00' }))
  const all = run({ shows })
  const held = [
    // Legacy rows gain a date (the database marks them as backfill, so they are never announced).
    { badge_key: 'yearly_warrior', scope_year: 2026, unlocked_at: '2026-02-01T00:00:00Z', metadata: null },
    { badge_key: 'first_show', scope_year: null, unlocked_at: '2026-02-01T00:00:00Z', metadata: { legacy: true } },
    // Superseded and retired keys are never matched to a successor's qualification.
    { badge_key: 'early_bird', scope_year: 2026, unlocked_at: '2026-02-01T00:00:00Z', metadata: v1('2026-03-01') },
    { badge_key: 'big_spender', scope_year: null, unlocked_at: '2026-02-01T00:00:00Z', metadata: v1('2026-03-01') },
    // An edition that no longer qualifies keeps the award and its date; another year's edition is a different edition.
    { badge_key: 'shows_250', scope_year: null, unlocked_at: '2026-02-01T00:00:00Z', metadata: v1('2026-03-01') },
    { badge_key: 'yearly_warrior', scope_year: 2025, unlocked_at: '2025-12-01T00:00:00Z', metadata: null },
  ]
  const context = contextOf({ shows })
  assert.deepEqual(dateCorrections(all, held, context).map((c) => `${c.badge_key}|${c.scope_year}|${c.achievedOn}`), ['first_show|null|2026-01-01', 'yearly_warrior|2026|2026-01-12'],
    'the 2026 date is never given to the 2025 award')
  assert.deepEqual(dateCorrections(all, [...held].reverse(), context), dateCorrections(all, held, context), 'the same list whatever order awards were read in')
  assert.equal(CORRECTION_BATCH, 1000, 'the database function accepts at most 1000 per call')
})

// ---- What a preview tells: temporary lack of evidence versus a date shown to be unsupported -------
test('a difference is told only where the dated records contradict the stored date, and none of it is written', () => {
  const unwritten = []
  const told = (input, held, secrets) => { unwritten.push(...correct(input, held, secrets)); return differ(input, held, secrets) }
  const merchHeld = (achievedOn, key = 'first_merch') => [{ badge_key: key, scope_year: null, unlocked_at: '2025-06-01T00:00:00Z', metadata: v1(achievedOn, { origin: 'merch' }) }]

  // Temporary: the dated items still give 2025-01-10 for the tenth item; an eleventh item awaits its purchase date.
  const ten = Array.from({ length: 10 }, (_, i) => item(plus('2025-01-01', i)))
  const pending = { merch: [...ten, item(null)] }
  assert.deepEqual(editions(run(pending), 'merch_10'), ['life@null'], 'the rules alone give no date')
  assert.deepEqual(told(pending, merchHeld('2025-01-10', 'merch_10')), [], 'kept: nothing contradicts it')
  // Once dated, the rules confirm it or give a known earlier date.
  assert.deepEqual(told({ merch: [...ten, item('2025-01-10')] }, merchHeld('2025-01-10', 'merch_10')), [], 'confirmed')
  assert.deepEqual(told({ merch: [...ten, item('2025-01-03')] }, merchHeld('2025-01-10', 'merch_10')).map((c) => c.achievedOn), ['2025-01-09'])

  // Demonstrated: the only dated evidence had its purchase date cleared (a mistyped date the member removed).
  const cleared = { merch: [item(null)] }
  const [withdrawn] = told(cleared, merchHeld('2015-01-01'))
  assert.deepEqual({ ...withdrawn, evidence: Object.keys(withdrawn.evidence) },
    { badge_key: 'first_merch', scope_year: null, achievedOn: null, evidence: ['merch'], rule: ruleOf('first_merch'), withdraw: true },
    'told with its representative evidence')
  // Demonstrated: the dated records now give a different date, and an undated item could be earlier still.
  assert.equal(told({ merch: [item(null), item('2025-03-01')] }, merchHeld('2025-01-01'))[0]?.withdraw, true)

  // Shows: an edition that no longer qualifies (an RSVP withdrawn) supports no date. An award without one gains it from restored records.
  const nights = daily(5, '2026-01-10')
  const showsHeld = [{ badge_key: 'shows_5', scope_year: null, unlocked_at: '2026-01-15T00:00:00Z', metadata: v1('2026-01-14') }]
  assert.deepEqual(told({ shows: nights.slice(0, 4) }, showsHeld).map((c) => [c.achievedOn, c.withdraw, c.evidence]), [[null, true, {}]])
  const undated = [{ ...showsHeld[0], metadata: { ...showsHeld[0].metadata, achievedOn: null, evidence: {} } }]
  assert.deepEqual(correct({ shows: nights }, undated).map((c) => c.achievedOn), ['2026-01-14'])
  assert.deepEqual(correct({ shows: nights.slice(0, 4) }, undated), [])

  // No difference: an award with no stored date, a legacy row, a secret this evaluation did not cover.
  assert.deepEqual(told({}, [{ ...showsHeld[0], metadata: null }, { ...showsHeld[0], metadata: { legacy: true } }]), [])
  const secret = [{ badge_key: 'secret_fixture', scope_year: null, unlocked_at: '2026-01-01T00:00:00Z', metadata: v1('2025-12-01') }]
  assert.deepEqual(told({}, secret), [], 'an archived or unevaluated secret keeps its date')
  assert.equal(told({}, secret, ['secret_fixture'])[0]?.withdraw, true, 'an evaluated secret with no supporting records differs')
  assert.deepEqual(unwritten, [])
})

test('dry run: dated and undated counts per definition, and every date later than the recorded date', () => {
  const input = { shows: daily(5, '2026-01-10'), merch: [item(null)] }
  const all = run(input)
  const report = datingReport(all, [
    { badge_key: 'shows_5', scope_year: null, unlocked_at: '2026-01-01T12:00:00Z', metadata: null },
    { badge_key: 'first_show', scope_year: null, unlocked_at: '2026-02-01T12:00:00Z', metadata: null },
    { badge_key: 'first_merch', scope_year: null, unlocked_at: '2026-02-01T12:00:00Z', metadata: null },
    { badge_key: 'merch_10', scope_year: null, unlocked_at: '2026-02-01T12:00:00Z', metadata: v1('2025-11-11') },
    { badge_key: 'big_spender', scope_year: null, unlocked_at: '2026-02-01T12:00:00Z', metadata: null },
  ], contextOf(input))
  assert.deepEqual(report, [
    { key: 'first_merch', dated: 0, undated: 1, unsupported: 0, laterThanRecorded: [] },
    { key: 'first_show', dated: 1, undated: 0, unsupported: 0, laterThanRecorded: [] },
    { key: 'merch_10', dated: 1, undated: 0, unsupported: 1, laterThanRecorded: [] },
    { key: 'shows_5', dated: 1, undated: 0, unsupported: 0, laterThanRecorded: [[null, '2026-01-14', '2026-01-01']] },
  ], 'a stored date the records no longer support is counted for review, and stays')
  assert.ok(!JSON.stringify(report).includes('evidence'), 'counts and dates only')
})
