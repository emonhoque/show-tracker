// The Hall of Fame (FT-0389): reading stored choices, drawing them in the member's order, and listing what a member may choose from. The
// rules are pure; the database's own checks are in tests/db/features/hall-of-fame-database.mjs. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const {
  EMPTY_PICKS, HALL_OF_FAME_LIMIT, editionDates, hallCandidates, hallDraft, hallIsEmpty, hallPicks, hallSetName, matchesHallSearch, moveEntry, picksOf, resolveHall, shownOf,
} = await import('../../lib/hall-of-fame.ts')

const id = (n) => `f3890000-0000-4000-8000-${String(n).padStart(12, '0')}`
const FEST = id(900), TOUR = id(901)
const show = (n, day, over = {}) => ({
  id: id(n), slug: `show-${n}`, title: `Show ${n}`, date_time: `${day}T20:00:00-04:00`, venue: 'Hall', city: 'Boston', poster_url: null, series_id: null, lineup: [], ...over,
})
const entry = (n, slot, name, over = {}) => ({ id: id(n), slot, billed_name: name, artist_id: null, billing: 'Headliner', set_tag: null, b2b_group: null, ...over })

// Show 1: Alpha b2b Beta, and Gamma (Detox). Show 2: Delta. Shows 3 to 5: a three-day festival edition; show 6: the next year's edition.
const one = show(1, '2026-03-01', { lineup: [entry(11, 0, 'Alpha', { b2b_group: 1 }), entry(12, 1, 'Beta', { b2b_group: 1 }), entry(13, 2, 'Gamma', { set_tag: 'Detox', billing: 'Support' })] })
const two = show(2, '2026-05-01', { lineup: [entry(21, 0, 'Delta')], title: 'Delta at the Hall', venue: 'Paradise Rock Club', city: 'Boston, MA' })
const dayOne = show(3, '2025-08-14', { series_id: FEST, title: 'Fest Friday' })
const dayTwo = show(4, '2025-08-15', { series_id: FEST, title: 'Fest Saturday' })
const dayThree = show(5, '2025-08-16', { series_id: FEST, title: 'Fest Sunday' })
const nextYear = show(6, '2026-08-13', { series_id: FEST, title: 'Fest 2026' })
const onTour = show(7, '2026-06-01', { series_id: TOUR })
const shows = new Map([one, two, dayOne, dayTwo, dayThree, nextYear, onTour].map((s) => [s.id, s]))
const days = (list) => list.map((s) => ({ id: s.id, date_time: s.date_time }))
const series = new Map([
  [FEST, { id: FEST, slug: 'synthetic-fest', name: 'Synthetic Fest', artwork_url: null, type: 'festival', days: days([dayOne, dayTwo, dayThree, nextYear]) }],
  [TOUR, { id: TOUR, slug: 'synthetic-tour', name: 'Synthetic Tour', artwork_url: null, type: 'tour', days: days([onTour]) }],
])

test('stored choices are read leniently: unknown shapes are dropped, a repeat keeps its first place, and each list stops at three', () => {
  assert.deepEqual(hallPicks(null), EMPTY_PICKS)
  assert.deepEqual(hallPicks('nonsense'), EMPTY_PICKS)
  const picks = hallPicks({
    concerts: [{ show: id(1) }, { show: 'not-an-id' }, { show: id(1) }, { show: id(2) }, { show: id(3) }, { show: id(4) }],
    sets: [{ show: id(1), entries: [id(12), id(11)], label: 'Alpha b2b Beta' }, { show: id(1) }, { show: id(1), entries: [] }, { show: id(1), entries: [id(11), id(12)] }],
    festivals: [{ series: FEST, show: id(3) }, { series: FEST, show: id(3), extra: true }],
    songs: [{ song: 'not in this version' }],
  })
  assert.deepEqual(picks.concerts.map((p) => p.show), [id(1), id(2), id(3)])
  assert.equal(picks.concerts.length, HALL_OF_FAME_LIMIT)
  assert.deepEqual(picks.sets, [{ show: id(1), entries: [id(11), id(12)] }], 'the same set in another order is the same choice')
  assert.deepEqual(picks.festivals, [{ series: FEST, show: id(3) }])
})

test('the entries keep the member\'s order exactly, and nothing is ranked or reordered by the reader', () => {
  const hall = resolveHall(hallPicks({ concerts: [{ show: id(2) }, { show: id(1) }] }), shows, series)
  assert.deepEqual(hall.concerts.map((c) => c.show.id), [id(2), id(1)])
  assert.deepEqual(picksOf(hall).concerts, [{ show: id(2) }, { show: id(1) }])
})

