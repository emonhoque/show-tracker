// Access Management (V2.3.6, FT-0407 and FT-0408): the page as a full administrator sees it, and its route. Who may do what is decided in the
// database (tests/db/features/feature-availability-database.mjs and "Permissions for single areas" in tests/db/baseline.test.mjs). Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, selectTab, selectedTab, type } from '../helpers/ui/route-harness.mjs'

const MARA = '10000000-0000-4000-8000-000000000001', THEO = '10000000-0000-4000-8000-000000000002', AVA = '10000000-0000-4000-8000-000000000003', AUDIT = '20000000-0000-4000-8000-000000000001'
const person = (id, name, extra = {}) => ({ id, name, username: name.toLowerCase(), avatar_url: null, active: true, ...extra })
const feature = (id, label, extra = {}) => ({ feature: id, label, audit_id: AUDIT, audience: 'nobody', selectable: id !== 'explore', changed_at: null, changed_by: null, selected: [], requirements: [], part_of: null, ...extra })
const check = (code, passed) => ({ code, sentence: `Check ${code}`, passed_at: passed ? '2027-01-10T12:00:00Z' : null, passed_by: passed ? 'Ava' : null, note: passed ? 'Seen on the Preview' : null })
const status = (extra = {}) => ({
  members: 24, revision: 'seen-1', previews: [], grantable: ['badges.manage', 'badges.revoke'],
  features: [feature('journal', 'Journal cards', { part_of: 'studio', requirements: [check('S1', false), check('S2', true)] }), feature('studio', 'Studio', { selected: [{ ...person(MARA, 'Mara'), given_at: '2027-01-12T12:00:00Z' }] }), feature('ticket_stubs', 'Ticket stubs', { part_of: 'studio', audience: 'everyone' }), feature('dream_festivals', 'Dream festivals', { part_of: 'studio', audience: 'everyone' }), feature('venue_guides', 'Venue guides'), feature('explore', 'Explore Show Tracker', { audience: 'everyone' })],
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
    const text = () => document.body.textContent
    const bar = () => document.querySelector('.access-bar')
    const openFeature = async (label) => { await act(async () => [...document.querySelectorAll('.disclosure-trigger')].find((node) => node.textContent.startsWith(label)).click()); await view.settle() }
    const toggle = async (label) => { await act(async () => switchOf(label).click()); await view.settle() }
    const choose = async (label) => { await act(async () => [...panel().querySelectorAll('input[type="radio"]')].find((node) => node.closest('label').textContent.startsWith(label)).click()); await view.settle() }
    const panel = () => [...document.querySelectorAll('.disclosure[data-open="true"]')].at(-1)
    await run({ view, document, sent, state, button, press, dialog, switchOf, toggle, choose, panel, text, bar, openFeature, toasts: globalThis.routeStatesToasts })
  })
}

const heads = (document) => [...document.querySelectorAll('.disclosure-trigger')].map((node) => node.textContent)
const withStudio = (audience, more = {}) => status({ features: status().features.map((one) => (one.feature === 'studio' ? { ...one, audience } : { ...one, ...more[one.feature] })) })

test('Features: grouped, each with its state in words; one opens from the address, a part inside what it belongs to', async (t) => {
  await open(t, '?feature=studio', status(), async ({ view, document, text, bar }) => {
    assert.deepEqual([...document.querySelectorAll('section[aria-labelledby^="access-group"] > h3')].map((node) => node.textContent), ['Things members make', 'Shows', 'Whole app'], 'a group without a feature is not there')
    for (const [label, state] of [['Studio', 'Off'], ['Journal cards', 'Off'], ['Ticket stubs', 'Everyone with Studio'], ['Dream festivals', 'Everyone with Studio'], ['Venue guides', 'Off'], ['Explore Show Tracker', 'Everyone']]) {
      assert.match(heads(document).find((head) => head.startsWith(label)), new RegExp(`${state}$`), label)
    }
    assert.equal(document.querySelectorAll('.disclosure .disclosure').length, 3, 'the three parts stand inside Studio')
    assert.match(text(), /The list is kept\. It has no effect while nobody has it\./)
    assert.match(text(), /Nobody has it, because Studio is off for members\./)
    assert.equal(bar().textContent, '', 'nothing is unsaved')
    assert.equal(selectedTab(view), 'Features')
  })
  await open(t, '?feature=dream_festivals', status(), async ({ document, panel }) => {
    assert.equal(document.querySelectorAll('.disclosure[data-open="true"]').length, 2)
    assert.match(panel().textContent, /^Dream festivals/)
  })
})

