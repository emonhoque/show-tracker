// MAINT-12 achievements: the catalogue and its agreement with MIG-040, the eligibility rules on the Eastern calendar,
// and the presentation the Badges page, Home, Recap, profiles and notifications share. Synthetic fixtures only; no
// secret name used here is a real definition.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { chainFile } from '../helpers/database/migration-source.mjs'

const catalogue = await import('../../lib/achievements/catalogue.ts')
const { qualifications, addYears } = await import('../../lib/achievements/rules.ts')
const { currentQualifyingRecords, editionCount, evidenceRecords, recordedEvidence } = await import('../../lib/achievements/qualifying.ts')
const { artistsAtShow, entriesSeen } = await import('../../lib/artist-attendance.ts')
const present = await import('../../lib/achievements/present.ts')
const { showDay } = await import('../../lib/show-calendar.ts')
const { ACTIVE_DEFINITIONS, SUPERSEDED_DEFINITIONS, CONCEPTS, TRACKS, RETIRED_KEYS, FINANCIAL_KEYS, ARTIST_DEPENDENT_KEYS, DEFINITIONS } = catalogue

const MIGRATION = readFileSync(chainFile('20261207230000_badge_redesign.sql'), 'utf8')
/** The migration that last replaced private.badge_registry(), always with its complete list. */
const REGISTRY = readFileSync(new URL('../../supabase/migrations/20261231200000_countries_badges.sql', import.meta.url), 'utf8')

// ---- Catalogue ------------------------------------------------------------------------------------------------------

test('catalogue: 64 active definitions in 39 concepts, nine tracks with 34 tiers, 3 superseded, 7 retired', () => {
  assert.equal(ACTIVE_DEFINITIONS.length, 64)
  assert.equal(CONCEPTS.length, 39)
  assert.equal(TRACKS.length, 9)
  assert.equal(TRACKS.reduce((n, t) => n + t.keys.length, 0), 34)
  assert.equal(present.TIER_TOTAL, 34)
  assert.equal(present.CONCEPT_TOTAL, 39)
  assert.equal(SUPERSEDED_DEFINITIONS.length, 3)
  assert.equal(RETIRED_KEYS.size, 7)
  for (const key of FINANCIAL_KEYS) assert.ok(RETIRED_KEYS.has(key), `${key} is retired`)
  for (const definition of SUPERSEDED_DEFINITIONS) assert.equal(DEFINITIONS[definition.supersededBy].lineage, definition.lineage)
  assert.equal(new Set(ACTIVE_DEFINITIONS.map((d) => d.key)).size, 64)
})

test('catalogue and the latest registry (MIG-103) agree on every key, status, lineage and scope', () => {
  const rows = [...REGISTRY.matchAll(/\('([a-z0-9_]+)', '(active|superseded|retired)', '([a-z0-9_]+)', (?:'(lifetime|year)'|null)\)/g)]
    .map(([, key, status, lineage, scope]) => `${key} ${status} ${lineage} ${scope ?? '-'}`)
  rows.sort()
  const expected = [
    ...ACTIVE_DEFINITIONS.map((d) => `${d.key} active ${d.lineage} ${d.scope}`),
    ...SUPERSEDED_DEFINITIONS.map((d) => `${d.key} superseded ${d.lineage} ${d.scope}`),
    ...[...RETIRED_KEYS].map((key) => `${key} retired ${key} -`),
  ].sort()
  assert.deepEqual(rows, expected)
})

test('the artist-dependent keys revoked by a selection correction agree with the SQL predicate', () => {
  const pattern = new RegExp(/p_key ~ '([^']+)'/.exec(MIGRATION)[1])
  for (const key of [...ACTIVE_DEFINITIONS, ...SUPERSEDED_DEFINITIONS].map((d) => d.key)) {
    assert.equal(pattern.test(key), ARTIST_DEPENDENT_KEYS.includes(key), key)
  }
  assert.ok(!pattern.test('secret_any'), 'secret definitions are matched by their definition row, not the pattern')
})

// ---- Rules ----------------------------------------------------------------------------------------------------------

