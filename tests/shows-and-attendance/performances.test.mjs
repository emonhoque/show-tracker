// V2.1 Task 6: the performance counting rules (FT-0066 back-to-back, FT-0067 several sets by one artist, FT-0068 specialty
// sets) and the post-show review trigger contract (FT-0074), as pure functions. The database side is covered by
// tests/db/features/performances-database.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { attendanceCounts, artistSetCounts, performancesOf, sawArtistAtShow, seenPerformances, setCounts, setsSummary } = await import('../../lib/performances.ts')
const { displayPerformances, partnersOf, performanceText, tidyGroups, withBackToBack, withSetTag } = await import('../../lib/lineup-display.ts')
const { isReviewDue, isReviewOpen, reviewDueAt, reviewPrompts } = await import('../../lib/attendance-review/trigger.ts')
const { artistKey } = await import('../../lib/artist-attendance.ts')

let slot = 0
const entry = (id, name, extra = {}) => ({ id, slot: ++slot, billed_name: name, billing: 'Support', artist_id: extra.artist_id ?? null, ...extra })

// A night with a main set, a Detox set by the same artist, and a back-to-back finale.
const lineup = () => {
  slot = 0
  return [
    entry('a', 'Opener'),
    entry('x1', 'Ex Cision', { artist_id: 'X' }),
    entry('x2', 'Ex Cision', { artist_id: 'X', set_tag: 'Detox' }),
    entry('p', 'Pair One', { b2b_group: 1 }),
    entry('q', 'Pair Two', { b2b_group: 1 }),
  ]
}

test('performances: a joint set is one set, a second set by one artist is its own', () => {
  const sets = performancesOf(lineup())
  assert.equal(sets.length, 4)
  assert.deepEqual(sets.map((set) => set.entryIds), [['a'], ['x1'], ['x2'], ['p', 'q']])
  assert.deepEqual(sets.map((set) => set.b2b), [false, false, false, true])
  assert.deepEqual(sets.map((set) => set.tag), [null, null, 'Detox', null])
})

test('one show with several performances is still one show; artists are distinct identities', () => {
  const counts = attendanceCounts([{ id: 's1', lineup: lineup() }])
  assert.equal(counts.showsAttended, 1)
  assert.equal(counts.uniqueArtists, 4, 'Opener, Ex Cision once, and both b2b artists')
  assert.equal(counts.artistCredits, 4)
  assert.equal(counts.sets, 4)
  assert.equal(counts.b2bSets, 1)
  assert.equal(counts.specialtySets, 1)
  assert.equal(counts.repeatSets, 1, 'the second Ex Cision set')
  assert.equal(counts.festivalDays, 0)
})

test('festival days are calendar days with a festival show, however many shows and sets they hold', () => {
  const counts = attendanceCounts([
    { id: 'day1', festivalDay: '2026-05-29', lineup: lineup() },
    { id: 'day1', festivalDay: '2026-05-29', lineup: lineup() },
    { id: 'late', festivalDay: '2026-05-29', lineup: [] },
    { id: 'day2', festivalDay: '2026-05-30', lineup: [] },
    { id: 'club', lineup: lineup() },
  ])
  assert.equal(counts.showsAttended, 4, 'a show listed twice is one show')
  assert.equal(counts.festivalDays, 2, 'two shows on one day are one day')
  assert.equal(counts.sets, 8, 'a festival day without a lineup adds no sets')
  assert.equal(counts.repeatSets, 2, 'repeats are within a show, not across shows')
  assert.equal(counts.uniqueArtists, 4, 'the same four identities at both shows')
})

test('history without sets reads exactly as before: every entry is its own set, nothing is a repeat or specialty', () => {
  slot = 0
  const old = [entry('1', 'Alpha'), entry('2', 'Beta'), entry('3', 'Gamma')]
  const counts = attendanceCounts([{ id: 's', lineup: old }])
  assert.deepEqual([counts.showsAttended, counts.uniqueArtists, counts.sets, counts.b2bSets, counts.specialtySets, counts.repeatSets], [1, 3, 3, 0, 0, 0])
})

test('a selection counts the sets that contain a selected entry; a planned set is never read', () => {
  const some = new Set(['x2'])
  const seen = seenPerformances(lineup(), some)
  assert.deepEqual(seen.map((set) => set.entryIds), [['x2']])
  // One tick on one half of a back-to-back set is the whole joint set.
  assert.deepEqual(seenPerformances(lineup(), new Set(['q'])).map((set) => set.entryIds), [['p', 'q']])
  const counts = attendanceCounts([{ id: 's', lineup: lineup(), selected: some }])
  assert.equal(counts.sets, 1)
  assert.equal(counts.specialtySets, 1)
  assert.equal(counts.showsAttended, 1, 'a selection never changes whether the show was attended')
  assert.equal(attendanceCounts([{ id: 's', lineup: lineup(), selected: new Set() }]).showsAttended, 1)
  assert.equal(attendanceCounts([{ id: 's', lineup: lineup(), selected: new Set() }]).sets, 0)
})

