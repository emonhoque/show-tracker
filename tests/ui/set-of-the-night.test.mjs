// Set of the Night on the show page (FT-0391): the sets of a past show as portraits, beneath the member's own card on a wide screen and under
// the lineup otherwise, quiet until there is something to show; one tap chooses, the same tap takes it back; everyone's current picks in
// lineup order with who chose them; a pick the lineup or the member's attendance no longer supports explained to its member alone. Rendered
// with the shared jsdom harness: the real page, stubbed fetch, no network. The rules themselves are checked on PostgreSQL in
// tests/db/features/set-of-the-night-*.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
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
/** Each set as "name | who chose it", with * for the member's own choice and - for one they cannot choose. */
const rows = (view) => [...view.container.querySelectorAll('.night-faces > li')].map((li) => {
  const one = li.querySelector('.night-one'), who = li.querySelector('.night-who')?.getAttribute('aria-label').split(': chosen by ')[1]
  return `${one.tagName !== 'BUTTON' ? '- ' : one.getAttribute('aria-pressed') === 'true' ? '* ' : ''}${words(one)}${who ? ` | ${who}` : ''}`
})
const tap = async (view, name) => {
  const button = [...view.container.querySelectorAll('button.night-one')].find((node) => words(node) === name)
  assert.ok(button, `no set "${name}" to choose`)
  await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
}
/** An answer that comes when the test says so. */
const later = () => { let answer; const waiting = new Promise((resolve) => { answer = resolve }); return { waiting, answer: (body, status) => answer(json(body, status)) } }
const heading = (view) => words(view.container.querySelector('.show-sotn h3'))
const dialog = (view) => view.window.document.querySelector('[role="dialog"]')
const press = async (view, label, within = dialog(view)) => {
  const button = [...within.querySelectorAll('button')].find((node) => words(node) === label)
  assert.ok(button, `no "${label}" in ${words(within)}`)
  await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) }); await view.settle()
}

test('A past show with no pick yet: the sets the member saw and a question, under the lineup on a phone; nothing is required', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  await visit(t, show, async (view) => {
    const section = view.container.querySelector('.show-hero-bill .show-sotn')
    assert.ok(section, 'under the lineup')
    assert.equal(heading(view), 'Which set would you go back for?')
    assert.match(words(section), /Optional\. Members who open this show can see your pick\./)
    assert.deepEqual(rows(view), ['Aurora Vale', 'Aurora ValeDetox', 'Glass Pilots b2b Kestrel', 'Lowtide Kids'], 'a set they did not see is not offered')
    assert.ok(!view.has('.show-sotn [role="dialog"]') && !/\d+ (votes?|points?)|★/.test(view.text()), 'no counts, points or stars')
    assert.equal(view.requests.filter((path) => path === url).length, 1, 'read once')
  }, { [url]: json(board({ choices: SETS.slice(0, 4) })) })
})

test('On a wide screen it stands beneath the member’s own card, and says there who can see it', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  await visit(t, show, async (view) => {
    assert.ok(view.has('.show-hero-side > .show-hero-you + .show-sotn') && !view.has('.show-hero-bill .show-sotn'), 'in one place only')
    assert.match(words(view.container.querySelector('.night-for')), /Optional\. Members can see your pick\./)
    await view.resize(800)
    assert.ok(view.has('.show-hero-bill .show-sotn') && !view.has('.show-hero-side .show-sotn'), 'a narrower window: under the lineup')
    assert.equal(view.requests.filter((path) => path === url).length, 1, 'read once, wherever it stands')
  }, { [url]: json(board()) }, 1280)
})

