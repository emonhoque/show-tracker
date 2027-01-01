// Recap 2.0 rendering: Personal and Community views, tabs, rankings, badges, the month chart, all-time, empty states and stale-response handling.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { root, profile, json, pending, mount, failure, page, alertText, selectTab, selectedTab } from '../helpers/ui/route-harness.mjs'

// A fixed day late in a year: on the real one these checks would fail around New Year and while the year's shows are still to come.
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T17:00:00Z') })

// ---- Recap (Phase 8 and its refinement) -----------------------------------------------------------------------------

const recapIds = {
  me: profile.id,
  other: '20000000-0000-4000-8000-0000000000b2',
  show: '10000000-0000-4000-8000-000000000001',
  artist: '40000000-0000-4000-8000-000000000001',
  venue: '50000000-0000-4000-8000-000000000001',
}

const recapMembers = new Map([[recapIds.me, { display_name: 'Fixture Member', username: 'fixture' }], [recapIds.other, { display_name: 'Other Member', username: null }]])

const recapSpending = (year) => ({
  year, total_spend: 123.45, total_shows_with_costs: 1, total_attended_shows: 1, attended_shows_with_costs: 1, attended_spend: 123.45,
  average_per_show: 123.45, spend_by_category: [{ category: 'merch', label: 'Merch', emoji: '', total: 123.45 }],
  most_expensive_show: { show_id: recapIds.show, title: 'Fixture Night', total: 123.45 }, cheapest_show: null, cost_per_artist: null,
})

/** The member's own awards as /api/badges returns them (MAINT-12): stored rows through the shared presentation. */
const recapAwardsFor = async (rows, secrets = []) => {
  const { toAwards } = await import(new URL('lib/achievements/present.ts', root).href)
  return toAwards(rows, new Map(secrets))
}

const achievedIn = (badge_key, year, scope_year = null) =>
  ({ badge_key, scope_year, unlocked_at: `${year}-03-01T12:00:00Z`, metadata: { v: 1, achievedOn: `${year}-02-28`, evidence: {}, rule: 1, origin: 'badges' } })

const secretFixture = ['secret_fixture', { kind: 'artist', name: 'Secret Fixture', description: 'Saw the fixture artist.', imageUrl: null, scope: 'year' }]

const recapTools = async () => ({
  buildRecap: (await import(new URL('lib/recap-stats.ts', root).href)).buildRecap,
  year: (await import(new URL('lib/show-calendar.ts', root).href)).showYear(new Date()),
})

const count = (view, path) => view.requests.filter((request) => request === path).length

