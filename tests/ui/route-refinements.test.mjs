// Entity history and later refinements: MAINT-13B, MAINT-13C and MAINT-15 behaviour (history filters, profiles, merch, calendar agenda, Music artists, password recovery).
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, profile, json, pending, mount, failure, page, alertText, selectTab, selectedTab, listShow, cards, type } from '../helpers/ui/route-harness.mjs'

// ---- MAINT-13B: ShowHistory grouping/limit, action promotion and My Shows -------------------------

// MAINT-15 part B (decision D2) replaces the six-show preview of MAINT-13B §5.4: every past show is listed.
test('groupPastShows lists every show newest first; rendering in batches never changes the year counts', async () => {
  const { HISTORY_BATCH, groupPastShows } = await import(new URL('components/detail/ShowHistory.tsx', root).href)
  assert.equal(HISTORY_BATCH, 50)
  const shows = [
    { id: '1', date_time: '2025-11-10T01:00:00Z' },
    { id: '2', date_time: '2026-01-01T04:00:00Z' }, // Dec 31, 2025 Eastern
    ...Array.from({ length: 7 }, (_, i) => ({ id: `2026-${i}`, date_time: `2026-0${i + 2}-15T01:00:00Z` })),
  ]
  const all = groupPastShows(shows)
  assert.deepEqual([all.totalCount, all.remaining], [9, 0])
  assert.deepEqual(all.groups.map((g) => [g.year, g.shows.length, g.totalCount]), [[2026, 7, 7], [2025, 2, 2]])
  assert.equal(all.groups[0].shows[0].id, '2026-6', 'newest show first')
  const batch = groupPastShows(shows, 6)
  assert.deepEqual(batch.groups.map((g) => [g.year, g.shows.length, g.totalCount]), [[2026, 6, 7]], 'a year counts every listed show, rendered or not')
  assert.equal(batch.remaining, 3)
})

test('entity history lists more than 500 past shows, renders them progressively, and filters to my own through the address', async (t) => {
  const { ShowHistory } = await import(new URL('components/detail/ShowHistory.tsx', root).href)
  // 520 past shows over three Eastern years; I went to every fourth.
  const shows = Array.from({ length: 520 }, (_, i) => ({
    id: `s${i}`, date_time: new Date(Date.UTC(2024, 0, 1, 23) + i * 2 * 86_400_000).toISOString(), mine: i % 4 === 0,
  }))
  const personal = { label: 'I went', matches: (show) => show.mine, emptyText: 'You have not marked Went on any past show here.' }
  const drawings = new Map()
  const Row = ({ id }) => { drawings.set(id, (drawings.get(id) ?? 0) + 1); return createElement('article', { className: 'history-row' }, id) }
  const History = () => createElement(ShowHistory, { shows, personal, renderShow: (show) => createElement(Row, { key: show.id, id: show.id }) })
  await mount(t, async () => ({ default: History }), {}, async (view) => {
    const rows = () => view.container.querySelectorAll('.history-row').length
    const yearCounts = () => [...view.container.querySelectorAll('.detail-year > h3')].map((h) => h.textContent.replace(/\s+/g, ' ').trim())
    assert.match(view.text(), /Past shows520 shows/, 'the total is every past show, beyond the old 500 cap')
    assert.equal(rows(), 10, 'the first screen renders with the page')
    await view.until(() => rows() === 50)
    assert.equal(rows(), 50, 'and the rest of the first batch follows by itself')
    assert.equal(Math.max(...drawings.values()), 1, 'a row already there is not drawn again while the others come')
    assert.match(view.text(), /Show 50 more \(470 left\)/)
    const years = new Map()
    for (const show of shows) {
      const year = new Date(show.date_time).getUTCFullYear()
      years.set(year, (years.get(year) ?? 0) + 1)
    }
    assert.equal(yearCounts()[0], `2026 ${years.get(2026)} shows`, 'a year heading counts the whole year, not only rendered rows')
    await view.click('Show 50 more (470 left)')
    await view.until(() => rows() === 100)
    assert.equal(rows(), 100)
    for (let i = 0; i < 9; i++) {
      await view.until(() => rows() === 100 + i * 50)
      const button = [...view.container.querySelectorAll('button')].find((b) => /^Show \d+ more/.test(b.textContent.trim()))
      await view.click(button.textContent.trim())
    }
    await view.until(() => rows() === 520)
    assert.equal(rows(), 520, 'every past show is reachable')
    assert.ok(![...view.container.querySelectorAll('button')].some((b) => /more/.test(b.textContent)), 'no button once everything is listed')
    assert.deepEqual(yearCounts(), [...years].sort(([a], [b]) => b - a).map(([year, count]) => `${year} ${count} shows`))

    // The personal filter: in the address (so Back keeps it), never saved; counts follow what is listed.
    const radio = [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.value === 'mine')
    await act(async () => { radio.click() })
    await view.settle()
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), 'mine')
    assert.equal(view.window.localStorage.length, 0)
    assert.match(view.text(), /130 of 520 shows/)
    await view.until(() => rows() === 50)
    assert.equal(rows(), 50, 'a new filter starts from the first batch')
    const all = [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.value === 'all')
    await act(async () => { all.click() })
    await view.settle()
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), null)
    assert.match(view.text(), /520 shows/)
  })

  // An empty personal result says so.
  const none = () => createElement(ShowHistory, { shows: shows.slice(1, 4), personal, renderShow: (show) => createElement('article', { key: show.id }, show.id) })
  globalThis.routeStatesSearch = '?history=mine'
  try {
    await mount(t, async () => ({ default: none }), {}, async (view) => {
      assert.match(view.text(), /0 of 3 shows/)
      assert.match(view.text(), /You have not marked Went on any past show here\./)
    })
  } finally {
    delete globalThis.routeStatesSearch
  }
})

