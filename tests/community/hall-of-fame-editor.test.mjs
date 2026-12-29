// Choosing the Top Picks on one's own community profile (FT-0389): the editor lists the member's own history, keeps what they choose in
// the order they set by hand, keeps a hidden choice until they remove it, saves exactly that and never writes over a newer list. A fourth choice
// asks which one makes room. Artists, songs and albums are searched, or named by a Spotify link that the server reads. "Help me choose"
// (Showdown, FT-0394) opens inside it. The page is loaded inside the harness so the dialog's portal finds the document. The database's checks
// are in tests/db/features/hall-of-fame-database.mjs, the server's in tests/community/music-picks.test.mjs. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const id = (n) => `f3890000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n) => ({ id: id(n), slug: null, title: `Fame ${n}`, date_time: `2025-0${n}-10T01:00:00Z`, venue: 'Hall', city: 'Boston', poster_url: null })
const concert = (n) => ({ kind: 'concert', key: id(n), pick: { show: id(n) }, show: show(n) })
const empty = { concerts: [], sets: [], festivals: [], artists: [], songs: [], albums: [] }
const releases = { songs: { entries: [], releases: [] }, albums: { entries: [], releases: [] } }
/** When Fame n was: the button of a show says it. */
const DAY = ['', 'Thu Jan 9, 2025', 'Sun Feb 9, 2025', 'Sun Mar 9, 2025', 'Wed Apr 9, 2025', 'Fri May 9, 2025', 'Mon Jun 9, 2025', 'Wed Jul 9, 2025']
const addFame = (n) => `Add Fame ${n}, ${DAY[n]}`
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
    /** The opened bar's names, in order. */
    const titles = () => [...view.container.querySelectorAll('.tp-group .member-title')].map((node) => node.textContent.replace(/^\d /, ''))
    const places = () => [...body.querySelectorAll('.ed-slot')].map((node) => node.getAttribute('aria-label'))
    const type = async (text) => {
      const field = body.querySelector('[role="dialog"] input[type="search"]')
      const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
      await act(async () => { setter.call(field, text); field.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
      await view.settle()
    }
    const category = async (name) => {
      const input = [...body.querySelectorAll('[role="dialog"] [role="radiogroup"] label')].find((node) => node.textContent.startsWith(name)).querySelector('input')
      await act(async () => { input.click() }); await view.settle()
    }
    await run({ view, body, find, click, press, dialog, titles, places, type, category })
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
  await profile(t, { ...empty, concerts: [concert(6)] }, { '/api/profile/hall-of-fame': editor }, async ({ body, find, press, dialog, titles, places, view }) => {
    await press('Top Picks')
    await press('Edit')
    await view.until(() => !!find(addFame(5)))
    assert.ok(find('Save').disabled, 'nothing to save yet')
    await press(addFame(5))
    await press(addFame(7))
    assert.ok(!find(addFame(7)), 'a chosen show is not offered again')
    await press('3: Fame 7')
    await press('Move earlier')
    assert.deepEqual(places(), ['1: Fame 6', '2: Fame 7', '3: Fame 5'])
    await press('1: Fame 6')
    await press('Remove')
    await press('Save')
    assert.deepEqual(sent, { choices: { ...empty, concerts: [{ show: id(7) }, { show: id(5) }] }, stored }, 'exactly what was chosen, in the order chosen')
    assert.equal(dialog(), null, 'the editor closes after the save')
    assert.deepEqual(titles(), ['Fame 7', 'Fame 5'])
    assert.ok(!body.textContent.includes('hidden for now'))
  })
})

