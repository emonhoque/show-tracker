// The community member profile (V2.2): which three achievements stand beside the name, the artists two members have in common, and what
// the page says and leaves out for members with much, little or nothing to show. Rendered with the shared jsdom harness; the reads are
// covered in tests/shows-and-attendance/attendance-finance.test.mjs and against the real database functions in tests/db.
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

// A fixed day late in a year: on the real one these checks would fail around New Year and while the year's shows are still to come.
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T17:00:00Z') })

const load = (path) => import(new URL(path, root).href)
const { RECENT, SHOWN_WHOLE, featuredEntries, profileBadges } = await load('lib/achievements/featured.ts')
const { artistsInCommon } = await load('lib/member-shared.ts')
const { WALL_PAGE, WALL_WHOLE, wallPageSize } = await load('lib/member-wall.ts')
const { MemberProfileView } = await load('components/MemberProfileView.tsx')

const badge = (artworkKey, over = {}) => ({
  id: artworkKey, artworkKey, name: artworkKey, description: `About ${artworkKey}`, years: [], secret: false, recordedAt: '2026-06-01T00:00:00Z', ...over,
})
const secret = (id, over) => badge(id, { artworkKey: 'secret', secret: true, ...over })
const keys = (entries) => entries.map((entry) => entry.id)

test('featured achievements: the furthest milestone, the most repeated yearly one and a one-time one, never the three highest numbers', () => {
  const entries = [
    badge('shows_100'), badge('diverse_taste_250'), badge('venue_master'),
    badge('year_warrior', { years: [2026, 2025] }), badge('home_turf', { years: [2026, 2025, 2024, 2023] }),
    secret('secret_x', { recordedAt: '2026-12-01T00:00:00Z' }),
  ]
  const { featured, more } = featuredEntries(entries)
  assert.equal(featured.length, 3)
  assert.equal(featured[0].id, 'shows_100', '6 of 7 steps is further along than 5 of 7 or 3 of 4')
  assert.equal(featured[1].id, 'home_turf')
  assert.ok(!featured.some((entry) => entry.secret), 'a secret takes a place only when nothing else is left')
  assert.deepEqual(keys(more), keys(entries).filter((id) => !keys(featured).includes(id)), 'the rest keep their order, without the three')
  assert.deepEqual(keys(featuredEntries([...entries].reverse()).featured), keys(featured), 'the order they arrive in changes nothing')
})

test('featured achievements: fewer than three, only secrets, and none', () => {
  assert.deepEqual(featuredEntries([]), { featured: [], more: [] })
  assert.deepEqual(keys(featuredEntries([badge('first_show')]).featured), ['first_show'])
  const few = featuredEntries([secret('secret_a'), badge('first_show')])
  assert.deepEqual([keys(few.featured), few.more], [['first_show', 'secret_a'], []])
  const secrets = featuredEntries(['a', 'b', 'c', 'd'].map((id, i) => secret(id, { recordedAt: `2026-0${i + 1}-01T00:00:00Z` })))
  assert.deepEqual([keys(secrets.featured), keys(secrets.more)], [['d', 'c', 'b'], ['a']])
})

test('badges: up to eleven are all there; from twelve, the three and the latest six others, with the full count', () => {
  const many = (count) => Array.from({ length: count }, (_, i) => badge(`one_${i}`, { recordedAt: new Date(Date.UTC(2026, 5, 30 - i)).toISOString() }))
  assert.deepEqual([RECENT, SHOWN_WHOLE], [6, 11])
  for (const count of [0, 1, 3, 4, 9, 11]) {
    const { featured, more, total } = profileBadges(many(count))
    assert.deepEqual([featured.length + more.length, total], [count, count], `${count}: nothing is held back`)
  }
  const entries = many(12), { featured, more, total } = profileBadges(entries)
  assert.deepEqual([featured.length, more.length, total], [3, 6, 12])
  assert.deepEqual(keys(featured), keys(featuredEntries(entries).featured), 'the choice of the three is unchanged')
  assert.deepEqual(keys(more), keys(entries.filter((entry) => !featured.includes(entry))).slice(0, 6), 'the latest of the others, in order')
})

