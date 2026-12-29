// The links of Data Management open the list they counted: filtered on arrival, although a page is drawn before the address bar changes, and
// with the filter named above the list. Every link is followed, not one example of each kind.
import assert from 'node:assert/strict'
import test from 'node:test'
import { root, json, mount, page, adminProfile } from '../helpers/ui/route-harness.mjs'

const lib = (path) => import(new URL(path, root).href)
const { DIAGNOSTICS, OVERVIEW_COUNT_LINKS } = await lib('lib/data-diagnostics.ts')
const { SHOW_FLAG_LABELS, VENUE_FILTER_LABELS } = await lib('lib/admin-directories.ts')
const { DIRECTORY_FILTER_LABELS } = await lib('lib/artist-directory.ts')
const { MISSING_FILTER_LABELS } = await lib('lib/venue-details.ts')
const DATA = '/profile/settings/admin/data'
const COMPONENTS = {
  shows: 'components/admin/ShowManagementDirectory.tsx', artists: 'components/artists/ArtistManagement.tsx',
  venues: 'components/admin/VenueManagement.tsx', groups: 'components/groups/GroupManagement.tsx', releases: 'components/releases/ReleaseManagement.tsx',
}
const artist = (id, extra = {}) => ({ id, slug: id, artist_name: id, disambiguation: null, spotify_id: null, apple_music_artist_id: null, soundcloud_url: null, spotify_absent: false, apple_music_absent: false, soundcloud_absent: false, image_url: null, is_active: false, show_count: 2, release_count: 0, ...extra })
const group = (name, show_count) => ({ id: name, slug: name, name, type: 'tour', description: null, artwork_url: null, show_count, cities: [], places: [], first_date: null, last_date: null })

/** Opens a page the way a followed link does: it is drawn while the address bar still holds the page before it. */
async function follow(t, href, run) {
  const [path, query = ''] = href.split('?')
  const section = path.split('/').at(-1)
  const asked = {}
  const answer = (name, body) => (_init, url) => { asked[name] = url.searchParams; return json(body) }
  const routes = {
    '/api/profile': json(adminProfile),
    '/api/shows/directory': answer('shows', { shows: [], total: 0, total_all: 3, years: [], offset: 0, limit: 25 }),
    '/api/shows/recycling': answer('recycling', { shows: [] }),
    '/api/venues/directory': answer('venues', { venues: [], pairs: [], total: 0, offset: 0, limit: 25, counts: { any: 2, location: 0, address: 0, time_zone: 0, zone_unknown: 1, coordinates: 0, artwork: 0 } }),
    '/api/venues/held-badges': json({ held: [] }),
    '/api/artists/directory': json({ counts: true, artists: [artist('Plain'), artist('Nowhere', { spotify_absent: true, apple_music_absent: true, soundcloud_absent: true }), artist('Idle', { show_count: 0 })] }),
    '/api/series/directory': json({ groups: [group('Full Tour', 3), group('Empty Tour', 0)] }),
    '/api/releases/directory': answer('releases', { releases: [], total: 0, total_all: 1, years: [], artists: [], type_counts: {}, inconsistency_total: 0, offset: 0, limit: 25 }),
    '/api/admin/releases/apple-music': answer('apple', { releases: [], total: 0, counts: { all: 1, linked: 1 } }),
  }
  globalThis.routeStatesPath = path
  globalThis.routeStatesSearch = query ? `?${query}` : ''
  try {
    await mount(t, async () => { window.history.replaceState(null, '', DATA); return page(COMPONENTS[section])() }, routes, (view) => run(view, { section, params: new URLSearchParams(query), asked }))
  } finally {
    delete globalThis.routeStatesPath
    delete globalThis.routeStatesSearch
  }
}
const active = (view) => [...view.container.querySelectorAll('[aria-label="Active filters"] button')].map((chip) => chip.textContent)

const links = new Set([
  ...Object.values(DIAGNOSTICS).flatMap(({ where, related }) => [where?.href, related?.where?.href]),
  ...Object.values(OVERVIEW_COUNT_LINKS),
].filter((href) => href && COMPONENTS[href.split('?')[0].split('/').at(-1)]))

for (const href of links) {
  test(`${href} opens its own list`, async (t) => {
    await follow(t, href, async (view, { section, params, asked }) => {
      if (section === 'shows' && params.get('view') === 'recycling') { assert.ok(asked.recycling); assert.equal(asked.shows, undefined); return }
      if (section === 'shows') {
        assert.equal(asked.shows.get('flag'), params.get('flag'))
        assert.equal(asked.shows.get('when'), params.get('when') ?? 'all')
        assert.deepEqual(active(view), params.has('flag') ? [SHOW_FLAG_LABELS[params.get('flag')]] : params.has('when') ? [{ upcoming: 'Upcoming', past: 'Past' }[params.get('when')]] : [])
      }
      if (section === 'venues') {
        assert.equal(asked.venues.get('filter'), params.get('filter'))
        assert.equal(asked.venues.get('view'), params.get('view'))
        assert.equal(asked.venues.get('missing'), params.get('missing'))
        if (params.has('filter')) assert.deepEqual(active(view), [VENUE_FILTER_LABELS[params.get('filter')]])
        if (params.has('missing')) assert.match(view.container.querySelector('.admin-missing-filters [aria-pressed="true"]').textContent, new RegExp(`^${MISSING_FILTER_LABELS[params.get('missing')]}`))
      }
      if (section === 'artists') {
        assert.deepEqual(active(view).sort(), params.getAll('filter').map((filter) => DIRECTORY_FILTER_LABELS[filter]).sort())
        if (params.has('view')) assert.equal(view.container.querySelector('[role="tab"][aria-selected="true"]').title, params.get('view') === 'apple' ? 'Apple Music' : 'Spotify')
      }
      if (section === 'groups' && params.has('size')) {
        assert.deepEqual(active(view), ['Empty'])
        assert.match(view.container.textContent, /1 of 2 groups/)
      }
      if (section === 'releases' && params.has('status')) assert.equal(view.container.querySelector('[role="tab"][aria-selected="true"]').textContent, 'Apple Music')
    })
  })
}

test('a finding never opens a whole list: what it counted is what the link asks for', () => {
  for (const [id, { where }] of Object.entries(DIAGNOSTICS)) if (where && id !== 'legacy_unclaimed') assert.ok(where.href.includes('?'), id)
})

test('a named filter is taken away where it stands', async (t) => {
  await follow(t, DIAGNOSTICS.shows_without_poster.where.href, async (view, { asked }) => {
    assert.equal(asked.shows.get('flag'), 'no_poster')
    await view.click('Remove the filter No artwork')
    await view.settle()
    assert.equal(asked.shows.get('flag'), null)
    assert.deepEqual(active(view), [])
    assert.match(view.window.document.activeElement.textContent, /^Filters/, 'the keyboard goes on from the filters')
  })
})
