// FT-0377: what an artist or venue page says about the viewer's own history: which shows count, their numbers, the next plan, the
// sentences, and the artists seen at a venue. Pure rules on synthetic data; the routes are covered in attendance-finance.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { communityFacts, goalLine, historyHighlights, historySentence, ordinal, personalHistory, setsLine, shortDay, times, writtenDay } = await import('../../lib/entity-history.ts')
const { artistsSeenHere } = await import('../../lib/artists-seen-here.ts')

const NOW = new Date('2026-06-15T16:00:00Z')
const show = (id, day, extra = {}) => ({ id, slug: id, title: `Night ${id}`, date_time: `${day}T23:00:00Z`, venue: 'Hall', city: 'Boston', poster_url: null, myStatus: null, ...extra })
const went = (id, day, seenByMe = true) => show(id, day, { myStatus: 'going', seenByMe })
const ids = (list) => list.map((item) => item.id)

test('an artist page counts only the shows where I saw the artist; a venue page counts every visit', () => {
  const shows = [went('c', '2026-03-01'), went('a', '2024-01-01'), went('b', '2025-01-01', false), show('d', '2026-02-01'), show('e', '2026-02-02', { myStatus: 'maybe' })]
  const artist = personalHistory('artist', shows, NOW)
  assert.deepEqual(ids(artist.seen), ['a', 'c'], 'oldest first, without the show where I missed them')
  assert.equal(artist.missed.id, 'b')
  const venue = personalHistory('venue', shows, NOW)
  assert.deepEqual(ids(venue.seen), ['a', 'b', 'c'])
  assert.equal(venue.missed, null, 'nobody misses a venue they went to')
})

test('a planned show is never counted; the next one is the nearest I am going to', () => {
  const shows = [show('maybe', '2026-07-01', { myStatus: 'maybe' }), show('later', '2026-09-01', { myStatus: 'going' }), show('soon', '2026-08-01', { myStatus: 'going' })]
  const history = personalHistory('artist', shows, NOW)
  assert.deepEqual([history.seen.length, history.next.id, history.soonest.id], [0, 'soon', 'maybe'])
  // It counts once it has started, not before.
  assert.equal(personalHistory('venue', shows, new Date('2026-08-01T22:59:59Z')).seen.length, 0)
  assert.deepEqual(ids(personalHistory('venue', shows, new Date('2026-08-01T23:00:01Z')).seen), ['soon'])
})

test('the highlights keep the first and the latest shows with their own numbers, and say how many are between', () => {
  const past = Array.from({ length: 23 }, (_, i) => went(`p${String(i + 1).padStart(2, '0')}`, `20${String(i + 1).padStart(2, '0')}-01-01`))
  const history = personalHistory('artist', [...past, show('next', '2026-08-01', { myStatus: 'going' })], NOW)
  const wide = historyHighlights(history, 6)
  assert.deepEqual(wide.shown.map(({ show: { id }, nth }) => [id, nth]), [['p01', 1], ['p20', 20], ['p21', 21], ['p22', 22], ['p23', 23]])
  assert.equal(wide.folded, 18)
  assert.deepEqual([wide.next.show.id, wide.next.nth], ['next', 24])
  const narrow = historyHighlights(history, 2)
  assert.deepEqual(narrow.shown.map(({ nth }) => nth), [1, 23], 'the first and the latest always stand')
  // Nothing is folded when everything fits, and a plan alone has no highlights: the sentence says it.
  assert.deepEqual(historyHighlights(personalHistory('artist', past.slice(0, 2), NOW), 3), { shown: [{ show: past[0], nth: 1 }, { show: past[1], nth: 2 }], folded: 0, next: null })
  assert.deepEqual(historyHighlights(personalHistory('artist', [show('n', '2026-08-01', { myStatus: 'going' })], NOW), 6), { shown: [], folded: 0, next: null })
})

test('the sentence says what is true of me: seen, planned or not yet', () => {
  const sentence = (kind, shows) => historySentence(kind, 'Night Bureau', personalHistory(kind, shows, NOW), NOW)
  const many = Array.from({ length: 23 }, (_, i) => went(String(i), `20${String(i + 1).padStart(2, '0')}-01-01`))
  assert.equal(sentence('artist', many), 'You’ve seen Night Bureau 23 times')
  assert.equal(sentence('artist', many.slice(0, 1)), 'You’ve seen Night Bureau once')
  assert.equal(sentence('venue', many.slice(0, 2)), 'You’ve been here twice')
  assert.equal(sentence('artist', [show('n', '2026-08-01', { myStatus: 'going' })]), 'Your first time seeing Night Bureau is Saturday, August 1')
  assert.equal(sentence('venue', [show('n', '2027-01-22', { myStatus: 'going' })]), 'Your first night here is Friday, January 22, 2027')
  assert.equal(sentence('artist', [show('x', '2026-08-01', { myStatus: 'maybe' }), went('missed', '2025-01-01', false)]), 'You haven’t seen Night Bureau yet')
  assert.equal(sentence('venue', []), 'You haven’t been here yet')
})

