// Targeted UX corrections (parallel to MAINT-21): (A) the artist profile's Recent releases are chosen by count, five by default
// and ten expanded, whatever their age; (B) a My Shows entry links to its show page without nesting interactive controls and
// without the link, the poster or the expense controls triggering each other. Nothing here reaches Supabase or a music service.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  '@/components/ui/toast': 'export const useToast = () => ({ showToast() {} })',
  'server-only': '',
  'next/link': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Image({ src, alt, width, height, ...rest }) { return createElement('img', { src, alt, width, height, ...rest }) }`,
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const base = fileURLToPath(new URL(specifier.slice(2), root))
      if (existsSync(base + '.tsx')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
const lib = await import('../../lib/artist-releases.ts')
const { ArtistReleases } = await import('../../components/ArtistReleases.tsx')
const { ShowCostsCard } = await import('../../components/CostsComponents.tsx')
const { FinancialPrivacyProvider } = await import('../../components/FinancialPrivacy.tsx')

const ARTIST = '30000000-0000-4000-8000-000000000001'
const SHOW = '30000000-0000-4000-8000-0000000000a1'

/** `count` releases, newest first, the newest `offsetDays` ago and each one a week before the last (so most are over 90 days old). */
const releases = (count, offsetDays = 3) => Array.from({ length: count }, (_, i) => {
  const date = new Date(Date.UTC(2026, 11, 9) - (offsetDays + i * 7) * 86400000).toISOString().slice(0, 10)
  return {
    id: `30000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, artist_id: ARTIST, spotify_id: `sp${i}`, name: `Release ${i + 1}`,
    release_type: 'single', release_date: date, spotify_url: null, image_url: null, total_tracks: 1, artists: [{ id: 'x', name: 'X' }], created_at: date,
  }
})

// ---- A: the selection -------------------------------------------------------------------------------------------------------

test('A: five by default, ten expanded, fewer when fewer exist, whatever the count', () => {
  const expectations = [[0, 0, 0, false], [3, 3, 3, false], [5, 5, 5, false], [6, 5, 6, true], [10, 5, 10, true], [14, 5, 10, true]]
  for (const [count, collapsed, expanded, canExpand] of expectations) {
    const list = releases(count)
    assert.equal(lib.visibleArtistReleases(list, false).length, collapsed, `${count} collapsed`)
    assert.equal(lib.visibleArtistReleases(list, true).length, expanded, `${count} expanded`)
    assert.equal(lib.canExpandArtistReleases(list), canExpand, `${count} control`)
  }
  assert.equal(lib.ARTIST_RELEASES_PREVIEW, 5)
  assert.equal(lib.ARTIST_RELEASES_MAX, 10)
})

test('A: the first five of a newest-first list are the five newest, and the expanded ten extend them', () => {
  const list = releases(12)
  const five = lib.visibleArtistReleases(list, false)
  const ten = lib.visibleArtistReleases(list, true)
  assert.deepEqual(five.map((r) => r.id), ten.slice(0, 5).map((r) => r.id))
  assert.deepEqual(ten.map((r) => r.release_date), [...ten.map((r) => r.release_date)].sort().reverse(), 'newest first')
})

