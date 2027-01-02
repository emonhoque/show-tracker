// Two people with the same form open: what one of them left alone is not sent, so the other's change of it stays. Each dialog is opened,
// one detail is changed, and the page behind it reads a newer record before Save. Shows, groups and venue guides have tests of their own.
// Synthetic data only, rendered with the shared jsdom harness.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { root, json, mount, SERIES_A } from '../helpers/ui/route-harness.mjs'

const ID = '30000000-0000-4000-8000-0000000000e1'
const nothing = () => {}

/** Opens `part` of `file` with `props`, runs `change`, gives the page the `newer` props, saves with `button` and returns what was sent. */
async function saved(t, { file, part, props, newer = {}, url, method, button = 'Save', change }) {
  const sent = []
  let update
  const load = async () => {
    const parts = await import(new URL(file, root).href)
    return { default: function Page() {
      const [now, setNow] = useState(props)
      update = setNow
      return createElement(parts[part], { open: true, onOpenChange: nothing, onClose: nothing, onSaved: nothing, onCloseAutoFocus: nothing, ...now })
    } }
  }
  await mount(t, load, { [url]: (init) => {
    if ((init?.method ?? 'GET') === method) sent.push(JSON.parse(init.body))
    return json({ ok: true, artist: props.value, venue: props.value, series: props.series })
  } }, async (view) => {
    const doc = view.window.document
    const type = async (el, value) => {
      assert.ok(el, 'the field is there')
      await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
        el.dispatchEvent(new view.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      })
    }
    const click = async (el) => { assert.ok(el, 'the button is there'); await act(async () => { el.click() }); await view.settle() }
    const press = (label) => click([...doc.querySelectorAll('button')].find((node) => node.textContent.trim() === label))
    await change({ doc, type, click, press })
    await act(async () => { update({ ...props, ...newer }) })
    await press(button)
  })
  return sent
}

test('an artist, a venue and a group: a newer record behind the open form is not put back to what it was', async (t) => {
  const artist = { id: ID, artist_name: 'Synthetic Artist', disambiguation: null, image_url: null, spotify_id: null }
  assert.deepEqual(await saved(t, {
    file: 'components/EntityDialogs.tsx', part: 'ArtistEditDialog', url: `/api/artists/${ID}`, method: 'PATCH', button: 'Save artist',
    props: { value: artist }, newer: { value: { ...artist, artist_name: 'Renamed by somebody else' } },
    change: ({ doc, type }) => type(doc.querySelector('input[maxlength="80"]'), 'US'),
  }), [{ disambiguation: 'US' }])

  const venue = { id: ID, name: 'Harbor Hall', city: 'Boston', address: null, image_url: null, time_zone: null, region: null, country: null }
  assert.deepEqual(await saved(t, {
    file: 'components/EntityDialogs.tsx', part: 'VenueEditDialog', url: `/api/venues/${ID}`, method: 'PATCH', button: 'Save venue',
    props: { value: venue }, newer: { value: { ...venue, name: 'Harbor Hall North' } },
    change: ({ doc, type }) => type(doc.querySelector('[data-field="address"]'), '1 Pier Road'),
  }), [{ address: '1 Pier Road' }])

  assert.deepEqual(await saved(t, {
    file: 'components/SeriesDialog.tsx', part: 'SeriesDialog', url: `/api/series/${SERIES_A.id}`, method: 'PATCH', button: 'Save group',
    props: { series: SERIES_A }, newer: { series: { ...SERIES_A, name: 'Winter Tour 2027' } },
    change: ({ doc, type }) => type(doc.querySelector('textarea'), 'All dates'),
  }), [{ description: 'All dates' }])
})

test('festival information: an edit sends the changed detail alone; without a change nothing is sent', async (t) => {
  const info = [{ id: 'm1', kind: 'map', title: 'Grounds map', body: 'Both stages.', url: 'https://example.com/map', sort_order: 0, created_at: '2027-06-01T10:00:00Z' }]
  const entry = { file: 'components/companion/FestivalInfo.tsx', part: 'FestivalInfoDialog', url: '/api/series/f1/festival/info/m1', method: 'PATCH', props: { festivalId: 'f1', info, onChanged: nothing } }
  assert.deepEqual(await saved(t, { ...entry, change: async ({ doc, type, press }) => { await press('Edit Grounds map'); await type(doc.querySelector('textarea'), 'Three stages.') } }), [{ body: 'Three stages.' }])
  assert.deepEqual(await saved(t, { ...entry, change: async ({ doc, type, press }) => { await press('Edit Grounds map'); await type(doc.querySelector('input[type="url"]'), '') } }), [{ url: null }])
  assert.deepEqual(await saved(t, { ...entry, change: ({ press }) => press('Edit Grounds map') }), [])
})

