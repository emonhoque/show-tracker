// Venue Management, Missing details: the quick filters and their address, where Edit starts, and a list that is worked off in place.
// Rendered with the shared jsdom harness over the real rule and page arithmetic (lib/venue-details.ts); no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { json, mount, adminPage, adminProfile } from '../helpers/ui/route-harness.mjs'

const venue = (id, name, extra = {}) => ({
  id, slug: null, name, city: 'Lakeport', address: '1 Pier Road', image_url: null, created_at: null, region: 'MA', country: 'US',
  time_zone: 'America/New_York', show_count: 2, upcoming_count: 0, past_count: 2, last_show: null, aliases: [], possible_duplicate: false, ...extra,
})

/** Opens the page at an address, answering the directory and the edit routes from `venues`. */
async function open(t, query, venues, run, answers = {}) {
  const { missingPage } = await import('../../lib/venue-details.ts')
  const asked = []
  const change = (id) => (init) => { Object.assign(venues.find((row) => row.id === id), JSON.parse(init.body)); return json({ venue: { ...venues.find((row) => row.id === id) } }) }
  const routes = {
    '/api/profile': json(adminProfile),
    '/api/venues/directory': (_init, url) => {
      const at = (name) => Number(url.searchParams.get(name))
      asked.push(url.search)
      return json(url.searchParams.get('view') === 'missing'
        ? missingPage(venues, url.searchParams.get('missing'), at('offset'), at('limit'))
        : { total: venues.length, offset: 0, limit: 25, venues: venues.map((row) => ({ ...row, time_zone: undefined })) })
    },
    ...Object.fromEntries(venues.flatMap(({ id }) => [[`/api/venues/${id}`, change(id)], [`/api/venues/${id}/time-zone`, change(id)], [`/api/venues/${id}/region`, change(id)]])),
    ...answers,
  }
  const load = async () => {
    const loaded = await adminPage('components/admin/VenueManagement.tsx')()
    window.history.replaceState(null, '', `/profile/settings/admin/venues${query}`)
    return loaded
  }
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    await run({
      ...view, doc, asked,
      names: () => [...view.container.querySelectorAll('.admin-directory .identity-row-title')].map((node) => node.textContent),
      chips: () => [...view.container.querySelectorAll('.admin-missing-filters button')].map((chip) => `${chip.textContent}${chip.getAttribute('aria-pressed') === 'true' ? '*' : ''}`),
      chip: async (label) => view.click([...view.container.querySelectorAll('.admin-missing-filters button')].find((chip) => chip.textContent.startsWith(label)).textContent),
      flags: () => [...view.container.querySelectorAll('.admin-row-flags')].map((node) => [...node.children].map((flag) => flag.textContent)),
      edit: async (index) => {
        const button = view.container.querySelectorAll('.admin-directory .admin-fix')[index]
        button.focus()
        await act(async () => { button.click() })
        await view.settle()
      },
      fieldInFocus: () => doc.querySelector(`label[for="${doc.activeElement.id}"]`)?.textContent,
      type: async (value) => act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(doc.activeElement, value)
        doc.activeElement.dispatchEvent(new view.window.Event('input', { bubbles: true }))
      }),
      save: async () => {
        await act(async () => { [...doc.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Save venue').click() })
        await view.settle()
      },
      cancel: async () => {
        await act(async () => { [...doc.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Cancel').click() })
        await view.settle()
      },
    })
  }, {}, 1440)
}

test('Missing details: a view of its own, with counted quick filters kept in the address and short labels on the rows', async (t) => {
  await open(t, '?view=missing', [
    venue('v1', 'Harbor Hall', { address: null, region: null }),
    venue('v2', 'Lantern Room', { time_zone: null }),
    venue('v3', 'Pier Club', { region: null, country: 'GB' }),
    venue('v4', 'TBA', { address: null, time_zone: null, country: null }),
  ], async (view) => {
    assert.deepEqual(view.chips(), ['Anything missing2*', 'Location1', 'Street address1', 'Time zone1', 'Coordinates0', 'Artwork3'])
    assert.deepEqual(view.names(), ['Harbor Hall', 'Lantern Room'])
    assert.deepEqual(view.flags(), [['No address', 'No state'], ['No time zone']], 'artwork is optional, so it is not named here')
    assert.match(view.text(), /2 venues with details missing/)
    assert.match(view.asked.at(-1), /sort=shows&offset=0&limit=25&view=missing&missing=any/, 'most shows first')
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => button.textContent.startsWith('Filters')), 'the general filters stay with All venues')

    await view.chip('Artwork')
    assert.deepEqual(view.names(), ['Harbor Hall', 'Lantern Room', 'Pier Club'])
    assert.deepEqual(view.flags()[2], ['No artwork'])
    assert.equal(view.window.location.search, '?view=missing&missing=artwork')
    await view.chip('Anything missing')
    assert.equal(view.window.location.search, '?view=missing')
  })
})

