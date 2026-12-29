// Access Management (V2.3.6, FT-0407 and FT-0408): the page as a full administrator sees it, and its route. Who may do what is decided in the
// database (tests/db/features/feature-availability-database.mjs and "Permissions for single areas" in tests/db/baseline.test.mjs). Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, selectTab, selectedTab, type } from '../helpers/ui/route-harness.mjs'

const MARA = '10000000-0000-4000-8000-000000000001', THEO = '10000000-0000-4000-8000-000000000002', AVA = '10000000-0000-4000-8000-000000000003', AUDIT = '20000000-0000-4000-8000-000000000001'
const person = (id, name, extra = {}) => ({ id, name, username: name.toLowerCase(), avatar_url: null, active: true, ...extra })
const feature = (id, label, extra = {}) => ({ feature: id, label, audit_id: AUDIT, audience: 'nobody', selectable: id !== 'explore', changed_at: null, changed_by: null, selected: [], requirements: [], ...extra })
const check = (code, passed) => ({ code, sentence: `Check ${code}`, passed_at: passed ? '2027-01-10T12:00:00Z' : null, passed_by: passed ? 'Ava' : null, note: passed ? 'Seen on the Preview' : null })
const status = (extra = {}) => ({
  members: 24, previews: [], grantable: ['badges.manage', 'badges.revoke'],
  features: [feature('journal', 'Journal', { requirements: [check('S1', false), check('S2', true)] }), feature('studio', 'Studio', { selected: [{ ...person(MARA, 'Mara'), given_at: '2027-01-12T12:00:00Z' }] }), feature('venue_guides', 'Venue guides'), feature('explore', 'Explore Show Tracker', { audience: 'everyone' })],
  administrators: [person(AVA, 'Ava')], people: [{ ...person(MARA, 'Mara'), permissions: [{ permission: 'badges.manage', given_at: '2027-01-12T12:00:00Z', given_by: 'Ava' }] }], ...extra,
})

/** `answers`: what a PATCH gets, in order; without one it is accepted. */
async function open(t, address, start, run, answers = []) {
  globalThis.routeStatesToasts = []
  const sent = [], state = { now: start }
  const route = (init, url) => {
    if (init?.method === 'PATCH') { sent.push(JSON.parse(init.body)); return answers.length ? answers.shift() : json({ status: 'updated' }) }
    if (url.searchParams.has('find')) return json({ people: [person(MARA, 'Mara'), person(THEO, 'Theo'), person(AVA, 'Ava')] })
    if (url.searchParams.has('member')) return url.searchParams.get('member') === THEO ? json({ person: person(THEO, 'Theo') }) : json({ error: 'no' }, 404)
    return state.now === null ? json({ error: 'no' }, 500) : json(state.now)
  }
  const load = async () => {
    window.history.replaceState(null, '', `/profile/settings/admin/access${address}`)
    const { AccessManagement } = await import(new URL('components/admin/AccessManagement.tsx', root).href)
    return { default: () => createElement(AccessManagement) }
  }
  await mount(t, load, { '/api/admin/access': route }, async (view) => {
    await view.settle()
    const document = view.window.document
    const button = (name, within = document) => [...within.querySelectorAll('button')].find((node) => (node.getAttribute('aria-label') ?? node.textContent).trim() === name)
    const press = async (name, within) => { const node = button(name, within); assert.ok(node, `"${name}" in ${document.body.textContent.slice(0, 1500)}`); await act(async () => node.click()); await view.settle() }
    const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]')
    const switchOf = (label) => [...document.querySelectorAll('[role="switch"]')].find((node) => document.getElementById(node.getAttribute('aria-labelledby'))?.textContent === label)
    const toggle = async (label) => { await act(async () => switchOf(label).click()); await view.settle() }
    const choose = async (label) => { await act(async () => [...document.querySelectorAll('.disclosure[data-open="true"] input[type="radio"]')].find((node) => node.closest('label').textContent.startsWith(label)).click()); await view.settle() }
    const panel = () => document.querySelector('.disclosure[data-open="true"]')
    await run({ view, document, sent, state, button, press, dialog, switchOf, toggle, choose, panel, toasts: globalThis.routeStatesToasts })
  })
}

