// V2.1 Task 6 (FT-0066/0067/0068/0074): the attendance sheet as a list of sets (a back-to-back set is one row, an artist's second
// set its own, a specialty set carries its label) and the optional post-show review (the Home card and the sheet it opens: sets, Set of
// the Night, the ticket's price, merch, Done, I wasn't there), rendered for real in jsdom against a scripted stand-in for the routes. The routes,
// database rules and counting are covered by tests/db and performances.test.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'

const root = new URL('../../', import.meta.url)
const toasts = []
globalThis.reviewToasts = toasts
const react = import.meta.resolve('react')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      '@/components/ui/toast': 'export const useToast = () => ({ showToast: (toast) => globalThis.reviewToasts.push(toast) })',
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
      'next/dynamic': dynamicStub(JSON.stringify(react)),
      'next/image': `import { createElement } from ${JSON.stringify(react)}
        export default function Image({ src, alt }) { return createElement('img', { src, alt }) }`,
      // The merch editor has its own tests: here only what the review hands to it and what it answers.
      '@/components/AddMerchModal': `import { createElement } from ${JSON.stringify(react)}
        export function AddMerchModal({ open, onOpenChange, onItemAdded, ...prefill }) {
          globalThis.reviewMerch = { open, ...prefill }
          return open ? createElement('button', { onClick: () => { onItemAdded(); onOpenChange(false) } }, 'Stand-in: add the item') : null
        }`,
      'server-only': '',
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const set = (key, artists, extra = {}) => ({
  key, entryIds: [key], artists, tag: null, b2b: artists.length > 1, billing: 'Support', note: null,
  selected: true, isNew: false, planned: false, startsAt: null, stage: null, ...extra,
})
const performances = () => [
  set('x1', ['Ex Cision'], { billing: 'Headliner', startsAt: '2026-12-11T03:00:00Z', stage: 'Main' }),
  set('x2', ['Ex Cision'], { billing: 'Headliner', tag: 'Detox', planned: true }),
  set('p', ['Pair One', 'Pair Two'], { entryIds: ['p', 'q'], planned: true }),
  set('a', ['Opener'], { billing: 'Local' }),
]
const artists = [
  { key: 'name:ex cision', name: 'Ex Cision', note: null, billing: 'Headliner', entryIds: ['x1', 'x2'], selected: true, isNew: false },
]
const sheetOf = (overrides = {}) => ({
  eligible: true, custom: false, lineupRevision: 3, stateVersion: 5, artists, performances: performances(), review: null, ...overrides,
})