test('nothing chosen yet: the member is invited, and leaving with changes asks first', async (t) => {
  await profile(t, empty, { '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, releases, candidates: { ...empty, concerts: [concert(1)] } }) }, async ({ find, press, dialog, view, body }) => {
    assert.match(view.text(), /Choose your Top Picks/)
    await press('Choose your Top Picks')
    await view.until(() => !!find(addFame(1)))
    assert.match(dialog().textContent, /Other members see them on your profile/)
    await press(addFame(1))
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
    return json({ stored: { concerts: [{ show: id(9) }] }, draft: { ...empty, concerts: [hidden, concert(1)] }, releases, candidates: { ...empty, concerts: [concert(1), concert(2), concert(3)] } })
  }
  await profile(t, { ...empty, concerts: [concert(1)], hidden: 1 }, { '/api/profile/hall-of-fame': editor }, async ({ view, find, press, dialog, titles }) => {
    await press('Top Picks')
    assert.match(view.text(), /One of your choices is hidden for now/)
    await press('Edit')
    await view.until(() => !!find(addFame(2)))
    await press('1: Lost Night, hidden for now')
    assert.match(dialog().textContent, /Lost Night The show is no longer marked as one you went to\. Only you see it here\./)
    await press(addFame(2))
    await press(addFame(3))
    assert.match(dialog().textContent, /Fame 3 instead of which one\?/, 'three with the hidden one')
    await press('Keep mine')
    await press('Save')
    assert.deepEqual(sent.choices.concerts, [{ show: id(9) }, { show: id(1) }, { show: id(2) }])
    assert.deepEqual(titles(), ['Fame 1', 'Fame 2'], 'others, and the profile, see what holds')
    assert.match(view.text(), /One of your choices is hidden for now/)
    await press('Edit')
    await view.until(() => !!find('1: Lost Night, hidden for now'))
    await press('1: Lost Night, hidden for now')
    await press('Remove')
    await press('Save')
    assert.deepEqual(sent.choices.concerts, [{ show: id(1) }])
  })
})

test('a fourth choice asks which one makes room, and a search narrows the history', async (t) => {
  const many = [1, 2, 3, 4, 5, 6].map(concert)
  await profile(t, { ...empty, concerts: many.slice(0, 3) }, { '/api/profile/hall-of-fame': () => json({ stored: {}, draft: { ...empty, concerts: many.slice(0, 3) }, releases, candidates: { ...empty, concerts: many } }) },
    async ({ view, body, find, press, dialog, places, type }) => {
      await press('Edit')
      await view.until(() => !!body.querySelector('.ed-grid'))
      await type('fame 6')
      assert.deepEqual([...body.querySelectorAll('.ed-grid button')].map((node) => node.getAttribute('aria-label')), [addFame(6)])
      await press(addFame(6))
      assert.match(dialog().textContent, /Fame 6 instead of which one\?/)
      assert.deepEqual(places().map((place) => place.slice(0, 9)), ['1: Fame 1', '2: Fame 2', '3: Fame 3'], 'nothing gives way by itself')
      assert.ok(find('Save').disabled)
      await press('2: Fame 2. Replace this one')
      assert.deepEqual(places(), ['1: Fame 1', '2: Fame 6', '3: Fame 3'])
      assert.ok(!find('Save').disabled)
    })
})

const music = (kind, n, over = {}) => ({ kind, key: `${kind}:${String(n).repeat(22)}`, pick: { spotify: String(n).repeat(22) }, name: `${kind} ${n}`, by: kind === 'artist' ? null : 'Far Act', image: null, href: 'https://open.spotify.com/x', ...over })

test('artists, songs and albums: a search, a pasted link and the songs of a release; the first of each is chosen, then all are sent at once', async (t) => {
  let sent = null
  const asked = []
  const routes = {
    '/api/profile/hall-of-fame': (init) => {
      if (init?.method === 'PUT') { sent = JSON.parse(init.body); return json({ saved: true }) }
      return json({ stored: {}, draft: empty, releases: { songs: { entries: [], releases: [{ id: id(70), name: 'Long Album', by: 'Seen Act', image: null }] }, albums: { entries: [], releases: [] } },
        candidates: { ...empty, artists: [music('artist', 1, { pick: { artist: id(71) }, name: 'Seen Act' })] } })
    },
    '/api/profile/hall-of-fame/music': (init, url) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body); asked.push(body)
        return body.link.includes('/artist/') ? json({ error: 'That is a link to an artist. Choose it under Artists.' }, 400) : json({ entry: music('album', 5) })
      }
      asked.push(String(url)); return json({ entries: [music('artist', 2)], releases: [] })
    },
    [`/api/releases/${id(70)}/tracks`]: () => json({ truncated: false, tracks: [{ id: '3'.repeat(22), name: 'Glass Tide', number: 1, disc: 1, durationMs: 1, spotifyUrl: null, artists: ['Seen Act', 'Guest'] }] }),
  }
  await profile(t, empty, routes, async ({ view, body, find, press, dialog, type, category }) => {
    await press('Choose your Top Picks')
    await view.until(() => !!body.querySelector('.ed-slots'))
    await category('Artists')
    assert.match(dialog().textContent, /Artists you have seen/)
    await press('Add Seen Act')
    await type('far')
    await view.until(() => !!find('Add artist 2'))
    await press('Add artist 2')
    await category('Songs')
    assert.ok(!find('Help me choose'), 'only for the member\'s own nights')
    await press('Songs of Long Album by Seen Act')
    await view.until(() => !!find('Add Glass Tide by Seen Act, Guest'))
    await press('Add Glass Tide by Seen Act, Guest')
    assert.ok(find('Chosen: Glass Tide by Seen Act, Guest').disabled, 'once is enough')
    await category('Albums')
    await type('https://open.spotify.com/artist/' + 'x'.repeat(22))
    await view.until(() => /Choose it under Artists/.test(dialog().textContent))
    await type('https://open.spotify.com/album/' + '5'.repeat(22))
    await view.until(() => !!find('Add album 5 by Far Act'))
    assert.ok(!sent, 'looking a link up keeps nothing')
    await press('Add album 5 by Far Act')
    await press('Save')
    assert.deepEqual(sent.choices, { ...empty, artists: [{ artist: id(71) }, { spotify: '2'.repeat(22) }], songs: [{ spotify: '3'.repeat(22) }], albums: [{ spotify: '5'.repeat(22) }] })
    assert.equal(asked.filter((entry) => typeof entry === 'string').length, 1, 'one request for the words, not one for each letter')
  })
})