test("Recap 2.0: Personal by default with identity links, unlinked names, concealed spending, the year's own badges and the story; Community apart", async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other, show, artist, venue } = recapIds
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`),
    shows: [
      { id: show, title: 'Fixture Night', date_time: `${year}-02-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston', venue_id: venue, show_artists: [],
        rsvps: [{ user_id: me, name: null, status: 'going' }, { user_id: other, name: null, status: 'going' }, { user_id: null, name: 'Legacy Lee', status: 'going' }] },
    ],
    lineup: [
      { show_id: show, slot: 0, billed_name: 'Linked Artist', billing: 'Headliner', artist_id: artist },
      { show_id: show, slot: 1, billed_name: 'Loose Name', billing: 'Support', artist_id: null },
    ],
    artists: new Map([[artist, { id: artist, artist_name: 'Linked Artist', disambiguation: null, image_url: 'https://i.scdn.co/image/fixture-artwork' }]]),
    venues: new Map([[venue, { id: venue, name: 'Fixture Hall', city: 'Boston', image_url: null }]]),
    members: recapMembers,
  })
  const badges = {
    awards: await recapAwardsFor([
      achievedIn('first_show', year),
      achievedIn('shows_5', year),
      achievedIn('shows_10', year),
      achievedIn('merch_big_spender', year),
      achievedIn('yearly_warrior', year - 1, year - 1),
      { badge_key: 'then_and_now', scope_year: null, unlocked_at: `${year}-01-05T12:00:00Z` },
      achievedIn('secret_fixture', year, year),
    ], [secretFixture]),
  }
  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json(badges),
  }, async (view) => {
    const href = (path) => view.container.querySelector(`a[href="${path}"]`)
    assert.equal(selectedTab(view), 'Personal', 'Personal is the default view')
    assert.ok(href(`/artists/${artist}`) && href(`/venues/${venue}`) && href(`/shows/${show}`))
    assert.match(view.text(), /Loose Name/, 'the unresolved artist is listed by billed name')
    assert.doesNotMatch(view.text(), /not linked|unlinked names|with artist pages|other billed names/i)
    assert.ok(![...view.container.querySelectorAll('a')].some((a) => a.textContent.includes('Loose Name')))
    assert.ok(!href('/member/fixture'), 'the community leaderboard is not part of the Personal view')
    assert.doesNotMatch(view.text(), /\$123\.45/, 'amounts are concealed by default')
    assert.ok(view.has('[aria-label="Hidden amount"]'))
    await view.click('Reveal spending')
    assert.match(view.text(), /\$123\.45/)
    const drawer = view.container.querySelector('[aria-labelledby="recap-badges"]')
    const medals = () => [...drawer.querySelectorAll('.cab-well')]
    assert.deepEqual(medals().map((well) => well.getAttribute('aria-label')).sort(), ['Double Digits', 'Secret Fixture'],
      'only badges achieved in the selected year: no retired spend badge, no other year, and no historical award placed by its recorded date')
    await view.click('Secret Fixture')
    assert.match(drawer.querySelector('.recap-drawer-text').textContent, /Secret Fixture\s*secret\s*Saw the fixture artist\. Achieved Feb 28/)
    assert.equal(medals().find((well) => well.getAttribute('aria-pressed') === 'true').getAttribute('aria-label'), 'Secret Fixture')
    assert.ok(href(`/profile/badges?year=${year}`), 'the way to the same drawer on Badges')
    assert.ok(view.requests.includes('/api/badges') && !view.requests.some((path) => /badges\/(revealed|acknowledge)/.test(path)), 'the collection is read, never acknowledged')

    await selectTab(view, 'Community')
    assert.equal(selectedTab(view), 'Community')
    assert.ok(href('/member/fixture'), 'own leaderboard entry links by username')
    assert.ok(href(`/member/id/${other}`), 'a member without a username links by the stable UUID route')
    assert.ok(![...view.container.querySelectorAll('a')].some((a) => a.textContent.includes('Legacy Lee')), 'imported history is never linked')
    assert.match(view.text(), /Legacy Lee\s*imported history/)
    assert.doesNotMatch(view.text(), /\$|123\.45|Big Spender|Secret Fixture|Debut/, 'no amount and no badge in the community view, even with spending revealed')

    await selectTab(view, 'Personal')
    // Artwork that fails to load (removed upstream) falls back to the icon, never a broken image.
    const art = () => [...view.container.querySelectorAll('img')].filter((img) => img.getAttribute('src') === 'https://i.scdn.co/image/fixture-artwork' && !img.closest('[role="dialog"]'))
    assert.ok(art().length >= 2, 'the identity artwork is shown in the hero and the artist list')
    const { act } = await import('react')
    await act(async () => { for (const img of art()) img.dispatchEvent(new window.Event('error')) })
    await view.settle()
    assert.equal(art().length, 0, 'every failed image is replaced')
    assert.ok(view.has('.recap-hero-art-missing'), 'the hero keeps a placeholder tile')
    await view.click('Play your story')
    const dialog = view.container.ownerDocument.querySelector('[role="dialog"]')
    assert.ok(dialog, 'the story opens')
    assert.doesNotMatch(dialog.textContent, /Big Spender|\$/, 'no spend badge or amount in the story')

    // DR-462: three tiers of one track and a secret are two badges, on the page and in the story.
    assert.match(view.container.querySelector('[aria-labelledby="recap-badges"]').textContent, /2 medals/)
    const next = () => [...dialog.querySelectorAll('button')].find((button) => /^Next/.test(button.textContent.trim() || button.getAttribute('aria-label') || ''))
    for (let i = 0; i < 20 && next() && !/Badges earned/.test(dialog.textContent); i++) {
      await act(async () => { next().dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.match(dialog.textContent, /Badges earned\s*2 badges this year/)
  })
})

