// The rows of My Shows (components/my-shows/Night.tsx) and of Spending (components/spending/SpendingShowRow.tsx): one control opens the
// row, links and buttons are never inside one another, and none sets off another. Nothing here reaches Supabase.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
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
  'next/navigation': 'export const useRouter = () => ({ push() {}, replace() {}, refresh() {} }); export const usePathname = () => "/shows"',
  '@/components/PressLink': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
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

const { ChosenNight, Night } = await import('../../components/my-shows/Night.tsx')
const { SpendingShowRow } = await import('../../components/spending/SpendingShowRow.tsx')
const { FinancialPrivacyProvider } = await import('../../components/FinancialPrivacy.tsx')
const SHOW = '30000000-0000-4000-8000-0000000000a1'

// ---- The component -------------------------------------------------------------------------------------------------------

async function mount(element, run) {
  const { window, restore } = installDom()
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ costs: [] })
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  try {
    const root = createRoot(window.document.getElementById('root'))
    await act(() => root.render(element))
    await run({ window, act, document: window.document })
    await act(() => root.unmount())
  } finally {
    globalThis.fetch = realFetch
    restore()
  }
}

// ---- Fixtures -----------------------------------------------------------------------------------------------------------

const ART1 = '30000000-0000-4000-8000-0000000000b1'
const ART2 = '30000000-0000-4000-8000-0000000000b2'
const ME = '30000000-0000-4000-8000-0000000000c1'
const OTHER = '30000000-0000-4000-8000-0000000000c2'
const night = (extra = {}) => ({
  id: SHOW, slug: 'linked-night', title: 'Linked Night', date_time: '2026-03-10T00:00:00Z', time_local: '20:00', venue: 'V', city: 'C', venue_place: null, poster_url: '/poster.png',
  show_artists: [
    { artist: 'Support Act', position: 'Support', artist_id: ART2, artist_slug: null },
    { artist: 'Headline Act', position: 'Headliner', artist_id: ART1, artist_slug: 'headline-act', image_url: '/art.png' },
    { artist: 'Local Act', position: 'Local', artist_id: ART2, artist_slug: 'local-act' },
    { artist: 'Unlinked Act', position: 'Support', artist_id: null },
  ],
  status: 'going', ticket: null, festival: null, note: null,
  going: [{ userId: ME, displayName: 'Me Myself', username: 'me_myself' }, { userId: OTHER, displayName: 'Other Member', username: null }, { userId: null, displayName: 'Old Friend' }], ...extra,
})
const row = (show = night(), props = {}) => createElement(FinancialPrivacyProvider, null, createElement('ul', null, createElement(Night, { show, isPast: true, memberId: ME, chosen: false, onChoose: null, onAddMerch() {}, ...props })))
const COST = { id: '40000000-0000-4000-8000-000000000001', show_id: SHOW, user_id: 'u', category: 'ticket', amount_minor: 6000, currency: 'USD', note: null, created_at: '', updated_at: '' }
const spending = (extra = {}, isPast = true) => createElement(FinancialPrivacyProvider, null, createElement('ul', null, createElement(SpendingShowRow, {
  show: { id: SHOW, title: 'Linked Night', date_time: '2026-03-10T00:00:00Z', venue: 'V', costs: [COST], my_status: 'going', ...extra }, isPast, onCostsChanged() {},
})))
const toggleOf = (document) => document.querySelector('button[aria-expanded]')
const panelOf = (document) => document.getElementById(toggleOf(document).getAttribute('aria-controls'))
const settle = (act) => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
const nothingNested = (document) => {
  for (const control of document.querySelectorAll('a, button')) {
    assert.equal(control.querySelector('a, button'), null, 'no interactive control inside another')
    assert.equal(control.parentElement.closest('a, button'), null, 'no interactive ancestor')
  }
}

// ---- My Shows -----------------------------------------------------------------------------------------------------------

test('a night opens in place by its title; from 1024px the title chooses it for the panel beside the list', async () => {
  for (const isPast of [true, false]) {
    await mount(row(night(), { isPast }), async ({ act, document }) => {
      const toggle = toggleOf(document)
      assert.equal(toggle.textContent, 'Linked Night')
      assert.equal(toggle.getAttribute('aria-expanded'), 'false')
      assert.equal(toggle.getAttribute('aria-controls'), null, 'nothing is named before it is there')
      await act(() => toggle.click())
      await settle(act)
      assert.equal(toggle.getAttribute('aria-expanded'), 'true')
      const page = [...panelOf(document).querySelectorAll('a')].find((a) => a.textContent.trim() === 'Show page')
      assert.equal(page.getAttribute('href'), '/shows/linked-night')
      nothingNested(document)
      await act(() => toggle.click())
      assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    })
  }
  const picked = []
  await mount(row(night(), { chosen: true, onChoose: (id) => picked.push(id) }), async ({ act, document }) => {
    const button = document.querySelector('h3 button')
    assert.deepEqual([button.getAttribute('aria-pressed'), toggleOf(document)], ['true', null])
    await act(() => button.click())
    assert.deepEqual(picked, [SHOW])
  })
})

