// Access Management (V2.3.6, FT-0407 and FT-0408): the page as a full administrator sees it, and its route. Who may do what is decided in the
// database (tests/db/features/feature-availability-database.mjs and "Permissions for single areas" in tests/db/baseline.test.mjs). Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, type } from '../helpers/ui/route-harness.mjs'

const MARA = '10000000-0000-4000-8000-000000000001', THEO = '10000000-0000-4000-8000-000000000002', AVA = '10000000-0000-4000-8000-000000000003', SARA = '10000000-0000-4000-8000-000000000004', AUDIT = '20000000-0000-4000-8000-000000000001'
const person = (id, name, extra = {}) => ({ id, name, username: name.toLowerCase(), avatar_url: null, active: true, ...extra })
const feature = (id, label, extra = {}) => ({ feature: id, label, audit_id: AUDIT, audience: 'nobody', selectable: id !== 'explore', changed_at: null, changed_by: null, selected: [], part_of: null, ...extra })
const MEMBERS = Array.from({ length: 30 }, (_, n) => person(`30000000-0000-4000-8000-0000000000${String(n + 10)}`, `Guest ${n + 10}`))
const status = (extra = {}) => ({
  members: 24, accounts: 33, revision: 'seen-1', previews: [], grantable: ['badges.manage', 'badges.revoke'],
  features: [feature('journal', 'Journal cards', { part_of: 'studio' }), feature('studio', 'Studio', { selected: [{ ...person(MARA, 'Mara'), given_at: '2027-01-12T12:00:00Z' }] }), feature('ticket_stubs', 'Ticket stubs', { part_of: 'studio', audience: 'everyone' }), feature('dream_festivals', 'Dream festivals', { part_of: 'studio', audience: 'everyone' }), feature('venue_guides', 'Venue guides'), feature('explore', 'Explore Show Tracker', { audience: 'everyone' })],
  administrators: [person(AVA, 'Ava')], people: [{ ...person(MARA, 'Mara'), permissions: [{ permission: 'badges.manage', given_at: '2027-01-12T12:00:00Z', given_by: 'Ava' }] }], ...extra,
})