test('Recap merchandise (FT-0198): the counts stand among the records, with spending or on their own', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other } = recapIds
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: [{ id: recapIds.show, title: 'Night', date_time: `${year}-03-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [],
      rsvps: [{ user_id: me, name: null, status: 'going' }, { user_id: other, name: null, status: 'going' }] }],
  })
  const merch = { items: 7, signed: 2, limited: 1 }
  const noSpending = { ...recapSpending(year), total_spend: 0, total_shows_with_costs: 0, festival_spend: 0, attended_spend: 0, spend_by_category: [], most_expensive_show: null }
  for (const [label, summary, spent] of [
    ['with spending', { ...recapSpending(year), merch }, true],
    ['merchandise only', { ...noSpending, merch }, false],
  ]) {
    await t.test(label, async (sub) => {
      await mount(sub, page('app/profile/recap/RecapPage.tsx'), {
        '/api/recap': () => json({ ...recap, availableYears: [year] }), '/api/costs/summary': () => json(summary), '/api/badges': () => json({ awards: [] }),
      }, async (view) => {
        const records = view.container.querySelector('[aria-labelledby="recap-spending"]')
        const merchandise = /Merch you brought home\s*7 items\s*2 signed and 1 limited/
        assert.match(records.textContent, merchandise, 'the merchandise count stays visible while the spending amounts are concealed (Q-06)')
        assert.equal(records.querySelectorAll('.recap-entry-bar > span').length, 0, 'no bar while the amounts are hidden')
        assert.equal(!!records.querySelector('[aria-label="Reveal spending"]'), spent, 'nothing to reveal without an amount')
        if (spent) {
          await view.click('Reveal spending')
          assert.match(records.textContent, merchandise)
          assert.match(records.textContent, /By category\s*Merch\s*\$123\.45/)
          assert.equal(records.querySelectorAll('.recap-entry-bar > span').length, 1)
        }
        await selectTab(view, 'Community')
        assert.doesNotMatch(view.text(), /7 items|signed|limited/, 'never in the Community view')
      })
    })
  }
  await t.test('no spending and no merchandise: one line', async (sub) => {
    await mount(sub, page('app/profile/recap/RecapPage.tsx'), {
      '/api/recap': () => json({ ...recap, availableYears: [year] }), '/api/costs/summary': () => json({ ...noSpending, merch: null }), '/api/badges': () => json({ awards: [] }),
    }, async (view) => {
      assert.match(view.text(), /No expenses or merch recorded for \d{4}\./)
      assert.doesNotMatch(view.text(), /Merch you brought home|By category/)
      assert.ok(!view.has('[aria-label="Reveal spending"]'))
    })
  })
})

test('Recap year over year (FT-0197): a muted line under shows, artists, venues and per month when the earlier year has figures, otherwise nothing', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other } = recapIds
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: [{ id: recapIds.show, title: 'Night', date_time: `${year}-03-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [],
      rsvps: [{ user_id: me, name: null, status: 'going' }, { user_id: other, name: null, status: 'going' }] }],
  })
  const mountWith = (sub, comparison, assertions) => mount(sub, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': () => json({ ...recap, availableYears: [year], comparison }), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json({ awards: [] }),
  }, assertions)
  await t.test('with an earlier year', (sub) => mountWith(sub, { year: year - 1, partial: false, shows: 3, artists: 0, venues: 1, perMonth: 0.25 }, async (view) => {
    const hero = view.container.querySelector('.recap-hero').textContent
    assert.ok(hero.includes(`\u22122 vs ${year - 1}`), 'shows: 1 against 3')
    assert.ok(hero.includes(`same as ${year - 1}`), 'venues: 1 against 1')
    assert.ok(hero.includes(`same as ${year - 1}`), 'artists: 0 against 0 reads as the same, not as a change')
    assert.doesNotMatch(hero, /so far vs|[\u2191\u2193]/, 'no arrows')
  }))
  await t.test('with none, nothing is shown', (sub) => mountWith(sub, null, async (view) => {
    assert.doesNotMatch(view.container.querySelector('.recap-hero').textContent, / vs |same as /)
  }))
})

