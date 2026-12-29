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

async function mountEditor(t, { festival = true, puts, run, schedule = items, wide = false, lineup = [], otherDays = [], answer = () => json({ ok: true }), onSaved = () => {} }) {
  const loadHost = async () => {
    const { ScheduleEditorDialog } = await import(new URL('components/companion/ScheduleEditorDialog.tsx', root).href)
    const { useState } = await import('react')
    const Host = () => {
      const [open, setOpen] = useState(false)
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Open editor'),
        createElement(ScheduleEditorDialog, { open, onOpenChange: setOpen, showId: 'f1', showTitle: 'Test Fest', showStart: SHOW_START, lineup, items: schedule, festival, otherDays, onSaved }))
    }
    return { default: Host }
  }
  await mount(t, loadHost, {
    '/api/shows/f1/schedule': (init) => { puts.push(JSON.parse(init.body)); return answer() },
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

const FEST_LINEUP = [
  { id: 'l1', slot: 0, billed_name: 'Excision', billing: 'Headliner', set_tag: 'Detox', b2b_group: null },
  { id: 'l2', slot: 1, billed_name: 'Alpha', billing: 'Support', set_tag: null, b2b_group: 1 },
  { id: 'l3', slot: 2, billed_name: 'Beta', billing: 'Support', set_tag: null, b2b_group: 1 },
  { id: 'l4', slot: 3, billed_name: 'Gamma', billing: 'Local', set_tag: null, b2b_group: null },
]
const submit = async (view) => {
  await act(async () => view.window.document.querySelector('[role="dialog"] form').dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })))
  await view.settle()
}
const choose = async (view, select, value) => {
  const setter = Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set
  await act(async () => { setter.call(select, value); select.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
  await view.settle()
}
const card = (doc, name) => [...doc.querySelectorAll('[role="dialog"] [data-row]')].find((row) => row.querySelector('input')?.value === name)
const within = (el, text) => [...el.querySelectorAll('button')].find((b) => b.textContent.replace(/\s+/g, ' ').trim().startsWith(text))

test('a new festival day opens on the stages of the other days, and the lineup is added to one of them press by press, joint and labelled sets whole', async (t) => {
  for (const wide of [false, true]) {
    const puts = []
    await mountEditor(t, { wide, puts, schedule: [], lineup: FEST_LINEUP, otherDays: [{ label: 'Sun 13', schedule: items }], run: async ({ view, doc, click, button }) => {
      assert.deepEqual(chips(doc).slice(0, 2), ['Harbor Stage0', 'Pier Tent0'])
      await click([...doc.querySelectorAll('[data-slot="filter-chip"]')].find((chip) => chip.textContent.startsWith('Pier Tent')))
      await click(button('Add from lineup'))
      const picker = doc.querySelector('.companion-editor-picker')
      const offered = () => [...picker.querySelectorAll('.companion-editor-artist')].map((b) => b.textContent)
      assert.match(picker.textContent, /Add from the lineup to Pier Tent/)
      assert.deepEqual(offered(), ['Gamma', 'Alpha b2b Beta', 'Excision (Detox)'])
      await click(within(picker, 'Gamma'))
      const search = picker.querySelector('input[type="search"]')
      await typeInto(view, search, 'beta')
      assert.deepEqual(offered(), ['Alpha b2b Beta'])
      search.focus()
      await enter(view)
      assert.deepEqual(offered(), ['Excision (Detox)'], 'Enter took the only match')
      assert.equal(puts.length, 0)
      await click(within(picker, 'Done'))
      assert.ok(!doc.querySelector('.companion-editor-picker'))
      await typeInto(view, card(doc, 'Gamma').querySelector('[data-field="start"]'), '23:00')
      await typeInto(view, card(doc, 'Gamma').querySelector('[data-field="end"]'), '00:15')
      await click(within(card(doc, 'Alpha b2b Beta'), wide ? 'Start at 12:15 AM' : 'Start when the last one ends, 12:15 AM'))
      await submit(view)
      assert.deepEqual(puts[0].items.map(({ label, entry_id, stage, starts_at, ends_at }) => [label, entry_id, stage, starts_at, ends_at]), [
        ['Gamma', 'l4', 'Pier Tent', '2027-06-13T03:00:00.000Z', '2027-06-13T04:15:00.000Z'], ['Alpha b2b Beta', 'l2', 'Pier Tent', '2027-06-13T04:15:00.000Z', null],
      ])
    } })
  }
})

test('a set moves to another stage from a list; a new stage counts only once it is typed whole, and one written in other capitals is the same stage', async (t) => {
  const puts = []
  await mountEditor(t, { puts, run: async ({ view, doc, click }) => {
    await click(within(card(doc, 'Opener'), 'More'))
    const stage = () => [...card(doc, 'Opener').querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'New stage…'))
    assert.deepEqual([...stage().options].map((option) => option.textContent), ['No stage', 'Harbor Stage', 'Pier Tent', 'New stage…'])
    await choose(view, stage(), stage().options[3].value)
    const typed = () => [...card(doc, 'Opener').querySelectorAll('input')].find((input) => input.placeholder === 'Stage name')
    await typeInto(view, typed(), 'pier')
    assert.ok(card(doc, 'Opener'), 'still here while it is typed')
    await typeInto(view, typed(), 'pier tent')
    typed().focus()
    await enter(view)
    assert.ok(!card(doc, 'Opener'), 'now on the other stage')
    assert.match(doc.activeElement.className, /companion-editor-remove/, 'the keyboard stays in the list')
    assert.deepEqual(chips(doc).slice(0, 2), ['Pier Tent2', 'Harbor Stage1'])
    await submit(view)
    assert.equal(puts[0].items.find((row) => row.label === 'Opener').stage, 'Pier Tent')
  } })
})

test('a stage is renamed once for all its sets', async (t) => {
  const puts = []
  await mountEditor(t, { puts, run: async ({ view, doc, click, button }) => {
    await click(button('Rename Harbor Stage'))
    const input = doc.querySelector('input[aria-label="New name for Harbor Stage"]')
    await typeInto(view, input, 'Harbour Main')
    await click(button('Rename stage'))
    assert.ok(chips(doc).includes('Harbour Main2'))
    assert.deepEqual(names(doc), ['Gates open', 'Opener', 'Headliner'])
    await submit(view)
    assert.deepEqual(puts[0].items.map((row) => row.stage), [null, 'Harbour Main', 'Pier Tent', 'Harbour Main'])
    assert.deepEqual(puts[0].items.map((row) => row.id), ['i1', 'i2', 'i4', 'i3'], 'the same entries, so plans stay')
    assert.deepEqual(puts[0].renames, [{ from: 'Harbor Stage', to: 'Harbour Main' }], 'the colour of the stage goes along')
  } })
})

const sunday = (...sets) => ({ label: 'Sun 13', schedule: sets.map(([label, stage, from, to], at) => item(`s${at}`, label, stage, `2027-06-13T${from}:00.000Z`, `2027-06-13T${to}:00.000Z`)) })

test('a renamed stage is gone from every day of the festival at once, and the editor says that all days are meant', async (t) => {
  for (const otherDays of [[], [sunday(['Late', 'Harbor Stage', '20:00', '21:00'], ['Moss', 'Grove', '20:00', '21:00'])]]) {
    const puts = []
    await mountEditor(t, { puts, otherDays, run: async ({ view, doc, click, button }) => {
      await click(button('Rename Harbor Stage'))
      assert.match(doc.body.textContent, /Harbor Stage gets the new name on every day of this festival edition\..*Other years are not changed/)
      await typeInto(view, doc.querySelector('input[aria-label="New name for Harbor Stage"]'), 'Harbor')
      await click(button('Rename stage'))
      assert.deepEqual(chips(doc).filter((chip) => /\d$/.test(chip)), ['Harbor2', 'Pier Tent1', ...(otherDays.length ? ['Grove0'] : [])], 'no stage without sets is left behind')
      await click([...doc.querySelectorAll('[role="dialog"] [role="radio"], [role="dialog"] input[type="radio"]')].find((radio) => (radio.closest('label') ?? radio).textContent.trim() === 'All sets'))
      const offered = [...card(doc, 'Opener').querySelectorAll('select')].map((select) => [...select.options].map((option) => option.textContent)).find((options) => options.includes('New stage…'))
      assert.deepEqual([offered.includes('Harbor Stage'), offered.includes('Harbor')], [false, true])
      await submit(view)
      assert.deepEqual(puts[0].renames, [{ from: 'Harbor Stage', to: 'Harbor' }])
    } })
  }
})

test('a name another stage of the festival has is asked about first: the days, the color, the sets that overlap; Cancel changes nothing', async (t) => {
  const puts = []
  // The Grove exists only on Sunday, where Harbor Stage plays at the same time.
  const otherDays = [sunday(['Late', 'Harbor Stage', '20:00', '21:00'], ['Moss', 'Grove', '20:30', '21:30'], ['Fern', 'Grove', '21:00', '22:00'])]
  await mountEditor(t, { puts, otherDays, run: async ({ view, doc, click, button }) => {
    const ask = async () => {
      if (!doc.querySelector('input[aria-label="New name for Harbor Stage"]')) await click(button('Rename Harbor Stage'))
      await typeInto(view, doc.querySelector('input[aria-label="New name for Harbor Stage"]'), 'grove')
      await click(button('Rename stage'))
      return [...doc.querySelectorAll('[role="dialog"]')].find((dialog) => /Combine two stages\?/.test(dialog.textContent))
    }
    const asked = await ask()
    assert.match(asked.textContent, /Grove is already a stage of this festival \(Sun 13\)\. All 3 sets on Harbor Stage would move to Grove, on every day\..*Grove keeps its color/)
    assert.match(asked.textContent, /Two sets would be on at the same time:Sun 13: Late and Moss/)
    await click([...asked.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel'))
    assert.ok(chips(doc).includes('Harbor Stage2'), 'nothing happened yet')
    const again = await ask()
    await click([...again.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Combine stages'))
    assert.deepEqual(chips(doc).filter((chip) => /\d$/.test(chip)), ['Grove2', 'Pier Tent1'])
    await submit(view)
    assert.deepEqual(puts[0].renames, [{ from: 'Harbor Stage', to: 'Grove', join: true }])
  } })
})

test('a stage only another day has can be renamed from here, and closing then asks first', async (t) => {
  const puts = []
  await mountEditor(t, { puts, otherDays: [sunday(['Moss', 'Grove', '20:30', '21:30'])], run: async ({ view, doc, click, button }) => {
    await click([...doc.querySelectorAll('[role="dialog"] [data-slot="filter-chip"]')].find((chip) => chip.textContent.startsWith('Grove')))
    await click(button('Rename Grove'))
    await typeInto(view, doc.querySelector('input[aria-label="New name for Grove"]'), 'The Grove')
    await click(button('Rename stage'))
    await click(button('Cancel'))
    assert.match(doc.body.textContent, /Discard changes\?/)
    await click(button('Keep editing'))
    await submit(view)
    assert.deepEqual(puts[0].renames, [{ from: 'Grove', to: 'The Grove' }])
    assert.deepEqual(puts[0].items.map((row) => row.stage), [null, 'Harbor Stage', 'Pier Tent', 'Harbor Stage'])
  } })
})

test('the stages as they were loaded go with every save; when they changed meanwhile, what is typed stays in view and reloading takes the place of Save', async (t) => {
  const puts = []
  let reloads = 0
  const message = 'Somebody renamed or changed a stage since you opened this schedule. Nothing was saved. Reload it, then make your changes again.'
  await mountEditor(t, { puts, otherDays: [sunday(['Moss', 'Grove', '20:30', '21:30'])], answer: () => json({ error: message }, 409), onSaved: () => { reloads += 1 }, run: async ({ view, doc, click, button }) => {
    await typeInto(view, card(doc, 'Opener').querySelector('input'), 'Opener, changed')
    await submit(view)
    assert.deepEqual(puts[0].opened, { items: [{ id: 'i1', stage: null }, { id: 'i2', stage: 'Harbor Stage' }, { id: 'i3', stage: 'Harbor Stage' }, { id: 'i4', stage: 'Pier Tent' }], stages: ['Harbor Stage', 'Pier Tent', 'Grove'] })
    assert.ok(doc.body.textContent.includes(message))
    assert.ok(names(doc).includes('Opener, changed'))
    assert.equal(button('Save schedule'), undefined)
    assert.equal(reloads, 0)
    await click(button('Reload schedule'))
    assert.equal(reloads, 1)
    assert.equal(doc.querySelector('[role="dialog"]'), null)
  } })
})

test('a save without a renamed stage says nothing about renames, and renames are kept from the stored name to the last one', async (t) => {
  const puts = []
  await mountEditor(t, { puts, run: async ({ view }) => { await submit(view); assert.equal('renames' in puts[0], false) } })
  const { noteRename } = await import(new URL('lib/companion/schedule-editor.ts', root).href)
  const stored = ['A', 'B']
  const after = (...steps) => steps.reduce((renames, [from, to]) => noteRename(renames, stored, from, to), [])
  assert.deepEqual(after(['A', 'C'], ['C', 'D']), [{ from: 'A', to: 'D' }])
  assert.deepEqual(after(['A', 'C'], ['C', 'A']), [], 'its old name is no rename')
  assert.deepEqual(after(['A', 'X'], ['B', 'A'], ['X', 'B']), [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }], 'two stages trade names')
  assert.deepEqual(after(['A', 'B'], ['B', 'C']), [{ from: 'A', to: 'C' }, { from: 'B', to: 'C' }], 'joined, then renamed together')
  assert.deepEqual(after(['New', 'Newer']), [], 'a stage made up here is not a rename')
  const joined = noteRename([], stored, 'A', 'B', true)
  assert.deepEqual(joined, [{ from: 'A', to: 'B', join: true }])
  assert.deepEqual(noteRename(joined, stored, 'B', 'C'), [{ from: 'A', to: 'C', join: true }, { from: 'B', to: 'C', join: true }], 'combined stages stay combined under a later name')
  assert.deepEqual(noteRename(joined, stored, 'B', 'A'), [{ from: 'B', to: 'A', join: true }], 'also under the first one\'s old name')
})

test('a start that moves offers its end and the later sets of the stage; nothing moves until it is pressed, and an overlap is told and saved', async (t) => {
  const puts = []
  await mountEditor(t, { puts, run: async ({ view, doc, click }) => {
    await typeInto(view, card(doc, 'Opener').querySelector('[data-field="start"]'), '19:20')
    assert.equal(card(doc, 'Opener').querySelector('[data-field="end"]').value, '20:00')
    await click(within(card(doc, 'Opener'), 'Move the later set on Harbor Stage 20 min later'))
    assert.deepEqual(['start', 'end'].map((field) => card(doc, 'Headliner').querySelector(`[data-field="${field}"]`).value), ['21:20', '22:50'])
    await click(within(card(doc, 'Opener'), 'End at 8:20 PM too'))
    assert.equal(card(doc, 'Opener').querySelector('[data-field="end"]').value, '20:20')
    assert.ok(!card(doc, 'Opener').querySelector('.companion-editor-follow'))
    await typeInto(view, card(doc, 'Opener').querySelector('[data-field="end"]'), '21:30')
    assert.match(card(doc, 'Opener').textContent, /Overlaps Headliner on Harbor Stage, 9:20 PM to 9:30 PM\./)
    assert.match(doc.querySelector('.companion-editor-overlaps').textContent, /Sets overlap on Harbor Stage\. That can be right/)
    await submit(view)
    assert.equal(puts.length, 1)
    assert.equal(puts[0].items.find((row) => row.label === 'Tent Act').starts_at, '2027-06-12T23:30:00.000Z', 'the other stage did not move')
  } })
})

test('a row renamed to somebody else can be unlinked from the lineup act', async (t) => {
  const puts = []
  await mountEditor(t, { puts, lineup: FEST_LINEUP, schedule: [{ ...items[1], label: 'Gamma', entry_id: 'l4' }], run: async ({ view, doc, click }) => {
    await typeInto(view, card(doc, 'Gamma').querySelector('input'), 'Someone Else')
    assert.match(card(doc, 'Someone Else').textContent, /Still linked to Gamma/)
    await click(within(card(doc, 'Someone Else'), 'Unlink'))
    await submit(view)
    assert.equal(puts[0].items[0].entry_id, null)
  } })
})