/** `answers`: what a PATCH gets, in order; without one it is accepted. */
async function open(t, address, start, run, answers = []) {
  globalThis.routeStatesToasts = []
  const sent = [], asked = [], state = { now: start }
  const everybody = [person(MARA, 'Mara'), person(THEO, 'Theo'), person(AVA, 'Ava'), person(SARA, 'Sara', { active: false }), ...MEMBERS.slice(0, -1)]
  const route = (init, url) => {
    if (init?.method === 'PATCH') { sent.push(JSON.parse(init.body)); return answers.length ? answers.shift() : json({ status: 'updated' }) }
    if (url.searchParams.has('find')) {
      const text = url.searchParams.get('find'), offset = Number(url.searchParams.get('offset')), found = everybody.filter(({ name }) => name.toLowerCase().includes(text.toLowerCase()))
      asked.push(`${text}@${offset}`)
      return json({ people: found.slice(offset, offset + 25), total: found.length })
    }
    if (url.searchParams.has('member')) return [THEO, MARA].includes(url.searchParams.get('member')) ? json({ person: everybody.find(({ id }) => id === url.searchParams.get('member')) }) : json({ error: 'no' }, 404)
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
    const nameOf = (node) => (node.getAttribute('aria-label') ?? node.textContent).trim()
    const button = (name, within = document) => [...within.querySelectorAll('button, [role="radio"]')].find((node) => nameOf(node) === name)
    const press = async (name, within) => { const node = button(name, within); assert.ok(node, `"${name}" in ${document.body.textContent.slice(0, 1500)}`); await act(async () => node.click()); await view.settle() }
    const dialog = () => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].at(-1) ?? null
    const row = (label) => [...document.querySelectorAll('.access-row')].find((node) => node.querySelector('.access-name > span').textContent === label)
    /** What the button of a feature's setting says, and what stands under its name. */
    const setting = (label) => nameOf(row(label).querySelector('.access-state')).slice(label.length + 2)
    const limit = (label) => row(label).querySelector('.access-name small')?.textContent ?? null
    const menu = async (trigger) => { await act(async () => { trigger.focus(); trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) }); await view.settle(); return document.querySelector('[role="menu"]') }
    const pick = async (item) => { assert.ok(item, `an item in ${document.querySelector('[role="menu"]')?.textContent}`); await act(async () => item.click()); await view.settle() }
    const items = () => [...document.querySelectorAll('[role^="menuitem"]')]
    const choose = async (label, choice) => { await menu(row(label).querySelector('.access-state')); await pick(items().find((node) => node.textContent.startsWith(choice))) }
    const tick = async (name) => { await act(async () => [...dialog().querySelectorAll('label')].find((node) => node.textContent.includes(name)).querySelector('input').click()); await view.settle() }
    const switchOf = (label) => document.querySelector(`[role="switch"][aria-label="${label}"]`)
    const toggle = async (label) => { await act(async () => (switchOf(label) ?? document.querySelector(`input[aria-label="${label}"]`)).click()); await view.settle() }
    const show = async (name) => { const node = [...document.querySelectorAll('[role="tab"], [role="radio"], button, label')].find((one) => one.textContent === name); await act(async () => { node.dispatchEvent(new view.window.MouseEvent('mousedown', { bubbles: true, button: 0 })); node.click() }); await view.settle() }
    const text = () => document.body.textContent
    const bar = () => document.querySelector('.access-bar')?.textContent ?? ''
    const personRow_ = (id) => document.querySelector(`[data-person="${id}"]`)
    const openPerson = async (id) => { await act(async () => personRow_(id).click()); await view.settle() }
    await run({ view, document, sent, asked, state, button, press, dialog, row, setting, limit, menu, pick, items, choose, tick, switchOf, toggle, show, text, bar, personRow: personRow_, openPerson, toasts: globalThis.routeStatesToasts })
  })
}

const withStudio = (audience, more = {}) => status({ features: status().features.map((one) => (one.feature === 'studio' ? { ...one, audience } : { ...one, ...more[one.feature] })) })

test('Features: grouped, each with its setting; what keeps a part from members stands under its name, and its setting stays in reach', async (t) => {
  await open(t, '', status(), async ({ view, document, setting, limit, row, bar, menu }) => {
    assert.deepEqual([...document.querySelectorAll('.access-group > h3')].map((node) => node.textContent), ['Creative', 'Shows', 'General'], 'a group without a feature is not there')
    assert.deepEqual(['Studio', 'Journal cards', 'Ticket stubs', 'Venue guides', 'Explore Show Tracker'].map(setting), ['Off', 'Off', 'Everyone', 'Off', 'Everyone'], 'the setting, not what comes of it')
    assert.deepEqual(['Studio', 'Journal cards', 'Ticket stubs', 'Dream festivals', 'Explore Show Tracker'].map(limit), [null, null, 'Unavailable while Studio is off', 'Unavailable while Studio is off', null])
    assert.equal(document.querySelectorAll('.access-row[data-part]').length, 3)
    assert.equal(row('Ticket stubs').querySelector('.access-state').disabled, false)
    assert.match((await menu(row('Ticket stubs').querySelector('.access-state'))).textContent, /^Unavailable while Studio is off\. This setting is kept either way\.OffHidden from all members/)
    assert.equal(bar(), '', 'nothing is unsaved')
    assert.equal(view.text().match(/Everyone/g).length, 4, 'three settings and one filter')
  })
})

