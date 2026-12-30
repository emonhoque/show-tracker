// The one show form in Add Show and Edit Show (V2.2.5): real components in jsdom with a stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { json, mount, root } from '../helpers/ui/route-harness.mjs'

const soon = new Date(Date.now() + 40 * 86400e3).toISOString().slice(0, 10)
const SHOW = '10000000-0000-4000-8000-000000000001', ENTRY = '20000000-0000-4000-8000-000000000001', OTHER = '20000000-0000-4000-8000-000000000002', ITEM = '30000000-0000-4000-8000-000000000001'
const VENUE = { id: '40000000-0000-4000-8000-000000000001', name: 'Lakeside Ballroom', city: 'Chicago', address: null, image_url: null, region: 'Illinois', country: 'US', time_zone: 'America/Chicago', show_count: 3 }
const ARTIST = { id: '50000000-0000-4000-8000-000000000001', artist_name: 'Nova Lane', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null, is_active: false, lineup_count: 2 }
const stored = (extra = {}) => ({
  id: SHOW, title: 'Old night', date_time: '2027-03-13T02:00:00.000Z', time_local: '20:00:00', city: 'Chicago', venue: VENUE.name, venue_id: VENUE.id, venue_time_zone: 'America/Chicago', venue_place: { region: 'Illinois', country: 'US' },
  ticket_url: 'https://tickets.example/1', ticket_provider: null, poster_url: null, notes: null, series_id: null, lineup_revision: 4,
  show_artists: [{ artist: 'Nova Lane', position: 'Headliner', artist_id: ARTIST.id, spotify_id: '', spotify_url: '', entry_id: ENTRY }, { artist: 'Mira Sol', position: 'Support', artist_id: null, spotify_id: '', spotify_url: '', entry_id: OTHER }],
  ...extra,
})
const SET = { id: ITEM, kind: 'set', label: 'Nova Lane', entry_id: ENTRY, stage: null, starts_at: '2027-03-13T03:30:00+00:00', ends_at: null }

async function open(t, file, name, props, routes, run) {
  const closed = []
  const load = async () => {
    const dialogs = await import(new URL(`components/show-editor/${file}.tsx`, root).href)
    return { default: () => createElement(dialogs[name], { open: true, onOpenChange: (next) => closed.push(next), onShowAdded() {}, onShowUpdated() {}, ...props }) }
  }
  await mount(t, load, { '/api/series': () => json({ series: [] }), '/api/shows/similar': () => json({ shows: [] }), '/api/venues': () => json({ venues: [VENUE] }), '/api/artists/identities': () => json({ artists: [ARTIST] }), ...routes }, async (view) => {
    const { window } = view, doc = window.document
    const dialog = () => doc.querySelector('[role="dialog"]')
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const button = (text) => [...doc.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === text || candidate.getAttribute('aria-label') === text)
    const press = async (target) => { const element = typeof target === 'string' ? button(target) : target; assert.ok(element, `no "${target}" button`); await send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true })) }
    const field = (label) => {
      const named = [...doc.querySelectorAll('[aria-label]')].find((candidate) => /INPUT|SELECT|TEXTAREA/.test(candidate.tagName) && candidate.getAttribute('aria-label') === label)
      const node = [...dialog().querySelectorAll('label')].find((candidate) => candidate.textContent.replace('*', '').trim() === label)
      const found = named ?? (node && doc.getElementById(node.htmlFor))
      assert.ok(found, `no "${label}" field`)
      return found
    }
    const type = async (label, value) => {
      const input = field(label)
      await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
        input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      })
    }
    const wait = (ms) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
    const submit = () => send(dialog().querySelector('form'), new window.Event('submit', { bubbles: true, cancelable: true }))
    const rows = () => [...dialog().querySelectorAll('.show-editor-act')].map((row) => row.querySelector('.show-editor-act-name').textContent)
    await run({ ...view, doc, dialog, button, press, field, type, wait, submit, rows, closed })
    await view.settle()
  })
}
const add = (t, routes, run, props = {}) => open(t, 'AddShowDialog', 'AddShowDialog', props, routes, run)
const edit = (t, show, routes, run, props = {}) => open(t, 'EditShowDialog', 'EditShowDialog', { show, ...props }, { [`/api/shows/${SHOW}/schedule`]: () => json({ items: [SET] }), ...routes }, run)
const taking = (answers = []) => { const sent = []; return { sent, handler: (init) => { sent.push(JSON.parse(init.body)); return answers.shift() ?? json({ id: SHOW }, 200) } } }