test('Recap tabs: switching views keeps the year and fetches nothing; changing the year keeps the view', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other } = recapIds
  const yearRecap = (y, shows) => buildRecap({
    year: y, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: Array.from({ length: shows }, (_, i) => ({
      id: `10000000-0000-4000-8000-${String(y * 100 + i).padStart(12, '0')}`, title: `Night ${i}`, date_time: `${y}-03-${String(i + 1).padStart(2, '0')}T01:00:00Z`,
      venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }, { user_id: other, name: null, status: 'going' }],
    })),
  })
  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': (_init, url) => json({
      ...yearRecap(Number(url.searchParams.get('year')), Number(url.searchParams.get('year')) === year ? 3 : 2),
      availableYears: [year, year - 1],
    }),
    '/api/costs/summary': () => json(recapSpending(year)),
    '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    const before = ['/api/recap', '/api/costs/summary', '/api/badges'].map((path) => count(view, path))
    assert.deepEqual(before, [1, 1, 1])
    await selectTab(view, 'Community')
    await selectTab(view, 'Personal')
    await selectTab(view, 'Community')
    assert.deepEqual(['/api/recap', '/api/costs/summary', '/api/badges'].map((path) => count(view, path)), before, 'switching views fetches nothing')
    assert.match(view.text(), /6 attendances across 3 shows/)

    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    assert.deepEqual([...periodSelect().options].map((option) => option.value), ['all', String(year), String(year - 1)])
    const { act } = await import('react')
    await act(async () => {
      periodSelect().value = String(year - 1)
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.equal(selectedTab(view), 'Community', 'the view survives a year change')
    assert.deepEqual(Object.fromEntries(new URLSearchParams(window.location.search)), { year: String(year - 1), tab: 'community' })
    assert.equal(count(view, '/api/recap'), 2, 'one fetch for the new year')
    assert.equal(count(view, '/api/badges'), 1, 'badges are fetched once for every year')
    assert.match(view.text(), /4 attendances across 2 shows/)
    await selectTab(view, 'Personal')
    assert.equal(periodSelect().value, String(year - 1), 'the year is shared by both views')
    // A reload or a shared link opens the same (DR-472): the address names what is not the page's default.
    assert.equal(window.location.search, `?year=${year - 1}`)
    assert.match(view.text(), new RegExp(`January 1 to December 31, ${year - 1}`), 'a finished year is shown complete')
    assert.equal(count(view, '/api/recap'), 2)
  })
})

test('Recap rankings and badges: equal counts stand together, those seen once are one list, and lists and badges expand and collapse', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, artist } = recapIds
  const sid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const shows = Array.from({ length: 30 }, (_, i) => ({
    id: sid(i + 1), title: `Night ${i + 1}`, date_time: `${year}-${String((i % 11) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}T01:00:00Z`,
    venue: `Room ${String(i % 9).padStart(2, '0')}`, city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }],
  }))
  // Nova headlines three shows; Ash and Beck support two each (tied); 27 one-off local acts, unlinked.
  const lineup = [1, 2, 3].map((n) => ({ show_id: sid(n), slot: 0, billed_name: 'Nova', billing: 'Headliner', artist_id: artist }))
  lineup.push(...[[1, 'Ash'], [2, 'Ash'], [2, 'Beck'], [3, 'Beck']].map(([n, name]) => ({ show_id: sid(n), slot: name === 'Ash' ? 1 : 2, billed_name: name, billing: 'Support', artist_id: null })))
  for (let n = 4; n <= 30; n++) lineup.push({ show_id: sid(n), slot: 0, billed_name: `Local ${String(n).padStart(2, '0')}`, billing: 'Local', artist_id: null })
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), shows, lineup, members: recapMembers, venues: new Map(),
    artists: new Map([[artist, { id: artist, artist_name: 'Nova', disambiguation: null, image_url: null }]]),
  })
  const { DEFINITIONS } = await import(new URL('lib/achievements/catalogue.ts', root).href)
  const standalone = Object.values(DEFINITIONS).filter((d) => d.status === 'active' && !d.tier).slice(0, 15)
  assert.equal(standalone.length, 15)
  const awards = await recapAwardsFor([
    ...standalone.map((d) => achievedIn(d.key, year, d.scope === 'year' ? year : null)),
    achievedIn('secret_fixture', year, year),
  ], [secretFixture])
  const badges = { awards }
  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json(badges),
  }, async (view) => {
    const panel = () => view.container.querySelector('[aria-labelledby="recap-artists"]')
    const groups = (scope = panel()) => [...scope.querySelectorAll('.recap-group')].map((group) => [
      group.querySelector('.recap-group-count').textContent.trim(), [...group.querySelectorAll('.recap-group-name')].map((name) => name.textContent.trim())])
    const once = () => [...panel().querySelectorAll('.recap-once li')]
    const clickIn = async (scope, label) => {
      const button = [...scope.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
      assert.ok(button, `no "${label}" in: ${scope.textContent.slice(0, 200)}`)
      const { act } = await import('react')
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.match(panel().textContent, /30 artists/)
    assert.deepEqual(groups(), [['3 shows', ['Nova']], ['2 shows each', ['Beck', 'Ash']]], 'a tie is one figure over both, the most recent first')
    assert.doesNotMatch(panel().textContent, /=\d|\d=|Tied \d|share a rank/, 'a member\'s own list has no ranks')
    assert.ok(panel().querySelector('.recap-group a[href^="/artists/"]'), 'a linked artist links to its page')
    assert.match(panel().textContent, /Once 27/)
    assert.equal(once().length, 27, 'nobody is left out: the list is complete')
    assert.ok(!once()[0].querySelector('a') && !/not linked/.test(once()[0].textContent), 'an unresolved artist is plain text without an identity disclosure')

    await selectTab(view, 'Support', panel())
    assert.equal(selectedTab(view, panel()), 'Support')
    assert.deepEqual(groups(), [['2 shows each', ['Beck', 'Ash']]])
    await selectTab(view, 'Local', panel())
    assert.deepEqual(groups(), [])
    assert.match(panel().textContent, /27 artists[\s\S]*Once each 27/)
    assert.equal(once().length, 27)
    await selectTab(view, 'Headliners', panel())
    assert.deepEqual(groups(), [['3 shows', ['Nova']]])
    assert.equal(selectedTab(view), 'Personal', 'the billing views do not change the Recap view')

    const venues = view.container.querySelector('[aria-labelledby="recap-venues"]')
    assert.deepEqual(groups(venues).map(([figure, names]) => [figure, names.length]), [['4 visits each', 3], ['3 visits each', 6]])
    assert.equal(venues.querySelectorAll('.recap-group-posters > span').length, 30, 'one poster for each visit')

    const gallery = view.container.querySelector('[aria-labelledby="recap-badges"]')
    const medals = () => gallery.querySelectorAll('.cab-well').length
    assert.match(gallery.textContent, /16 medals/, 'the count includes the secret badge')
    assert.equal(medals(), 12)
    const toggle = () => [...gallery.querySelectorAll('button')].find((b) => b.hasAttribute('aria-expanded'))
    assert.equal(toggle().textContent.trim(), 'Show all 16')
    assert.equal(toggle().getAttribute('aria-expanded'), 'false')
    await clickIn(gallery, 'Show all 16')
    assert.equal(medals(), 16)
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    assert.ok(gallery.querySelector(`a[href="/profile/badges?year=${year}"]`), 'the full Badges page stays one link away')
    const described = awards.filter((award) => gallery.textContent.includes(award.description))
    assert.equal(described.length, 1, 'only the chosen medal is described')
    await clickIn(gallery, 'Show fewer')
    assert.equal(medals(), 12)
  })
})