test('A: the artist route reads by count with no date window and no music-service request', () => {
  const route = read('app/api/artists/[id]/route.ts')
  assert.doesNotMatch(route, /ARTIST_RELEASE_WEEKS|cutoff/, 'no time window')
  assert.match(route, /p_since: ARTIST_RELEASES_SINCE/)
  assert.match(route, /\.order\('release_date', \{ ascending: false \}\)/)
  assert.match(route, /\.limit\(ARTIST_RELEASES_MAX\)/)
  assert.doesNotMatch(route.slice(route.indexOf('export async function GET'), route.indexOf('export async function PATCH')), /getArtist|spotify\.|fetch\(/, 'GET reads stored records only')
  assert.equal(lib.ARTIST_RELEASES_SINCE, '1900-01-01')
})

test('A: the Spotify-only artist page follows the same count rule (MAINT-21 integration); the 90-day Music window is untouched', () => {
  const route = read('app/api/artists/spotify/[spotifyId]/route.ts')
  assert.doesNotMatch(route, /ARTIST_RELEASE_WEEKS|cutoff|gte\('release_date'/, 'no time window')
  assert.match(route, /\.limit\(ARTIST_RELEASES_MAX\)/)
  assert.match(read('components/SpotifyArtistDetail.tsx'), /<ArtistReleases /)
  assert.doesNotMatch(read('lib/release-catalog.ts'), /ARTIST_RELEASE_WEEKS/, 'the retired 13-week constant is gone')
  assert.match(read('lib/release-catalog.ts'), /readReleaseCatalog/, 'the Music page catalog read is still there')
})

// ---- A: the component -------------------------------------------------------------------------------------------------------

async function mount(element, run) {
  const { window, restore } = installDom()
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  try {
    const root = createRoot(window.document.getElementById('root'))
    await act(() => root.render(element))
    await run({ window, act, document: window.document })
    await act(() => root.unmount())
  } finally {
    restore()
  }
}
const cards = (document) => [...document.querySelectorAll('.entity-releases > *')]

test('A: the section shows five, expands to ten, collapses, and offers the control only when there is more', async () => {
  await mount(createElement(ArtistReleases, { releases: releases(14), artistId: ARTIST }), async ({ act, document }) => {
    assert.equal(document.querySelector('h2').textContent, 'Recent releases')
    assert.equal(cards(document).length, 5)
    const toggle = document.querySelector('button.detail-more')
    assert.ok(toggle)
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(toggle.getAttribute('aria-controls'), document.querySelector('.entity-releases').id)
    assert.match(toggle.textContent, /Show 5 more/)
    await act(() => toggle.click())
    assert.equal(cards(document).length, 10)
    assert.equal(toggle.getAttribute('aria-expanded'), 'true')
    assert.equal(toggle.textContent.trim(), 'Show fewer')
    await act(() => toggle.click())
    assert.equal(cards(document).length, 5)
  })
  for (const count of [3, 5]) {
    await mount(createElement(ArtistReleases, { releases: releases(count), artistId: ARTIST }), ({ document }) => {
      assert.equal(cards(document).length, count)
      assert.equal(document.querySelector('button.detail-more'), null, `${count} releases: no control`)
    })
  }
  await mount(createElement(ArtistReleases, { releases: releases(7), artistId: ARTIST }), async ({ act, document }) => {
    assert.match(document.querySelector('button.detail-more').textContent, /Show 2 more/)
    await act(() => document.querySelector('button.detail-more').click())
    assert.equal(cards(document).length, 7)
  })
})

test('A: releases older than 90 days are listed, in release-date order, and the empty state is brief', async () => {
  const list = releases(6, 200) // the newest is 200 days old
  await mount(createElement(ArtistReleases, { releases: list, artistId: ARTIST }), ({ document }) => {
    assert.equal(cards(document).length, 5)
    assert.match(cards(document)[0].textContent, /Release 1\b/)
    assert.match(cards(document)[4].textContent, /Release 5\b/)
  })
  await mount(createElement(ArtistReleases, { releases: [], artistId: ARTIST }), ({ document }) => {
    assert.equal(document.querySelector('h2').textContent, 'Recent releases', 'the heading stays')
    assert.equal(document.querySelector('.detail-quiet').textContent, 'No tracked releases yet.')
    assert.equal(document.querySelector('button'), null)
    assert.doesNotMatch(document.body.textContent, /13 weeks|90 days/)
  })
  await mount(createElement(ArtistReleases, { releases: [], unavailable: true, artistId: ARTIST }), ({ document }) => {
    assert.match(document.querySelector('.detail-quiet').textContent, /could not be loaded/)
  })
})

test('A: an Apple Music association is not needed for a release to show (visibility never depends on it)', () => {
  const source = read('components/ArtistReleases.tsx') + read('lib/artist-releases.ts')
  assert.doesNotMatch(source, /apple/i)
})

// ---- B: My Shows -----------------------------------------------------------------------------------------------------------

const myShow = (extra = {}) => ({
  id: SHOW, title: 'Linked Night', date_time: '2026-03-10T00:00:00Z', venue: 'V', city: 'C', poster_url: '/poster.png', show_artists: [],
  costs: [{ id: '40000000-0000-4000-8000-000000000001', show_id: SHOW, user_id: 'u', category: 'ticket', amount_minor: 6000, currency: 'USD', note: null, created_at: '', updated_at: '' }],
  total_cents: 6000, my_status: 'going', rsvps: { going: [], maybe: [], not_going: [] }, ...extra,
})
const card = (isPast = true) => createElement(FinancialPrivacyProvider, null, createElement(ShowCostsCard, { show: myShow(), isPast, onCostsChanged() {} }))

test('B: the title links to the show page, for past and upcoming shows, and nothing interactive is nested', async () => {
  for (const isPast of [true, false]) {
    await mount(card(isPast), async ({ act, document }) => {
      const link = document.querySelector('h3 a')
      assert.ok(link, 'the title is a link')
      assert.equal(link.textContent, 'Linked Night')
      assert.equal(link.getAttribute('href'), `/shows/${SHOW}`, 'the same show path as the Shows list; the page redirects the id to the slug')
      for (const control of document.querySelectorAll('a, button')) {
        assert.equal(control.querySelector('a, button'), null, 'no interactive control inside another')
        assert.equal(control.parentElement.closest('a, button'), null, 'no interactive ancestor')
      }
      // Opening the details never navigates; the link is not the disclosure.
      const toggle = document.querySelector('button[aria-expanded]')
      assert.match(toggle.getAttribute('aria-label'), /Linked Night/)
      assert.ok(!toggle.contains(link) && !link.contains(toggle))
      await act(() => toggle.click())
      assert.equal(toggle.getAttribute('aria-expanded'), 'true')
      assert.equal(document.defaultView.location.pathname, '/', 'expanding stays on the page')
    })
  }
})

test('B: the expense controls still work and sit inside the details, away from the link', async () => {
  await mount(card(), async ({ act, document }) => {
    await act(() => document.querySelector('button[aria-expanded]').click())
    const panel = document.getElementById(document.querySelector('button[aria-expanded]').getAttribute('aria-controls'))
    const labels = [...panel.querySelectorAll('button')].map((b) => b.textContent.trim())
    assert.ok(labels.some((l) => /Edit expenses/.test(l)), labels.join('|'))
    assert.ok(labels.some((l) => /Add expense/.test(l)), labels.join('|'))
    assert.equal(panel.querySelector('a[href^="/shows/"]'), null, 'no show link inside the expense area')
    const hits = []
    document.addEventListener('click', (event) => { if (event.target.closest('a')) hits.push(event.target) })
    await act(() => [...panel.querySelectorAll('button')].find((b) => /Edit expenses/.test(b.textContent)).click())
    assert.equal(hits.length, 0, 'opening expense editing triggers no link')
  })
})

test('B: the row is a stretched disclosure, the title link and poster sit above it, and the source keeps the structure', () => {
  const source = read('components/CostsComponents.tsx')
  assert.match(source, /<Link href=\{showPath\(show\.id\)\} className="relative z-10/)
  assert.match(source, /after:absolute after:inset-0/)
  assert.match(source, /relative z-10 ml-3 my-2\.5/, 'the poster button sits above the stretched layer')
  assert.match(source, /aria-expanded=\{expanded\}/)
  assert.match(source, /<ExpenseList /)
})

// ---- B (extension): artist and member chips on the expanded card ------------------------------------------------------------

const ART1 = '30000000-0000-4000-8000-0000000000b1'
const ART2 = '30000000-0000-4000-8000-0000000000b2'
const ME = '30000000-0000-4000-8000-0000000000c1'
const OTHER = '30000000-0000-4000-8000-0000000000c2'
const chipShow = () => myShow({
  show_artists: [
    { artist: 'Headline Act', position: 'Headliner', artist_id: ART1, artist_slug: 'headline-act', image_url: '/art.png' },
    { artist: 'Support Act', position: 'Support', artist_id: ART2, artist_slug: null },
    { artist: 'Local Act', position: 'Local', artist_id: ART2, artist_slug: 'local-act' },
    { artist: 'Unlinked Act', position: 'Support', artist_id: null },
  ],
  rsvps: { going: [
    { userId: ME, displayName: 'Me Myself', username: 'me_myself' },
    { userId: OTHER, displayName: 'Other Member', username: null },
    { userId: null, displayName: 'Old Friend' },
  ], maybe: [], not_going: [] },
})
const chipCard = (isPast = true) => createElement(FinancialPrivacyProvider, null, createElement(ShowCostsCard, { show: chipShow(), isPast, onCostsChanged() {} }))
const panelOf = (document) => document.getElementById(document.querySelector('button[aria-expanded]').getAttribute('aria-controls'))

test('B: every billed artist with an identity opens its profile (headliner, support and local), an unlinked one stays plain', async () => {
  for (const isPast of [true, false]) {
    await mount(chipCard(isPast), async ({ act, document }) => {
      await act(() => document.querySelector('button[aria-expanded]').click())
      const panel = panelOf(document)
      const link = (name) => [...panel.querySelectorAll('a')].find((a) => a.textContent.trim() === name)
      assert.equal(link('Headline Act').getAttribute('href'), '/artists/headline-act', 'the slug when the data carries one')
      assert.equal(link('Support Act').getAttribute('href'), `/artists/${ART2}`, 'the id otherwise')
      assert.equal(link('Local Act').getAttribute('href'), '/artists/local-act')
      assert.equal(link('Unlinked Act'), undefined, 'no identity, no link, no dead end')
      assert.ok([...panel.querySelectorAll('div')].some((d) => d.textContent.trim() === 'Unlinked Act'), 'it is still shown as a chip')
      // Artwork is decorative next to the name (one announcement), and the linked chip keeps its artwork.
      assert.equal(link('Headline Act').querySelector('img').getAttribute('alt'), '')
    })
  }
})

test('B: Going members open their community profile, the viewer included; an unclaimed name does not link; the heading follows past or upcoming', async () => {
  for (const [isPast, heading] of [[true, 'Who went'], [false, 'Who’s going']]) {
    await mount(chipCard(isPast), async ({ act, document }) => {
      await act(() => document.querySelector('button[aria-expanded]').click())
      const panel = panelOf(document)
      assert.ok(panel.textContent.includes(heading), heading)
      const link = (name) => [...panel.querySelectorAll('a')].find((a) => a.textContent.trim() === name)
      assert.equal(link('Me Myself').getAttribute('href'), '/members/me_myself', 'the canonical username address, for the viewer too')
      assert.equal(link('Other Member').getAttribute('href'), `/members/id/${OTHER}`, 'the stable id route when there is no username')
      assert.equal(link('Old Friend'), undefined, 'a historical name has no profile')
      assert.ok([...panel.querySelectorAll('span')].some((s) => s.textContent.trim() === 'Old Friend'), 'it is still listed')
    })
  }
})

test('B: the chips keep their look, have hover and keyboard states, and reuse the app routes', async () => {
  await mount(chipCard(), async ({ act, document }) => {
    await act(() => document.querySelector('button[aria-expanded]').click())
    const panel = panelOf(document)
    const head = [...panel.querySelectorAll('a')].find((a) => a.textContent.trim() === 'Headline Act')
    const support = [...panel.querySelectorAll('a')].find((a) => a.textContent.trim() === 'Support Act')
    const plain = [...panel.querySelectorAll('div')].find((d) => d.textContent.trim() === 'Unlinked Act' && d.className.includes('rounded-chip'))
    for (const token of ['bg-primary/10', 'border-primary/20', 'rounded-chip', 'px-2', 'py-1']) assert.ok(head.className.includes(token), `headliner keeps ${token}`)
    for (const token of ['bg-muted/50', 'border-border', 'rounded-chip']) assert.ok(support.className.includes(token) && plain.className.includes(token), `support keeps ${token}`)
    assert.ok(head.className.includes('hover:bg-') && support.className.includes('hover:bg-'), 'a hover state')
    const member = [...panel.querySelectorAll('a')].find((a) => a.textContent.trim() === 'Me Myself')
    for (const token of ['bg-success/15', 'rounded-full', 'font-medium', 'hover:bg-success/25', 'min-h-6']) assert.ok(member.className.includes(token), `member chip keeps ${token}`)
    // Real anchors: reachable and activated by the keyboard with no handler of their own, and a visible focus ring comes from the shared style.
    for (const a of panel.querySelectorAll('a')) assert.ok(a.hasAttribute('href') && a.tabIndex !== -1)
  })
  const source = read('components/CostsComponents.tsx')
  assert.match(source, /artistPath\(\{ id: artist\.artist_id, slug: artist\.artist_slug \}\)/)
  assert.match(source, /memberPath\(\{ userId: member\.userId, username: member\.username \}\)/)
  assert.doesNotMatch(source, /onClick=\{[^}]*(artist|member)/i, 'no custom click handlers: ordinary links')
})

test('B: following a chip never expands, collapses or edits anything, and the show title link and expense controls still work', async () => {
  await mount(chipCard(), async ({ act, document }) => {
    const toggle = document.querySelector('button[aria-expanded]')
    const title = document.querySelector('h3 a')
    assert.equal(title.getAttribute('href'), `/shows/${SHOW}`, 'the show title link is preserved')
    await act(() => toggle.click())
    const panel = panelOf(document)
    assert.equal(toggle.getAttribute('aria-expanded'), 'true')
    // Chips sit in the panel, which is outside the row that carries the stretched disclosure.
    assert.ok(!document.querySelector('.cost-show-card > div:first-child').contains(panel))
    const toggled = []
    toggle.addEventListener('click', () => toggled.push('toggle'))
    for (const a of panel.querySelectorAll('a')) {
      a.addEventListener('click', (event) => event.preventDefault())
      await act(() => a.click())
    }
    assert.equal(toggled.length, 0, 'no chip activates the disclosure')
    assert.equal(toggle.getAttribute('aria-expanded'), 'true', 'still expanded')
    const labels = [...panel.querySelectorAll('button')].map((b) => b.textContent.trim())
    assert.ok(labels.some((l) => /Add expense/.test(l)) && labels.some((l) => /Edit expenses/.test(l)), 'individual and batch expense controls remain')
    for (const control of document.querySelectorAll('a, button')) {
      assert.equal(control.querySelector('a, button'), null, 'no interactive control inside another')
      assert.equal(control.parentElement.closest('a, button'), null, 'no interactive ancestor')
    }
    await act(() => toggle.click())
    assert.equal(toggle.getAttribute('aria-expanded'), 'false', 'the row still collapses')
  })
})
