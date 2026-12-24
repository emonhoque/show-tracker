// The Badges page (V2.2): drawers, filters, years and secrets of the cabinet, and the reveal of new awards: one after another, once
// each, on this page only. Real page and components with a stubbed fetch and synthetic awards; no database.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { act } from 'react'
import { json, mount, page, root } from '../helpers/ui/route-harness.mjs'

globalThis.CSS ??= { escape: (value) => value }
const present = await import('../../lib/achievements/present.ts')
const cabinet = await import('../../lib/achievements/cabinet.ts')
const client = await import('../../lib/achievements/client.ts')

const YEAR = { year: 2026, shows: 4, bestArtist: 0, headliners: 0, localShows: 0, bestVenue: 0, cities: 0, bestCity: 0, weekendShows: 0, months: 0, members: 0, monthRun: 0, dateRun: 0, weekShows: 0 }
const FIGURES = { shows: 7, artists: 0, venues: 0, cities: 0, countries: 0, bestPair: 0, crew: 0, bestArtist: 0, merchItems: 0, signedItems: 0, merchArtists: 0, year: YEAR }
const row = (badge_key, day, scope_year = null) => ({
  badge_key, scope_year, unlocked_at: `${day}T12:00:00Z`, metadata: { v: 1, achievedOn: day, evidence: {}, rule: 1, origin: 'badges' },
})
const SECRETS = new Map([['secret_found_fx', { kind: 'artist', name: 'Found Fixture', description: 'Saw a made-up artist.' }]])
const awards = present.toAwards([
  row('first_show', '2025-01-04'), row('shows_5', '2025-03-08'), row('night_owl', '2025-05-02', 2025), row('night_owl', '2026-05-02', 2026),
  row('the_crew', '2026-02-01'), row('secret_found_fx', '2026-04-01'),
], SECRETS)
const concepts = present.conceptViews(awards, FIGURES)
const payload = (newIds = [], own = awards) => ({
  totals: present.collectionTotals(own), recent: present.recentAwards(own, 1), concepts: present.conceptViews(own, FIGURES),
  secrets: { earned: own.filter((award) => award.secret), hidden: 3 }, awards: own, evidence: {}, qualifying: {}, newIds,
})

test('drawers: every category once, places filled and places there are, and filters that count the same places', () => {
  const drawers = cabinet.cabinetDrawers(concepts, '', 'all')
  assert.equal(drawers.length, new Set(concepts.map((concept) => concept.category)).size)
  const counts = cabinet.placeCounts(concepts)
  assert.equal(drawers.reduce((sum, drawer) => sum + drawer.places, 0), counts.all)
  assert.equal(drawers.reduce((sum, drawer) => sum + drawer.filled, 0), counts.earned)
  assert.deepEqual([counts.earned, counts.earned + counts.locked], [4, counts.all], 'two tiers, Night Owl once however many years, The Crew')
  for (const status of ['earned', 'locked']) {
    const shown = cabinet.cabinetDrawers(concepts, '', status).flatMap((drawer) => [...drawer.tracks.flatMap((track) => track.tiers.map((tier) => !!tier.award)), ...drawer.singles.map((concept) => concept.earned)])
    assert.equal(shown.length, counts[status])
    assert.ok(shown.every((earned) => earned === (status === 'earned')))
  }
})

test('search finds a track by any tier, a secret only once it is earned, and years by achievement', () => {
  const found = cabinet.cabinetDrawers(concepts, 'veteran', 'all')
  assert.deepEqual(found.flatMap((drawer) => drawer.tracks.map((track) => track.concept.id)), ['show_attendance'])
  assert.equal(found[0].tracks[0].tiers.length, 7, 'the whole track, not one loose tier')
  assert.deepEqual(cabinet.secretGroups(awards, 'found').map(([award]) => award.name), ['Found Fixture'])
  assert.deepEqual(cabinet.secretGroups(awards, 'hidden'), [])
  assert.deepEqual(cabinet.yearDrawers(awards, 'night').map((group) => [group.year, group.awards.length]), [[2026, 1], [2025, 1]])
})

