// FT-0374: the member's own pages. Phones get a list of sections on the Profile page and a way back on each section; from 760px the same
// sections are tabs. Settings is in neither. Rendered with the shared jsdom harness; no network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { root, profile, json, failure, pending, mount, page } from '../helpers/ui/route-harness.mjs'

const shows = { '/api/profile': json({ ...profile, username: 'fixture_user' }), '/api/my-shows': json({ upcoming: [], past: [] }) }
const sections = {
  passport: { venues: 5, cities: 2 },
  badges: { discovered: 15, total: 38, latest: { name: 'Dynamic Duo', artKey: 'first_show', secret: false } },
  goals: { count: 1, reached: 0, next: { kind: 'shows', target: 14, current: 10, period: 'year', artist: null } },
  bucketList: { open: 3, seen: 0, image: null, next: null },
  recap: { year: 2026, current: true, shows: 10, image: null },
  merch: { items: 6, image: null },
  spending: { shows: 28, festivals: 1 },
}
const overview = { figures: { shows: 13, sets: 21, artists: 14, venues: 5 }, sections }
const PATHS = ['/profile/passport', '/profile/badges', '/profile/goals', '/profile/goals/bucket-list', '/profile/recap', '/profile/merch', '/profile/spending']
const rows = (view) => [...view.container.querySelectorAll('nav[aria-label="Profile sections"] a')]
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('phones: the Profile page lists every section with its fact, and asks for the facts once', async (t) => {
  let asked = null
  await mount(t, page('app/profile/ProfilePage.tsx'), { ...shows, '/api/profile/overview': (_init, url) => { asked = url.search; return json(overview) } }, async (view) => {
    assert.deepEqual(rows(view).map((row) => row.getAttribute('href')), PATHS)
    assert.deepEqual(rows(view).map((row) => row.querySelector('.identity-row-meta').textContent),
      ['5 venues, 2 cities', '15 of 38, latest Dynamic Duo', '10 of 14 shows this year', '3 still to see', '2026 so far: 10 shows', '6 items', 'Recorded for 28 shows and 1 festival'])
    assert.equal(asked, '?sections=1')
    assert.equal(view.requests.filter((path) => path === '/api/profile/overview').length, 1)
    assert.ok(!view.requests.some((path) => ['/api/badges', '/api/goals', '/api/bucket-list', '/api/merch', '/api/recap'].includes(path)), 'no section is loaded, evaluated or acknowledged')
    assert.equal(view.container.querySelector('h1').textContent, 'Profile')
  })
})

test('the rows are links before their facts arrive and stay links when the facts cannot be read', async (t) => {
  await mount(t, page('app/profile/ProfilePage.tsx'), { ...shows, '/api/profile/overview': pending }, async (view) => {
    assert.deepEqual(rows(view).map((row) => row.getAttribute('href')), PATHS)
    assert.ok(rows(view).every((row) => row.querySelector('[data-waiting]')), 'each holds its line')
  })
  await mount(t, page('app/profile/ProfilePage.tsx'), { ...shows, '/api/profile/overview': failure }, async (view) => {
    assert.deepEqual(rows(view).map((row) => row.textContent), ['Concert Passport', 'Badges', 'Goals', 'Bucket list', 'Recap', 'Merch', 'Spending'])
    assert.ok(!view.has('.detail-figures'), 'no figures are claimed')
    assert.match(view.text(), /No shows yet/, 'My Shows does not depend on them')
  })
})

test('from 760px there is no list, and only the figures are asked for', async (t) => {
  let asked = null
  await mount(t, page('app/profile/ProfilePage.tsx'), { ...shows, '/api/profile/overview': (_init, url) => { asked = url.search; return json({ ...overview, sections: null }) } }, async (view) => {
    assert.equal(rows(view).length, 0)
    assert.equal(asked, '')
    assert.deepEqual([...view.container.querySelectorAll('.detail-figures dl > div')].map((figure) => [figure.querySelector('dt').textContent, figure.querySelector('dd').textContent]),
      [['Shows', '13'], ['Sets', '21'], ['Artists', '14'], ['Venues', '5']])
  }, {}, 1280)
})

