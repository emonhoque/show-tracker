// Corrections (V2.3.6, FT-0408) as pages: "Something wrong?" from the first question to the sent request, the member's own list, the administrators'
// queue with its answers, and an editor opened from it. Rendered with the shared harness: real components, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { adminProfile, json, mount, page, root, type } from '../helpers/ui/route-harness.mjs'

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

const dialogOf = (props) => async () => {
  const { CorrectionDialog } = await import(new URL('components/corrections/CorrectionDialog.tsx', root).href)
  return { default: () => createElement(CorrectionDialog, { onClose: () => { globalThis.closed = true }, ...props }) }
}

test('a wrong region: the topics of this record, today beside the right value, and what is sent is only that', async (t) => {
  const sent = []
  const routes = { '/api/corrections': (init) => { if (init?.method !== 'POST') return json(venueForm); sent.push(JSON.parse(init.body)); return json({ already_reported: sent.length > 1 }, 201) } }
  await mount(t, dialogOf({ kind: 'venue', id: VENUE, name: 'Aurora Hall' }), routes, async (view) => {
    assert.deepEqual([...dialog(view).querySelectorAll('.correction-topics button')].map((one) => one.textContent), ['Region or country', 'Another name is missingYou reported this', 'Listed twice'])
    // Reported before and still open: it says so instead of asking again.
    await press(view, button(dialog(view), 'Another name'))
    assert.match(dialog(view).textContent, /already reported this/)
    await press(view, button(dialog(view), 'Back'))
    await press(view, button(dialog(view), 'Region or country'))
    assert.match(dialog(view).textContent, /Today United States/)
    await submit(view, dialog(view).querySelector('form'))
    assert.deepEqual(sent.map(({ proposed }) => proposed), [{ country: 'US', region: null }], 'the country of today begins in its field')
    assert.match(dialog(view).textContent, /An administrator looks at it/)
    assert.equal(dialog(view).querySelector('a').getAttribute('href'), '/profile/settings/your-corrections')
  })
})

test('nothing filled in is not sent, a mistyped country is said at its field, and a refusal of the server is shown with everything kept', async (t) => {
  let posts = 0
  const routes = { '/api/corrections': (init) => { if (init?.method !== 'POST') return json(venueForm); posts += 1; return json({ error: 'It already is as you propose.' }, 409) } }
  await mount(t, dialogOf({ kind: 'venue', id: VENUE, name: 'Aurora Hall' }), routes, async (view) => {
    await press(view, button(dialog(view), 'Region or country'))
    await type(view, field(dialog(view), 'Country'), 'Atlantis')
    await submit(view, dialog(view).querySelector('form'))
    assert.equal(posts, 0)
    assert.equal(field(dialog(view), 'Country').getAttribute('aria-invalid'), 'true')
    await type(view, field(dialog(view), 'Country'), '')
    await submit(view, dialog(view).querySelector('form'))
    assert.match(dialog(view).textContent, /Fill in the right value/)
    assert.equal(posts, 0)
    await type(view, field(dialog(view), 'Country'), 'Canada')
    await type(view, field(dialog(view), 'Note'), 'It is over the border')
    await submit(view, dialog(view).querySelector('form'))
    assert.equal(posts, 1)
    assert.match(dialog(view).textContent, /It already is as you propose/)
    assert.equal(field(dialog(view), 'Note').value, 'It is over the border')
  })
})

test('what members can change themselves leads to the editor; asking an administrator is the quiet choice', async (t) => {
  let edited = 0
  const form = { record: { ...record, label: 'Night One' }, topics: [{ topic: 'details', current: null, mine: false }, { topic: 'presale', current: null, mine: false }] }
  await mount(t, dialogOf({ kind: 'show', id: VENUE, name: 'Night One', onEdit: () => { edited += 1 } }), { '/api/corrections': json(form) }, async (view) => {
    await press(view, button(dialog(view), 'Title, day'))
    assert.match(dialog(view).textContent, /You can change this yourself/)
    await press(view, button(dialog(view), 'Ask an administrator instead'))
    assert.ok(field(dialog(view), 'What should it be?'))
    await press(view, button(dialog(view), 'Back'))
    await press(view, button(dialog(view), 'Open the editor'))
    assert.equal(edited, 1)
  })
})

const mine = (over) => ({ id: ID, kind: 'venue', topic: 'region', state: 'open', record_label: 'Aurora Hall', record, proposed: { country: 'US', region: 'MA' }, other: null, note: null, source_url: null, created_at: '2027-01-20T12:00:00Z', answered_at: null, reason: null, ...over })