test('choosing changes nothing: changes are collected, counted and marked, and Discard forgets them', async (t) => {
  await open(t, '?feature=venue_guides', status(), async ({ document, sent, choose, bar, press, openFeature, button, dialog }) => {
    await choose('Everyone')
    assert.match(bar().textContent, /^1 change is not saved/)
    assert.match(heads(document).find((head) => head.startsWith('Venue guides')), /Not savedEveryone$/)
    await openFeature('Explore'); await choose('Off')
    assert.match(bar().textContent, /^2 changes are not saved/)
    await choose('Everyone')
    assert.match(bar().textContent, /^1 change is not saved/, 'back to how it was is no change')
    assert.deepEqual([sent, dialog()], [[], null])
    assert.equal(document.documentElement.dataset.unsavedChanges, 'true', 'the browser asks before the page is closed')
    await press('Discard')
    assert.equal(bar().textContent, '')
    assert.equal(button('Save'), undefined)
    assert.match(heads(document).find((head) => head.startsWith('Venue guides')), /Off$/)
    assert.deepEqual(sent, [])
    assert.equal(document.documentElement.dataset.unsavedChanges, undefined)
  })
})

test('leaving with unsaved changes asks first; changing between the three views does not, and keeps them', async (t) => {
  globalThis.routeStatesPushed = []
  await open(t, '?feature=venue_guides', status(), async ({ view, document, choose, press, dialog, bar }) => {
    await choose('Everyone')
    await selectTab(view, 'Areas'); assert.equal(dialog(), null); await selectTab(view, 'Features')
    assert.match(bar().textContent, /^1 change is not saved/)
    const link = document.createElement('a'); link.href = '/profile'; document.body.append(link)
    const go = async () => { await act(async () => link.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true }))); await view.settle() }
    await go()
    assert.match(dialog().textContent, /Discard unsaved changes\?/)
    await press('Keep editing', dialog())
    assert.deepEqual([globalThis.routeStatesPushed.includes('/profile'), dialog()], [false, null])
    assert.match(bar().textContent, /^1 change is not saved/)
    await go(); await press('Discard changes', dialog())
    assert.ok(globalThis.routeStatesPushed.includes('/profile'))
  })
})

