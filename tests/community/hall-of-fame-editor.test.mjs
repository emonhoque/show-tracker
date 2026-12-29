// Choosing a Hall of Fame on one's own community profile (FT-0389): the editor lists the member's own history, keeps what they choose in
// the order they set by hand, keeps a hidden choice until they remove it, saves exactly that and never writes over a newer list. "Help me choose"
// (Showdown, FT-0394) opens inside it. The page is loaded inside the harness so the dialog's portal finds the document. The database's checks
// are in tests/db/features/hall-of-fame-database.mjs. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const id = (n) => `f3890000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n) => ({ id: id(n), slug: null, title: `Fame ${n}`, date_time: `2025-0${n}-10T01:00:00Z`, venue: 'Hall', city: 'Boston', poster_url: null })
const concert = (n) => ({ kind: 'concert', key: id(n), pick: { show: id(n) }, show: show(n) })
const empty = { concerts: [], sets: [], festivals: [] }
const hidden = { kind: 'hidden', key: `hidden:${id(9)}`, pick: { show: id(9) }, text: 'Lost Night', reason: 'not_attended' }
const data = (hallOfFame) => ({
  profile: { id: 'u1', displayName: 'Rowan Vale', avatarUrl: null, username: 'rowan', bio: null, pronouns: null },
  viewer: null, totals: { shows: 3, artists: 3, venues: 1, firstAttended: '2025-01-10T01:00:00Z' }, plans: [], shared: null,
  badges: { featured: [], more: [], total: 0 }, wall: { years: [], first: null }, hallOfFame, unavailable: [],
})

async function profile(t, hallOfFame, routes, run) {
  const load = async () => {
    const { MemberProfileView } = await import(new URL('components/MemberProfileView.tsx', root).href)
    return { default: () => createElement(MemberProfileView, { data: data(hallOfFame), isOwner: true }) }
  }
  await mount(t, load, routes, async (view) => {
    const body = view.window.document.body
    const find = (label) => [...body.querySelectorAll('button')].findLast((candidate) => candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label)
    const click = async (button) => { await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }); await view.settle() }
    const press = async (label) => {
      const button = find(label)
      assert.ok(button, `no "${label}" button in: ${body.textContent.replace(/\s+/g, ' ').slice(0, 600)}`)
      await click(button)
    }
    const dialog = () => body.querySelector('[role="dialog"]')
    const titles = () => [...view.container.querySelectorAll('.fame-concerts .fame-title')].map((node) => node.textContent)
    await run({ view, body, find, click, press, dialog, titles })
  })
}

test('a member picks from their own history, orders by hand and saves exactly that, with the list they started from', async (t) => {
  const candidates = { ...empty, concerts: [concert(5), concert(6), concert(7)] }
  const stored = { concerts: [{ show: id(6) }], sets: [], festivals: [] }
  let sent = null
  const editor = (init) => {
    if (init?.method === 'PUT') { sent = JSON.parse(init.body); return json({ saved: true }) }
    return json({ stored, draft: { ...empty, concerts: [concert(6)] }, candidates })
  }
  await profile(t, { ...empty, concerts: [concert(6)] }, { '/api/profile/hall-of-fame': editor }, async ({ body, find, press, dialog, titles, view }) => {
    await press('Edit')
    await view.until(() => !!find('Add Fame 5'))
    assert.ok(find('Save').disabled, 'nothing to save yet')
    await press('Add Fame 5')
    await press('Add Fame 7')
    assert.ok(!find('Add Fame 7'), 'a chosen show is not offered again')
    await press('Move Fame 7 up')
    await press('Remove Fame 6')
    await press('Save')
    assert.deepEqual(sent, { choices: { concerts: [{ show: id(7) }, { show: id(5) }], sets: [], festivals: [] }, stored }, 'exactly what was chosen, in the order chosen')
    assert.equal(dialog(), null, 'the editor closes after the save')
    assert.deepEqual(titles(), ['Fame 7', 'Fame 5'])
    assert.ok(!body.textContent.includes('hidden for now'))
  })
})

test('nothing chosen yet: the member is invited, and leaving with changes asks first', async (t) => {
  await profile(t, empty, { '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, candidates: { ...empty, concerts: [concert(1)] } }) }, async ({ find, press, dialog, view, body }) => {
    assert.match(view.text(), /Pick up to three favorite concerts, sets and festivals/)
    await press('Choose favorites')
    await view.until(() => !!find('Add Fame 1'))
    await press('Add Fame 1')
    await press('Cancel')
    assert.match(body.textContent, /Discard changes\?/)
    await press('Discard')
    assert.equal(dialog(), null)
  })
})

test('a hidden choice stays in its place with the reason, counts toward three, is sent back by a save, and goes only when it is removed', async (t) => {
  let sent = null
  const editor = (init) => {
    if (init?.method === 'PUT') { sent = JSON.parse(init.body); return json({ saved: true }) }
    return json({ stored: { concerts: [{ show: id(9) }] }, draft: { ...empty, concerts: [hidden, concert(1)] }, candidates: { ...empty, concerts: [concert(1), concert(2), concert(3)] } })
  }
  await profile(t, { ...empty, concerts: [concert(1)], hidden: 1 }, { '/api/profile/hall-of-fame': editor }, async ({ view, find, press, dialog, titles }) => {
    assert.match(view.text(), /One of your choices is hidden for now/)
    await press('Edit')
    await view.until(() => !!find('Add Fame 2'))
    assert.match(dialog().textContent, /Lost NightThe show is no longer marked as one you went to\. Only you see it here\./)
    await press('Add Fame 2')
    assert.ok(find('Add Fame 3').disabled, 'three with the hidden one')
    await press('Save')
    assert.deepEqual(sent.choices.concerts, [{ show: id(9) }, { show: id(1) }, { show: id(2) }])
    assert.deepEqual(titles(), ['Fame 1', 'Fame 2'], 'others, and the profile, see what holds')
    assert.match(view.text(), /One of your choices is hidden for now/)
    await press('Edit')
    await view.until(() => !!find('Remove Lost Night'))
    await press('Remove Lost Night')
    await press('Save')
    assert.deepEqual(sent.choices.concerts, [{ show: id(1) }])
  })
})