test('One tap chooses and the same tap takes it back, both at once and without a dialog; a back-to-back set is one button', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  const sent = []
  const saved = board({ mine: { entryIds: SETS[2].entryIds, label: 'Glass Pilots b2b Kestrel', state: 'current', set: SETS[2] }, picks: [{ set: SETS[2], members: [who(1, 'Alex', true)] }] })
  await visit(t, show, async (view) => {
    const joined = [...view.container.querySelectorAll('button.night-one')][2]
    assert.equal(joined.querySelectorAll('.night-face > span').length, 2, 'a portrait for each of its artists')
    await tap(view, 'Glass Pilots b2b Kestrel')
    assert.equal(joined.getAttribute('aria-pressed'), 'true', 'shown before the answer has come')
    await view.settle()
    assert.deepEqual(sent, [{ entryIds: SETS[2].entryIds }], 'the entries of the back-to-back set, together')
    assert.deepEqual([heading(view), rows(view)[2], dialog(view)], ['Set of the Night', '* Glass Pilots b2b Kestrel | you', null])
    await tap(view, 'Glass Pilots b2b Kestrel'); await view.settle()
    assert.deepEqual([sent[1], heading(view), rows(view)[2]], ['removed', 'Which set would you go back for?', 'Glass Pilots b2b Kestrel'])
  }, { [url]: (init) => {
    if (init?.method === 'PUT') { sent.push(JSON.parse(init.body)); return json(saved) }
    if (init?.method === 'DELETE') sent.push('removed')
    return json(board())
  } })
})

test('Quick changes of mind end with the last one: a tap while another is being saved waits its turn', async (t) => {
  const show = past(), url = `/api/shows/${show.id}/set-of-the-night`, sent = [], first = later()
  const mine = (n) => board({ mine: { entryIds: SETS[n].entryIds, label: 'x', state: 'current', set: SETS[n] }, picks: [{ set: SETS[n], members: [who(1, 'Alex', true)] }] })
  await visit(t, show, async (view) => {
    await tap(view, 'Aurora Vale'); await tap(view, 'Lowtide Kids'); await tap(view, 'Moth Choir')
    assert.equal(sent.length, 1, 'one at a time')
    assert.equal(rows(view)[4], '* Moth Choir')
    await act(async () => { first.answer(mine(0)) }); await view.settle()
    assert.deepEqual(sent, [SETS[0].entryIds, SETS[4].entryIds], 'the one in between is never sent')
    assert.deepEqual(rows(view), ['Aurora Vale', 'Aurora ValeDetox', 'Glass Pilots b2b Kestrel', 'Lowtide Kids', '* Moth Choir | you'])
  }, { [url]: (init) => {
    if (init?.method !== 'PUT') return json(board())
    sent.push(JSON.parse(init.body).entryIds)
    return sent.length === 1 ? first.waiting : json(mine(4))
  } })
})

test('Everyone’s picks: who chose which set, in lineup order; a set the member did not see is shown but cannot be chosen; the names open', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  const picks = [{ set: SETS[1], members: [who(9, 'Dee')] }, { set: SETS[2], members: [who(1, 'Alex'), who(2, 'Bea'), who(3, 'Cam'), who(4, 'Eli')] }]
  await visit(t, show, async (view) => {
    assert.deepEqual(rows(view), ['Aurora Vale', '- Aurora ValeDetoxnot seen | Dee', 'Glass Pilots b2b Kestrel | Alex, Bea, Cam, Eli'])
    const faces = view.container.querySelectorAll('.night-who')[1]
    assert.equal(faces.querySelectorAll('[data-slot="avatar"]').length, 3); assert.equal(words(faces.querySelector('i')), '+1')
    await act(async () => { faces.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) }); await view.settle()
    assert.deepEqual([...dialog(view).querySelectorAll('.night-list .member-identity-link')].map(words), ['Alex', 'Bea', 'Cam', 'Eli'])
    assert.ok([...dialog(view).querySelectorAll('.member-identity-link')].every((link) => link.getAttribute('href').startsWith('/member/')))
  }, { [url]: json(board({ picks, choices: [SETS[0], SETS[2]] })) })
  await visit(t, past({ myStatus: null }), async (view) => {
    assert.deepEqual([heading(view), rows(view)], ['Set of the Night', ['- Aurora ValeDetox | Dee', '- Glass Pilots b2b Kestrel | Alex, Bea, Cam, Eli']], 'who was not there reads only what was chosen')
  }, { [url]: json(board({ eligible: false, choices: [], picks })) })
})

