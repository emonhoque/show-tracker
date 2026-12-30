// The member who added a show deletes it within the first hour: when the control is offered, what the dialog says, what the server's answer
// does to the page, and that an administrator keeps their own wording (FT-0058). The server decides every case again on the click.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'
import { offersSelfDelete, SELF_DELETE_MESSAGES } from '../../lib/show-self-delete.ts'

const ID = '10000000-0000-4000-8000-0000000005f1'
const soon = () => new Date(Date.now() + 30 * 60e3).toISOString()
const base = { id: ID, title: 'Fresh Show', date_time: '2099-06-10T00:00:00Z', time_local: '20:00', city: 'City', venue: 'Hall' }

test('the creator\'s control is offered only while the server-reported window is open', () => {
  assert.equal(offersSelfDelete({}), false, 'a show the member did not add carries no window')
  assert.equal(offersSelfDelete({ selfDelete: { until: soon(), blocked: false } }), true)
  assert.equal(offersSelfDelete({ selfDelete: { until: soon(), blocked: true } }), true, 'blocked still opens the explanation')
  assert.equal(offersSelfDelete({ selfDelete: { until: new Date(Date.now() - 1000).toISOString(), blocked: false } }), false)
  assert.equal(offersSelfDelete({ selfDelete: { until: 'not a date', blocked: false } }), false)
  assert.equal(offersSelfDelete({ selfDelete: { until: '2026-01-01T01:00:00Z', blocked: false } }, Date.parse('2026-01-01T01:00:00Z')), true, 'exactly at the end is still inside')
})

test('the refusals never say what another member added or who they are', () => {
  for (const message of Object.values(SELF_DELETE_MESSAGES)) assert.doesNotMatch(message, /expense|ticket|RSVP|attendance|spent|paid/i)
})

