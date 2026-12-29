// MAINT-09 Batch 2: the shared artist-attendance rules, where "Artists Seen" is offered, and its sheet, rendered for real in jsdom
// against a scripted stand-in for its three routes. The routes, database rules and statistics are covered by
// tests/db/baseline.test.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement, act } from 'react'
import { JSDOM } from 'jsdom'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const toasts = []
globalThis.attendanceToasts = toasts
const react = import.meta.resolve('react') // before the hooks: inside them this would resolve through itself
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      '@/components/ui/toast': 'export const useToast = () => ({ showToast: (toast) => globalThis.attendanceToasts.push(toast) })',
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
      'next/dynamic': dynamicStub(JSON.stringify(react)),
      'next/image': `import image from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)}; export default image.default`,
      'server-only': '',
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const { artistKey, entriesSeen } = await import('../../lib/artist-attendance.ts')
const { needsSameActAnswer } = await import('../../lib/entities.ts')
const { entityShowStats } = await import('../../lib/entity-stats.ts')

test('what a member saw is decided per artist: one selected billing covers every set of that artist', () => {
  const entries = [
    { id: 'a1', artist_id: 'A', billed_name: 'Aurora', billing: 'Headliner' },
    { id: 'l1', artist_id: null, billed_name: 'The  Larks', billing: 'Support' },
    { id: 'a2', artist_id: 'A', billed_name: 'Aurora (DJ set)', billing: 'Local' },
    { id: 'l2', artist_id: null, billed_name: 'the larks', billing: 'Local' },
  ]
  const ids = (list) => list.map((e) => e.id)
  assert.deepEqual(ids(entriesSeen(entries)), ['a1', 'l1', 'a2', 'l2'], 'no selection is the default')
  assert.deepEqual(ids(entriesSeen(entries, new Set())), [], 'an empty selection is nobody, not everybody')
  assert.deepEqual(ids(entriesSeen(entries, new Set(['a2']))), ['a1', 'a2'])
  assert.deepEqual(ids(entriesSeen(entries, new Set(['l1']))), ['l1', 'l2'])
  assert.notEqual(artistKey(entries[0]), artistKey({ artist_id: 'B', billed_name: 'Aurora' }), 'same name, different artists')
})

test('only a change of identity asks whether it is the same act', () => {
  const saved = { entry_id: 'e', artist: 'Aurora Vale', position: 'Headliner', artist_id: null }
  for (const [label, next, asks] of [
    ['reordered or re-billed', { ...saved, position: 'Local' }, false],
    ['case and spacing', { ...saved, artist: '  aurora   VALE ' }, false],
    ['linked, same name', { ...saved, artist_id: 'A' }, false],
    ['a different name', { ...saved, artist: 'Kit Marlow' }, true],
  ]) assert.equal(needsSameActAnswer(saved, next), asks, label)
  const linked = { ...saved, artist_id: 'A' }
  assert.equal(needsSameActAnswer(linked, { ...linked, artist: 'Aurora V.' }), false, 'renamed but the same linked artist')
  assert.equal(needsSameActAnswer(linked, { ...linked, artist_id: 'B' }), true, 'another artist under the same name')
})

test('an artist page counts a member only on the shows where they saw that artist', () => {
  const shows = ['one', 'two'].map((id) => ({ id, date_time: '2026-01-02T01:00:00Z', rsvps: [
    { user_id: 'me', status: 'going' }, { user_id: 'them', status: 'going' },
  ] }))
  const saw = (showId, userId) => !(showId === 'two' && userId === 'me')
  const all = entityShowStats(shows, 'me', new Date('2026-06-01'))
  const some = entityShowStats(shows, 'me', new Date('2026-06-01'), false, saw)
  assert.deepEqual([all.personal.attended, some.personal.attended], [2, 1])
  assert.deepEqual([all.community.attendances, some.community.attendances], [4, 3])
  assert.equal(some.community.pastShows, 2, 'the event itself is still counted')
})

// ---- The sheet --------------------------------------------------------------------------------------------------

