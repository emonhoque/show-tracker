// Set of the Night on the show page (FT-0391): under the lineup of a past show, quiet until there is something to show; the
// member's choice in a dialog of the sets they saw; everyone's current picks in lineup order with names, three sets first; a pick the
// lineup or the member's attendance no longer supports explained to its member alone. Rendered with the shared jsdom harness: the real
// page, stubbed fetch, no network. The rules themselves are checked on PostgreSQL in tests/db/features/set-of-the-night-*.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, failure, listShow } from '../helpers/ui/route-harness.mjs'

const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const HOUR = 3_600_000
const at = (hours) => new Date(Date.now() + hours * HOUR).toISOString()
const entry = (n, artist, more = {}) => ({ entry_id: id(900 + n), artist, position: n ? 'Support' : 'Headliner', spotify_id: '', spotify_url: '', ...more })
const LINEUP = [entry(0, 'Aurora Vale'), entry(1, 'Aurora Vale', { set_tag: 'Detox' }), entry(2, 'Glass Pilots', { b2b_group: 1 }), entry(3, 'Kestrel', { b2b_group: 1 }), entry(4, 'Lowtide Kids'), entry(5, 'Moth Choir')]
const set = (key, entries, tag = null) => ({ key, entryIds: entries.map((n) => id(900 + n)).sort(), artists: entries.map((n) => LINEUP[n].artist), tag, b2b: entries.length > 1 })
const SETS = [set('a', [0]), set('d', [1], 'Detox'), set('b2b:1', [2, 3]), set('l', [4]), set('m', [5])]
const who = (n, name, you = false) => ({ id: id(700 + n), name, username: null, avatarUrl: null, you })
const board = (more = {}) => ({ eligible: true, choices: SETS, mine: null, picks: [], ...more })
const showPage = (showId) => () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId }) }))
const past = (more = {}) => listShow(id(40), 'Northern Lights', '10', { date_time: at(-24 * 30), myStatus: 'going', show_artists: LINEUP, lineup_revision: 1, ...more })

const visit = (t, show, run, routes = {}, width = 390) => mount(t, showPage(show.id), {
  [`/api/shows/${show.id}`]: () => json(show), [`/api/shows/${show.id}/costs`]: json({ costs: [] }), [`/api/shows/${show.id}/presales`]: json({ presales: [] }),
  [`/api/shows/${show.id}/attendance`]: failure, ...routes,
}, run, {}, width)
const words = (node) => node?.textContent.replace(/\s+/g, ' ').trim()
/** Each set's row as "set | names", the names as the page writes them (the pictures' initials left out). */
const rows = (view) => [...view.container.querySelectorAll('.show-sotn-row')].map((row) =>
  `${words(row.querySelector('.show-sotn-set'))} | ${[...row.querySelectorAll('.show-sotn-members > li')].map((li) => words(li.querySelector('.member-identity-link')) + (li.querySelector('.show-sotn-you') ? ' (you)' : '')).join(', ')}`)
const dialog = (view) => view.window.document.querySelector('[role="dialog"]')
const press = async (view, label, within = dialog(view)) => {
  const button = [...within.querySelectorAll('button')].find((node) => words(node) === label)
  assert.ok(button, `no "${label}" in ${words(within)}`)
  await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) }); await view.settle()
}

test('A past show with no pick yet: one quiet line and a way to choose, inside the lineup section; nothing is required', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  await visit(t, show, async (view) => {
    const section = view.container.querySelector('.show-hero-bill .show-sotn')
    assert.ok(section, 'under the lineup')
    assert.equal(words(section.querySelector('h3')), 'Set of the Night')
    assert.match(words(section), /Nobody has picked one yet\. It’s optional/)
    assert.ok(!view.has('[role="dialog"]'), 'no dialog until asked')
    assert.ok(!/\d+ (votes?|points?)|★/.test(view.text()), 'no counts, points or stars')
    assert.equal(view.requests.filter((path) => path === url).length, 1, 'read once')
  }, { [url]: json(board()) })
})

test('Choosing: the dialog lists only the sets the member saw, one radio each, and saving shows the pick with their name', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  let sent = null
  const saved = board({ mine: { entryIds: SETS[2].entryIds, label: 'Glass Pilots b2b Kestrel', state: 'current', set: SETS[2] }, picks: [{ set: SETS[2], members: [who(1, 'Alex', true)] }] })
  await visit(t, show, async (view) => {
    await view.click('Choose yours')
    const radios = [...dialog(view).querySelectorAll('input[type="radio"]')]
    assert.equal(radios.length, 4, 'the set they did not see is not offered')
    assert.deepEqual([...dialog(view).querySelectorAll('.show-sotn-choice')].map(words), ['Aurora Vale', 'Aurora ValeDetox', 'Glass Pilots b2b Kestrel', 'Lowtide Kids'])
    assert.ok(radios.every((radio) => radio.name === radios[0].name), 'one group: one pick')
    assert.match(words(dialog(view)), /members who open this show can see your pick/)
    const save = [...dialog(view).querySelectorAll('button')].find((node) => words(node) === 'Save')
    assert.ok(save.disabled, 'nothing to save before a choice')
    await act(async () => { radios[2].click() })
    await press(view, 'Save')
    assert.deepEqual(sent, { entryIds: SETS[2].entryIds }, 'the entries of the back-to-back set, together')
    assert.equal(dialog(view), null)
    assert.deepEqual(rows(view), ['Glass Pilots b2b Kestrel | Alex (you)'])
    assert.equal(words(view.container.querySelector('.show-sotn-head button')), 'Change')
  }, { [url]: (init) => { if (init?.method === 'PUT') { sent = JSON.parse(init.body); return json(saved) } return json(board({ choices: SETS.slice(0, 4) })) } })
})

