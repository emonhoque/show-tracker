// Recap's highlights, poster stacks and count groups (V2.2): who leads and who is tied, what is left unsaid, which shows a
// highlight lights up, one poster for one attended show, and the size of a stack. Synthetic fixtures only.
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { page, mount, json, profile } from '../helpers/ui/route-harness.mjs'

// A fixed day late in a year: on the real one these checks would fail around New Year and while the year's shows are still to come.
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T17:00:00Z') })

const { buildRecap, buildLifetimeRecap } = await import('../../lib/recap-stats.ts')
const { groupRanking, hiddenCounts } = await import('../../lib/recap-ranking.ts')
const { leaders, recapAbsences, recapFacts } = await import('../../components/recap/highlights.ts')
const { peaksOf, postersAcross } = await import('../../components/recap/RecapPosterChart.tsx')
const { heroArtists } = await import('../../components/recap/RecapPersonal.tsx')

const ME = profile.id
const OTHER = '20000000-0000-4000-8000-0000000000b2'
const NOW = new Date('2026-12-15T17:00:00Z')
const sid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** A show at 8 PM Eastern on the day; `with` others go too. */
const show = (n, day, { venue = 'Hall A', company = true, acts = [] } = {}) => ({
  show: { id: sid(n), title: `Night ${n}`, date_time: new Date(`${day}T20:00:00-05:00`).toISOString(), venue, city: 'Boston', venue_id: null, show_artists: [],
    rsvps: [{ user_id: ME, name: null, status: 'going' }, ...(company ? [{ user_id: OTHER, name: null, status: 'going' }] : [])] },
  lineup: acts.map((name, slot) => ({ show_id: sid(n), slot, billed_name: name, billing: slot ? 'Support' : 'Headliner', artist_id: null })),
})
const input = (entries) => ({ viewerId: ME, now: NOW, shows: entries.map((entry) => entry.show), lineup: entries.flatMap((entry) => entry.lineup),
  artists: new Map(), venues: new Map(), members: new Map([[ME, { display_name: 'Avery', username: 'avery' }], [OTHER, { display_name: 'Blake', username: null }]]) })
const yearly = (entries, year = 2025) => buildRecap({ ...input(entries), year })
const lifetime = (entries) => buildLifetimeRecap(input(entries))
const fact = (recap, key) => recapFacts(recap).find((entry) => entry.key === key)
const ids = (...numbers) => new Set(numbers.map(sid))

test('a ranking is led by everyone on the highest count, and by nobody when each was seen once', () => {
  assert.equal(leaders([]), null)
  const entries = (...counts) => counts.map((count, i) => ({ key: String(i), count }))
  assert.deepEqual([leaders(entries(5, 3)).top.length, leaders(entries(5, 3)).once], [1, false])
  assert.equal(leaders(entries(5, 5, 5, 1)).top.length, 3)
  assert.equal(leaders(entries(1, 1)).once, true)
})

test('highlights describe what happened: no favorite night of one show, no solo shows or back-to-back nights when there were none', () => {
  const quiet = yearly([show(1, '2025-05-20'), show(2, '2025-11-05')])
  assert.deepEqual(recapFacts(quiet).map((entry) => entry.key), ['break'])
  assert.equal(recapAbsences(quiet), 'No solo shows or back-to-back nights in 2025.')
  assert.equal(recapAbsences(yearly([show(1, '2026-05-20'), show(2, '2026-11-05')], 2026)), 'No solo shows or back-to-back nights in 2026 so far.')
  assert.equal(recapAbsences(yearly([show(1, '2025-05-20')])), null, 'one show has nothing to miss')
  assert.deepEqual(recapFacts(yearly([])), [])
})

test('each highlight points at exactly the attended shows it is about', () => {
  // Fri 7 and Sat 8 March, Fri 14 March alone, Sat 21 June, and a Maybe that belongs to nothing.
  const entries = [show(1, '2025-03-07'), show(2, '2025-03-08'), show(3, '2025-03-14', { company: false }), show(4, '2025-06-21')]
  const maybe = show(5, '2025-03-15')
  maybe.show.rsvps[0].status = 'maybe'
  const recap = yearly([...entries, maybe])
  assert.deepEqual(fact(recap, 'night').shows, ids(1, 3), 'Fridays, tied with Saturdays')
  assert.match(fact(recap, 'night').note, /2 shows · Tied with 1 other night/)
  assert.deepEqual(fact(recap, 'backToBack').shows, ids(1, 2))
  assert.equal(fact(recap, 'backToBack').note, 'Mar 7 and Mar 8')
  assert.deepEqual(fact(recap, 'break').shows, ids(3, 4), 'the shows on both sides of the break')
  assert.deepEqual(fact(recap, 'solo').shows, ids(3))
  assert.equal(recapAbsences(recap), null)
  for (const entry of recapFacts(recap)) for (const id of entry.shows) assert.ok(recap.personal.shows.some((attended) => attended.id === id))
})

test('All time adds the monthly streak and lights up its months across New Year', () => {
  const recap = lifetime([show(1, '2024-11-10'), show(2, '2024-12-10'), show(3, '2025-01-10'), show(4, '2025-06-10')])
  assert.deepEqual(fact(recap, 'streak').shows, ids(1, 2, 3))
  assert.equal(fact(recap, 'streak').value, '3 months')
  assert.equal(fact(yearly([show(1, '2025-01-10'), show(2, '2025-02-10')]), 'streak'), undefined)
})

