// Recap 2.0 rendering: Personal and Community views, tabs, rankings, badges, the month chart, all-time, empty states and stale-response handling.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { root, profile, json, pending, mount, failure, page, alertText, selectTab, selectedTab } from '../helpers/ui/route-harness.mjs'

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
      achievedIn('merch_big_spender', year),
      achievedIn('yearly_warrior', year - 1, year - 1),
      { badge_key: 'then_and_now', scope_year: null, unlocked_at: `${year}-01-05T12:00:00Z` },
      achievedIn('secret_fixture', year, year),
    ], [secretFixture]),
  }
  await mount(t, page('app/profile/recap/page.tsx'), {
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
    assert.match(view.text(), /Debut/)
    assert.doesNotMatch(view.text(), /Big Spender/, 'retired spend badges never appear, even to their owner')
    assert.match(view.text(), /Secret Fixture\s*secret/)
    assert.doesNotMatch(view.text(), /Year Warrior/, 'only badges achieved in the selected year')
    assert.doesNotMatch(view.text(), /Then and Now/, 'a historical lifetime award is never placed in a year by its recorded date')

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
  })
})

test('Recap merchandise (FT-0198): a note under the merch spend with spending, and a compact panel on its own when only merchandise exists', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other } = recapIds
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: [{ id: recapIds.show, title: 'Night', date_time: `${year}-03-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [],
      rsvps: [{ user_id: me, name: null, status: 'going' }, { user_id: other, name: null, status: 'going' }] }],
  })
  const merch = { items: 7, signed: 2, limited: 1 }
  const noSpending = { ...recapSpending(year), total_spend: 0, total_shows_with_costs: 0, festival_spend: 0, attended_spend: 0, spend_by_category: [], most_expensive_show: null }
  for (const [label, summary, expected] of [
    ['with spending', { ...recapSpending(year), merch }, /Merch at shows[\s\S]*7 items · 2 signed · 1 limited/],
    ['merchandise only', { ...noSpending, merch }, /Your merchandise[\s\S]*7 items · 2 signed · 1 limited/],
  ]) {
    await t.test(label, async (sub) => {
      await mount(sub, page('app/profile/recap/page.tsx'), {
        '/api/recap': () => json({ ...recap, availableYears: [year] }), '/api/costs/summary': () => json(summary), '/api/badges': () => json({ awards: [] }),
      }, async (view) => {
        assert.match(view.text(), /7 items · 2 signed · 1 limited/, 'the merchandise count stays visible while the spending amounts are concealed (Q-06)')
        await view.click('Reveal spending')
        assert.match(view.text(), expected)
        await selectTab(view, 'Community')
        assert.doesNotMatch(view.text(), /7 items|signed|limited/, 'never in the Community view')
      })
    })
  }
  await t.test('no spending and no merchandise: the existing empty line', async (sub) => {
    await mount(sub, page('app/profile/recap/page.tsx'), {
      '/api/recap': () => json({ ...recap, availableYears: [year] }), '/api/costs/summary': () => json({ ...noSpending, merch: null }), '/api/badges': () => json({ awards: [] }),
    }, async (view) => {
      assert.match(view.text(), /No expenses recorded on \d{4} shows/)
      assert.doesNotMatch(view.text(), /Your merchandise/)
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
  const mountWith = (sub, comparison, assertions) => mount(sub, page('app/profile/recap/page.tsx'), {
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
  await mount(t, page('app/profile/recap/page.tsx'), {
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
    assert.equal(count(view, '/api/recap'), 2, 'one fetch for the new year')
    assert.equal(count(view, '/api/badges'), 1, 'badges are fetched once for every year')
    assert.match(view.text(), /4 attendances across 2 shows/)
    await selectTab(view, 'Personal')
    assert.equal(periodSelect().value, String(year - 1), 'the year is shared by both views')
    assert.match(view.text(), new RegExp(`January 1 to December 31, ${year - 1}`), 'a finished year is shown complete')
    assert.equal(count(view, '/api/recap'), 2)
  })
})

test('Recap rankings and badges: own lists show counts without ranks, community lists share ranks, lists and badges expand and collapse', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, artist } = recapIds
  const sid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const shows = Array.from({ length: 30 }, (_, i) => ({
    id: sid(i + 1), title: `Night ${i + 1}`, date_time: `${year}-${String((i % 11) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}T01:00:00Z`,
    venue: `Room ${String(i % 9).padStart(2, '0')}`, city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }],
  }))
  // Nova headlines three shows; Ash and Beck support two each (tied 2nd); 27 one-off local acts share 4th, unlinked.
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
  await mount(t, page('app/profile/recap/page.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json(badges),
  }, async (view) => {
    const panel = () => view.container.querySelector('[aria-labelledby="recap-artists"]')
    const rows = () => [...panel().querySelectorAll('.recap-rank-row')]
    const counts = () => rows().map((row) => row.querySelector('.recap-rank-count').textContent)
    const clickIn = async (scope, label) => {
      const button = [...scope.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
      assert.ok(button, `no "${label}" in: ${scope.textContent.slice(0, 200)}`)
      const { act } = await import('react')
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.match(panel().textContent, /30 artists/)
    assert.equal(rows().length, 6, 'every ranking starts with the same short list')
    assert.deepEqual(counts(), ['3 shows', '2 shows', '2 shows', '1 show', '1 show', '1 show'])
    assert.equal(panel().querySelector('.recap-rank-pos'), null, 'a member\'s own list has no rank column')
    assert.doesNotMatch(panel().textContent, /=\d|\d=|Tied \d|share a rank/)
    assert.ok(rows()[0].querySelector('a[href^="/artists/"]'), 'a linked artist links to its page')
    assert.ok(!rows()[3].querySelector('a') && !/not linked/.test(rows()[3].textContent), 'an unresolved artist is plain text without an identity disclosure')
    assert.match(panel().textContent, /6 of 30/)
    await clickIn(panel(), 'Show 20 more')
    assert.equal(rows().length, 26)
    await clickIn(panel(), 'Show all 30')
    assert.equal(rows().length, 30)
    assert.match(panel().textContent, /30 of 30/)
    await clickIn(panel(), 'Show fewer')
    assert.equal(rows().length, 6)

    await selectTab(view, 'Support', panel())
    assert.equal(selectedTab(view, panel()), 'Support')
    assert.deepEqual(rows().map((row) => row.querySelector('.recap-rank-name').textContent.trim()), ['Beck', 'Ash'], 'the most recent first')
    assert.deepEqual(counts(), ['2 shows', '2 shows'])
    await selectTab(view, 'Local', panel())
    assert.equal(rows().length, 6, 'a new view starts collapsed')
    assert.match(panel().textContent, /27 artists/)
    await selectTab(view, 'Headliners', panel())
    assert.deepEqual(counts(), ['3 shows'])
    assert.equal(selectedTab(view), 'Personal', 'the billing views do not change the Recap view')

    const venues = view.container.querySelector('[aria-labelledby="recap-venues"]')
    assert.equal(venues.querySelectorAll('.recap-rank-row').length, 6, 'venues start with the same number of rows')
    assert.match(venues.textContent, /6 of 9/)

    const gallery = view.container.querySelector('[aria-labelledby="recap-badges"]')
    const medals = () => gallery.querySelectorAll('.recap-badge').length
    assert.match(gallery.querySelector('.recap-count-pill').textContent, /^16$/, 'the count includes the secret badge')
    assert.equal(medals(), 12)
    const toggle = () => [...gallery.querySelectorAll('button')].find((b) => b.hasAttribute('aria-expanded'))
    assert.equal(toggle().textContent.trim(), 'Show all 16')
    assert.equal(toggle().getAttribute('aria-expanded'), 'false')
    await clickIn(gallery, 'Show all 16')
    assert.equal(medals(), 16)
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    assert.ok(gallery.querySelector('a[href="/profile/badges"]'), 'the full Badges page stays one link away')
    for (const medal of gallery.querySelectorAll('.recap-badge')) {
      const visible = [...medal.childNodes].filter((node) => !node.classList?.contains('sr-only')).map((node) => node.textContent).join('')
      for (const award of awards) assert.ok(!visible.includes(award.description), 'descriptions are not shown by default')
    }
    await clickIn(gallery, 'Show fewer')
    assert.equal(medals(), 12)
  })
})

test('Recap month chart: in a year so far, months not yet reached are distinct from months with no shows', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me } = recapIds
  const night = (n, date) => ({ id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Night ${n}`, date_time: date,
    venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }] })
  // June 15 of the year: January to June are covered; July to December are not reached yet.
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-06-15T16:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: [night(1, `${year}-02-03T01:00:00Z`), night(2, `${year}-02-10T01:00:00Z`), night(3, `${year}-04-10T01:00:00Z`)],
  })
  await mount(t, page('app/profile/recap/page.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    const months = [...view.container.querySelectorAll('.recap-chart-month')]
    assert.deepEqual(months.map((month) => month.dataset.state),
      ['zero', 'peak', 'zero', 'value', 'zero', 'zero', 'future', 'future', 'future', 'future', 'future', 'future'])
    assert.match(months[0].textContent, /January: 0 shows/)
    assert.match(months[6].textContent, /July: not reached yet/)
    assert.ok(!months[6].querySelector('.recap-chart-bar'), 'no zero bar is drawn for a month not yet reached')
    assert.match(view.container.querySelector('.recap-chart').textContent, /Not yet reached/)
    assert.match(view.container.querySelector('.recap-chart').textContent, /3 shows across 2 active months · busiest February/)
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
  await mount(t, page('app/profile/recap/page.tsx'), routes(buildRecap({ ...base, year, shows: [] })), async (view) => {
    assert.match(view.text(), new RegExp(`No shows in ${year}`))
    assert.ok(view.container.querySelector('[aria-labelledby="recap-badges"]'), 'badges stay available')
    assert.ok(!view.text().includes('Play your story'))
    await selectTab(view, 'Community')
    assert.match(view.text(), /The group has no shows to recap/)
  })
  const othersOnly = buildRecap({ ...base, year, shows: [{ id: recapIds.show, title: 'Their Night', date_time: `${year}-02-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston',
    venue_id: null, show_artists: [], rsvps: [{ user_id: other, name: null, status: 'going' }] }] })
  await mount(t, page('app/profile/recap/page.tsx'), routes(othersOnly), async (view) => {
    assert.match(view.text(), new RegExp(`No attended shows in ${year}`))
    assert.ok(!view.container.querySelector('.recap-chart'), 'no empty chart or rankings')
    await selectTab(view, 'Community')
    assert.match(view.text(), /Other Member/, 'the community year is still shown')
  })
})

test('Recap: skeletons while loading and an error with a retry that asks again (D-08)', async (t) => {
  await mount(t, page('app/profile/recap/page.tsx'), { '/api/recap': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
  })
  await mount(t, page('app/profile/recap/page.tsx'), { '/api/recap': failure }, async (view) => {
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

  await mount(t, page('app/profile/recap/page.tsx'), {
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

  await mount(t, page('app/profile/recap/page.tsx'), {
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
    assert.match(view.text(), /Busiest year/)
    assert.match(view.text(), /Longest monthly streak/)
    assert.match(view.text(), /Year by year/)
    assert.match(view.text(), /Milestone shows/)
    assert.match(view.text(), /Achievement collection/)
    assert.match(view.text(), /Yearly ones list their years/)
    assert.match(view.text(), new RegExp(`Year Warrior.*${year}, ${year - 2}`))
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
    const yearBtn = [...view.container.querySelectorAll('button')].find((b) => b.textContent.includes(String(year - 2)))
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
  await mount(t, page('app/profile/recap/page.tsx'), {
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
    assert.match(view.text(), /Achievement collection/)
    assert.match(view.text(), /Your spending/)
    assert.doesNotMatch(view.text(), /Play your story|Copy summary/)
  })
})