test('the page: many badges open with the latest six; the rest is read once, when asked for, and every badge of the count is then there', async (t) => {
  const { act } = await import('react')
  const all = Array.from({ length: 14 }, (_, i) => badge(`one_${i}`, { name: `Badge ${i}`, recordedAt: new Date(Date.UTC(2026, 5, 30 - i)).toISOString() }))
  const badges = profileBadges(all)
  let asked = 0, answer = () => json({}, 500)
  await render(t, { shared, badges }, async (view) => {
    const items = () => view.container.querySelectorAll('.member-badges > li').length
    const more = () => view.container.querySelector('.member-badges-more button')
    assert.ok(headings(view).includes('14 badges'))
    assert.match(view.text(), /Earned most recently/)
    assert.deepEqual([items(), asked, more().textContent, more().getAttribute('aria-expanded')], [6, 0, 'Show all 14 badges', 'false'])
    more().focus()
    await act(async () => { more().click() }); await view.settle()
    assert.match(view.container.querySelector('.member-badges-more [role="alert"]').textContent, /could not be loaded/)
    assert.deepEqual([items(), more().textContent], [6, 'Try again'], 'what was there stays')
    answer = () => json({ badges: [] })
    await act(async () => { more().click() }); await view.settle()
    assert.equal(more().textContent, 'Try again', 'an empty answer for badges that exist is a failure')
    answer = () => json({ badges: all })
    await act(async () => { more().click() }); await view.settle()
    assert.deepEqual([items(), more().textContent, more().getAttribute('aria-expanded'), asked], [14, 'Show fewer', 'true', 3])
    assert.equal(view.window.document.activeElement, more(), 'the keyboard stays on the button')
    assert.ok(!view.container.querySelector('.member-badges-more [role="alert"]'))
    await view.click('What are they for?')
    assert.match(view.text(), /About one_13/)
    await act(async () => { more().click() })
    assert.equal(items(), 6)
    await act(async () => { more().click() }); await view.settle()
    assert.deepEqual([items(), asked], [14, 3], 'opening it again asks for nothing')
  }, { routes: { '/api/members/u1/badges': () => { asked += 1; return answer() } } })
})

test('the page: few badges have no button and ask for nothing; none beyond the three have no section', async (t) => {
  const all = Array.from({ length: 11 }, (_, i) => badge(`one_${i}`))
  await render(t, { shared, badges: profileBadges(all) }, async (view) => {
    assert.ok(headings(view).includes('11 badges'))
    assert.match(view.text(), /The other 8, newest first/)
    assert.deepEqual([view.container.querySelectorAll('.member-badges > li').length, view.has('.member-badges-more')], [8, false])
  })
  await render(t, { shared, badges: profileBadges(all.slice(0, 3)) }, async (view) => assert.ok(!view.has('.member-badges')))
})

test('artists in common: seen by both, whoever saw them where, ordered by what matters to both, without either count', () => {
  const show = (...lineup) => ({ lineup })
  const entry = (name, id = null, slot = 0) => ({ show_id: 's', slot, billed_name: name, artist_id: id, billing: 'Support', id: `${name}-${slot}` })
  const theirs = [show(entry('Aurora', 'a1')), show(entry('Aurora', 'a1')), show(entry('Echo', 'e1')), show(entry('Only Theirs', 'x1')), show(entry('The Larks'))]
  const mine = [show(entry('Echo', 'e1')), show(entry('Echo', 'e1')), show(entry('Aurora', 'a1')), show(entry('Aurora', 'a1')), show(entry('the larks'))]
  const common = artistsInCommon(theirs, mine)
  assert.deepEqual(common.map((artist) => artist.name), ['Aurora', 'Echo', 'The Larks'])
  assert.deepEqual(Object.keys(common[0]).sort(), ['artistId', 'name'], 'nobody is told who has seen them more')
  assert.deepEqual(artistsInCommon(theirs, []), [])
})

