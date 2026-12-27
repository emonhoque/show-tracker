// Add Show dialog behaviour: required fields, the create call, what a failed save keeps and the similar-show notice.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real component, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

/** A date a month ahead: the form refuses dates more than two years away. */
const soon = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10)

const HALL = { id: '40000000-0000-4000-8000-000000000009', name: 'The Hall', city: 'Boston', address: null, image_url: null, region: 'Massachusetts', country: 'US', time_zone: 'America/New_York', show_count: 2 }

async function mountAdd(t, { creates, failSave = false, extraRoutes = {} }, run) {
  // Imported inside the mount: Radix reads the document when it loads, so the jsdom globals must exist first.
  const load = async () => {
    const { AddShowDialog } = await import(new URL('components/show-editor/AddShowDialog.tsx', root).href)
    const { useState } = await import('react')
    const Host = () => {
      const [open, setOpen] = useState(false)
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Open add show'),
        createElement(AddShowDialog, { open, onOpenChange: setOpen, onShowAdded() {} }))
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
    '/api/shows/similar': () => json({ shows: [] }),
    '/api/venues': () => json({ venues: [HALL] }),
    ...extraRoutes,
  }, async (view) => {
    const { window } = view
    const doc = window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const press = (element) => send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const dialog = () => doc.querySelector('[role="dialog"]')
    const button = (text) => [...doc.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === text || candidate.getAttribute('aria-label') === text)
    const field = (label) => {
      const named = [...dialog().querySelectorAll('input[aria-label]')].find((candidate) => candidate.getAttribute('aria-label') === label)
      const node = [...dialog().querySelectorAll('label')].find((candidate) => candidate.textContent.replace('*', '').trim() === label)
      assert.ok(named ?? node, `no "${label}" field`)
      return named ?? doc.getElementById(node.htmlFor)
    }
    const type = async (label, value) => {
      const input = field(label)
      const prototype = Object.getPrototypeOf(input)
      await act(async () => {
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value)
        input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      })
    }
    /** Typed text alone is no venue: it is picked from the list. */
    const chooseHall = async () => {
      await act(async () => { field('Venue').focus() })
      await type('Venue', 'The Hall')
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)) })
      await press(dialog().querySelector('[role="option"]'))
    }
    const submit = () => send(dialog().querySelector('form'), new window.Event('submit', { bubbles: true, cancelable: true }))
    const alertText = () => dialog().querySelector('[data-slot="dialog-footer"] [role="alert"]')?.textContent ?? ''
    await press(button('Open add show'))
    await run({ view, send, press, dialog, button, field, type, chooseHall, submit, alertText, doc })
    // Close what the test left open so Radix's focus-return timer is spent before the jsdom globals go.
    if (dialog()) await press(button('Cancel'))
    await view.settle()
  })
}

test('Add Show opens empty, and Cancel closes it', async (t) => {
  await mountAdd(t, { creates: [] }, async ({ dialog, press, button, field }) => {
    for (const label of ['Show title', 'Date', 'Time', 'Venue', 'Ticket link']) assert.equal(field(label).value, '', label)
    assert.ok(button('Add show'))
    await press(button('Cancel'))
    assert.ok(!dialog())
  })
})

test('Add Show creates the show from the typed fields, and keeps the form with its error when the save fails', async (t) => {
  const creates = []
  await mountAdd(t, { creates, failSave: true }, async ({ submit, alertText, type, chooseHall, field, dialog }) => {
    await type('Show title', 'Artist: Tour')
    await type('Date', soon)
    await type('Time', '20:00')
    await chooseHall()
    await submit()
    assert.equal(creates.length, 1)
    assert.deepEqual(
      { ...creates[0], show_artists: undefined },
      {
        title: 'Artist: Tour', date_local: soon, time_local: '20:00', city: 'Boston', venue: 'The Hall', venue_id: HALL.id,
        ticket_url: '', ticket_provider: '', poster_url: '', notes: '', series_id: '', show_artists: undefined,
      },
    )
    assert.deepEqual(creates[0].show_artists, [])
    assert.match(alertText(), /Could not create show/)
    assert.ok(dialog(), 'a failed save keeps the dialog open')
    assert.equal(field('Show title').value, 'Artist: Tour', 'and keeps what was typed')
  })
})