test('a night says what it was to the member and who else went; a plan says when, whether it is a Maybe, and the ticket', async () => {
  await mount(row(night({ note: { text: 'First time seeing Headline Act', first: true } })), async ({ document }) => {
    assert.match(document.body.textContent, /First time seeing Headline Act.*With Other Member and Old Friend/)
    assert.equal(document.querySelectorAll('.night-tags').length, 0)
  })
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
  const tags = async (extra) => { let found; await mount(row(night({ date_time: soon, ...extra }), { isPast: false }), async ({ document }) => { found = [...document.querySelectorAll('.night-tags [data-slot="badge"]')].map((b) => b.textContent) }); return found }
  for (const [extra, rest] of [[{ ticket: 'secured' }, ['Ticket secured']], [{ ticket: 'not_yet' }, ['No ticket yet']], [{ ticket: null }, []]]) {
    const [when, ...others] = await tags(extra)
    assert.match(when, /^In [23] days$/)
    assert.deepEqual(others, rest)
  }
  assert.deepEqual((await tags({ status: 'maybe', ticket: 'not_yet' })).filter((tag) => !/^In /.test(tag)), ['Maybe'])
})

test('the date and time are the venue\'s, whatever time zone the browser is in', async () => {
  const before = process.env.TZ
  try {
    // 8:00 PM on 9 March in Boston is already 10 March in UTC and in Tokyo.
    for (const zone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
      process.env.TZ = zone
      await mount(createElement(FinancialPrivacyProvider, null, createElement(ChosenNight, { show: night(), isPast: true, onAddMerch() {} })), async ({ document }) => {
        assert.match(document.body.textContent, /Monday, March 9, 2026 · 8:00 PM/, zone)
      })
      await mount(spending(), async ({ document }) => assert.match(document.body.textContent, /Mon, Mar 9, 2026/, zone))
    }
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

test('every billed artist with an identity opens its page, headliner first; an unlinked one stays plain', async () => {
  await mount(row(), async ({ act, document }) => {
    await act(() => toggleOf(document).click())
    await settle(act)
    const chips = [...panelOf(document).querySelector('.night-chips').children]
    assert.deepEqual(chips.map((chip) => [chip.textContent.trim(), chip.getAttribute('href')]), [['Headline Act', '/artists/headline-act'], ['Support Act', `/artists/${ART2}`], ['Local Act', '/artists/local-act'], ['Unlinked Act', null]])
    assert.equal(chips[0].querySelector('img').getAttribute('alt'), '', 'artwork is decorative next to the name')
  })
})

test('a back-to-back set is one item, "A b2b B", each artist keeping their own link; a second set by one artist stays its own', async () => {
  const ART3 = '30000000-0000-4000-8000-0000000000b3'
  const show = night({ show_artists: [
    { artist: 'Opener', position: 'Support', artist_id: null, entry_id: 'e1' },
    { artist: 'Pair One', position: 'Headliner', artist_id: ART1, artist_slug: 'pair-one', entry_id: 'e2', b2b_group: 1 },
    { artist: 'Pair Two', position: 'Headliner', artist_id: ART2, artist_slug: null, entry_id: 'e3', b2b_group: 1 },
    { artist: 'Trio A', position: 'Support', artist_id: ART3, artist_slug: 'trio-a', entry_id: 'e4', b2b_group: 2 },
    { artist: 'Trio B', position: 'Support', artist_id: null, entry_id: 'e5', b2b_group: 2 },
    { artist: 'Trio C', position: 'Support', artist_id: null, entry_id: 'e6', b2b_group: 2 },
    { artist: 'Ex Cision', position: 'Support', artist_id: ART3, artist_slug: 'ex-cision', entry_id: 'e7' },
    { artist: 'Ex Cision', position: 'Support', artist_id: ART3, artist_slug: 'ex-cision', entry_id: 'e8', set_tag: 'Detox' },
  ] })
  await mount(row(show), async ({ act, document }) => {
    await act(() => toggleOf(document).click())
    await settle(act)
    const items = [...panelOf(document).querySelector('.night-chips').children]
    const text = (el) => el.textContent.replace(/\s+/g, ' ').trim()
    // A joint set reads by its label; its chips sit side by side with the word "b2b" between them.
    assert.deepEqual(items.map((item) => item.getAttribute('aria-label') ?? text(item)), ['Pair One b2b Pair Two', 'Opener', 'Trio A b2b Trio B b2b Trio C', 'Ex Cision', 'Ex CisionDetox'], 'headliners first, one item per performance')
    assert.deepEqual(items.map(text).slice(0, 3), ['Pair Oneb2bPair Two', 'Opener', 'Trio Ab2bTrio Bb2bTrio C'])
    const [pair, , trio] = items
    assert.equal(pair.getAttribute('role'), 'group')
    assert.equal(pair.getAttribute('aria-label'), 'Pair One b2b Pair Two')
    assert.deepEqual([...pair.querySelectorAll('a')].map((a) => [a.textContent.trim(), a.getAttribute('href')]), [['Pair One', '/artists/pair-one'], ['Pair Two', `/artists/${ART2}`]])
    assert.equal(trio.getAttribute('aria-label'), 'Trio A b2b Trio B b2b Trio C')
    assert.deepEqual([...trio.querySelectorAll('a')].map((a) => a.getAttribute('href')), ['/artists/trio-a'], 'an unlinked artist in a set stays plain')
    assert.equal(trio.querySelectorAll('[aria-hidden="true"]').length >= 2, true, 'the joining word is decorative')
    assert.equal(items.filter((item) => item.getAttribute('href') === '/artists/ex-cision').length, 2, 'two sets by one artist are two items, both linked')
    nothingNested(document)
  })
})

test('Going members open their community profile, the viewer included; an unclaimed name does not link; the heading follows past or upcoming', async () => {
  for (const [isPast, heading] of [[true, 'Who went'], [false, 'Who’s going']]) {
    await mount(row(night(), { isPast }), async ({ act, document }) => {
      await act(() => toggleOf(document).click())
      await settle(act)
      const part = [...document.querySelectorAll('.night-part')].find((section) => section.querySelector('h4').textContent === heading)
      assert.deepEqual([...part.querySelector('.night-chips').children].map((chip) => [chip.textContent.trim(), chip.getAttribute('href')]), [['Me Myself', '/member/me_myself'], ['Other Member', `/member/id/${OTHER}`], ['Old Friend', null]])
      const clicks = []
      toggleOf(document).addEventListener('click', () => clicks.push('toggle'))
      for (const a of part.querySelectorAll('a')) { a.addEventListener('click', (event) => event.preventDefault()); await act(() => a.click()) }
      assert.deepEqual([clicks, toggleOf(document).getAttribute('aria-expanded')], [[], 'true'], 'following a chip never opens or closes the night')
    })
  }
})

// ---- Spending -----------------------------------------------------------------------------------------------------------

test('a Spending row: the title links to the show page, the chevron opens the expense editor, and neither sets off the other', async () => {
  await mount(spending(), async ({ act, document }) => {
    const link = document.querySelector('h3 a'), toggle = toggleOf(document)
    assert.equal(link.getAttribute('href'), `/shows/${SHOW}`, 'the page redirects the id to the slug')
    assert.equal(toggle.getAttribute('aria-label'), 'Expenses for Linked Night')
    assert.ok(!toggle.contains(link) && !link.contains(toggle))
    await act(() => toggle.click())
    assert.equal(document.defaultView.location.pathname, '/', 'opening stays on the page')
    const panel = panelOf(document), labels = [...panel.querySelectorAll('button')].map((b) => b.textContent.trim())
    assert.ok(labels.some((l) => /Edit expenses/.test(l)) && labels.some((l) => /Add expense/.test(l)), labels.join('|'))
    assert.equal(panel.querySelector('a[href^="/shows/"]'), null, 'no show link inside the expense area')
    nothingNested(document)
    assert.doesNotMatch(document.body.textContent, /60\.00/, 'amounts stay covered until revealed')
    await act(() => [...panel.querySelectorAll('button')].find((b) => /Edit expenses/.test(b.textContent)).click())
    assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  })
})

test('a Spending row says what the show is to the member when it is not a night they went to', async () => {
  for (const [status, isPast, label] of [['going', true, null], ['going', false, 'Coming up'], ['maybe', true, 'Didn’t go'], ['maybe', false, 'Maybe'], [null, false, 'No RSVP']]) {
    await mount(spending({ my_status: status }, isPast), async ({ document }) => {
      assert.deepEqual([...document.querySelectorAll('[data-slot="badge"]')].map((b) => b.textContent), label ? [label] : [], `${status} ${isPast}`)
    })
  }
})