test('a page of the wall never leaves a few posters over', () => {
  assert.deepEqual([wallPageSize(WALL_WHOLE), wallPageSize(WALL_WHOLE + 1), wallPageSize(3)], [WALL_WHOLE, WALL_PAGE, 3])
})

const show = (n, over = {}) => ({
  id: `s${n}`, slug: `show-${n}`, title: `Show ${n}`, date_time: `2026-0${(n % 9) + 1}-10T01:00:00Z`, venue: 'Hall', city: 'Boston, MA', venue_id: null, poster_url: null, ...over,
})
const plan = (n, status, mine) => show(n, { date_time: `2099-0${n}-10T01:00:00Z`, status, mine })
const wallShow = (n, together = false) => ({ ...show(n), together })
const base = {
  profile: { id: 'u1', displayName: 'Rowan Vale', avatarUrl: null, username: 'rowan', bio: 'Front row.', pronouns: 'they/them' },
  viewer: { displayName: 'Mina', avatarUrl: null },
  totals: { shows: 14, artists: 9, venues: 1, firstAttended: '2017-02-10T01:00:00Z' },
  plans: [], shared: { count: 0, first: null, recent: [], artists: { named: [], total: 0 } },
  badges: { featured: [], more: [], total: 0 }, wall: { years: [], first: null }, hallOfFame: { concerts: [], sets: [], festivals: [], artists: [], songs: [], albums: [] }, unavailable: [],
}
const shared = { count: 7, first: { title: 'The Old One', date_time: '2018-03-10T01:00:00Z' }, recent: [show(1), show(2)], artists: { named: [{ name: 'Aurora', artistId: 'a1' }, { name: 'Echo', artistId: null }], total: 9 } }
const render = (t, over, check, { isOwner = false, routes = {} } = {}) =>
  mount(t, async () => ({ default: () => createElement(MemberProfileView, { data: { ...base, ...over }, isOwner }) }), routes, check)
const headings = (view) => [...view.container.querySelectorAll('h1, h2, h3')].map((node) => node.textContent)

test('the page: identity, shared experiences, plans, the other badges, and the wall last', async (t) => {
  await render(t, {
    shared, plans: [plan(1, 'going', 'going'), plan(2, 'maybe', 'going'), plan(3, 'going', 'maybe'), plan(4, 'going', 'not_going')],
    badges: { featured: [badge('first_show', { name: 'Debut' })], more: [badge('home_turf', { name: 'Home Turf', years: [2026, 2025] }), badge('year_warrior', { name: 'Year Warrior', years: [2026] })], total: 3 },
    wall: { years: [{ year: 2026, shows: 2 }, { year: 2025, shows: 12 }], first: { year: 2026, shows: [wallShow(3, true), wallShow(4)], total: 2, next: null } },
  }, async (view) => {
    assert.deepEqual(headings(view), ['Rowan Vale', '7 shows together', 'Next together', 'Last together', 'You’ve both seen', 'Coming up', '3 badges', 'Past shows'])
    assert.match(view.text(), /14 shows, 9 artists, 1 venue since February 2017/)
    assert.match(view.text(), /From The Old One in March 2018 to Show 1 in February 2026\./)
    assert.match(view.text(), /Aurora, Echo and 7 more/)
    assert.equal(view.container.querySelectorAll('.member-tally line').length, 5 + 2, 'every shared show is a stroke')
    assert.deepEqual([...view.container.querySelectorAll('.member-next .member-answer')].map((node) => node.textContent), ['You’re both going', 'You’re going, Rowan Vale said maybe'])
    assert.match(view.text(), /and 1 more below/, 'a Not going of the viewer is not a plan together')
    assert.deepEqual([...view.container.querySelectorAll('.member-gallery .member-mine')].map((node) => node.textContent.replace(/^M/, '')), ['You’re going', 'You’re going', 'You said maybe', 'You’re not going'])
    // The yearly badges say how many years; what each is for is one press away.
    assert.match(view.text(), /Home Turf2 years/); assert.match(view.text(), /Year Warrior1 year/)
    await view.click('What are they for?')
    assert.match(view.text(), /About home_turf 2026, 2025/)
    // The wall: each poster is named in full for a screen reader, with whether the viewer was there.
    const tiles = [...view.container.querySelectorAll('.member-wall > li')]
    assert.match(tiles[0].querySelector('a').getAttribute('aria-label'), /^Show 3, Thu Apr 9, Hall\. You were there too$/)
    assert.ok(tiles[0].hasAttribute('data-together') && !tiles[1].hasAttribute('data-together'))
    assert.deepEqual(tiles.map((tile) => tile.querySelector('.member-wall-text').textContent), ['Show 3Thu Apr 9', 'Show 4Sat May 9'], 'title and date under every poster')
    assert.doesNotMatch(view.text(), /Titles/, 'one layout, no switch')
    assert.equal(tiles[0].querySelectorAll('[data-slot="avatar"]').length, 2)
    assert.doesNotMatch(tiles[1].querySelector('a').getAttribute('aria-label'), /You were/)
  })
})

