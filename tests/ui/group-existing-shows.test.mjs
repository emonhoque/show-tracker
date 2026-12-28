// Adding existing shows to a group (FT-0162): the filters, a choice that outlives a search, and the question before a show leaves another
// group. Rendered with the shared jsdom harness: the real dialogs, a stubbed route that refuses an unconfirmed move as the real one does.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, adminPage, adminProfile } from '../helpers/ui/route-harness.mjs'

const GROUP = '30000000-0000-4000-8000-000000000001'
const show = (id, title, group = null) => ({ id, title, date_time: '2027-06-13T00:00:00.000Z', venue: 'Hall', city: 'Boston', venue_place: null, zone: null, group })
const FEST = { id: 'fest', name: 'Old Festival', type: 'festival' }
const LOOSE = [show('s1', 'Loose One'), show('s2', 'Loose Two')]
const TAKEN = [show('s3', 'Day Two', FEST)]

/** The candidates and add routes over a small store. */
const server = () => {
  const store = { asked: [], sent: [], moving: () => TAKEN.map(({ id, title, group }) => ({ id, title, group })) }
  store.routes = {
    [`/api/series/${GROUP}/shows`]: (init) => {
      const body = JSON.parse(init.body)
      store.sent.push(body)
      const unasked = store.moving().filter((one) => body.show_ids.includes(one.id) && !(body.moves ?? []).some((move) => move.show_id === one.id && move.from === one.group.id))
      if (unasked.length) return json({ error: 'Some of those shows are in another group', moving: unasked, to: { id: GROUP, name: 'Winter Tour', type: 'tour' }, notes: unasked.some((one) => one.group.type === 'festival') ? ['Whole-festival expenses stay with “Old Festival”.'] : [] }, 409)
      return json({ added: body.show_ids.length })
    },
  }
  return store
}