// MAINT-15 final corrections: Seen by me is decided on the server (Going on a past show and Artists Seen includes the
// artist), so the artist page reads it again after either changes instead of waiting for a reload.
test('Seen by me follows a Went change and an Artists Seen save without a reload; a failed refresh keeps the page', async (t) => {
  const ARTIST = '20000000-0000-4000-8000-000000000a01'
  const SHOW = '10000000-0000-4000-8000-000000000b01'
  const server = { going: false, sawArtist: true, artistFails: false, artistReads: 0 }
  const show = () => ({
    ...listShow(SHOW, 'History Night', '10', { date_time: '2025-03-10T01:00:00Z' }),
    show_artists: [{ artist: 'Aurora Lane', position: 'Headliner', artist_id: ARTIST }],
    myStatus: server.going ? 'going' : null,
    ...(server.going && server.sawArtist ? { seenByMe: true } : {}),
  })
  const payload = () => ({
    artist: { id: ARTIST, artist_name: 'Aurora Lane', disambiguation: null, image_url: null, spotify_url: null, is_active: false },
    stats: {
      community: { pastShows: 1, upcomingShows: 0, membersAttended: 0, attendances: 0 },
      personal: { attended: 0, firstAttended: null, lastAttended: null, upcomingGoing: 0, upcomingMaybe: 0 },
    },
    billing: { Headliner: 1, Support: 0, Local: 0, Unspecified: 0 },
    shows: [show()],
    releases: [],
  })
  const sheet = () => ({
    eligible: true, custom: !server.sawArtist, lineupRevision: 1, stateVersion: 1,
    artists: [{ key: 'k1', name: 'Aurora Lane', note: null, billing: 'Headliner', entryIds: ['e1'], selected: server.sawArtist, isNew: false }],
  })
  const routes = {
    [`/api/artists/${ARTIST}`]: () => { server.artistReads += 1; return server.artistFails ? failure() : json(payload()) },
    '/api/rsvp': () => { server.going = true; return json({ ok: true }) },
    '/api/rsvp/remove': () => { server.going = false; return json({ ok: true }) },
    [`/api/rsvps/${SHOW}`]: () => json({ going: [], maybe: [], not_going: [] }),
    [`/api/shows/${SHOW}/attendance`]: (init) => {
      if (init?.method === 'PUT') server.sawArtist = JSON.parse(init.body).entryIds.includes('e1')
      return json(init?.method === 'PUT' ? { stateVersion: 2 } : sheet())
    },
    [`/api/shows/${SHOW}/attendance/preview`]: () => json({ badges: [] }),
  }
  // Imported once the page's document exists, like every page here (Radix picks its layout effect when first loaded).
  const loadPage = async () => {
    const { ArtistDetail } = await import(new URL('components/ArtistDetail.tsx', root).href)
    return { default: () => createElement(ArtistDetail, { artistId: ARTIST }) }
  }
  await mount(t, loadPage, routes, async (view) => {
    const body = view.window.document.body
    const press = async (label) => {
      const button = [...body.querySelectorAll('button')].filter((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label).at(-1)
      assert.ok(button, `no "${label}" button`)
      await act(async () => { button.click() })
      await view.settle()
    }
    const filter = async (value) => {
      const radio = [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.value === value)
      await act(async () => { radio.click() })
      await view.settle()
    }
    assert.equal(server.artistReads, 1)
    await filter('mine')
    assert.match(view.text(), /0 of 1 show(?!s)/, 'not seen before Went')
    assert.match(view.text(), /You haven’t seen Aurora Lane yet/)
    await filter('all')

    // Went on the past show: the server now counts it (Artists Seen defaults to every billed artist).
    await press('I went')
    assert.equal(server.going, true)
    assert.equal(server.artistReads, 2, 'the page reads its flags again after the RSVP')
    await filter('mine')
    assert.match(view.text(), /1 of 1 show(?!s)/, 'Seen by me lists the show without a reload')
    assert.match(view.text(), /You’ve seen Aurora Lane once/, 'the sentence that opens the page follows too')

    // Artists Seen without this artist: the show leaves Seen by me once saved.
    await press('Expand History Night')
    await press('Artists Seen')
    await press('Clear all')
    await press('Save')
    assert.equal(server.sawArtist, false)
    assert.equal(server.artistReads, 3, 'the page reads its flags again after Artists Seen is saved')
    assert.match(view.text(), /0 of 1 show(?!s)/, 'deselecting the artist removes the show from Seen by me')
    assert.match(view.text(), /No past show here where you saw this artist/)
    assert.match(view.text(), /You haven’t seen Aurora Lane yet/, 'going to the show is not claimed as seeing the artist')

    // A failed refresh keeps the page as it was, with no error state; the RSVP still clears the flag at once.
    server.sawArtist = true
    await filter('all')
    server.artistFails = true
    await press('I went') // currently Went: removes the RSVP
    assert.equal(server.going, false)
    assert.equal(server.artistReads, 4)
    assert.match(view.text(), /Past shows/, 'the history is still shown')
    assert.doesNotMatch(alertText(view), /Could not load this artist/)
    await filter('mine')
    assert.match(view.text(), /0 of 1 show(?!s)/)
  })
})

test('a venue page says what is mine there: my visits and the artists I saw; nothing empty is shown', async (t) => {
  const ID = '20000000-0000-4000-8000-000000000d10'
  const page = (extra) => ({
    venue: { id: ID, name: 'Sample Hall', city: 'Boston', address: null, image_url: null },
    stats: { community: { pastShows: 0, upcomingShows: 0, membersAttended: 0, attendances: 0 }, personal: { attended: 0, firstAttended: null, lastAttended: null, upcomingGoing: 0, upcomingMaybe: 0 } },
    shows: [], seenHere: [], stamp: null, ...extra,
  })
  const past = listShow('10000000-0000-4000-8000-000000000d01', 'First Night', '10', { date_time: '2025-02-10T01:00:00Z', myStatus: 'going' })
  const loadPage = async () => {
    const { VenueDetail } = await import(new URL('components/VenueDetail.tsx', root).href)
    return { default: () => createElement(VenueDetail, { venueId: ID }) }
  }
  const open = (extra, check) => mount(t, loadPage, { [`/api/venues/${ID}`]: () => json(page(extra)) }, async (view) => { await view.settle(); await check(view) })

  await open({}, async (view) => {
    assert.match(view.text(), /You haven’t been here yet/)
    assert.doesNotMatch(view.text(), /Artists you’ve seen here|People who visited|Total visits/)
    assert.equal(view.container.querySelector('a[href="/profile/passport"]'), null, 'opening the page gives no stamp')
  })
  await open({ shows: [past], seenHere: [{ key: 'a', id: 'a', slug: 'aurora', name: 'Aurora Lane', image: null, shows: 1 }, { key: 'n', id: null, slug: null, name: 'The Larks', image: null, shows: 1 }] }, async (view) => {
    assert.match(view.text(), /You’ve been here once/)
    assert.ok([...view.container.querySelectorAll('a')].some((link) => link.getAttribute('href') === '/artists/aurora'))
    assert.ok(![...view.container.querySelectorAll('a')].some((link) => link.textContent.includes('The Larks')), 'an unlinked name leads nowhere')
  })
  await open({ shows: [past], seenHere: null }, async (view) => {
    assert.match(view.text(), /could not/i, 'a failed read is not shown as nobody')
  })
})

// MAINT-15 hosted finding (DEC-271): the history filter could not be toggled on the hosted artist and venue pages. It
// wrote the address with the router's own history state, which Next takes for its own write and ignores.
test('the artist, venue and event group history filters toggle both ways, follow the address and keep upcoming shows', async (t) => {
  const nextRouter = readFileSync(new URL('node_modules/next/dist/client/components/app-router.js', root), 'utf8')
  assert.match(nextRouter, /data\?\.__NA \|\| data\?\._N/, 'the navigation stub above still matches Next: update both together')

  const history = (id, title, day, extra) => listShow(id, title, day, { date_time: `2025-02-${day}T01:00:00Z`, ...extra })
  const pastAndUpcoming = [
    history('10000000-0000-4000-8000-000000000c01', 'Went There', '10', { myStatus: 'going', seenByMe: true }),
    history('10000000-0000-4000-8000-000000000c02', 'Missed It', '11'),
    listShow('10000000-0000-4000-8000-000000000c03', 'Next Year', '12'),
  ]
  const stats = {
    community: { pastShows: 2, upcomingShows: 1, membersAttended: 1, attendances: 1 },
    personal: { attended: 1, firstAttended: null, lastAttended: null, upcomingGoing: 0, upcomingMaybe: 0 },
  }
  const ID = '20000000-0000-4000-8000-000000000c10'
  const detail = (file, name, prop) => async () => {
    const component = (await import(new URL(file, root).href))[name]
    return { default: () => createElement(component, { [prop]: ID }) }
  }
  const pages = [
    ['artist', 'Seen by me', detail('components/ArtistDetail.tsx', 'ArtistDetail', 'artistId'), {
      [`/api/artists/${ID}`]: () => json({ artist: { id: ID, artist_name: 'Aurora Lane', disambiguation: null, image_url: null, spotify_url: null, is_active: false }, stats, billing: { Headliner: 3, Support: 0, Local: 0, Unspecified: 0 }, shows: pastAndUpcoming, releases: [] }),
    }],
    ['venue', 'I went', detail('components/VenueDetail.tsx', 'VenueDetail', 'venueId'), {
      [`/api/venues/${ID}`]: () => json({ venue: { id: ID, name: 'Sample Hall', city: 'Boston', address: null, image_url: null }, stats, shows: pastAndUpcoming }),
    }],
    ['event group', 'I went', detail('components/SeriesDetail.tsx', 'SeriesDetail', 'seriesId'), {
      [`/api/series/${ID}`]: () => json({ series: { id: ID, name: 'Sample Run', type: 'other', description: null }, shows: pastAndUpcoming }),
    }],
  ]
  for (const [kind, label, loadPage, routes] of pages) {
    await mount(t, loadPage, routes, async (view) => {
      const radio = (value) => view.container.querySelector(`input[type="radio"][value="${value}"]`)
      const choose = async (value) => {
        await act(async () => { radio(value).click() })
        await view.settle()
      }
      const state = () => ({
        checked: radio('mine').checked ? 'mine' : 'all',
        address: new URL(view.window.location.href).searchParams.get('history'),
        listed: cards(view).sort(),
      })
      const all = { checked: 'all', address: null, listed: ['Missed It', 'Next Year', 'Went There'] }
      const mine = { checked: 'mine', address: 'mine', listed: ['Next Year', 'Went There'] }
      assert.match(view.text(), new RegExp(label), kind)
      assert.deepEqual(state(), all, `${kind}: all shows at first`)
      const entries = view.window.history.length
      await choose('mine')
      assert.deepEqual(state(), mine, `${kind}: filtered, with the upcoming show kept`)
      await choose('all')
      assert.deepEqual(state(), all, `${kind}: back to all`)
      await choose('mine')
      assert.deepEqual(state(), mine, `${kind}: and again`)
      assert.equal(view.window.history.length, entries, `${kind}: the filter adds no history entries`)
      assert.equal(view.window.history.state.__NA, true, `${kind}: the entry is still the router's, so Back can restore it`)

      // Back from a page opened over this one, then Forward again: the filter follows the address both times.
      await act(async () => { view.window.history.pushState(null, '', '/shows/elsewhere') })
      await view.settle()
      assert.equal(state().checked, 'all', `${kind}: the other address carries no filter`)
      await act(async () => { view.window.history.back(); await new Promise((resolve) => setTimeout(resolve, 30)) })
      await view.settle()
      assert.deepEqual(state(), mine, `${kind}: Back restores the filter`)
      await act(async () => { view.window.history.forward(); await new Promise((resolve) => setTimeout(resolve, 30)) })
      await view.settle()
      assert.equal(state().checked, 'all', `${kind}: Forward leaves it again`)
    })
  }
})

// MAINT-15 (DEC-272): the lightweight artist view reuses the artist page's parts, has no show figures, and tracks only
// when asked.
test('the Spotify artist view shows identity and releases without statistics, tracks only on request, and degrades', async (t) => {
  const SPOTIFY = 'G'.repeat(22)
  const server = { details: true, posts: [], trackFails: true }
  const payload = () => json({
    artist: { spotifyId: SPOTIFY, name: 'Guest Without Profile', imageUrl: null, genres: server.details ? ['dream sample'] : [] },
    detailsUnavailable: !server.details,
    releases: [{ id: 'r1', name: 'Joint Single', release_type: 'single', release_date: '2026-11-20', artists: [], credits: [
      { name: 'Host Act', artistId: '20000000-0000-4000-8000-000000000d01', slug: 'host-act', spotifyId: 'A'.repeat(22) },
      { name: 'Guest Without Profile', artistId: null, slug: null, spotifyId: SPOTIFY },
    ] }],
    releasesUnavailable: false,
  })
  const routes = {
    [`/api/artists/spotify/${SPOTIFY}`]: payload,
    '/api/artists': (init) => {
      server.posts.push([init.method, JSON.parse(init.body)])
      return server.trackFails ? json({ error: 'Could not add artist' }, 500) : json({ id: '20000000-0000-4000-8000-000000000d02', slug: 'guest-without-profile', artist_name: 'Guest Without Profile' })
    },
  }
  const loadPage = async () => {
    const { SpotifyArtistDetail } = await import(new URL('components/SpotifyArtistDetail.tsx', root).href)
    return { default: () => createElement(SpotifyArtistDetail, { spotifyId: SPOTIFY }) }
  }
  const spotifyLink = (view) => view.container.querySelector(`a[href="https://open.spotify.com/artist/${SPOTIFY}"]`)
  globalThis.routeStatesReplaced = []
  await mount(t, loadPage, routes, async (view) => {
    assert.equal(view.container.querySelector('h1').textContent, 'Guest Without Profile')
    assert.match(view.text(), /Artist · dream sample/)
    assert.match(spotifyLink(view).textContent, /Open on Spotify/)
    assert.ok(!view.has('.detail-figures') && !view.has('input[type="radio"]'), 'no attendance figures or history filter')
    assert.equal(view.container.querySelector('a[href="/artists/host-act"]').textContent, 'Host Act')
    assert.ok(!view.has(`a[href="/artists/spotify/${SPOTIFY}"]`), 'no link to itself')
    assert.deepEqual(server.posts, [], 'opening the view tracks nothing')

    await view.click('Track artist')
    assert.match(alertText(view), /Could not add artist/)
    assert.deepEqual(globalThis.routeStatesReplaced, [])
    server.trackFails = false
    await view.click('Track artist')
    assert.deepEqual(server.posts.at(-1), ['POST', { spotifyId: SPOTIFY }])
    assert.deepEqual(globalThis.routeStatesReplaced, ['/artists/guest-without-profile'])
  })

  server.details = false
  await mount(t, loadPage, routes, async (view) => {
    assert.match(view.text(), /Spotify artwork and details are unavailable right now\./)
    assert.ok(spotifyLink(view))
    assert.ok(![...view.container.querySelectorAll('button')].some((b) => b.textContent.includes('Track artist')))
  })

  globalThis.routeStatesReplaced = []
  await mount(t, loadPage, { [`/api/artists/spotify/${SPOTIFY}`]: json({ record: { id: '20000000-0000-4000-8000-000000000d02', slug: 'now-has-a-profile' } }) }, async () => {
    assert.deepEqual(globalThis.routeStatesReplaced, ['/artists/now-has-a-profile'])
  })
})

test('splitEntityActions promotes the first non-destructive menu action only when no primary action exists', async () => {
  const { splitEntityActions } = await import(new URL('components/detail/EntityActions.tsx', root).href)
  const edit = { label: 'Edit artist', danger: false }
  const del = { label: 'Delete artist', danger: true }
  assert.deepEqual(splitEntityActions(true, [edit, del]), { promoted: null, menuItems: [edit, del] })
  assert.deepEqual(splitEntityActions(false, [edit, del]), { promoted: edit, menuItems: [del] })
  assert.deepEqual(splitEntityActions(false, [edit]), { promoted: edit, menuItems: [] })
  assert.deepEqual(splitEntityActions(false, [del]), { promoted: null, menuItems: [del] })
  assert.deepEqual(splitEntityActions(false, [false, null, edit]), { promoted: edit, menuItems: [] })
  assert.deepEqual(splitEntityActions(false, [edit, del], false), { promoted: null, menuItems: [edit, del] })
})

test('My Shows links to community profile, labels private spending, and shows month-only Past headings', async (t) => {
  const memberProfile = { ...profile, username: 'fixture_user' }
  const costShow = (id, title, date_time) => ({
    id, title, date_time, venue: 'Fixture Hall', city: 'Boston',
    show_artists: [], costs: [], total_cents: 0, my_status: 'going', rsvps: { going: [], maybe: [], not_going: [] },
  })
  await mount(t, page('app/profile/ProfilePage.tsx'), {
    '/api/profile': json(memberProfile),
    '/api/profile/overview': json({ figures: { shows: 12, sets: 41, artists: 30, venues: 4 }, sections: null }),
    '/api/costs/shows': json({
      summary: {
        year: 2026, total_spend: 50, total_shows_with_costs: 1, total_attended_shows: 1,
        attended_shows_with_costs: 1, attended_spend: 50, average_per_show: 50,
        spend_by_category: [], most_expensive_show: null, cheapest_show: null, cost_per_artist: null,
      },
      upcoming: [costShow('10000000-0000-4000-8000-0000000000c1', 'Next Night', '2099-04-10T01:00:00Z')],
      past: [
        costShow('10000000-0000-4000-8000-0000000000c2', 'March Two', '2026-03-20T01:00:00Z'),
        costShow('10000000-0000-4000-8000-0000000000c3', 'March One', '2026-03-05T01:00:00Z'),
        costShow('10000000-0000-4000-8000-0000000000c4', 'January One', '2026-01-15T01:00:00Z'),
      ],
    }),
  }, async (view) => {
    const link = view.container.querySelector('a[href="/member/fixture_user"]')
    assert.ok(link && /Community profile/.test(link.textContent))
    assert.ok(link.classList.contains('my-shows-profile-link'), 'the way to the community profile is a quiet link beside the member line, not a button (V2.1.6)')
    const masthead = view.container.querySelector('.detail-header')
    assert.ok(masthead && masthead.querySelector('a[href="/member/fixture_user"]'), 'it sits in the masthead')
    assert.equal(masthead.querySelector('h2.detail-title').textContent, 'Fixture Member', 'the masthead heading is an h2 under the shell\'s h1')
    assert.equal(view.container.querySelectorAll('h1').length, 1, 'one h1 on the page')
    const figures = [...masthead.querySelectorAll('.figure-group-list > div')].map((n) => `${n.querySelector('dt').textContent} ${n.querySelector('dd').textContent}`)
    assert.deepEqual(figures, ['Shows 12', 'Sets 41', 'Artists 30', 'Venues 4'], 'the member\'s lifetime figures, whatever year is chosen below (FT-0374)')
    assert.equal(masthead.parentElement.querySelector('a[aria-label="Settings"]').getAttribute('href'), '/profile/settings', 'the gear opens Settings')
    assert.match(view.text(), /Only you can see your spending\./)
    const sectionCounts = [...view.container.querySelectorAll('.detail-section-head .detail-count')].map((n) => n.textContent.trim())
    assert.deepEqual(sectionCounts, ['1', '3'], 'overall Upcoming and Past counts retained')
    const monthHeadings = [...view.container.querySelectorAll('h3.detail-ledger-month')].map((n) => n.textContent.trim())
    assert.deepEqual(monthHeadings, ['March', 'January'], 'month headings show only month names in API order')
  })
})

test('My Shows opens on the latest year and offers All time: the same lists for every show recorded, with the year in each month heading', async (t) => {
  const costShow = (id, title, date_time) => ({
    id, title, date_time, venue: 'Fixture Hall', city: 'Boston',
    show_artists: [], costs: [], total_cents: 0, my_status: 'going', rsvps: { going: [], maybe: [], not_going: [] },
  })
  const summary = {
    year: 2026, total_spend: 0, total_shows_with_costs: 0, total_attended_shows: 2, attended_shows_with_costs: 0, attended_spend: 0,
    average_per_show: 0, spend_by_category: [], most_expensive_show: null, cheapest_show: null, cost_per_artist: null,
  }
  const asked = []
  const record = (body) => (_init, url) => { asked.push(url.searchParams.get('year')); return json(body) }
  await mount(t, page('app/profile/ProfilePage.tsx'), {
    '/api/profile': json({ ...profile, username: 'fixture_user' }),
    '/api/costs/shows': record({
      summary,
      upcoming: [],
      past: [
        costShow('10000000-0000-4000-8000-0000000000d1', 'March 2026 Night', '2026-03-20T01:00:00Z'),
        costShow('10000000-0000-4000-8000-0000000000d2', 'March 2025 Night', '2025-03-20T01:00:00Z'),
      ],
    }),
  }, async (view) => {
    const thisYear = Number(new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/New_York' }).format(new Date()))
    assert.deepEqual([...new Set(asked)], [String(thisYear)], 'the latest year is what opens')
    const chips = [...view.container.querySelectorAll('[aria-pressed]')].map((chip) => [chip.textContent.trim(), chip.getAttribute('aria-pressed')])
    assert.deepEqual(chips[0], ['All time', 'false'], 'All time is the first chip, and not the selected one')
    assert.deepEqual(chips[1], [String(thisYear), 'true'])
    assert.match(view.text(), new RegExp(`${thisYear} Spending`))
    await view.click('All time')
    assert.ok(asked.includes('all'), 'both lists are asked for year=all')
    assert.equal(view.container.querySelector('[aria-pressed="true"]').textContent.trim(), 'All time')
    assert.match(view.text(), /All-time spending/)
    assert.doesNotMatch(view.text(), new RegExp(`Past in ${thisYear}`))
    const months = [...view.container.querySelectorAll('h3.detail-ledger-month')].map((n) => n.textContent.trim())
    assert.deepEqual(months, ['March 2026', 'March 2025'], 'the same month of two years stays two headings')
  })
})

// ---- MAINT-13C: dialog sizes, discard prompt, merch pickers & drafts, calendar agenda, Music Artists tab ----

test('a route error has a page heading, keeps technical details private, and can retry', async (t) => {
  const { default: ErrorPage } = await import(new URL('app/error.tsx', root).href)
  let retries = 0
  const Host = () => createElement(ErrorPage, { error: new Error('internal fixture details'), retry: () => retries++ })
  await mount(t, async () => ({ default: Host }), {}, async (view) => {
    assert.equal(view.container.querySelector('h1').textContent, 'This page could not be shown')
    assert.match(view.container.querySelector('[role="alert"]').textContent, /Something went wrong while loading it/)
    assert.doesNotMatch(view.text(), /internal fixture details/)
    await view.click('Try again')
    assert.equal(retries, 1)
  })
})

test('DialogContent sets data-size only when sized and leaves unsized dialogs unchanged', async (t) => {
  const { Dialog, DialogContent, DialogTitle } = await import(new URL('components/ui/dialog.tsx', root).href)
  for (const size of ['confirm', 'form', 'complex', 'picker', undefined]) {
    await mount(t, async () => ({
      default: () => createElement(Dialog, { open: true },
        createElement(DialogContent, size ? { size } : {}, createElement(DialogTitle, null, 'Sample'))),
    }), {}, async (view) => {
      const content = view.window.document.querySelector('[data-slot="dialog-content"]')
      assert.ok(content)
      assert.equal(content.getAttribute('data-size'), size ?? null)
      assert.equal(content.hasAttribute('data-short'), false)
    })
  }
})

test('Edit venue discard prompt asks only when changed and closes immediately when unchanged', async (t) => {
  const { VenueEditDialog } = await import(new URL('components/EntityDialogs.tsx', root).href)
  const { useState } = await import('react')
  const venue = { id: '50000000-0000-4000-8000-000000000010', name: 'Sample Hall', city: 'Boston', address: '1 Main St', image_url: null }
  const Host = () => {
    const [open, setOpen] = useState(false)
    return createElement('div', null,
      createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Open venue editor'),
      createElement(VenueEditDialog, { open, onOpenChange: setOpen, value: venue, onSaved() {} }))
  }
  await mount(t, async () => ({ default: Host }), {}, async (view) => {
    const doc = view.window.document
    const click = async (label) => {
      const btn = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
      assert.ok(btn, `missing button ${label}`)
      await act(async () => btn.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })))
      await view.settle()
    }
    await click('Open venue editor')
    assert.ok(doc.querySelector('[data-slot="dialog-content"][data-size="form"]'))
    await click('Cancel')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0, 'unchanged venue closes at once')

    await click('Open venue editor')
    const nameInput = doc.querySelector('[role="dialog"] input')
    await type(view, nameInput, 'Renamed Hall')
    await click('Cancel')
    assert.match(doc.body.textContent, /Your changes to this venue have not been saved\./)
    await click('Keep editing')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 1)
    assert.equal(doc.querySelector('[role="dialog"] input').value, 'Renamed Hall')

    // Changing back to original value is not a change.
    await type(view, doc.querySelector('[role="dialog"] input'), 'Sample Hall')
    await click('Cancel')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0, 'reverted value closes without prompting')

    await click('Open venue editor')
    await type(view, doc.querySelector('[role="dialog"] input'), 'Temp Name')
    await click('Cancel')
    await click('Discard')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0)
  })
})

