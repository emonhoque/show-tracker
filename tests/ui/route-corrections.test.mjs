// Corrections (V2.3.6, FT-0408) as pages: "Suggest a correction" from the menu's window to the sent request, the member's own list, the administrators'
// queue with its answers, and an editor opened from it. Rendered with the shared harness: real components, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { adminProfile, json, listShow, mount, page, root, type, withFeatures } from '../helpers/ui/route-harness.mjs'

const ID = '30000000-0000-4000-8000-0000000000c1', VENUE = '30000000-0000-4000-8000-0000000000a1', OTHER = '30000000-0000-4000-8000-0000000000a2'
const doc = (view) => view.window.document
const dialog = (view) => [...doc(view).querySelectorAll('[role="dialog"], [role="alertdialog"]')].at(-1)
const button = (where, label) => [...where.querySelectorAll('button, a')].find((node) => node.textContent.trim().startsWith(label))
const press = async (view, element) => {
  assert.ok(element, 'the control exists')
  await act(async () => { element.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) })
  await view.settle()
}
const submit = async (view, form) => { await act(async () => { form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })) }); await view.settle() }
const field = (where, label) => {
  const found = [...where.querySelectorAll('label')].find((node) => node.textContent.trim().startsWith(label))
  assert.ok(found, `a field "${label}"`)
  return where.querySelector(`[id="${found.getAttribute('for')}"]`)
}
/** An administration page inside the Settings workspace, opened at this address. */
const workspace = (path, name, address) => async () => {
  const [Workspace, Content] = [(await page('components/settings/SettingsWorkspace.tsx')()).default, (await page(path)())[name]]
  window.history.replaceState(null, '', address)
  return { default: () => createElement(Workspace, null, createElement(Content)) }
}
const record = { id: VENUE, label: 'Aurora Hall', detail: 'Boston', slug: 'aurora-hall', image_url: null }
const venueForm = { record, topics: [
  { topic: 'region', current: { country: 'US', region: null }, mine: false }, { topic: 'alias', current: { values: ['Old Hall'] }, mine: true }, { topic: 'duplicate', current: null, mine: false },
] }

const mine = (over) => ({ id: ID, kind: 'venue', topic: 'region', state: 'open', record_label: 'Aurora Hall', record, proposed: { country: 'US', region: 'MA' }, other: null, note: null, source_url: null, created_at: '2027-01-20T12:00:00Z', answered_at: null, reason: null, ...over })

const dialogOf = (props) => async () => {
  const { CorrectionDialog } = await import(new URL('components/corrections/CorrectionDialog.tsx', root).href)
  return { default: () => createElement(CorrectionDialog, { onClose: () => { globalThis.closed = true }, ...props }) }
}

const pick = async (view, select, value) => { await act(async () => { select.value = value; select.dispatchEvent(new view.window.Event('change', { bubbles: true })) }); await view.settle() }
const topicField = (view) => field(dialog(view), 'What needs correcting?')