test('Recap months: one poster is one show, and in a year so far the months not yet reached are distinct from months with no shows', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me } = recapIds
  const night = (n, date) => ({ id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Night ${n}`, date_time: date,
    venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }] })
  // June 15 of the year: January to June are covered; July to December are not reached yet.
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-06-15T16:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: [night(1, `${year}-02-03T01:00:00Z`), night(2, `${year}-02-10T01:00:00Z`), night(3, `${year}-04-10T01:00:00Z`)],
  })
  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    const chart = view.container.querySelector('.recap-poster-chart')
    const months = [...chart.querySelectorAll('.recap-stacks > li')]
    assert.deepEqual(months.map((month) => month.dataset.state),
      ['zero', 'peak', 'zero', 'value', 'zero', 'zero', 'future', 'future', 'future', 'future', 'future', 'future'])
    assert.deepEqual(months.map((month) => month.querySelectorAll('.recap-stack-poster').length), [0, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], 'as many posters as shows')
    assert.deepEqual(months.slice(0, 7).map((month) => month.querySelector('.recap-stack-count').textContent), ['0', '2', '0', '1', '0', '0', ''], 'no zero for a month not yet reached')
    assert.match(months[0].textContent, /January: no shows/)
    assert.match(months[6].textContent, /July: not reached yet/)
    assert.match(chart.textContent, /Not yet reached/)
    assert.match(chart.textContent, /One poster is one show\. February was your busiest, with 2\./)
    assert.match(months[1].querySelector('button').getAttribute('aria-label'), /^February: 2 shows\. Show them$/)
    // The busiest month is open; another one, and the same one again.
    const listed = () => [...chart.querySelectorAll('.recap-month-shows li')].map((show) => show.querySelector('a').textContent)
    const { act } = await import('react')
    const press = async (month) => { await act(async () => month.querySelector('button').click()); await view.settle() }
    assert.deepEqual(listed(), ['Night 1', 'Night 2'])
    await press(months[3])
    assert.deepEqual(listed(), ['Night 3'])
    assert.equal(months[3].querySelector('button').getAttribute('aria-expanded'), 'true')
    await press(months[3])
    assert.deepEqual(listed(), [])
    assert.match(view.text(), /So far/)
    assert.match(view.text(), /over 6 months/, 'the per-month figure divides by the months covered')
  })
})

test('Recap empty states: a year without shows, and a year the member attended nothing', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other } = recapIds
  const base = { viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers }
  const routes = (recap) => ({
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json({ awards: [] }),
  })
  await mount(t, page('app/profile/recap/RecapPage.tsx'), routes(buildRecap({ ...base, year, shows: [] })), async (view) => {
    assert.match(view.text(), new RegExp(`No shows in ${year}`))
    assert.ok(!view.container.querySelector('[aria-labelledby="recap-badges"]'), 'no empty panel for badges')
    assert.ok(!view.container.querySelector('.recap-poster-chart, .recap-group'), 'no empty chart or rankings')
    assert.ok(!view.text().includes('Play your story'))
    await selectTab(view, 'Community')
    assert.match(view.text(), /The group has no shows to recap/)
  })
  const othersOnly = buildRecap({ ...base, year, shows: [{ id: recapIds.show, title: 'Their Night', date_time: `${year}-02-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston',
    venue_id: null, show_artists: [], rsvps: [{ user_id: other, name: null, status: 'going' }] }] })
  await mount(t, page('app/profile/recap/RecapPage.tsx'), routes(othersOnly), async (view) => {
    assert.match(view.text(), new RegExp(`No shows for you in ${year}(?: yet)?\\. The group went to 1`))
    assert.ok(!view.container.querySelector('.recap-poster-chart, .recap-group'), 'no empty chart or rankings')
    await view.click('See the group’s year')
    assert.equal(selectedTab(view), 'Community')
    assert.match(view.text(), /Other Member/, 'the community year is still shown')
  })
})