test('a set names the whole performance: both artists of a b2b, the special set label, and its show', () => {
  const hall = resolveHall(hallPicks({ sets: [{ show: id(1), entries: [id(11), id(12)] }, { show: id(1), entries: [id(13)] }] }), shows, series)
  const [b2b, detox] = hall.sets
  assert.deepEqual(b2b.artists.map((a) => a.name), ['Alpha', 'Beta'])
  assert.equal(b2b.b2b, true)
  assert.equal(hallSetName(b2b), 'Alpha b2b Beta')
  assert.equal(detox.tag, 'Detox')
  assert.equal(hallSetName(detox), 'Gamma (Detox)')
  assert.equal(detox.show.title, 'Show 1')
  // The stored entry is what was chosen, so a save sends back the same choice.
  assert.deepEqual(b2b.pick, { show: id(1), entries: [id(11), id(12)] })
})

test('a set is exactly the performance that was chosen: half of a back-to-back set, or one with another partner, is another set', () => {
  assert.equal(resolveHall(hallPicks({ sets: [{ show: id(1), entries: [id(11)] }] }), shows, series).sets.length, 0)
  const grown = new Map([[id(1), { ...one, lineup: one.lineup.map((line) => ({ ...line, b2b_group: 1 })) }]])
  assert.equal(resolveHall(hallPicks({ sets: [{ show: id(1), entries: [id(11), id(12)] }] }), grown, series).sets.length, 0)
})

test('the member\'s own list keeps hidden choices in their places, as they read, with the reason; others are shown the rest', () => {
  const stored = {
    concerts: [{ show: id(99) }, { show: id(2) }, { show: id(7) }],
    sets: [{ show: id(1), entries: [id(11)], label: 'Alpha' }, { show: id(1), entries: [id(13)], label: 'Gamma (Detox)' }, { show: id(2), entries: [id(21)], label: 'Delta' }],
    festivals: [{ series: TOUR, show: id(7) }],
  }
  // Gamma was not seen; show 7 is no longer one the member went to; show 99 is gone.
  const attended = new Set([id(1), id(2)])
  const current = resolveHall(hallPicks({ concerts: [{ show: id(2) }], sets: [{ show: id(2), entries: [id(21)] }], festivals: [] }), shows, series)
  const draft = hallDraft(stored, current, shows, attended, series)
  assert.deepEqual(draft.concerts.map((entry) => [entry.kind, entry.text ?? entry.show.title, entry.reason]), [['hidden', 'A concert', 'gone'], ['concert', 'Delta at the Hall', undefined], ['hidden', 'Show 7', 'not_attended']])
  assert.deepEqual(draft.sets.map((entry) => [entry.kind, entry.text ?? hallSetName(entry), entry.reason]), [['hidden', 'Alpha at Show 1', 'lineup_changed'], ['hidden', 'Gamma (Detox) at Show 1', 'not_seen'], ['set', 'Delta', undefined]])
  assert.equal(draft.festivals[0].reason, 'not_attended')
  assert.deepEqual(picksOf(draft), hallPicks(stored), 'a save sends every choice back, the hidden ones too')
  const shown = shownOf(draft)
  assert.deepEqual([shown.concerts.length, shown.sets.length, shown.festivals.length, shown.hidden], [1, 1, 0, 5])
})

test('a show that was postponed or cancelled says so, whatever the member answered (FT-0293)', () => {
  const off = new Map([...shows, [id(2), { ...two, lifecycle_status: 'cancelled' }], [id(7), { ...onTour, lifecycle_status: 'postponed' }]])
  const stored = { concerts: [{ show: id(2) }, { show: id(7) }, { show: id(1) }], sets: [{ show: id(2), entries: [id(21)], label: 'Delta' }], festivals: [] }
  const draft = hallDraft(stored, resolveHall(hallPicks({ concerts: [{ show: id(1) }] }), shows, series), off, new Set([id(1), id(7)]), series)
  assert.deepEqual([...draft.concerts, ...draft.sets].map((entry) => entry.reason), ['show_off', 'show_off', undefined, 'show_off'])
  assert.deepEqual(picksOf(draft), hallPicks(stored), 'the choices stay the member\'s')
})

test('a choice the reader cannot find (deleted show, changed lineup, no longer a festival) is left out and never guessed', () => {
  const hall = resolveHall(hallPicks({
    concerts: [{ show: id(99) }, { show: id(2) }],
    sets: [{ show: id(1), entries: [id(98)] }],
    festivals: [{ series: TOUR, show: onTour.id }, { series: FEST, show: id(2) }],
  }), shows, series)
  assert.deepEqual(hall.concerts.map((c) => c.show.id), [id(2)])
  assert.equal(hall.sets.length, 0)
  assert.equal(hall.festivals.length, 0)
  assert.equal(hallIsEmpty(resolveHall(EMPTY_PICKS, shows, series)), true)
})