test('the sets sheet and the post-show review', async (t) => {
  const { window, restore } = installDom()
  const extra = { CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window), HTMLInputElement: window.HTMLInputElement }
  Object.assign(globalThis, extra)
  const { createRoot } = await import('react-dom/client')
  const { ArtistsSeen } = await import('../../components/ArtistsSeen.tsx')
  const { ReviewCard } = await import('../../components/home/ReviewCard.tsx')
  const { ShowReview } = await import('../../components/home/ShowReview.tsx')
  const { unsavedWork } = await import('../../lib/unsaved-work.ts')
  const { FeatureVisibilityProvider } = await import('../../components/features/FeatureVisibility.tsx')

  const document = window.document
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const text = () => document.body.textContent.replace(/\s+/g, ' ')
  const button = (label) => [...document.querySelectorAll('button')].filter((el) => el.textContent.trim() === label).at(-1)
  const click = async (element) => { assert.ok(element, 'element to click'); await act(async () => element.click()); await settle() }
  const row = (name) => [...document.querySelectorAll('[role="dialog"] label')].find((el) => el.textContent.startsWith(name))
  const rows = () => [...document.querySelectorAll('[role="dialog"] label')]

  const SHOW = { id: 'show-1', title: 'Club night', date_time: '2026-12-10T02:00:00Z' }
  const lineup = [['x1', 'Ex Cision', 'Headliner'], ['x2', 'Ex Cision', 'Headliner'], ['p', 'Pair One', 'Support'], ['q', 'Pair Two', 'Support'], ['o', 'Opener', 'Support']]
    .map(([entry_id, artist, position]) => ({ entry_id, artist, position, spotify_id: `spotify-${entry_id}`, spotify_url: '' }))
  const boardOf = (over = {}) => ({
    lineupRevision: 1, eligible: true, mine: null, picks: [],
    choices: [{ key: 'x1', entryIds: ['x1'], artists: ['Ex Cision'], tag: null, b2b: false }, { key: 'b2b:1', entryIds: ['p', 'q'], artists: ['Pair One', 'Pair Two'], tag: null, b2b: true }], ...over,
  })
  const PRICE = { endpoint: '/api/shows/show-1/costs', name: 'Club night', festival: false, costs: [] }
  /** Answers the routes from `script`, recording every request. What the review asks around the sets answers as for a show with nothing recorded. */
  const router = ({ shown = () => ({ show_artists: lineup, lineup_revision: 1 }), board = () => boardOf(), price = () => ({ question: PRICE }), costs = () => ({}), merch = () => ({ pagination: { total: 0 } }), sheet = () => sheetOf(), preview = () => ({ badges: [] }), save = () => ({ stateVersion: 6, review: 'confirmed' }), review = () => ({ dismissed: true }), remove = () => ({ success: true }) } = {}) => {
    const sent = []
    const request = async (url, init = {}) => {
      const method = init.method ?? 'GET'
      const body = init.body ? JSON.parse(init.body) : undefined
      sent.push({ url, method, body })
      const answer = await (url.endsWith('/set-of-the-night') ? board(method, body) : url.endsWith('/ticket/price') ? price(url) : url.endsWith('/costs') ? costs(method, body)
        : url.startsWith('/api/merch') ? merch() : /^\/api\/shows\/[^/]+$/.test(url) ? shown() : url.endsWith('/preview') ? preview(body) : url.endsWith('/review') ? review(body) : url === '/api/rsvp/remove' ? remove(body) : method === 'PUT' ? save(body) : sheet())
      if (Array.isArray(answer)) return new Response(JSON.stringify(answer))
      const { status = 200, ...json } = answer
      return new Response(JSON.stringify(json), { status })
    }
    return { sent, request }
  }
  const mount = async (element) => {
    const reactRoot = createRoot(document.getElementById('root'))
    await act(async () => reactRoot.render(element))
    await settle()
    return { unmount: async () => { await act(async () => reactRoot.unmount()); await settle() } }
  }

  try {
    await t.test('a back-to-back set is one row, an artist second set is its own, and a label is shown', async () => {
      const { request } = router()
      const view = await mount(createElement(ArtistsSeen, { showId: 'show-1', request }))
      await click(button('Artists Seen'))
      assert.match(text(), /Which sets did you see\?/)
      assert.match(text(), /4 of 4 selected/)
      assert.deepEqual(rows().map((el) => el.textContent.replace(/\s+/g, ' ').replace(/\d+:\d\d [AP]M.*$/, '').trim()),
        ['Ex Cision', 'Ex CisionDetoxPlanned', 'Pair One b2b Pair TwoPlanned', 'Opener'].map((s) => s))
      assert.ok(row('Pair One b2b Pair Two').querySelector('input[data-b2b="true"]'))
      assert.match(row('Ex Cision').textContent, /10:00 PM · Main/, 'time and stage of a scheduled set, in the show time zone')
      assert.match(text(), /Every set counts, including any added later\./)
      await view.unmount()
    })

    await t.test('ticking one set of an artist saves that set alone, and a joint set saves both of its entries', async () => {
      const { request, sent } = router()
      const view = await mount(createElement(ArtistsSeen, { showId: 'show-1', request }))
      await click(button('Artists Seen'))
      await click(button('Clear all'))
      await click(row('Ex CisionDetox'))
      await click(row('Pair One b2b Pair Two'))
      await click(button('Save'))
      const put = sent.find((s) => s.method === 'PUT')
      assert.equal(put.body.custom, true)
      assert.deepEqual([...put.body.entryIds].sort(), ['p', 'q', 'x2'])
      assert.equal('review' in put.body, false, 'a plain save is not a review')
      await view.unmount()
    })

    const writes = (sent) => sent.filter((s) => s.method !== 'GET').map((s) => [s.method, s.url, s.body])
    const DONE = ['POST', '/api/shows/show-1/attendance/review', { status: 'confirmed' }]
    /** Opens the review of one show, with every optional feature shown and on unless said otherwise. */
    const openReview = async (script, { features = {}, off = [], askTicket = true } = {}) => {
      const { request, sent } = router(script)
      const events = []
      const view = await mount(createElement(FeatureVisibilityProvider, { initial: features, off },
        createElement(ShowReview, { show: SHOW, askTicket, request, onClose: () => events.push('closed'), onDone: () => events.push('done') })))
      return { view, sent, events }
    }
    const type = async (value) => {
      const field = document.querySelector('[role="dialog"] input')
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
        field.dispatchEvent(new window.Event('input', { bubbles: true }))
      })
    }

    await t.test('the review asks for what is still open, and Done ends it without any answer', async () => {
      const { view, sent, events } = await openReview()
      for (const part of [/How was Club night\?/, /Everything here is optional/, /Sets you sawAll 4 count\. You planned 2\./, /Which set would you go back for\?/, /What did your ticket cost\?/, /Did you buy any merch\?/]) assert.match(text(), part)
      assert.equal(button('Skip'), undefined, 'leaving a question empty is the way past it')
      assert.deepEqual(writes(sent), [], 'nothing is saved by opening it')
      await click(button('Done'))
      assert.deepEqual(writes(sent), [DONE])
      assert.deepEqual(events, ['done', 'closed'])
      await view.unmount()
    })

    await t.test('closing the review with nothing saved leaves it for later; after an answer it is over', async () => {
      const untouched = await openReview()
      await click(button('Close'))
      assert.deepEqual([writes(untouched.sent), untouched.events], [[], ['closed']])
      await untouched.view.unmount()

      const answered = await openReview({ board: (method) => (method === 'PUT' ? boardOf({ mine: { entryIds: ['x1'], label: 'Ex Cision', state: 'current', set: boardOf().choices[0] } }) : boardOf()) })
      await click(document.querySelector('.night-one'))
      assert.deepEqual(writes(answered.sent), [['PUT', '/api/shows/show-1/set-of-the-night', { entryIds: ['x1'] }]])
      assert.equal(document.querySelector('.night-one').getAttribute('aria-pressed'), 'true', 'the pick stays in the sheet, to be changed or taken away')
      await click(button('Close'))
      assert.deepEqual(writes(answered.sent).at(-1), DONE)
      assert.deepEqual(answered.events, ['done', 'closed'])
      await answered.view.unmount()
    })

    await t.test('the sets are chosen in the Artists Seen sheet, with quick choices, and the review shows the new count', async () => {
      let picked = null
      const { view, sent } = await openReview({
        sheet: () => (picked ? sheetOf({ custom: true, stateVersion: 6, performances: performances().map((one) => ({ ...one, selected: one.entryIds.every((id) => picked.includes(id)) })) }) : sheetOf()),
        save: (body) => { picked = body.entryIds; return { stateVersion: 6 } },
      })
      await click(button('Change'))
      assert.match(text(), /Which sets did you see\?/)
      await click(button('My planned sets'))
      assert.match(text(), /2 of 4 selected/)
      assert.deepEqual(writes(sent), [], 'a quick choice is staged, never saved')
      await click(button('Headliners only'))
      await click(button('Save'))
      const put = sent.find((s) => s.method === 'PUT')
      assert.deepEqual([[...put.body.entryIds].sort(), 'review' in put.body], [['x1', 'x2'], false], 'the server ends the review with any saved selection')
      assert.match(text(), /How was Club night\?/, 'the review is still there')
      assert.match(text(), /Sets you saw2 of 4\./)
      await view.unmount()
    })

    await t.test('an amount that was typed is saved by Done as well; one that is no amount keeps the review open', async () => {
      const { view, sent, events } = await openReview()
      await type('nothing')
      await click(button('Done'))
      assert.match(text(), /or 0 if it was free/)
      assert.deepEqual([writes(sent), events], [[], []])
      await type('45.50')
      assert.equal((await unsavedWork()).here, true, 'a sign-out asks about it first')
      await click(button('Done'))
      assert.deepEqual(writes(sent), [['PUT', '/api/shows/show-1/costs', { expected: [], inserts: [{ category: 'ticket', amount_minor: 4550, note: null }] }], DONE])
      assert.deepEqual(events, ['done', 'closed'])
      await view.unmount()
      assert.equal((await unsavedWork()).here, false)
    })

    await t.test('a saved price says so in its place and is not asked for again; one that was recorded elsewhere meanwhile counts too', async () => {
      const saved = await openReview()
      await click(button('It was free'))
      assert.match(text(), /Your ticket is recorded\./)
      assert.doesNotMatch(text(), /What did your ticket cost/)
      await click(button('Done'))
      assert.equal(writes(saved.sent).filter(([, url]) => url.endsWith('/costs')).length, 1)
      await saved.view.unmount()

      const late = await openReview({ costs: (method) => (method === 'PUT' ? { status: 409, stale: true } : [{ id: 't', category: 'ticket', updated_at: 'now' }]) })
      await type('45')
      await click(button('Save'))
      assert.match(text(), /Your ticket is recorded\./)
      assert.match(toasts.at(-1).title, /already recorded/)
      await late.view.unmount()
    })

    await t.test('merch is added in its own editor, for this show and its headliner, and the review counts it', async () => {
      const { view } = await openReview({ merch: () => ({ pagination: { total: 1 } }) })
      assert.match(text(), /Merch from this show1 item in your collection\./)
      await click(button('Add more'))
      assert.deepEqual(globalThis.reviewMerch, { open: true, prefillShowId: 'show-1', prefillShowTitle: 'Club night', prefillArtist: 'Ex Cision', prefillArtistSpotifyId: 'spotify-x1' })
      await click(button('Stand-in: add the item'))
      assert.match(text(), /2 items in your collection\./)
      await view.unmount()
    })

    await t.test('a question whose feature is off or hidden is not asked, and nothing is read for it', async () => {
      const cases = [
        [{ features: { spending: false } }, /What did your ticket cost/, /ticket\/price|costs/],
        [{ features: { merch: false } }, /merch/i, /merch/],
        [{ off: ['merch'] }, /merch/i, /merch/],
        [{ off: ['spending'] }, /What did your ticket cost/, /ticket\/price|costs/],
        [{ off: ['set_of_the_night'] }, /go back for/, /set-of-the-night/],
      ]
      for (const [options, words, url] of cases) {
        const { view, sent } = await openReview({}, options)
        assert.match(text(), /Sets you saw/)
        assert.doesNotMatch(text(), words, JSON.stringify(options))
        assert.equal(sent.some((s) => url.test(s.url)), false, JSON.stringify(options))
        await view.unmount()
      }
      const bare = await openReview({}, { features: { merch: false, spending: false }, off: ['set_of_the_night'] })
      assert.deepEqual(bare.sent.map((s) => s.url), ['/api/shows/show-1/attendance'])
      await bare.view.unmount()
    })

    await t.test('what is already answered, or could not be read, is left out; the sets can be tried again', async () => {
      let broken = true
      const { view, events } = await openReview({
        sheet: () => (broken ? { status: 500 } : sheetOf()), price: () => ({ question: null }), merch: () => ({ status: 500 }),
        board: () => boardOf({ mine: { entryIds: ['x1'], label: 'Ex Cision', state: 'current', set: boardOf().choices[0] } }),
      })
      assert.match(text(), /These could not be loaded\./)
      for (const words of [/ticket cost/, /merch/i, /Set of the Night/, /go back for/]) assert.doesNotMatch(text(), words)
      broken = false
      await click(button('Try again'))
      assert.match(text(), /All 4 count/)
      await click(button('Done'))
      assert.deepEqual(events, ['done', 'closed'])
      await view.unmount()
    })

    await t.test('a show without a lineup has no question about its sets', async () => {
      const { view, sent } = await openReview({ sheet: () => sheetOf({ performances: [], artists: [] }), shown: () => ({ show_artists: [] }) })
      assert.doesNotMatch(text(), /Sets you saw|No set matches|go back for/)
      assert.match(text(), /What did your ticket cost/)
      assert.equal(sent.some((s) => s.url.endsWith('/set-of-the-night')), false)
      await view.unmount()
    })

    await t.test('"I wasn\'t there" asks first, then removes the member\'s own Going RSVP', async () => {
      const { view, sent, events } = await openReview()
      await click(button('I wasn’t there'))
      assert.match(text(), /Remove this show from what you attended\?/)
      await click(button('Keep it'))
      assert.deepEqual(writes(sent), [])
      await click(button('I wasn’t there'))
      await click(button('I wasn’t there')) // the last such button is the confirmation's
      assert.deepEqual(writes(sent), [['POST', '/api/rsvp/remove', { show_id: 'show-1' }]])
      assert.deepEqual(events, ['done', 'closed'])
      await view.unmount()

      const over = await openReview({ sheet: () => sheetOf({ eligible: false }) })
      assert.equal(button('I wasn’t there').disabled, true, 'not for a show that does not count as attended any more')
      assert.doesNotMatch(text(), /Sets you saw/)
      await over.view.unmount()
    })

    await t.test('a review that could not be saved stays open and says so, and Done tries again', async () => {
      let fail = true
      const { view, sent, events } = await openReview({ review: () => (fail ? { status: 500 } : { status: 200 }) })
      await click(button('Done'))
      assert.match(document.querySelector('[role="dialog"] [role="alert"]').textContent, /could not be saved/)
      assert.deepEqual(events, [])
      fail = false
      await click(button('Done'))
      assert.equal(writes(sent).length, 2)
      assert.deepEqual(events, ['done', 'closed'])
      await view.unmount()
    })

    await t.test('the Home card: optional, one prompt at a time, gone once reviewed, Not now hides every day of a festival', async () => {
      const { request, sent } = router()
      const prompt = (id, title, shows, festival = false) => ({ shows, festival, dedupeKey: `attendance-review:u:${id}` })
      const show = (id, title, iso) => ({ id, title, date_time: iso })
      const prompts = [
        prompt('d1', 'Fest', [show('d1', 'Fest Day 1', '2026-12-04T19:00:00Z'), show('d2', 'Fest Day 2', '2026-12-05T19:00:00Z')], true),
        prompt('c', 'Club', [show('c', 'Club night', '2026-12-10T02:00:00Z')]),
      ]
      const view = await mount(createElement(ReviewCard, { prompts, request }))
      assert.match(text(), /How was Fest\?.*if you like/)
      assert.deepEqual([...document.querySelectorAll('.review-card-item')].map((row) => [...row.querySelectorAll('.review-card-show > span')].map((part) => part.textContent)),
        [['Day 1', 'Friday, December 4'], ['Day 2', 'Saturday, December 5']], 'the festival is named once, in the heading')
      assert.deepEqual([...document.querySelectorAll('.review-card-item button')].map((review) => review.getAttribute('aria-label')),
        ['Review Fest Day 1, Friday, December 4, 2026', 'Review Fest Day 2, Saturday, December 5, 2026'], 'each button still says all of it')
      assert.doesNotMatch(text(), /Club night/, 'only the oldest prompt shows at once')
      assert.doesNotMatch(text(), /badge/i, 'no talk of badges or counts on the card')
      await click(button('Not now'))
      assert.deepEqual(sent.map((s) => [s.url, s.body]), [
        ['/api/shows/d1/attendance/review', { status: 'dismissed' }],
        ['/api/shows/d2/attendance/review', { status: 'dismissed' }],
      ])
      assert.match(text(), /How was Club night\?/)
      await click(button('Review'))
      await settle()
      await click(button('Done'))
      assert.equal(document.querySelector('[data-testid="review-card"]'), null, 'a finished review removes the card')
      await view.unmount()
    })

    await t.test('a festival is asked for its pass once, with the last day that is left to review', async () => {
      const day = (id, iso) => ({ id, title: `Fest Day ${id.at(-1)}`, date_time: iso })
      const prompts = [{ shows: [day('d1', '2026-12-04T19:00:00Z'), day('d2', '2026-12-05T19:00:00Z')], festival: true, dedupeKey: 'e' }]
      const { request, sent } = router({ price: () => ({ question: { endpoint: '/api/series/edition/costs', name: 'Fest', festival: true, costs: [] } }) })
      const view = await mount(createElement(ReviewCard, { prompts, request }))
      await click(button('Review')) // the last one: Day 2
      assert.match(text(), /How was Fest Day 2\?/)
      assert.doesNotMatch(text(), /pass cost/)
      await click(button('Done'))
      assert.equal(sent.some((s) => s.url.endsWith('/ticket/price')), false)
      await click(button('Review'))
      assert.match(text(), /What did your Fest pass cost\?/)
      await type('300')
      await click(button('Save'))
      assert.equal(sent.find((s) => s.method === 'PUT').url, '/api/series/edition/costs')
      assert.equal(sent.filter((s) => s.url.endsWith('/ticket/price')).length, 1)
      await click(button('Done'))
      assert.equal(document.querySelector('[data-testid="review-card"]'), null)
      await view.unmount()
    })

    await t.test('the Home card shows an error and stays when a dismiss fails', async () => {
      const { request } = router({ review: () => ({ status: 500 }) })
      const view = await mount(createElement(ReviewCard, { prompts: [{ shows: [{ id: 'c', title: 'Club night', date_time: '2026-12-10T02:00:00Z' }], festival: false, dedupeKey: 'k' }], request }))
      await click(button('Not now'))
      assert.match(document.querySelector('[role="alert"]').textContent, /could not be saved/)
      assert.ok(document.querySelector('[data-testid="review-card"]'))
      await view.unmount()
    })
  } finally {
    for (const key of Object.keys(extra)) delete globalThis[key]
    restore()
  }
})