test('the filters are about the setting; what another feature limits is a filter of its own', async (t) => {
  await open(t, '', status(), async ({ document, press }) => {
    const shown = () => [...document.querySelectorAll('.access-name > span')].map((node) => node.textContent)
    await press('Everyone3')
    assert.deepEqual(shown(), ['Ticket stubs', 'Dream festivals', 'Explore Show Tracker'])
    assert.match(document.querySelector('.access-name small').textContent, /^Part of Studio\. Unavailable while Studio is off$/, 'without its feature above it says what it belongs to')
    await press('Limited by another feature2')
    assert.deepEqual(shown(), ['Ticket stubs', 'Dream festivals'])
    await press('Off3')
    assert.deepEqual(shown(), [])
    await press('Show all')
    assert.equal(shown().length, 6)
  })
  await open(t, '', withStudio('everyone'), async ({ text }) => assert.doesNotMatch(text(), /Limited by another feature/))
})

test('a feature opens from the address: its setting, who has it, what stays and what stops, and its history', async (t) => {
  await open(t, '?feature=journal', withStudio('selected', { journal: { audience: 'everyone' } }), async ({ dialog, press, view }) => {
    const said = dialog().textContent
    assert.match(said, /^Journal cardsPrivate cards with photos and notes/)
    assert.match(said, /AvailabilityEveryone.*Who has access1 of 24 membersLimited to members with Studio.*Part ofStudio/)
    assert.match(said, /When turned offCards and photos are kept\..*Scheduled cleanup of unused photos continues\./)
    assert.doesNotMatch(said, /\b(S1|S2|S7|V4)\b|required check/i, 'no development check is part of the product')
    assert.ok(dialog().querySelector(`a[href="/profile/settings/admin/audit?entity=${AUDIT}"]`))
    await press('Studio', dialog())
    assert.equal(new URL(view.window.location.href).search, '?feature=studio')
    assert.match(dialog().textContent, /Selected membersMMara/)
    await press('Done', dialog())
    assert.equal(dialog(), null)
  })
  await open(t, '?feature=explore', status(), async ({ dialog, menu, items }) => {
    await menu(dialog().querySelector('.access-state'))
    assert.deepEqual(items().map((node) => node.firstChild.nextSibling?.firstChild.textContent ?? node.textContent.match(/^(Off|Everyone)/)[0]), ['Off', 'Everyone'], 'Explore has two settings')
  })
})

test('choosing changes nothing: changes are collected, counted and marked, and Discard forgets them', async (t) => {
  await open(t, '', status(), async ({ document, sent, choose, bar, press, setting, row, dialog }) => {
    await choose('Venue guides', 'Everyone')
    assert.match(bar(), /^1 unsaved change/)
    assert.equal(setting('Venue guides'), 'Everyone, unsaved')
    assert.match(row('Venue guides').textContent, /Unsaved, was Off/)
    await choose('Explore Show Tracker', 'Off')
    assert.match(bar(), /^2 unsaved changes/)
    await choose('Explore Show Tracker', 'Everyone')
    assert.match(bar(), /^1 unsaved change/, 'back to how it was is no change')
    assert.deepEqual([sent, dialog()], [[], null])
    assert.equal(document.documentElement.dataset.unsavedChanges, 'true', 'the browser asks before the page is closed')
    await press('Discard')
    assert.deepEqual([bar(), setting('Venue guides'), sent, document.documentElement.dataset.unsavedChanges], ['', 'Off', [], undefined])
  })
})

test('leaving with unsaved changes asks first; changing between the two views does not, and keeps them', async (t) => {
  globalThis.routeStatesPushed = []
  await open(t, '', status(), async ({ view, document, choose, press, dialog, bar, show }) => {
    await choose('Venue guides', 'Everyone')
    await show('People'); assert.equal(dialog(), null); await show('Features')
    assert.match(bar(), /^1 unsaved change/)
    const link = document.createElement('a'); link.href = '/profile'; document.body.append(link)
    const go = async () => { await act(async () => link.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true }))); await view.settle() }
    await go()
    assert.match(dialog().textContent, /Discard changes\?/)
    await press('Keep editing', dialog())
    assert.deepEqual([globalThis.routeStatesPushed.includes('/profile'), dialog()], [false, null])
    assert.match(bar(), /^1 unsaved change/)
    await go(); await press('Discard', dialog())
    assert.ok(globalThis.routeStatesPushed.includes('/profile'))
  })
})