test('the page: another year and more of it are read when asked for, and a failure can be tried again', async (t) => {
  const asked = []
  let fail = true
  await render(t, { shared, wall: { years: [{ year: 2026, shows: 2 }, { year: 2025, shows: 60 }], first: { year: 2026, shows: [wallShow(3), wallShow(4)], total: 2, next: null } } }, async (view) => {
    const tiles = () => view.container.querySelectorAll('.member-wall > li').length
    assert.deepEqual([tiles(), asked.length], [2, 0], 'opening the page reads only the newest year')
    await view.click('202560'); await view.settle()
    assert.match(view.text(), /2025 could not be loaded\./)
    assert.equal(tiles(), 2, 'what was there stays')
    assert.match(view.container.querySelector('.member-years [aria-pressed="true"]').textContent, /^2026/, 'and the marked year is the one whose posters are shown')
    assert.ok(view.container.querySelector('.member-wall-failed + .member-wall'), 'the message stands above them')
    fail = false
    await view.click('Try again'); await view.settle()
    assert.equal(tiles(), 36)
    await view.click('Show 24 more'); await view.settle()
    assert.equal(tiles(), 60)
    assert.deepEqual(asked, ['0', '0', '36'])
  }, { routes: { '/api/members/u1/shows': (init, url) => {
    assert.equal(url.searchParams.get('year'), '2025')
    asked.push(url.searchParams.get('offset'))
    if (fail) return json({}, 500)
    const from = Number(asked.at(-1))
    return json({ shows: Array.from({ length: from ? 24 : 36 }, (_, i) => wallShow(100 + from + i)), total: 60, next: from ? null : 36 })
  } } })
})

test('the page: nothing in common, artists only, first plan only: no empty sections and no placeholders', async (t) => {
  await render(t, {}, async (view) => {
    assert.deepEqual(headings(view), ['Rowan Vale'])
    assert.match(view.text(), /No shows together yet/)
  })
  await render(t, { shared: { ...base.shared, artists: { named: [{ name: 'Aurora', artistId: 'a1' }], total: 1 } } }, async (view) => {
    assert.deepEqual(headings(view), ['Rowan Vale', 'No shows together yet', 'You’ve both seen'])
    assert.match(view.text(), /You have both seen 1 artist, just never at the same show\./)
    assert.ok(!view.has('.member-tally'))
  })
  await render(t, { plans: [plan(1, 'maybe', 'maybe')] }, async (view) => {
    assert.match(view.text(), /The first one is still a maybe\./); assert.match(view.text(), /You both said maybe/)
    assert.doesNotMatch(view.text(), /both going/)
  })
  await render(t, { totals: { shows: 0, artists: 0, venues: 0, firstAttended: null }, profile: { ...base.profile, bio: null, username: null, pronouns: null } }, async (view) => {
    assert.deepEqual(headings(view), ['Rowan Vale'])
    assert.match(view.text(), /No shows yet/); assert.doesNotMatch(view.text(), /together|0 shows/)
  })
})