test('Add Show: every wrong field says so beside itself, the first takes the keyboard, and nothing is sent', async (t) => {
  const { sent, handler } = taking()
  await add(t, { '/api/shows': handler }, async ({ submit, dialog, field, doc, type }) => {
    await submit()
    const marked = [...dialog().querySelectorAll('[aria-invalid="true"]')]
    assert.deepEqual(marked, [field('Show title'), field('Date'), field('Time'), field('Venue')])
    assert.equal(doc.activeElement, field('Show title'))
    await type('Show title', 'Nova Lane')
    assert.equal(field('Show title').getAttribute('aria-invalid'), null, 'a corrected field loses its message at once')
    assert.equal(sent.length, 0)
  })
})

test('Add Show: a venue from the list brings its place and clock; set times and presale go out in the one request', async (t) => {
  const { sent, handler } = taking()
  await add(t, { '/api/shows': handler }, async ({ submit, type, wait, press, dialog, field, rows, closed }) => {
    await type('Show title', 'Nova Lane')
    await type('Date', soon)
    await type('Time', '20:00')
    await act(async () => { field('Venue').focus() })
    await type('Venue', 'lake')
    await wait(320)
    await press(dialog().querySelector('[role="option"]'))
    assert.equal(field('Venue').value, 'Lakeside Ballroom')
    assert.match(dialog().textContent, /Chicago, (IL|Illinois).*Central/i)
    await press('Add artist')
    await type('Search artists', 'nova')
    await wait(320)
    await press([...dialog().querySelectorAll('.show-editor-results button')][0])
    await press('Done')
    assert.equal(rows().length, 1)
    assert.equal(field('Billing of Nova Lane').value, 'Headliner')
    await press('Options for Nova Lane')
    await type('Set label', 'Sunrise set')
    await type('Set starts', '00:30')
    await press('Second set')
    assert.deepEqual(rows(), ['Nova LaneSunrise set · 12:30 AM', 'Nova Lane'])
    await press([...dialog().querySelectorAll('.show-editor-toggle')][0])
    await type('Provider', 'AXS')
    await type('Starts', `${soon}T10:00`)
    await submit()
    assert.equal(sent.length, 1)
    const [body] = sent
    assert.deepEqual([body.title, body.date_local, body.time_local, body.venue_id, body.venue, body.city], ['Nova Lane', soon, '20:00', VENUE.id, 'Lakeside Ballroom', 'Chicago'])
    assert.deepEqual(body.show_artists.map((entry) => [entry.artist, entry.artist_id, entry.set_tag ?? null, Object.hasOwn(entry, 'key')]), [['Nova Lane', ARTIST.id, 'Sunrise set', false], ['Nova Lane', ARTIST.id, null, false]])
    assert.deepEqual(body.set_times, [{ slot: 0, entry_id: null, item_id: null, was: null, start: '00:30', end: '' }])
    assert.deepEqual([body.presale.provider, body.presale.startsLocal], ['AXS', `${soon}T10:00`])
    assert.deepEqual(closed, [false])
  })
})

test('Add Show: typed venue text has to be chosen or added, and a new venue carries its region, country and time zone', async (t) => {
  const created = []
  await add(t, { '/api/venues': (init) => { if (init?.method !== 'POST') return json({ venues: [] }); created.push(JSON.parse(init.body)); return json({ venue: { ...VENUE, ...created[0] } }, 201) } }, async ({ type, wait, press, dialog, field, submit }) => {
    await act(async () => { field('Venue').focus() })
    await type('Venue', 'New Hall')
    await wait(320)
    await submit()
    assert.match(dialog().textContent, /Choose this venue from the list, or add it/)
    await act(async () => { field('Venue').blur(); field('Venue').focus() })
    await press(dialog().querySelector('[role="option"]:last-child'))
    await type('City', 'Denver')
    await type('State or region', 'Colorado')
    await press('Use this venue')
    assert.match(dialog().textContent, /Choose a country as well/)
    await type('Country', 'US')
    await type('Time zone', 'America/Denver')
    await press('Use this venue')
    assert.deepEqual(created, [{ name: 'New Hall', city: 'Denver', address: null, region: 'Colorado', country: 'US', time_zone: 'America/Denver' }])
    assert.equal(field('Venue').value, 'New Hall')
  })
})

test('Edit Show: opening shows the stored set, and saving another field sends neither lineup nor set times', async (t) => {
  const { sent, handler } = taking()
  await edit(t, stored(), { [`/api/shows/${SHOW}`]: handler }, async ({ field, type, submit, rows }) => {
    assert.deepEqual([field('Date').value, field('Time').value], ['2027-03-12', '20:00'])
    assert.deepEqual(rows(), ['Nova Lane9:30 PM', 'Mira SolNot linked to an artist'])
    await type('Notes', 'Bring earplugs')
    await submit()
    assert.equal(sent.length, 1)
    for (const key of ['show_artists', 'lineup_revision', 'set_times', 'presale', 'ticket_url', 'poster_url', 'correct_start']) assert.ok(!Object.hasOwn(sent[0], key), key)
    assert.equal(sent[0].notes, 'Bring earplugs')
  })
})