const ME = 'u-me'
let n = 0
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
/** A show on an Eastern calendar date (the evaluator derives it with showDay). */
const show = (date, extra = {}) => ({
  id: id(), startsAt: `${date}T23:00:00Z`, date, time: '20:00', venueKey: null, venueId: null, cityKey: null,
  groupId: null, groupType: null, artists: [], going: new Set([ME]), ...extra,
})
const run = (shows, extra = {}) => qualifications({ userId: ME, shows, groups: new Map(), merch: [], ...extra })
const editions = (qs, key) => qs.filter((q) => q.key === key).map((q) => `${q.scopeYear ?? 'life'}@${q.achievedOn}`).sort()

test('Eastern calendar: a late show on 31 December UTC-crossing stays in the old year, including across DST changes', () => {
  assert.equal(showDay('2026-01-01T03:30:00Z'), '2025-12-31')
  assert.equal(showDay('2026-03-08T06:30:00Z'), '2026-03-08', 'after the spring change (EDT, UTC-4)')
  assert.equal(showDay('2026-03-08T04:30:00Z'), '2026-03-07', 'before the spring change (EST, UTC-5)')
  assert.equal(showDay('2026-11-01T05:30:00Z'), '2026-11-01')
  const eve = run([show(showDay('2026-01-01T03:30:00Z'))])
  assert.deepEqual(editions(eve, 'new_years_eve'), ['2025@2025-12-31'])
})

test('R-02: consecutive nights across 31 December are credited to the year they complete', () => {
  const qs = run([show('2025-12-31'), show('2026-01-01'), show('2026-01-02')])
  assert.deepEqual(editions(qs, 'back_to_back_v2'), ['2026@2026-01-01'])
  assert.deepEqual(editions(qs, 'marathon'), ['2026@2026-01-02'])
})

test('R-06: Then and Now needs five calendar years; 29 February maps to 28 February', () => {
  assert.equal(addYears('2024-02-29', 5), '2029-02-28')
  assert.equal(addYears('2024-02-29', 4), '2028-02-29')
  const artist = { key: 'artist:a', artistId: '10000000-0000-4000-8000-000000000001', name: 'Fixture', billing: 'Headliner' }
  const early = run([show('2020-02-29', { artists: [artist] }), show('2025-02-27', { artists: [artist] })])
  assert.deepEqual(editions(early, 'then_and_now'), [])
  const onTime = run([show('2020-02-29', { artists: [artist] }), show('2025-02-28', { artists: [artist] })])
  assert.deepEqual(editions(onTime, 'then_and_now'), ['life@2025-02-28'])
  assert.equal(onTime.find((q) => q.key === 'then_and_now').evidence.artist, artist.artistId)
})

test('R-04: On the Road needs two new tour dates per edition; the first pair may cross the year; credited dates are never reused', () => {
  const tour = 'g-tour'
  const t = (date) => show(date, { groupId: tour, groupType: 'tour' })
  assert.deepEqual(editions(run([t('2025-12-30')]), 'on_the_road'), [], 'one date is not enough')
  assert.deepEqual(editions(run([t('2025-12-30'), t('2026-01-02')]), 'on_the_road'), ['2026@2026-01-02'], 'credited to the year the pair completes')
  const reused = run([t('2025-12-30'), t('2026-01-02'), t('2027-01-05')])
  assert.deepEqual(editions(reused, 'on_the_road'), ['2026@2026-01-02'], 'a 2027 date cannot pair with an already credited 2026 date')
  const two = run([t('2025-12-30'), t('2026-01-02'), t('2027-01-05'), t('2027-01-06')])
  assert.deepEqual(editions(two, 'on_the_road'), ['2026@2026-01-02', '2027@2027-01-06'])
  const sameDay = run([t('2026-05-01'), show('2026-05-01', { groupId: tour, groupType: 'tour', startsAt: '2026-05-02T02:00:00Z' })])
  assert.deepEqual(editions(sameDay, 'on_the_road'), [], 'two shows on one date are one tour date')
})