test('Recap: skeletons while loading and an error with a retry that asks again (D-08)', async (t) => {
  await mount(t, page('app/profile/recap/RecapPage.tsx'), { '/api/recap': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
  })
  await mount(t, page('app/profile/recap/RecapPage.tsx'), { '/api/recap': failure }, async (view) => {
    assert.match(alertText(view), /Your recap could not be loaded/)
    assert.doesNotMatch(view.text(), /No data available/, 'a failed load is not shown as an empty year')
    const before = view.requests.filter((path) => path === '/api/recap').length
    await view.click('Try again')
    assert.equal(view.requests.filter((path) => path === '/api/recap').length, before + 1)
    assert.ok(view.has('[role="alert"]'), 'still failing, still an error')
  })
})

test('Recap B-82: rapid period switches ignore stale responses and aborted fetches', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { buildLifetimeRecap } = await import(new URL('lib/recap-stats.ts', root).href)
  const { me } = recapIds
  const now = new Date(`${year}-12-31T00:00:00Z`)
  const makeShows = (y, countShows) => Array.from({ length: countShows }, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(y * 100 + i).padStart(12, '0')}`,
    title: `Show ${y}-${i}`, date_time: `${y}-05-${String(i + 1).padStart(2, '0')}T23:00:00Z`,
    venue: `Hall ${y}`, city: 'Boston', venue_id: null, show_artists: [],
    rsvps: [{ user_id: me, name: null, status: 'going' }],
  }))
  const makeYear = (y, countShows) => ({
    ...buildRecap({
      year: y, viewerId: me, now, lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
      shows: makeShows(y, countShows),
    }),
    availableYears: [year, year - 1],
  })
  const allRecap = {
    ...buildLifetimeRecap({
      viewerId: me, now, lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
      shows: makeShows(year - 1, 1),
    }),
    availableYears: [year, year - 1],
  }
  const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }
  const staleRecap2026 = deferred()
  const staleSummary2026 = deferred()
  const staleRecapPrev = deferred()
  let fail2026Fast = false

  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': (init, url) => {
      const p = url.searchParams.get('year')
      if (p === String(year)) {
        if (!fail2026Fast) {
          init?.signal?.addEventListener?.('abort', () => staleRecap2026.reject(new DOMException('Aborted', 'AbortError')))
          return staleRecap2026.promise
        }
        return json(makeYear(year, 2))
      }
      if (p === 'all') return json(allRecap)
      return staleRecapPrev.promise
    },
    '/api/costs/summary': (_init, url) => {
      const p = url.searchParams.get('year')
      if (p === String(year) && !fail2026Fast) return staleSummary2026.promise
      if (p === 'all') return json({ ...recapSpending(year), year: 'all', total_spend: 11.11, attended_spend: 11.11, average_per_show: 11.11 })
      return json({ ...recapSpending(year - 1), total_spend: 22.22, attended_spend: 22.22, average_per_show: 22.22 })
    },
    '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    const { act } = await import('react')
    await act(async () => {
      periodSelect().value = 'all'
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.match(view.text(), /Your concert journey/)
    await view.click('Reveal spending')
    assert.match(view.text(), /\$11\.11/)

    await act(async () => {
      staleRecap2026.resolve(json(makeYear(year, 9)))
      staleSummary2026.resolve(json({ ...recapSpending(year), total_spend: 999.99, attended_spend: 999.99 }))
    })
    await view.settle()
    assert.equal(view.has('[role="alert"]'), false)
    assert.match(view.text(), /Your concert journey/)
    assert.doesNotMatch(view.text(), new RegExp(`Show ${year}-`))
    assert.match(view.text(), /\$11\.11/)
    assert.doesNotMatch(view.text(), /\$999\.99/)

    // Now switch to slow (year - 1) then fast (year), then resolve stale (year - 1)
    fail2026Fast = true
    await act(async () => {
      periodSelect().value = String(year - 1)
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await act(async () => {
      periodSelect().value = String(year)
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.match(view.text(), new RegExp(`Show ${year}-`))
    await act(async () => {
      staleRecapPrev.resolve(json(makeYear(year - 1, 5)))
    })
    await view.settle()
    assert.equal(view.has('[role="alert"]'), false)
    assert.match(view.text(), new RegExp(`Show ${year}-`))
    assert.doesNotMatch(view.text(), new RegExp(`Show ${year - 1}-`))
  })
})

test('Recap story: it is played in the colours of the selected period, and choosing another period changes them (RP-1)', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { buildLifetimeRecap } = await import(new URL('lib/recap-stats.ts', root).href)
  const { recapColorsFor } = await import(new URL('lib/artwork/recap/colors.ts', root).href)
  const { defaultThemeId } = await import(new URL('lib/theme-registry.ts', root).href)
  const now = new Date(`${year}-12-31T00:00:00Z`)
  const availableYears = [year, year - 1, year - 2]
  const shows = availableYears.map((y, i) => ({
    id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, title: `Night ${y}`, date_time: `${y}-05-15T23:00:00Z`,
    venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: recapIds.me, name: null, status: 'going' }],
  }))
  const shared = { viewerId: recapIds.me, now, shows, lineup: [], artists: new Map(), venues: new Map(), members: recapMembers }
  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': (_init, url) => {
      const period = url.searchParams.get('year')
      return json({ ...(period === 'all' ? buildLifetimeRecap(shared) : buildRecap({ ...shared, year: Number(period) })), availableYears })
    },
    '/api/costs/summary': (_init, url) => json(recapSpending(url.searchParams.get('year'))),
    '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    const { act } = await import('react')
    const dialog = () => view.container.ownerDocument.querySelector('.story-frame')
    const seen = []
    for (const period of [year, year - 1, 'all', year - 2, year]) {
      const select = view.container.querySelector('select[aria-label="Recap period"]')
      if (select.value !== String(period)) {
        await act(async () => { select.value = String(period); select.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
        await view.settle()
      }
      await view.click('Play your story')
      const { wall, lineup } = recapColorsFor(period, defaultThemeId)
      const color = (name) => dialog().style.getPropertyValue(`--story-${name}`)
      assert.match(dialog().textContent, period === 'all' ? /all-time/i : new RegExp(`Your ${period}`), 'the story of the selected period')
      assert.deepEqual([color('ink'), color('hue')], [wall.ground, wall.accent], `${period}: the ground and accent of its artwork`)
      if (period !== 'all') assert.deepEqual([color('light'), color('accent')].sort(), [lineup.ground, lineup.alt].sort(), `${period}: the colours of its Lineup poster`)
      seen.push(color('light'))
      await act(async () => { dialog().querySelector('[aria-label="Close story"]').click() })
      await view.settle()
      assert.equal(dialog(), null)
    }
    assert.equal(seen[0], seen[4], 'back to the first year, back to its colours')
    assert.equal(new Set(seen).size, 4, 'every other period has its own')
  })
})

test('Recap: All-time Personal, Community, chart navigation, and empty personal history', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { buildLifetimeRecap } = await import(new URL('lib/recap-stats.ts', root).href)
  const { me, other, artist, venue } = recapIds
  const now = new Date(`${year}-12-15T18:00:00Z`)
  const mkShow = (n, y, m, attendees) => ({
    id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title: `Night ${n}`, date_time: `${y}-${String(m).padStart(2, '0')}-15T23:00:00Z`,
    venue: 'Fixture Hall', city: 'Boston', venue_id: venue, show_artists: [],
    rsvps: attendees.map((user_id) => ({ user_id, name: null, status: 'going' })),
  })
  const shows = [
    mkShow(1, year - 2, 4, [me, other]),
    mkShow(2, year - 2, 5, [me]),
    mkShow(3, year - 1, 6, [other]),
    mkShow(4, year, 2, [me]),
    mkShow(5, year, 3, [me]),
    mkShow(6, year, 4, [me]),
  ]
  const lineup = shows.map((s) => ({ show_id: s.id, slot: 0, billed_name: 'Linked Artist', billing: 'Headliner', artist_id: artist }))
  const artists = new Map([[artist, { id: artist, artist_name: 'Linked Artist', disambiguation: null, image_url: null }]])
  const venues = new Map([[venue, { id: venue, name: 'Fixture Hall', city: 'Boston', image_url: null }]])
  const availableYears = [year, year - 1, year - 2]
  const life = { ...buildLifetimeRecap({ viewerId: me, now, shows, lineup, artists, venues, members: recapMembers }), availableYears }
  const annual = (y) => ({ ...buildRecap({ year: y, viewerId: me, now, shows, lineup, artists, venues, members: recapMembers }), availableYears })
  const badges = { awards: await recapAwardsFor([achievedIn('yearly_warrior', year - 2, year - 2), achievedIn('yearly_warrior', year, year)]) }
  const spendingAll = { ...recapSpending(year), year: 'all', total_spend: 250, attended_spend: 150, cost_per_artist: 75 }

  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': (_init, url) => json(url.searchParams.get('year') === 'all' ? life : annual(Number(url.searchParams.get('year')))),
    '/api/costs/summary': (_init, url) => json(url.searchParams.get('year') === 'all' ? spendingAll : recapSpending(Number(url.searchParams.get('year')))),
    '/api/badges': () => json(badges),
  }, async (view) => {
    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    const switchTo = async (value) => {
      const { act } = await import('react')
      await act(async () => {
        periodSelect().value = value
        periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
      })
      await view.settle()
    }
    await switchTo('all')
    assert.match(view.text(), /Your concert journey/)
    assert.match(view.text(), /So far/)
    assert.match(view.text(), new RegExp(`5 shows in 2 years\\. Your busiest year was ${year}, with 3\\.`))
    assert.match(view.text(), /Longest monthly streak/)
    assert.match(view.text(), /Year by year/)
    assert.match(view.text(), /Milestone shows/)
    assert.match(view.text(), new RegExp(`Your badges[\\s\\S]*Year Warrior[\\s\\S]*Earned in ${year - 2} and ${year}`))
    assert.match(view.text(), /How Recap counts/)
    assert.doesNotMatch(view.text(), /Per month/)
    await view.click('Reveal spending')
    assert.match(view.text(), /Per artist attendance/)
    assert.match(view.text(), /\$75\.00/)

    await selectTab(view, 'Community')
    assert.match(view.text(), /The group, all time so far · since/)
    assert.match(view.text(), /Yearly trend/)
    assert.match(view.text(), /Year grid/)
    assert.match(view.text(), /Busiest year/)
    const gridYearBtn = [...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === String(year - 2))
    assert.ok(gridYearBtn, 'Community Year grid header button exists')
    const { act } = await import('react')
    await act(async () => { gridYearBtn.click() })
    await view.settle()
    assert.equal(periodSelect().value, String(year - 2))

    await selectTab(view, 'Personal')
    await switchTo('all')
    const yearBtn = [...view.container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === `${year - 2}: 2 shows. Open this year`)
    assert.ok(yearBtn, 'Personal Year by year button exists')
    await act(async () => { yearBtn.click() })
    await view.settle()
    assert.equal(periodSelect().value, String(year - 2))
  })

  // Zero-attendance All-time empty state preserves collection and spending, omits hero/story/copy/artwork
  const lifeEmpty = {
    ...buildLifetimeRecap({ viewerId: me, now, shows: [mkShow(9, year - 1, 6, [other])], lineup, artists, venues, members: recapMembers }),
    availableYears: [year, year - 1],
  }
  await mount(t, page('app/profile/recap/RecapPage.tsx'), {
    '/api/recap': (_init, url) => json(url.searchParams.get('year') === 'all' ? lifeEmpty : annual(Number(url.searchParams.get('year')))),
    '/api/costs/summary': () => json({ ...recapSpending(year), year: 'all', total_spend: 40, attended_spend: 0, total_attended_shows: 0, cost_per_artist: null }),
    '/api/badges': () => json(badges),
  }, async (view) => {
    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    const { act } = await import('react')
    await act(async () => {
      periodSelect().value = 'all'
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.match(view.text(), /Your concert history starts with your first show/)
    assert.match(view.text(), /Your badges/)
    assert.match(view.text(), /Your records/)
    assert.doesNotMatch(view.text(), /Play your story|Copy summary/)
  })
})
