// Global search (shortcut, debounce, stale answers, errors, navigation) and the audit log viewer.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, adminPage, adminProfile, alertText } from '../helpers/ui/route-harness.mjs'

test('Audit log: an entry opens to its values, older pages append, and one record can be followed', async (t) => {
  const venueChange = (id, label) => ({
    id, occurred_at: `2027-03-0${id}T15:00:00+00:00`, actor_kind: 'member', actor_id: 'p', actor_name: 'Alex Rivera', actor_username: 'alex', actor_is_admin: false, summary: null,
    changes: [{ entity_type: 'venue', entity_id: `venue-${id}`, entity_label: label, entity_detail: null, operation: 'updated', replaced: null,
      changes: { address: { from: '1 Old Street', to: '<img src=x onerror=alert(1)> https://example.com/new' } } }],
  })
  const asked = []
  const log = (_init, url) => {
    asked.push(url.search)
    return json(url.searchParams.has('before_id') ? { events: [venueChange(1, 'First Hall')], more: false }
      : { events: [venueChange(3, 'Lantern Room')], more: true, actors: [{ id: 'p', name: 'Alex Rivera', username: 'alex' }] })
  }
  await mount(t, adminPage('components/audit/AuditLog.tsx'), { '/api/profile': json(adminProfile), '/api/audit/admin': log }, async (view) => {
    const toggle = view.container.querySelector('.audit-summary')
    assert.match(toggle.textContent, /Updated venue “Lantern Room”.*Alex Rivera \(@alex\) · Address/)
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.doesNotMatch(view.text(), /1 Old Street/, 'values stay closed until asked for')
    await act(async () => toggle.click())
    assert.equal(toggle.getAttribute('aria-expanded'), 'true')
    assert.match(view.text(), /1 Old Street/)
    const detail = view.window.document.getElementById(toggle.getAttribute('aria-controls'))
    assert.equal(detail.querySelector('img, a'), null, 'logged text is never markup or a link')

    await view.click('Load older changes')
    await view.settle()
    assert.equal(view.container.querySelectorAll('.audit-event').length, 2)
    assert.match(asked.at(-1), /before_at=2027-03-03T15%3A00%3A00%2B00%3A00&before_id=3/)
    assert.doesNotMatch(view.text(), /Load older changes/)

    await view.click('All changes to this venue')
    await view.settle()
    assert.equal(asked.at(-1), '?entity=venue-3')
    assert.match(view.text(), /Showing changes to Lantern Room/)
    await view.click('Show all')
    await view.settle()
    assert.equal(asked.at(-1), '')
  }, {}, 1440)
})

test('Audit log: a long entry opens with its first changes and shows the others as they are asked for', async (t) => {
  const venue = (n) => ({ entity_type: 'venue', entity_id: `venue-${n}`, entity_label: `Hall ${n}`, entity_detail: null, operation: 'updated', replaced: null, changes: { address: { from: `old ${n}`, to: `new ${n}` } } })
  const long = {
    id: 9, occurred_at: '2027-03-09T15:00:00+00:00', actor_kind: 'member', actor_id: 'p', actor_name: 'Alex Rivera', actor_username: 'alex', actor_is_admin: true, summary: null, changes: [venue(1), venue(2)],
    counts: { total: 4, kinds: [['venue', 4]], history: 0, shows: 0, beside: 4, moved: 0, released: 0, purged: 0, recycled: 0 },
  }
  const asked = []
  let fails = true
  const rest = (_init, url) => {
    asked.push(url.search)
    if (fails) return json({ error: 'down' }, 500)
    return json(url.searchParams.get('after') === '2' ? { changes: [venue(3)], more: true } : { changes: [venue(4)], more: false })
  }
  await mount(t, adminPage('components/audit/AuditLog.tsx'), { '/api/profile': json(adminProfile), '/api/audit/admin/changes': rest, '/api/audit/admin': json({ events: [long], more: false, actors: [] }) }, async (view) => {
    const toggle = view.container.querySelector('.audit-summary')
    assert.match(toggle.textContent, /Changed 4 venues/, 'the headline counts all of them')
    await act(async () => toggle.click())
    assert.match(view.text(), /Showing 2 of 4 changes/)
    assert.doesNotMatch(view.text(), /old 3/)
    await view.click('Show more changes')
    await view.settle()
    assert.match(alertText(view), /Could not load more changes/)
    assert.match(view.text(), /old 1/, 'what is shown stays')
    fails = false
    await view.click('Show more changes')
    await view.settle()
    assert.match(view.text(), /Showing 3 of 4 changes/)
    await view.click('Show more changes')
    await view.settle()
    assert.match(view.text(), /old 4/)
    assert.match(view.text(), /Showing all 4 changes/)
    assert.doesNotMatch(view.text(), /Show more changes/)
    assert.deepEqual(asked, ['?event=9&after=2', '?event=9&after=2', '?event=9&after=3'])
  }, {}, 1440)
})

