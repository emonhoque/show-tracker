// Artist Management and Group Management directories: every load state, the retry, and the rows kept in step after an action.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { json, mount, selectTab, selectedTab, adminPage, adminProfile, alertText, failure, pending } from '../helpers/ui/route-harness.mjs'

const artist = (id, name, extra = {}) => ({
  id, slug: null, artist_name: name, disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null,
  apple_music_url: null, image_url: null, is_active: false, created_at: null, show_count: 2, release_count: 1, ...extra,
})
const group = (id, name, extra = {}) => ({ id, name, type: 'tour', description: null, artwork_url: null, slug: null, show_count: 3, first_date: null, last_date: null, cities: [], places: [], ...extra })

const ARTISTS = 'components/artists/ArtistManagement.tsx'
const GROUPS = 'components/groups/GroupManagement.tsx'
const base = { '/api/profile': json(adminProfile) }

const press = async (view, element, type = 'click') => {
  await act(async () => { element.dispatchEvent(new view.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })) })
  await view.settle()
}

for (const { name, path, api, loading, empty, failed, ok, nothing } of [
  { name: 'Artist Management', path: ARTISTS, api: '/api/artists/directory', loading: /Loading artists/, empty: /No artists yet/, failed: /Could not load artists/,
    ok: { artists: [artist('a1', 'Lantern Choir')], counts: true }, nothing: { artists: [], counts: true } },
  { name: 'Group Management', path: GROUPS, api: '/api/series/directory', loading: /Loading groups/, empty: /No groups yet/, failed: /Could not load groups/,
    ok: { groups: [group('g1', 'Winter Tour')] }, nothing: { groups: [] } },
]) {
  test(`${name}: loading, loaded, empty and failed states, and a retry that recovers`, async (t) => {
    await mount(t, adminPage(path), { ...base, [api]: pending }, async (view) => {
      assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', loading)
    })
    await mount(t, adminPage(path), { ...base, [api]: json(ok) }, async (view) => {
      assert.match(view.text(), name === 'Artist Management' ? /Lantern Choir/ : /Winter Tour/)
      assert.ok(!view.has('[role="alert"]'))
    })
    await mount(t, adminPage(path), { ...base, [api]: json(nothing) }, async (view) => {
      assert.match(view.text(), empty)
    })
    let working = false
    await mount(t, adminPage(path), { ...base, [api]: () => (working ? json(ok) : failure()) }, async (view) => {
      assert.match(alertText(view), failed)
      assert.doesNotMatch(view.text(), empty, 'a failed load is not shown as an empty list')
      working = true
      await view.click('Try again')
      assert.match(view.text(), name === 'Artist Management' ? /Lantern Choir/ : /Winter Tour/)
      assert.ok(!view.has('[role="alert"]'))
    })
    // A body without the list is as bad as a failed request.
    await mount(t, adminPage(path), { ...base, [api]: json({}) }, async (view) => {
      assert.match(alertText(view), failed)
    })
  })
}

test('Artist Management: counts that could not be read are explained', async (t) => {
  await mount(t, adminPage(ARTISTS), { ...base, '/api/artists/directory': json({ artists: [artist('a1', 'Lantern Choir')], counts: false }) }, async (view) => {
    assert.match(view.text(), /Show and release counts could not be read right now/)
  })
})