test('a festival edition is its group\'s run of days, with its dates and how many of them the member attended', () => {
  const hall = resolveHall(hallPicks({ festivals: [{ series: FEST, show: id(4) }] }), shows, series, new Set([id(3), id(4)]))
  const [edition] = hall.festivals
  assert.equal(edition.days, 3)
  assert.equal(edition.attended, 2)
  assert.equal(edition.key, `${FEST}:${id(3)}`)
  assert.deepEqual(editionDates(edition), { text: 'Aug 14 – 16, 2025', year: 2025 })
  // Another day of the same edition is the same edition.
  assert.equal(resolveHall(hallPicks({ festivals: [{ series: FEST, show: id(3) }, { series: FEST, show: id(5) }] }), shows, series).festivals.length, 1)
})

test('edition dates read naturally for one day, across a month and across a year', () => {
  assert.equal(editionDates({ first: '2026-08-13T20:00:00-04:00', last: '2026-08-13T20:00:00-04:00', days: 1 }).text, 'Aug 13, 2026')
  assert.equal(editionDates({ first: '2026-08-30T20:00:00-04:00', last: '2026-09-01T20:00:00-04:00', days: 3 }).text, 'Aug 30 – Sep 1, 2026')
  assert.equal(editionDates({ first: '2026-12-30T20:00:00-05:00', last: '2027-01-01T20:00:00-05:00', days: 3 }).text, 'Dec 30, 2026 – Jan 1, 2027')
})

test('candidates: every attended show newest first, the sets the member saw, and each attended edition once', () => {
  const attended = [one, { ...two }, dayTwo, dayThree, onTour].map((s) => ({ ...s, selected: null }))
  const candidates = hallCandidates(attended, series)
  assert.deepEqual(candidates.concerts.map((c) => c.show.id), [onTour.id, two.id, one.id, dayThree.id, dayTwo.id])
  assert.deepEqual(candidates.sets.map((s) => hallSetName(s)), ['Delta', 'Alpha b2b Beta', 'Gamma (Detox)'])
  assert.equal(candidates.festivals.length, 1)
  // Named by the first day the member attended, so the database finds an attended day.
  assert.deepEqual(candidates.festivals[0].pick, { series: FEST, show: dayTwo.id })
  assert.equal(candidates.festivals[0].attended, 2)
})

test('candidates follow the member\'s artist selection: a set they did not see is not offered, a b2b partner\'s tick offers the joint set', () => {
  const sets = hallCandidates([{ ...one, selected: new Set([id(12)]) }], series).sets
  assert.deepEqual(sets.map((s) => hallSetName(s)), ['Alpha b2b Beta'])
  assert.equal(hallCandidates([{ ...one, selected: new Set() }], series).sets.length, 0)
})

test('search matches titles, venues, places, artists, set labels and festival names, without accents or case', () => {
  const candidates = hallCandidates([one, two, dayOne].map((s) => ({ ...s, selected: null })), series)
  const concert = candidates.concerts.find((c) => c.show.id === two.id)
  assert.equal(matchesHallSearch(concert, 'paradise'), true)
  assert.equal(matchesHallSearch(concert, 'delta hall'), true)
  assert.equal(matchesHallSearch(concert, 'nowhere'), false)
  const gamma = candidates.sets.find((s) => s.tag === 'Detox')
  assert.equal(matchesHallSearch(gamma, 'DETOX'), true)
  assert.equal(matchesHallSearch(gamma, 'gämma'), true)
  assert.equal(matchesHallSearch(candidates.festivals[0], 'synthetic'), true)
  assert.equal(matchesHallSearch(concert, '  '), true)
})