test('Audit log: a filter replaces the list at once, a late answer for the old filter is dropped, and a failed page of older changes keeps the list', async (t) => {
  const change = (id, label) => ({
    id, occurred_at: `2027-03-0${id}T15:00:00+00:00`, actor_kind: 'member', actor_id: 'p', actor_name: 'Alex Rivera', actor_username: 'alex', actor_is_admin: false, summary: null,
    changes: [{ entity_type: 'venue', entity_id: `venue-${id}`, entity_label: label, entity_detail: null, operation: 'updated', replaced: null, changes: { address: { from: 'x', to: 'y' } } }],
  })
  const actors = [{ id: 'p', name: 'Alex Rivera', username: 'alex' }]
  const waiting = []
  let olderFails = true
  const log = (_init, url) => {
    if (url.searchParams.has('before_id')) return olderFails ? json({ error: 'down' }, 500) : json({ events: [change(1, 'First Hall')], more: false })
    if (!url.searchParams.has('action')) return json({ events: [change(3, 'Lantern Room')], more: true, actors })
    return new Promise((resolve) => waiting.push(() => resolve(json({ events: [change(2, 'Filtered Hall')], more: false }))))
  }
  await mount(t, adminPage('components/audit/AuditLog.tsx'), { '/api/profile': json(adminProfile), '/api/audit/admin': log }, async (view) => {
    assert.match(view.text(), /Lantern Room/)
    await view.click('Load older changes')
    assert.match(alertText(view), /Could not load older changes/)
    assert.match(view.text(), /Lantern Room/, 'the changes already shown stay')
    assert.match(view.text(), /Load older changes/, 'and it can be tried again')
    olderFails = false
    await view.click('Load older changes')
    assert.match(view.text(), /First Hall/)
    assert.equal(alertText(view), '')

    const doc = view.window.document
    const actionSelect = doc.querySelectorAll('.audit-filter-fields select')[1]
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(actionSelect, actionSelect.options[1].value)
      actionSelect.dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', /Loading the audit log/, 'the old list is not shown under the new filter')
    assert.doesNotMatch(view.text(), /Lantern Room|First Hall/)
    assert.equal(doc.querySelectorAll('.audit-filter-fields select')[2].options.length, 2, 'the people to filter by are kept')
    await act(async () => waiting.shift()())
    await view.settle()
    assert.match(view.text(), /Filtered Hall/)
  }, {}, 1440)
})

// --- Phase 8A.1: global search -------------------------------------------------------------------------------

const searchShell = async () => {
  const { AppNavigation } = await import(new URL('components/AppNavigation.tsx', root).href)
  const { Dialog, DialogContent, DialogTitle } = await import(new URL('components/ui/dialog.tsx', root).href)
  return {
    default: () => createElement(AppNavigation, { member: null },
      createElement('main', { id: 'main-content', tabIndex: -1 }, 'Page content'),
      globalThis.searchOtherDialog
        ? createElement(Dialog, { open: true }, createElement(DialogContent, null, createElement(DialogTitle, null, 'Edit show')))
        : null),
  }
}

const result = (name, href) => ({ id: href, name, context: 'Context', imageUrl: null, href })

const searchAnswer = (...names) => json({ groups: [{ type: 'shows', label: 'Shows', more: false, results: names.map((name, index) => result(name, `/shows/${name}-${index}`)) }] })

async function searchPage(t, handler, run) {
  const asked = []
  const routes = { '/api/search': (init, url) => { asked.push(url.searchParams.get('q')); return handler(url.searchParams.get('q'), asked.length) } }
  await mount(t, searchShell, routes, async (view) => {
    const doc = view.window.document
    const wait = (ms = 350) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
    const dialog = () => doc.querySelector('[role="dialog"]')
    const input = () => dialog().querySelector('input[type="search"]')
    const type = async (value, ms) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input(), value)
        input().dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
      await wait(ms)
    }
    const key = async (target, name, extra = {}) => {
      const event = new view.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })
      await act(async () => { target.dispatchEvent(event) })
      await view.settle()
      return event
    }
    const links = () => [...(dialog()?.querySelectorAll('a[data-search-result]') ?? [])]
    const text = () => dialog()?.textContent.replace(/\s+/g, ' ') ?? ''
    await run({ view, doc, wait, dialog, input, type, key, links, text, asked })
  })
}

