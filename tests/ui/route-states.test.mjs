// Per-route loading, empty and error states (acceptance row I-03): Shows, My Shows, Badges, Merch, Music, the administrator pages, the profile gate, the skip link and the Registration & Members tabs.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { root, profile, json, pending, mount, failure, page, alertText, none, adminPage } from '../helpers/ui/route-harness.mjs'

test('Shows: skeletons while loading, the empty message, and an error with a working Try again', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': pending, '/api/shows/past': pending }, async (view) => {
    assert.ok(view.has('[aria-label="Loading shows"]'), 'loading skeletons')
    assert.ok(!view.has('[role="alert"]'))
  })
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    assert.match(view.text(), /No upcoming shows yet/, 'nothing is set, so no search or filter is blamed')
    assert.ok(!view.has('[role="alert"]'))
  })
  let working = false
  await mount(t, page('app/shows/ShowsPage.tsx'), {
    '/api/shows/upcoming': () => (working ? json([]) : failure()),
    '/api/shows/past': () => (working ? json(none) : failure()),
  }, async (view) => {
    assert.match(alertText(view), /Could not load shows/)
    assert.doesNotMatch(view.text(), /No upcoming shows/, 'a failed load is not shown as an empty list')
    working = true
    await view.click('Try again')
    assert.ok(!view.has('[role="alert"]'))
    assert.match(view.text(), /No upcoming shows yet/)
  })
})

test('My Shows and Spending: skeletons while loading, the empty state, and an error with a working retry (D-07)', async (t) => {
  const summary = { total_spend: 0, total_attended_shows: 0, attended_shows_with_costs: 0, attended_spend: 0, average_per_show: 0, spend_by_category: [], most_expensive_show: null, cheapest_show: null, cost_per_artist: null }
  // Answering without the spending summary it was asked for is an error too, never an empty history.
  for (const [path, api, answer, broken, error, empty] of [
    ['app/profile/ProfilePage.tsx', '/api/my-shows', { upcoming: [], past: [] }, null, /Your shows could not be loaded/, /No shows yet/],
    ['app/profile/spending/SpendingPage.tsx', '/api/costs/shows', { upcoming: [], past: [], festivals: [], summary }, { upcoming: [], past: [] }, /Your spending could not be loaded/, /Nothing in \d{4}/],
  ]) {
    await mount(t, page(path), { [api]: pending }, async (view) => assert.ok(view.has('[data-slot="skeleton"]'), path))
    await mount(t, page(path), { [api]: json(answer) }, async (view) => {
      assert.match(view.text(), empty)
      assert.ok(!view.has('[role="alert"]'))
    })
    for (const failing of [failure, ...(broken ? [() => json(broken)] : [])]) {
      let working = false
      await mount(t, page(path), { [api]: () => (working ? json(answer) : failing()) }, async (view) => {
        assert.match(alertText(view), error)
        assert.doesNotMatch(view.text(), empty, 'a failed load is not shown as an empty history')
        working = true
        await view.click('Try again')
        assert.match(view.text(), empty)
        assert.ok(!view.has('[role="alert"]'))
      })
    }
  }
})

test('Badges: skeletons while loading and an error with a retry', async (t) => {
  await mount(t, page('app/profile/badges/BadgesPage.tsx'), { '/api/badges': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
  })
  await mount(t, page('app/profile/badges/BadgesPage.tsx'), { '/api/badges': failure }, async (view) => {
    assert.match(alertText(view), /Your achievements could not be loaded/)
    const before = view.requests.filter((path) => path === '/api/badges').length
    await view.click('Try again')
    assert.equal(view.requests.filter((path) => path === '/api/badges').length, before + 1)
  })
})

test('Merch: skeletons while loading, the empty state, and an error with a retry', async (t) => {
  await mount(t, page('app/profile/merch/MerchPage.tsx'), { '/api/merch': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]') || view.has('[aria-hidden="true"]'))
  })
  await mount(t, page('app/profile/merch/MerchPage.tsx'), { '/api/merch': json({ items: [] }) }, async (view) => {
    assert.match(view.text(), /No merch items yet/)
  })
  let working = false
  await mount(t, page('app/profile/merch/MerchPage.tsx'), { '/api/merch': () => (working ? json({ items: [] }) : failure()) }, async (view) => {
    assert.match(alertText(view), /Could not load your collection/)
    assert.doesNotMatch(view.text(), /No merch items yet/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /No merch items yet/)
  })
})