const names = ['Aurora Vale', 'Kit Marlow', 'Echo', 'Glass Pilot', 'DJ Nova', 'The Larks', 'Mock Orchestra', 'Demo Choir', 'Fixture Fields', 'Draft Dodgers', 'Specimen Club', 'Dummy Rotation']
const artist = (name, i, extra = {}) => ({ key: `name:${name}`, name, note: null, billing: i === 0 ? 'Headliner' : i < 8 ? 'Support' : 'Local', entryIds: [`e${i}`], selected: true, isNew: false, ...extra })
const sheetOf = (overrides = {}) => ({ eligible: true, custom: false, lineupRevision: 3, stateVersion: 5, artists: names.map((name, i) => artist(name, i)), ...overrides })

test('the Artists Seen sheet', async (t) => {
  const { window, restore } = installDom()
  const extra = { CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window), HTMLInputElement: window.HTMLInputElement }
  Object.assign(globalThis, extra)
  const { createRoot } = await import('react-dom/client')
  const { ArtistsSeen } = await import('../../components/ArtistsSeen.tsx')

  const document = window.document
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const text = () => document.body.textContent.replace(/\s+/g, ' ')
  const button = (label) => [...document.querySelectorAll('button')].filter((el) => el.textContent.trim() === label).at(-1)
  const click = async (element) => { assert.ok(element, 'element to click'); await act(async () => element.click()); await settle() }
  const row = (name) => [...document.querySelectorAll('[role="dialog"] label')].find((el) => el.textContent.startsWith(name))
  const checked = () => [...document.querySelectorAll('[role="dialog"] input[type="checkbox"]')].filter((el) => el.checked).length

  /** Renders the action and answers the routes from `script`, recording every request. */
  const mount = async ({ needsReview, sheet = () => sheetOf(), preview = () => ({ badges: [] }), save = () => ({ stateVersion: 6 }) } = {}) => {
    const sent = []
    const request = async (url, init = {}) => {
      const method = init.method ?? 'GET'
      const body = init.body ? JSON.parse(init.body) : undefined
      sent.push({ url, method, body })
      const answer = await (url.endsWith('/preview') ? preview(body) : method === 'PUT' ? save(body) : sheet())
      const { status = 200, ...json } = answer
      return new Response(JSON.stringify(json), { status })
    }
    const container = document.getElementById('root')
    const reactRoot = createRoot(container)
    await act(async () => reactRoot.render(createElement(ArtistsSeen, { showId: 'show-1', request, needsReview })))
    return {
      sent,
      open: () => click(button('Artists Seen')),
      unmount: async () => { await act(async () => reactRoot.unmount()); await settle() },
    }
  }

  try {
    await t.test('one action, nothing else on the card, and no request until it is opened', async () => {
      const view = await mount()
      assert.equal(document.getElementById('root').textContent, 'Artists Seen')
      assert.equal(view.sent.length, 0)
      await view.open()
      assert.match(text(), /Which artists did you see\?/)
      await view.unmount()
    })

    await t.test('a new artist marks the closed action with an accessible description until saved', async () => {
      const view = await mount({
        needsReview: true,
        sheet: () => sheetOf({ custom: true, artists: [artist('Late Addition', 1, { selected: false, isNew: true })] }),
      })
      const action = button('Artists Seen')
      action.focus()
      assert.equal(document.activeElement, action)
      assert.match(document.getElementById(action.getAttribute('aria-describedby')).textContent, /Lineup changed/)
      assert.equal(action.querySelectorAll('svg[aria-hidden=true]').length, 2)
      assert.equal(view.sent.length, 0)
      await view.open()
      assert.match(text(), /added to this lineup/)
      await click(row('Late Addition'))
      await click(button('Save'))
      assert.equal(action.getAttribute('aria-describedby'), null)
      assert.equal(action.querySelectorAll('svg').length, 1)
      await view.unmount()
    })

    await t.test('controls and actions stay outside the one scrolling list, from two artists to two hundred', async () => {
      for (const count of [2, 200]) {
        const artists = Array.from({ length: count }, (_, i) => artist(`Festival Act ${i + 1}`, i))
        const view = await mount({ sheet: () => sheetOf({ artists }) })
        await view.open()
        const dialog = document.querySelector('[role="dialog"]')
        const scroll = dialog.querySelector('[data-slot="attendance-scroll"]')
        assert.match(scroll.className, /overflow-y-auto/)
        assert.equal(scroll.querySelectorAll('input[type="checkbox"]').length, count)
        const fixed = dialog.querySelector('[data-slot="attendance-controls"]')
        assert.match(fixed.textContent, new RegExp(`Which artists did you see\\?.*${count} of ${count} selected.*Select all.*Clear all`))
        assert.equal(Boolean(fixed.querySelector('input[type="search"]')), count > 10)
        assert.doesNotMatch(scroll.textContent, /selected|Clear all|Cancel|Save/)
        assert.match(dialog.querySelector('[data-slot="attendance-footer"]').textContent, /Cancel.*Save/)
        await click(button('Clear all'))
        assert.match(fixed.textContent, new RegExp(`0 of ${count} selected.*Reset to default`))
        await click(button('Save'))
        assert.deepEqual(view.sent.at(-1).body.entryIds, [])
        await view.unmount()
      }
    })

    await t.test('staged changes, a whole-row toggle, filtering that keeps the selection, then one save', async () => {
      const view = await mount()
      await view.open()
      assert.match(text(), /Choose the artists you saw\. Your selections update artist statistics, badges and cost-per-artist calculations without changing your show attendance\./)
      assert.match(text(), /Default\. Every artist counts/)
      assert.match(text(), /12 of 12 selected/)
      assert.equal(button('Save').disabled, true, 'nothing pending')
      assert.equal(button('Reset to default'), undefined)
      assert.ok(document.querySelector('input[type="search"]'), 'search for a large lineup')

      await click(row('Echo'))
      assert.match(text(), /11 of 12 selected.*Custom\. Only the artists you select count\./)
      assert.equal(button('Save').disabled, false)

      const search = document.querySelector('input[type="search"]')
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(search, 'aurora')
        search.dispatchEvent(new window.Event('input', { bubbles: true }))
      })
      assert.equal(document.querySelectorAll('[role="dialog"] input[type="checkbox"]').length, 1)
      assert.match(text(), /11 of 12 selected/)

      await click(button('Save'))
      const [, preview, put] = view.sent
      assert.deepEqual([preview.method, preview.url], ['POST', '/api/shows/show-1/attendance/preview'])
      assert.deepEqual(put.body, { ...preview.body, acknowledged: [] })
      assert.deepEqual([put.body.custom, put.body.lineupRevision, put.body.stateVersion, put.body.entryIds.length, put.body.entryIds.includes('e2')], [true, 3, 5, 11, false])
      assert.ok(!document.querySelector('[role="dialog"]'), 'closes on success')
      assert.equal(toasts.at(-1).title, 'Attendance saved')
      await view.unmount()
    })

    await t.test('Clear all, Select all and Reset to default are separate states', async () => {
      const view = await mount()
      await view.open()
      await click(button('Clear all'))
      assert.equal(checked(), 0)
      assert.match(text(), /The show still counts as attended, with no artists\./)
      await click(button('Select all 12'))
      assert.equal(checked(), 12)
      assert.match(text(), /Custom\./, 'selecting all stays customized')
      assert.equal(button('Save').disabled, false)
      await click(button('Reset to default'))
      assert.match(text(), /Default\./)
      assert.equal(button('Save').disabled, true, 'back to what is stored')
      await view.unmount()
    })

    await t.test('badge removals are shown first, and only the shown list is accepted', async () => {
      const badges = [{ key: 'diverse_taste_5', scope_year: null, name: 'Sample Taste', description: 'See 5 artists' }, { key: 'artist_fan', scope_year: 2025, name: 'Sample Fan', description: '' }]
      const confirmation = 'a'.repeat(64)
      const view = await mount({ preview: () => ({ badges, confirmation }) })
      await view.open()
      await click(button('Clear all'))
      await click(button('Save'))
      assert.match(text(), /Saving removes 2 badges.*Sample Taste · See 5 artists.*Sample Fan \(2025\).*You can earn it again/)
      assert.equal(view.sent.filter((s) => s.method === 'PUT').length, 0)
      await click(button('Keep editing'))
      assert.match(text(), /0 of 12 selected/)
      assert.ok(button('Save').ownerDocument.activeElement === button('Save'), 'focus returns to Save, which started the warning')
      await click(button('Save'))
      await click(button('Save and remove badges'))
      const put = view.sent.find((s) => s.method === 'PUT')
      assert.deepEqual(put.body.acknowledged, [{ key: 'diverse_taste_5', scope_year: null }, { key: 'artist_fan', scope_year: 2025 }])
      assert.equal(put.body.confirmation, confirmation)
      assert.deepEqual([put.body.custom, put.body.entryIds], [true, []])
      await view.unmount()
    })

    await t.test('a lineup edited meanwhile saves nothing and keeps the choices for artists still listed', async () => {
      let reads = 0
      const next = () => sheetOf({ lineupRevision: 4, artists: [...names.slice(1).map((name, i) => artist(name, i + 1)), artist('Late Addition', 12)] })
      const view = await mount({ sheet: () => (reads++ === 0 ? sheetOf() : next()), preview: () => ({ status: 409, reason: 'lineup' }) })
      await view.open()
      await click(button('Clear all'))
      await click(row('Aurora Vale'))
      await click(row('Echo'))
      await click(button('Save'))
      assert.match(text(), /The lineup was edited while you were choosing, so nothing was saved/)
      assert.equal(button('Save').disabled, true)
      await click(button('Review updated lineup'))
      assert.match(text(), /2 of 12 selected/, 'Echo kept, the removed headliner gone, the addition ticked like for everyone')
      assert.equal(row('Late Addition').querySelector('input').checked, true)
      assert.equal(button('Save').disabled, false)
      await view.unmount()
    })

    await t.test('a selection saved elsewhere offers both choices', async () => {
      let reads = 0
      const theirs = () => sheetOf({ custom: true, stateVersion: 9, artists: names.map((name, i) => artist(name, i, { selected: i < 2 })) })
      const view = await mount({ sheet: () => (reads++ === 0 ? sheetOf() : theirs()), preview: () => ({ status: 409, reason: 'attendance' }) })
      await view.open()
      await click(row('Echo'))
      await click(button('Save'))
      assert.match(text(), /You saved a different selection for this show somewhere else\./)
      await click(button('Keep what’s here'))
      assert.match(text(), /11 of 12 selected/)
      await click(button('Save'))
      assert.equal(view.sent.at(-1).body.stateVersion, 9, 'the next save is made against what is stored now')
      await click(button('Use the saved one'))
      assert.match(text(), /2 of 12 selected/)
      assert.equal(button('Save').disabled, true)
      await view.unmount()
    })

    await t.test('a failed save keeps the selection and can be retried', async () => {
      let attempts = 0
      const view = await mount({ save: () => (attempts++ === 0 ? { status: 500, error: 'internal detail' } : { stateVersion: 6 }) })
      await view.open()
      await click(row('Echo'))
      await click(button('Save'))
      assert.match(text(), /Couldn’t save\. Your selection is still here\./)
      assert.doesNotMatch(text(), /internal detail/)
      assert.match(text(), /11 of 12 selected/)
      await click(button('Try again'))
      assert.ok(!document.querySelector('[role="dialog"]'))
      await view.unmount()
    })

    await t.test('unsaved changes are confirmed before closing; nothing pending closes at once', async () => {
      const view = await mount()
      await view.open()
      await click(button('Cancel'))
      assert.ok(!document.querySelector('[role="dialog"]'))
      await view.open()
      await click(row('Echo'))
      await click(button('Cancel'))
      assert.match(text(), /Discard changes\?/)
      await click(button('Keep editing'))
      assert.match(text(), /11 of 12 selected/)
      await click(button('Cancel'))
      await click(button('Discard'))
      assert.ok(!document.querySelector('[role="dialog"]'))
      assert.equal(view.sent.filter((s) => s.method !== 'GET').length, 0)
      await view.unmount()
    })

    await t.test('loading, load failure with retry, newly added artists, and a show that is no longer eligible', async () => {
      let release
      let view = await mount({ sheet: () => new Promise((resolve) => { release = resolve }) })
      await view.open()
      assert.ok(document.querySelector('[aria-label="Loading your attendance"]'))
      assert.equal(button('Save').disabled, true)
      await act(async () => release({ status: 500 }))
      await settle()
      assert.match(text(), /Could not load your attendance/)
      await view.unmount()

      view = await mount({ sheet: () => sheetOf({ custom: true, artists: names.map((name, i) => artist(name, i, { selected: i !== 5, isNew: i === 11, note: i === 0 ? 'Rock, Boston' : null })) }) })
      await view.open()
      assert.match(text(), /Dummy Rotation was added to this lineup and already counts for you\. Deselect it if you did not see it\. ?Save to confirm your selection\./)
      assert.match(row('Dummy Rotation').textContent, /New/)
      assert.match(row('Aurora Vale').textContent, /Rock, Boston/)
      assert.deepEqual([...document.querySelectorAll('[role="dialog"] legend')].map((el) => el.textContent), ['Headliner', 'Support', 'Local support'])
      // Keeping it is an answer: the same choice can be saved, which confirms it.
      assert.equal(button('Save').disabled, false)
      await click(button('Save'))
      assert.deepEqual([view.sent.at(-1).method, view.sent.at(-1).body.entryIds.length], ['PUT', 11])
      await view.unmount()

      view = await mount({ sheet: () => sheetOf({ eligible: false }) })
      await view.open()
      assert.match(text(), /Only a past show you marked Went can be customized\./)
      assert.equal(button('Save').disabled, true)
      assert.equal(row('Echo').querySelector('input').disabled, true)
      await view.unmount()
    })
  } finally {
    for (const key of Object.keys(extra)) delete globalThis[key]
    restore()
  }
})