test('A long festival day shows ten sets and every set someone chose; the rest on request', async (t) => {
  const many = Array.from({ length: 14 }, (_, n) => entry(n, `Act ${n + 1}`))
  const sets = many.map((row) => ({ key: row.entry_id, entryIds: [row.entry_id], artists: [row.artist], tag: null, b2b: false }))
  const show = past({ show_artists: many }), url = `/api/shows/${show.id}/set-of-the-night`
  await visit(t, show, async (view) => {
    assert.deepEqual(rows(view).slice(9), ['Act 10', 'Act 12 | Dee'])
    await view.click('Show all 14 sets')
    assert.equal(rows(view).length, 14)
    await tap(view, 'Act 14')
    assert.equal(view.container.querySelector('.night-all').getAttribute('aria-expanded'), 'true')
    await view.click('Show fewer')
    assert.deepEqual(rows(view).slice(10), ['Act 12 | Dee', '* Act 14'], 'the one just chosen stays in sight')
  }, { [url]: (init) => (init?.method === 'PUT' ? later().waiting : json(board({ choices: sets, picks: [{ set: sets[11], members: [who(9, 'Dee')] }] }))) })
})

test('A refused choice says why, goes back to what is saved, and offers the sets as they now are', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  let refused = false
  await visit(t, show, async (view) => {
    await tap(view, 'Moth Choir'); await view.settle()
    assert.match(globalThis.routeStatesToasts.at(-1).title, /The lineup changed while you were choosing/)
    assert.deepEqual(rows(view), ['Aurora Vale', 'Aurora ValeDetox', 'Glass Pilots b2b Kestrel', 'Lowtide Kids'], 'nothing is chosen for them')
  }, { [url]: (init) => {
    if (init?.method === 'PUT') { refused = true; return json({ error: 'The lineup changed while you were choosing. Your pick was not saved.', reason: 'lineup' }, 409) }
    return json(board({ choices: refused ? SETS.slice(0, 4) : SETS }))
  } })
  await visit(t, show, async (view) => {
    await tap(view, 'Moth Choir'); await view.settle()
    assert.equal(globalThis.routeStatesToasts.at(-1).title, 'Couldn’t save your Set of the Night. Try again.')
    assert.ok(!view.has('.night-one[aria-pressed="true"]'))
  }, { [url]: (init) => (init?.method === 'PUT' ? failure() : json(board())) })
})

test('A pick the lineup no longer has: its member is told, sees how it read, and can remove it; nobody else is shown it', async (t) => {
  const show = past({ myStatus: 'not_going' })
  const url = `/api/shows/${show.id}/set-of-the-night`
  let removed = false
  const dormant = board({ eligible: false, choices: [], mine: { entryIds: [id(1)], label: 'Old Opener', state: 'removed', set: null } })
  await visit(t, show, async (view) => {
    const note = view.container.querySelector('.night-gone')
    assert.deepEqual([...note.querySelectorAll('p')].map(words), ['Your pick: Old Opener', 'This set is no longer on the lineup. Your pick is saved but hidden from other members.'])
    assert.ok(!view.has('button.night-one'), 'no way to choose at a show they did not go to')
    await press(view, 'Remove your pick', note)
    assert.ok(removed)
    assert.ok(!view.has('.show-sotn'), 'with nothing left to show, the section goes')
  }, { [url]: (init) => { if (init?.method === 'DELETE') { removed = true; return json(board({ eligible: false, choices: [] })) } return json(dormant) } })
})