async function dialog(t, store, run) {
  const loadHost = async () => {
    const { SeriesAddShowsDialog } = await import(new URL('components/SeriesAddShowsDialog.tsx', root).href)
    const { useState } = await import('react')
    const Host = () => {
      const [open, setOpen] = useState(true)
      return createElement(SeriesAddShowsDialog, { open, onOpenChange: setOpen, seriesId: GROUP, seriesName: 'Winter Tour', onAdded: (count) => { store.added = count }, onCreateShow: () => { store.creating = true } })
    }
    return { default: Host }
  }
  await mount(t, loadHost, store.routes, async (view) => {
    const doc = view.window.document
    const front = () => [...doc.querySelectorAll('[role="dialog"]')].at(-1)
    const button = (text) => [...front().querySelectorAll('button')].find((one) => one.textContent.replace(/\s+/g, ' ').trim() === text)
    const press = async (node) => { await act(async () => { node.click() }); await view.settle() }
    const type = async (text) => {
      const field = front().querySelector('input[type="search"]')
      await act(async () => { Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(field, text); field.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
      await view.settle()
    }
    const listed = () => [...front().querySelectorAll('li')].map((row) => [row.querySelector('input').checked, /(Loose One|Loose Two|Day Two)/.exec(row.textContent)[1]])
    const box = (title) => [...front().querySelectorAll('li')].find((row) => row.textContent.includes(title)).querySelector('input')
    const scope = (value) => [...front().querySelectorAll('input[type="radio"]')].find((radio) => radio.value === value)
    await run({ view, doc, front, button, press, type, listed, box, scope })
  })
}

/** Answers the candidates read from its address, which the harness matches without its query. */
const candidates = (store, answer) => { store.routes[`/api/series/${GROUP}/candidates`] = (_init, url) => { const search = new URL(url, 'http://x').searchParams; store.asked.push(Object.fromEntries(search)); return json(answer(search)) } }

test('a chosen show stays listed through a search and a filter, and moving one asks first, naming it, its group and what stays', async (t) => {
  const store = server()
  candidates(store, (search) => ({ shows: search.get('q') === 'nothing' ? [] : search.get('in') === 'other' ? TAKEN : LOOSE, more: false }))
  await dialog(t, store, async ({ front, button, press, type, listed, box, scope }) => {
    assert.deepEqual(listed(), [[false, 'Loose One'], [false, 'Loose Two']])
    await press(box('Loose One'))
    await type('nothing')
    assert.deepEqual(listed(), [[true, 'Loose One']])
    assert.match(front().textContent, /No shows without a group match/)
    await type('')
    await press(scope('other'))
    assert.deepEqual(listed(), [[true, 'Loose One'], [false, 'Day Two']])
    assert.match(front().textContent, /In Old Festival/)
    await press(box('Day Two'))
    await press(button('Add 2 shows'))
    assert.match(front().textContent, /Move this show to “Winter Tour”\?/)
    assert.match(front().textContent, /Attendance, tickets, expenses, reviews, Journal cards and everything else on the show stay as they are\. Earned badges stay, with their dates\./)
    assert.match(front().textContent, /Whole-festival expenses stay with “Old Festival”/)
    assert.match(front().textContent, /Day TwoFrom Old Festival/)
    assert.equal(store.added, undefined)
    await press(button('Cancel'))
    assert.deepEqual(listed().map(([checked]) => checked), [true, true], 'cancelling keeps the choice and changes nothing')
    await press(button('Add 2 shows'))
    await press(button('Move 1 and add 1'))
    assert.equal(store.added, 2)
    assert.deepEqual(store.sent.map((body) => body.moves), [undefined, undefined, [{ show_id: 's3', from: 'fest' }]])
  })
  assert.deepEqual(store.asked[0], { q: '', in: 'none', when: 'all' })
})

test('a show grouped by somebody else meanwhile is asked about, and again when it moved once more', async (t) => {
  const store = server()
  candidates(store, () => ({ shows: LOOSE, more: true }))
  let group = { id: 'g8', name: 'First', type: 'tour' }
  store.moving = () => [{ id: 's1', title: 'Loose One', group }]
  await dialog(t, store, async ({ front, button, press, box }) => {
    assert.match(front().textContent, /Only the first 2 are listed/)
    await press(box('Loose One'))
    await press(button('Add 1 show'))
    assert.match(front().textContent, /From First/)
    assert.doesNotMatch(front().textContent, /whole-festival/i)
    group = { id: 'g9', name: 'Second', type: 'tour' }
    await press(button('Move show'))
    assert.match(front().textContent, /From Second/)
    await press(button('Move show'))
    assert.equal(store.added, 1)
  })
})

test('when nothing matches, a new show can be made instead', async (t) => {
  const store = server()
  candidates(store, () => ({ shows: [], more: false }))
  await dialog(t, store, async ({ front, button, press }) => {
    assert.match(front().textContent, /Every show already belongs to a group/)
    await press(button('New show'))
    assert.equal(store.creating, true)
  })
})

test('Group Management offers existing shows on every group, and the list is read again after', async (t) => {
  const store = server()
  candidates(store, () => ({ shows: LOOSE, more: false }))
  const routes = { ...store.routes, '/api/profile': json(adminProfile), '/api/series/directory': () => json({ groups: [{ id: GROUP, slug: null, name: 'Winter Tour', type: 'tour', description: null, artwork_url: null, show_count: store.sent.length ? 1 : 0, cities: [], places: [], first_date: null, last_date: null }] }) }
  await mount(t, adminPage('components/groups/GroupManagement.tsx'), routes, async (view) => {
    const doc = view.window.document
    const press = async (node) => { await act(async () => { node.click() }); await view.settle() }
    await press(doc.querySelector('button[aria-label="Add shows to Winter Tour"]'))
    await press(doc.querySelector('[role="dialog"] li input'))
    await press([...doc.querySelectorAll('[role="dialog"] button')].find((one) => one.textContent.trim() === 'Add 1 show'))
    assert.deepEqual(store.sent, [{ show_ids: ['s1'] }])
    assert.ok(!doc.querySelector('[role="dialog"]'))
    assert.match(view.text(), /1 show · No shows yet/)
  }, {}, 1440)
})

test('Show Management asks before a selected show leaves its group; cancelling changes nothing', async (t) => {
  const store = server()
  const row = (n, group = null) => ({
    id: `s${n}`, slug: null, title: `Fixture show ${n}`, date_time: '2027-03-01T01:00:00Z', time_local: null, venue: 'Lantern Room', city: 'Boston', venue_id: null, venue_identity: null, poster_url: null, group, lineup: [], lineup_count: 0, headliner_count: 0,
  })
  const routes = {
    ...store.routes, '/api/profile': json(adminProfile), '/api/series/directory': json({ groups: [{ id: GROUP, name: 'Winter Tour', show_count: 2 }] }),
    '/api/shows/directory': json({ shows: [row(1), row(3, FEST)], total: 2, total_all: 2, years: ['2027'], offset: 0, limit: 25 }),
  }
  await mount(t, adminPage('components/admin/ShowManagementDirectory.tsx'), routes, async (view) => {
    const doc = view.window.document
    const press = async (node) => { await act(async () => { node.click() }); await view.settle() }
    const button = (text) => [...([...doc.querySelectorAll('[role="dialog"]')].at(-1) ?? doc).querySelectorAll('button')].find((one) => one.textContent.trim() === text)
    for (const box of view.container.querySelectorAll('input[type="checkbox"]')) if (/Fixture show/.test(box.closest('label')?.textContent ?? '')) await press(box)
    await press(button('Add to group'))
    const select = doc.querySelector('[role="dialog"] select')
    await act(async () => { Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(select, GROUP); select.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    await press(button('Add to group'))
    assert.match([...doc.querySelectorAll('[role="dialog"]')].at(-1).textContent, /Day TwoFrom Old Festival/)
    await press(button('Cancel'))
    assert.equal(select.value, GROUP, 'back at the choice of group')
    await press(button('Add to group'))
    await press(button('Move 1 and add 1'))
    assert.deepEqual(store.sent.at(-1), { show_ids: ['s1', 's3'], moves: [{ show_id: 's3', from: 'fest' }] })
    assert.ok(!doc.querySelector('[role="dialog"]'))
  }, {}, 1440)
})