test('Add Show closes after a saved show', async (t) => {
  const creates = []
  await mountAdd(t, { creates }, async ({ submit, type, chooseHall, dialog }) => {
    await type('Show title', 'Artist: Tour')
    await type('Date', soon)
    await type('Time', '20:00')
    await chooseHall()
    await submit()
    assert.equal(creates.length, 1)
    assert.ok(!dialog())
  })
})

test('Add Show warns about a similar show, announces it, links it, and still saves the new show', async (t) => {
  const creates = []
  const days = []
  const existing = {
    id: '10000000-0000-4000-8000-000000000001', slug: 'artist-tour', title: 'Artist: Tour', date_time: `${soon}T16:00:00Z`,
    time_local: '12:00', venue: 'The Hall', city: 'Boston', venue_id: null, show_artists: [{ artist: 'Headliner', artist_id: null }],
  }
  const extraRoutes = { '/api/shows/similar': (_init, url) => { days.push(url.searchParams.get('date')); return json({ shows: [existing] }) } }
  await mountAdd(t, { creates, extraRoutes }, async ({ view, submit, type, chooseHall, dialog }) => {
    const status = () => dialog().querySelector('[data-slot="similar-shows-status"][role="status"]').textContent
    assert.equal(status(), '', 'the status line exists before there is anything to say')
    await type('Date', soon)
    await view.settle()
    assert.deepEqual(days, [soon])
    assert.equal(status(), '', 'the date alone is not a match')
    await chooseHall()
    await view.settle()
    assert.match(status(), /A similar show is already in Show Tracker\. You can still add yours\./)
    const notice = dialog().querySelector('[data-slot="alert"]')
    assert.match(notice.textContent, /Possible match · Same date and same venue/)
    assert.match(notice.textContent, /The Hall, Boston/)
    assert.match(notice.textContent, /Headliner/)
    const link = notice.querySelector('a')
    assert.equal(link.getAttribute('href'), '/shows/artist-tour')
    assert.equal(link.getAttribute('target'), '_blank', 'opening it keeps the form')

    await type('Show title', 'Artist: Tour')
    await type('Time', '20:00')
    await submit()
    assert.equal(creates.length, 1, 'the notice never blocks the save')
    assert.ok(!dialog())
  })
})

test('Add Show shows no similar-show notice when that read fails, and saves as usual', async (t) => {
  const creates = []
  await mountAdd(t, { creates, extraRoutes: { '/api/shows/similar': () => json({ error: 'Could not load shows' }, 500) } }, async ({ view, submit, type, chooseHall, dialog }) => {
    await type('Show title', 'Artist: Tour')
    await type('Date', soon)
    await type('Time', '20:00')
    await chooseHall()
    await view.settle()
    assert.ok(!dialog().querySelector('[data-slot="alert"]'))
    await submit()
    assert.equal(creates.length, 1)
  })
})

test('Add Show drops the similar-show notice when the date moves to a day without a match, and reads each day once', async (t) => {
  const creates = []
  const days = []
  const other = new Date(Date.parse(`${soon}T12:00:00Z`) + 24 * 3600 * 1000).toISOString().slice(0, 10)
  const existing = {
    id: '10000000-0000-4000-8000-000000000002', slug: null, title: 'Same Night', date_time: `${soon}T16:00:00Z`,
    time_local: '12:00', venue: 'The Hall', city: 'Boston', venue_id: null, show_artists: [],
  }
  const extraRoutes = { '/api/shows/similar': (_init, url) => { const day = url.searchParams.get('date'); days.push(day); return json({ shows: day === soon ? [existing] : [] }) } }
  await mountAdd(t, { creates, extraRoutes }, async ({ view, type, dialog }) => {
    await type('Show title', 'Same Night')
    await type('Date', soon)
    await view.settle()
    assert.ok(dialog().querySelector('[data-slot="alert"]'))
    await type('Show title', 'Same Night too')
    await view.settle()
    assert.deepEqual(days, [soon], 'typing in another field does not read again')
    await type('Date', other)
    await view.settle()
    assert.deepEqual(days, [soon, other])
    assert.ok(!dialog().querySelector('[data-slot="alert"]'))
    assert.equal(dialog().querySelector('[data-slot="similar-shows-status"]').textContent, '')
  })
})

// ---- "Did you mean?" under the title (FT-0371): advice only ----------------------------------------------------------------

const headliner = { artist: 'Aurora Vale', position: 'Headliner', artist_id: '10000000-0000-4000-8000-0000000000aa', spotify_id: '', spotify_url: '' }
const wait = (ms) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const suggestion = (dialog) => dialog().querySelector('[data-slot="title-suggestion"]')

