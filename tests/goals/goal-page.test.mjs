// FT-0201: what the Goals page draws. A goal's number is the length of the list of what counted, for every kind; plans are shown and never
// counted; each reached goal names the show that finished it. Pure, synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { buildGoalPage, PIECES_SENT } = await import('../../lib/goal-page.ts')
const { goalPieces, goalCount, GOAL_KINDS, GOAL_TEMPLATES, yearPeriod, lifetimePeriod } = await import('../../lib/goals.ts')

const NOW = new Date('2027-06-15T16:00:00Z')
const person = (id) => ({ key: `artist:${id}`, name: `Name ${id}`, artistId: id })
const fact = (id, day, over = {}) => {
  const people = (over.acts ?? []).map(person)
  return { id, day, startsAt: `${day}T23:00:00Z`, venue: 'venue:hall', city: 'boston', festival: null, artists: people.map((one) => one.key), artistIds: people.map((one) => one.artistId), people,
    place: { venueName: 'Hall', city: 'Boston', region: null, country: null }, show: { title: `Show ${id}`, slug: null, venue: 'Hall', city: 'Boston', poster_url: null, time_zone: null }, ...over }
}
const row = (kind, target, over = {}) => ({ id: `${kind}-${target}`, kind, target, artist_id: null, ...yearPeriod(2027), created_at: '2027-01-01T00:00:00Z', celebrated_at: null, ...over })
const PAST = [
  fact('p0', '2026-11-01', { acts: ['a'] }),
  fact('p1', '2027-02-01', { acts: ['a', 'b'] }),
  fact('p2', '2027-03-01', { acts: ['b', 'c'], venue: 'venue:barn', city: 'portland', place: { venueName: 'Barn', city: 'Portland', region: null, country: null }, festival: 'f1' }),
  fact('p3', '2027-03-02', { acts: ['c'], venue: 'venue:barn', city: 'portland', festival: 'f1' }),
]
const AHEAD = [fact('n1', '2027-07-01', { acts: ['a', 'd'] }), fact('n2', '2027-08-01', { acts: ['e'] })]
const bucketList = new Map([['b', [{ from: '2027-01-01T00:00:00Z', until: null }]], ['d', [{ from: '2027-01-01T00:00:00Z', until: null }]]])
const build = (goals, over = {}) => buildGoalPage({ goals, context: { facts: PAST, bucketList, ...over.context }, ahead: AHEAD, chances: new Map(), now: NOW, ...over })

test('for every kind the number is the length of the list, in the year and all time', () => {
  for (const kind of GOAL_KINDS) for (const period of [yearPeriod(2027), yearPeriod(2026), lifetimePeriod()]) {
    const goal = { kind, artist_id: kind === 'artist' ? 'c' : null, ...period }
    assert.equal(goalPieces(goal, { facts: PAST, bucketList }).length, goalCount(goal, { facts: PAST, bucketList }), kind)
  }
  const year = (kind, artist_id = null) => goalPieces({ kind, artist_id, ...yearPeriod(2027) }, { facts: PAST, bucketList }).map((piece) => `${piece.fact.id}${piece.key ? ` ${piece.key}` : ''}`)
  assert.deepEqual(year('unique_artists'), ['p1 artist:a', 'p1 artist:b', 'p2 artist:c'], 'each artist at the first show that counts')
  assert.deepEqual(year('new_artists'), ['p1 artist:b', 'p2 artist:c'], 'a was seen the year before')
  assert.deepEqual(year('new_venues'), ['p2 venue:barn'])
  assert.deepEqual(year('cities'), ['p1 boston', 'p2 portland'])
  assert.deepEqual(year('festivals'), ['p2 f1'])
  assert.deepEqual(year('bucket_list'), ['p1 b'])
  assert.deepEqual(year('artist', 'c'), ['p2', 'p3'])
})

test('the order the shows are read in changes nothing', () => {
  const back = [...PAST].reverse()
  for (const kind of GOAL_KINDS) {
    const goal = { kind, artist_id: kind === 'artist' ? 'c' : null, ...yearPeriod(2027) }
    assert.deepEqual(goalPieces(goal, { facts: back, bucketList }).map((piece) => piece.fact.id), goalPieces(goal, { facts: PAST, bucketList }).map((piece) => piece.fact.id), kind)
  }
})