test('Edit Show: a moved show takes its sets along, and a set another member changed is reloaded, never overwritten', async (t) => {
  const { sent, handler } = taking([json({ error: 'The set times changed.', reason: 'set_times' }, 409)])
  let items = [SET]
  await edit(t, stored(), { [`/api/shows/${SHOW}`]: handler, [`/api/shows/${SHOW}/schedule`]: () => json({ items }) }, async ({ type, submit, press, rows, closed }) => {
    await type('Date', '2027-03-19')
    items = [{ ...SET, starts_at: '2027-03-13T04:00:00+00:00' }]
    await submit()
    assert.deepEqual(sent[0].set_times, [{ slot: 0, entry_id: ENTRY, item_id: ITEM, was: { starts_at: SET.starts_at, ends_at: null }, start: '21:30', end: '' }])
    assert.deepEqual(closed, [])
    await press('Reload set times')
    assert.equal(rows()[0], 'Nova Lane10:00 PM')
    await submit()
    assert.equal(sent[1].set_times[0].was.starts_at, '2027-03-13T04:00:00+00:00')
    assert.equal(sent[1].date_local, '2027-03-19', 'the rest of what was typed stays')
  })
})

test('Edit Show: a renamed artist is asked about, reordering and removing send the lineup with its revision', async (t) => {
  const { sent, handler } = taking()
  await edit(t, stored(), { [`/api/shows/${SHOW}`]: handler }, async ({ type, submit, press, dialog, rows, doc }) => {
    await press('Options for Mira Sol')
    await type('Billed as', 'Mira Luna')
    await submit()
    assert.equal(sent.length, 0)
    assert.match(dialog().textContent, /Is this still the same act as “Mira Sol”/)
    await press([...dialog().querySelectorAll('.show-editor-act-ask input')][0])
    await press('Up')
    assert.deepEqual(rows().map((text) => text.slice(0, 8)), ['Mira Lun', 'Nova Lan'])
    assert.equal(doc.activeElement?.getAttribute('aria-label'), 'Options for Mira Luna', 'the keyboard goes with the row')
    await submit()
    assert.equal(sent[0].lineup_revision, 4)
    assert.deepEqual(sent[0].show_artists.map((entry) => [entry.artist, entry.entry_id, entry.same_act]), [['Mira Luna', OTHER, true], ['Nova Lane', ENTRY, undefined]])
  })
})

test('Edit Show: where an older import left clock and start apart, the member says which is right', async (t) => {
  const { sent, handler } = taking()
  await edit(t, stored({ time_local: '21:00:00' }), { [`/api/shows/${SHOW}`]: handler }, async ({ dialog, press, submit, field }) => {
    assert.match(dialog().textContent, /This show says 9:00 PM, but its countdown and calendar entries use 8:00 PM/)
    const [clock, start] = dialog().querySelectorAll('[role="radiogroup"] input, fieldset input')
    await press(start)
    assert.equal(field('Time').value, '20:00')
    await press(clock)
    assert.equal(field('Time').value, '21:00')
    await submit()
    assert.deepEqual([sent[0].time_local, sent[0].correct_start], ['21:00', true])
  })
})

test('Edit Show: a past show has photos and no tickets or presale; leaving with changes asks first', async (t) => {
  await edit(t, stored({ google_photos_url: 'https://photos.app.goo.gl/x' }), {}, async ({ dialog, field, type, press, closed, doc }) => {
    assert.equal(field('Google Photos invite').value, 'https://photos.app.goo.gl/x')
    assert.ok(!/Tickets|Presale/.test(dialog().textContent))
    await type('Show title', 'Other')
    await press('Cancel')
    assert.deepEqual(closed, [])
    assert.match(doc.body.textContent, /Discard changes\?/)
    await press('Keep editing')
  }, { isPast: true })
})

