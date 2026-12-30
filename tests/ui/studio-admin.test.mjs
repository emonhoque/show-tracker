// Administration, Studio: its two switches. After each saved change the layout is read again, so Studio enters or leaves the navigation at once; a refused
// change reads nothing again. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { json, mount, root } from '../helpers/ui/route-harness.mjs'

test('turning Studio or its preview on or off reads the navigation again, and a refused change does not', async (t) => {
  globalThis.routeStatesRefreshed = 0
  const sent = []
  let refuse = false
  const answer = (init) => {
    if (!init?.method || init.method === 'GET') return json({ enabled: false, preview: false })
    sent.push(JSON.parse(init.body))
    return refuse ? json({ error: 'Only administrators can change this.' }, 403) : json(JSON.parse(init.body))
  }
  const load = async () => { const { StudioAdmin } = await import(new URL('components/admin/StudioAdmin.tsx', root).href); return { default: () => createElement(StudioAdmin) } }
  await mount(t, load, { '/api/admin/studio': answer }, async (view) => {
    await view.settle()
    const press = async (which) => {
      const toggle = [...view.container.querySelectorAll('[role="switch"]')].find((one) => one.getAttribute('aria-labelledby') === `studio-${which}`)
      await act(async () => { toggle.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
      return toggle.getAttribute('aria-checked')
    }
    assert.deepEqual([await press('preview'), globalThis.routeStatesRefreshed], ['true', 1])
    assert.doesNotMatch(view.text(), /reload|page load/i)
    assert.deepEqual([await press('preview'), globalThis.routeStatesRefreshed], ['false', 2])
    assert.deepEqual([await press('enabled'), globalThis.routeStatesRefreshed], ['true', 3])
    refuse = true
    assert.deepEqual([await press('enabled'), globalThis.routeStatesRefreshed], ['true', 3])
    assert.deepEqual(sent, [{ preview: true }, { preview: false }, { enabled: true }, { enabled: false }])
  })
})