test('Your corrections: an open one can be taken back, a declined one says why, and a deleted record keeps its name without a link', async (t) => {
  let list = [mine(), mine({ id: OTHER, state: 'declined', reason: 'The city is right.', record: null, record_label: 'Gone Hall', answered_at: '2027-01-21T12:00:00Z' })]
  const taken = []
  const routes = {
    '/api/corrections': () => json({ corrections: list }),
    [`/api/corrections/${ID}`]: (init) => { taken.push(init.method); list = [mine({ state: 'withdrawn' }), list[1]]; return json({ status: 'withdrawn' }) },
  }
  const own = async () => ({ default: (await import(new URL('components/corrections/MyCorrections.tsx', root).href)).MyCorrections })
  await mount(t, own, routes, async (view) => {
    assert.match(view.text(), /Aurora Hall/)
    assert.match(view.text(), /The city is right\./)
    assert.ok(![...view.container.querySelectorAll('a')].some((link) => link.textContent.includes('Gone Hall')))
    await press(view, button(view.container, 'Take back'))
    assert.deepEqual(taken, [], 'it asks first')
    await press(view, button(dialog(view), 'Take back'))
    assert.deepEqual(taken, ['DELETE'])
    assert.match(view.text(), /Taken back/)
  })
})

const asked = (over) => ({
  id: ID, kind: 'venue', topic: 'region', state: 'open', record_label: 'Aurora Hall', record, gone: false, recycled: false, proposed: { country: 'US', region: 'MA' }, other: null,
  seen: { country: 'US', region: null }, current: { country: 'US', region: null }, met: false, created_at: '2027-01-20T12:00:00Z', answered_at: null, answered_by: null, reason: null,
  requests: [{ id: ID, name: 'Maya', username: 'maya', avatar_url: null, created_at: '2027-01-20T12:00:00Z', note: 'See the sign.', source_url: 'https://example.com/hall' }, { id: OTHER, name: 'Omar', username: null, avatar_url: null, created_at: '2027-01-20T13:00:00Z', note: null, source_url: null }], ...over,
})

test('the queue: two members with the same request are one row; the answer names what changed since; declining needs a reason', async (t) => {
  const answers = []
  let row = asked()
  const routes = { '/api/profile': json(adminProfile), '/api/admin/corrections': (init, url) => {
    if (init?.method === 'PATCH') { answers.push(JSON.parse(init.body)); return json({ status: answers.at(-1).state, answered: 2 }) }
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
    await type(view, dialog(view).querySelector('textarea, input'), 'The city is right.')
    await submit(view, dialog(view).querySelector('form'))
    assert.deepEqual(answers, [{ id: ID, state: 'declined', reason: 'The city is right.' }])
  })
  row = asked({ current: { country: 'CA', region: null } })
  await mount(t, queue, routes, async (view) => assert.match(view.text(), /Changed since/))
  row = asked({ gone: true, record: null, current: null })
  await mount(t, queue, routes, async (view) => {
    assert.match(view.text(), /gone|no longer exists/i)
    assert.ok(![...view.container.querySelectorAll('a')].some((link) => /correction=/.test(link.getAttribute('href') ?? '')), 'nothing to edit')
  })
})

test('Venue Management opened from a correction: the window has the proposal, and once the record is so the request is done by itself', async (t) => {
  let now = asked()
  const answers = [], saved = []
  const listed = { id: VENUE, slug: 'aurora-hall', name: 'Aurora Hall', city: 'Boston', address: null, image_url: null, region: null, country: 'US', show_count: 2, aliases: [], updated_at: '2027-01-01T00:00:00Z' }
  const routes = {
    '/api/profile': json(adminProfile),
    '/api/admin/corrections': (init) => {
      if (init?.method === 'PATCH') { answers.push(JSON.parse(init.body)); return json({ status: 'done', answered: 2 }) }
      return json({ kinds: ['venue'], total: 1, corrections: [now] })
    },
    '/api/venues/directory': json({ venues: [listed], total: 1, offset: 0, limit: 50 }),
    '/api/venues/held-badges': json({ held: [] }), '/api/venues/stamps': json({ venues: [] }),
    [`/api/venues/${VENUE}`]: json({ venue: { ...listed, time_zone: null } }),
    [`/api/venues/${VENUE}/region`]: (init) => { saved.push(JSON.parse(init.body)); now = asked({ current: { country: 'US', region: 'MA' }, met: true }); return json({ ok: true }) },
  }
  await mount(t, workspace('components/admin/VenueManagement.tsx', 'default', `/profile/settings/admin/venues?correction=${ID}`), routes, async (view) => {
    assert.match(view.text(), /Correction for Aurora Hall: Region or country/)
    assert.equal(field(dialog(view), 'Region').value, 'MA')
    assert.equal(field(dialog(view), 'Country').value, 'United States')
    assert.deepEqual(saved, [], 'opening it saves nothing')
    await submit(view, dialog(view).querySelector('form'))
    assert.deepEqual(saved, [{ region: 'MA', country: 'US' }])
    assert.deepEqual(answers, [{ id: ID, state: 'done', reason: null }])
    assert.match(view.text(), /The members who reported it are told/)
  }, {}, 1280)
})