test('weekend nights are Friday, Saturday and Sunday on the Eastern calendar; Night Owl reads the listed time', () => {
  // 2026-01-02 is a Friday.
  const weekend = ['2026-01-02', '2026-01-03', '2026-01-04', '2026-01-09', '2026-01-10'].map((d) => show(d))
  assert.deepEqual(editions(run(weekend), 'weekend_warrior'), ['2026@2026-01-10'])
  assert.deepEqual(editions(run([...weekend.slice(0, 4), show('2026-01-13')]), 'weekend_warrior'), [], 'a Tuesday does not count')
  assert.deepEqual(editions(run([show('2026-02-01', { time: '22:00' })]), 'night_owl'), ['2026@2026-02-01'])
  assert.deepEqual(editions(run([show('2026-02-01', { time: '21:59' })]), 'night_owl'), [])
})

test('evidence is representative and bounded, and never names another member', () => {
  const others = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']
  const shows = Array.from({ length: 14 }, (_, i) => show(`2026-0${(i % 9) + 1}-1${i % 9}`, { going: new Set([ME, ...others]) }))
  const qs = run(shows)
  for (const q of qs) {
    assert.ok((q.evidence.shows ?? []).length <= 10, q.key)
    assert.ok(!JSON.stringify(q.evidence).match(/"m\d"/), `${q.key} names no member`)
  }
  assert.ok(qs.some((q) => q.key === 'inseparable'), 'co-attendance is still recognised')
})

test('merch thresholds use purchase dates only when every qualifying item has one; quantity is not multiplied', () => {
  const item = (purchaseDate, extra = {}) => ({ id: id(), artistKey: null, artistId: null, spotifyId: null, signed: false, limited: false, custom: false, purchaseDate, ...extra })
  const dated = run([], { merch: [item('2026-03-01'), item('2026-01-01')] })
  assert.deepEqual(editions(dated, 'first_merch'), ['life@2026-01-01'])
  const undated = run([], { merch: [item('2026-03-01'), item(null)] })
  assert.deepEqual(editions(undated, 'first_merch'), ['life@null'], 'no reliable date: none is invented')
})

test('secret attendance is per year for a yearly definition; its merch twin is lifetime', () => {
  const spotifyId = 'spFixtureAAAAAAAAAAAAA'
  const artist = { key: 'artist:s', artistId: '10000000-0000-4000-8000-000000000002', name: 'Fixture', billing: 'Support', spotifyId }
  const qs = run([show('2025-06-01', { artists: [artist] }), show('2026-06-01', { artists: [artist] }), show('2026-07-01', { artists: [artist] })], {
    secrets: [{ key: 'secret_fixture_one', spotifyId, scope: 'year' }],
    merch: [{ id: id(), artistKey: null, artistId: null, spotifyId, signed: false, limited: false, custom: false, purchaseDate: '2024-01-01' }],
  })
  assert.deepEqual(editions(qs, 'secret_fixture_one'), ['2025@2025-06-01', '2026@2026-06-01'])
  assert.deepEqual(editions(qs, 'secret_merch_fixture_one'), ['life@2024-01-01'])
})

// ---- Presentation -------------------------------------------------------------------------------------------------

const row = (badge_key, scope_year = null, unlocked_at = '2026-05-01T12:00:00Z', metadata = null) => ({ badge_key, scope_year, unlocked_at, metadata })
const v1 = (achievedOn, origin = 'badges') => ({ v: 1, achievedOn, evidence: {}, rule: 1, origin })

test('stored rows: retired, financial and unknown keys never appear; a superseded award shows under its successor; one edition each', () => {
  const awards = present.toAwards([
    row('merch_whale'), row('cost_tracker'), row('first_concert'), row('not_a_key'),
    row('back_to_back', 2025, '2025-06-01T00:00:00Z'), row('back_to_back_v2', 2025, '2026-06-01T00:00:00Z'), row('back_to_back_v2', 2026),
  ])
  assert.deepEqual(awards.map((a) => `${a.key}|${a.scopeYear}`).sort(), ['back_to_back_v2|2026', 'back_to_back|2025'])
  const old = awards.find((a) => a.key === 'back_to_back')
  assert.equal(old.superseded, true)
  assert.equal(old.name, DEFINITIONS.back_to_back_v2.name)
  assert.equal(old.recordedAt, '2025-06-01T00:00:00Z')
  assert.equal(present.artworkKeyOf(old), 'back_to_back_v2')
  assert.equal(present.conceptViews(awards, null).find((concept) => concept.id === 'back_to_back').requirement,
    DEFINITIONS.back_to_back_v2.requirement)
  for (const definition of SUPERSEDED_DEFINITIONS) {
    assert.equal(definition.requirement, DEFINITIONS[definition.supersededBy].requirement)
  }
})