test('the page: your own profile has the edit link and nothing about yourself with yourself; failed reads never show a zero', async (t) => {
  await render(t, { viewer: null, shared: null, plans: [plan(1, 'going', null)] }, async (view) => {
    assert.ok(view.has('a[title="Edit profile in Settings"]'))
    assert.ok(!view.has('.member-shared') && !view.has('.member-mine'))
    assert.doesNotMatch(view.text(), /together/)
  }, { isOwner: true })
  await render(t, { shared: null, totals: { shows: 0, artists: 0, venues: 0, firstAttended: null }, unavailable: ['shows', 'badges'] }, async (view) => {
    assert.match(view.text(), /Attendance could not be loaded right now\./); assert.match(view.text(), /Badges could not be loaded right now\./)
    assert.doesNotMatch(view.text(), /No shows|0 more/); assert.ok(!view.has('a[title="Edit profile in Settings"]'))
  })
})

test('the wall: an empty answer for shows that exist is shown as a failure, not an empty wall', async (t) => {
  let empty = true
  await render(t, { shared, wall: { years: [{ year: 2026, shows: 1 }, { year: 2025, shows: 1 }], first: { year: 2026, shows: [wallShow(3, true)], total: 1, next: null } } }, async (view) => {
    const withYou = [...view.container.querySelectorAll('.member-years button')].find((button) => /With you/.test(button.textContent))
    const { act } = await import('react'); await act(async () => { withYou.click() }); await view.settle()
    assert.match(view.text(), /Shows together could not be loaded\./)
    empty = false
    await view.click('Try again'); await view.settle()
    assert.doesNotMatch(view.text(), /could not be loaded/)
    assert.equal(view.container.querySelectorAll('.member-wall > li').length, 1)
  }, { routes: { '/api/members/u1/shows': () => json({ shows: empty ? [] : [wallShow(5, true)], total: empty ? 0 : 1, next: null }) } })
})

// Top Picks (FT-0389): one closed bar, the member's own order, no space for an empty category, nothing at all for another member when nothing is
// chosen, and the editor for the member themselves. The choices are checked by the database (tests/db/features/hall-of-fame-database.mjs).
const fameShow = (n, over = {}) => ({ id: `f-${n}`, slug: null, title: `Fame ${n}`, date_time: `2025-0${n}-10T01:00:00Z`, venue: 'Hall', city: 'Boston', poster_url: null, ...over })
const fameConcert = (n) => ({ kind: 'concert', key: `f-${n}`, pick: { show: `f-${n}` }, show: fameShow(n) })
const fameSet = (n, artists, over = {}) => ({ kind: 'set', key: `f-${n}:p`, pick: { show: `f-${n}`, entries: [`e-${n}`] }, show: fameShow(n), artists: artists.map((name) => ({ name, artistId: null })), tag: null, b2b: artists.length > 1, ...over })
const fameHall = { concerts: [fameConcert(3), fameConcert(1)], sets: [fameSet(2, ['Alpha', 'Beta']), fameSet(4, ['Gamma'], { tag: 'Detox' })], festivals: [], artists: [], albums: [],
  songs: [{ kind: 'song', key: 'song:1', pick: { music: 'm-1' }, name: 'Glass Tide', by: 'Far Act', image: null, href: 'https://open.spotify.com/track/1' }] }

test('Top Picks: a set several artists played shows each of them, one without a picture has a sign, and more than four are named only', async (t) => {
  const face = (name) => `https://i.scdn.co/image/${name}`
  const poster = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/fame-set.jpg'
  const drawn = (node) => [...node.querySelectorAll('.tp-faces > span')].map((one) => decodeURIComponent(one.querySelector('img')?.getAttribute('src') ?? 'sign').match(/image\/([a-z]+)|sign/)?.[1] ?? 'sign')
  const five = ['a', 'b', 'c', 'd', 'e']
  const sets = [fameSet(2, ['Alpha', 'Beta'], { faces: [face('alpha'), null] }), fameSet(4, five, { faces: five.map(face) }),
    { ...fameSet(5, ['Gamma', 'Delta'], { faces: [null, null] }), show: { ...fameShow(5), poster_url: poster } }]
  await render(t, { hallOfFame: { ...fameHall, concerts: [], songs: [], sets } }, async (view) => {
    const pile = [...view.container.querySelectorAll('.tp-pile > span')]
    assert.deepEqual(pile.map(drawn), [['alpha', 'sign'], ['a', 'b', 'c', 'd'], []], 'already in the closed bar')
    await view.click('Top Picks'); await view.settle()
    const large = [...view.container.querySelectorAll('.tp-group .tp-art')]
    assert.deepEqual(large.map(drawn), [['alpha', 'sign'], ['a', 'b', 'c', 'd'], []])
    assert.match(decodeURIComponent(large[2].querySelector('img').getAttribute('src')), /fame-set/, 'no picture of any of them: the poster of the show')
    assert.match(view.text(), /a b2b b b2b c b2b d b2b e/, 'the name says all of them')
  })
})

