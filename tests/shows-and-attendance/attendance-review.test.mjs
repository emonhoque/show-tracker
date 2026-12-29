// V2.1 Task 6 (FT-0066/0067/0068/0074): the attendance sheet as a list of sets (a back-to-back set is one row, an artist's second
// set its own, a specialty set carries its label) and the optional post-show review (Home card, "Which sets did you see?",
// Confirm, Not now, I wasn't there), rendered for real in jsdom against a scripted stand-in for the routes. The routes,
// database rules and counting are covered by tests/db and performances.test.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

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
  const { ArtistsSeen, ShowReviewDialog } = await import('../../components/ArtistsSeen.tsx')
  const { ReviewCard } = await import('../../components/home/ReviewCard.tsx')

  const document = window.document
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const text = () => document.body.textContent.replace(/\s+/g, ' ')
  const button = (label) => [...document.querySelectorAll('button')].filter((el) => el.textContent.trim() === label).at(-1)
  const click = async (element) => { assert.ok(element, 'element to click'); await act(async () => element.click()); await settle() }
  const row = (name) => [...document.querySelectorAll('[role="dialog"] label')].find((el) => el.textContent.startsWith(name))
  const rows = () => [...document.querySelectorAll('[role="dialog"] label')]

  /** Answers the routes from `script`, recording every request. */
  const router = ({ sheet = () => sheetOf(), preview = () => ({ badges: [] }), save = () => ({ stateVersion: 6, review: 'confirmed' }), review = () => ({ dismissed: true }), remove = () => ({ success: true }) } = {}) => {
    const sent = []
    const request = async (url, init = {}) => {
      const method = init.method ?? 'GET'
      const body = init.body ? JSON.parse(init.body) : undefined
      sent.push({ url, method, body })
      const answer = await (url.endsWith('/preview') ? preview(body) : url.endsWith('/review') ? review(body) : url === '/api/rsvp/remove' ? remove(body) : method === 'PUT' ? save(body) : sheet())
      const { status = 200, ...json } = answer
      return new Response(JSON.stringify(json), { status })
    }
    return { sent, request }
  }
  const mount = async (element) => {
    const reactRoot = createRoot(document.getElementById('root'))
    await act(async () => reactRoot.render(element))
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

    await t.test('the review: quick choices, Confirm records the review with the selection, nothing is pre-saved', async () => {
      const { request, sent } = router()
      const done = []
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => done.push('closed'), onDone: (outcome) => done.push(outcome) }))
      await settle()
      assert.match(text(), /Which sets did you see\?/)
      assert.match(text(), /Optional\. Tell us which sets you saw, or skip it\./)
      assert.equal(button('Confirm').disabled, false, 'confirming the default needs no change')
      assert.ok(button('My planned sets') && button('Headliners only'))
      await click(button('My planned sets'))
      assert.match(text(), /2 of 4 selected/)
      assert.deepEqual(rows().filter((el) => el.querySelector('input').checked).map((el) => el.textContent.slice(0, 7)), ['Ex Cisi', 'Pair On'])
      assert.equal(sent.filter((s) => s.method !== 'GET').length, 0, 'a quick choice is staged, never saved')
      await click(button('Headliners only'))
      assert.deepEqual(rows().filter((el) => el.querySelector('input').checked).map((el) => el.textContent), ['Ex Cision10:00 PM · Main', 'Ex CisionDetoxPlanned'])
      await click(button('Confirm'))
      const put = sent.find((s) => s.method === 'PUT')
      assert.equal(put.body.review, 'confirmed')
      assert.deepEqual([...put.body.entryIds].sort(), ['x1', 'x2'])
      assert.deepEqual(done, ['confirmed', 'closed'])
      assert.ok(toasts.at(-1).title.startsWith('Thanks'))
      await view.unmount()
    })

    await t.test('Confirm with nothing changed still records the review, over the default selection', async () => {
      const { request, sent } = router()
      const done = []
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => {}, onDone: (o) => done.push(o) }))
      await settle()
      await click(button('Confirm'))
      const put = sent.find((s) => s.method === 'PUT')
      assert.deepEqual([put.body.custom, put.body.entryIds, put.body.review], [false, [], 'confirmed'])
      assert.deepEqual(done, ['confirmed'])
      await view.unmount()
    })

    await t.test('Not now only dismisses the prompt: no selection, no RSVP change', async () => {
      const { request, sent } = router()
      const done = []
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => done.push('closed'), onDone: (o) => done.push(o) }))
      await settle()
      await click(button('Not now'))
      assert.deepEqual(sent.filter((s) => s.method !== 'GET').map((s) => [s.method, s.url, s.body]), [['POST', '/api/shows/show-1/attendance/review', { status: 'dismissed' }]])
      assert.deepEqual(done, ['dismissed', 'closed'])
      await view.unmount()
    })

    await t.test('"I wasn\'t there" asks first, then removes the member\'s own Going RSVP', async () => {
      const { request, sent } = router()
      const done = []
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => done.push('closed'), onDone: (o) => done.push(o) }))
      await settle()
      await click(button('I wasn’t there'))
      assert.match(text(), /Remove this show from what you attended\?/)
      assert.equal(sent.filter((s) => s.method !== 'GET').length, 0)
      await click(button('Keep it'))
      assert.equal(sent.filter((s) => s.method !== 'GET').length, 0)
      await click(button('I wasn’t there'))
      await click(button('I wasn’t there')) // the last such button is the confirmation's
      assert.deepEqual(sent.filter((s) => s.method !== 'GET').map((s) => [s.url, s.body]), [['/api/rsvp/remove', { show_id: 'show-1' }]])
      assert.deepEqual(done, ['removed', 'closed'])
      await view.unmount()
    })

    await t.test('a failed dismiss keeps the dialog open with an honest message', async () => {
      const { request } = router({ review: () => ({ status: 500, error: 'no' }) })
      const done = []
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => done.push('closed'), onDone: (o) => done.push(o) }))
      await settle()
      await click(button('Not now'))
      assert.match(text(), /Couldn’t save that/)
      assert.deepEqual(done, [])
      await view.unmount()
    })

    await t.test('Try again repeats the action that failed, never saves staged choices', async () => {
      let fail = true
      const { request, sent } = router({ review: () => (fail ? { status: 500 } : { dismissed: true }) })
      const done = []
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => done.push('closed'), onDone: (o) => done.push(o) }))
      await settle()
      await click(button('Headliners only')) // staged, not saved
      await click(button('Not now'))
      assert.match(text(), /Couldn’t save that/)
      fail = false
      await click(button('Try again'))
      assert.equal(sent.filter((s) => s.method === 'PUT').length, 0, 'the staged choice was never saved')
      assert.equal(sent.filter((s) => s.url.endsWith('/review')).length, 2)
      assert.deepEqual(done, ['dismissed', 'closed'])
      await view.unmount()
    })

    await t.test('a review that could not be recorded keeps the prompt and says so', async () => {
      const { request } = router({ save: () => ({ stateVersion: 6 }) }) // no `review` in the answer
      const done = []
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => done.push('closed'), onDone: (o) => done.push(o) }))
      await settle()
      await click(button('Confirm'))
      assert.deepEqual(done, ['closed'], 'not reported as reviewed')
      assert.match(toasts.at(-1).title, /could not be marked done/)
      await view.unmount()
    })

    await t.test('a show that is no longer eligible cannot be confirmed', async () => {
      const { request } = router({ sheet: () => sheetOf({ eligible: false }) })
      const view = await mount(createElement(ShowReviewDialog, { showId: 'show-1', request, onClose: () => {}, onDone: () => {} }))
      await settle()
      assert.equal(button('Confirm').disabled, true)
      assert.equal(button('I wasn’t there').disabled, true)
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
      assert.match(text(), /Which sets did you see\?/)
      await click(button('Confirm'))
      assert.equal(document.querySelector('[data-testid="review-card"]'), null, 'a finished review removes the card')
      await view.unmount()
    })

    await t.test('after a finished review, one optional question what the ticket cost: asked once, private, and never when a ticket is recorded', async () => {
      const club = [{ shows: [{ id: 'c', title: 'Club night', date_time: '2026-12-10T02:00:00Z' }], festival: false, dedupeKey: 'k' }]
      const food = { id: 'f', category: 'food_drink', updated_at: 'then' }
      /** Reviews the one show left. The server decides whether to ask, by the same rule as when a ticket is secured (its route is tested in
       *  attendance-finance.test.mjs); here it answers from what the member's expenses are. */
      const review = async (prompts, costs, { answer = 'Confirm', put = () => ({ status: 200, body: [] }) } = {}) => {
        const { request: routes } = router()
        const asked = []
        const request = async (url, init = {}) => {
          if (!/\/(costs|ticket\/price)$/.test(url)) return routes(url, init)
          asked.push([init.method ?? 'GET', url, init.body && JSON.parse(init.body)])
          if (url.endsWith('/ticket/price')) {
            const found = costs(url)
            const at = prompts[0].festival ? { endpoint: '/api/series/edition/costs', name: 'Fest', festival: true } : { endpoint: '/api/shows/c/costs', name: 'Club night', festival: false }
            const question = found?.some((cost) => cost.category === 'ticket') ? null : { ...at, costs: found }
            return { ok: found !== null, status: found ? 200 : 500, json: async () => ({ question }) }
          }
          const { status = 200, body } = init.method === 'PUT' ? put() : { body: costs(url) }
          return { ok: status < 400 && body !== null, status, json: async () => body }
        }
        const view = await mount(createElement(ReviewCard, { prompts, request }))
        await click(button('Review'))
        await settle()
        await click(button(answer))
        await settle()
        return { view, asked, saves: () => asked.filter(([method]) => method === 'PUT') }
      }
      const type = async (value) => {
        const field = document.querySelector('[role="dialog"] input')
        await act(async () => {
          Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
          field.dispatchEvent(new window.Event('input', { bubbles: true }))
        })
      }
      const QUESTION = /What did you pay for the ticket\?/

      const first = await review(club, () => [food])
      assert.match(text(), QUESTION)
      assert.match(text(), /Club night\. Optional, and only you can see it\./)
      await type('nothing')
      await click(button('Save'))
      assert.match(text(), /or 0 if it was free/)
      assert.equal(first.saves().length, 0)
      await type('45.50')
      await click(button('Save'))
      await settle()
      assert.deepEqual(first.saves(), [['PUT', '/api/shows/c/costs', { expected: [{ id: 'f', updated_at: 'then' }], inserts: [{ category: 'ticket', amount_minor: 4550, note: null }] }]])
      assert.doesNotMatch(text(), QUESTION)
      assert.match(toasts.at(-1).title, /added to your spending/)
      await first.view.unmount()

      const skipped = await review(club, () => [])
      await click(button('Skip'))
      assert.doesNotMatch(text(), QUESTION)
      assert.equal(skipped.saves().length, 0, 'skipping records nothing')
      await skipped.view.unmount()

      for (const [why, costs, answer] of [
        ['a ticket is recorded', () => [food, { id: 't', category: 'ticket', updated_at: 'then' }], 'Confirm'],
        ['the expenses could not be read', () => null, 'Confirm'],
        ['the review was put off', () => [], 'Not now'],
      ]) {
        const { view } = await review(club, costs, { answer })
        assert.doesNotMatch(text(), QUESTION, why)
        await view.unmount()
      }

      // A festival: one pass, kept with the festival; asked with the last day that is reviewed.
      const edition = [{ shows: [{ id: 'd2', title: 'Fest Day 2', date_time: '2026-12-05T19:00:00Z', festivalId: 'edition' }], festival: true, dedupeKey: 'e' }]
      const pass = await review(edition, () => [])
      assert.match(text(), /What did you pay for your pass\?/)
      await type('300')
      await click(button('Save'))
      await settle()
      assert.equal(pass.asked[0][1], '/api/shows/d2/ticket/price', 'one question to the server, not one for every day')
      assert.equal(pass.saves()[0][1], '/api/series/edition/costs')
      await pass.view.unmount()

      // Entered on another device while the question was open: that is the answer.
      let elsewhere = false
      const late = await review(club, () => (elsewhere ? [{ id: 't', category: 'ticket', updated_at: 'now' }] : []), { put: () => ({ status: 409, body: { stale: true } }) })
      elsewhere = true
      await type('45')
      await click(button('Save'))
      await settle()
      assert.doesNotMatch(text(), QUESTION)
      assert.match(toasts.at(-1).title, /already recorded/)
      await late.view.unmount()
    })

    await t.test('a member who hides Spending is not asked, and their expenses are not read', async () => {
      const { FeatureVisibilityProvider } = await import('../../components/features/FeatureVisibility.tsx')
      const { request, sent } = router()
      const seen = []
      const prompts = [{ shows: [{ id: 'c', title: 'Club night', date_time: '2026-12-10T02:00:00Z' }], festival: false, dedupeKey: 'k' }]
      const view = await mount(createElement(FeatureVisibilityProvider, { initial: { spending: false } },
        createElement(ReviewCard, { prompts, request: (url, init) => { seen.push(url); return request(url, init) } })))
      await click(button('Review'))
      await settle()
      await click(button('Confirm'))
      await settle()
      assert.ok(sent.length > 0)
      assert.ok(!seen.some((url) => /\/(costs|ticket\/price)$/.test(url)))
      assert.doesNotMatch(text(), /What did you pay/)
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