test('Save shows what every change means for whom; Cancel leaves everything, and only the confirmation sends all of it as one', async (t) => {
  const start = withStudio('everyone', { journal: { audience: 'selected', selected: [{ ...person(MARA, 'Mara'), given_at: '2027-01-12T12:00:00Z' }] } })
  await open(t, '', start, async ({ document, sent, state, press, dialog, choose, toasts, bar, setting }) => {
    await choose('Studio', 'Off'); await choose('Venue guides', 'Everyone')
    assert.equal(setting('Journal cards'), 'Selected (1)', 'a part keeps its own setting')
    await press('Save changes')
    const said = dialog().textContent
    assert.match(said, /^Save 2 changes\?Changes apply immediately\. No member data is deleted\./)
    assert.match(said, /Studiofrom Everyone to OffAll 24 members lose access\.Also removes access to Journal cards \(Mara\)\. Also removes access to Ticket stubs and Dream festivals\. Their settings are kept\.Scheduled cleanup of unused photos continues\./)
    assert.match(said, /Venue guidesfrom Off to EveryoneAll 24 members get access\./)
    assert.equal(document.activeElement.textContent, 'Cancel', 'an Enter too many confirms nothing')
    assert.deepEqual(sent, [])
    await press('Cancel', dialog())
    assert.deepEqual([sent, dialog()], [[], null])
    assert.match(bar(), /^2 unsaved changes/)
    globalThis.routeStatesRefreshed = 0
    await press('Save changes')
    state.now = { ...start, revision: 'seen-2', features: start.features.map((one) => (one.feature === 'studio' ? { ...one, audience: 'nobody' } : one.feature === 'venue_guides' ? { ...one, audience: 'everyone' } : one)) }
    await press('Save changes', dialog())
    assert.deepEqual(sent, [{ change: 'features', revision: 'seen-1', changes: [{ feature: 'studio', audience: 'nobody' }, { feature: 'venue_guides', audience: 'everyone' }] }])
    assert.equal(toasts.at(-1).title, '2 changes saved')
    assert.deepEqual([bar(), dialog(), globalThis.routeStatesRefreshed, setting('Journal cards')], ['', null, 1, 'Selected (1)'], 'the navigation is read again at once')
  })
})

test('members are selected in one window: nothing is given before saving, an empty list cannot be, and who comes and goes is said by name', async (t) => {
  await open(t, '', withStudio('selected'), async ({ sent, press, dialog, tick, setting, menu, row, items, pick, button }) => {
    await menu(row('Studio').querySelector('.access-state'))
    await pick(items().find((node) => node.textContent === 'Edit members (1)'))
    await tick('Mara')
    assert.match(dialog().textContent, /0 selected/)
    assert.equal(button('Done', dialog()).disabled, true)
    await tick('Theo')
    await press('Done', dialog())
    assert.equal(setting('Studio'), 'Selected (1), unsaved')
    assert.deepEqual(sent, [], 'nobody has it yet')
    await press('Save changes')
    assert.match(dialog().textContent, /Save 1 change\?/)
    assert.match(dialog().textContent, /Mara loses access\. Theo gets access\./)
    await press('Save changes', dialog())
    assert.deepEqual(sent, [{ change: 'features', revision: 'seen-1', changes: [{ feature: 'studio', add: [THEO], remove: [MARA] }] }])
  })
  await open(t, '', status(), async ({ choose, press, dialog, setting, bar }) => {
    await choose('Studio', 'Selected members')
    assert.match(dialog().textContent, /1 selected/, 'the list it had before it was turned off')
    await press('Cancel', dialog())
    assert.deepEqual([setting('Studio'), bar()], ['Off', ''], 'cancelling the window changes nothing')
  })
})