test('every award has a drawer and a place, and a year keeps its colour', () => {
  assert.deepEqual(awards.map((award) => [cabinet.drawerOf(award), cabinet.placeOf(award)]), [
    ['milestones', 'show_attendance:first_show'], ['milestones', 'show_attendance:shows_5'],
    ['experiences', 'night_owl'], ['experiences', 'night_owl'], ['community', 'the_crew'], ['secret', 'secret_found_fx'],
  ].map(([drawer, place], index) => [awards[index].secret ? 'secret' : concepts.find((c) => c.id === awards[index].concept).category ?? drawer, place]))
  assert.equal(cabinet.yearKind(2026), cabinet.yearKind(2026))
  assert.ok(cabinet.yearKind(null))
})

test('reveals come in the order they happened, tiers rising, with the one a notification named first', () => {
  const all = awards.map((award) => award.id)
  assert.deepEqual(cabinet.revealOrder(awards, all).map((award) => award.key), ['first_show', 'shows_5', 'night_owl', 'the_crew', 'secret_found_fx', 'night_owl'])
  assert.deepEqual(cabinet.revealOrder(awards, all, 'the_crew')[0].key, 'the_crew')
  assert.deepEqual(cabinet.revealOrder(awards, ['gone|', 'shows_5|']).map((award) => award.key), ['shows_5'], 'an award that no longer exists is not revealed')
})

// ---- The page -------------------------------------------------------------------------------------------------------

const BADGES = page('app/profile/badges/BadgesPage.tsx')
const reveal = (view) => view.window.document.querySelector('.cab-reveal[data-state="open"]')
const reveals = (view) => view.window.document.querySelectorAll('.cab-reveal[data-state="open"]').length
/** In short steps: React applies what a timer changed only when an act ends. */
const wait = async (ms) => { for (let spent = 0; spent < ms; spent += 50) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) }) }
const press = async (view, scope, label) => {
  const button = [...scope.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label)
  assert.ok(button, `no "${label}" button`)
  await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
}
/** The page with a server that keeps the list of awards to reveal, as MIG-106 does. */
const withServer = (t, ids, run, { search = '' } = {}) => {
  const server = { list: [...ids], posts: [], awards }
  return mount(t, async () => {
    if (search) window.history.replaceState(null, '', `/profile/badges${search}`)
    return BADGES()
  }, {
    '/api/badges': () => json(payload(server.list, server.awards)),
    '/api/badges/reveals': (init) => { const { ids: seen } = JSON.parse(init.body); server.posts.push(seen); server.list = server.list.filter((id) => !seen.includes(id)); return json({ ok: true }) },
  }, (view) => run(view, server))
}

test('one drawer is open and only its medals are drawn; hidden secrets are a count without names', async (t) => {
  await withServer(t, [], async (view) => {
    const open = view.container.querySelectorAll('.cab-drawer[data-open]')
    assert.equal(open.length, 1)
    assert.deepEqual([...view.container.querySelectorAll('.cab-felt')].map((felt) => felt.childElementCount > 0).filter(Boolean).length, 1)
    assert.ok([...view.container.querySelectorAll('.cab-tray')].every((tray) => tray.hasAttribute('inert') === !tray.closest('[data-open]')))
    assert.equal(reveals(view), 0, 'nothing new, no reveal')
    await press(view, view.container.querySelector('[data-drawer="secret"]'), view.container.querySelector('[data-drawer="secret"] .cab-front').textContent.trim())
    assert.match(view.container.querySelector('[data-drawer="secret"]').textContent, /Found Fixture[\s\S]*3 still hidden\. Each one stays unnamed until you earn it\./)
    assert.equal(view.container.querySelectorAll('.cab-drawer[data-open]').length, 1, 'the other drawer closed')
  })
})