test('Missing details: the filters it replaced open it, and All venues keeps its own', async (t) => {
  await open(t, '?filter=no_region', [venue('v1', 'Harbor Hall', { region: null })], async (view) => {
    assert.ok(view.chips().includes('Location1*'))
    assert.equal(view.window.location.search, '?view=missing&missing=location')
  })
  await open(t, '?filter=unused', [venue('v1', 'Harbor Hall', { address: null, region: null })], async (view) => {
    assert.match(view.asked.at(-1), /sort=name.*filter=unused/)
    assert.deepEqual(view.flags(), [['No address']])
    assert.equal(view.chips().length, 0)
  })
})

test('Missing details: Edit starts on the field to fill in', async (t) => {
  await open(t, '?view=missing', [
    venue('v1', 'Harbor Hall', { address: null, time_zone: null, region: null, country: null }),
    venue('v2', 'Lantern Room', { region: 'MA', country: null }),
  ], async (view) => {
    const starts = async (index) => { await view.edit(index); const field = view.fieldInFocus(); await view.cancel(); return field }
    assert.equal(await starts(0), 'Street address', 'the first of what is missing')
    assert.equal(await starts(1), 'Country')
    await view.chip('Location')
    assert.equal(await starts(0), 'Region')
    await view.chip('Time zone')
    assert.equal(await starts(0), 'Time zone')
    await view.chip('Artwork')
    await view.edit(0)
    assert.equal(view.doc.activeElement.id, 'venue-artwork-upload')
  })
})

test('Missing details: a completed venue leaves the list, the keyboard goes on from its place, and the end says so', async (t) => {
  await open(t, '?view=missing&missing=address', [venue('v1', 'Harbor Hall', { address: null }), venue('v2', 'Lantern Room', { address: null }), venue('v3', 'Pier Club', { time_zone: null })], async (view) => {
    let moved = 0
    view.window.HTMLElement.prototype.scrollIntoView = () => { moved++ }
    await view.edit(0)
    await view.type('9 Quay Street')
    await view.save()
    assert.deepEqual(view.names(), ['Lantern Room'])
    assert.deepEqual(view.chips(), ['Anything missing2', 'Location0', 'Street address1*', 'Time zone1', 'Coordinates0', 'Artwork3'])
    assert.equal(view.doc.activeElement, view.container.querySelector('.admin-directory .admin-fix'), 'the next venue’s Edit')
    assert.equal(moved, 0, 'the page is not moved')

    await view.edit(0)
    await view.type('10 Quay Street')
    await view.save()
    assert.match(view.text(), /Everything is filled in.*Every venue has a street address/)
    assert.match(view.doc.activeElement.textContent, /^Street address/)
  })
})

test('Missing details: when the last venue of the last page is completed, the page before it is shown', async (t) => {
  const venues = Array.from({ length: 26 }, (_, index) => venue(`v${index}`, `Room ${index}`, { address: null }))
  await open(t, '?view=missing', venues, async (view) => {
    await view.click('Next')
    assert.deepEqual(view.names(), ['Room 25'])
    await view.edit(0)
    await view.type('9 Quay Street')
    await view.save()
    assert.equal(view.names().length, 25)
    assert.equal(view.names()[0], 'Room 0')
    assert.match(view.asked.at(-1), /offset=0&/)
  })
})