test('moving a pick changes only its place, and a move out of range changes nothing', () => {
  assert.deepEqual(moveEntry(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b'])
  assert.deepEqual(moveEntry(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c'])
  assert.deepEqual(moveEntry(['a', 'b'], 0, 5), ['a', 'b'])
})

// The reader on the viewer's session: the checked choices come from public.member_hall_of_fame, and only what a page draws is read.
const { registerHooks } = await import('node:module')
registerHooks({ resolve: (specifier, context, next) => (specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)) })
const { readMemberHallOfFame } = await import('../../lib/hall-of-fame.server.ts')

/** A stand-in for the Supabase client: the answers per table, every request recorded. */
function fakeClient({ fame, rows, stored = {}, groups = [], rsvps = [], failRpc = null }) {
  const asked = []
  const query = (table) => {
    const filters = []
    const chain = {
      select(columns) { asked.push({ table, columns }); return chain },
      in(column, values) { filters.push((row) => values.includes(row[column])); return chain },
      is(column, value) { filters.push((row) => (row[column] ?? null) === value); return chain },
      eq(column, value) { filters.push((row) => row[column] === value); return chain },
      order() { return chain },
      maybeSingle() { return Promise.resolve({ data: table === 'member_preferences' ? { hall_of_fame: stored } : null, error: null }) },
      range() { return chain },
      overrideTypes() { return chain },
      then(resolve) {
        const source = table === 'shows' ? rows : table === 'show_series' ? groups : table === 'rsvps' ? rsvps : []
        const data = source.filter((row) => filters.every((keep) => keep(row)))
        return Promise.resolve({ data, error: null, count: data.length }).then(resolve)
      },
    }
    return chain
  }
  return {
    asked,
    from: query,
    rpc: async (name, args) => {
      asked.push({ rpc: name, args })
      return failRpc ? { data: null, error: failRpc } : { data: fame, error: null }
    },
  }
}

const row = (s) => ({ ...s, venue_place: null, zone: { time_zone: 'America/New_York' }, lineup: s.lineup.map((e) => ({ ...e, show_id: s.id, added_revision: 0 })) })

test('the reader draws the checked choices in order, counts attended festival days, and reads only what a page shows', async () => {
  const client = fakeClient({
    fame: { concerts: [{ show: id(2) }, { show: id(1) }], sets: [{ show: id(1), entries: [id(13)] }], festivals: [{ series: FEST, show: id(4) }] },
    rows: [one, two, dayOne, dayTwo, dayThree, nextYear].map(row).map((r) => ({ ...r, series_id: r.series_id })),
    groups: [{ id: FEST, slug: 'synthetic-fest', name: 'Synthetic Fest', artwork_url: null, type: 'festival' }],
    rsvps: [{ show_id: id(4), user_id: 'member', status: 'going' }, { show_id: id(5), user_id: 'member', status: 'going' }],
  })
  const hall = await readMemberHallOfFame(client, 'member', new Date('2026-12-01T00:00:00Z'))
  assert.deepEqual(hall.concerts.map((c) => c.show.title), ['Delta at the Hall', 'Show 1'])
  assert.equal(hallSetName(hall.sets[0]), 'Gamma (Detox)')
  assert.equal(hall.festivals[0].attended, 2)
  assert.equal(hall.concerts[0].show.venue_time_zone, 'America/New_York')
  assert.deepEqual(client.asked[0], { rpc: 'member_hall_of_fame', args: { p_member: 'member' } })
  for (const read of client.asked.filter((entry) => entry.columns)) assert.doesNotMatch(read.columns, /\*|email|notes|ticket|cost/, `${read.table} names its columns`)
})

test('the reader: only the member themselves learn that a choice is hidden', async () => {
  const stored = { concerts: [{ show: id(2) }, { show: id(1) }] }
  const fame = { concerts: [{ show: id(2) }], sets: [], festivals: [] }
  const now = new Date('2026-12-01T00:00:00Z')
  const mine = fakeClient({ fame, stored, rows: [row(two)] })
  assert.equal((await readMemberHallOfFame(mine, 'member', now, 'member')).hidden, 1)
  const theirs = fakeClient({ fame, stored, rows: [row(two)] })
  assert.equal('hidden' in await readMemberHallOfFame(theirs, 'member', now), false)
  assert.ok(!theirs.asked.some((read) => read.table === 'member_preferences'), 'nothing about another member\'s own row is asked')
  const none = fakeClient({ fame: { concerts: [], sets: [], festivals: [] }, stored, rows: [] })
  assert.equal((await readMemberHallOfFame(none, 'member', now, 'member')).hidden, 2)
})

test('the reader: no choices read nothing more, and a database without the function shows no Hall of Fame rather than a broken page', async () => {
  const none = fakeClient({ fame: { concerts: [], sets: [], festivals: [] }, rows: [] })
  assert.equal(hallIsEmpty(await readMemberHallOfFame(none, 'member')), true)
  assert.equal(none.asked.length, 1)
  const before = fakeClient({ fame: null, rows: [], failRpc: { code: 'PGRST202', message: 'missing' } })
  assert.equal(hallIsEmpty(await readMemberHallOfFame(before, 'member')), true)
  const broken = fakeClient({ fame: null, rows: [], failRpc: { code: 'XX000', message: 'down' } })
  await assert.rejects(readMemberHallOfFame(broken, 'member'))
})
