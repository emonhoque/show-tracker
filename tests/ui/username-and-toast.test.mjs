// Two shared parts that used to leave the member stuck: a username check that failed kept Save locked, and an error message left after
// four seconds even while the member was on it. Rendered in the shared jsdom harness with a stubbed fetch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const wait = (ms) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

test('a username check that fails says so and leaves saving to the server', async (t) => {
  const statuses = []
  const load = async () => {
    const { UsernameField } = await import(new URL('components/UsernameField.tsx', root).href)
    const record = (status) => statuses.push(status)
    const Host = () => {
      const [value, setValue] = useState('sample_member')
      return createElement(UsernameField, { value, onChange: setValue, required: true, onAvailability: record })
    }
    return { default: Host }
  }
  await mount(t, load, { '/api/profile/username': json({ error: 'No' }, 500) }, async (view) => {
    assert.equal(statuses.at(-1), 'checking')
    await wait(500)
    assert.equal(statuses.at(-1), 'unknown', 'not checking for ever')
    assert.match(view.container.textContent, /Could not check that username/)
    assert.equal(view.container.querySelector('input').required, true)
  })
})

test('a message stays while the pointer is on it, and leaves after', async (t) => {
  const load = async () => {
    const { ToastProvider, useToast } = await import(new URL('components/ui/toast.tsx', root).href)
    const Say = () => { const { showToast } = useToast(); return createElement('button', { type: 'button', onClick: () => showToast({ title: 'Saved', duration: 500 }) }, 'Say') }
    return { default: () => createElement(ToastProvider, null, createElement(Say)) }
  }
  await mount(t, load, {}, async (view) => {
    const shown = () => view.window.document.querySelector('[data-slot="toast"]')
    const pointer = (type) => act(async () => { shown().dispatchEvent(new view.window.MouseEvent(type, { bubbles: true })) })
    await view.click('Say')
    await pointer('pointerover')
    await wait(700)
    assert.ok(shown(), 'held')
    await pointer('pointerout')
    await wait(700)
    assert.equal(shown(), null)
  })
})