test('a ranking by count: whole groups first, the rest behind one button, nobody lost', () => {
  const ranking = [17, 13, 13, 9, 8, 8, 7, 5, 2, 2, 1, 1, 1].map((count, i) => ({ key: `a${i}`, count }))
  const short = groupRanking(ranking)
  assert.deepEqual(short.groups.map((group) => [group.count, group.size, group.entries.length]), [[17, 1, 1], [13, 2, 2], [9, 1, 1], [8, 2, 2]])
  assert.deepEqual(short.hidden, { entries: 4, most: 7, least: 2 })
  assert.equal(short.once.length, 3)
  const all = groupRanking(ranking, true)
  assert.deepEqual([...all.groups.flatMap((group) => group.entries), ...all.once], ranking, 'complete and in the ranking’s own order')
  const total = (result) => result.groups.reduce((sum, group) => sum + group.entries.length, 0) + result.once.length
  assert.equal(total(short) + short.hidden.entries, ranking.length)
})

test('a tie too long to show is cut, and still says how many it has', () => {
  const ranking = Array.from({ length: 40 }, (_, i) => ({ key: `a${i}`, count: i < 30 ? 2 : 1 }))
  const { groups, hidden, once } = groupRanking(ranking)
  assert.deepEqual([groups.length, groups[0].size, groups[0].entries.length], [1, 30, 8])
  assert.deepEqual([hidden.entries, hiddenCounts(hidden), once.length], [22, 'twice', 10])
  assert.equal(groupRanking(ranking, true).groups[0].entries.length, 30)
  assert.deepEqual(groupRanking([]), { groups: [], hidden: null, once: [] })
  assert.deepEqual([hiddenCounts({ most: 4, least: 4 }), hiddenCounts({ most: 38, least: 2 })], ['4 times', '2 to 38 times'])
})

test('peaks: the highest count, unless it is one show or shared by most', () => {
  assert.deepEqual(peaksOf([0, 2, 8, 8, 1]), [2, 3])
  assert.deepEqual(peaksOf([1, 1, 0]), [])
  assert.deepEqual(peaksOf([2, 2, 2, 2]), [])
})

test('stacks widen with the count, so a very busy month stays low and its posters stay visible', () => {
  assert.deepEqual(postersAcross('month', 12, 2), [1, 1, 1])
  assert.deepEqual(postersAcross('month', 12, 8), [1, 2, 2])
  assert.deepEqual(postersAcross('month', 12, 29), [2, 3, 3])
  for (const stacks of [2, 7, 15]) for (const max of [3, 58, 200]) for (const across of postersAcross('year', stacks, max)) assert.ok(across >= 1 && across <= 12)
})

test('the hero shows pictures when there are any, and otherwise the first artists', () => {
  const artists = [null, 'x', null, 'y'].map((imageUrl, i) => ({ key: String(i), imageUrl }))
  assert.deepEqual(heroArtists(artists).map((artist) => artist.key), ['1', '3'])
  assert.deepEqual(heroArtists(artists.map((artist) => ({ ...artist, imageUrl: null }))).map((artist) => artist.key), ['0', '1', '2', '3'])
})

const render = (t, recap, run) => mount(t, page('app/profile/recap/RecapPage.tsx'), {
  '/api/recap': () => json({ ...recap, availableYears: [recap.year] }), '/api/badges': () => json({ awards: [] }),
  '/api/costs/summary': () => json({ year: recap.year, total_spend: 0, total_shows_with_costs: 0, total_attended_shows: 1, attended_shows_with_costs: 0, attended_spend: 0, average_per_show: 0, spend_by_category: [], most_expensive_show: null, cost_per_artist: null, merch: null }),
}, run)

test('on the page: a tie names everyone, posters equal the count, and a chosen highlight dims every other show', async (t) => {
  const year = new Date().getFullYear()
  const recap = yearly([
    show(1, `${year}-01-03`, { acts: ['Nova', 'Ash'] }), show(2, `${year}-01-04`, { acts: ['Beck', 'Nova'], venue: 'Hall B' }),
    show(3, `${year}-02-10`, { acts: ['Beck', 'Cole'], company: false, venue: 'Hall B' }), show(4, `${year}-03-20`, { acts: ['Dane'] }),
  ], year)
  await render(t, recap, async (view) => {
    const highlights = view.container.querySelector('[aria-labelledby="recap-highlights"]')
    assert.match(highlights.textContent, /Most seen, two tied\s*(Beck and Nova|Nova and Beck)\s*2 shows each/)
    assert.match(highlights.textContent, /Top venue, two tied\s*(Hall A and Hall B|Hall B and Hall A)\s*2 visits each/)
    const posters = () => [...view.container.querySelectorAll('.recap-stack-poster')]
    assert.equal(posters().length, recap.personal.totalShows)
    const dimmed = () => posters().filter((poster) => 'dim' in poster.dataset).map((poster) => poster.title.split(',')[0])
    assert.deepEqual(dimmed(), [])
    const { act } = await import('react')
    const solo = [...highlights.querySelectorAll('button')].find((button) => /Solo shows/.test(button.textContent))
    await act(async () => solo.click())
    assert.equal(solo.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(dimmed().sort(), ['Night 1', 'Night 2', 'Night 4'])
    assert.match(highlights.querySelector('[role="status"]').textContent, /Solo shows: 1 of 4 shows lit up below/)
    await act(async () => solo.click())
    assert.deepEqual(dimmed(), [])
  })
})

test('on the page: everyone seen once means nobody leads', async (t) => {
  const year = new Date().getFullYear()
  await render(t, yearly([show(1, `${year}-01-03`, { acts: ['Nova', 'Ash'] }), show(2, `${year}-01-20`, { acts: ['Beck'], venue: 'Hall B' })], year), async (view) => {
    const text = view.container.querySelector('[aria-labelledby="recap-highlights"]').textContent
    assert.match(text, /3 artists, once each/)
    assert.match(text, /2 venues, once each/)
    assert.doesNotMatch(view.text(), /Most seen|Top venue/)
  })
})