test('Music: loading status, the empty state, the unavailable notice and an error with a retry', async (t) => {
  const feed = page('app/music/page.tsx')
  const empty = { releases: [], pagination: { hasNext: false } }
  await mount(t, feed, { '/api/releases': pending }, async (view) => {
    assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', /Loading releases/)
  })
  await mount(t, feed, { '/api/releases': (_init, url) => {
    assert.equal(url.searchParams.get('weeks'), '13')
    return json(empty)
  } }, async (view) => {
    assert.equal(view.container.querySelector('.music-range').textContent, 'Last 90 days')
    assert.match(view.text(), /No recent releases/)
    await view.until(() => /No artists are tracked yet/.test(view.text()))
    assert.match(view.text(), /No artists are tracked yet/, 'nobody tracks anybody here (DR-467)')
  })
  await mount(t, feed, { '/api/releases': json({}, 503) }, async (view) => {
    assert.ok(!view.has('[role="alert"]'), 'Spotify not configured is a notice, not a failure')
  })
  let working = false
  await mount(t, feed, { '/api/releases': () => (working ? json(empty) : failure()) }, async (view) => {
    assert.match(alertText(view), /Could not load releases/)
    assert.doesNotMatch(view.text(), /No recent releases/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /No recent releases/)
  })
})

test('the Apple Music link renders for a show with an Apple Music URL and no lineup, and only then (P-03)', async (t) => {
  const { ShowActions } = await import(new URL('components/ShowActions.tsx', root).href)
  const url = 'https://music.apple.com/us/album/fixture/1'
  const show = { id: 'fixture-show', title: 'Fixture Show', date: '2099-01-01', time: '20:00', venue: 'Fixture Hall', city: 'Fixture City', apple_music_url: url }
  const actions = (props) => async () => ({
    default: () => createElement(ShowActions, { show, isPast: false, hasLineup: false, onCopyInfo() {}, onCopyLink() {}, ...props }),
  })
  const appleLink = (view) => [...view.container.querySelectorAll('a')].find((link) => link.textContent.trim() === 'Apple Music')

  await mount(t, actions({}), {}, async (view) => {
    const link = appleLink(view)
    assert.ok(link, 'the link is rendered')
    assert.equal(link.getAttribute('href'), url)
    assert.equal(link.getAttribute('target'), '_blank')
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer')
    assert.ok(link.querySelector('svg'), 'with the Apple Music icon')
  })
  await mount(t, actions({ isPast: true }), {}, async (view) => assert.ok(appleLink(view), 'also on a past show'))
  await mount(t, actions({ hasLineup: true }), {}, async (view) => assert.equal(appleLink(view), undefined, 'hidden when the show has a lineup'))
  await mount(t, actions({ show: { ...show, apple_music_url: null } }), {}, async (view) => assert.equal(appleLink(view), undefined, 'hidden without a URL'))
})