test('one form: what can be corrected, the current value beside the suggested one, and withdrawing right after sending', async (t) => {
  const sent = [], withdrawn = []
  globalThis.routeStatesToasts = []
  const routes = {
    '/api/corrections': (init, url) => {
      if (init?.method === 'POST') { sent.push(JSON.parse(init.body)); return json({ id: OTHER, already_reported: false }, 201) }
      return json(url.searchParams.has('id') ? venueForm : { corrections: [mine({ topic: 'alias', proposed: { value: 'The Hall' } })] })
    },
    [`/api/corrections/${ID}`]: (init) => { withdrawn.push(`${init.method} own`); return json({ status: 'withdrawn' }) },
    [`/api/corrections/${OTHER}`]: (init) => { withdrawn.push(`${init.method} new`); return json({ status: 'withdrawn' }) },
  }
  await mount(t, dialogOf({ kind: 'venue', id: VENUE, name: 'Aurora Hall' }), routes, async (view) => {
    assert.deepEqual([...topicField(view).options].map((one) => one.textContent), ['Choose…', 'Region or country', 'Missing alternate name', 'Duplicate venue'])
    assert.equal(button(dialog(view), 'Send').disabled, true)
    // Sent before and still pending: it is there with its way back, and cannot be sent twice.
    assert.match(dialog(view).textContent, /Pending: Missing alternate name/)
    await pick(view, topicField(view), 'alias')
    assert.match(dialog(view).textContent, /You already have a pending correction for this\. Withdraw it to send a new one\./)
    assert.equal(button(dialog(view), 'Send').disabled, true)
    await press(view, button(dialog(view), 'Withdraw'))
    assert.deepEqual(withdrawn, ['DELETE own'])
    assert.ok(field(dialog(view), 'Alternate name'), 'and then it can be')
    await pick(view, topicField(view), 'region')
    assert.match(dialog(view).textContent, /CurrentUnited States/)
    await submit(view, dialog(view).querySelector('form'))
    assert.deepEqual(sent.map(({ proposed }) => proposed), [{ country: 'US', region: null }], 'the current country begins in its field')
    assert.equal(globalThis.closed, true)
    const toast = globalThis.routeStatesToasts.at(-1)
    assert.deepEqual([toast.title, toast.description, toast.action.label], ['Correction sent', 'An administrator will review it.', 'Withdraw'])
    await act(async () => toast.action.onPress()); await view.settle()
    assert.deepEqual(withdrawn, ['DELETE own', 'DELETE new'])
    assert.equal(globalThis.routeStatesToasts.at(-1).title, 'Correction withdrawn')
  })
})

test('nothing filled in is not sent, a mistyped country is said at its field, and a refusal of the server is shown with everything kept', async (t) => {
  let posts = 0
  const routes = { '/api/corrections': (init, url) => { if (init?.method !== 'POST') return json(url.searchParams.has('id') ? venueForm : { corrections: [] }); posts += 1; return json({ error: 'This is already the current value.' }, 409) } }
  await mount(t, dialogOf({ kind: 'venue', id: VENUE, name: 'Aurora Hall' }), routes, async (view) => {
    await pick(view, topicField(view), 'region')
    await type(view, field(dialog(view), 'Country'), 'Atlantis')
    await submit(view, dialog(view).querySelector('form'))
    assert.equal(posts, 0)
    assert.equal(field(dialog(view), 'Country').getAttribute('aria-invalid'), 'true')
    await type(view, field(dialog(view), 'Country'), '')
    await submit(view, dialog(view).querySelector('form'))
    assert.match(dialog(view).textContent, /Enter a value or add a note\./)
    assert.equal(posts, 0)
    await type(view, field(dialog(view), 'Country'), 'Canada')
    await type(view, field(dialog(view), 'Note'), 'It is over the border')
    await submit(view, dialog(view).querySelector('form'))
    assert.equal(posts, 1)
    assert.match(dialog(view).textContent, /This is already the current value\./)
    assert.equal(field(dialog(view), 'Note').value, 'It is over the border')
  })
})

test('what members can change themselves leads to the editor; asking an administrator stays possible', async (t) => {
  let edited = 0
  const form = { record: { ...record, label: 'Night One' }, topics: [{ topic: 'details', current: null, mine: false }, { topic: 'presale', current: null, mine: false }] }
  await mount(t, dialogOf({ kind: 'show', id: VENUE, name: 'Night One', onEdit: () => { edited += 1 } }), { '/api/corrections': json(form) }, async (view) => {
    assert.match(dialog(view).textContent, /You can edit the title, date, venue, lineup and set times yourself\./)
    await pick(view, topicField(view), 'details')
    assert.ok(field(dialog(view), 'What should it say?'))
    await submit(view, dialog(view).querySelector('form'))
    assert.match(dialog(view).textContent, /This field is required\./)
    await press(view, button(dialog(view), 'Edit show'))
    assert.equal(edited, 1)
  })
})