test('A hidden pick says why in one sentence, and can be changed or removed right there', async (t) => {
  const show = past()
  const url = `/api/shows/${show.id}/set-of-the-night`
  const notes = {
    lineup_changed: 'This set has changed on the lineup.', not_seen: 'This set is no longer ticked in your Artists Seen.', not_attended: 'This show is no longer marked as one you went to.',
  }
  for (const [state, why] of Object.entries(notes)) {
    await visit(t, show, async (view) => {
      const note = view.container.querySelector('.night-gone')
      assert.deepEqual([...note.querySelectorAll('p')].map(words), ['Your pick: Aurora Vale', `${why} Your pick is saved but hidden from other members.`])
      assert.equal(words(note.querySelector('button')), 'Remove your pick')
      assert.deepEqual([heading(view), rows(view).length], ['Set of the Night', 5], 'another set is one tap away')
    }, { [url]: json(board({ mine: { entryIds: [id(900)], label: 'Aurora Vale', state, set: null } })) })
  }
})

test('A pick at a show that was cancelled after all: its member is told why it is hidden (FT-0293)', async (t) => {
  const show = past({ lifecycle_status: 'cancelled' })
  const off = board({ eligible: false, choices: [], mine: { entryIds: [id(1)], label: 'Aurora Vale', state: 'show_off', set: null } })
  await visit(t, show, async (view) => {
    const note = view.container.querySelector('.night-gone')
    assert.deepEqual([...note.querySelectorAll('p')].map(words), ['Your pick: Aurora Vale', 'This show was postponed or cancelled. Your pick is saved but hidden from other members.'])
    assert.ok(!view.has('button.night-one'), 'nothing to choose')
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

// The board and the lineup are two answers. Whatever the order they arrive in, a board made for an earlier lineup is never shown beside a newer one.
const APART = [entry(0, 'Aurora Vale'), entry(1, 'Glass Pilots'), entry(2, 'Kestrel')]
const JOINED = APART.map((row, n) => (n ? { ...row, b2b_group: 1 } : row))
const alone = (n) => ({ set: { key: id(900 + n), entryIds: [id(900 + n)], artists: [APART[n].artist], tag: null, b2b: false }, members: [who(n, `Member ${n}`)] })
const both = { set: { key: 'b2b:1', entryIds: [id(901), id(902)], artists: ['Glass Pilots', 'Kestrel'], tag: null, b2b: true }, members: [who(1, 'Member 1')] }
const boardApart = board({ lineupRevision: 1, choices: [alone(1).set, alone(2).set], picks: [alone(1), alone(2)] })
const boardJoined = board({ lineupRevision: 2, choices: [both.set], picks: [both] })
/** The section with its own reading of the board, as the show page has it. */
const section = async () => {
  const [{ SetOfTheNight }, { useSetOfTheNight }] = await Promise.all([import(new URL('components/SetOfTheNight.tsx', root).href), import(new URL('lib/hooks/use-set-of-the-night.ts', root).href)])
  return function Section({ revision, refresh, request }) {
    return createElement(SetOfTheNight, { showId: id(40), lineup: revision === 1 ? APART : JOINED, night: useSetOfTheNight({ showId: id(40), lineupRevision: revision, refresh, request }), request })
  }
}
const comeBack = async (view) => { await act(async () => { view.window.dispatchEvent(new view.window.Event('focus')) }); await view.settle() }

/** A page whose lineup another window changes: coming back to the page brings the new one. `boards` answers each read of the board in turn. */
const changedLineup = (t, boards, run) => {
  const show = past({ show_artists: APART })
  let joined = false, asked = 0
  t.mock.method(Date, 'now', ((real) => () => real() + (joined ? 60_000 : 0))(Date.now.bind(Date)))
  return visit(t, show, (view) => run(view, () => { joined = true }), {
    [`/api/shows/${show.id}`]: () => json(joined ? { ...show, show_artists: JOINED, lineup_revision: 2 } : show),
    [`/api/shows/${show.id}/set-of-the-night`]: () => boards[Math.min(asked++, boards.length - 1)](),
  })
}

test('Two artists become one back-to-back set: the page takes both up when it is looked at again, without a reload', async (t) => {
  await changedLineup(t, [() => json(boardApart), () => json(boardJoined)], async (view, join) => {
    assert.deepEqual(rows(view), ['Glass Pilots | Member 1', 'Kestrel | Member 2'])
    join()
    await comeBack(view)
    assert.match(words(view.container.querySelector('.show-hero-bill dl')), /Glass Pilots\s*b2b\s*Kestrel/, 'the lineup too')
    assert.deepEqual(rows(view), ['Glass Pilots b2b Kestrel | Member 1'])
  })
})

test('While the new board is on its way, the sets of the old lineup are not shown and cannot be chosen; a failed read says so', async (t) => {
  const held = later()
  const Section = await section()
  const answers = [() => json(boardApart), () => held.waiting, () => json(boardJoined)]
  let asked = 0, change
  const request = async () => answers[asked++]()
  const Host = () => { const [revision, setRevision] = useState(1); change = setRevision; return createElement(Section, { revision, refresh: revision, request }) }
  await mount(t, async () => ({ default: Host }), {}, async (view) => {
    assert.equal(rows(view).length, 2)
    await act(async () => { change(2) })
    assert.deepEqual(rows(view), [], 'the two single sets are gone at once')
    assert.match(words(view.container.querySelector('.show-sotn [role="status"]')), /Updating to the new lineup/)
    assert.ok(!view.has('.show-sotn button'), 'nothing of the old lineup can be chosen')
    await act(async () => { held.answer({}, 500) }); await view.settle()
    assert.match(words(view.container.querySelector('.show-sotn')), /Couldn’t update these for the new lineup/)
    await view.click('Try again')
    assert.deepEqual(rows(view), ['Glass Pilots b2b Kestrel | Member 1'])
  })
})

test('A read that is still running is used even when another one starts, and an older answer never replaces a newer one', async (t) => {
  const Section = await section()
  const first = later(), second = later()
  const answers = [() => json(boardApart), () => first.waiting, () => second.waiting]
  let asked = 0, change
  const request = async () => answers[asked++]()
  const Host = () => { const [state, setState] = useState([1, 'a']); change = setState; return createElement(Section, { revision: state[0], refresh: state.join(), request }) }
  await mount(t, async () => ({ default: Host }), {}, async (view) => {
    await act(async () => { change([2, 'a']) })
    await act(async () => { change([2, 'b']) }) // Artists Seen has answered for the new lineup: read again
    await act(async () => { first.answer(boardJoined) }); await view.settle()
    assert.deepEqual(rows(view), ['Glass Pilots b2b Kestrel | Member 1'], 'the first answer is shown without waiting for the second')
    await act(async () => { second.answer({ ...boardJoined, picks: [] }) }); await view.settle()
    assert.deepEqual(rows(view), ['Glass Pilots b2b Kestrel'], 'and the second takes its place: nobody chose it')
  })
})

test('Coming back to the page reads the board again, but not over and over, and a failure then changes nothing', async (t) => {
  let ahead = 0
  t.mock.method(Date, 'now', ((real) => () => real() + ahead)(Date.now.bind(Date)))
  const show = past({ show_artists: APART })
  const url = `/api/shows/${show.id}/set-of-the-night`
  let fail = false
  await visit(t, show, async (view) => {
    const reads = () => view.requests.filter((path) => path === url).length
    const before = reads()
    await comeBack(view); await comeBack(view)
    assert.equal(reads(), before, 'it was read a moment ago')
    ahead = 60_000; fail = true
    await comeBack(view); await comeBack(view)
    assert.equal(reads(), before + 1, 'once')
    assert.equal(rows(view).length, 2, 'what is shown is still for this lineup')
  }, { [url]: () => (fail ? failure() : json(boardApart)) })
})
