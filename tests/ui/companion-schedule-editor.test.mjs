// The schedule editor on a festival day (FT-0330, V2.1.3): it opens by stage when the day names stages, shows one stage's sets at a
// time, adds a set to the chosen stage without a Stage field, and saves a stage-less-looking list with the right stages.
// Rendered with the shared jsdom harness: the real dialog, a stubbed save call, a synthetic timetable.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const SHOW_START = '2027-06-13T00:00:00.000Z' // 8:00 PM New York on 2027-06-12
const item = (id, label, stage, startsAt, endsAt, kind = 'set') => ({
  id, show_id: 'f1', kind, label, entry_id: null, artist_id: null, stage, starts_at: startsAt, ends_at: endsAt, source: 'member', updated_by: null, updated_at: '2027-06-01T00:00:00.000Z',
})
const items = [
  item('i1', 'Gates open', null, '2027-06-12T22:00:00.000Z', null, 'doors'),
  item('i2', 'Opener', 'Harbor Stage', '2027-06-12T23:00:00.000Z', '2027-06-13T00:00:00.000Z'),
  item('i3', 'Headliner', 'Harbor Stage', '2027-06-13T01:00:00.000Z', '2027-06-13T02:30:00.000Z'),
  item('i4', 'Tent Act', 'Pier Tent', '2027-06-12T23:30:00.000Z', '2027-06-13T00:30:00.000Z'),
]

async function mountEditor(t, { festival = true, puts, run, schedule = items }) {
  const loadHost = async () => {
    const { ScheduleEditorDialog } = await import(new URL('components/companion/ScheduleEditorDialog.tsx', root).href)
    const { useState } = await import('react')
    const Host = () => {
      const [open, setOpen] = useState(false)
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Open editor'),
        createElement(ScheduleEditorDialog, { open, onOpenChange: setOpen, showId: 'f1', showTitle: 'Test Fest', showStart: SHOW_START, lineup: [], items: schedule, festival, onSaved: () => {} }))
    }
    return { default: Host }
  }
  await mount(t, loadHost, {
    '/api/shows/f1/schedule': (init) => { puts.push(JSON.parse(init.body)); return json({ ok: true }) },
  }, async (view) => {
    const doc = view.window.document
    const click = async (el) => { await act(async () => el.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true }))); await view.settle() }
    const button = (text) => [...doc.querySelectorAll('button')].find((b) => b.textContent.replace(/\s+/g, ' ').trim().startsWith(text))
    await click(button('Open editor'))
    await run({ view, doc, click, button })
    const cancel = button('Cancel')
    if (cancel) await click(cancel)
    await view.settle()
  })
}

const names = (doc) => [...doc.querySelectorAll('[role="dialog"] .companion-editor-card')].map((card) => card.querySelector('.companion-editor-title')?.textContent.trim() ?? card.querySelector('input')?.value)
const chips = (doc) => [...doc.querySelectorAll('[role="dialog"] [data-slot="filter-chip"]')].map((chip) => chip.textContent.replace(/\s+/g, ' ').trim())
const hasStageField = (doc) => [...doc.querySelectorAll('[role="dialog"] .companion-editor-card label')].some((label) => /^Stage/.test(label.textContent.trim()))

test('a festival day opens by stage: stage chips with counts, one stage\'s sets, no Stage field on the cards', async (t) => {
  await mountEditor(t, { puts: [], run: async ({ doc }) => {
    assert.deepEqual(chips(doc).slice(0, 2), ['Harbor Stage2', 'Pier Tent1'])
    assert.deepEqual(names(doc), ['Gates open', 'Opener', 'Headliner'], 'the doors row stays on top, then only the first stage\'s sets')
    assert.equal(hasStageField(doc), false)
    assert.match(doc.body.textContent, /one stage at a time/)
  } })
})

test('choosing another stage shows its sets; Add set puts a new row on that stage', async (t) => {
  await mountEditor(t, { puts: [], run: async ({ doc, click, button }) => {
    await click([...doc.querySelectorAll('[role="dialog"] [data-slot="filter-chip"]')].find((chip) => chip.textContent.startsWith('Pier Tent')))
    assert.deepEqual(names(doc), ['Gates open', 'Tent Act'])
    await click(button('Add set on Pier Tent'))
    assert.equal(names(doc).length, 3)
    assert.equal([...doc.querySelectorAll('[role="dialog"] .companion-editor-card')].at(-1).querySelector('input').value, '', 'the new row starts blank')
  } })
})

test('a saved list keeps each set on its stage, including a set added on another stage', async (t) => {
  const puts = []
  await mountEditor(t, { puts, run: async ({ view, doc, click, button }) => {
    await click([...doc.querySelectorAll('[role="dialog"] [data-slot="filter-chip"]')].find((chip) => chip.textContent.startsWith('Pier Tent')))
    await click(button('Add set on Pier Tent'))
    const card = [...doc.querySelectorAll('[role="dialog"] .companion-editor-card')].at(-1)
    const set = async (input, value) => {
      const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
      await act(async () => { setter.call(input, value); input.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
    }
    const [name, start, end] = card.querySelectorAll('input')
    await set(name, 'Late Tent')
    await set(start, '21:00')
    await set(end, '22:00')
    await act(async () => doc.querySelector('[role="dialog"] form').dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })))
    await view.settle()
    const sent = puts[0].items
    assert.equal(sent.find((row) => row.label === 'Late Tent').stage, 'Pier Tent')
    assert.equal(sent.find((row) => row.label === 'Headliner').stage, 'Harbor Stage')
    assert.equal(sent.find((row) => row.label === 'Tent Act').stage, 'Pier Tent')
    assert.equal(sent.length, 5)
  } })
})

test('a new stage can be named, and a day with no stages opens on All sets with the Stage field on each card', async (t) => {
  await mountEditor(t, { puts: [], run: async ({ view, doc, click, button }) => {
    await click(button('New stage'))
    const input = doc.querySelector('[role="dialog"] input[aria-label="New stage name"]')
    assert.ok(input)
    const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
    await act(async () => { setter.call(input, 'Garden'); input.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
    await click(button('Add stage'))
    assert.ok(chips(doc).some((chip) => chip.startsWith('Garden')))
    assert.ok(button('Add set on Garden'))
  } })
  const plain = items.map((row) => ({ ...row, stage: null }))
  await mountEditor(t, { puts: [], schedule: plain, run: async ({ doc }) => {
    assert.equal(hasStageField(doc), true, 'with no stage named the festival editor starts on All sets, so the field is on every card')
  } })
})

test('a concert (not a festival) has no stage view', async (t) => {
  await mountEditor(t, { festival: false, puts: [], run: async ({ doc }) => {
    assert.equal(chips(doc).length, 0)
    assert.equal(names(doc).length, 4)
  } })
})