test('festival branding: a changed stage color leaves the logo and the banner alone', async (t) => {
  const branding = { accent: null, logo_url: null, banner_url: null, stage_colors: {} }
  const look = {
    file: 'components/companion/FestivalLookDialog.tsx', part: 'FestivalLookDialog', url: '/api/series/f1/festival/branding', method: 'PUT',
    props: { festivalId: 'f1', name: 'Spring Bloom', branding, days: [{ schedule: [{ stage: 'Main' }] }] },
    newer: { branding: { ...branding, logo_url: 'https://example.com/logo.png' } },
  }
  const [body] = await saved(t, { ...look, change: ({ doc, type }) => type(doc.querySelector('select'), doc.querySelectorAll('select option')[1].value) })
  assert.deepEqual(Object.keys(body), ['stage_colors'])
  assert.deepEqual(Object.keys(body.stage_colors), ['Main'])
  assert.deepEqual(await saved(t, { ...look, change: nothing }), [])
})

test('day-of information: the text and the switch are saved each for itself', async (t) => {
  const day = {
    file: 'components/companion/DayOfDetailsDialog.tsx', part: 'DayOfDetailsDialog', url: `/api/shows/${ID}/companion`, method: 'PUT',
    props: { showId: ID, showTitle: 'Harbor Night', details: 'Gate B', autoTab: true }, newer: { details: 'Gate B, bring ID', autoTab: true },
  }
  assert.deepEqual(await saved(t, { ...day, change: ({ doc, click }) => click(doc.querySelector('[role="switch"]')) }), [{ auto_tab: false }])
  assert.deepEqual(await saved(t, { ...day, newer: { autoTab: false }, change: ({ doc, type }) => type(doc.querySelector('textarea'), 'Gate C') }), [{ details: 'Gate C' }])
  assert.deepEqual(await saved(t, { ...day, change: nothing }), [])
})

test('a secret badge: a corrected description leaves the name and the unlock type alone', async (t) => {
  const definition = { id: ID, name: 'Night Owl', description: 'Stayed until the end', scope: 'per_show', locked: false }
  assert.deepEqual(await saved(t, {
    file: 'app/profile/badges/admin/BadgeDialogs.tsx', part: 'EditBadgeDialog', url: '/api/badges/admin', method: 'PATCH', button: 'Save changes', props: { definition },
    change: ({ doc, type }) => type(doc.querySelector('textarea') ?? doc.querySelectorAll('input')[1], 'Stayed until the very end'),
  }), [{ id: ID, description: 'Stayed until the very end' }])
})

test('a presale goes with what its form was opened with, so the server can tell what was changed', async (t) => {
  const presale = {
    id: ID, show_id: ID, presale_type: 'fan_club', starts_at: '2027-02-12T15:00:00+00:00', time_zone: 'America/New_York', provider: 'Ticketmaster', link: null, shareable_code: 'FAN2027',
    cancelled_at: null, can_manage: true, reminder_state: 'scheduled', reminder_at: null, announcement_state: null,
  }
  const [body] = await saved(t, {
    file: 'components/PresaleDialog.tsx', part: 'PresaleDialog', url: `/api/shows/${ID}/presales/${ID}`, method: 'PUT', button: 'Save presale',
    props: { showId: ID, presale }, newer: { presale: { ...presale, provider: 'Somebody else' } },
    change: ({ doc, type }) => type(doc.querySelector('input[type="url"]'), 'https://example.test/sale'),
  })
  const opened = { type: 'fan_club', startsLocal: '2027-02-12T10:00', timeZone: 'America/New_York', provider: 'Ticketmaster', link: null, code: 'FAN2027' }
  assert.deepEqual(body, { ...opened, link: 'https://example.test/sale', codeIsShareable: true, opened })
})