test('Edit Show: an artist added to a past show is saved only after its effect on members was seen', async (t) => {
  const effect = { shows: 1, members: 3, badges: [{ member: 'Casey', badge: 'Crowd Regular', year: null }], keptDates: 0, years: [], goals: { changed: 1, reached: 0, noLongerReached: 0 }, figures: { artists: 2, venues: 0, cities: 0 }, told: { shows: 0, members: 0 }, print: 'a'.repeat(64) }
  const ask = (print, error = 'Check first what this changes for members. Nothing was saved.') => json({ error, reason: 'effect', effect: { ...effect, print } }, 409)
  const { sent, handler } = taking([ask('a'.repeat(64)), ask('a'.repeat(64)), ask('b'.repeat(64), 'Something changed since you checked the effect.')])
  await edit(t, stored({ date_time: '2025-03-13T02:00:00.000Z' }), { [`/api/shows/${SHOW}`]: handler }, async ({ press, type, wait, dialog, submit, doc, closed, rows }) => {
    const top = () => [...doc.querySelectorAll('[role="dialog"]')].at(-1).textContent
    await press('Add artist')
    await type('Search artists', 'nova')
    await wait(320)
    await press([...dialog().querySelectorAll('.show-editor-results button')][0])
    await press('Done')
    await submit()
    assert.match(top(), /What changes for members.*everyone who was Going.*1 past show with 3 members Going.*number of artists changes for 2 members.*1 goal.*held until you answer in Venues.*Casey: Crowd Regular.*Badges that were earned stay/s)
    await press('Back to the show')
    assert.deepEqual([rows().length, closed.length], [3, 0], 'the form keeps what was typed')
    await submit()
    const save = () => press([...doc.querySelectorAll('[role="dialog"]')].at(-1).querySelector('button:last-of-type'))
    await save()
    assert.match(top(), /Something changed since/)
    await save()
    assert.deepEqual(sent.map((body) => body.effect_print), [undefined, undefined, 'a'.repeat(64), 'b'.repeat(64)])
    assert.deepEqual(closed, [false])
  }, { isPast: true })
})

test('Edit Show: a show that leaves its group and gets an artist is asked about both, and the one request that saves carries both answers', async (t) => {
  const OLD = { id: '60000000-0000-4000-8000-0000000000a1', name: 'Old Tour', type: 'tour' }
  const effect = { shows: 1, members: 3, badges: [], keptDates: 0, years: [], goals: { changed: 0, reached: 0, noLongerReached: 0 }, figures: { artists: 2, venues: 0, cities: 0 }, told: { shows: 0, members: 0 }, print: 'c'.repeat(64) }
  const group = () => json({ error: 'This show is in another group. Nothing was saved.', reason: 'group', moving: [{ id: SHOW, title: 'Saved', group: OLD }], to: null, notes: [] }, 409)
  const { sent, handler } = taking([group(), json({ error: 'Check first.', reason: 'effect', effect }, 409)])
  await edit(t, stored({ date_time: '2025-03-13T02:00:00.000Z', series_id: OLD.id, series: OLD }), { [`/api/shows/${SHOW}`]: handler }, async ({ press, type, wait, dialog, submit, doc, closed, field }) => {
    const top = () => [...doc.querySelectorAll('[role="dialog"]')].at(-1)
    const answer = (text) => press([...top().querySelectorAll('button')].find((node) => node.textContent.trim() === text))
    await press('Add artist')
    await type('Search artists', 'nova')
    await wait(320)
    await press([...dialog().querySelectorAll('.show-editor-results button')][0])
    await press('Done')
    await act(async () => { field('Tour or festival').dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await press([...doc.querySelectorAll('[role="menuitemradio"]')][0])
    await submit()
    assert.match(top().textContent, /Remove this show from “Old Tour”\?/)
    await answer('Remove show')
    assert.match(top().textContent, /What changes for members/)
    assert.doesNotMatch(doc.body.textContent, /Remove this show from/, 'one question at a time')
    assert.deepEqual(closed, [])
    await answer('Save changes')
    assert.deepEqual(sent.map((body) => [body.series_id, body.series_from, body.effect_print]), [['', undefined, undefined], ['', OLD.id, undefined], ['', OLD.id, 'c'.repeat(64)]])
    assert.deepEqual(closed, [false])
  }, { isPast: true, mayGroup: true })
})

test('a festival lineup can be filtered, and reordering waits until the filter is cleared', async (t) => {
  const show_artists = Array.from({ length: 24 }, (_, index) => ({ artist: `Act ${index + 1}`, position: 'Support', artist_id: ARTIST.id, spotify_id: '', spotify_url: '', entry_id: `20000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}` }))
  await edit(t, stored({ show_artists }), {}, async ({ type, rows, press, button, dialog }) => {
    assert.match(dialog().textContent, /24 of 200/)
    await type('Filter this lineup', 'Act 13')
    assert.deepEqual(rows(), ['Act 13'])
    await press('Options for Act 13')
    assert.ok(button('Up').disabled && button('Down').disabled)
  })
})