test('"Preview for me" is a setting like the others: saved with them, seen by nobody else, and a part brings Studio along', async (t) => {
  await open(t, '', withStudio('nobody', { ticket_stubs: { audience: 'nobody' } }), async ({ sent, choose, press, dialog, bar }) => {
    await choose('Ticket stubs', 'Preview for me')
    assert.match(bar(), /^2 unsaved changes/)
    await press('Save changes')
    assert.match(dialog().textContent, /Ticket stubsfrom Off to Preview for meOnly you can see it\./)
    await press('Save changes', dialog())
    assert.deepEqual(sent, [{ change: 'features', revision: 'seen-1', changes: [{ feature: 'studio', preview: true }, { feature: 'ticket_stubs', preview: true }] }])
  })
})

test('with every part off the page says that Studio is hidden', async (t) => {
  const off = { audience: 'nobody' }
  await open(t, '', withStudio('everyone', { ticket_stubs: off, dream_festivals: off }), async ({ limit }) => assert.equal(limit('Studio'), 'Hidden while none of its features are available'))
  await open(t, '', withStudio('everyone', { ticket_stubs: off }), async ({ limit }) => assert.equal(limit('Studio'), null))
})

test('somebody else changed something meanwhile: nothing of it is saved, the newest state is shown, and the own changes stand on top of it', async (t) => {
  const answers = [json({ error: 'Someone else changed this.', stale: true }, 409)]
  await open(t, '', status(), async ({ state, choose, press, dialog, bar, sent, setting }) => {
    await choose('Venue guides', 'Everyone'); await choose('Explore Show Tracker', 'Off')
    await press('Save changes')
    // The other administrator turned Explore off too, and Studio on.
    state.now = { ...status({ revision: 'seen-2' }), features: status().features.map((one) => (one.feature === 'explore' ? { ...one, audience: 'nobody' } : one.feature === 'studio' ? { ...one, audience: 'everyone' } : one)) }
    await press('Save changes', dialog())
    assert.equal(dialog(), null, 'what was confirmed was another state: it is asked again')
    assert.equal(setting('Studio'), 'Everyone')
    assert.match(bar(), /^1 unsaved changeSomeone else changed feature availability, so nothing was saved\. Review the latest settings and save again\./, 'what the other did as well is no change any more')
    await press('Save changes'); await press('Save changes', dialog())
    assert.deepEqual(sent.at(-1), { change: 'features', revision: 'seen-2', changes: [{ feature: 'venue_guides', audience: 'everyone' }] })
  }, answers)
})

test('without an answer the page shows what is saved now, and keeps what is not', async (t) => {
  await open(t, '', status(), async ({ state, choose, press, dialog, bar, setting }) => {
    await choose('Venue guides', 'Everyone'); await press('Save changes')
    // It went through, and only the answer was lost.
    state.now = status({ revision: 'seen-2', features: status().features.map((one) => (one.feature === 'venue_guides' ? { ...one, audience: 'everyone' } : one)) })
    await press('Save changes', dialog())
    assert.match(bar(), /^No unsaved changesSomething went wrong\. Try again\./)
    assert.equal(setting('Venue guides'), 'Everyone', 'nothing is left to save')
  }, [json({ error: 'Something went wrong. Try again.' }, 500)])
})

test('People: both lists are closed and counted, members are read only when asked for and a page at a time, and a search opens by itself', async (t) => {
  await open(t, '?tab=people', status(), async ({ view, document, asked, press, personRow, button }) => {
    const heads = [...document.querySelectorAll('.access-people .disclosure-trigger')]
    assert.deepEqual(heads.map((node) => [node.textContent, node.getAttribute('aria-expanded')]), [['Administrators2', 'false'], ['Members31', 'false']])
    assert.deepEqual(asked, [], 'no member is read for a closed list')
    await act(async () => heads[1].click()); await view.settle()
    assert.deepEqual(asked, ['@0'])
    assert.ok(personRow(THEO))
    assert.equal(document.querySelectorAll('.access-people-groups .disclosure:last-child [data-person]').length, 23, 'administrators are not listed twice')
    await press('Show more8 left')
    assert.deepEqual(asked, ['@0', '@25'])
    assert.equal(button('Show more'), undefined)
    await type(view, document.querySelector('.access-people input'), 'the')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 260)) }); await view.settle()
    assert.deepEqual([...document.querySelectorAll('.access-people-list [data-person]')].map((node) => node.dataset.person), [THEO], 'shown at once, without a list to open')
    assert.equal(asked.at(-1), 'the@0')
    await type(view, document.querySelector('.access-people input'), 'nobody like this')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 260)) }); await view.settle()
    assert.match(view.text(), /No members found\./)
  })
})

