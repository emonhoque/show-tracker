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

async function mountEditor(t, { festival = true, puts, run, schedule = items, wide = false }) {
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
    // The table needs room (FT-0366); without it the editor is the phone's cards.
    if (wide) view.window.matchMedia = (query) => ({ matches: /min-width: 900px/.test(query), addEventListener() {}, removeEventListener() {} })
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

const lines = (doc) => [...doc.querySelectorAll('[role="dialog"] [data-row]')]
const typeInto = async (view, input, value) => {
  const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
  await act(async () => { setter.call(input, value); input.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
}
const enter = async (view) => {
  const event = new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  await act(async () => view.window.document.activeElement.dispatchEvent(event))
  await view.settle()
  return event
}

test('with room the entries are one table: a header, a row each in order, the stage a column on All sets only', async (t) => {
  await mountEditor(t, { wide: true, puts: [], run: async ({ doc, click }) => {
    const head = () => [...doc.querySelectorAll('.companion-editor-cols span')].map((cell) => cell.textContent).filter(Boolean)
    assert.equal(doc.querySelectorAll('.companion-editor-card').length, 0)
    assert.deepEqual(head(), ['Act', 'Starts', 'Ends', 'Length'])
    assert.equal(lines(doc).length, 3)
    assert.deepEqual(lines(doc).map((row) => row.querySelector('.companion-editor-order').textContent), ['', '1', '2'], 'doors are not a set')
    assert.ok(doc.querySelector('[data-slot="dialog-header"] [data-slot="filter-chip"]'), 'the stage choice stays above the scrolling rows')
    await click([...doc.querySelectorAll('[role="dialog"] input[type="radio"]')].find((radio) => radio.value === 'all'))
    assert.deepEqual(head(), ['Act', 'Starts', 'Ends', 'Length', 'Stage'])
    assert.equal(lines(doc).length, 4)
  } })
})

test('in the table Enter goes to the next act and adds one after the last, and the row buttons never save', async (t) => {
  const puts = []
  await mountEditor(t, { wide: true, puts, run: async ({ view, doc, click }) => {
    lines(doc)[1].querySelector('[data-field="end"]').focus()
    assert.equal((await enter(view)).defaultPrevented, true)
    assert.equal(doc.activeElement.value, 'Headliner')
    await enter(view)
    assert.equal(lines(doc).length, 4)
    assert.equal(doc.activeElement, lines(doc)[3].querySelector('input'))
    await enter(view)
    assert.equal(lines(doc).length, 4, 'a blank last row does not add another')
    await typeInto(view, doc.activeElement, 'Closer')
    const suggestion = [...lines(doc)[3].querySelectorAll('button')].find((button) => /^Start at 10:30/.test(button.textContent))
    await click(suggestion)
    assert.equal(lines(doc)[3].querySelector('[data-field="start"]').value, '22:30')
    assert.equal(doc.activeElement.dataset.field, 'end', 'the keyboard moves on')
    for (const button of lines(doc)[3].querySelectorAll('button')) assert.equal(button.type, 'button')
    assert.equal(puts.length, 0)
  } })
})

test('the table adds doors first and can be put in time order', async (t) => {
  const [, , headliner] = items
  await mountEditor(t, { wide: true, festival: false, puts: [], schedule: [headliner], run: async ({ view, doc, click, button }) => {
    await click(button('Add set'))
    await typeInto(view, lines(doc)[1].querySelector('input'), 'Opener')
    await typeInto(view, lines(doc)[1].querySelector('[data-field="start"]'), '19:00')
    await click(button('Add doors'))
    assert.equal(lines(doc)[0].querySelector('.companion-editor-title').textContent, 'Doors')
    await click(button('Sort by time'))
    assert.deepEqual(lines(doc).map((row) => row.querySelector('.companion-editor-title')?.textContent ?? row.querySelector('input').value).sort(), ['Doors', 'Headliner', 'Opener'])
    assert.equal(lines(doc).at(-1).querySelector('input').value, 'Headliner')
    assert.equal(button('Sort by time'), undefined)
  } })
})

test('typed times are not dropped without a question; looking around asks nothing', async (t) => {
  const puts = []
  await mountEditor(t, { puts, festival: false, run: async ({ view, doc, click, button }) => {
    await click(button('More'))
    await click(button('Cancel'))
    assert.equal(doc.querySelector('[role="dialog"]'), null, 'nothing changed, so it closes')
    await click(button('Open editor'))
    const name = doc.querySelector('[role="dialog"] .companion-editor-name')
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(name, 'Someone Else')
      name.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    await click(button('Cancel'))
    assert.match(doc.body.textContent, /Discard changes\?.*changes to this schedule/)
    await click(button('Keep editing'))
    assert.equal(doc.querySelector('[role="dialog"] .companion-editor-name').value, 'Someone Else')
    await click(button('Cancel'))
    await click(button('Discard'))
    assert.equal(doc.querySelector('[role="dialog"]'), null)
    assert.equal(puts.length, 0)
  } })
})

test('removing an entry keeps the keyboard in the list, and a field that stops a save is marked and focused (DR-406)', async (t) => {
  const puts = []
  await mountEditor(t, { festival: false, wide: true, puts, run: async ({ view, doc, click }) => {
    const remove = (label) => [...doc.querySelectorAll('.companion-editor-remove')].find((item) => item.getAttribute('aria-label')?.includes(label))
    const row = lines(doc).find((line) => line.querySelector('input').value === 'Headliner')
    await typeInto(view, row.querySelector('[data-field="start"]'), '')
    await act(async () => doc.querySelector('[role="dialog"] form').dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })))
    assert.equal(row.querySelector('[data-field="start"]').getAttribute('aria-invalid'), 'true')
    assert.equal(doc.activeElement, row.querySelector('[data-field="start"]'))
    assert.equal(row.querySelector('[data-field="name"]').getAttribute('aria-invalid'), null)
    assert.deepEqual(puts, [])
    await click(remove('Opener'))
    assert.match(doc.activeElement.className, /companion-editor-remove/)
    while (doc.querySelector('.companion-editor-remove')) await click(doc.querySelector('.companion-editor-remove'))
    assert.match(doc.activeElement.textContent, /Add set/, 'nothing is left to remove')
  } })
})