test('Server-authorized administrator content: loading, empty and error states with a retry', async (t) => {
  const admin = json({ ...profile, is_admin: true })
  const pages = [
    { path: 'app/profile/settings/registration/RegistrationMembersTabs.tsx', api: '/api/invitations/admin', loading: /Loading invitations/, empty: /No invitations yet/, failed: /Could not load invitations/, ok: { invitations: [] } },
    { path: 'app/profile/badges/admin/BadgesAdmin.tsx', api: '/api/badges/admin', loading: /Loading badge catalog/, empty: /No secret badges yet/, failed: /Could not load badges/, ok: { definitions: [] } },
    { path: 'components/audit/AuditLog.tsx', api: '/api/audit/admin', loading: /Loading the audit log/, empty: /No changes recorded since the log began/, failed: /Could not load the audit log/, ok: { events: [], more: false, actors: [] } },
  ]
  for (const entry of pages) {
    await mount(t, adminPage(entry.path), { '/api/profile': admin, [entry.api]: pending }, async (view) => {
      assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', entry.loading)
    })
    await mount(t, adminPage(entry.path), { '/api/profile': admin, [entry.api]: json(entry.ok) }, async (view) => {
      assert.match(view.text(), entry.empty)
      assert.ok(!view.has('[role="alert"]'))
    })
    let working = false
    await mount(t, adminPage(entry.path), { '/api/profile': admin, [entry.api]: () => (working ? json(entry.ok) : failure()) }, async (view) => {
      assert.match(alertText(view), entry.failed)
      assert.doesNotMatch(view.text(), entry.empty, 'a failed load is not shown as an empty list')
      working = true
      await view.click('Try again')
      assert.match(view.text(), entry.empty)
      assert.ok(!view.has('[role="alert"]'))
    })
    // Profile chrome is independent of leaf authorization. A failed chrome read must not suppress the
    // server-authorized route slot (including its redirects/errors) or prevent management from loading.
    await mount(t, adminPage(entry.path), { '/api/profile': failure, [entry.api]: json(entry.ok) }, async (view) => {
      assert.match(view.text(), entry.empty)
      assert.equal(view.container.querySelector('.settings-nav'), null)
    })
  }
})

test('a failed profile request is an error with a retry on every page that needs the profile, never an endless spinner (D-09)', async (t) => {
  const pages = ['app/shows/ShowsPage.tsx', 'app/profile/ProfilePage.tsx', 'app/profile/merch/MerchPage.tsx', 'app/profile/badges/BadgesPage.tsx',
    'app/profile/recap/RecapPage.tsx', 'components/settings/SettingsWorkspace.tsx']
  for (const path of pages) {
    let working = false
    const routes = { '/api/profile': () => (working ? json(profile) : failure()), '/api/badges': failure, '/api/recap': failure }
    await mount(t, page(path), routes, async (view) => {
      assert.match(alertText(view), /Your profile could not be loaded/, path)
      assert.doesNotMatch(view.text(), /Loading\.\.\./, path)
      const before = view.requests.filter((request) => request === '/api/profile').length
      working = true
      await view.click('Try again')
      assert.ok(view.requests.filter((request) => request === '/api/profile').length > before, path + ' asks again')
      assert.doesNotMatch(alertText(view), /Your profile could not be loaded/, path + ' recovers')
    })
    // A 401 is a sign-in redirect, not an error panel. A signed-out session answers 401 everywhere: the pages request their
    // data alongside the profile (P9-27), so every route they read says so too.
    const signedOut = Object.fromEntries(['/api/profile', '/api/badges', '/api/recap', '/api/costs/summary', '/api/my-shows',
      '/api/merch', '/api/merch/stats', '/api/shows/upcoming', '/api/shows/past'].map((route) => [route, () => json({ error: 'Unauthorized' }, 401)]))
    await mount(t, page(path), signedOut, async (view) => {
      assert.doesNotMatch(alertText(view), /Your profile could not be loaded/, path + ' (401)')
    })
  }
})