test('Artist Management: stopping and starting tracking update the row, and bulk matching re-reads the directory first', async (t) => {
  const calls = []
  let directory = { artists: [artist('a1', 'Lantern Choir', { spotify_id: 'sp1', is_active: true }), artist('a2', 'Quiet Harbour', { spotify_id: 'sp2' })], counts: true }
  const routes = {
    ...base,
    '/api/artists/directory': () => json(directory),
    '/api/artists/a1/tracking': (init) => { calls.push(['stop', init.method]); return json({ ok: true }) },
    '/api/artists': (init) => { calls.push(['start', JSON.parse(init.body).spotifyId]); return json({ ok: true }) },
  }
  await mount(t, adminPage(ARTISTS), routes, async (view) => {
    const doc = view.window.document
    const menu = async (artistName) => {
      const trigger = doc.querySelector(`[aria-label="More actions for ${artistName}"]`)
      await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
      await view.settle()
    }
    const item = (label) => [...doc.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim() === label)
    // Only an exception is a label (DEC-726): a tracked artist says nothing; an artist that could be tracked and is not says "Tracking off".
    assert.doesNotMatch(view.text(), /Lantern Choir(?:(?!Quiet Harbour).)*Tracking/)
    assert.match(view.text(), /Quiet Harbour.*Tracking off/)

    await menu('Lantern Choir')
    await press(view, item('Stop tracking'), 'click')
    await press(view, [...doc.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((button) => button.textContent.trim() === 'Stop tracking'))
    assert.deepEqual(calls, [['stop', 'DELETE']])
    assert.match(view.text(), /Lantern Choir.*Tracking off/)

    await menu('Quiet Harbour')
    await press(view, item('Start tracking'), 'click')
    assert.deepEqual(calls.at(-1), ['start', 'sp2'])
    assert.doesNotMatch(view.text(), /Quiet Harbour.*Tracking off/)

    // Bulk matching reads the directory again, so a change made elsewhere since the page loaded is what the matcher shows.
    directory = { artists: [artist('a1', 'Lantern Choir'), artist('a3', 'Brand New Act')], counts: true }
    const before = view.requests.filter((request) => request === '/api/artists/directory').length
    // Bulk matching belongs to the Apple Music tab.
    assert.doesNotMatch(view.text(), /Match Apple Music/)
    await selectTab(view, 'Apple Music')
    await view.click('Match Apple Music')
    assert.equal(view.requests.filter((request) => request === '/api/artists/directory').length, before + 1)
    assert.match(view.text(), /Match Apple Music profiles/)
    await view.click('Back to artists')
    assert.match(view.text(), /Brand New Act/)
    assert.doesNotMatch(view.text(), /Quiet Harbour/)
  }, {}, 1440)
})

test('Artist Management: a failed re-read before bulk matching keeps the list and says so', async (t) => {
  let reads = 0
  const routes = { ...base, '/api/artists/directory': () => (reads++ === 0 ? json({ artists: [artist('a1', 'Lantern Choir')], counts: true }) : failure()) }
  await mount(t, adminPage(ARTISTS), routes, async (view) => {
    await selectTab(view, 'Apple Music')
    await view.click('Match Apple Music')
    assert.match(alertText(view), /Could not refresh the artists before matching/)
    assert.match(view.text(), /Lantern Choir/)
    assert.doesNotMatch(view.text(), /Match Apple Music profiles/)
  }, {}, 1440)
})

test('Artist Management: a platform tab opens on the artists without it, switches to the linked ones, and links that platform directly', async (t) => {
  const directory = { artists: [
    artist('a1', 'Lantern Choir', { spotify_id: 'sp1', is_active: true, soundcloud_url: 'https://soundcloud.com/lantern-choir' }),
    artist('a2', 'Quiet Harbour'),
    artist('a3', 'Night Ferry', { apple_music_artist_id: '1', spotify_id: 'sp3', is_active: true }),
  ], counts: true }
  const names = (view) => [...view.container.querySelectorAll('.admin-directory .identity-row-title')].map((node) => node.textContent)
  const segment = async (view, label) => press(view, [...view.container.querySelectorAll('[role="radiogroup"] input')].find((input) => input.closest('label').textContent.startsWith(label)))
  await mount(t, adminPage(ARTISTS), { ...base, '/api/artists/directory': json(directory) }, async (view) => {
    assert.equal(selectedTab(view), 'All')
    assert.equal((view.text().match(/No streaming link/g) ?? []).length, 1, 'only the artist with none of the three')
    await selectTab(view, 'Spotify')
    assert.deepEqual(names(view), ['Quiet Harbour'])
    assert.match(view.text(), /Not linked \(1\).*Linked \(2\)/)
    await segment(view, 'Linked')
    assert.deepEqual(names(view), ['Lantern Choir', 'Night Ferry'])
    assert.match(view.window.location.search, /view=spotify&links=linked/)
    await selectTab(view, 'SoundCloud')
    assert.deepEqual(names(view), ['Night Ferry', 'Quiet Harbour'], 'each tab starts on what is missing')
    await press(view, view.container.querySelector('[aria-label="Link Night Ferry to SoundCloud"]'))
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /^SoundCloudNight FerrySoundCloud profile link/)
  }, {}, 1440)
})