test('what was added says why it counts or not, and one the member had left out is told apart', async () => {
  const { addedLines } = await import('../../components/ArtistsSeen.tsx')
  const row = (name, selected, leftOut = false) => ({ artists: [name], tag: null, selected, leftOut, isNew: true })
  assert.deepEqual(addedLines([row('Echo', false, true)], false), ['Echo was added to this lineup again. You had left it out, so it is not selected and does not count.', 'Save to confirm your selection.'])
  assert.deepEqual(addedLines([row('Echo', true), row('Nova', true), row('Mira', false, true), row('Tide', false)], true), [
    '2 sets were added to this lineup and already count for you. Deselect what you did not see.',
    'Mira was added to this lineup again. You had left it out, so it is not selected and does not count.',
    'Tide was added to this lineup and is not selected. Select it if you saw it.', 'Save to confirm your selection.'])
  assert.deepEqual(addedLines([{ ...row('Echo', true), artists: ['Echo', 'Nova'], b2b: true, tag: 'Classics' }], true)[0], 'Echo b2b Nova (Classics) was added to this lineup and already counts for you. Deselect it if you did not see it.')
})

// After the sheet tests: Radix decides at load time whether a document exists, so it must first be imported with one.
test('"Artists Seen" is offered beside the answer and Download only on a past show with a lineup that the member marked Going', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { ShowCard } = await import('../../components/ShowCard.tsx')
  const card = ({ isPast, status, acts = names.slice(0, 3), compact = false }) => {
    const document = new JSDOM(renderToStaticMarkup(createElement(ShowCard, {
      show: {
        id: 'show-1', title: 'Fixture', date_time: isPast ? '2020-01-02T01:00:00Z' : '2099-01-02T01:00:00Z', time_local: '20:00',
        venue: 'Hall', city: 'City', myStatus: status, show_artists: acts.map((artist) => ({ artist, position: 'Support', spotify_id: '', spotify_url: '' })),
      },
      isPast, compact, rsvps: { going: [], maybe: [], not_going: [] },
    }))).window.document
    return { text: document.body.textContent, row: [...document.querySelectorAll('.show-rsvp-main .show-actions > button, .show-rsvp-main .show-actions > a')].map((el) => el.getAttribute('aria-label') ?? el.textContent.trim()) }
  }
  const eligible = card({ isPast: true, status: 'going' })
  assert.deepEqual(eligible.row.slice(0, 2), ['Download show image', 'Artists Seen'])
  assert.doesNotMatch(eligible.text, /You saw|Customize attendance|Which artists did you see/)
  for (const [label, props] of [
    ['upcoming Going', { isPast: false, status: 'going' }],
    ['past Maybe', { isPast: true, status: 'maybe' }],
    ['past Not Going', { isPast: true, status: 'not_going' }],
    ['past without an RSVP', { isPast: true, status: null }],
    ['past without a lineup', { isPast: true, status: 'going', acts: [] }],
  ]) assert.doesNotMatch(card(props).text, /Artists Seen|You saw|Customize attendance/, label)
  // V2.2: a collapsed Compact row carries the same bar, so it needs no expanding first; only the overflow menu waits.
  const collapsed = card({ isPast: true, status: 'going', compact: true })
  assert.deepEqual(collapsed.row, ['Download show image', 'Artists Seen'])
})