test('Save shows what every change means for whom; Cancel leaves everything, and only the confirmation sends all of it as one', async (t) => {
  const start = withStudio('everyone', { journal: { requirements: [], audience: 'selected', selected: [{ ...person(MARA, 'Mara'), given_at: '2027-01-12T12:00:00Z' }] }, explore: { audience: 'everyone' } })
  await open(t, '?feature=studio', start, async ({ document, sent, state, press, dialog, choose, openFeature, toasts, bar, button }) => {
    const studio = [...document.querySelectorAll('.disclosure[data-open="true"]')][0]
    await act(async () => [...studio.querySelectorAll('input[type="radio"]')].find((node) => node.closest('label').textContent.startsWith('Off')).click())
    await openFeature('Venue guides'); await choose('Everyone')
    await press('Save')
    const said = dialog().textContent
    assert.match(said, /Save these 2 changes\?They take effect together, at once\. Nothing has changed yet\. Whoever loses a feature can no longer open its pages/)
    assert.match(said, /StudioFrom Everyone to OffAll 24 members lose it\./)
    assert.match(said, /Journal cardsMara loses it\. Its own setting stays: Selected members \(1\)\./)
    assert.match(said, /Ticket stubsAll 24 members lose it\. Its own setting stays: Everyone\./)
    assert.match(said, /Journal cards: The daily deletion of unused photos goes on/, 'what runs behind a part that goes along')
    assert.match(said, /Everything made in it is kept\./)
    assert.match(said, /Venue guidesFrom Off to EveryoneAll 24 members get it\./)
    assert.equal(document.activeElement.textContent, 'Cancel', 'an Enter too many confirms nothing')
    assert.deepEqual(sent, [])
    await press('Cancel', dialog())
    assert.deepEqual([sent, dialog()], [[], null])
    assert.match(bar().textContent, /^2 changes are not saved/)
    globalThis.routeStatesRefreshed = 0
    await press('Save')
    state.now = { ...start, revision: 'seen-2', features: start.features.map((one) => (one.feature === 'studio' ? { ...one, audience: 'nobody' } : one.feature === 'venue_guides' ? { ...one, audience: 'everyone' } : one)) }
    await press('Confirm all changes', dialog())
    assert.deepEqual(sent, [{ change: 'features', revision: 'seen-1', changes: [{ feature: 'studio', audience: 'nobody' }, { feature: 'venue_guides', audience: 'everyone' }].toSorted((a, b) => start.features.findIndex((f) => f.feature === a.feature) - start.features.findIndex((f) => f.feature === b.feature)) }])
    assert.equal(toasts.at(-1).title, '2 changes are saved')
    assert.deepEqual([bar().textContent, dialog(), button('Save'), globalThis.routeStatesRefreshed], ['', null, undefined, 1], 'the navigation is read again at once')
  })
})

test('a list is prepared first too: who comes on and off it is said by name, and an empty one cannot be saved', async (t) => {
  await open(t, '?feature=studio', status(), async ({ document, sent, press, dialog, choose, button, bar, panel }) => {
    const studio = () => [...document.querySelectorAll('.disclosure[data-open="true"]')][0]
    await press('Remove Mara', studio())
    assert.match(studio().textContent, /MaraNot saved Comes off the list/)
    await act(async () => [...studio().querySelectorAll('input[type="radio"]')].find((node) => node.closest('label').textContent.startsWith('Selected')).click())
    assert.match(bar().textContent, /Studio: add at least one member, or choose Off\./)
    assert.equal(button('Save').disabled, true)
    const add = [...studio().querySelectorAll('button')].find((node) => node.textContent === 'Add a member' && node.closest('.disclosure') === studio())
    await act(async () => add.click())
    assert.match(dialog().textContent, /MaraAdd|Mara/)
    await press('Add Theo', dialog())
    assert.deepEqual(sent, [], 'nobody has it yet')
    await press('Save')
    assert.match(dialog().textContent, /Save this change\?/)
    assert.match(dialog().textContent, /Theo gets it\./)
    assert.match(dialog().textContent, /On the list: Theo\.Off the list: Mara\./)
    await press('Confirm change', dialog())
    assert.deepEqual(sent, [{ change: 'features', revision: 'seen-1', changes: [{ feature: 'studio', audience: 'selected', add: [THEO], remove: [MARA] }] }])
    void choose; void panel
  })
})

test('"Preview for me" is a state like the others: saved with them, seen by nobody else, and a part brings Studio along', async (t) => {
  await open(t, '?feature=ticket_stubs', withStudio('nobody', { ticket_stubs: { audience: 'nobody' } }), async ({ sent, choose, press, dialog, bar }) => {
    await choose('Preview for me')
    assert.match(bar().textContent, /^2 changes are not saved/)
    await press('Save')
    assert.match(dialog().textContent, /You alone see it, on every device you are signed in on\./)
    assert.match(dialog().textContent, /Nothing changes for members\./)
    await press('Confirm all changes', dialog())
    assert.deepEqual(sent, [{ change: 'features', revision: 'seen-1', changes: [{ feature: 'studio', preview: true }, { feature: 'ticket_stubs', preview: true }] }])
  })
  await open(t, '?feature=explore', status(), async ({ panel }) => assert.deepEqual([...panel().querySelectorAll('input[type="radio"]')].map((node) => node.closest('label').firstElementChild.nextSibling.firstChild.textContent), ['Off', 'Everyone'], 'Explore has two states'))
})