test('three is the most of a kind, a search narrows the history, and a removal makes room', async (t) => {
  const many = [1, 2, 3, 4, 5, 6].map(concert)
  await profile(t, { ...empty, concerts: many.slice(0, 3) }, { '/api/profile/hall-of-fame': () => json({ stored: {}, draft: { ...empty, concerts: many.slice(0, 3) }, candidates: { ...empty, concerts: many } }) },
    async ({ view, body, find, press, dialog }) => {
      await press('Edit')
      await view.until(() => !!body.querySelector('.fame-editor-list'))
      assert.match(dialog().textContent, /You have three\. Remove one to add another\./)
      assert.ok(find('Add Fame 4').disabled, 'no fourth')
      const search = body.querySelector('[role="dialog"] input[type="search"]')
      const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
      await act(async () => { setter.call(search, 'fame 6'); search.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
      await view.settle()
      assert.deepEqual([...body.querySelectorAll('.fame-editor-list button')].map((node) => node.getAttribute('aria-label')), ['Add Fame 6'])
      await press('Remove Fame 2')
      assert.equal(find('Add Fame 6').disabled, false, 'a removal makes room')
    })
})

for (const [reason, kept] of [['history', ['Remove Fame 1']], ['changed', ['Remove Fame 3']]]) {
  test(`a refused save reads the list again and says why (${reason}): ${reason === 'history' ? 'what can still be chosen stays' : 'the newer list is shown, never written over'}`, async (t) => {
    let reads = 0
    const editor = (init) => {
      if (init?.method === 'PUT') return json({ error: `Refused: ${reason}`, reason }, 409)
      reads++
      const later = reads > 1
      return json({ stored: { n: reads }, draft: { ...empty, concerts: later && reason === 'changed' ? [concert(3)] : [] }, candidates: { ...empty, concerts: later ? [concert(1), concert(3)] : [concert(1), concert(2), concert(3)] } })
    }
    await profile(t, empty, { '/api/profile/hall-of-fame': editor }, async ({ view, body, find, press, dialog }) => {
      await press('Choose favorites')
      await view.until(() => !!find('Add Fame 1'))
      await press('Add Fame 1')
      await press('Add Fame 2')
      await press('Save')
      await view.until(() => reads === 2 && /Refused/.test(body.textContent))
      assert.ok(dialog(), 'the editor stays open')
      assert.deepEqual([...body.querySelectorAll('.fame-editor-picks button[aria-label^="Remove"]')].map((node) => node.getAttribute('aria-label')), kept)
    })
  })
}

test('Help me choose compares inside the editor, keeps the answers, and adds a suggestion only when the member does', async (t) => {
  const many = [1, 2, 3, 4, 5, 6].map(concert)
  const saves = []
  const routes = {
    '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, candidates: { ...empty, concerts: many } }),
    '/api/profile/showdown': (init) => {
      if (init?.method !== 'PUT') return json({ saved: {} })
      saves.push(JSON.parse(init.body)); return json({ state: null })
    },
  }
  await profile(t, empty, routes, async ({ view, body, find, click, press, dialog }) => {
    await press('Choose favorites')
    await view.until(() => !!find('Help me choose'))
    await press('Help me choose')
    await view.until(() => !!find('Start'))
    await press('Start')
    for (let i = 0; i < 10; i++) await click(body.querySelector('.showdown-choice'))
    assert.match(dialog().textContent, /Suggested favorites/)
    assert.equal(saves.length, 10, 'every answer is kept as it is given')
    assert.deepEqual([saves.at(-1).category, saves.at(-1).state.a.length], ['concerts', 10])
    assert.ok(!dialog().textContent.includes('On your list'), 'nothing is added by itself')
    await click(body.querySelector('.showdown-suggestions button'))
    assert.match(dialog().textContent, /On your list/)
    await press('Back to your list')
    assert.equal(body.querySelectorAll('.fame-editor-picks > li').length, 1)
    assert.ok(!find('Save').disabled, 'it is saved with the list, like any other choice')
  })
})

test('Help me choose is not offered for a handful of shows, and earlier answers that cannot be read are never replaced', async (t) => {
  const few = [1, 2, 3, 4, 5].map(concert)
  await profile(t, empty, { '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, candidates: { ...empty, concerts: few } }) }, async ({ view, find, press }) => {
    await press('Choose favorites')
    await view.until(() => !!find('Add Fame 1'))
    assert.ok(!find('Help me choose'))
  })
  let wrote = false
  const routes = {
    '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, candidates: { ...empty, concerts: [...few, concert(6)] } }),
    '/api/profile/showdown': (init) => { if (init?.method === 'PUT') wrote = true; return json({ error: 'down' }, 503) },
  }
  await profile(t, empty, routes, async ({ view, body, find, press }) => {
    await press('Choose favorites')
    await view.until(() => !!find('Help me choose'))
    await press('Help me choose')
    await view.until(() => /Could not load your earlier answers/.test(body.textContent))
    assert.ok(!find('Start') && !wrote)
  })
})