test('Features: each with its state in words; one opens from the address', async (t) => {
  await open(t, '?feature=studio', status(), async ({ view, document, panel }) => {
    const heads = [...document.querySelectorAll('.disclosure-trigger')].map((node) => node.textContent)
    assert.match(heads[0], /^Journal.*Off for members, 1 check open$/)
    assert.match(heads[1], /^Studio.*Off for members$/)
    assert.match(heads[3], /^Explore Show Tracker.*Everyone$/)
    assert.match(panel().textContent, /^Studio/)
    assert.match(panel().textContent, /The list is kept\. It has no effect while nobody has it\./)
    assert.equal(selectedTab(view), 'Features')
  })
})

test('an audience changes only after a confirmation that says who gets it, with the audience that was seen', async (t) => {
  await open(t, '?feature=studio', status(), async ({ document, sent, state, press, dialog, choose, toasts }) => {
    await choose('Everyone')
    assert.deepEqual(sent, [], 'choosing asks first')
    assert.match(dialog().textContent, /Turn on Studio for everyone\?.*24 members get Studio in their Profile with their next page\. Each can hide it\./)
    await press('Cancel', dialog())
    assert.deepEqual(sent, [])
    assert.equal([...document.querySelectorAll('.disclosure[data-open="true"] input')].find((node) => node.checked).closest('label').textContent.startsWith('Nobody'), true)
    await choose('Selected members')
    assert.match(dialog().textContent, /Mara gets Studio in their Profile\./)
    state.now = status({ features: status().features.map((one) => (one.feature === 'studio' ? { ...one, audience: 'selected' } : one)) })
    await press('Turn on for 1 member', dialog())
    assert.deepEqual(sent, [{ change: 'audience', feature: 'studio', audience: 'selected', expected: 'nobody' }])
    assert.equal(toasts.at(-1).title, 'Studio is on for selected members')
    assert.equal(dialog(), null)
    await choose('Nobody')
    assert.match(dialog().textContent, /Turn off Studio\?.*1 member loses it with their next page\. Stubs and festivals are kept\./)
  })
})

test('while a check is open nobody can be given the feature; a check asks for a note', async (t) => {
  await open(t, '?feature=journal', status(), async ({ document, panel, sent, press, dialog, view, button }) => {
    const radio = (label) => [...panel().querySelectorAll('input[type="radio"]')].find((node) => node.closest('label').textContent.startsWith(label))
    assert.deepEqual([radio('Nobody').disabled, radio('Selected members').disabled, radio('Everyone').disabled], [false, true, true])
    assert.match(radio('Everyone').closest('label').textContent, /Not while a check is open: S1\./)
    await press('Record as passed: S1')
    assert.equal(button('Record as passed', dialog()).disabled, true, 'nothing without a note')
    await type(view, dialog().querySelector('input'), 'Restored a copy and compared it')
    await press('Record as passed', dialog())
    assert.deepEqual(sent, [{ change: 'check', feature: 'journal', code: 'S1', passed: true, note: 'Restored a copy and compared it' }])
    assert.ok(document.querySelector('a[href="/profile/settings/admin/audit?entity=' + AUDIT + '"]'), 'the way to its history')
  })
})

test('one member: added from a search that names who is on the list already, and taken off with one press', async (t) => {
  await open(t, '?feature=studio', status(), async ({ sent, press, dialog, toasts, panel }) => {
    await press('Remove Mara')
    await press('Add a member', panel())
    assert.match(dialog().textContent, /MaraOn the list/)
    await press('Add Theo', dialog())
    assert.deepEqual(sent, [{ change: 'member', feature: 'studio', member: MARA, given: false }, { change: 'member', feature: 'studio', member: THEO, given: true }])
    assert.equal(toasts.at(-1).description, 'It has no effect yet.')
  })
})