// I-01: choosing sets from the show page answers the post-show question too, so the Home card stops asking about that show.
test('a plain save from the show page also records the review, silently and without changing the answer', () => {
  const source = readFileSync(new URL('lib/attendance-selection.ts', root), 'utf8')
  const plain = source.slice(source.indexOf('export async function saveSelection'))
  assert.match(plain, /saved\.ok && !input\.review\) \{[\s\S]*?recordReview\(supabase, showId, 'confirmed'\)\.catch\(\(\) => null\)[\s\S]*?return \{ \.\.\.saved, review: null \}/)
})

test('a festival is named once: its name and each day’s own part come from the titles, or not at all', async () => {
  const { festivalDayNames } = await import(new URL('lib/attendance-review/day-names.ts', root).href)
  const cases = [
    [['Live Test Festival: Day One', 'Live Test Festival: Day Two', 'Live Test Festival: Day Three'], 'Live Test Festival', ['Day One', 'Day Two', 'Day Three']],
    [['Riverside Fest 2027: Day 2', 'Riverside Fest 2027: Day 3'], 'Riverside Fest 2027', ['Day 2', 'Day 3']],
    [['Fest Day 1', 'Fest Day 2'], 'Fest', ['Day 1', 'Day 2']],
    [['Fest (Saturday)', 'Fest (Sunday)'], 'Fest', ['Saturday', 'Sunday']],
    [['Harbor Lights - Friday', 'Harbor Lights - Saturday'], 'Harbor Lights', ['Friday', 'Saturday']],
    [['Harbor Lights', 'Harbor Lights'], 'Harbor Lights', ['', '']],
  ]
  for (const [titles, festival, days] of cases) assert.deepEqual(festivalDayNames(titles), { festival, days }, titles[0])
  for (const titles of [['Fest: Day 1'], [], ['Fest Day 1', null], ['Fest Day 1', 'Closing party'], ['The Night Before', 'The Afterparty'], ['Fest', 'Fest Day 2']]) {
    assert.equal(festivalDayNames(titles), null, `keeps the titles whole: ${titles.join(' / ')}`)
  }
})