test('Everyone’s picks: lineup order, names, three sets first; a refused save says why and offers the sets as they are now', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  const picks = SETS.map((one, n) => ({ set: one, members: n === 2 ? [who(1, 'Alex'), who(2, 'Bea')] : [who(3 + n, `Member ${n}`)] }))
  let refused = false
  await visit(t, show, async (view) => {
    assert.deepEqual(rows(view), ['Aurora Vale | Member 0', 'Aurora ValeDetox | Member 1', 'Glass Pilots b2b Kestrel | Alex, Bea'])
    await view.click('Show all 5 sets')
    assert.equal(rows(view).length, 5)
    assert.equal(view.container.querySelector('.show-sotn-more').getAttribute('aria-expanded'), 'true')
    await view.click('Show fewer')
    assert.equal(rows(view).length, 3)
    await view.click('Choose yours')
    await act(async () => { dialog(view).querySelectorAll('input[type="radio"]')[4].click() })
    await press(view, 'Save')
    assert.match(words(dialog(view)), /The lineup changed while you were choosing/)
    assert.equal(dialog(view).querySelectorAll('input[type="radio"]').length, 4, 'the set that went is no longer offered')
    assert.ok(![...dialog(view).querySelectorAll('input[type="radio"]')].some((radio) => radio.checked), 'and no set is chosen for them')
  }, { [url]: (init) => {
    if (init?.method === 'PUT') { refused = true; return json({ error: 'The lineup changed while you were choosing. Your pick was not saved.', reason: 'lineup' }, 409) }
    return json(board({ picks, choices: refused ? SETS.slice(0, 4) : SETS }))
  } })
})

test('A pick the lineup no longer has: its member is told, sees how it read, and can remove it; nobody else is shown it', async (t) => {
  const show = past({ myStatus: 'not_going' })
  const url = `/api/shows/${show.id}/set-of-the-night`
  let removed = false
  const dormant = board({ eligible: false, choices: [], mine: { entryIds: [id(1)], label: 'Old Opener', state: 'lineup_changed', set: null } })
  await visit(t, show, async (view) => {
    const note = view.container.querySelector('.show-sotn-mine')
    assert.match(words(note), /Your pick: Old Opener\. The lineup changed/)
    assert.ok(!view.has('.show-sotn-head button'), 'no way to choose at a show they did not go to')
    await press(view, 'Remove', note)
    assert.ok(removed)
    assert.ok(!view.has('.show-sotn'), 'with nothing left to show, the section goes')
  }, { [url]: (init) => { if (init?.method === 'DELETE') { removed = true; return json(board({ eligible: false, choices: [] })) } return json(dormant) } })
})

test('A pick at a show that was cancelled after all: its member is told why it is hidden and that it can come back (FT-0293)', async (t) => {
  const show = past({ lifecycle_status: 'cancelled' })
  const off = board({ eligible: false, choices: [], mine: { entryIds: [id(1)], label: 'Aurora Vale', state: 'show_off', set: null } })
  await visit(t, show, async (view) => {
    assert.match(words(view.container.querySelector('.show-sotn-mine')), /Your pick: Aurora Vale\. This show was postponed or cancelled.*back if the show takes place after all/)
    assert.ok(!view.has('.show-sotn-head button'), 'nothing to choose')
  }, { [`/api/shows/${show.id}/set-of-the-night`]: json(off) })
})

test('Nothing takes room when there is nothing to show; an upcoming show and a show without a lineup ask nothing', async (t) => {
  const show = past({ myStatus: null })
  const url = `/api/shows/${show.id}/set-of-the-night`
  await visit(t, show, async (view) => { assert.ok(!view.has('.show-sotn'), 'not eligible and no picks') }, { [url]: json(board({ eligible: false, choices: [] })) })
  await visit(t, show, async (view) => { assert.ok(!view.has('.show-sotn') && !view.has('[role="alert"]'), 'a failed read says nothing') }, { [url]: failure })
  const soon = listShow(id(41), 'Soon', '15', { myStatus: 'going', show_artists: LINEUP })
  await visit(t, soon, async (view) => { assert.ok(!view.requests.some((path) => path.endsWith('/set-of-the-night'))) })
  const bare = past({ id: id(42), show_artists: [] })
  await visit(t, bare, async (view) => { assert.ok(!view.requests.some((path) => path.endsWith('/set-of-the-night'))) })
})