test('plans add only what is new, never more than the target needs, and are never counted', () => {
  const { goals: [artists, shows, list], artists: people } = build([row('unique_artists', 5), row('shows', 4), row('bucket_list', 2)])
  assert.deepEqual([artists.current, artists.reached], [3, false])
  assert.deepEqual(artists.ahead, [{ show: 'n1', artist: 'artist:d' }, { show: 'n2', artist: 'artist:e' }], 'a is counted already')
  assert.deepEqual([shows.current, shows.ahead], [3, [{ show: 'n1' }]], 'one is enough')
  assert.deepEqual([list.current, list.ahead], [1, [{ show: 'n1', artist: 'artist:d' }]])
  assert.equal(people['artist:d'].name, 'Name d')
})

test('a reached goal names the show that reached its target, not the latest one, and has no plans', () => {
  const { goals: [goal] } = build([row('shows', 2)])
  assert.deepEqual([goal.current, goal.reached, goal.finish, goal.ahead], [3, true, { show: 'p2' }, []])
})

test('a goal that has ended has no plans; one that has not started shows the plans that fall in it', () => {
  const { goals: [ended, later] } = build([row('shows', 9, yearPeriod(2026)), row('shows', 3, { period_kind: 'custom', period_start: '2027-08-01', period_end: '2027-08-31' })])
  assert.deepEqual([ended.state, ended.current, ended.ahead], ['ended', 1, []])
  assert.deepEqual([later.state, later.current, later.ahead], ['upcoming', 0, [{ show: 'n2' }]])
})

test('an artist goal: the next show the member has not answered is offered only when nothing is planned, inside the goal\'s dates', () => {
  const chance = (id, date_time, maybe = false) => ({ id, slug: null, date_time, venue: 'Hall', time_zone: null, maybe })
  const chances = new Map([['c', [chance('x1', '2027-09-01T23:00:00Z')]], ['a', [chance('x2', '2027-09-02T23:00:00Z')]]])
  const { goals: [open, planned, narrow] } = build([row('artist', 3, { artist_id: 'c' }), row('artist', 3, { id: 'a', artist_id: 'a' }), row('artist', 5, { id: 'n', artist_id: 'c', period_kind: 'custom', period_start: '2027-01-01', period_end: '2027-07-31' })], { chances })
  assert.equal(open.chance.id, 'x1')
  assert.deepEqual([planned.chance, planned.ahead], [null, [{ show: 'n1' }]])
  assert.equal(narrow.chance, null)
})

test('an artist goal says the artist is on the bucket list only while they are still to see', () => {
  const listed = (windows) => build([row('artist', 5, { artist_id: 'c' })], { context: { facts: PAST, bucketList: new Map([['c', windows]]) } }).goals[0].listed
  assert.equal(listed([{ from: '2027-01-01T00:00:00Z', until: null }]), false, 'seen since')
  assert.equal(listed([{ from: '2027-05-01T00:00:00Z', until: null }]), true)
  assert.equal(listed([{ from: '2027-01-01T00:00:00Z', until: '2027-05-01T00:00:00Z' }]), false, 'only an earlier listing')
})

test('at most the latest pieces travel, the number is the full one, and only the shows and artists on them are named', () => {
  const many = Array.from({ length: 90 }, (_, index) => fact(`m${index}`, `2027-0${1 + Math.floor(index / 28)}-${String(1 + (index % 28)).padStart(2, '0')}`))
  const page = build([row('shows', 200)], { context: { facts: many, bucketList: new Map() }, ahead: [] })
  assert.deepEqual([page.goals[0].current, page.goals[0].counted.length, page.goals[0].counted.at(-1).show, Object.keys(page.shows).length], [90, PIECES_SENT, 'm89', PIECES_SENT])
  assert.equal(page.starts, null)
})

test('without a goal every template says where it would start, with its latest pictures; a goal removes them', () => {
  const { starts, goals } = build([])
  assert.equal(goals.length, 0)
  assert.deepEqual(starts.map((start) => start.count), [3, 3, 2, 1, 1, 2, 0, 1])
  assert.equal(starts.length, GOAL_TEMPLATES.length)
  assert.deepEqual(starts[0].latest, [{ show: 'p1' }, { show: 'p2' }, { show: 'p3' }])
})
