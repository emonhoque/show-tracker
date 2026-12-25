// FT-0140: how the bucket list page is arranged, and the picture of an artist without one. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { arrangeBucket, byLetter, nameList, nextShow, showsInOrder, timeOnList } = await import('../../lib/bucket-list-page.ts')
const { nameInitials, nameLines, NAME_LEADING } = await import('../../lib/artwork/artist-name-art.ts')

const NOW = new Date('2026-12-22T12:00:00Z')
const night = (id, date_time) => ({ id, title: `Show ${id}`, date_time, venue: 'Hall', city: 'City', venue_time_zone: null, slug: null, poster_url: null })
const plan = (id, date_time, going = false) => ({ ...night(id, date_time), going, maybe: false })
const entry = (name, over = {}) => ({ artist_id: `id-${name}`, artist_name: name, image_url: null, created_at: '2026-01-01T00:00:00Z', alerts: false, completed_at: null, completed_show: null, upcoming: [], upcoming_total: 0, times_before: 0, ...over })
const names = (list) => list.map((item) => item.artist_name)

test('artists the member is going to see come first, then the other dates, each soonest first; the rest wait, newest first', () => {
  const page = arrangeBucket([
    entry('Later', { upcoming: [plan('1', '2027-03-01T00:00:00Z', true)] }), entry('Soon', { upcoming: [plan('2', '2026-12-24T00:00:00Z')] }),
    entry('Next', { upcoming: [plan('3', '2026-12-25T00:00:00Z'), plan('4', '2027-01-05T00:00:00Z', true)] }), entry('Old'), entry('New', { created_at: '2026-06-01T00:00:00Z' }),
  ], [], NOW)
  assert.deepEqual(names(page.dated), ['Next', 'Later', 'Soon'])
  assert.deepEqual(names(page.waiting), ['New', 'Old'])
  assert.equal(nextShow(page.dated[0]).id, '4', 'known by the show the member is going to')
  assert.deepEqual(showsInOrder(page.dated[0]).map((show) => show.id), ['4', '3'])
})

test('an artist listed again is still to see and keeps every earlier night under Seen, each with its own dates', () => {
  const seen = entry('Again', { completed_show: night('s3', '2026-10-01T00:00:00Z'), completed_at: '2026-10-01T00:00:00Z', created_at: '2026-05-01T00:00:00Z' })
  const earlier = [{ id: 'h1', artist_id: 'id-Again', artist_name: 'Again', image_url: null, listed_at: '2026-01-01T00:00:00Z', show: night('s1', '2026-03-01T00:00:00Z') }]
  const twice = arrangeBucket([seen], earlier, NOW)
  assert.deepEqual(twice.seen.map((item) => [item.show.id, item.listed_at.slice(0, 7), item.history]), [['s3', '2026-05', null], ['s1', '2026-01', 'h1']])
  assert.equal(new Set(twice.seen.map((item) => item.key)).size, 2)
  const open = arrangeBucket([entry('Again')], earlier, NOW)
  assert.deepEqual([names(open.open), names(open.seen)], [['Again'], ['Again']])
})

test('the latest night leads for a week, with everyone the member saw at it', () => {
  const at = (id, when) => ({ completed_show: night(id, when), completed_at: when })
  const list = [entry('B', at('n', '2026-12-20T00:00:00Z')), entry('A', at('n', '2026-12-20T00:00:00Z')), entry('C', at('m', '2026-12-19T00:00:00Z'))]
  assert.deepEqual(names(arrangeBucket(list, [], NOW).fresh), ['A', 'B'])
  assert.deepEqual(arrangeBucket(list, [], new Date('2026-12-28T00:00:00Z')).fresh, [])
})

test('A to Z: The is set aside, accents are on their letter, everything else is last', () => {
  const groups = byLetter(['The Slow Lanterns', '9 Volt', 'Émigré', 'Ember', 'The', 'aurora', '東京'].map((name) => ({ artist_name: name })))
  assert.deepEqual(groups.map(({ letter, entries }) => [letter, names(entries)]), [['A', ['aurora']], ['E', ['Ember', 'Émigré']], ['S', ['The Slow Lanterns']], ['T', ['The']], ['#', ['9 Volt', '東京']]])
})

test('how long an artist was on the list, and names in a sentence', () => {
  const on = (until) => timeOnList('2026-01-01T00:00:00Z', until)
  assert.deepEqual([on('2026-01-01T03:00:00Z'), on('2026-02-03T00:00:00Z'), on('2026-12-01T00:00:00Z'), on('2028-01-05T00:00:00Z')], ['1 day', '33 days', '11 months', '2 years'])
  assert.deepEqual([nameList(['A']), nameList(['A', 'B']), nameList(['A', 'B', 'C'])], ['A', 'A and B', 'A, B and C'])
})

test('a name always fits its picture, whatever its length or script', () => {
  assert.deepEqual(nameLines('Little Comet').lines, ['Little', 'Comet'])
  for (const name of ['X', 'Midnight Ferry', 'And the Very Long Orchestra of the Northern Harbor Lights and Friends', 'Supercalifragilisticexpialidocious', '東京事変東京事変', '']) {
    const { size, lines } = nameLines(name)
    assert.ok(lines.length * size * NAME_LEADING <= 84.001, `${name}: height`)
    assert.ok(size >= 9 && size <= 26)
  }
  assert.deepEqual(['Night Bureau', 'The Slow Lanterns', 'Sable & Finch', 'Moth', '東京'].map(nameInitials), ['NB', 'SL', 'SF', 'M', '東'])
})