test('several new awards are revealed one after another, each saved once, and put into their drawers', async (t) => {
  await withServer(t, ['the_crew|', 'night_owl|2026'], async (view, server) => {
    await wait(200)
    assert.equal(reveals(view), 1)
    assert.match(reveal(view).textContent, /The Crew[\s\S]*Achieved Feb 1, 2026[\s\S]*1 more to see/)
    await press(view, reveal(view), 'Put it in its drawer')
    const place = () => view.container.querySelector('.cab-drawer[data-open] [data-place="the_crew"][data-arriving]')
    await view.until(place)
    assert.equal(reveals(view), 1, 'the reveal still covers the page while the drawer is opened under it')
    assert.ok(reveal(view).hasAttribute('data-leaving'), 'its words are gone at once')
    assert.equal(place().hasAttribute('data-drop'), false)
    await view.until(() => !reveals(view))
    assert.ok(place(), 'then it fades, and the medal is still to fall')
    assert.equal(place().hasAttribute('data-drop'), false)
    await wait(1700)
    assert.equal(reveals(view), 1)
    assert.match(reveal(view).textContent, /Night Owl/)
    assert.doesNotMatch(reveal(view).textContent, /more to see/)
    await press(view, reveal(view), 'Put it in its drawer')
    await wait(1900)
    assert.equal(reveals(view), 0)
    assert.equal(view.window.document.activeElement?.dataset.place, 'night_owl', 'focus goes to the place of the last medal')
    assert.deepEqual(server.posts, [['the_crew|'], ['night_owl|2026']])
    assert.deepEqual(server.list, [])
  })
})

test('reading the back opens the engraved side; coming back shows the same reveal without playing or saving it again', async (t) => {
  await withServer(t, ['the_crew|'], async (view, server) => {
    await wait(200)
    await press(view, reveal(view), 'Read the back')
    await view.settle()
    assert.equal(reveals(view), 0)
    const detail = view.window.document.querySelector('.cab-detail[data-state="open"]')
    assert.ok(detail.querySelector('.cab-coin[data-over]'), 'the medal lies on its front')
    assert.match(detail.querySelector('.cab-engraving').textContent, /The Crew[\s\S]*Feb 1, 2026/)
    await press(view, detail, 'Close')
    await wait(900)
    assert.equal(reveals(view), 1)
    assert.ok(reveal(view).hasAttribute('data-still') && !reveal(view).hasAttribute('data-play'), 'it does not arrive a second time')
    assert.deepEqual(server.posts, [['the_crew|']])
  })
})

test('closing keeps the others for the next visit; putting them all away finishes every one', async (t) => {
  await withServer(t, ['the_crew|', 'night_owl|2026'], async (view, server) => {
    await wait(200)
    await press(view, reveal(view), 'Close')
    await wait(300)
    assert.equal(reveals(view), 0)
    assert.deepEqual(server.list, ['night_owl|2026'])
  })
  await withServer(t, ['the_crew|', 'night_owl|2026'], async (view, server) => {
    await wait(200)
    await press(view, reveal(view), 'Put them all away')
    await wait(300)
    assert.equal(reveals(view), 0)
    assert.deepEqual(server.list, [])
  })
})

test('a notification leads to its own award first; one already revealed opens its detail instead', async (t) => {
  await withServer(t, ['the_crew|', 'night_owl|2026'], async (view) => {
    await wait(200)
    assert.match(reveal(view).textContent, /Night Owl/)
    assert.equal(view.window.location.search, '', 'the link is used once')
  }, { search: '?achievement=night_owl' })
  await withServer(t, [], async (view) => {
    await wait(200)
    assert.equal(reveals(view), 0)
    assert.match(view.window.document.querySelector('.cab-detail[data-state="open"]').textContent, /The Crew/)
  }, { search: '?achievement=the_crew' })
})