test('Search: Ctrl+K and Command+K open it, typing is debounced, and results are grouped links', async (t) => {
  await searchPage(t, () => searchAnswer('Alpha', 'Beta'), async ({ view, doc, dialog, input, type, key, links, text, asked }) => {
    assert.ok(dialog() === null)
    assert.ok((await key(view.window, 'k', { ctrlKey: true })).defaultPrevented)
    assert.ok(doc.activeElement === input(), `the field has focus, not ${doc.activeElement?.outerHTML.slice(0, 200)}`)
    await type('a')
    assert.deepEqual(asked, [], 'one character asks nothing')
    assert.match(text(), /Type at least 2 characters/)
    await type('al', 50)
    await type('alp')
    assert.deepEqual(asked, ['alp'], 'only the settled query is sent')
    assert.deepEqual(links().map((link) => link.getAttribute('href')), ['/shows/Alpha-0', '/shows/Beta-1'])
    assert.equal(dialog().querySelector('h3').textContent, 'Shows')
    assert.match(dialog().querySelector('[role="status"]').textContent, /2 results/)

    await key(input(), 'ArrowDown')
    assert.ok(doc.activeElement === links()[0], 'first result')
    await key(links()[0], 'ArrowDown')
    assert.ok(doc.activeElement === links()[1], 'second result')
    await key(links()[1], 'ArrowUp')
    await key(links()[0], 'ArrowUp')
    assert.ok(doc.activeElement === input(), 'back in the field')

    await key(input(), 'Escape')
    assert.equal(input().value, '', 'the first Escape empties the field')
    await key(input(), 'Escape')
    assert.ok(dialog() === null, 'the second closes')
    await key(view.window, 'k', { metaKey: true })
    assert.ok(dialog())
    assert.equal(input().value, '', 'a new search starts empty')
  })
})

test('Search: a slow answer to an older query never replaces a newer one', async (t) => {
  let late
  const handler = (query) => query === 'old' ? new Promise((resolve) => { late = () => resolve(searchAnswer('Stale')) }) : searchAnswer('Fresh')
  await searchPage(t, handler, async ({ view, wait, type, key, links }) => {
    await key(view.window, 'k', { ctrlKey: true })
    await type('old')
    await type('newer')
    await act(async () => { late() })
    await wait()
    assert.deepEqual(links().map((link) => link.getAttribute('href')), ['/shows/Fresh-0'])
  })
})

test('Search: no matches and a failed request are stated, and Try again asks again', async (t) => {
  const handler = (query, count) => query === 'none' ? json({ groups: [] }) : count === 2 ? json({ error: 'Search failed' }, 500) : searchAnswer('Found')
  await searchPage(t, handler, async ({ view, wait, dialog, type, key, links, text, asked }) => {
    await key(view.window, 'k', { ctrlKey: true })
    await type('none')
    assert.match(text(), /No matches/)
    await type('broken')
    assert.match(text(), /Search didn’t work/)
    const retry = [...dialog().querySelectorAll('button')].find((button) => button.textContent === 'Try again')
    await act(async () => { retry.click() })
    await wait()
    assert.deepEqual(asked, ['none', 'broken', 'broken'])
    assert.equal(links().length, 1)
  })
})

test('Search: Enter follows the first result and arriving there closes the search; the global header button opens it', async (t) => {
  await searchPage(t, () => searchAnswer('Alpha'), async ({ view, doc, dialog, input, type, key, links }) => {
    const button = doc.querySelector('header[data-slot="app-navigation"] button[aria-label="Search everything"]')
    await act(async () => { button.click() })
    await view.settle()
    await type('alpha')
    let followed
    links()[0].addEventListener('click', (event) => { followed = links()[0].getAttribute('href'); event.preventDefault() })
    await key(input(), 'Enter')
    assert.equal(followed, '/shows/Alpha-0')
    await act(async () => { view.window.history.pushState(null, '', followed) })
    await view.settle()
    assert.ok(dialog() === null)
  })
})

test('Search: the shortcut stays out of the way while another dialog is open', async (t) => {
  globalThis.searchOtherDialog = true
  try {
    await searchPage(t, () => searchAnswer('Alpha'), async ({ view, doc, key }) => {
      const event = await key(view.window, 'k', { ctrlKey: true })
      assert.equal(event.defaultPrevented, false)
      assert.equal(doc.querySelectorAll('[role="dialog"]').length, 1)
    })
  } finally {
    delete globalThis.searchOtherDialog
  }
})

test('Search: the global header owns the entry point across shell pages without per-page duplication', () => {
  const source = (file) => readFileSync(new URL(file, root), 'utf8')
  assert.match(source('components/AppNavigation.tsx'), /<GlobalSearchButton responsiveLabel \/>/)
  for (const file of ['app/shows/ShowsPage.tsx', 'components/ReleasesFeed.tsx', 'components/ProfileShell.tsx', 'components/ui/page-title-bar.tsx', 'components/home/HomeDashboard.tsx']) {
    assert.doesNotMatch(source(file), /GlobalSearch/, file)
  }
})
