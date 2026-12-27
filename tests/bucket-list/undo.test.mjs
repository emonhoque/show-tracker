// Undo after removing an artist from the bucket list (DR-472): the same entry comes back, with the day it was listed and its alert. The
// database function is checked in tests/db/features/member-choices-database.mjs. Shared jsdom harness; synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

test('a removal offers Undo, and Undo puts the entry back as it was', async (t) => {
  const entry = { artist_id: '0e000000-0000-4000-8000-000000000a01', artist_name: 'Fixture Band', image_url: null, created_at: '2026-01-05T12:00:00+00:00', alerts: true, completed_at: null, completed_show: null, upcoming: [], upcoming_total: 0, times_before: 0 }
  let entries = [entry]
  const sent = []
  const toasts = globalThis.routeStatesToasts = []
  // Loaded once the window exists: Radix looks for it on import, and its dialogs stay shut without it.
  await mount(t, async () => (await import(new URL('components/bucket-list/BucketList.tsx', root).href)).BucketList, {
    '/api/bucket-list': (init) => {
      if (init?.method === 'POST') { sent.push(JSON.parse(init.body)); entries = [entry]; return json({ message: 'Added' }) }
      return json({ entries, earlier: [], goals: [], max: 200 })
    },
    [`/api/bucket-list/${entry.artist_id}`]: (init) => { sent.push(init.method); entries = []; return json({ message: 'Removed' }) },
  }, async (view) => {
    const doc = view.window.document
    const named = (match) => [...doc.querySelectorAll('button')].find((button) => match.test(button.getAttribute('aria-label') ?? button.textContent))
    const press = async (match) => { await act(async () => { named(match).click() }); await view.settle() }
    await press(/^Options for Fixture Band/)
    await press(/^Remove from bucket list/)
    assert.deepEqual(sent, ['DELETE'])
    assert.equal(named(/^Options for Fixture Band/), undefined)
    assert.equal(toasts.at(-1).action.label, 'Undo')
    await act(async () => { toasts.at(-1).action.onPress() }); await view.settle()
    assert.deepEqual(sent.at(-1), { artist_id: entry.artist_id, alerts: true, listed_at: entry.created_at })
    assert.ok(named(/^Options for Fixture Band/))
    assert.equal(toasts.at(-1).title, 'Fixture Band is back on your list')
  })
})

test('the button in a message acts once and closes it', async (t) => {
  let pressed = 0
  await mount(t, async () => {
    const { ToastProvider, useToast } = await import(new URL('components/ui/toast.tsx', root).href)
    const Offer = () => { const { showToast } = useToast(); return createElement('button', { type: 'button', onClick: () => showToast({ title: 'Removed', type: 'success', action: { label: 'Undo', onPress: () => { pressed++ } } }) }, 'Offer') }
    const Page = () => createElement(ToastProvider, null, createElement(Offer))
    return Page
  }, {}, async (view) => {
    await view.click('Offer')
    const undo = [...view.window.document.querySelectorAll('button')].find((button) => button.textContent === 'Undo')
    await act(async () => { undo.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)) })
    assert.equal(pressed, 1)
    assert.ok(![...view.window.document.querySelectorAll('button')].some((button) => button.textContent === 'Undo'))
  })
})