test('totals: awards count tiers, yearly editions and earned secret editions, never retired rows', () => {
  const secrets = new Map([['secret_fixture_one', { kind: 'artist', name: 'Fixture Secret', description: 'Synthetic.', scope: 'year' }]])
  const awards = present.toAwards([
    row('first_show'), row('shows_5'), row('yearly_warrior', 2025), row('yearly_warrior', 2026), row('merch_big_spender'),
    row('secret_fixture_one', 2025), row('secret_fixture_one', 2026), row('secret_unknown_fx'),
  ], secrets)
  assert.deepEqual(present.collectionTotals(awards), {
    discovered: 2, conceptTotal: 39, awards: 6, tiers: 2, tierTotal: 34, secretsDiscovered: 1,
  })
})

test('locked secrets stay confidential: no concept card, no row without its definition, no row of the wrong scope', () => {
  const lifetime = new Map([['secret_fixture_one', { kind: 'artist', name: 'Fixture Secret', description: 'Synthetic.', scope: 'lifetime' }]])
  assert.deepEqual(present.toAwards([row('secret_fixture_one', 2026)], lifetime), [], 'a yearly row of a lifetime definition is not shown')
  assert.deepEqual(present.toAwards([row('secret_hidden_fx')]), [], 'no definition, nothing shown')
  const views = present.conceptViews(present.toAwards([row('first_show')]), null)
  assert.equal(views.length, 39)
  assert.ok(!JSON.stringify(views).includes('secret_'), 'concept cards never mention a secret')
})

test('closestToEarning: started and unfinished only, most complete first, a track offers its next tier, never a locked secret', () => {
  const figures = {
    shows: 9, artists: 0, venues: 0, cities: 0, countries: 0, bestPair: 0, crew: 0, bestArtist: 4, merchItems: 0, signedItems: 0, merchArtists: 0,
    year: { year: 2026, shows: 0, bestArtist: 0, headliners: 0, localShows: 0, bestVenue: 0, cities: 0, bestCity: 0, weekendShows: 0, months: 0, members: 0, monthRun: 0, dateRun: 0, weekShows: 0 },
  }
  const views = present.conceptViews(present.toAwards([row('first_show'), row('shows_5')]), figures)
  const next = present.closestToEarning(views, 3)
  assert.ok(next.length > 0 && next.length <= 3)
  const ratios = next.map((item) => item.progress.current / item.progress.threshold)
  assert.deepEqual([...ratios].sort((a, b) => b - a), ratios, 'most complete first')
  assert.ok(ratios.every((ratio) => ratio > 0 && ratio < 1), 'started, not finished')
  const attendance = present.closestToEarning(views, 50).find((item) => item.concept.id === 'show_attendance')
  assert.ok(attendance, '9 shows is under way to the third tier (10 shows)')
  assert.equal(attendance.trackName, 'Show Attendance')
  assert.notEqual(attendance.name, 'Show Attendance', 'a track offers the next tier by its own name')
  assert.ok(!JSON.stringify(next).includes('secret_'))
  assert.deepEqual(present.closestToEarning(present.conceptViews([], null), 3), [], 'nothing measured, nothing offered')
})

test('notifications consolidate: the highest new tier per track, most prestigious first', () => {
  const awards = present.toAwards([
    row('first_show', null, '2026-05-01T12:00:00Z', v1('2026-05-01')), row('shows_5', null, '2026-05-01T12:00:00Z', v1('2026-05-01')),
    row('night_owl', 2026, '2026-05-01T12:00:00Z', v1('2026-05-01')), row('shows_10', null, '2026-05-01T12:00:00Z', v1('2026-05-01')),
  ])
  assert.deepEqual(present.notificationItems(awards).map((i) => i.key), ['shows_10', 'night_owl'])
})