test('an answer kept on the device from before the sets were counted shows a dash for them, and the other figures', async (t) => {
  await mount(t, page('app/profile/ProfilePage.tsx'), { ...shows, '/api/profile/overview': json({ figures: { shows: 13, artists: 14, venues: 5, since: 2024 }, sections: null }) }, async (view) => {
    assert.deepEqual([...view.container.querySelectorAll('.detail-figures dl > div')].map((figure) => [figure.querySelector('dt').textContent, figure.querySelector('dd').textContent]),
      [['Shows', '13'], ['Sets', '–'], ['Artists', '14'], ['Venues', '5']])
  }, {}, 1280)
})

test('the tabs are the same sections in the same order, with one active at a time and no Settings', async (t) => {
  const { ProfileTabs } = await import(new URL('components/ProfileTabs.tsx', root).href)
  for (const [path, label, current] of [['/profile', 'My Shows', 'page'], ['/profile/goals', 'Goals', 'page'], ['/profile/goals/bucket-list', 'Bucket list', 'page'], ['/profile/badges/admin', 'Badges', 'location']]) {
    await mount(t, async () => ({ default: () => createElement(ProfileTabs, { preview: { activePath: path, onSelect() {} } }) }), {}, async (view) => {
      const tabs = [...view.container.querySelectorAll('nav[aria-label="Profile"] a')]
      assert.deepEqual(tabs.map((tab) => tab.textContent), ['My Shows', 'Passport', 'Badges', 'Goals', 'Bucket list', 'Recap', 'Merch', 'Spending'])
      assert.deepEqual(tabs.filter((tab) => tab.hasAttribute('aria-current')).map((tab) => [tab.textContent, tab.getAttribute('aria-current')]), [[label, current]], path)
    })
  }
})

test('a section has one heading and a way back to Profile; Settings has them without the tabs', async (t) => {
  const { ProfileShell } = await import(new URL('components/ProfileShell.tsx', root).href)
  const shell = (props) => async () => ({ default: () => createElement(ProfileShell, { title: 'Sample', ...props }, 'content') })
  await mount(t, shell({}), {}, async (view) => {
    assert.deepEqual([...view.container.querySelectorAll('h1')].map((h) => h.textContent), ['Sample'])
    assert.equal(view.container.querySelector('a[aria-label="Back to Profile"]').getAttribute('href'), '/profile')
    assert.ok(view.has('nav[aria-label="Profile"]'))
  })
  await mount(t, shell({ kind: 'settings' }), {}, async (view) => assert.ok(!view.has('nav[aria-label="Profile"]') && view.has('a[aria-label="Back to Profile"]')))
  await mount(t, shell({ kind: 'settings', parent: { href: '/one', label: 'One' }, wide: { title: 'Wide', parent: { href: '/two', label: 'Two' } } }), {}, async (view) => {
    assert.equal(view.container.querySelectorAll('h1').length, 1)
    assert.equal(view.container.querySelector('.profile-back-narrow a[aria-label="Back to One"]').getAttribute('href'), '/one')
    assert.equal(view.container.querySelector('.profile-back-wide a[aria-label="Back to Two"]').getAttribute('href'), '/two')
  })
  const css = read('components/profile-shell.css')
  // One name and one way back at each width.
  assert.match(css, /@media \(max-width: 759\.98px\) \{ \.profile-title-wide, \.profile-back-wide \{ display: none; \} \}/)
  assert.match(css, /@media \(min-width: 760px\) \{[^@]*\.profile-title-narrow, \.profile-back-narrow \{ display: none; \}/)
  assert.match(css, /@media \(max-width: 759\.98px\) \{ \.profile-page \.profile-tabs \{ display: none; \} \}/)
  assert.match(read('components/profile/profile-sections.css'), /@media \(min-width: 760px\) \{ \.profile-sections \{ display: none; \} \}/)
})
