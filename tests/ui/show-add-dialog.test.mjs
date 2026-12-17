// Add Show dialog behaviour: required fields, the create call and what a failed save keeps.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real component, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

/** A date a month ahead: the form refuses dates more than two years away. */
const soon = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10)

async function mountAdd(t, { creates, failSave = false, extraRoutes = {} }, run) {
  // Imported inside the mount: Radix reads the document when it loads, so the jsdom globals must exist first.
  const load = async () => {
    const { AddShowModal } = await import(new URL('components/AddShowModal.tsx', root).href)
    const { useState } = await import('react')
    const Host = () => {
      const [open, setOpen] = useState(false)
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Open add show'),
        createElement(AddShowModal, { open, onOpenChange: setOpen, onShowAdded() {} }))
    }
    return { default: Host }
  }
  await mount(t, load, {
    '/api/shows': (init) => {
      if (init?.method !== 'POST') return json({ shows: [] })
      creates.push(JSON.parse(init.body))
      return failSave ? json({ error: 'Could not create show' }, 500) : json({ id: 'new-show' }, 201)
    },
    '/api/series': () => json({ series: [] }),
    ...extraRoutes,
  }, async (view) => {
    const { window } = view
    const doc = window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const press = (element) => send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const dialog = () => doc.querySelector('[role="dialog"]')
    const button = (text) => [...doc.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === text || candidate.getAttribute('aria-label') === text)
    const field = (label) => {
      const node = [...dialog().querySelectorAll('label')].find((candidate) => candidate.textContent.replace('*', '').trim() === label)
      assert.ok(node, `no "${label}" field`)
      return doc.getElementById(node.htmlFor)
    }
    const type = async (label, value) => {
      const input = field(label)
      const prototype = Object.getPrototypeOf(input)
      await act(async () => {
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value)
        input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      })
    }
    const submit = () => send(dialog().querySelector('form'), new window.Event('submit', { bubbles: true, cancelable: true }))
    const alertText = () => dialog().querySelector('[data-slot="dialog-footer"] [role="alert"]')?.textContent ?? ''
    await press(button('Open add show'))
    await run({ view, send, press, dialog, button, field, type, submit, alertText, doc })
    // Close what the test left open so Radix's focus-return timer is spent before the jsdom globals go.
    if (dialog()) await press(button('Cancel'))
    await view.settle()
  })
}

test('Add Show opens empty with Boston as the city, and Cancel closes it', async (t) => {
  await mountAdd(t, { creates: [] }, async ({ dialog, press, button, field }) => {
    assert.equal(field('Title').value, '')
    assert.equal(field('City').value, 'Boston')
    assert.equal(field('Date').value, '')
    assert.equal(field('Time').value, '')
    assert.ok(button('Add show'))
    await press(button('Cancel'))
    assert.ok(!dialog())
  })
})

test('Add Show names the first missing field, focuses it and sends nothing', async (t) => {
  const creates = []
  await mountAdd(t, { creates }, async ({ submit, alertText, type, field, doc }) => {
    await submit()
    assert.ok(alertText(), 'the missing title is explained')
    assert.equal(doc.activeElement, field('Title'))
    await type('Title', 'Artist: Tour')
    await submit()
    assert.equal(doc.activeElement, field('Venue'), 'the next missing field takes focus')
    assert.equal(creates.length, 0)
  })
})

test('Add Show creates the show from the typed fields, and keeps the form with its error when the save fails', async (t) => {
  const creates = []
  await mountAdd(t, { creates, failSave: true }, async ({ submit, alertText, type, field, dialog }) => {
    await type('Title', 'Artist: Tour')
    await type('Date', soon)
    await type('Time', '20:00')
    await type('Venue', 'The Hall')
    await submit()
    assert.equal(creates.length, 1)
    assert.deepEqual(
      { ...creates[0], show_artists: undefined },
      {
        title: 'Artist: Tour', date_local: soon, time_local: '20:00', city: 'Boston', venue: 'The Hall', venue_id: null,
        ticket_url: '', ticket_provider: '', poster_url: '', notes: '', series_id: '', show_artists: undefined,
      },
    )
    assert.deepEqual(creates[0].show_artists, [])
    assert.match(alertText(), /Could not create show/)
    assert.ok(dialog(), 'a failed save keeps the dialog open')
    assert.equal(field('Title').value, 'Artist: Tour', 'and keeps what was typed')
  })
})

test('Add Show closes after a saved show', async (t) => {
  const creates = []
  await mountAdd(t, { creates }, async ({ submit, type, dialog }) => {
    await type('Title', 'Artist: Tour')
    await type('Date', soon)
    await type('Time', '20:00')
    await type('Venue', 'The Hall')
    await submit()
    assert.equal(creates.length, 1)
    assert.ok(!dialog())
  })
})