async function host(t, show, options, routes, run) {
  const load = async () => {
    const { useShowManagement } = await import(new URL('components/ShowManagement.tsx', root).href)
    const { ShowActionsMenu } = await import(new URL('components/ShowActions.tsx', root).href)
    const Host = () => {
      const management = useShowManagement({ onChanged() { globalThis.selfDeleteChanged = (globalThis.selfDeleteChanged ?? 0) + 1 }, ...options })
      return createElement('div', null,
        createElement(ShowActionsMenu, { show, isPast: false, mayRecycle: options.mayRecycle ?? false, onCopyInfo() {}, onCopyLink() {}, onDelete: () => management.requestDelete(show) }),
        management.dialogs)
    }
    return { default: Host }
  }
  globalThis.selfDeleteChanged = 0
  globalThis.routeStatesToasts = []
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    const menuItems = () => [...doc.querySelectorAll('[role="menu"] [role="menuitem"]')].map((node) => node.textContent.trim())
    const openMenu = async () => {
      const trigger = view.container.querySelector('button[aria-label^="More options"]')
      await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
      await view.settle()
    }
    const dialog = () => doc.querySelector('[role="dialog"]')
    const press = async (label) => {
      const button = [...doc.querySelectorAll('button, [role="menuitem"]')].find((node) => node.textContent.trim() === label)
      assert.ok(button, `no "${label}" in ${doc.body.textContent.replace(/\s+/g, ' ').slice(0, 300)}`)
      await act(async () => {
        button.dispatchEvent(new view.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
        button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      await view.settle()
    }
    await run({ view, menuItems, openMenu, dialog, press })
  })
}

const deletions = []
const answer = (status, body) => (init) => { if (init?.method === 'DELETE') deletions.push(init.method); return json(body, status) }

test('a member who did not add the show is offered no Delete, and neither is the creator once the window has closed', async (t) => {
  for (const show of [base, { ...base, selfDelete: { until: new Date(Date.now() - 60e3).toISOString(), blocked: false } }]) {
    await host(t, show, {}, {}, async ({ menuItems, openMenu }) => {
      await openMenu()
      assert.ok(!menuItems().includes('Delete show'), menuItems().join(', '))
    })
  }
})

test('the creator confirms in a dialog that explains the rule, the call carries nothing but the show, and the page reloads', async (t) => {
  deletions.length = 0
  await host(t, { ...base, selfDelete: { until: soon(), blocked: false } }, {}, { [`/api/shows/${ID}`]: answer(200, { message: 'Show moved to the recycling bin', by: 'creator' }) }, async ({ view, menuItems, openMenu, dialog, press }) => {
    await openMenu()
    assert.ok(menuItems().includes('Delete show'))
    await press('Delete show')
    assert.match(dialog().textContent, /Delete this show\?/)
    assert.match(dialog().textContent, /60 minutes/)
    assert.match(dialog().textContent, /only an administrator can restore it/)
    assert.equal(deletions.length, 0, 'nothing is sent until the member confirms')
    const cancel = [...dialog().querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')
    assert.equal(view.window.document.activeElement, cancel, 'Cancel has focus, so a stray Enter deletes nothing')
    await press('Delete show')
    assert.equal(deletions.length, 1)
    assert.equal(dialog(), null)
    assert.equal(globalThis.selfDeleteChanged, 1)
    assert.match(globalThis.routeStatesToasts.at(-1).title, /Show deleted/)
  })
})

test('a refusal because the page is out of date closes the dialog, says why, and reads the page again', async (t) => {
  for (const [reason, pattern] of [['others_have_data', /Other members have added/], ['too_old', /60 minutes/]]) {
    deletions.length = 0
    await host(t, { ...base, selfDelete: { until: soon(), blocked: false } }, {}, { [`/api/shows/${ID}`]: answer(403, { error: SELF_DELETE_MESSAGES[reason], reason }) }, async ({ openMenu, dialog, press }) => {
      await openMenu()
      await press('Delete show')
      await press('Delete show')
      assert.equal(dialog(), null)
      assert.match(globalThis.routeStatesToasts.at(-1).description, pattern)
      assert.equal(globalThis.routeStatesToasts.at(-1).type, 'error')
      assert.equal(globalThis.selfDeleteChanged, 1, 'the page reads the show again so the control goes away')
    })
  }
})

test('when another member has already added something, the creator gets an explanation and no way to delete', async (t) => {
  deletions.length = 0
  await host(t, { ...base, selfDelete: { until: soon(), blocked: true } }, {}, { [`/api/shows/${ID}`]: answer(200, {}) }, async ({ openMenu, dialog, press }) => {
    await openMenu()
    await press('Delete show')
    assert.match(dialog().textContent, /can no longer be deleted by you/)
    assert.match(dialog().textContent, /Other members have added their own information/)
    assert.doesNotMatch(dialog().textContent, /expense|ticket|RSVP/i)
    const labels = [...dialog().querySelectorAll('button')].map((b) => b.textContent.trim())
    assert.ok(labels.includes('Close') && !labels.some((l) => /Delete show/.test(l)), labels.join(', '))
    await press('Close')
    assert.equal(deletions.length, 0)
  })
})

test('an administrator keeps the existing wording and path, even for a show they added', async (t) => {
  deletions.length = 0
  await host(t, { ...base, selfDelete: { until: soon(), blocked: false } }, { mayRecycle: true }, { [`/api/shows/${ID}`]: answer(200, { message: 'Show moved to the recycling bin' }) }, async ({ openMenu, dialog, press }) => {
    await openMenu()
    await press('Move to recycling bin')
    assert.match(dialog().textContent, /Move show to the recycling bin\?/)
    assert.match(dialog().textContent, /you can restore it from the recycling bin/)
    await press('Move to recycling bin')
    assert.equal(deletions.length, 1)
    assert.match(globalThis.routeStatesToasts.at(-1).title, /Moved to the recycling bin/)
  })
})

test('pressing confirm twice sends one request', async (t) => {
  deletions.length = 0
  let release
  const slow = (init) => { if (init?.method === 'DELETE') deletions.push('DELETE'); return new Promise((resolve) => { release = () => resolve(json({ message: 'ok' })) }) }
  await host(t, { ...base, selfDelete: { until: soon(), blocked: false } }, {}, { [`/api/shows/${ID}`]: slow }, async ({ view, openMenu, dialog, press }) => {
    await openMenu()
    await press('Delete show')
    const confirm = [...dialog().querySelectorAll('button')].find((b) => /Delete show|Deleting/.test(b.textContent))
    await act(async () => { confirm.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })); confirm.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    assert.equal(deletions.length, 1)
    await act(async () => { release() })
    await view.settle()
  })
})