test('Add Show suggests a title once typing stops, and saves what was typed whether or not anybody answers', async (t) => {
  const creates = []
  await mountAdd(t, { creates }, async ({ submit, type, chooseHall, dialog, field }) => {
    const status = () => dialog().querySelector('[data-slot="title-suggestion-status"][role="status"]').textContent
    assert.equal(status(), '', 'the status line exists before there is anything to say')
    await type('Show title', 'Aurora Vale - Prism Tour')
    assert.equal(suggestion(dialog), null, 'not while typing')
    await wait(800)
    assert.match(suggestion(dialog).textContent, /Did you mean\s*Aurora Vale: Prism Tour/)
    assert.match(status(), /Did you mean Aurora Vale: Prism Tour\?/)
    assert.ok([...suggestion(dialog).querySelectorAll('button')].every((button) => button.type === 'button'), 'neither answer sends the form')
    assert.equal(field('Show title').value, 'Aurora Vale - Prism Tour', 'showing it changes nothing')
    await type('Date', soon); await type('Time', '20:00'); await chooseHall()
    await submit()
    assert.equal(creates.length, 1, 'an open suggestion does not hold up saving')
    assert.equal(creates[0].title, 'Aurora Vale - Prism Tour', 'exactly as typed')
  })
})

test('Add Show: only "Use this title" changes the title; "Keep mine" says nothing more about it; both return to the field', async (t) => {
  const creates = []
  await mountAdd(t, { creates }, async ({ submit, type, chooseHall, dialog, field, press, button, doc }) => {
    await type('Show title', 'Aurora Vale - Prism Tour'); await wait(800)
    await press(button('Keep mine'))
    assert.equal(suggestion(dialog), null)
    assert.equal(field('Show title').value, 'Aurora Vale - Prism Tour')
    assert.equal(doc.activeElement, field('Show title'))
    await chooseHall(); await wait(800)
    assert.equal(suggestion(dialog), null, 'it does not come back for that title')
    await type('Show title', 'Aurora Vale - Prism Tour 2027'); await wait(800)
    await press(button('Use this title'))
    assert.equal(field('Show title').value, 'Aurora Vale: Prism Tour 2027')
    assert.equal(doc.activeElement, field('Show title'))
    await wait(800)
    assert.equal(suggestion(dialog), null, 'a suggested title is correct')
    await type('Date', soon); await type('Time', '20:00')
    await submit()
    assert.equal(creates[0].title, 'Aurora Vale: Prism Tour 2027')
  })
})

test('Edit Show says nothing about the title the show has, however it is written; only about a new one, which is saved as typed', async (t) => {
  const patches = []
  const id = '10000000-0000-4000-8000-000000000009'
  const show = {
    id, slug: 'show', title: 'Aurora Vale - Prism Tour', date_time: `${soon}T16:00:00Z`, time_local: '12:00:00', venue: 'The Hall', city: 'Boston',
    venue_id: null, show_artists: [headliner], lineup_revision: 1, updated_at: '2026-01-01T00:00:00Z',
  }
  await mount(t, async () => {
    const { EditShowDialog } = await import(new URL('components/show-editor/EditShowDialog.tsx', root).href)
    return { default: () => createElement(EditShowDialog, { open: true, onOpenChange() {}, show, onShowUpdated() {} }) }
  }, {
    [`/api/shows/${id}`]: (init) => { patches.push(JSON.parse(init.body)); return json({ ...show }) },
    '/api/series': () => json({ series: [] }),
    '/api/shows/similar': () => json({ shows: [] }),
  }, async (view) => {
    const { window } = view, dialog = () => window.document.querySelector('[role="dialog"]')
    const title = () => window.document.getElementById([...dialog().querySelectorAll('label')].find((label) => label.textContent.replace('*', '').trim() === 'Show title').htmlFor)
    const type = (value) => act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(title(), value)
      title().dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await wait(800)
    assert.equal(title().value, show.title)
    assert.equal(suggestion(dialog), null)
    await type('Prism Tour'); await wait(800)
    assert.match(suggestion(dialog).textContent, /Aurora Vale: Prism Tour/, 'the lineup says whose tour it is')
    await act(async () => { dialog().querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
    await view.settle()
    assert.equal(patches.length, 1)
    assert.equal(patches[0].title, 'Prism Tour')
    assert.ok(!('artist_name' in (patches[0].show_artists?.[0] ?? {})))
  })
})