test('Ride or Die lists every qualifying artist using selected and deduplicated show credits without changing award evidence', () => {
  const [a, b, c, recorded] = [id(), id(), id(), id()]
  const entry = (artist_id, billed_name) => ({ id: id(), artist_id, billed_name, billing: 'Headliner' })
  const first = entry(a, 'Fixture A')
  const second = entry(b, 'Fixture B')
  const other = entry(c, 'Fixture C')
  const lineup = [first, { ...first, id: id() }, second, other]
  const shows = Array.from({ length: 7 }, (_, i) => show(`2026-04-0${i + 1}`, {
    artists: artistsAtShow(entriesSeen(lineup, new Set([
      first.id, ...(i < 5 ? [second.id] : []), ...(i < 4 ? [other.id] : []),
    ]))),
  }))
  const records = [{ kind: 'artist', id: a, count: 7 }, { kind: 'artist', id: b, count: 5 }]
  const input = { userId: ME, shows: [...shows, shows[0]], groups: new Map(), merch: [] }
  const legacy = present.toAwards([row('artist_devotee')])
  assert.deepEqual(currentQualifyingRecords(input, legacy), { 'artist_devotee|': records })
  assert.equal(legacy[0].evidence, null)
  assert.equal(legacy[0].achievedOn, null)

  const withEvidence = present.toAwards([row('artist_devotee', null, undefined, { ...v1('2026-04-05'), evidence: { artist: recorded } })])
  assert.deepEqual(currentQualifyingRecords(input, withEvidence), { 'artist_devotee|': records })
  assert.deepEqual(withEvidence[0].evidence, { artist: recorded })
})

test('QA-006 (FC-048): an edition counts distinct attendances; its artist reference is the subject of its shows, not another record', () => {
  const [artist, otherArtist, showA, showB, showC] = [id(), id(), id(), id(), id()]
  // One attendance with its artist (an annual secret artist edition): one show, not two records.
  const one = evidenceRecords({ shows: [showA], artist })
  assert.deepEqual(editionCount(one, []), { count: 1, unit: 'show' })
  assert.deepEqual(recordedEvidence(one), { subject: [{ kind: 'artist', id: artist }], items: [{ kind: 'shows', id: showA }] })
  // The live record of the same show adds nothing.
  assert.deepEqual(editionCount(one, [{ kind: 'shows', id: showA }]), { count: 1, unit: 'show' })
  // Separate visits stay separate: three shows of an artist fan edition with the live artist record are three shows.
  const fan = evidenceRecords({ shows: [showA, showB, showC], artist })
  assert.deepEqual(editionCount(fan, [{ kind: 'artist', id: artist, count: 3 }]), { count: 3, unit: 'show' })
  // A show seen later in the year that is only in the live records is counted once.
  assert.deepEqual(editionCount(one, [{ kind: 'shows', id: showA }, { kind: 'shows', id: showB }]), { count: 2, unit: 'show' })
  // Distinct artists that share a name are different identities; without shows each reference is a record.
  assert.deepEqual(editionCount([], [{ kind: 'artist', id: artist, count: 3 }, { kind: 'artist', id: otherArtist, count: 3 }]), { count: 2, unit: 'record' })
  // Historical evidence with only an artist (no shows) keeps its single record and no subject line.
  const legacy = evidenceRecords({ artist })
  assert.deepEqual(editionCount(legacy, [{ kind: 'artist', id: artist, count: 7 }]), { count: 1, unit: 'record' })
  assert.deepEqual(recordedEvidence(legacy), { subject: [], items: [{ kind: 'artist', id: artist }] })
  // Unknown or unlabelled records (a city label) still count by label.
  assert.deepEqual(editionCount([], [{ label: 'Boston', count: 2 }]), { count: 1, unit: 'record' })
  // Venue and event-group evidence behave like the artist: the subject of the shows.
  assert.deepEqual(recordedEvidence(evidenceRecords({ shows: [showA, showB], venue: otherArtist })).subject, [{ kind: 'venue', id: otherArtist }])
  // The edition summary and the recorded list use these, never a count of references.
  const detail = readFileSync(new URL('../../components/achievements/AchievementDetail.tsx', import.meta.url), 'utf8')
  assert.match(detail, /const \{ count, unit \} = editionCount\(recorded, current\)/)
  assert.match(detail, /const \{ subject, items \} = recordedEvidence\(recorded\)/)
  assert.doesNotMatch(detail, /new Set\(\[\.\.\.records\.recorded, \.\.\.records\.current\]\.map\(recordKey\)\)\.size/)
})