test('Top Picks: closed until pressed, categories in the member\'s order, an empty one takes no space, and nothing shows for another member who chose nothing', async (t) => {
  const open = async (view) => { await view.click('Top Picks'); await view.settle() }
  const toggle = (view) => [...view.container.querySelectorAll('button')].find((button) => button.textContent === 'Top Picks')
  await render(t, { hallOfFame: fameHall }, async (view) => {
    assert.ok(headings(view).includes('Top Picks'))
    assert.equal(toggle(view).getAttribute('aria-expanded'), 'false')
    assert.ok(view.has('.tp-body[inert]') && !view.has('.tp-group'), 'closed: nothing to reach and no large picture to load')
    assert.equal(view.container.querySelectorAll('.tp-pile > span').length, 5, 'the bar has a small picture of every choice')
    await open(view)
    assert.equal(toggle(view).getAttribute('aria-expanded'), 'true')
    assert.ok(!view.has('.tp-body[inert]'))
    assert.ok(headings(view).includes('Concerts') && headings(view).includes('Sets') && !headings(view).includes('Festivals'), 'no festival list without a festival')
    const names = [...view.container.querySelectorAll('.tp-group .member-title')].map((node) => node.textContent)
    assert.deepEqual(names, ['1 Fame 3', '2 Fame 1', '1 Alpha b2b Beta', '2 Gamma (Detox)', '1 Glass Tide'], 'the member\'s order, not the date')
    assert.match(view.text(), /Alpha b2b BetaFame 2/, 'a set names its show')
    const song = [...view.container.querySelectorAll('.tp-group a')].at(-1)
    assert.deepEqual([song.getAttribute('href'), song.getAttribute('rel'), song.getAttribute('target')], ['https://open.spotify.com/track/1', 'noopener noreferrer', '_blank'])
    assert.ok(![...view.container.querySelectorAll('button')].some((b) => b.textContent === 'Edit') && !view.has('.tp-add'), 'another member cannot edit it and is not told what is empty')
    await open(view)
    assert.ok(view.has('.tp-body[inert]'), 'pressed again it closes')
  })
  await render(t, {}, async (view) => {
    assert.ok(!headings(view).includes('Top Picks') && !/Make a profile card/.test(view.text()), 'nothing chosen: no section for another member')
  })
  await render(t, { hallOfFame: { ...fameHall, hidden: 2 } }, async (view) => {
    await open(view)
    assert.doesNotMatch(view.text(), /hidden/, 'another member is never told')
  })
  await render(t, { hallOfFame: { ...fameHall, hidden: 2 } }, async (view) => {
    await open(view)
    assert.match(view.text(), /2 of your choices are hidden for now/)
    assert.deepEqual([...view.container.querySelectorAll('.tp-bar .tp-add')].map((button) => button.getAttribute('aria-label')), ['Add festivals', 'Add artists', 'Add albums'], 'the empty categories are offered in the bar')
    assert.doesNotMatch(view.text(), /Nothing yet/)
  }, { isOwner: true })
  await render(t, {}, async (view) => {
    assert.match(view.text(), /Choose your Top Picks/)
    assert.match(view.text(), /Make a profile card/, 'the card can be made without a single pick')
  }, { isOwner: true })
})