test('numbers and days read as written, in the venue’s own time zone', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 1002].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th', '1,002nd'])
  assert.deepEqual([1, 2, 3].map(times), ['once', 'twice', '3 times'])
  const late = { date_time: '2026-03-15T03:30:00Z', venue_time_zone: 'America/New_York' }
  assert.equal(writtenDay(late, NOW), 'Saturday, March 14')
  assert.equal(shortDay(late), 'Mar 14, 2026')
  assert.equal(shortDay({ ...late, venue_time_zone: 'Asia/Tokyo' }), 'Mar 15, 2026')
})

test('the sets line appears only when it says more than the number of shows', () => {
  const sets = (extra) => ({ shows: 4, sets: 4, b2bSets: 0, tags: [], ...extra })
  assert.equal(setsLine(undefined), null)
  assert.equal(setsLine(sets({})), null)
  assert.equal(setsLine(sets({ sets: 0 })), null)
  assert.equal(setsLine(sets({ sets: 5 })), '5 sets in all')
  assert.equal(setsLine(sets({ b2bSets: 1, tags: [{ tag: 'Sunrise set', count: 2 }, { tag: 'Live', count: 1 }] })), '4 sets in all · 1 back-to-back · Sunrise set ×2 · Live')
})

test('a goal reads as a goal with its progress', () => {
  const goal = (extra) => ({ id: 'g', target: 5, current: 4, reached: false, period_kind: 'year', period_start: '2026-01-01', period_end: '2026-12-31', ...extra })
  assert.equal(goalLine(goal(), NOW), 'Your 2026 goal: see them 5 times. 4 so far.')
  assert.equal(goalLine(goal({ period_kind: 'lifetime', period_start: null, period_end: null, target: 1, current: 1, reached: true }), NOW), 'Your all-time goal: see them once. Reached, with 1 so far.')
})

test('community figures keep their own meaning and are never a row of zeros', () => {
  const community = { pastShows: 26, upcomingShows: 0, membersAttended: 9, attendances: 1204 }
  assert.deepEqual(communityFacts('artist', community, { Headliner: 20, Support: 6, Local: 0, Unspecified: 1 }), [
    { label: 'Past shows', value: '26' }, { label: 'People who saw them', value: '9' }, { label: 'Total attendances', value: '1,204' }, { label: 'Billed as', value: 'headliner 20, support 6' },
  ])
  assert.deepEqual(communityFacts('venue', { ...community, upcomingShows: 2 }).map(({ label }) => label), ['Past shows', 'Upcoming', 'Members who visited', 'Total visits'])
  assert.deepEqual(communityFacts('venue', { pastShows: 0, upcomingShows: 0, membersAttended: 0, attendances: 0 }), [])
})

test('the artists seen at a venue follow my own Artists Seen, one identity each, most seen first', () => {
  const entry = (id, name, artistId = null) => ({ id, billed_name: name, artist_id: artistId, billing: 'Headliner' })
  const billed = (artistId, slug, image) => ({ artist: 'x', position: 'Headliner', artist_id: artistId, artist_slug: slug, image_url: image })
  const attended = [
    { id: 's1', show_artists: [billed('a', 'aurora', null), billed('b', 'kit', '/kit.png')] },
    { id: 's2', show_artists: [billed('a', 'aurora', '/aurora.png')] },
    { id: 's3', show_artists: [billed('c', 'echo', null)] },
  ]
  const lineups = new Map([
    ['s1', [entry('1', 'Aurora', 'a'), entry('2', 'Kit', 'b')]],
    ['s2', [entry('3', 'Aurora', 'a'), entry('4', 'Aurora', 'a'), entry('5', 'The Larks')]],
    ['s3', [entry('6', 'Echo', 'c'), entry('7', 'Glass', 'd')]],
  ])
  const all = artistsSeenHere(attended, lineups, new Map())
  assert.deepEqual(all.map(({ name, shows }) => [name, shows]), [['Aurora', 2], ['Echo', 1], ['Glass', 1], ['The Larks', 1], ['Kit', 1]], 'a second set at one show is still one show')
  assert.deepEqual([all[0].slug, all[0].image], ['aurora', '/aurora.png'])
  assert.deepEqual([all[3].id, all[3].slug], [null, null], 'an unlinked name is listed without a page')
  const chosen = artistsSeenHere(attended, lineups, new Map([['s1', new Set(['1'])], ['s3', new Set()]]))
  assert.deepEqual(chosen.map(({ name }) => name), ['Aurora', 'The Larks'], 'artists I marked as missed are not claimed')
  assert.deepEqual(artistsSeenHere([], lineups, new Map()), [])
})