test('the menu of a show in a list has it, as every other page has it; not while corrections are off', async (t) => {
  const show = listShow('40000000-0000-4000-8000-000000000001', 'Night One', '10')
  const load = async () => { const { default: ShowActions, ShowActions: Named } = await import(new URL('components/ShowActions.tsx', root).href); const Actions = ShowActions ?? Named; return { default: () => createElement(Actions, { show }) } }
  const items = async (view) => {
    const trigger = view.container.querySelector('button[aria-label^="More options"]')
    await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) }); await view.settle()
    return [...doc(view).querySelectorAll('[role="menuitem"]')]
  }
  await mount(t, withFeatures(load), { '/api/corrections': json({ record, topics: [{ topic: 'presale', current: null, mine: false }] }) }, async (view) => {
    const item = (await items(view)).find((node) => node.textContent === 'Suggest a correction')
    await press(view, item)
    await view.settle()
    assert.match(dialog(view).textContent, /^Suggest a correctionNight One/)
  })
  await mount(t, withFeatures(load, ['corrections']), {}, async (view) => assert.equal((await items(view)).some((node) => node.textContent === 'Suggest a correction'), false))
})


test('Your corrections: a pending one can be withdrawn, a declined one says why, and a deleted record keeps its name without a link', async (t) => {
  const list = [mine(), mine({ id: OTHER, state: 'declined', reason: 'The city is right.', record: null, record_label: 'Gone Hall', answered_at: '2027-01-21T12:00:00Z' })]
  const withdrawn = []
  const routes = {
    '/api/corrections': () => json({ corrections: list }),
    [`/api/corrections/${ID}`]: (init) => { withdrawn.push(init.method); return json({ status: 'withdrawn' }) },
  }
  const own = async () => ({ default: (await import(new URL('components/corrections/MyCorrections.tsx', root).href)).MyCorrections })
  await mount(t, own, routes, async (view) => {
    const sections = () => [...view.container.querySelectorAll('.correction-history > section')].map((node) => node.querySelector('h3').textContent)
    assert.deepEqual(sections(), ['Pending1', 'Reviewed1'])
    assert.match(view.text(), /Reason: The city is right\./)
    assert.ok(![...view.container.querySelectorAll('a')].some((link) => link.textContent.includes('Gone Hall')))
    await press(view, button(view.container, 'Withdraw'))
    assert.deepEqual(withdrawn, [], 'it asks first')
    await press(view, button(dialog(view), 'Withdraw'))
    assert.deepEqual(withdrawn, ['DELETE'])
    assert.deepEqual(sections(), ['Reviewed2'], 'one category alone has the page to itself')
    assert.match(view.text(), /Withdrawn/)
  })
})

const asked = (over) => ({
  id: ID, kind: 'venue', topic: 'region', state: 'open', record_label: 'Aurora Hall', record, gone: false, recycled: false, proposed: { country: 'US', region: 'MA' }, other: null,
  seen: { country: 'US', region: null }, current: { country: 'US', region: null }, met: false, created_at: '2027-01-20T12:00:00Z', answered_at: null, answered_by: null, reason: null,
  requests: [{ id: ID, name: 'Maya', username: 'maya', avatar_url: null, created_at: '2027-01-20T12:00:00Z', note: 'See the sign.', source_url: 'https://example.com/hall' }, { id: OTHER, name: 'Omar', username: null, avatar_url: null, created_at: '2027-01-20T13:00:00Z', note: null, source_url: null }], ...over,
})

