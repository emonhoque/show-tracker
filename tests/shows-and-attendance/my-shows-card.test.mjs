// The My Shows card links to its show page, its artists and its members without nesting interactive controls, and without the
// links, the poster or the expense controls triggering each other. Nothing here reaches Supabase.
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
const { ShowCostsCard } = await import('../../components/CostsComponents.tsx')
const { FinancialPrivacyProvider } = await import('../../components/FinancialPrivacy.tsx')
const { yearFigures } = await import('../../lib/costs.ts')
const SHOW = '30000000-0000-4000-8000-0000000000a1'

// ---- The component -------------------------------------------------------------------------------------------------------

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

// ---- My Shows -----------------------------------------------------------------------------------------------------------

const myShow = (extra = {}) => ({
  id: SHOW, title: 'Linked Night', date_time: '2026-03-10T00:00:00Z', venue: 'V', city: 'C', poster_url: '/poster.png', show_artists: [],
  costs: [{ id: '40000000-0000-4000-8000-000000000001', show_id: SHOW, user_id: 'u', category: 'ticket', amount_minor: 6000, currency: 'USD', note: null, created_at: '', updated_at: '' }],
  total_cents: 6000, my_status: 'going', rsvps: { going: [], maybe: [], not_going: [] }, ...extra,
})
const card = (isPast = true) => createElement(FinancialPrivacyProvider, null, createElement(ShowCostsCard, { show: myShow(), isPast, onCostsChanged() {} }))

test('the title links to the show page, for past and upcoming shows, and nothing interactive is nested', async () => {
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

test('an upcoming show the member is going to shows its countdown; others keep their label; a past show has neither', async () => {
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
  const render = (show, isPast) => createElement(FinancialPrivacyProvider, null, createElement(ShowCostsCard, { show, isPast, onCostsChanged() {} }))
  await mount(render(myShow({ date_time: soon, my_status: 'going' }), false), async ({ document }) => {
    const badge = document.querySelector('h3').parentElement.querySelector('[data-slot="badge"]')
    assert.match(badge.textContent, /^In [23] days$|^Tomorrow$/)
  })
  await mount(render(myShow({ date_time: soon, my_status: 'maybe' }), false), async ({ document }) => {
    assert.deepEqual([...document.querySelectorAll('[data-slot="badge"]')].map((b) => b.textContent), ['Maybe'], 'the label only, no countdown beside it')
  })
  await mount(render(myShow({ my_status: 'going' }), true), async ({ document }) => {
    assert.equal(document.querySelectorAll('[data-slot="badge"]').length, 0, 'a past attended show has no badge')
  })
})

test('the date and time are the venue\'s, whatever time zone the browser is in', async () => {
  const before = process.env.TZ
  try {
    // 8:00 PM on 9 March in Boston is already 10 March in UTC and in Tokyo.
    for (const zone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
      process.env.TZ = zone
      await mount(createElement(FinancialPrivacyProvider, null, createElement(ShowCostsCard, { show: myShow({ date_time: '2026-03-10T00:00:00Z', time_local: '20:00' }), isPast: true, onCostsChanged() {} })), async ({ document }) => {
        assert.match(document.body.textContent, /Mon, Mar 9, 2026 · 8:00 PM/, zone)
        assert.doesNotMatch(document.body.textContent, /Mar 10/, zone)
      })
    }
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

test('the expense controls still work and sit inside the details, away from the link', async () => {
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

test('the row is a stretched disclosure, the title link and poster sit above it, and the source keeps the structure', () => {
  const source = read('components/CostsComponents.tsx')
  assert.match(source, /<Link href=\{showPath\(show\.id\)\} className="relative z-10/)
  assert.match(source, /after:absolute after:inset-0/)
  assert.match(source, /relative z-10 ml-3 my-2\.5/, 'the poster button sits above the stretched layer')
  assert.match(source, /aria-expanded=\{expanded\}/)
  assert.match(source, /<ExpenseList /)
})

// ---- Artist and member chips on the expanded card ------------------------------------------------------------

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

test('every billed artist with an identity opens its profile (headliner, support and local), an unlinked one stays plain', async () => {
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

test('Going members open their community profile, the viewer included; an unclaimed name does not link; the heading follows past or upcoming', async () => {
  for (const [isPast, heading] of [[true, 'Who went'], [false, 'Who’s going']]) {
    await mount(chipCard(isPast), async ({ act, document }) => {
      await act(() => document.querySelector('button[aria-expanded]').click())
      const panel = panelOf(document)
      assert.ok(panel.textContent.includes(heading), heading)
      const link = (name) => [...panel.querySelectorAll('a')].find((a) => a.textContent.trim() === name)
      assert.equal(link('Me Myself').getAttribute('href'), '/member/me_myself', 'the canonical username address, for the viewer too')
      assert.equal(link('Other Member').getAttribute('href'), `/member/id/${OTHER}`, 'the stable id route when there is no username')
      assert.equal(link('Old Friend'), undefined, 'a historical name has no profile')
      assert.ok([...panel.querySelectorAll('span')].some((s) => s.textContent.trim() === 'Old Friend'), 'it is still listed')
    })
  }
})

test('the chips keep their look, have hover and keyboard states, and reuse the app routes', async () => {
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

test('following a chip never expands, collapses or edits anything, and the show title link and expense controls still work', async () => {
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

// ---- With the expense editor ------------------------------------------------------------------------------------------------------

test('the My Shows card keeps the expense editor and the title link together', () => {
  const card = read('components/CostsComponents.tsx')
  assert.match(card, /<Link href=\{showPath\(show\.id\)\}/)
  assert.match(card, /ExpenseList/)
  assert.match(card, /onCostsChanged/)
  // The artist and member chips (UX-B extension) are links too; what must stay single is the link to the show page.
  assert.equal((card.match(/showPath\(/g) ?? []).length, 1, 'one link to the show page per card')
})

// ---- The masthead's figures ----------------------------------------------------------------------------------------------

test('the year figures count what was attended: artists and venues once each, Going only, and the upcoming shows the member is going to', () => {
  const show = (over) => ({ date_time: '2026-03-10T00:00:00Z', venue: 'Echo Hall', city: 'Boston', show_artists: [], my_status: 'going', ...over })
  const figures = yearFigures([
    show({ show_artists: [{ artist: 'A', position: 'Headliner', artist_id: ART1 }, { artist: 'Plain', position: 'Support', artist_id: null }] }),
    show({ venue: ' echo hall ', show_artists: [{ artist: 'B', position: 'Headliner', artist_id: ART1 }, { artist: 'plain', position: 'Support' }] }),
    show({ venue: 'Elsewhere', show_artists: [{ artist: 'C', position: 'Headliner', artist_id: ART2 }], my_status: 'going' }),
    show({ venue: 'Missed Arena', show_artists: [{ artist: 'D', position: 'Headliner', artist_id: '30000000-0000-4000-8000-0000000000b3' }], my_status: 'not_going' }),
    show({ venue: 'Maybe Arena', my_status: null }),
  ], [{ my_status: 'going' }, { my_status: 'maybe' }, { my_status: null }])
  assert.deepEqual(figures, { attended: 3, artists: 3, venues: 2, planned: 1 }, 'a missed or RSVP-less show adds neither its artists nor its venue')
  assert.deepEqual(yearFigures([], []), { attended: 0, artists: 0, venues: 0, planned: 0 })
})