test('while a check is open nobody can be given the feature; a check asks for a note', async (t) => {
  await open(t, '?feature=journal', status(), async ({ document, panel, sent, press, dialog, view, button }) => {
    const radio = (label) => [...panel().querySelectorAll('input[type="radio"]')].find((node) => node.closest('label').textContent.startsWith(label))
    assert.deepEqual(['Off', 'Preview', 'Selected', 'Everyone'].map((label) => radio(label).disabled), [false, false, true, true])
    assert.match(radio('Everyone').closest('label').textContent, /Not while a check is open: S1\./)
    await press('Record as passed: S1')
    assert.equal(button('Record as passed', dialog()).disabled, true, 'nothing without a note')
    await type(view, dialog().querySelector('input'), 'Restored a copy and compared it')
    await press('Record as passed', dialog())
    assert.deepEqual(sent, [{ change: 'check', feature: 'journal', code: 'S1', passed: true, note: 'Restored a copy and compared it' }])
    assert.ok(document.querySelector('a[href="/profile/settings/admin/audit?entity=' + AUDIT + '"]'), 'the way to its history')
  })
})

test('with every part off the page says that no member sees Studio', async (t) => {
  const off = { audience: 'nobody' }
  await open(t, '?feature=studio', withStudio('everyone', { ticket_stubs: off, dream_festivals: off }), async ({ text }) => assert.match(text(), /Nothing in Studio is on, so no member sees it\./))
  await open(t, '?feature=studio', withStudio('everyone', { ticket_stubs: off }), async ({ text }) => assert.doesNotMatch(text(), /Nothing in Studio is on/))
})

test('somebody else changed something meanwhile: nothing of it is saved, the newest state is shown, and the own changes stand on top of it', async (t) => {
  const answers = [json({ error: 'Somebody changed this a moment ago. Look at it again.', stale: true }, 409)]
  await open(t, '?feature=venue_guides', status(), async ({ document, state, choose, press, dialog, text, bar, sent, openFeature }) => {
    await choose('Everyone'); await openFeature('Explore'); await choose('Off')
    await press('Save')
    // The other administrator turned Explore off too, and Studio on.
    state.now = { ...status({ revision: 'seen-2' }), features: status().features.map((one) => (one.feature === 'explore' ? { ...one, audience: 'nobody' } : one.feature === 'studio' ? { ...one, audience: 'everyone' } : one)) }
    await press('Confirm all changes', dialog())
    assert.equal(dialog(), null, 'what was confirmed was another state: it is asked again')
    assert.match(text(), /Somebody else changed feature availability meanwhile, so nothing of yours was saved\. Your changes are still here/)
    assert.match(heads(document).find((head) => head.startsWith('Studio')), /Everyone$/)
    assert.match(bar().textContent, /^1 change is not saved/, 'what the other did as well is no change any more')
    await press('Save'); await press('Confirm change', dialog())
    assert.deepEqual(sent.at(-1), { change: 'features', revision: 'seen-2', changes: [{ feature: 'venue_guides', audience: 'everyone' }] })
  }, answers)
})

test('without an answer the page says what is saved now, and keeps what is not', async (t) => {
  await open(t, '?feature=venue_guides', status(), async ({ state, choose, press, dialog, text, bar }) => {
    await choose('Everyone'); await press('Save')
    // It went through, and only the answer was lost.
    state.now = status({ revision: 'seen-2', features: status().features.map((one) => (one.feature === 'venue_guides' ? { ...one, audience: 'everyone' } : one)) })
    await press('Confirm change', dialog())
    assert.match(text(), /Below is what is saved now, and what is not\./)
    assert.equal(bar().textContent, '', 'nothing is left to save')
  }, [json({ error: 'Something went wrong. Try again.' }, 500)])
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