test('People: a member opens to switches and a save that names what was seen; the list gives way and comes back', async (t) => {
  await open(t, '?tab=people', status(), async ({ view, document, sent, press, switchOf, toggle, dialog, state, openPerson, bar, menu, items, pick, personRow }) => {
    await act(async () => document.querySelector('.access-people .disclosure-trigger').click()); await view.settle()
    assert.match(personRow(MARA).textContent, /MaraSecret badges/)
    await openPerson(MARA)
    assert.equal(new URL(view.window.location.href).search, `?tab=people&member=${MARA}`)
    assert.equal(document.activeElement.textContent, 'Mara', 'the focus goes to the person')
    assert.equal(document.querySelector('.access-people').hasAttribute('data-open'), true, 'a phone shows the person instead of the list')
    assert.equal(bar(), '')
    await toggle('Revoke secret badges')
    assert.match(bar(), /^Unsaved changes for Mara/)
    await toggle('Manage secret badges')
    assert.equal(document.querySelector('input[aria-label="Revoke secret badges"]'), null, 'the additional permission goes with the ordinary one')
    await press('Save changes')
    assert.match(dialog().textContent, /Update Mara’s access\?Mara will no longer have access to Administration\.RemovingManage secret badges/)
    await press('Cancel', dialog())
    await press('Discard')
    assert.equal(switchOf('Manage secret badges').getAttribute('aria-checked'), 'true')
    await toggle('Revoke secret badges')
    await press('Save changes')
    assert.deepEqual(sent, [], 'it is confirmed first')
    await press('Save changes', dialog())
    assert.deepEqual(sent, [{ change: 'permissions', member: MARA, permissions: ['badges.manage', 'badges.revoke'], expected: ['badges.manage'] }])
    await menu(document.querySelector('button[aria-label="More actions for Mara"]'))
    await pick(items().find((node) => node.textContent === 'Remove all administrative access'))
    state.now = status({ people: [] })
    await press('Save changes', dialog())
    assert.deepEqual(sent.at(-1), { change: 'permissions', member: MARA, permissions: [], expected: ['badges.manage'] })
    await press('All people')
    assert.equal(new URL(view.window.location.href).search, '?tab=people')
  })
})

test('People: a member without a permission gets one by a preset; giving an area with corrections says what comes with it', async (t) => {
  await open(t, `?tab=people&member=${THEO}`, status({ grantable: ['shows.manage', 'badges.manage', 'badges.revoke'] }), async ({ view, document, sent, press, dialog, button, menu, items, pick }) => {
    assert.match(view.text(), /Theo@theo · Member|Theo@theo/)
    await menu(button('Apply preset'))
    assert.ok(items().length > 0)
    await pick(items().find((node) => /Secret badges/.test(node.textContent)))
    assert.deepEqual(sent, [], 'nothing is given before saving')
    await act(async () => document.querySelector('[role="switch"][aria-label="Manage shows"]').click()); await view.settle()
    await press('Save changes')
    assert.match(dialog().textContent, /Includes reviewing corrections for these areas, with the names of the members who sent them\./)
    await press('Save changes', dialog())
    assert.equal(sent.length, 1)
    assert.deepEqual([sent[0].member, sent[0].expected, sent[0].permissions.includes('shows.manage'), sent[0].permissions.includes('badges.manage')], [THEO, [], true, true])
  })
})