test('selecting only the Detox set keeps the artist credit, the way artist-level counting always has', () => {
  const counts = attendanceCounts([{ id: 's', lineup: lineup(), selected: new Set(['x2']) }])
  assert.equal(counts.uniqueArtists, 1)
  assert.equal(counts.repeatSets, 0, 'one set seen is not a repeat')
})

test('setCounts counts a b2b set once and a repeat per artist', () => {
  const sets = performancesOf(lineup())
  assert.deepEqual(setCounts(sets), { sets: 4, b2bSets: 1, specialtySets: 1, repeatSets: 1 })
})

test('an artist page: sets, back-to-back and labels for one artist', () => {
  const x = artistKey({ artist_id: 'X', billed_name: 'Ex Cision' })
  const p = artistKey({ artist_id: null, billed_name: 'Pair One' })
  const shows = [{ id: 's1', lineup: lineup() }, { id: 's2', lineup: lineup(), selected: new Set(['a']) }]
  assert.deepEqual(artistSetCounts(shows, x), { shows: 1, sets: 2, b2bSets: 0, tags: [{ tag: 'Detox', count: 1 }] })
  assert.deepEqual(artistSetCounts(shows, p), { shows: 1, sets: 1, b2bSets: 1, tags: [] })
})

test('seeing an artist at a show: the artist own tick, or a tick on a back-to-back partner', () => {
  const rows = lineup()
  const grouped = rows.filter((row) => row.b2b_group === 1)
  assert.equal(sawArtistAtShow([rows[3]], grouped, null), true)
  assert.equal(sawArtistAtShow([rows[3]], grouped, new Set(['q'])), true)
  assert.equal(sawArtistAtShow([rows[3]], grouped, new Set(['a'])), false)
  assert.equal(sawArtistAtShow([rows[0]], [], new Set(['x1'])), false)
})

test('the sets summary is one quiet line and says nothing without sets', () => {
  assert.equal(setsSummary({ sets: 42, b2bSets: 3, specialtySets: 1, repeatSets: 2, festivalDays: 4 }), '42 sets · 4 festival days')
  assert.equal(setsSummary({ sets: 1, b2bSets: 0, specialtySets: 0, repeatSets: 0, festivalDays: 0 }), '1 set')
  assert.equal(setsSummary({ sets: 0, b2bSets: 0, specialtySets: 0, repeatSets: 0, festivalDays: 2 }), null)
  assert.equal(setsSummary(undefined), null)
})

const shown = (name, extra = {}) => ({ artist: name, position: 'Support', ...extra })

test('lineup display: joint sets read as one line, labels in brackets', () => {
  const list = [shown('Opener'), shown('Ex Cision', { set_tag: 'Detox' }), shown('Pair One', { b2b_group: 1 }), shown('Pair Two', { b2b_group: 1 })]
  const sets = displayPerformances(list)
  assert.deepEqual(sets.map(performanceText), ['Opener', 'Ex Cision (Detox)', 'Pair One b2b Pair Two'])
  assert.equal(sets[2].b2b, true)
})

test('lineup display: a label in a joint set is written beside the artist it was set on', () => {
  const guest = displayPerformances([shown('Mira', { b2b_group: 1, set_tag: 'Special guest' }), shown('Kestrel', { b2b_group: 1 })])
  assert.deepEqual(guest.map(performanceText), ['Mira (Special guest) b2b Kestrel'])
  assert.equal(guest[0].tag, 'Special guest', 'the set still counts as labelled')
})

test('lineup display: a light lineup read (My Shows) groups the same way, two or more artists to a set', () => {
  const light = [{ artist: 'A', position: 'Headliner', b2b_group: 3 }, { artist: 'B', position: 'Support', b2b_group: 3 }, { artist: 'C', position: 'Support', b2b_group: 3 }, { artist: 'D', position: 'Local' }]
  const sets = displayPerformances(light)
  assert.deepEqual(sets.map(performanceText), ['A b2b B b2b C', 'D'])
  assert.equal(sets[0].position, 'Headliner', 'a joint set is billed at its highest entry')
})

test('editing: pairing, unpairing, labelling and tidying', () => {
  let list = [shown('A'), shown('B'), shown('C')]
  list = withBackToBack(list, 1, 0)
  assert.equal(list[0].b2b_group, list[1].b2b_group)
  assert.equal(list[2].b2b_group, null, 'an explicit null tells the server the editor owns the groups')
  assert.deepEqual(partnersOf(list, 0), [1])
  list = withBackToBack(list, 2, 0)
  assert.deepEqual(partnersOf(list, 0), [1, 2])
  list = withBackToBack(list, 1, null)
  assert.deepEqual(partnersOf(list, 0), [2])
  list = withBackToBack(list, 2, null)
  assert.deepEqual(list.map((e) => e.b2b_group), [null, null, null], 'a group of one is cleared')
  assert.equal(withSetTag(list, 0, 'Detox')[0].set_tag, 'Detox')
  assert.equal(withSetTag(list, 0, '   ')[0].set_tag, null)
  assert.equal(withSetTag(list, 0, 'x'.repeat(60))[0].set_tag.length, 40)
  assert.deepEqual(tidyGroups([{ b2b_group: 3 }, { b2b_group: 4 }, { b2b_group: 4 }]).map((e) => e.b2b_group), [null, 4, 4])
})

