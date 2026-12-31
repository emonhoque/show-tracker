// Announcing a show on Discord (MIG-184): the box in Add show and the window in the show menu. Real components, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { adminProfile, root, json, memberProfile, mount } from '../helpers/ui/route-harness.mjs'

const ID = '10000000-0000-4000-8000-000000000001'
const press = (view, element) => act(async () => { element.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }).then(() => view.settle())
const button = (view, text) => [...view.window.document.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === text)
const dialog = (view) => view.window.document.querySelector('[role="dialog"]')
const box = (view) => [...view.window.document.querySelectorAll('label')].find((label) => label.textContent === 'Announce this show on Discord')

const addShow = async () => {
  const { AddShowDialog } = await import(new URL('components/show-editor/AddShowDialog.tsx', root).href)
  return { default: () => createElement(AddShowDialog, { open: true, onOpenChange() {}, onShowAdded() {} }) }
}
const routes = (profile) => ({ '/api/profile': json(profile), '/api/series': () => json({ series: [] }), '/api/admin/show-announcements': () => json({ available: true }) })

test('Add show offers the box to an administrator only, and it starts unticked', async (t) => {
  await mount(t, addShow, routes(memberProfile), async (view) => {
    await view.settle()
    assert.equal(box(view), undefined)
    assert.ok(!view.requests.includes('/api/admin/show-announcements'), 'a member’s page does not even ask')
  })
  await mount(t, addShow, routes(adminProfile), async (view) => {
    await view.settle()
    assert.equal(box(view).querySelector('input').checked, false)
  })
})

test('Announce on Discord: what was posted is named to be sent again, and nothing can be sent while one waits', async (t) => {
  const sent = []
  let job = { id: '20000000-0000-4000-8000-000000000001', status: 'sent', sent_at: '2026-12-17T17:00:00Z' }
  const load = async () => {
    const { AnnounceShowDialog } = await import(new URL('components/AnnounceShowDialog.tsx', root).href)
    return { default: () => createElement(AnnounceShowDialog, { show: { id: ID, title: 'Aurora Vale' }, onClose() {} }) }
  }
  const announcement = (init) => {
    if (init?.method !== 'POST') return json({ available: true, online: true, channel: true, upcoming: true, job })
    sent.push(JSON.parse(init.body))
    job = { ...job, status: 'pending', sent_at: null }
    // Somebody else was quicker: the window reads the state again.
    return json({ result: 'waiting', job })
  }
  await mount(t, load, { [`/api/shows/${ID}/announcement`]: announcement }, async (view) => {
    await view.settle()
    assert.match(dialog(view).textContent, /Announced on .*Announce it again\?/)
    await press(view, button(view, 'Announce again'))
    assert.deepEqual(sent, [{ again_of: '20000000-0000-4000-8000-000000000001' }])
    await view.until(() => /Waiting to be posted/.test(dialog(view).textContent))
    assert.equal(button(view, 'Announce again'), undefined)
    assert.ok(button(view, 'Close'))
  })
})