test('People: "Change history" asks first while something is not saved, and leaves at once otherwise', async (t) => {
  await open(t, `?tab=people&member=${MARA}`, status(), async ({ press, dialog, button, menu, items, pick, toggle, text }) => {
    const history = async () => { await menu(button('More actions for Mara')); await pick(items().find((node) => node.textContent === 'Change history')) }
    globalThis.routeStatesPushed = []
    await toggle('Revoke secret badges')
    await history()
    assert.deepEqual(globalThis.routeStatesPushed, [])
    assert.match(dialog().textContent, /Discard changes\?/)
    await press('Keep editing', dialog())
    assert.match(text(), /Unsaved changes for Mara/)
    await history()
    await press('Discard', dialog())
    assert.deepEqual(globalThis.routeStatesPushed, [`/profile/settings/admin/audit?entity=${MARA}`])
  })
  await open(t, `?tab=people&member=${MARA}`, status(), async ({ button, menu, items, pick, dialog }) => {
    globalThis.routeStatesPushed = []
    await menu(button('More actions for Mara')); await pick(items().find((node) => node.textContent === 'Change history'))
    assert.deepEqual([globalThis.routeStatesPushed.length, dialog()], [1, null])
  })
})

test('People: a draft on a newer state undoes nothing somebody else did, and one that has come true is no change any more', async (t) => {
  const grantable = ['shows.manage', 'venues.manage', 'badges.manage', 'badges.revoke'], given = (...list) => [{ ...person(MARA, 'Mara'), permissions: list.map((permission) => ({ permission, given_at: '2027-01-12T12:00:00Z', given_by: 'Ava' })) }]
  await open(t, `?tab=people&member=${MARA}`, status({ grantable }), async ({ document, sent, state, press, dialog, choose, show, toggle, openPerson, bar }) => {
    await toggle('Manage shows')
    // Another administrator takes the badges away and gives the venues; saving a feature reads the state again.
    state.now = status({ grantable, people: given('venues.manage') })
    await show('Features'); await choose('Venue guides', 'Everyone'); await press('Save changes'); await press('Save changes', dialog())
    await show('People')
    if (!document.querySelector('.access-person')) await openPerson(MARA)
    await press('Save changes')
    assert.match(dialog().textContent, /AddingManage shows/)
    assert.doesNotMatch(dialog().textContent, /badges|venues|Removing/)
    await press('Save changes', dialog())
    assert.deepEqual([sent.at(-1).permissions.toSorted(), sent.at(-1).expected], [['shows.manage', 'venues.manage'], ['venues.manage']])
    await toggle('Manage secret badges')
    state.now = status({ grantable, people: given('badges.manage', 'venues.manage', 'shows.manage') })
    await show('Features'); await choose('Venue guides', 'Everyone'); await press('Save changes'); await press('Save changes', dialog())
    assert.equal(document.documentElement.dataset.unsavedChanges, undefined, 'nothing is left to save')
    assert.equal(bar(), '')
  })
})

test('People: saving one member leaves no draft of another that has come true meanwhile', async (t) => {
  const grantable = ['shows.manage', 'badges.manage', 'badges.revoke'], given = (id, name, ...list) => ({ ...person(id, name), permissions: list.map((permission) => ({ permission, given_at: '2027-01-12T12:00:00Z', given_by: 'Ava' })) })
  await open(t, `?tab=people&member=${THEO}`, status({ grantable }), async ({ document, state, press, dialog, toggle, openPerson, bar }) => {
    await toggle('Manage shows')
    await press('All people'); await openPerson(MARA)
    await toggle('Manage shows')
    state.now = status({ grantable, people: [given(MARA, 'Mara', 'badges.manage', 'shows.manage'), given(THEO, 'Theo', 'shows.manage')] })
    await press('Save changes'); await press('Save changes', dialog())
    assert.equal(document.documentElement.dataset.unsavedChanges, undefined, 'nothing is left to save')
    assert.equal(bar(), '')
  })
})