// ---- The review trigger -----------------------------------------------------------------------------------------------

// A club show in New York: 2026-12-10 21:00 EST = 02:00Z on the 11th. Without a timetable it is over 6 h later, plus a 2 h grace.
const club = { id: 'club', date_time: '2026-12-11T02:00:00Z', title: 'Club night' }
const at = (iso) => new Date(iso)

test('a review is due at the next 10:00 New York time after the companion closes', () => {
  // The companion closes at 2026-12-11T10:00:00Z (05:00 EST); 10:00 EST is 15:00Z the same day.
  assert.equal(reviewDueAt('2026-12-11T10:00:00Z'), '2026-12-11T15:00:00.000Z')
  // Closing after 10:00 local waits for the next morning.
  assert.equal(reviewDueAt('2026-12-11T16:00:00Z'), '2026-12-12T15:00:00.000Z')
  // Exactly 10:00 is due then.
  assert.equal(reviewDueAt('2026-12-11T15:00:00Z'), '2026-12-11T15:00:00.000Z')
})

test('a prompt needs a Going show that is over and not yet reviewed; it carries its own dedupe key', () => {
  assert.deepEqual(reviewPrompts([club], new Set(), [club], at('2026-12-11T09:00:00Z')), [], 'still inside the companion window')
  const [prompt] = reviewPrompts([club], new Set(), [club], at('2026-12-11T12:00:00Z'))
  assert.equal(prompt.dedupeKey, 'attendance-review:club')
  assert.deepEqual(prompt.shows.map((show) => show.id), ['club'])
  assert.equal(isReviewOpen(prompt, at('2026-12-11T12:00:00Z')), true, 'the card shows as soon as the show is over')
  assert.equal(isReviewDue(prompt, at('2026-12-11T12:00:00Z')), false, 'a notification waits for the morning')
  assert.equal(isReviewDue(prompt, at('2026-12-11T15:30:00Z')), true)
  assert.equal(isReviewDue(prompt, at('2026-12-19T15:30:00Z')), false, 'one nudge, for seven days at most')
  assert.equal(isReviewOpen(prompt, at('2026-12-26T12:00:00Z')), false, 'the card stops after two weeks')
  assert.deepEqual(reviewPrompts([club], new Set(['club']), [club], at('2026-12-11T12:00:00Z')), [], 'reviewed or dismissed: never again')
})

test('a published timetable that runs late keeps the show open for review', () => {
  // Without a timetable the companion closes 02:00Z + 6 h + 2 h grace = 10:00Z. A set ending at 12:00Z closes it at 14:00Z.
  const later = { ...club, schedule: [{ kind: 'set', starts_at: '2026-12-11T09:00:00Z', ends_at: '2026-12-11T12:00:00Z' }] }
  assert.equal(reviewPrompts([club], new Set(), [club], at('2026-12-11T11:00:00Z')).length, 1)
  assert.deepEqual(reviewPrompts([later], new Set(), [later], at('2026-12-11T11:00:00Z')), [])
  assert.equal(reviewPrompts([later], new Set(), [later], at('2026-12-11T14:30:00Z')).length, 1)
})

test('a festival is one prompt per edition, due after its last day, listing the unreviewed Going days', () => {
  const day = (id, iso) => ({ id, date_time: iso, title: 'Fest ' + id, festivalId: 'fest' })
  const d1 = day('d1', '2026-12-04T19:00:00Z')
  const d2 = day('d2', '2026-12-05T19:00:00Z')
  const d3 = day('d3', '2026-12-06T19:00:00Z')
  const old = day('old', '2025-12-05T19:00:00Z')
  const everyDay = [old, d1, d2, d3]
  // Going to d1 and d2 only; d3 is the last day and is still running.
  assert.deepEqual(reviewPrompts([d1, d2], new Set(), everyDay, at('2026-12-06T20:00:00Z')), [])
  const prompts = reviewPrompts([d1, d2], new Set(), everyDay, at('2026-12-07T12:00:00Z'))
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].festival, true)
  assert.deepEqual(prompts[0].shows.map((show) => show.id), ['d1', 'd2'])
  assert.equal(prompts[0].dedupeKey, 'attendance-review:d1')
  // A day already reviewed drops out of the list but the key stays stable for the edition.
  const [partial] = reviewPrompts([d1, d2], new Set(['d1']), everyDay, at('2026-12-07T12:00:00Z'))
  assert.deepEqual(partial.shows.map((show) => show.id), ['d2'])
  assert.equal(partial.dedupeKey, 'attendance-review:d1')
  // Last year's edition is its own prompt.
  const both = reviewPrompts([old, d1], new Set(), everyDay, at('2026-12-07T12:00:00Z'))
  assert.equal(both.length, 2)
})