test('Add Merch supports labelled pickers, draft retention, explicit discard, and failed and successful saves', async (t) => {
  const { AddMerchModal } = await import(new URL('components/AddMerchModal.tsx', root).href)
  const { useState } = await import('react')
  const pastShow = { id: '10000000-0000-4000-8000-000000000099', title: 'Draft Show', date_time: '2026-10-10T23:00:00Z', venue: 'The Hall', myStatus: 'going', show_artists: [] }
  const Host = () => {
    const [context, setContext] = useState(null)
    return createElement('div', null,
      createElement('button', { type: 'button', onClick: () => setContext('merch') }, 'Open add merch'),
      createElement('button', { type: 'button', onClick: () => setContext('show') }, 'Open from show'),
      createElement(AddMerchModal, {
        open: context !== null,
        onOpenChange: (next) => { if (!next) setContext(null) },
        onItemAdded() {},
        prefillShowId: context === 'show' ? pastShow.id : undefined,
        prefillShowTitle: context === 'show' ? pastShow.title : undefined,
        prefillArtist: context === 'show' ? 'Prefilled Artist' : undefined,
      }))
  }
  const posts = []
  let finishSave
  let failSave = true
  await mount(t, async () => ({ default: Host }), {
    '/api/shows/past': json({ shows: [pastShow] }),
    '/api/artists/search': json({ artists: [{ id: 'sp-1', name: 'Synth Act', images: [], followers: { total: 500 }, genres: ['synth'] }] }),
    '/api/artists': json({ id: '40000000-0000-4000-8000-000000000077', artist_name: 'Synth Act' }),
    '/api/merch': (init) => {
      posts.push(JSON.parse(init.body))
      if (failSave) return new Promise(resolve => { finishSave = () => resolve(json({ error: 'Could not add item' }, 500)) })
      return json({ id: 'm1' }, 201)
    },
  }, async (view) => {
    const doc = view.window.document
    const click = async (label) => {
      const btn = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
      assert.ok(btn, `missing button ${label}`)
      await act(async () => btn.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })))
      await view.settle()
    }
    const inputByLabel = (label) => {
      const lbl = [...doc.querySelectorAll('label')].find((l) => l.textContent.replace('*', '').trim() === label)
      assert.ok(lbl, `missing label ${label}`)
      return doc.getElementById(lbl.htmlFor)
    }

    await click('Open add merch')
    const artistInput = inputByLabel('Artist')
    const showInput = inputByLabel('Purchased at show')
    assert.ok(artistInput && showInput, 'Artist and Purchased at show have real associated labels')

    // Keyboard show picker: ArrowDown opens, Escape closes list without closing dialog, Enter selects.
    await act(async () => { showInput.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
    await view.settle()
    assert.ok(doc.querySelector('[role="listbox"]'), 'ArrowDown opens show list')
    await act(async () => { showInput.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    await view.settle()
    assert.ok(!doc.querySelector('[role="listbox"]'), 'Escape closes show list')
    assert.ok(doc.querySelector('[role="dialog"]'), 'dialog remains open when closing show list')

    // Select artist and show, enter item name, close without saving -> draft preserved.
    await type(view, artistInput, 'Synth')
    await click('Search for artist')
    await click('Select Synth Act')
    await act(async () => { showInput.dispatchEvent(new view.window.KeyboardEvent('focus', { bubbles: true })) })
    await act(async () => { showInput.focus(); showInput.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
    await view.settle()
    const showOption = doc.querySelector('button[data-show-option]')
    assert.ok(showOption)
    await act(async () => { showOption.click() })
    await view.settle()
    await type(view, inputByLabel('Item name'), 'Draft Tour Hoodie')

    await click('Cancel')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0)
    await click('Open from show')
    assert.equal(inputByLabel('Item name').value, '', 'show context begins with its own draft')
    await type(view, inputByLabel('Item name'), 'A different draft')
    await click('Cancel')
    await click('Open add merch')
    assert.equal(inputByLabel('Item name').value, 'Draft Tour Hoodie', 'unfinished draft preserved across reopen')
    assert.match(doc.body.textContent, /Synth Act/)
    assert.match(doc.body.textContent, /Draft Show/)

    const form = doc.querySelector('[role="dialog"] form')
    const submit = () => act(async () => form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })))
    await submit()
    assert.equal(doc.querySelector('button[data-slot="dialog-close"]').disabled, true)
    assert.equal([...doc.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel').disabled, true)
    await act(async () => doc.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    assert.ok(doc.querySelector('[role="dialog"]'), 'Escape cannot dismiss an in-flight save')
    assert.equal(posts.length, 1)
    assert.equal(posts[0].name, 'Draft Tour Hoodie')
    await act(async () => finishSave())
    await view.settle()
    assert.equal(inputByLabel('Item name').value, 'Draft Tour Hoodie')
    assert.match(doc.querySelector('[data-slot="dialog-footer"] [role="alert"]').textContent, /Could not add item/)
    assert.match(doc.body.textContent, /Synth Act/)
    assert.match(doc.body.textContent, /Draft Show/)
    failSave = false
    await submit()
    await view.settle()
    assert.deepEqual(posts[1], posts[0], 'retry submits the same draft')
    await click('Open add merch')
    assert.equal(inputByLabel('Item name').value, '', 'submitted draft cleared')
    await type(view, inputByLabel('Item name'), 'Discard me')
    await click('Discard draft')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0)
    assert.equal(posts.length, 2, 'discard does not submit')
    await click('Open add merch')
    assert.equal(inputByLabel('Item name').value, '', 'discarded draft cleared')
    await click('Cancel')
    await click('Open from show')
    assert.equal(inputByLabel('Item name').value, 'A different draft', 'the other context retained its draft')
  })
})

test('Calendar agenda shows whole month, empty month, day selection with focus return, and loading state', async (t) => {
  const { ShowCalendar } = await import(new URL('components/ShowCalendar.tsx', root).href)
  const { useState } = await import('react')
  const showA = listShow('10000000-0000-4000-8000-000000000g01', 'Alpha Night', '10', { date_time: '2099-03-10T01:00:00Z' })
  const showB = listShow('10000000-0000-4000-8000-000000000g02', 'Beta Night', '10', { date_time: '2099-03-10T02:00:00Z' })
  const Host = ({ initialMonth = '2099-03', initialDay = null }) => {
    const [month, setMonth] = useState(initialMonth)
    const [day, setDay] = useState(initialDay)
    return createElement(ShowCalendar, { month, day, onMonthChange: (m) => { setMonth(m); setDay(null) }, onDayChange: setDay })
  }
  await mount(t, async () => ({ default: () => createElement(Host) }), {
    '/api/shows/month': (_init, url) => {
      const m = url.searchParams.get('month')
      if (m === '2099-04') return json({ month: m, shows: [] })
      if (m === '2099-05') return pending()
      return json({ month: m, shows: [showA, showB] })
    },
  }, async (view) => {
    const panel = () => view.container.querySelector('#cal-panel')
    assert.match(panel().textContent, /March 2099.*2 shows/)
    assert.match(panel().textContent, /Alpha Night.*Beta Night/)

    const dayBtn = view.container.querySelector('button.cal-day[data-day="2099-03-09"]')
    assert.ok(dayBtn)
    const descId = dayBtn.getAttribute('aria-describedby')
    assert.ok(descId && view.container.querySelector(`#${descId}`).textContent.includes('Alpha Night'))
    assert.ok(view.container.querySelector(`#${descId}`).textContent.includes('Beta Night'))

    await act(async () => dayBtn.click())
    await view.settle()
    assert.match(panel().textContent, /Monday, March 9/)
    await view.click('Whole month')
    assert.equal(view.window.document.activeElement, view.container.querySelector('button.cal-day[data-day="2099-03-09"]'), 'Whole month returns focus to the day button')

    await view.click('Next month')
    assert.match(panel().textContent, /No shows in April 2099\./)

    await view.click('Next month')
    assert.match(panel().textContent, /Loading shows…/, 'loading month shows loading state in agenda')
  })
})

test('Calendar cells carry the member\'s own RSVP as a shape and in the day\'s name, and the agenda is unchanged', async (t) => {
  const { ShowCalendar } = await import(new URL('components/ShowCalendar.tsx', root).href)
  const shows = [
    listShow('10000000-0000-4000-8000-000000000h01', 'Going Night', '10', { date_time: '2099-03-10T01:00:00Z', myStatus: 'going' }),
    listShow('10000000-0000-4000-8000-000000000h02', 'Maybe Night', '10', { date_time: '2099-03-12T01:00:00Z', myStatus: 'maybe' }),
    listShow('10000000-0000-4000-8000-000000000h03', 'Declined Night', '10', { date_time: '2099-03-14T01:00:00Z', myStatus: 'not_going' }),
    listShow('10000000-0000-4000-8000-000000000h04', 'Unanswered Night', '10', { date_time: '2099-03-16T01:00:00Z' }),
    listShow('10000000-0000-4000-8000-000000000h05', 'Early Show', '10', { date_time: '2099-03-18T01:00:00Z', myStatus: 'maybe' }),
    listShow('10000000-0000-4000-8000-000000000h06', 'Late Show', '10', { date_time: '2099-03-18T02:00:00Z', myStatus: 'going' }),
  ]
  await mount(t, async () => ({ default: () => createElement(ShowCalendar, { month: '2099-03', day: null, onMonthChange() {}, onDayChange() {} }) }), {
    '/api/shows/month': json({ month: '2099-03', shows }),
  }, async (view) => {
    const cell = (day) => view.container.querySelector(`button.cal-day[data-day="${day}"]`)
    const mark = (day) => cell(day).querySelector('.cal-rsvp')
    assert.equal(mark('2099-03-09').dataset.status, 'going')
    assert.ok(mark('2099-03-09').querySelector('svg'), 'Going is a check, not a colour')
    assert.match(cell('2099-03-09').getAttribute('aria-label'), /your RSVP: 1 going/)
    assert.equal(mark('2099-03-11').dataset.status, 'maybe')
    assert.equal(mark('2099-03-11').textContent, '?')
    assert.match(cell('2099-03-11').getAttribute('aria-label'), /your RSVP: 1 maybe/)
    assert.equal(mark('2099-03-13'), null, 'Not going draws nothing')
    assert.doesNotMatch(cell('2099-03-13').getAttribute('aria-label'), /RSVP/)
    assert.equal(mark('2099-03-15'), null, 'no response draws nothing')
    assert.equal(mark('2099-03-17').dataset.status, 'going', 'Going outranks Maybe when a day has both')
    assert.match(cell('2099-03-17').getAttribute('aria-label'), /your RSVP: 1 going, 1 maybe/)
    assert.equal(view.container.querySelector('#cal-panel .cal-rsvp'), null, 'the agenda is unchanged')
  })
})

test('Merch sorts by newest, oldest, artist and price, and offers a price order only while prices are revealed', async (t) => {
  const { sortMerch } = await import(new URL('lib/merch.ts', root).href)
  const item = (id, name, artist, created, price) => ({
    id, name, artist_name: artist, category: 'shirt', quantity: 1, condition: 'new', currency: 'USD', is_signed: false,
    is_limited_edition: false, is_custom: false, purchase_price_minor: price, created_at: `2030-01-${created}T12:00:00Z`, updated_at: `2030-01-${created}T12:00:00Z`,
  })
  const items = [
    item('m1', 'Cheap Tee', 'bravo', '05', 1500),
    item('m2', 'Pricey Hoodie', 'Alpha', '03', 9000),
    item('m3', 'Free Pin', 'Alpha', '04', null),
    item('m4', 'Mid Poster', 'Charlie', '06', 4000),
    item('m5', 'Tied Sticker', 'Charlie', '02', 4000),
  ]
  const order = (sort) => sortMerch(items, sort).map((i) => i.name)
  assert.deepEqual(order('newest'), ['Mid Poster', 'Cheap Tee', 'Free Pin', 'Pricey Hoodie', 'Tied Sticker'])
  assert.deepEqual(order('oldest'), ['Tied Sticker', 'Pricey Hoodie', 'Free Pin', 'Cheap Tee', 'Mid Poster'])
  assert.deepEqual(order('artist'), ['Free Pin', 'Pricey Hoodie', 'Cheap Tee', 'Mid Poster', 'Tied Sticker'], 'case-insensitive; ties newest first')
  assert.deepEqual(order('price-high'), ['Pricey Hoodie', 'Mid Poster', 'Tied Sticker', 'Cheap Tee', 'Free Pin'], 'equal prices newest first; no price last')
  assert.deepEqual(order('price-low'), ['Cheap Tee', 'Mid Poster', 'Tied Sticker', 'Pricey Hoodie', 'Free Pin'], 'no price stays last when ascending')
  assert.equal(items[0].name, 'Cheap Tee', 'the loaded collection is not reordered in place')

  // On the page the items stand by artist, the artists with several items first; the sort orders the items of each artist, and the
  // artists with one item among themselves. Artist A to Z orders the artists too.
  const shelved = (sort) => {
    const sorted = sortMerch(items, sort)
    return ['Alpha', 'Charlie', 'bravo'].flatMap((artist) => sorted.filter((i) => i.artist_name === artist)).map((i) => i.name)
  }
  const names = (view) => [...view.container.querySelectorAll('[data-merch-item]')].map((tile) => items.find((i) => i.id === tile.dataset.merchItem).name)
  const sortSelect = (view) => view.window.document.querySelector('[role="dialog"] select')
  const choose = async (view, value) => {
    const select = sortSelect(view)
    const setter = Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set
    await act(async () => { setter.call(select, value); select.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    await view.settle()
  }
  const routes = (preference = false) => ({
    '/api/merch': json({ items }),
    '/api/merch/stats': json({ totalItems: 5, totalQuantity: 5, totalSpent: 19500, categoryBreakdown: {}, topArtist: null, signedCount: 0, limitedEditionCount: 0, customCount: 0 }),
    '/api/profile/expense-visibility': json({ show_expenses_by_default: preference }),
  })
  const priceOption = (view, value) => [...sortSelect(view).options].find((o) => o.value === value)

  await mount(t, page('app/profile/merch/MerchPage.tsx'), routes(), async (view) => {
    await view.click('Filter and sort')
    assert.deepEqual(names(view), shelved('newest'), 'newest added is the default')
    assert.equal(sortSelect(view).value, 'newest')
    assert.equal(priceOption(view, 'price-high').disabled, true, 'prices are concealed, so no price order is offered')
    assert.match(priceOption(view, 'price-high').textContent, /reveal prices/)
    await choose(view, 'artist')
    assert.deepEqual(names(view), shelved('artist'))
    await choose(view, 'oldest')
    assert.deepEqual(names(view), shelved('oldest'))
    assert.match(view.text(), /5 items/, 'sorting changes no filter or count')

    await view.click('Reveal merch prices')
    assert.equal(priceOption(view, 'price-high').disabled, false)
    await choose(view, 'price-high')
    assert.deepEqual(names(view), shelved('price-high'))
    await view.click('Hide merch prices')
    assert.deepEqual(names(view), shelved('newest'), 'hiding prices drops the price order instead of showing how hidden amounts rank')
    assert.equal(sortSelect(view).value, 'newest')
    assert.ok(!view.container.querySelector('.merch-tile-price'), 'no amount is rendered while concealed')
  })

  // "Always shown" starts revealed, so the price orders are available straight away.
  await mount(t, page('app/profile/merch/MerchPage.tsx'), routes(true), async (view) => {
    await view.click('Filter and sort')
    assert.equal(priceOption(view, 'price-low').disabled, false)
  })
  // No priced item: there is nothing to sort by price.
  await mount(t, page('app/profile/merch/MerchPage.tsx'), { '/api/merch': json({ items: [items[2]] }) }, async (view) => {
    await view.click('Filter and sort')
    assert.equal(priceOption(view, 'price-high'), undefined)
  })

  // The choice is device-local and comes back on the next visit (FT-0114); a bad value means newest added.
  const sortKey = 'show-tracker-merch-sort'
  await mount(t, page('app/profile/merch/MerchPage.tsx'), routes(), async (view) => {
    await view.click('Filter and sort')
    assert.equal(sortSelect(view).value, 'artist', 'the saved sort is in place on the first render')
    assert.deepEqual(names(view), shelved('artist'))
    await choose(view, 'oldest')
    assert.equal(globalThis.localStorage.getItem(sortKey), 'oldest', 'only the sort name is stored')
    assert.equal(globalThis.localStorage.length, 1)
  }, { [sortKey]: 'artist' })
  for (const bad of ['', 'ARTIST', 'price', '{"sort":"artist"}']) {
    await mount(t, page('app/profile/merch/MerchPage.tsx'), routes(), async (view) => {
    await view.click('Filter and sort')
      assert.equal(sortSelect(view).value, 'newest')
      assert.deepEqual(names(view), shelved('newest'))
    }, { [sortKey]: bad })
  }
  // A saved price order never shows an amount ranking while prices are concealed; it applies after Reveal.
  await mount(t, page('app/profile/merch/MerchPage.tsx'), routes(), async (view) => {
    await view.click('Filter and sort')
    assert.deepEqual(names(view), shelved('newest'))
    assert.equal(sortSelect(view).value, 'newest')
    await view.click('Reveal merch prices')
    assert.deepEqual(names(view), shelved('price-high'))
    assert.equal(sortSelect(view).value, 'price-high')
  }, { [sortKey]: 'price-high' })
})

test('Music Artists tab reads count, confirms Stop tracking, moves focus cleanly, and keeps Releases alert-free when /api/artists fails', async (t) => {
  const { ReleasesFeed } = await import(new URL('components/ReleasesFeed.tsx', root).href)
  const artistsData = [
    { id: 'a1', spotify_id: 's1', artist_name: 'First Act', image_url: null, genres: ['bass'], popularity: 40, followers_count: 1000, spotify_url: null, is_active: true, created_at: '2026-01-01T00:00:00Z' },
    { id: 'a2', spotify_id: 's2', artist_name: 'Second Act', image_url: null, genres: ['house'], popularity: 55, followers_count: 2500, spotify_url: null, is_active: true, created_at: '2026-01-01T00:00:00Z' },
  ]
  const deletes = []
  const oneRelease = { id: 'r0', spotify_id: 'r0', name: 'Track 0', release_date: '2026-03-04', album_type: 'single', artists: [{ id: 'a1', name: 'First Act' }], image_url: null, spotify_url: null }
  await mount(t, async () => ({ default: ReleasesFeed }), {
    '/api/releases': json({ releases: [oneRelease], pagination: { hasNext: false } }),
    '/api/artists': json(artistsData),
    '/api/artists/a1/tracking': (init) => { if (init?.method === 'DELETE') deletes.push('a1'); return json({ ok: true }) },
  }, async (view) => {
    const doc = view.window.document
    // The artist list is read when the tab is first opened (not for every visit to Music), so the count appears then.
    assert.ok([...doc.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent.trim() === 'Artists'), 'no count before the tab is opened')
    await selectTab(view, 'Artists')
    assert.match(view.text(), /First Act.*1,000 followers.*Popularity: 40/)
    // FC-048 (QA-016): no red X per row; Stop tracking is in the row's overflow menu, then confirmed.
    assert.equal(doc.querySelector('[aria-label="Stop tracking First Act"]'), null)
    assert.equal(doc.querySelector('.text-danger'), null, 'no danger-coloured control on the rows')
    const trigger = doc.querySelector('[aria-label="More actions for First Act"]')
    trigger.focus()
    await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
    const items = [...doc.querySelectorAll('[role="menuitem"]')]
    assert.deepEqual(items.map((item) => item.textContent.trim()), ['Stop tracking'])
    await act(async () => { items[0].dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    assert.match(doc.querySelector('[role="dialog"]').textContent, /Stop tracking this artist\?.*First Act/)
    await act(async () => [...doc.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === 'Stop tracking').click())
    await view.settle()
    assert.deepEqual(deletes, ['a1'])
    assert.ok(view.container.querySelector('[role="tab"][aria-selected="true"]').textContent.includes('Artists (1)'))
    assert.equal(doc.activeElement.getAttribute('aria-label'), 'More actions for Second Act', 'focus moves to the next row\'s menu')
  })

  // Failure on /api/artists stays inside Artists view and puts no alert on Releases.
  await mount(t, async () => ({ default: ReleasesFeed }), {
    '/api/releases': json({ releases: [], pagination: { hasNext: false } }),
    '/api/artists': failure,
  }, async (view) => {
    assert.equal(selectedTab(view), 'Releases')
    assert.ok([...view.container.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent.trim() === 'Artists'))
    assert.ok(!view.has('[role="alert"]'), 'no alert on Releases view when /api/artists fails')
    await selectTab(view, 'Artists')
    assert.match(alertText(view), /Could not load artists/)
  })
})

test('Music counts a whole week, not only the part paged in, and advises tracking artists only when none are tracked (DR-467)', async (t) => {
  const { ReleasesFeed } = await import(new URL('components/ReleasesFeed.tsx', root).href)
  const releases = Array.from({ length: 60 }, (_, i) => ({ id: `r${i}`, spotify_id: `r${i}`, name: `Track ${i}`, release_date: '2026-03-04', album_type: 'single', artists: [{ id: 'a1', name: 'First Act' }], image_url: null, spotify_url: null }))
  const feed = async () => ({ default: () => createElement(ReleasesFeed, { weeks: 4 }) })
  await mount(t, feed, { '/api/releases': json({ releases, pagination: { hasNext: false } }), '/api/artists': json([]) }, async (view) => {
    assert.equal(view.container.querySelector('.release-week-count').textContent, '60 releases')
  })
  const empty = json({ releases: [], pagination: { hasNext: false } })
  await mount(t, feed, { '/api/releases': empty, '/api/artists': json([]) }, async (view) => {
    await view.until(() => /No artists are tracked yet/.test(view.text()))
    assert.match(view.text(), /No artists are tracked yet/)
  })
  await mount(t, feed, { '/api/releases': empty, '/api/artists': json([{ id: 'a1', artist_name: 'First Act', is_active: true, created_at: '2026-01-01T00:00:00Z' }]) }, async (view) => {
    await view.settle()
    assert.match(view.text(), /No new releases from tracked artists in the last 4 weeks\./)
    assert.doesNotMatch(view.text(), /Track artists|Track more/)
  })
})

// MAINT-15 (DEC-275): festival groups keep their day-by-day layout and take the same "I went" filter. FT-0378: one year at a time.
test('a festival opens on its current year, keeps earlier years closed, and filters its past shows to the ones I went to', async (t) => {
  const ID = '20000000-0000-4000-8000-000000000f10'
  const day = (id, title, date, extra) => listShow(id, title, '10', { date_time: date, ...extra })
  const festivalShows = [
    day('10000000-0000-4000-8000-000000000f01', 'Friday Set', '2025-02-08T01:00:00Z'),
    day('10000000-0000-4000-8000-000000000f02', 'Saturday Early', '2025-02-08T22:00:00Z', { myStatus: 'going' }),
    day('10000000-0000-4000-8000-000000000f03', 'Saturday Late', '2025-02-09T02:00:00Z', { myStatus: 'maybe' }),
    day('10000000-0000-4000-8000-000000000f04', 'Sunday Set', '2025-02-10T01:00:00Z', { myStatus: 'going' }),
    listShow('10000000-0000-4000-8000-000000000f05', 'Next Edition', '12'),
  ]
  const load = async () => {
    const { SeriesDetail } = await import(new URL('components/SeriesDetail.tsx', root).href)
    return { default: () => createElement(SeriesDetail, { seriesId: ID }) }
  }
  const festival = (shows) => ({ [`/api/series/${ID}`]: () => json({ series: { id: ID, name: 'Sample Fest', type: 'festival', description: null }, shows }) })
  const days = (view) => [...view.container.querySelectorAll('section[aria-labelledby^="series-day-"]')]
    .map((section) => [section.getAttribute('aria-labelledby').slice('series-day-'.length), [...section.querySelectorAll('article.show-row .show-title')].map((title) => title.textContent.replace('Past', '').trim())])
  const radio = (view, value) => view.container.querySelector(`input[type="radio"][value="${value}"]`)
  const choose = async (view, value) => {
    await act(async () => { radio(view, value).click() })
    await view.settle()
  }

  const press = async (view, node) => { await act(async () => { node.click() }); await view.settle() }
  const years = (view) => [...view.container.querySelectorAll('.group-year > h3 > button')]

  // The next year leads; the year that is over is one closed row, opened on request.
  await mount(t, load, festival(festivalShows), async (view) => {
    assert.deepEqual(days(view).map(([, titles]) => titles), [['Next Edition']])
    assert.deepEqual(cards(view), ['Next Edition'])
    assert.equal(years(view).length, 1)
    assert.match(years(view)[0].textContent, /2025.*Feb 7, 2025 – Feb 9, 2025/)
    assert.match(view.text(), /4 past shows/)
    await press(view, years(view)[0])
    assert.equal(years(view)[0].getAttribute('aria-expanded'), 'true')
    assert.deepEqual(cards(view), ['Next Edition', 'Friday Set', 'Saturday Early', 'Saturday Late', 'Sunday Set'])
    await choose(view, 'mine')
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), 'mine')
    assert.deepEqual(cards(view), ['Next Edition', 'Saturday Early', 'Sunday Set'], 'each show counts on its own; the upcoming one stays')
    assert.match(view.text(), /2 of 4 past shows/)
    await choose(view, 'all')
    assert.equal(cards(view).length, 5)
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), null)
  })

  // A festival that is over opens on its latest year, day by day.
  await mount(t, load, festival([day('10000000-0000-4000-8000-000000000f06', 'Older', '2024-02-10T01:00:00Z', { myStatus: 'going' }), ...festivalShows.slice(0, 4)]), async (view) => {
    const all = days(view)
    assert.deepEqual(all, [['2025-02-07', ['Friday Set']], ['2025-02-08', ['Saturday Early', 'Saturday Late']], ['2025-02-09', ['Sunday Set']]])
    assert.match(view.text(), /5 past shows/)
    assert.equal(view.container.querySelectorAll('input[type="radio"][value="mine"]').length, 1, 'one filter for the whole page')
    await choose(view, 'mine')
    assert.deepEqual(days(view), [['2025-02-08', ['Saturday Early']], ['2025-02-09', ['Sunday Set']]], 'the day with none is hidden')
    assert.equal(years(view).length, 1, 'the earlier year I was at stays')
  })

  // Nothing attended: the past year goes, the upcoming day stays, and the page says why.
  await mount(t, load, festival([festivalShows[0], festivalShows[4]]), async (view) => {
    await choose(view, 'mine')
    assert.deepEqual(days(view).map(([, titles]) => titles), [['Next Edition']])
    assert.equal(years(view).length, 0)
    assert.match(view.text(), /You have not marked Went on any past show here\./)
  })

  // A festival that has not started has nothing to filter.
  await mount(t, load, festival([festivalShows[4]]), async (view) => {
    assert.equal(radio(view, 'mine'), null)
  })
})

test('a festival page lists its whole lineup once above its days, with each act\'s days, and marks unlinked acts', async (t) => {
  const ID = '20000000-0000-4000-8000-000000000f20'
  const A = '40000000-0000-4000-8000-00000000000a'
  const act = (artist, position, extra = {}) => ({ artist, position, spotify_id: '', spotify_url: '', ...extra })
  const load = async () => {
    const { SeriesDetail } = await import(new URL('components/SeriesDetail.tsx', root).href)
    return { default: () => createElement(SeriesDetail, { seriesId: ID }) }
  }
  const festival = (shows, type = 'festival') => ({ [`/api/series/${ID}`]: () => json({ series: { id: ID, name: 'Sample Fest', type, description: null }, shows }) })
  const shows = [
    listShow('10000000-0000-4000-8000-000000000f21', 'Friday', '10', { show_artists: [act('Linked Act', 'Headliner', { artist_id: A, artist_slug: 'linked-act' }), act('Plain Name', 'Local')] }),
    listShow('10000000-0000-4000-8000-000000000f22', 'Saturday', '11', { show_artists: [act('Linked Act', 'Support', { artist_id: A, artist_slug: 'linked-act' })] }),
  ]
  await mount(t, load, festival(shows), async (view) => {
    const section = view.container.querySelector('section[aria-labelledby="series-lineup"]')
    assert.ok(section, 'a multi-day festival gets a lineup section')
    assert.ok(section.compareDocumentPosition(view.container.querySelector('section[aria-labelledby^="series-day-"]')) & 4, 'it sits above the days')
    assert.match(section.textContent, /Festival lineup.*2 artists across 2 days/)
    const names = [...section.querySelectorAll('dd a, dd span.inline-flex')].map((el) => el.textContent)
    assert.equal(names.filter((text) => text.startsWith('Linked Act')).length, 1, 'a linked act appears once')
    assert.match(section.textContent, /Linked Act.*Fri 9, Sat 10/s)
    assert.match(section.textContent, /Plain Name.*Fri 9 · not linked/s)
    assert.equal(section.querySelector('a[href*="linked-act"]') !== null, true, 'a linked act opens its artist page')
    assert.equal(view.container.querySelectorAll('section[aria-labelledby^="series-day-"]').length, 2, 'the per-day shows are still listed')
  }, {}, 1280)
  await mount(t, load, festival(shows), async (view) => {
    assert.ok(view.container.querySelector('section[aria-labelledby="series-lineup"]').compareDocumentPosition(view.container.querySelector('section[aria-labelledby^="series-day-"]')) & 2, 'on a phone the days come first')
  })
  // One day, no lineup, or another group type: nothing to consolidate.
  await mount(t, load, festival([shows[0]]), async (view) => assert.equal(view.has('section[aria-labelledby="series-lineup"]'), false))
  await mount(t, load, festival(shows, 'tour'), async (view) => assert.equal(view.has('section[aria-labelledby="series-lineup"]'), false))
})

// MAINT-15 (DEC-275): signed-in members are sent Home from sign-in, so recovery pages offer Home, not "sign in".
test('the password recovery pages name where their way back leads', async (t) => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  t.after(() => { delete globalThis.routeStatesUser; delete globalThis.routeStatesRecovery })
  const render = async (path, props) => renderToStaticMarkup(await (await import(new URL(path, root).href)).default(props ?? {}))
  const recovery = () => ({ searchParams: Promise.resolve({ purpose: 'recovery' }) })
  const pages = [['app/auth/forgot-password/page.tsx'], ['app/auth/verify-email/page.tsx', recovery]]
  for (const [path, props] of pages) {
    globalThis.routeStatesUser = { id: 'fixture-member' }
    const member = await render(path, props?.())
    assert.match(member, /<a[^>]*href="\/"[^>]*>.*?Back to Home<\/a>/, path)
    assert.doesNotMatch(member, /Back to sign in/, path)
    globalThis.routeStatesUser = null
    const guest = await render(path, props?.())
    assert.match(guest, /<a[^>]*href="\/auth\/login"[^>]*>.*?Back to sign in<\/a>/, path)
    assert.doesNotMatch(guest, /Back to Home/, path)
  }
  // The reset page only ever leads back to sign in (AUTH-D02): with a recovery session its form carries a Back to sign in control that
  // ends the recovery, and without one it says to open the email. An ordinary signed-in member is not offered the form and no Home link.
  const reset = 'app/auth/reset-password/page.tsx'
  globalThis.routeStatesUser = { id: 'fixture-member' }
  globalThis.routeStatesRecovery = { id: 'fixture-member' }
  const withRecovery = await render(reset, { searchParams: Promise.resolve({}) })
  assert.match(withRecovery, /Back to sign in/)
  assert.doesNotMatch(withRecovery, /Back to Home/)
  globalThis.routeStatesRecovery = null
  const memberOnly = await render(reset, { searchParams: Promise.resolve({}) })
  assert.match(memberOnly, /<a[^>]*href="\/auth\/login"[^>]*>.*?Back to sign in<\/a>/)
  assert.doesNotMatch(memberOnly, /Back to Home|Save password/)
})