test('current records for historical awards honor their edition and the current eligibility rules', () => {
  const venueId = id()
  const shows = Array.from({ length: 5 }, (_, i) => show(`2026-05-0${i + 1}`, {
    venueKey: `venue:${venueId}`, venueId, going: new Set([ME, 'fixture-member']),
  }))
  const input = { userId: ME, shows, groups: new Map(), merch: [] }
  const awards = present.toAwards([row('venue_regular', 2025), row('venue_regular', 2026), row('dynamic_duo')])
  assert.deepEqual(currentQualifyingRecords(input, awards), {
    'venue_regular|2026': [{ kind: 'venue', id: venueId, count: 5 }],
    'dynamic_duo|': [{ kind: 'member', id: 'fixture-member', count: 5 }],
  })
})

test('Recap places lifetime awards by achievement date, never by recorded date; yearly editions by their year', () => {
  const awards = present.toAwards([
    row('first_show', null, '2026-01-02T12:00:00Z', v1('2025-12-31')),
    row('then_and_now', null, '2026-03-01T12:00:00Z'),
    row('yearly_warrior', 2025, '2026-02-01T12:00:00Z'),
  ])
  assert.deepEqual(present.recapAwards(awards, 2025).map((a) => a.key).sort(), ['first_show', 'yearly_warrior'])
  assert.deepEqual(present.recapAwards(awards, 2026), [])
  assert.equal(present.yearAwards(awards, 2026).length, 0)
})

test('one year has one badge count: the story, the Recap page and the Cabinet year drawer hold the same awards', () => {
  const awards = present.toAwards([
    row('shows_5', null, '2025-03-01T12:00:00Z', v1('2025-02-28')),
    row('then_and_now', null, '2025-04-01T12:00:00Z', v1('2025-03-31')),
    row('shows_10', null, '2025-06-01T12:00:00Z', v1('2025-05-31')),
    row('first_show', null, '2025-01-05T12:00:00Z', v1('2025-01-04')),
    row('yearly_warrior', 2025, '2025-12-01T12:00:00Z'),
    row('shows_25', null, '2026-06-01T12:00:00Z', v1('2026-05-31')),
  ])
  const ids = (list) => list.map((award) => award.id)
  const story = present.yearAwards(awards, 2025)
  assert.deepEqual(ids(story), ['then_and_now|', 'shows_10|', 'yearly_warrior|2025'], 'the highest tier reached that year, in the order they came')
  assert.deepEqual(ids(story).sort(), ids(present.recapAwards(awards, 2025)).sort())
  assert.deepEqual(ids(present.recapAwards(awards, 2025)), ids(present.awardsByYear(awards).find((group) => group.year === 2025).awards))
  assert.deepEqual(ids(present.yearAwards(awards, 2026)), ['shows_25|'], 'a tier reached the next year counts there')
})

test('community profile: one entry per track at its highest tier, yearly years listed, newest first', () => {
  const entries = present.profileEntries(present.toAwards([
    row('first_show', null, '2026-01-01T00:00:00Z'), row('shows_10', null, '2026-04-01T00:00:00Z'), row('shows_5', null, '2026-03-01T00:00:00Z'),
    row('night_owl', 2024, '2024-05-01T00:00:00Z'), row('night_owl', 2026, '2026-05-01T00:00:00Z'),
  ]))
  assert.deepEqual(entries.map((e) => [e.id, e.name, e.years.join()]), [
    ['night_owl', DEFINITIONS.night_owl.name, '2026,2024'],
    ['show_attendance', DEFINITIONS.shows_10.name, ''],
  ])
  assert.equal(entries[1].description, '10 shows')
})

// ---- Bundled medal images -------------------------------------------------------------------------------------------

const assets = await import('../../lib/achievements/medal-assets.ts')
const { medalSvg, detailFor } = await import('../../lib/achievements/medal-svg.ts')
const { createHash } = await import('node:crypto')
const { readdirSync } = await import('node:fs')
const { join, relative, sep } = await import('node:path')
const { fileURLToPath } = await import('node:url')