test('People: when somebody else changed the same member, nothing is saved and the newest state is shown', async (t) => {
  await open(t, `?tab=people&member=${MARA}`, status(), async ({ sent, state, press, dialog, toggle, switchOf, text }) => {
    await toggle('Revoke secret badges')
    await press('Save changes')
    state.now = status({ people: [] })
    await press('Save changes', dialog())
    assert.equal(sent.length, 1)
    assert.equal(dialog(), null)
    assert.match(text(), /Someone else changed this/)
    assert.equal(switchOf('Manage secret badges').getAttribute('aria-checked'), 'false')
  }, [json({ error: 'Someone else changed this. Review the latest version and try again.', stale: true }, 409)])
})

test('members are selected in one window: who is suspended is marked and cannot be added', async (t) => {
  await open(t, '', status(), async ({ dialog, choose }) => {
    await choose('Venue guides', 'Selected members')
    const input = (name) => [...dialog().querySelectorAll('label')].find((node) => node.textContent.includes(name)).querySelector('input')
    assert.match(dialog().textContent, /SaraSuspended/)
    assert.equal(input('Sara').disabled, true)
    assert.equal(input('Theo').disabled, false)
  })
  // Who was on the list can be put back after a press too many.
  const suspended = person(SARA, 'Sara', { active: false }), start = status()
  start.features = start.features.map((one) => (one.feature === 'venue_guides' ? { ...one, audience: 'selected', selected: [suspended, person(THEO, 'Theo')] } : one))
  await open(t, '', start, async ({ dialog, choose, tick }) => {
    await choose('Venue guides', 'Selected members')
    const sara = () => [...dialog().querySelectorAll('label')].find((node) => node.textContent.includes('Sara')).querySelector('input')
    await tick('Sara')
    assert.deepEqual([sara().checked, sara().disabled], [false, false])
    await tick('Sara')
    assert.equal(sara().checked, true)
  })
})

test('People: which features a member has not, and why; the rest on request', async (t) => {
  await open(t, `?tab=people&member=${THEO}`, status(), async ({ document, press, view }) => {
    const listed = () => [...document.querySelectorAll('.access-links button')].map((node) => node.textContent)
    assert.deepEqual(listed(), ['Journal cardsOff for everyone', 'StudioOff for everyone', 'Ticket stubsNo access to Studio', 'Dream festivalsNo access to Studio', 'Venue guidesOff for everyone'])
    assert.match(view.text(), /1 of 6 available/)
    await press('Show all features')
    assert.equal(listed().at(-1), 'Explore Show TrackerAvailable')
    await act(async () => document.querySelectorAll('.access-links button')[1].click()); await view.settle()
    assert.equal(new URL(view.window.location.href).search, '?feature=studio')
  })
})

test('People: a full administrator has no switch, a removed member is said to be gone', async (t) => {
  await open(t, `?tab=people&member=${AVA}`, status(), async ({ view, document }) => {
    assert.match(view.text(), /Full administrators have access to every area\. This role can’t be changed here\./)
    assert.equal(document.querySelector('[role="switch"]'), null)
    assert.equal([...document.querySelectorAll('button')].some((node) => /preset|More actions/.test(node.getAttribute('aria-label') ?? node.textContent)), false)
  })
  await open(t, '?tab=people&member=10000000-0000-4000-8000-000000000009', status(), async ({ view }) => assert.match(view.text(), /Member not found/))
})

test('Access by area: who manages each area and who has its additional permission, also at the address the view had before', async (t) => {
  await open(t, '?tab=areas', status(), async ({ view, document }) => {
    const areas = document.querySelector('.access-areas')
    assert.match(areas.textContent, /Secret badges.*Mara.*Revoke badgesNo one/)
    assert.equal(areas.querySelectorAll('[role="row"]').length, 2, 'only areas whose permission is asked for')
    await act(async () => areas.querySelector('button').click()); await view.settle()
    assert.equal(new URL(view.window.location.href).search, `?tab=people&member=${MARA}`)
  })
})

test('an answer that cannot be read is said, and Try again reads once more', async (t) => {
  await open(t, '', null, async ({ view, state }) => {
    assert.match(view.text(), /Couldn’t load access/)
    state.now = status()
    await view.click('Try again')
    assert.match(view.text(), /Journal/)
  })
})