test('an award recorded while the page is open is revealed there, without the small notice', async (t) => {
  await withServer(t, [], async (view, server) => {
    await wait(200)
    assert.equal(reveals(view), 0)
    server.list = ['the_crew|']
    let taken
    await act(async () => { taken = client.handToBadgesPage() })
    await wait(300)
    assert.equal(taken, true)
    assert.match(reveal(view).textContent, /The Crew/)
  })
  assert.equal(client.handToBadgesPage(), false, 'with the page closed the notice speaks for itself')
})

test('a link from Recap opens that year\u2019s drawer once; a year without badges changes nothing', async (t) => {
  const open = (view) => view.container.querySelector('[data-drawer][data-open], [data-drawer] [aria-expanded="true"]')?.closest('[data-drawer]')?.dataset.drawer
  await withServer(t, [], async (view, server) => {
    await wait(200)
    assert.equal(open(view), 'year-2025')
    assert.equal(view.window.location.search, '', 'the year is taken once: a reload starts from the member\u2019s own choice')
    assert.equal(reveals(view), 0)
    assert.deepEqual(server.posts, [])
  }, { search: '?year=2025' })
  await withServer(t, [], async (view) => {
    await wait(200)
    assert.doesNotMatch(open(view) ?? '', /^year-/)
    assert.equal(view.window.location.search, '')
  }, { search: '?year=1999' })
})

test('the full-screen reveal is used by the Badges page and nowhere else', () => {
  const users = []
  for (const directory of ['app', 'components', 'lib']) {
    for (const file of readdirSync(new URL(directory, root), { recursive: true })) {
      if (/\.tsx?$/.test(file) && /import .*AchievementReveal/.test(readFileSync(new URL(`${directory}/${file.replaceAll('\\', '/')}`, root), 'utf8'))) users.push(`${directory}/${file.replaceAll('\\', '/')}`)
    }
  }
  assert.deepEqual(users.sort(), ['app/dev/ui-kit/AchievementSpecimens.tsx', 'app/profile/badges/BadgesPage.tsx'])
})

test('what moves in the reveal and into a drawer is moved by transform and opacity alone, with no filter on it or around it', () => {
  const css = readFileSync(new URL('components/achievements/cabinet.css', root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const name of ['cab-turn', 'cab-turn-back', 'cab-behind', 'cab-fade', 'cab-leave', 'cab-drop']) {
    const frames = css.slice(css.indexOf(`@keyframes ${name} {`)).split(/\n(?=@|\n)/)[0]
    const moved = new Set([...frames.matchAll(/([a-z-]+):/g)].map(([, property]) => property))
    assert.ok(moved.size && [...moved].every((property) => property === 'transform' || property === 'opacity'), `${name}: ${[...moved]}`)
  }
  for (const [, selector, body] of css.matchAll(/([^{}]*\.cab-reveal[^{}]*)\{([^{}]*)\}/g)) assert.doesNotMatch(body, /(?:^|[;\s])(?:backdrop-)?filter:/, selector.trim())
  assert.match(css, /\.cab-well\[data-arriving\] > \.achievement-medal \{[^}]*filter: none/)
  assert.match(css, /\.cab-reveal\[data-state='open'\] \{ animation: cab-fade /, 'not the shared dialog fade, which animates a filter')
  assert.match(css, /\.cab-reveal\[data-state='closed'\],\s+\.cab-reveal\[data-gone\] \{ animation: cab-leave /)
  assert.match(css, /\.cab-chest\[data-receiving\] \.cab-tray \{ transition: none; \}/, 'the drawer is open before the medal falls, not while')
  // The fall is movement alone: the medal has appeared before it starts, and no medal beside it has a shadow that would be worked out again.
  assert.doesNotMatch(/@keyframes cab-drop \{(?:[^{}]*\{[^}]*\})*\s*\}/.exec(css)[0], /opacity/)
  assert.match(css, /\.cab-well\[data-drop\] > \.achievement-medal \{ opacity: 1; animation: cab-fade 120ms linear backwards, cab-drop 650ms 120ms [^,]+\([^)]*\) both; \}/)
  assert.match(css, /\.cab-chest\[data-receiving\] \.cab-well > \.achievement-medal \{ filter: none;/)
})