test('the queue: two members with the same request are one row; the answer names what changed since; declining needs a reason', async (t) => {
  const answers = []
  globalThis.routeStatesToasts = []
  let row = asked()
  const routes = { '/api/profile': json(adminProfile), '/api/admin/corrections': (init, url) => {
    if (init?.method === 'PATCH') { answers.push(JSON.parse(init.body)); return json({ status: answers.at(-1).state, answered: 2, notified: 2 }) }
    return json(url.searchParams.has('count') ? { open: 1 } : { kinds: ['venue'], total: 1, corrections: [row] })
  } }
  const queue = workspace('components/admin/CorrectionsAdmin.tsx', 'CorrectionsAdmin', '/profile/settings/admin/corrections')
  await mount(t, queue, routes, async (view) => {
    const text = view.text()
    assert.match(text, /Maya/); assert.match(text, /Omar/)
    assert.match(text, /MA, United States/)
    assert.doesNotMatch(text, /Changed since/)
    const editor = [...view.container.querySelectorAll('a')].find((link) => /correction=/.test(link.getAttribute('href')))
    assert.equal(editor.getAttribute('href'), `/profile/settings/admin/venues?correction=${ID}`)
    const outside = [...view.container.querySelectorAll('a')].find((link) => link.getAttribute('href') === 'https://example.com/hall')
    assert.match(outside.getAttribute('rel'), /noopener/); assert.match(outside.getAttribute('rel'), /noreferrer/)
    await press(view, button(view.container, 'Decline'))
    await submit(view, dialog(view).querySelector('form'))
    assert.deepEqual(answers, [], 'no answer without a reason')
    assert.match(dialog(view).textContent, /Enter a reason\..*Sent to the 2 members who suggested this\.|Sent to the 2 members who suggested this\..*Enter a reason\./)
    await type(view, dialog(view).querySelector('textarea, input'), 'The city is right.')
    await submit(view, dialog(view).querySelector('form'))
    assert.deepEqual(answers, [{ id: ID, state: 'declined', reason: 'The city is right.' }])
    assert.deepEqual([globalThis.routeStatesToasts.at(-1).title, globalThis.routeStatesToasts.at(-1).description], ['Correction declined', '2 members notified.'])
  })
  row = asked({ current: { country: 'CA', region: null } })
  await mount(t, queue, routes, async (view) => assert.match(view.text(), /Changed since sent/))
  row = asked({ gone: true, record: null, current: null })
  await mount(t, queue, routes, async (view) => {
    assert.match(view.text(), /Record deleted/)
    assert.ok(button(view.container, 'Close'))
    assert.ok(![...view.container.querySelectorAll('a')].some((link) => /correction=/.test(link.getAttribute('href') ?? '')), 'nothing to edit')
  })
})

test('Venue Management opened from a correction: the window has the proposal, and once the record is so the correction is resolved by itself', async (t) => {
  let now = asked()
  const answers = [], saved = []
  const listed = { id: VENUE, slug: 'aurora-hall', name: 'Aurora Hall', city: 'Boston', address: null, image_url: null, region: null, country: 'US', show_count: 2, aliases: [], updated_at: '2027-01-01T00:00:00Z' }
  const routes = {
    '/api/profile': json(adminProfile),
    '/api/admin/corrections': (init) => {
      if (init?.method === 'PATCH') { answers.push(JSON.parse(init.body)); return json({ status: 'done', answered: 2, notified: 2 }) }
      return json({ kinds: ['venue'], total: 1, corrections: [now] })
    },
    '/api/venues/directory': json({ venues: [listed], total: 1, offset: 0, limit: 50 }),
    '/api/venues/held-badges': json({ held: [] }), '/api/venues/stamps': json({ venues: [] }),
    [`/api/venues/${VENUE}`]: json({ venue: { ...listed, time_zone: null } }),
    [`/api/venues/${VENUE}/region`]: (init) => { saved.push(JSON.parse(init.body)); now = asked({ current: { country: 'US', region: 'MA' }, met: true }); return json({ ok: true }) },
  }
  await mount(t, workspace('components/admin/VenueManagement.tsx', 'default', `/profile/settings/admin/venues?correction=${ID}`), routes, async (view) => {
    assert.match(view.text(), /Aurora Hall: Region or country/)
    assert.equal(field(dialog(view), 'Region').value, 'MA')
    assert.equal(field(dialog(view), 'Country').value, 'United States')
    assert.deepEqual(saved, [], 'opening it saves nothing')
    await submit(view, dialog(view).querySelector('form'))
    assert.deepEqual(saved, [{ region: 'MA', country: 'US' }])
    assert.deepEqual(answers, [{ id: ID, state: 'done', reason: null }])
    assert.match(view.text(), /Correction resolved\. 2 members notified\./)
  }, {}, 1280)
})
