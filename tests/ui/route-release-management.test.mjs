// Release Management: the Catalog, Spotify and Apple Music tabs, the matching panel, and the one read of a release's Apple Music state.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real page, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { json, mount, page, pending, failure, alertText, selectTab, selectedTab } from '../helpers/ui/route-harness.mjs'

const ALBUM_URL = 'https://open.spotify.com/album/SPOTIFYRELEASE00000001'
const ARTIST_ID = '40000000-0000-4000-8000-000000000001'
const OTHER_ARTIST_ID = '40000000-0000-4000-8000-000000000002'

const release = (id, name, extra = {}) => ({
  id, name, release_type: 'album', release_date: '2027-01-15', total_tracks: 10, image_url: null, spotify_id: 'SPOTIFYRELEASE00000001', spotify_url: ALBUM_URL,
  created_at: '2027-01-16T10:00:00Z', apple_music_id: null, apple_music_url: null, apple_music_kind: null, artist_id: ARTIST_ID, artist_name: 'Lantern Choir',
  artist_slug: null, artist_spotify_id: 'artistspotify', artist_is_active: true, artist_last_checked: null, credits: [], inconsistencies: [], ...extra,
})
const facet = (id, name, count) => ({ id, slug: null, artist_name: name, disambiguation: null, spotify_id: 'abc', spotify_url: null, is_active: true, last_checked: null, release_count: count })
const catalogPage = (releases, extra = {}) => ({
  releases, total: releases.length, total_all: releases.length, offset: 0, limit: 25, years: ['2027', '2026'], inconsistency_total: 0,
  type_counts: { all: releases.length, album: releases.length, single: 0, ep: 0, compilation: 0 },
  artists: [facet(ARTIST_ID, 'Lantern Choir', releases.length), facet(OTHER_ARTIST_ID, 'Quiet Harbour', 4)],
  spotify: { configured: true, total_artists: 3, tracked_artists: 2, checked_artists: 2, newest_check: null, oldest_check: null }, ...extra,
})
const appleRow = (id, name, extra = {}) => ({
  id, name, release_type: 'album', release_date: '2027-01-15', total_tracks: 10, image_url: null, spotify_url: ALBUM_URL, created_at: '2027-01-16T10:00:00Z',
  apple_music_id: null, apple_music_url: null, apple_music_kind: null, link_method: null, search_disabled: false, searched_at: null, search_outcome: null,
  next_search_at: null, artist_id: ARTIST_ID, artist_name: 'Lantern Choir', artist_slug: null, credits: 'Lantern Choir', status: 'not_searched', ...extra,
})
const counts = (extra = {}) => ({ all: 2, linked: 0, automatic: 0, manual: 0, unmatched: 0, failed: 0, not_searched: 2, disabled: 0, due: 2, ...extra })
const matching = (extra = {}) => ({ enabled: false, changed_at: null, changed_by: null, running: false, counts: counts(), runs: [], budget: { total: 0, background: 0, paused: null }, ...extra })

const A = '50000000-0000-4000-8000-00000000000a'
const B = '50000000-0000-4000-8000-00000000000b'

/** Mounts the Release Management page on `tab` (the address the page reads its tab and catalog filters from). */
const releasesPage = (search = '') => async () => {
  window.history.replaceState(null, '', `/profile/settings/admin/releases${search}`)
  return page('components/releases/ReleaseManagement.tsx')()
}
const base = { '/api/profile': json({ id: 'fixture-member', display_name: 'Fixture Member', avatar_url: null, is_admin: true }) }