test('naming the clock its shows are read on already is one confirmation, after the server found that nothing changes', async (t) => {
  const { planCorrection } = await import('../../lib/venue-dates/plan.ts')
  const EASTERN = 'America/New_York', print = 'b'.repeat(64)
  // The second show's written time and stored start disagree already: that is said, and stays as it is.
  const shows = [{ id: 's1', title: 'Quiet Night', date_time: '2026-06-13T00:00:00Z', time_local: '20:00' }, { id: 's2', title: 'Late Night', date_time: '2026-06-14T03:00:00Z', time_local: '20:00' }]
  const row = venue('v1', 'Lake Hall', { time_zone: null }), sent = []
  await open(t, '?view=missing&missing=time_zone', [row], async (view) => {
    await view.edit(0)
    await view.type(EASTERN)
    await view.save()
    const dialog = () => view.doc.querySelector('[role="dialog"]')
    assert.match(dialog().textContent, /Set New York time for Lake Hall\?New York time is the clock its 2 shows have already.*no start time, date, figure, goal or badge changes.*For 1 show/)
    assert.equal(dialog().querySelectorAll('input').length, 0)
    await act(async () => [...dialog().querySelectorAll('button')].find((node) => node.textContent === 'Set time zone').click())
    await view.settle()
    assert.deepEqual(sent.map((body) => body.print), [undefined, print])
    assert.equal(view.doc.querySelector('[role="dialog"]'), null)
  }, {
    '/api/venues/v1/time-zone': () => json({ error: 'has shows', code: 'has_shows' }, 409),
    '/api/venues/v1/dates': (init) => {
      const body = JSON.parse(init.body)
      sent.push(body)
      if (body.print) { row.time_zone = body.time_zone; return json({ time_zone: body.time_zone, shows: 0 }) }
      return json({ preview: {
        venue: { id: 'v1', name: 'Lake Hall', city: 'Lakeport', time_zone: null }, time_zone: EASTERN, print, unchanged: true,
        shows: planCorrection(shows, null, EASTERN, {}).map((show) => ({ ...show, going: 1, recycled: false })), badges: [], keptDates: 0, years: [], goals: { changed: 0, reached: 0, noLongerReached: 0 },
      } })
    },
  })
})

test('the time zone of a venue with shows opens the check of their start times, and saves only what was shown', async (t) => {
  const { planCorrection } = await import('../../lib/venue-dates/plan.ts')
  const LA = 'America/Los_Angeles', print = 'a'.repeat(64)
  const shows = [{ id: 's1', title: 'Quiet Night', date_time: '2026-06-13T00:00:00Z', time_local: '20:00' }, { id: 's2', title: 'Late Night', date_time: '2026-06-14T02:00:00Z', time_local: '20:00' }]
  const row = venue('v1', 'Canyon Hall', { time_zone: null }), sent = []
  await open(t, '?view=missing&missing=time_zone', [row], async (view) => {
    const button = (label) => [...view.doc.querySelectorAll('[role="dialog"] button')].find((node) => node.textContent.trim().startsWith(label))
    await view.edit(0)
    await view.type(LA)
    await view.save()
    const dialog = () => view.doc.querySelector('[role="dialog"]')
    assert.match(dialog().textContent, /Check the start times at Canyon Hall/)
    assert.match(dialog().textContent, /New York time, because it has no time zone.*Los Angeles time/)
    assert.match(dialog().textContent, /1 show to answer.*Late Night/)
    assert.equal(button('1 still to answer').disabled, true)
    await act(async () => { view.doc.querySelector('input[name="venue-dates-s2"][value="start"]').click() })
    await view.settle()
    assert.match(dialog().textContent, /Shows in 2026 change for 2 members.*1 badge would become possible/)
    await act(async () => { button('Save time zone and times').click() })
    await view.settle()
    assert.deepEqual(sent.map(({ answers, print: seen }) => [answers, seen]), [[{}, undefined], [{ s2: 'start' }, undefined], [{ s2: 'start' }, print]])
    assert.equal(view.doc.querySelector('[role="dialog"]'), null)
  }, {
    '/api/venues/v1/time-zone': () => json({ error: 'has shows', code: 'has_shows' }, 409),
    '/api/venues/v1/dates': (init) => {
      const body = JSON.parse(init.body)
      sent.push(body)
      if (body.print) { row.time_zone = body.time_zone; return json({ time_zone: body.time_zone, shows: 1 }) }
      return json({ preview: {
        venue: { id: 'v1', name: 'Canyon Hall', city: 'Lakeport', time_zone: null }, time_zone: LA, print,
        shows: planCorrection(shows, null, LA, body.answers).map((show) => ({ ...show, going: 1, recycled: false })),
        badges: [{ member: 'Ada', badge: 'Regular', year: 2026 }], keptDates: 0, years: [{ year: 2026, members: 2 }], goals: { changed: 0, reached: 0, noLongerReached: 0 },
      } })
    },
  })
})