test('Registration & Members streams only the active tab’s server data and reports unavailable records', async () => {
  const { prerender } = await import('react-dom/static')
  const Page = (await import(new URL('app/profile/settings/admin/registration/page.tsx', root).href)).default
  const renderHtml = async (search = {}) => {
    const { prelude } = await prerender(await Page({ searchParams: Promise.resolve(search) }))
    return new Response(prelude).text()
  }
  const render = async (search = {}) => (await renderHtml(search)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const quiet = console.error
  console.error = () => {}
  try {
    globalThis.routeStatesUser = { id: 'fixture-admin' }
    globalThis.routeStatesRpc = () => ({ data: null, error: { message: 'down' } })
    const failed = await render()
    assert.match(failed, /Registration settings are unavailable/)
    assert.match(failed, /Reload this page to try again/)
    assert.match(failed, /Unavailable/)
    assert.match(await render({ tab: 'members' }), /Could not load members/)

    // A malformed response is treated the same way: never a half-rendered form.
    globalThis.routeStatesRpc = () => ({ data: { mode: 'sideways' }, error: null })
    assert.match(await render(), /Registration settings are unavailable/)

    const member = { id: '30000000-0000-4000-8000-000000000001', username: 'fixture', is_self: false, display_name: 'Fixture Account', avatar_url: 'https://lh3.googleusercontent.com/a/fixture-photo', joined_at: '2026-12-04T00:00:00Z', last_sign_in_at: '2026-12-05T00:00:00Z', last_active_at: null, email_verified: true, is_admin: true, providers: ['google'] }
    const calls = []
    globalThis.routeStatesRpc = (name, args) => {
      calls.push([name, args?.p_offset, ...(args?.p_order ? [args.p_order] : [])])
      if (name === 'account_functions') return { data: { deletion: false, linking: false }, error: null }
      if (name.startsWith('admin_') && name !== 'admin_member_directory') return { data: { appeals: [], open: 0, feedback: [] }, error: null }
      return name === 'get_registration_settings'
        ? { data: { mode: 'invite_only', revision: 1, updated_at: '2026-12-04T00:00:00Z', changed_by_name: null }, error: null }
        : { data: { members: args.p_offset === 0 ? Array(25).fill(member) : [member], has_more: args.p_offset === 0 }, error: null }
    }
    const overview = await render()
    assert.match(overview, /Registration mode Invite only/)
    assert.match(overview, /Members 26/)
    assert.doesNotMatch(overview, /Fixture Account/)
    assert.deepEqual(calls.filter(([name]) => name === 'admin_member_directory'), [['admin_member_directory', 0, 'joined'], ['admin_member_directory', 25, 'joined']])
    calls.length = 0
    const directory = await render({ page: '2' })
    assert.match(directory, /Member Joined Last active Last sign-in Sign-in methods Email/, 'one column header row')
    assert.match(directory, /Fixture Account Role Administrator Joined .*Last active Not recorded yet .*Last sign-in .*Sign-in methods Google Email Verified/)
    calls.length = 0
    assert.match(await renderHtml({ tab: 'members', page: '2' }), /<img[^>]+src="https:\/\/lh3\.googleusercontent\.com\/a\/fixture-photo"/, 'FT-0031: the member photo shows beside the name')
    assert.deepEqual(calls.filter(([name]) => name === 'admin_member_directory'), [['admin_member_directory', 25, 'joined']])
    calls.length = 0
    assert.match(await renderHtml({ tab: 'members', order: 'recent' }), /<option value="recent" selected="">Last active first/)
    await render({ tab: 'members', order: 'id; drop' })
    assert.deepEqual(calls.filter(([name]) => name === 'admin_member_directory'), [['admin_member_directory', 0, 'recent'], ['admin_member_directory', 0, 'joined']], 'the order is the database’s; an unknown one is the usual one')
    calls.length = 0
    const invitationsTab = await render({ tab: 'invitations' })
    assert.match(invitationsTab, /Invite member/)
    assert.doesNotMatch(invitationsTab, /Invite a member/, 'Overview owns the shortcut; the tab has its own button')
    assert.deepEqual(calls.filter(([name]) => name !== 'admin_appeals'), [], 'only the number on the Appeals tab')
  } finally {
    console.error = quiet
    delete globalThis.routeStatesRpc
    delete globalThis.routeStatesUser
  }
})

test('Music: the Refresh button reports success, partial failure, total failure and a missing Spotify configuration (M-02b)', async (t) => {
  const feed = async () => ({ default: (await import(new URL('components/ReleasesFeed.tsx', root).href)).ReleasesFeed })
  const empty = { releases: [], pagination: { hasNext: false } }
  const refresh = (outcome) => async () => {
    const posts = []
    globalThis.routeStatesToasts = []
    let toasts
    await mount(t, feed, { '/api/releases': (init) => (init?.method === 'POST' ? (posts.push(init.body), outcome()) : json(empty)) }, async (view) => {
      await view.click('Refresh releases')
      assert.deepEqual(posts, ['{}'], 'the button posts an empty body, which is the refresh-everything path')
      assert.ok(view.requests.filter((path) => path === '/api/releases').length >= 3, 'the catalog is reloaded after the refresh')
      toasts = globalThis.routeStatesToasts
    })
    return toasts
  }
  const results = (...statuses) => json({ totalArtists: statuses.length, totalNewReleases: 0, results: statuses.map((status) => ({ artist: 'x', status })) })

  const ok = await refresh(() => results('success', 'no_new_releases'))()
  assert.deepEqual(ok.map((toast) => [toast.title, toast.type]), [['Refresh complete', 'success']])
  const partial = await refresh(() => results('success', 'error', 'success'))()
  assert.deepEqual(partial.map((toast) => [toast.title, toast.type]), [['Refresh partly complete', 'info']])
  assert.match(partial[0].description, /1 of 3 artists could not be checked/)
  const all = await refresh(() => results('error', 'error'))()
  assert.deepEqual(all.map((toast) => [toast.title, toast.type]), [['Refresh failed', 'error']])
  const unconfigured = await refresh(() => json({ error: 'Spotify is not configured' }, 503))()
  assert.deepEqual(unconfigured.map((toast) => [toast.title, toast.description]), [['Refresh failed', 'Spotify is not configured']])
  const broken = await refresh(() => json({ error: 'Internal server error' }, 500))()
  assert.deepEqual(broken.map((toast) => [toast.title, toast.type]), [['Refresh failed', 'error']])
  const noArtists = await refresh(() => json({ message: 'No artists found' }))()
  assert.deepEqual(noArtists.map((toast) => toast.title), ['Refresh complete'], 'no artists to check is not a failure')
  delete globalThis.routeStatesToasts
})

test('the Skip to content link is the first stop in the app shell and every shell page has the target it points to (B-08)', async (t) => {
  const shell = async () => {
    const { AppNavigation } = await import(new URL('components/AppNavigation.tsx', root).href)
    return { default: () => createElement(AppNavigation, null, createElement('main', { id: 'main-content', tabIndex: -1 }, 'Page content')) }
  }
  await mount(t, shell, {}, async (view) => {
    const first = view.container.querySelector('a, button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
    assert.equal(first?.textContent, 'Skip to content', 'the first focusable element is the skip link')
    assert.equal(first.getAttribute('href'), '#main-content')
    assert.ok(view.container.querySelector('#main-content'), 'the target exists')
    assert.match(first.className, /\bsr-only\b/, 'hidden until focused')
    assert.match(first.className, /focus:not-sr-only/, 'shown when focused')
    assert.doesNotMatch(first.className, /outline-(none|hidden)/, 'draws the shared focus ring (D-01)')
    assert.ok(view.container.querySelector('nav[aria-label="Primary"]'), 'the navigation still follows it')
  })
  // Each page rendered inside the shell names its own <main>, so each must carry the anchor target.
  for (const file of [
    'components/home/HomeDashboard.tsx', 'app/music/page.tsx', 'app/shows/ShowsPage.tsx', 'components/ProfileShell.tsx',
    'components/ProfileLoadError.tsx', 'components/ShowDetail.tsx', 'components/SeriesDetail.tsx', 'components/EntityPage.tsx',
    'components/MemberProfileView.tsx', 'app/not-found.tsx',
  ]) {
    const source = readFileSync(new URL(file, root), 'utf8')
    assert.equal(source.match(/<main\b/g)?.length, 1, `${file} has one main landmark`)
    assert.match(source, /<main\b[^>]*id="main-content"[^>]*tabIndex=\{-1\}/, `${file} main is the skip-link target`)
  }
  assert.match(readFileSync(new URL('components/settings/SettingsWorkspace.tsx', root), 'utf8'), /<ProfileShell/, 'administration inherits the same main landmark and skip target')
  for (const file of ['components/ShowDetail.tsx', 'components/SeriesDetail.tsx', 'components/EntityPage.tsx', 'components/MemberProfileView.tsx']) {
    assert.match(readFileSync(new URL(file, root), 'utf8'), /<DetailBackLink/, `${file} uses the shared detail return control`)
  }
})