test('Artist Management: multiple absent platforms on the All tab combine into one badge, while platform tabs keep their own', async (t) => {
  const directory = { artists: [
    artist('a1', 'Aurora Vale', { spotify_id: 'sp1', apple_music_absent: true, soundcloud_absent: true }),
    artist('a2', 'Lowtide Kids', { spotify_absent: true, apple_music_absent: true, soundcloud_absent: true }),
    artist('a3', 'Single Absent', { spotify_absent: true }),
  ], counts: true }
  await mount(t, adminPage(ARTISTS), { ...base, '/api/artists/directory': json(directory) }, async (view) => {
    const flags = (name) => {
      const row = [...view.container.querySelectorAll('.admin-directory .identity-row')].find((el) => el.querySelector('.identity-row-title')?.textContent === name)
      return [...(row?.querySelectorAll('.artist-row-flags [data-slot="badge"]') ?? [])].map((badge) => badge.textContent)
    }
    assert.deepEqual(flags('Aurora Vale'), ['Tracking off', 'No artwork', 'Not on Apple Music, SoundCloud'])
    assert.deepEqual(flags('Lowtide Kids'), ['No artwork', 'Not on Spotify, Apple Music, SoundCloud'])
    assert.deepEqual(flags('Single Absent'), ['No streaming link', 'No artwork', 'Not on Spotify'])
    await selectTab(view, 'Apple Music')
    await press(view, [...view.container.querySelectorAll('[role="radiogroup"] input')].find((input) => input.closest('label').textContent.startsWith('Everyone')))
    assert.deepEqual(flags('Aurora Vale'), ['Not on Apple Music'])
  }, {}, 390)
})

test('Group Management: a created group is read in again without replacing the list with a loader', async (t) => {
  let groups = [group('g1', 'Winter Tour')]
  let gate = null
  const routes = { ...base, '/api/series/directory': () => (gate ? gate.then(() => json({ groups })) : json({ groups })), '/api/series': () => { groups = [...groups, group('g2', 'Spring Run')]; return json({ series: { id: 'g2', name: 'Spring Run', type: 'tour' } }) } }
  await mount(t, adminPage(GROUPS), routes, async (view) => {
    assert.match(view.text(), /Winter Tour/)
    assert.doesNotMatch(view.text(), /Spring Run/)
    await view.click('Add group')
    const doc = view.window.document
    const field = doc.querySelector('[role="dialog"] input')
    assert.ok(field, 'the group dialog opened')
    const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
    await act(async () => { setter.call(field, 'Spring Run'); field.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
    const kind = doc.querySelector('[role="dialog"] select')
    await act(async () => { Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(kind, 'tour'); kind.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    const save = [...doc.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Create group')
    assert.ok(save, 'the dialog has a save action')
    let release
    gate = new Promise((resolve) => { release = resolve })
    await press(view, save)
    assert.match(view.text(), /Winter Tour/, 'the list stays while the directory is read again')
    assert.ok(!view.has('[role="status"] .sr-only'), 'no loading placeholder replaces it')
    assert.doesNotMatch(view.text(), /Spring Run/)
    release()
    await view.settle()
    assert.match(view.text(), /Winter Tour/)
    assert.match(view.text(), /Spring Run/)
  }, {}, 1440)
})