const setValue = async (view, field, value) => {
  const prototype = field.tagName === 'SELECT' ? view.window.HTMLSelectElement.prototype : view.window.HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value)
    field.dispatchEvent(new view.window.Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
const pause = async (view, ms = 400) => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }); await view.settle() }
const control = (view, label) => view.container.querySelector(`[aria-label="${label}"]`)
/** Opens a row's actions menu with the keyboard (as Radix does) and returns the menu item with `label`. */
async function menuItem(view, rowName, label) {
  const doc = view.window.document
  await act(async () => { control(view, `More actions for ${rowName}`).dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  await view.settle()
  return [...doc.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === label)
}
const choose = async (view, item) => { assert.ok(item, 'the menu item exists'); await act(async () => { item.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }); await view.settle() }
const dialogButton = (view, label) => [...view.window.document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === label)
const openFilters = async (view) => { const toggle = [...view.container.querySelectorAll('button')].find((button) => button.textContent.trim().startsWith('Filters')); assert.ok(toggle, 'the Filters button exists'); await act(async () => { toggle.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }); await view.settle() }
const chip = (view, label) => [...view.container.querySelectorAll('button')].find((button) => button.textContent.replace(/\d+$/, '').trim() === label)
const press = async (view, element) => { assert.ok(element, 'the button exists'); await act(async () => { element.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }); await view.settle() }

test('Release Management: the catalog tab opens by default, is read with the page defaults, and its filters ask the server again', async (t) => {
  const asked = []
  const catalog = (_init, url) => { asked.push(Object.fromEntries(url.searchParams)); return json(catalogPage([release(A, 'Night Songs'), release(B, 'Day Songs', { release_type: 'single' })])) }
  await mount(t, releasesPage(), { ...base, '/api/releases/directory': catalog }, async (view) => {
    assert.equal(selectedTab(view), 'Catalog')
    assert.match(view.text(), /Night Songs/)
    assert.match(view.text(), /Day Songs/)
    assert.match(view.text(), /2 releases/)
    assert.deepEqual(asked[0], { type: 'all', sort: 'newest', issues: 'all', offset: '0', limit: '25' })
    assert.ok(!view.has('[role="alert"]'))

    await openFilters(view)
    await press(view, chip(view, 'Album'))
    assert.equal(asked.at(-1).type, 'album')
    await setValue(view, control(view, 'Release year'), '2026')
    await view.settle()
    assert.equal(asked.at(-1).year, '2026')
    await setValue(view, control(view, 'Filter by tracked artist'), OTHER_ARTIST_ID)
    await view.settle()
    assert.equal(asked.at(-1).artist_id, OTHER_ARTIST_ID)
    await setValue(view, view.container.querySelector('input[type="search"]'), '  night ')
    await pause(view)
    assert.equal(asked.at(-1).search, 'night', 'the search waits for a pause in typing and is trimmed')
    assert.equal(asked.at(-1).offset, '0')
    await view.click('Clear filters')
    assert.deepEqual(asked.at(-1), { type: 'all', sort: 'newest', issues: 'all', offset: '0', limit: '25' })
  }, {}, 1440)
})

test('Release Management: the catalog starts from the filters in the address, and keeps the list while a new filter is read', async (t) => {
  const asked = []
  let gate = null
  const catalog = (_init, url) => {
    asked.push(Object.fromEntries(url.searchParams))
    const answer = json(catalogPage([release(A, asked.length === 1 ? 'Night Songs' : 'Filtered Song')], { inconsistency_total: 1 }))
    return gate ? gate.then(() => answer.clone()) : answer
  }
  const search = `?search=night&type=single&year=2027&artist=${ARTIST_ID}&issues=only`
  await mount(t, releasesPage(search), { ...base, '/api/releases/directory': catalog }, async (view) => {
    assert.deepEqual(asked[0], { type: 'single', sort: 'newest', issues: 'only', offset: '0', limit: '25', search: 'night', year: '2027', artist_id: ARTIST_ID })
    let release
    gate = new Promise((resolve) => { release = resolve })
    await openFilters(view)
    await press(view, chip(view, 'Metadata notes'))
    assert.match(view.text(), /Night Songs/, 'the earlier list stays on screen while the new answer is awaited')
    assert.ok(!view.container.querySelector('[role="status"] .sr-only'), 'no loading placeholder replaces it')
    release()
    await view.settle()
    assert.match(view.text(), /Filtered Song/)
  }, {}, 1440)
})

test('Release Management: the catalog shows loading, empty, no-match and failed states, and a retry recovers', async (t) => {
  await mount(t, releasesPage(), { ...base, '/api/releases/directory': pending }, async (view) => {
    assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', /Loading release catalog/)
  })
  await mount(t, releasesPage(), { ...base, '/api/releases/directory': json(catalogPage([])) }, async (view) => {
    assert.match(view.text(), /No releases yet/)
  })
  await mount(t, releasesPage(), { ...base, '/api/releases/directory': json(catalogPage([], { total_all: 5 })) }, async (view) => {
    assert.match(view.text(), /No releases match/)
  })
  let working = false
  await mount(t, releasesPage(), { ...base, '/api/releases/directory': () => (working ? json(catalogPage([release(A, 'Night Songs')])) : failure()) }, async (view) => {
    assert.match(alertText(view), /Could not load releases/)
    assert.doesNotMatch(view.text(), /No releases yet/, 'a failed load is not an empty catalog')
    working = true
    await view.click('Try again')
    assert.match(view.text(), /Night Songs/)
    assert.ok(!view.has('[role="alert"]'))
  })
  // A body without a release list is as bad as a failed request.
  await mount(t, releasesPage(), { ...base, '/api/releases/directory': json({}) }, async (view) => {
    assert.match(alertText(view), /Could not load releases/)
  })
})

test('Release Management: stored metadata opens from a catalog row, and the Apple Music dialog opens from the state the server reports', async (t) => {
  const row = release(A, 'Night Songs', { credits: [{ name: 'Lantern Choir', spotify_id: null, artist_id: ARTIST_ID, slug: null, is_active: true }], inconsistencies: ['missing_artwork'] })
  const reads = []
  const routes = {
    ...base,
    '/api/releases/directory': json(catalogPage([row])),
    [`/api/releases/${A}/apple-music`]: () => { reads.push(A); return json({ release: appleRow(A, 'Night Songs'), counts: counts() }) },
  }
  await mount(t, releasesPage(), routes, async (view) => {
    await choose(view, await menuItem(view, 'Night Songs', 'View stored metadata'))
    const doc = view.window.document
    const dialog = doc.querySelector('[role="dialog"]')
    assert.match(dialog.textContent, /Night Songs/)
    assert.match(dialog.textContent, /Spotify ID.*SPOTIFYRELEASE00000001/)
    assert.match(dialog.textContent, /Credited artists.*Lantern Choir · Tracked artist/)
    assert.match(dialog.textContent, /Metadata notes.*Missing artwork/)
    assert.match(dialog.textContent, /Apple Music.*Not linked \(optional\)/)

    await press(view, dialogButton(view, 'Add Apple Music link'))
    assert.deepEqual(reads, [A], 'the release is read once, from its own route')
    assert.match(doc.querySelector('[role="dialog"]').textContent, /Apple Music for “Night Songs”/)
    assert.doesNotMatch(doc.body.textContent, /Stored in Show Tracker/, 'the details dialog closed')
  }, {}, 1440)
})

test('Release Management: when a release’s Apple Music state cannot be read, the page says why and stays usable', async (t) => {
  const routes = {
    ...base,
    '/api/releases/directory': json(catalogPage([release(A, 'Night Songs'), release(B, 'Day Songs')])),
    [`/api/releases/${A}/apple-music`]: json({ error: 'Release not found' }, 404),
    [`/api/releases/${B}/apple-music`]: json({ counts: counts() }),
  }
  await mount(t, releasesPage(), routes, async (view) => {
    await choose(view, await menuItem(view, 'Night Songs', 'Add Apple Music link'))
    assert.equal(alertText(view), 'Release not found', 'the route’s own message')
    assert.match(view.text(), /Night Songs/)
    await choose(view, await menuItem(view, 'Day Songs', 'Add Apple Music link'))
    assert.equal(alertText(view), 'Could not load Apple Music status for this release.', 'a body without the release gets the standard message')
    assert.ok(!view.window.document.querySelector('[role="dialog"]'))
  }, {}, 1440)
})

test('Release Management: the Spotify tab shows the overview, metadata notes and artists, and leads to an artist’s releases in the catalog', async (t) => {
  const asked = []
  const directory = (_init, url) => {
    asked.push(url.search)
    return json(url.searchParams.get('issues') === 'only'
      ? catalogPage([release(A, 'Night Songs', { inconsistencies: ['missing_artwork'] })], { inconsistency_total: 1 })
      : catalogPage([release(A, 'Night Songs')], { inconsistency_total: 1, total_all: 7 }))
  }
  const routes = { ...base, '/api/releases/directory': directory, [`/api/releases/${A}/apple-music`]: json({ release: appleRow(A, 'Night Songs'), counts: counts() }) }
  await mount(t, releasesPage('?tab=spotify'), routes, async (view) => {
    assert.equal(selectedTab(view), 'Spotify')
    assert.ok(asked.includes('?limit=1') && asked.includes('?issues=only&limit=25'))
    const text = view.text()
    assert.match(text, /Spotify discovery and metadata.*Configured/)
    assert.match(text, /Stored releases7/)
    assert.match(text, /Tracked artists2 of 3/)
    assert.match(text, /Metadata consistency checks.*1 release/)
    assert.match(text, /Night Songs.*Missing artwork/)
    assert.match(text, /Tracked & release-owning artists/)
    assert.match(text, /Lantern Choir.*Tracking on/)

    await view.click('Inspect')
    const doc = view.window.document
    assert.match(doc.querySelector('[role="dialog"]').textContent, /Metadata notes.*Missing artwork/)
    await press(view, dialogButton(view, 'Add Apple Music link'))
    assert.match(doc.querySelector('[role="dialog"]').textContent, /Apple Music for “Night Songs”/)
    await press(view, [...doc.querySelectorAll('[role="dialog"] button')].find((button) => /Close/.test(button.textContent) || button.getAttribute('aria-label') === 'Close'))

    asked.length = 0
    const view1 = [...view.container.querySelectorAll('button')].filter((button) => button.textContent.trim() === 'View releases')
    await press(view, view1[0])
    assert.equal(selectedTab(view), 'Catalog')
    assert.match(asked.at(-1), new RegExp(`artist_id=${ARTIST_ID}`), 'the catalog is filtered to that artist')
    assert.equal(window.location.search, '', 'the catalog is the tab without a tab in the address')
  }, {}, 1440)
})

test('Release Management: the Spotify tab fails as a whole when the overview cannot be read, and a retry recovers', async (t) => {
  let working = false
  const directory = (_init, url) => (!working && !url.searchParams.has('issues') ? failure() : json(catalogPage([release(A, 'Night Songs')])))
  await mount(t, releasesPage('?tab=spotify'), { ...base, '/api/releases/directory': directory }, async (view) => {
    assert.match(alertText(view), /Could not load Spotify tracking overview/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /Spotify discovery and metadata/)
  }, {}, 1440)
})

test('Release Management: switching tabs keeps the address in step', async (t) => {
  const routes = { ...base, '/api/releases/directory': json(catalogPage([release(A, 'Night Songs')])), '/api/releases/apple-music': json({ releases: [], total: 0, offset: 0, limit: 50, counts: counts({ all: 0, not_searched: 0, due: 0 }) }), '/api/releases/apple-music/matching': json(matching()) }
  await mount(t, releasesPage(), routes, async (view) => {
    assert.equal(window.location.search, '')
    await selectTab(view, 'Apple Music')
    assert.equal(window.location.search, '?tab=apple-music')
    await selectTab(view, 'Spotify')
    assert.equal(window.location.search, '?tab=spotify')
    await selectTab(view, 'Catalog')
    assert.equal(window.location.search, '')
  }, {}, 1440)
})

test('Release Management: the Apple Music tab lists releases by status, pages them in, and shows the matching panel', async (t) => {
  const asked = []
  const all = [appleRow(A, 'Night Songs'), appleRow(B, 'Day Songs', { apple_music_id: '123', apple_music_url: 'https://music.apple.com/us/album/day-songs/123', status: 'manual', link_method: 'manual' })]
  const list = (_init, url) => {
    asked.push(Object.fromEntries(url.searchParams))
    const offset = Number(url.searchParams.get('offset'))
    return json({ releases: offset === 0 ? all.slice(0, 1) : all.slice(1), total: 2, offset, limit: 50, counts: counts({ linked: 1, manual: 1, not_searched: 1 }) })
  }
  const routes = { ...base, '/api/releases/apple-music': list, '/api/releases/apple-music/matching': json(matching({ counts: counts({ linked: 1, manual: 1, not_searched: 1 }) })) }
  await mount(t, releasesPage('?tab=apple-music'), routes, async (view) => {
    assert.deepEqual(asked[0], { status: 'all', sort: 'newest', offset: '0', limit: '50' })
    assert.match(view.text(), /Night Songs/)
    assert.doesNotMatch(view.text(), /Day Songs/)
    assert.match(view.text(), /1 of 2 releases/)
    assert.match(view.text(), /Automatic Apple Music matching.*Off/)
    assert.match(view.text(), /Linked1 of 2/)

    await view.click('Show more (1 remaining)')
    assert.equal(asked.at(-1).offset, '1', 'the next page starts after the rows already shown')
    assert.match(view.text(), /Night Songs/)
    assert.match(view.text(), /Day Songs/)
    assert.match(view.text(), /2 releases/)

    await openFilters(view)
    await press(view, chip(view, 'Not searched'))
    assert.equal(asked.at(-1).status, 'not_searched')
    assert.equal(asked.at(-1).offset, '0')
    await press(view, chip(view, 'All'))
    assert.equal(asked.at(-1).status, 'all')
  }, {}, 1440)
})

test('Release Management: turning a release’s automatic search off posts the change, then reads that one row back', async (t) => {
  const posts = []
  let row = appleRow(A, 'Night Songs')
  const routes = {
    ...base,
    '/api/releases/apple-music': () => json({ releases: [row], total: 1, offset: 0, limit: 50, counts: counts({ all: 1, not_searched: 1 }) }),
    '/api/releases/apple-music/matching': json(matching({ counts: counts({ all: 1, not_searched: 1 }) })),
    [`/api/releases/${A}/apple-music`]: (init) => {
      if (init?.method === 'POST') { posts.push(JSON.parse(init.body)); row = appleRow(A, 'Night Songs', { search_disabled: true, status: 'disabled' }); return json({ ok: true }) }
      return json({ release: row, counts: counts({ all: 1, not_searched: 0, disabled: 1 }) })
    },
  }
  await mount(t, releasesPage('?tab=apple-music'), routes, async (view) => {
    assert.match(view.text(), /Night Songs.*Not searched yet/)
    await choose(view, await menuItem(view, 'Night Songs', "Don't search automatically"))
    assert.deepEqual(posts, [{ search_disabled: true }])
    assert.match(view.text(), /Night Songs.*Don't search/, 'the row shows its new status')
    assert.match(view.text(), /Don't search1/, 'and the counts follow')
    const toasts = globalThis.routeStatesToasts.map((toast) => toast.title)
    assert.ok(toasts.includes('Automatic search off'))
  }, {}, 1440)
})

test('Release Management: removing an Apple Music link, and the messages when a change is refused or rate limited', async (t) => {
  const posts = []
  let mode = 'refuse'
  const linked = appleRow(A, 'Night Songs', { apple_music_id: '123', apple_music_url: 'https://music.apple.com/us/album/night-songs/123', status: 'manual', link_method: 'manual' })
  const routes = {
    ...base,
    '/api/releases/apple-music': json({ releases: [linked], total: 1, offset: 0, limit: 50, counts: counts({ all: 1, linked: 1, manual: 1, not_searched: 0 }) }),
    '/api/releases/apple-music/matching': json(matching()),
    [`/api/releases/${A}/apple-music`]: (init) => {
      if (init?.method !== 'POST') return json({ release: appleRow(A, 'Night Songs'), counts: counts({ all: 1, not_searched: 1 }) })
      posts.push(JSON.parse(init.body))
      return mode === 'refuse' ? json({ error: 'The link changed meanwhile.' }, 409) : mode === 'limit' ? json({ error: 'slow down', retry_after: 30 }, 429) : json({ ok: true })
    },
  }
  await mount(t, releasesPage('?tab=apple-music'), routes, async (view) => {
    await choose(view, await menuItem(view, 'Night Songs', 'Remove Apple Music link'))
    await press(view, dialogButton(view, 'Remove link'))
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /The link changed meanwhile\./)
    mode = 'limit'
    await press(view, dialogButton(view, 'Remove link'))
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /30 seconds|try again/i)
    mode = 'ok'
    await press(view, dialogButton(view, 'Remove link'))
    assert.deepEqual(posts.at(-1), { unlink: true, searches: 'allow', expected_apple_music_id: '123' })
    assert.ok(!view.window.document.querySelector('[role="dialog"]'), 'the dialog closed')
    assert.match(view.text(), /Night Songs.*Not searched yet/, 'the row was read back unlinked')
  }, {}, 1440)
})

test('Release Management: the matching panel shows its states, switches on, and says when the status cannot be read', async (t) => {
  await mount(t, releasesPage('?tab=apple-music'), { ...base, '/api/releases/apple-music': pending, '/api/releases/apple-music/matching': pending }, async (view) => {
    assert.match(view.text(), /Loading automatic matching…/)
  })
  let working = false
  await mount(t, releasesPage('?tab=apple-music'), { ...base, '/api/releases/apple-music': json({ releases: [], total: 0, offset: 0, limit: 50, counts: counts({ all: 0, not_searched: 0, due: 0 }) }), '/api/releases/apple-music/matching': () => (working ? json(matching()) : failure()) }, async (view) => {
    assert.match(view.text(), /Automatic matching status could not be read\./)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /Automatic Apple Music matching.*Off/)
  }, {}, 1440)

  const bodies = []
  let status = matching()
  const panel = (init) => {
    if (init?.method === 'PATCH') { bodies.push(JSON.parse(init.body)); status = matching({ enabled: true }); return json({ ok: true }) }
    if (init?.method === 'POST') { bodies.push(JSON.parse(init.body)); return json({ status: 'done', linked: 1, unmatched: 0, ambiguous: 0, failed: 0 }) }
    return json(status)
  }
  await mount(t, releasesPage('?tab=apple-music'), { ...base, '/api/releases/apple-music': json({ releases: [appleRow(A, 'Night Songs')], total: 1, offset: 0, limit: 50, counts: counts({ all: 1 }) }), '/api/releases/apple-music/matching': panel }, async (view) => {
    await view.click('Turn on automatic matching')
    assert.deepEqual(bodies, [{ enabled: true }])
    assert.match(view.text(), /Automatic Apple Music matching.*On/)
    await view.click('Run a batch now')
    assert.deepEqual(bodies.at(-1), { action: 'run' })
    assert.ok(globalThis.routeStatesToasts.some((toast) => toast.title === 'Batch finished' && /1 searched: 1 linked, 0 without a match\./.test(toast.description)))
  }, {}, 1440)
})

test('Release Management: the Apple Music tab shows loading, empty, no-match and failed states, and a retry recovers', async (t) => {
  const matchingRoute = { '/api/releases/apple-music/matching': json(matching()) }
  const list = (releases, extra = {}) => json({ releases, total: releases.length, offset: 0, limit: 50, counts: counts({ all: releases.length, ...extra }) })
  await mount(t, releasesPage('?tab=apple-music'), { ...base, ...matchingRoute, '/api/releases/apple-music': pending }, async (view) => {
    assert.ok([...view.container.querySelectorAll('[role="status"]')].some((node) => /Loading releases/.test(node.textContent)))
  })
  await mount(t, releasesPage('?tab=apple-music'), { ...base, ...matchingRoute, '/api/releases/apple-music': list([], { all: 0 }) }, async (view) => {
    assert.match(view.text(), /No releases yet/)
  })
  await mount(t, releasesPage('?tab=apple-music'), { ...base, ...matchingRoute, '/api/releases/apple-music': list([], { all: 4 }) }, async (view) => {
    assert.match(view.text(), /No releases match/)
  })
  let working = false
  await mount(t, releasesPage('?tab=apple-music'), { ...base, ...matchingRoute, '/api/releases/apple-music': () => (working ? list([appleRow(A, 'Night Songs')]) : failure()) }, async (view) => {
    assert.match(alertText(view), /Could not load releases/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /Night Songs/)
  }, {}, 1440)
})