for (const [reason, kept] of [['history', ['1: Fame 1']], ['changed', ['1: Fame 3']]]) {
  test(`a refused save reads the list again and says why (${reason}): ${reason === 'history' ? 'what can still be chosen stays' : 'the newer list is shown, never written over'}`, async (t) => {
    let reads = 0
    const editor = (init) => {
      if (init?.method === 'PUT') return json({ error: `Refused: ${reason}`, reason }, 409)
      reads++
      const later = reads > 1
      return json({ stored: { n: reads }, draft: { ...empty, concerts: later && reason === 'changed' ? [concert(3)] : [] }, releases, candidates: { ...empty, concerts: later ? [concert(1), concert(3)] : [concert(1), concert(2), concert(3)] } })
    }
    await profile(t, empty, { '/api/profile/hall-of-fame': editor }, async ({ view, body, find, press, dialog, places }) => {
      await press('Choose your Top Picks')
      await view.until(() => !!find(addFame(1)))
      await press(addFame(1))
      await press(addFame(2))
      await press('Save')
      await view.until(() => reads === 2 && /Refused/.test(body.textContent))
      assert.ok(dialog(), 'the editor stays open')
      assert.deepEqual(places(), kept)
    })
  })
}

test('Help me choose compares inside the editor, keeps the answers, and adds a suggestion only when the member does', async (t) => {
  const many = [1, 2, 3, 4, 5, 6].map(concert)
  const saves = []
  const routes = {
    '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, releases, candidates: { ...empty, concerts: many } }),
    '/api/profile/showdown': (init) => {
      if (init?.method !== 'PUT') return json({ saved: {} })
      saves.push(JSON.parse(init.body)); return json({ state: null })
    },
  }
  await profile(t, empty, routes, async ({ view, body, find, click, press, dialog }) => {
    await press('Choose your Top Picks')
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
    assert.equal(body.querySelectorAll('.ed-slot').length, 1)
    assert.ok(!find('Save').disabled, 'it is saved with the list, like any other choice')
  })
})

test('Help me choose is not offered for a handful of shows, and earlier answers that cannot be read are never replaced', async (t) => {
  const few = [1, 2, 3, 4, 5].map(concert)
  await profile(t, empty, { '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, releases, candidates: { ...empty, concerts: few } }) }, async ({ view, find, press }) => {
    await press('Choose your Top Picks')
    await view.until(() => !!find(addFame(1)))
    assert.ok(!find('Help me choose'))
  })
  let wrote = false
  const routes = {
    '/api/profile/hall-of-fame': () => json({ stored: {}, draft: empty, releases, candidates: { ...empty, concerts: [...few, concert(6)] } }),
    '/api/profile/showdown': (init) => { if (init?.method === 'PUT') wrote = true; return json({ error: 'down' }, 503) },
  }
  await profile(t, empty, routes, async ({ view, body, find, press }) => {
    await press('Choose your Top Picks')
    await view.until(() => !!find('Help me choose'))
    await press('Help me choose')
    await view.until(() => /Could not load your earlier answers/.test(body.textContent))
    assert.ok(!find('Start') && !wrote)
  })
})
