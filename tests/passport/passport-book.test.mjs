// FT-0202: which page holds which stamp, what is printed on it, and which stamps are pressed. The totals are buildPassport's. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { buildPassport } = await import('../../lib/passport.ts')
const { buildBook, holderInitials, holderNumber, machineLines, placeLine, EMPTY_PAGE } = await import('../../lib/passport-book.ts')
const { cityIdentity } = await import('../../lib/place-identity.ts')
const { clearAllPassportSeen, parseSeen, planMoments, readSeen, splitDue, writeSeen, SEEN_KEY_PREFIX } = await import('../../lib/passport-seen.ts')

const fact = (id, day, venue, city = 'Boston', region = 'MA', country = 'US') => {
  const identity = cityIdentity({ city, region, country })
  return { id, day, startsAt: `${day}T00:00:00Z`, venue: `venue:${venue}`, city: identity?.key ?? null, festival: null, artists: [], artistIds: [], place: { venueName: `Hall ${venue}`, city: identity?.name ?? null, region, country }, show: { title: `Night ${id}`, slug: `night-${id}` } }
}
const planned = (venue, day, cityKey, cityName, country = null) => ({ key: `venue:${venue}`, name: `Hall ${venue}`, cityKey, cityName, region: null, country, shows: [{ id: `p${venue}`, slug: null, day, title: 'Later' }] })

test('the booklet holds exactly the venues the Passport counts, four to a page, each with all of its shows', () => {
  const facts = [...Array.from({ length: 9 }, (_, i) => fact(`a${i}`, `2025-01-0${i + 1}`, i)), fact('again', '2026-02-02', 0), fact('x', '2025-03-01', 'x', 'London', null, 'GB'), fact('u', '2024-01-01', 'u', null, null, null)]
  const passport = buildPassport(facts), book = buildBook(passport, [])
  assert.equal(book.visited.length, passport.totals.venues)
  assert.equal(new Set(book.stamps.map((stamp) => stamp.key)).size, 11)
  assert.deepEqual(book.pages.map((page) => page.label), ['Inside cover', 'Holder', 'Boston', 'Boston', 'Boston', 'London', 'Unknown city', 'Unused page'])
  assert.deepEqual(book.stamps[0].shows.map((show) => show.id), ['a0', 'again'])
  assert.equal(book.newest.key, 'venue:x')
  for (const stamp of book.stamps) assert.ok(book.pages[stamp.page].stamps.includes(stamp))
  assert.deepEqual(book.contents.map((entry) => [entry.label, entry.page, entry.detail]), [['Holder', 1, ''], ['Boston', 2, '9 venues'], ['London', 5, '1 venue'], ['Unknown city', 6, '1 venue']])
})

test('a page head names only what is known, without empty commas', () => {
  assert.equal(placeLine('Boston', 'MA', 'US'), 'Massachusetts, United States')
  assert.equal(placeLine('São Paulo', 'são paulo', 'BR'), 'Brazil')
  assert.equal(placeLine('London', null, 'GB'), 'United Kingdom')
  assert.equal(placeLine('Somewhere', null, null), '')
})

test('upcoming venues are outlines after the stamps; a stamped venue has none, and their own cities come last', () => {
  const passport = buildPassport([fact('1', '2025-01-01', 1)])
  const boston = passport.groups[0].regions[0].cities[0].key
  const book = buildBook(passport, [planned('z', '2027-05-01', 'city:nowhere', 'Nowhere'), planned(1, '2027-01-01', boston, 'Boston', 'US'), planned(2, '2027-02-01', boston, 'Boston', 'US'), planned(3, '2027-06-01', 'city:oslo', 'Oslo', 'NO')])
  assert.deepEqual(book.stamps.map((stamp) => [stamp.key, stamp.planned]), [['venue:1', false], ['venue:2', true], ['venue:3', true], ['venue:z', true]])
  assert.deepEqual(book.pages.slice(2).map((page) => page.label), ['Boston', 'Oslo', 'Nowhere', 'Unused page'])
  assert.equal(book.visited.length, passport.totals.venues, 'plans are never counted')
})

test('an empty Passport has the holder and one page that says how stamps are earned', () => {
  const book = buildBook(buildPassport([]), [])
  assert.deepEqual(book.pages.map((page) => page.kind), ['endpaper', 'holder', 'blank'])
  assert.equal(book.pages[2].title, EMPTY_PAGE.title)
  assert.equal(book.newest, null)
})

test('the holder number is eight digits that do not contain the account id; machine lines are always 42 plain characters', () => {
  const id = '11111111-2222-4333-8444-555555555555'
  assert.match(holderNumber(id), /^\d{8}$/)
  assert.equal(holderNumber(id), holderNumber(id))
  assert.ok(!id.replaceAll('-', '').includes(holderNumber(id)))
  for (const name of ['Avery Lin', '東京', '', '<img src=x onerror=alert(1)>', 'Ø'.repeat(90)]) {
    for (const line of machineLines({ name, number: '12345678' }, buildPassport([]), null, null)) assert.match(line, /^[A-Z0-9<]{42}$/)
    assert.ok(holderInitials(name))
  }
})

test('first opening on an account: every stamp waits, and at most three in a row are pressed (FT-0381)', () => {
  const waiting = planMoments(parseSeen([]), ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual([...waiting], ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(splitDue(['a', 'b', 'c', 'd'], waiting), { press: ['a', 'b', 'c'], appear: ['d'] })
})

test('later: only stamps not yet on the record wait; a record that cannot be read leaves every stamp there', () => {
  assert.deepEqual([...planMoments(parseSeen(['a']), ['a', 'b'])], ['b'])
  for (const value of [undefined, null, '', {}, [1]]) assert.equal(planMoments(parseSeen(value), ['a']).size, 0, String(value))
})

test('the record is the account\'s: read from it, added to as stamps are pressed, and kept for no other account (FT-0381)', async () => {
  const sent = []
  let reply = { ok: true, stamped: ['a'] }
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    if (init.method === 'POST') { sent.push(JSON.parse(init.body).keys); return { ok: true } }
    return { ok: reply.ok, json: async () => ({ stamped: reply.stamped }) }
  }
  const map = new Map([['other', 'kept'], [`${SEEN_KEY_PREFIX}one`, '["z"]']])
  globalThis.window = { localStorage: { get length() { return map.size }, key: (i) => [...map.keys()][i] ?? null, removeItem: (k) => map.delete(k) } }
  try {
    assert.deepEqual([...await readSeen('one')], ['a'], 'the 2.2.0 browser record is not read')
    writeSeen('one', 'b'); writeSeen('one', 'c')
    await new Promise((resolve) => setTimeout(resolve))
    assert.deepEqual(sent, [['b', 'c']])
    assert.deepEqual([...await readSeen('one')], ['a', 'b', 'c'], 'not pressed twice before the account answers')
    assert.deepEqual([...await readSeen('two')], ['a'])
    clearAllPassportSeen()
    assert.deepEqual([...map.keys()], ['other'])
    assert.deepEqual([...await readSeen('one')], ['a'])
    reply = { ok: false }
    assert.equal(await readSeen('one'), 'unknown')
  } finally { globalThis.fetch = realFetch; delete globalThis.window }
})
