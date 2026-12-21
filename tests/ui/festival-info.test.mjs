// V2.2 WS-F (FT-0174, D-06): the Festival information section, rendered in the shared jsdom harness. Members read entries grouped by kind
// with plain-text details and an https link that opens elsewhere; the saved copy says when it was saved and, once old during the
// festival, that it may be out of date; an administrator gets visible Add, Edit and Remove buttons and the colour dialog, a member
// gets none. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const info = [
  { id: 'a1', kind: 'announcement', title: 'Gates open early', body: 'Doors at noon.', url: null, sort_order: 0, created_at: '2027-06-02T10:00:00Z' },
  { id: 'm1', kind: 'map', title: 'Grounds map', body: 'Both stages.', url: 'https://example.com/map', sort_order: 0, created_at: '2027-06-01T10:00:00Z' },
  { id: 'p1', kind: 'policy', title: 'Bags', body: 'Clear bags only.', url: 'javascript:alert(1)', sort_order: 0, created_at: '2027-06-01T10:00:00Z' },
]

async function mountInfo(t, props, routes, run) {
  const load = async () => {
    const { FestivalInfo } = await import(new URL('components/companion/FestivalInfo.tsx', root).href)
    return { default: () => createElement(FestivalInfo, { festivalId: 'f1', info, branding: null, admin: false, savedAt: null, stale: false, onChanged: () => {}, ...props }) }
  }
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    const click = async (el) => { await act(async () => el.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true }))); await view.settle() }
    const button = (text) => [...doc.querySelectorAll('button')].find((b) => b.textContent.replace(/\s+/g, ' ').trim().startsWith(text))
    await run({ view, doc, click, button })
  })
}
const text = (doc) => doc.body.textContent.replace(/\s+/g, ' ')

test('a member reads entries by kind; announcements are open, the others open on tap; only https links become links', async (t) => {
  await mountInfo(t, {}, {}, async ({ doc, click, button }) => {
    assert.match(text(doc), /Festival information/)
    assert.match(text(doc), /Announcements \(1\)/)
    assert.match(text(doc), /Gates open early/)
    assert.match(text(doc), /Maps \(1\)/)
    assert.doesNotMatch(text(doc), /Facilities/, 'a kind with nothing in it is not shown to a member')
    await click(button('Maps'))
    const map = [...doc.querySelectorAll('a')].find((a) => /Open the map/.test(a.textContent))
    assert.equal(map.getAttribute('href'), 'https://example.com/map')
    assert.match(map.getAttribute('rel'), /noopener/)
    await click(button('Policies'))
    assert.equal([...doc.querySelectorAll('a')].some((a) => /javascript:/.test(a.getAttribute('href') ?? '')), false, 'an address that is not https is never a link')
    assert.equal([...doc.querySelectorAll('button')].some((b) => /^(Add|Edit|Festival colour)/.test(b.textContent.trim())), false, 'a member has no editing controls')
  })
})

test('a saved copy says when it was saved, and once old during the festival, that it may be out of date', async (t) => {
  await mountInfo(t, { savedAt: new Date(Date.now() - 3_600_000).toISOString(), stale: false }, {}, async ({ doc }) => {
    assert.match(text(doc), /Saved .* It is the copy on this device/)
  })
  await mountInfo(t, { savedAt: new Date(Date.now() - 86_400_000).toISOString(), stale: true }, {}, async ({ doc }) => {
    assert.match(text(doc), /may be out of date/)
  })
})

test('an administrator adds an entry with visible buttons: the https rule is checked before sending, then the entry is posted', async (t) => {
  const posts = []
  await mountInfo(t, { admin: true }, { '/api/series/f1/festival/info': (init) => { posts.push(JSON.parse(init.body)); return json({ id: 'n1' }, 201) } }, async ({ doc, click, button, view }) => {
    assert.ok(button('Festival colour'), 'the colour button is visible')
    assert.match(text(doc), /Facilities \(0\)|Facilities/, 'an administrator sees every kind, so an empty one can be filled')
    await click(button('Add facility'))
    const dialog = doc.querySelector('[role="dialog"]')
    const fields = dialog.querySelectorAll('input')
    const set = async (el, value) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(el, value)
        el.dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
    }
    await set(fields[0], 'Water refills')
    await set(fields[1], 'http://example.com')
    await click([...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Save'))
    assert.match(dialog.textContent, /starts with https/)
    assert.equal(posts.length, 0, 'nothing is sent for a link that is not https')
    await set(fields[1], 'https://example.com/water')
    await click([...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Save'))
    assert.deepEqual(posts, [{ kind: 'facility', title: 'Water refills', body: null, url: 'https://example.com/water' }])
  })
})