test('somebody else changed it: the refusal is said and the page shows the new state', async (t) => {
  const answers = [json({ error: 'Somebody changed this a moment ago. Look at it again.', stale: true }, 409)]
  await open(t, '?feature=venue_guides', status(), async ({ state, choose, press, dialog, document }) => {
    await choose('Everyone')
    state.now = status({ features: status().features.map((one) => (one.feature === 'venue_guides' ? { ...one, audience: 'everyone' } : one)) })
    await press('Turn on for 24 members', dialog())
    assert.match(dialog().textContent, /Somebody changed this a moment ago/)
    await press('Cancel', dialog())
    assert.match([...document.querySelectorAll('.disclosure-trigger')][2].textContent, /Everyone$/)
  }, answers)
})

test('People: administrators are information; a member opens to switches, sentences and a save that names what was seen', async (t) => {
  await open(t, '?tab=people', status(), async ({ view, document, sent, press, switchOf, toggle, button, dialog, state }) => {
    assert.match(view.text(), /Full administratorsEverything\. Changed only in the database\./)
    assert.match(view.text(), /MaraSecret badges/)
    await press('Open Mara')
    assert.equal(new URL(view.window.location.href).search, `?tab=people&member=${MARA}`)
    assert.equal(document.activeElement.textContent, 'Mara', 'the focus goes to the person')
    assert.match(view.text(), /Now MaraCan create secret badges.*Sees all secret badges, also those they have not earned\./)
    assert.equal(button('Save').disabled, true)
    await toggle('Revoke secret badges')
    assert.match(view.text(), /After saving, Mara.*Can take a secret badge away from everybody who has it/)
    await toggle('Manage secret badges')
    assert.equal(switchOf('Revoke secret badges').getAttribute('aria-checked'), 'false', 'the stronger one goes with the ordinary one')
    assert.equal(switchOf('Revoke secret badges').disabled, true)
    assert.match(view.text(), /Has what every member has, and no more\./)
    await press('Discard changes')
    await toggle('Revoke secret badges')
    await press('Save')
    assert.deepEqual(sent, [{ change: 'permissions', member: MARA, permissions: ['badges.manage', 'badges.revoke'], expected: ['badges.manage'] }])
    await press('Take away everything')
    state.now = status({ people: [] })
    await press('Take away', dialog())
    assert.deepEqual(sent.at(-1), { change: 'permissions', member: MARA, permissions: [], expected: ['badges.manage'] })
  })
})

test('People: somebody new is chosen by name, nothing is given before saving, and a full administrator is not offered', async (t) => {
  await open(t, '?tab=people', status(), async ({ view, sent, press, dialog, button, toggle }) => {
    await press('Add somebody')
    assert.match(dialog().textContent, /AvaFull administrator/)
    assert.equal(button('Choose Ava', dialog()), undefined)
    await press('Choose Theo', dialog())
    await view.settle()
    assert.match(view.text(), /Now TheoHas what every member has/)
    assert.deepEqual(sent, [])
    await press('Secret badges')
    await press('Save')
    assert.deepEqual(sent, [{ change: 'permissions', member: THEO, permissions: ['badges.manage'], expected: [] }])
    void toggle
  })
})

test('People: a full administrator has no switch, a removed member is said to be gone', async (t) => {
  await open(t, `?tab=people&member=${AVA}`, status(), async ({ view, document }) => {
    assert.match(view.text(), /Full administrator: everything\./)
    assert.equal(document.querySelector('[role="switch"]'), null)
  })
  await open(t, '?tab=people&member=10000000-0000-4000-8000-000000000009', status(), async ({ view }) => assert.match(view.text(), /does not exist any more/))
})

test('Areas: what each permission means and who has it; only areas whose permission is asked for', async (t) => {
  await open(t, '', status(), async ({ view, press, document }) => {
    await selectTab(view, 'Areas')
    assert.match(view.text(), /Manage secret badgesCan create.*Mara.*Revoke secret badgesCan take a secret badge away.*Nobody\./)
    assert.equal(document.querySelectorAll('.admin-cards > li').length, 1)
    await press('Mara, open')
    assert.equal(selectedTab(view), 'People')
  })
})

test('an answer that cannot be read is said, and Try again reads once more', async (t) => {
  await open(t, '', null, async ({ view, state }) => {
    assert.match(view.text(), /Could not read who has access/)
    state.now = status()
    await view.click('Try again')
    assert.match(view.text(), /Journal/)
  })
})