test('medal images: exactly the requestable files and the export images, as the manifest records', () => {
  const dir = new URL(`../../public/achievements/medals/${assets.MEDAL_ART_VERSION}/`, import.meta.url)
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'))
  assert.equal(assets.MEDAL_ASSETS.length, 64 * 2 + 2)
  const expected = assets.MEDAL_ASSETS.flatMap((a) => assets.medalFiles(a.name).map((url) => url.replace(`${assets.MEDAL_BASE}/`, ''))).sort()
  assert.equal(expected.length, 916)
  assert.deepEqual(Object.keys(manifest.files).sort(), expected)
  const root = fileURLToPath(dir)
  const onDisk = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join('/')).sort()
  assert.deepEqual(onDisk, [...expected, 'manifest.json'].sort(), 'no missing and no stray files')
  for (const path of expected) {
    const bytes = readFileSync(new URL(path, dir))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.files[path].sha256, path)
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP', path)
  }
})

test('medal images: detail follows the displayed size; compact medals never list a large image; exports use 512 px', () => {
  assert.deepEqual([40, 63, 64, 89, 90, 160].map(detailFor), ['compact', 'compact', 'standard', 'standard', 'detailed', 'detailed'])
  assert.deepEqual(assets.MEDAL_SIZES.map(assets.medalResolutionsFor), [[64, 128], [64, 128, 256], [64, 128, 256], [128, 256], [128, 256, 512], [256, 512]])
  assert.equal(assets.medalSrcSet('shows_10-earned', 40),
    '/achievements/medals/v1/64/compact/shows_10-earned.webp 64w, /achievements/medals/v1/128/compact/shows_10-earned.webp 128w')
  // A labelled medal has its own standard files; one without a label shows its detailed drawing at that size.
  assert.equal(assets.medalImageUrl('shows_10-earned', 72), '/achievements/medals/v1/128/standard/shows_10-earned.webp')
  assert.equal(assets.medalImageUrl('night_owl-earned', 72), '/achievements/medals/v1/128/detailed/night_owl-earned.webp')
  for (const asset of assets.MEDAL_ASSETS) {
    const same = medalSvg({ ...asset, detail: 'standard' }) === medalSvg({ ...asset, detail: 'detailed' })
    assert.equal(assets.medalVariant(asset.name, 'standard'), same ? 'detailed' : 'standard', asset.name)
    assert.ok(assets.medalFiles(asset.name).includes(assets.medalExportUrl(asset.name)), asset.name)
  }
  assert.equal(assets.medalExportUrl('secret-earned'), '/achievements/medals/v1/512/detailed/secret-earned.webp')
  // Confidentiality: the only secret images are the two generic frames; no file is made per secret definition.
  assert.deepEqual(assets.MEDAL_ASSETS.filter((a) => a.name.startsWith('secret')).map((a) => a.name), ['secret-locked', 'secret-earned'])
  assert.deepEqual(assets.medalAssetName({ artKey: 'night_owl', state: 'locked' }), 'night_owl-locked')
  assert.deepEqual(assets.medalAssetName({ secret: 'locked' }), 'secret-locked')
})

test('medal drawing: deterministic, font-free, locked artwork faded by an SVG filter with the keyline and lock outside it', () => {
  const a = medalSvg({ artKey: 'shows_250', state: 'locked', detail: 'detailed' })
  assert.equal(a, medalSvg({ artKey: 'shows_250', state: 'locked', detail: 'detailed' }))
  assert.doesNotMatch(a, /<text|font-family|style=/)
  assert.match(a, /<g filter="url\(#m-grey\)" opacity="0.5">/)
  assert.ok(a.lastIndexOf('stroke="#808080"') > a.indexOf('</g>'), 'the keyline follows the faded group')
  assert.match(medalSvg({ secret: 'locked', detail: 'compact' }), /stroke-dasharray="5 4"/)
  assert.equal(medalSvg({ artKey: 'not_a_key', detail: 'compact' }), null)
  const labelled = medalSvg({ artKey: 'shows_100', detail: 'detailed' }), compact = medalSvg({ artKey: 'shows_100', detail: 'compact' })
  assert.ok(labelled.length > compact.length, 'the label is drawn only at the detailed level')
})
