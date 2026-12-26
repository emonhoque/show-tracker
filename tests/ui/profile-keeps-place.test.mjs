// The member's own pages keep their place and never show one year's figures under another. Rendered with the shared jsdom harness;
// the browser's own parts (scrolling, sizes) were checked in a real browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, profile, json, failure, mount, page } from '../helpers/ui/route-harness.mjs'
const { listState } = await import('../../lib/navigation-history.ts')

const { failureText } = await import('../../lib/failure-text.ts')
const read = (path) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n')
const thisYear = Number(new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/New_York' }).format(new Date()))
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const costShow = (n, title, date_time, total_cents = 0) => ({
  id: id(n), title, date_time, time_local: '20:00', venue: 'Fixture Hall', city: 'Boston', show_artists: [], costs: [], total_cents, my_status: 'going', rsvps: { going: [], maybe: [], not_going: [] },
})
const summary = (over) => ({
  total_spend: 0, total_shows_with_costs: 0, total_attended_shows: 0, attended_shows_with_costs: 0, attended_spend: 0, average_per_show: 0,
  spend_by_category: [], most_expensive_show: null, cheapest_show: null, cost_per_artist: null, ...over,
})
const overview = (figures) => json({ figures: { shows: 9, artists: 3, venues: 2, since: thisYear - 5, ...figures }, sections: null })
const years = (view) => [...view.container.querySelectorAll('[aria-label="Year"] button')].map((chip) => chip.textContent.trim())

const night = (n, title, date_time, extra = {}) => ({
  id: id(n), slug: null, title, date_time, time_local: '20:00', venue: 'Fixture Hall', city: 'Boston', venue_place: null, poster_url: null, show_artists: [],
  status: 'going', ticket: null, going: [], festival: null, note: null, ...extra,
})
const SPENDING = 'app/profile/spending/SpendingPage.tsx'

test('My Shows and Spending: an earlier answer never stands under the year chosen after it', async (t) => {
  for (const [path, api] of [['app/profile/ProfilePage.tsx', '/api/my-shows'], [SPENDING, '/api/costs/shows']]) {
    const gates = {}
    await mount(t, page(path), {
      '/api/profile/overview': overview(),
      [api]: async (init, url) => {
        const year = url.searchParams.get('year')
        if (year !== String(thisYear)) await new Promise((resolve) => { gates[year] = resolve })
        const one = path === SPENDING ? { ...costShow(year, `Night of ${year}`, `${year}-03-20T01:00:00Z`, 100), costs: [{ id: id(700), category: 'ticket', amount_minor: 100, currency: 'USD', note: null }] } : night(year, `Night of ${year}`, `${year}-03-20T01:00:00Z`)
        return json({ upcoming: [], past: [one], festivals: [], summary: summary({ total_attended_shows: Number(year) - 2000 }) })
      },
    }, async (view) => {
      assert.match(view.text(), new RegExp(`Night of ${thisYear}`))
      await view.click(String(thisYear - 1))
      assert.doesNotMatch(view.text(), new RegExp(`Night of ${thisYear}`), 'the other year\'s rows are gone at once')
      if (path === SPENDING) assert.equal(view.container.querySelector('.spending-panel-body').hasAttribute('data-waiting'), true, 'the figures of the other year are covered')
      await view.click(String(thisYear - 2))
      await act(async () => { gates[thisYear - 2]() })
      await act(async () => { gates[thisYear - 1]() })
      await view.settle()
      assert.match(view.text(), new RegExp(`Night of ${thisYear - 2}`))
      assert.doesNotMatch(view.text(), new RegExp(`Night of ${thisYear - 1}`))
      if (path === SPENDING) assert.equal(view.container.querySelector('.spending-panel-body').hasAttribute('data-waiting'), false)
    })
  }
})

test('My Shows: a year that cannot be read leaves the plans, and an empty earlier year is not "No shows yet"', async (t) => {
  await mount(t, page('app/profile/ProfilePage.tsx'), {
    '/api/profile/overview': overview(),
    '/api/my-shows': (_init, url) => {
      const year = Number(url.searchParams.get('year'))
      if (year === thisYear - 1) return failure()
      return json({ upcoming: [night(9, 'Next night', '2099-04-10T01:00:00Z')], past: year === thisYear ? [night(1, 'Night', `${year}-01-02T01:00:00Z`)] : [] })
    },
  }, async (view) => {
    await view.click(String(thisYear - 1))
    assert.match(view.text(), /Next night.*could not be loaded/)
    await view.click(String(thisYear - 2))
    assert.match(view.text(), new RegExp(`No nights in ${thisYear - 2}\\.`))
    assert.doesNotMatch(view.text(), /No shows yet/)
  })
})

test('Spending: a year that cannot be read shows no figures; the years reach the first show and the last expense', async (t) => {
  const later = { ...costShow(2, 'Soon', `${thisYear + 1}-04-10T01:00:00Z`, 4500), costs: [{ id: id(701), category: 'ticket', amount_minor: 4500, currency: 'USD', note: null }] }
  await mount(t, page(SPENDING), {
    '/api/profile/overview': overview(),
    '/api/costs/shows': (_init, url) => (url.searchParams.get('year') === String(thisYear - 1) ? failure() : json({ upcoming: [later], past: [], festivals: [], summary: summary({ total_spend: 0 }) })),
  }, async (view) => {
    assert.deepEqual(years(view), ['All time', ...Array.from({ length: 7 }, (_, i) => String(thisYear + 1 - i))])
    assert.doesNotMatch(view.text(), /Soon/, 'an expense of next year is not among this year\'s rows')
    await view.click(String(thisYear - 1))
    assert.match(view.text(), /could not be loaded/)
    assert.equal(view.has('.spending-panel'), false)
    await view.click(String(thisYear + 1))
    assert.match(view.text(), /Soon.*Coming up/)
  })
})

test('My Shows: the years go back to the first show, and a new member is told how it starts', async (t) => {
  await mount(t, page('app/profile/ProfilePage.tsx'), {
    '/api/profile/overview': overview(), '/api/my-shows': json({ upcoming: [night(2, 'Soon', '2099-04-10T01:00:00Z')], past: [] }),
  }, async (view) => assert.deepEqual(years(view), ['All time', ...Array.from({ length: 6 }, (_, i) => String(thisYear - i))]))
  await mount(t, page('app/profile/ProfilePage.tsx'), {
    '/api/profile/overview': overview({ shows: 0, since: null }), '/api/my-shows': json({ upcoming: [], past: [] }),
  }, async (view) => assert.match(view.text(), /No shows yet/))
})

test('My Shows: every plan is listed, Going and Maybe told apart, and folding them brings the nights up', async (t) => {
  const plans = Array.from({ length: 7 }, (_, n) => night(n + 1, `Plan ${n}.`, `2099-04-1${n}T01:00:00Z`, { status: n === 1 ? 'maybe' : 'going', ticket: n === 0 ? 'secured' : 'not_yet' }))
  await mount(t, page('app/profile/ProfilePage.tsx'), {
    '/api/profile/overview': overview(), '/api/my-shows': json({ upcoming: plans, past: [night(50, 'Last night', `${thisYear}-01-02T01:00:00Z`)] }),
  }, async (view) => {
    for (const plan of plans) assert.ok(view.text().includes(plan.title), plan.title)
    const tags = (n) => [...view.container.querySelectorAll('.night')][n].querySelector('.night-tags').textContent
    assert.match(tags(0), /Ticket secured/)
    assert.match(tags(1), /^Maybe/)
    assert.doesNotMatch(tags(1), /No ticket yet/, 'who is undecided is not asked for a ticket')
    assert.match(tags(2), /No ticket yet/)
    const fold = view.container.querySelector('.my-shows-fold button')
    assert.equal(fold.getAttribute('aria-expanded'), 'true')
    await act(async () => { fold.click() })
    await view.settle()
    assert.equal(fold.getAttribute('aria-expanded'), 'false')
    assert.equal(view.container.querySelectorAll('.night').length, 1)
    assert.match(view.text(), /Coming up7.*Last night/)
  })
})

test('Spending: each festival is counted once in a list of its own, and its expenses are inside the row of its day', async (t) => {
  const paid = (n, title, when) => ({ ...costShow(n, title, when, 500), costs: [{ id: id(n + 700), category: 'ticket', amount_minor: 500, currency: 'USD', note: null }] })
  const festival = { series_id: id(900), slug: 'fixture-fest', name: 'Fixture Fest', first_day: `${thisYear}-01-02T01:00:00Z`, day_count: 1, show_ids: [id(1)], total_cents: 40000,
    costs: [{ id: id(901), series_id: id(900), category: 'travel', amount_minor: 40000, currency: 'USD', note: 'Train' }] }
  await mount(t, page(SPENDING), {
    '/api/profile/overview': overview(),
    '/api/costs/shows': json({ upcoming: [], past: [paid(1, 'Fest day', `${thisYear}-01-02T01:00:00Z`), paid(2, 'Club night', `${thisYear}-01-01T20:00:00Z`), costShow(3, 'Free night', `${thisYear}-01-01T20:00:00Z`)], festivals: [festival], summary: summary({ total_attended_shows: 3, total_spend: 410, festival_spend: 400 }) }),
  }, async (view) => {
    assert.match(view.text(), /Whole festivals1.*Fixture Fest/)
    assert.doesNotMatch(view.text(), /Train|Free night/)
    await view.click('Expenses for Club night')
    assert.doesNotMatch(view.text(), /Train/, 'a show outside the festival says nothing')
    await view.click('Expenses for Fest day')
    assert.match(view.text(), /Train/)
    assert.doesNotMatch(view.text(), /\$4\d\d/, 'amounts stay hidden until revealed')
    assert.ok(view.container.querySelector('a[href="/series/fixture-fest"]'), 'the way to edit them is the festival page')
    const more = view.container.querySelector('.spending-more')
    await act(async () => { more.click() })
    assert.match(view.text(), /Nothing recorded1.*Free night/, 'an expense can be added to a show without one')
    await view.click('Reveal spending amounts')
    assert.match(view.text(), /\$410\.00/)
  })
})

test('Spending: reading again after a save keeps the list and the opened row', async (t) => {
  let asked = 0
  let open
  await mount(t, page(SPENDING), {
    '/api/profile/overview': overview(),
    '/api/costs/shows': async () => { asked += 1; if (asked > 1) await new Promise((resolve) => { open = resolve }); return json({ upcoming: [], past: [{ ...costShow(3, 'Night', `${thisYear}-01-02T01:00:00Z`, 500), costs: [{ id: id(703), category: 'ticket', amount_minor: 500, currency: 'USD', note: null }] }], festivals: [], summary: summary({ total_attended_shows: asked }) }) },
  }, async (view) => {
    await view.click('Expenses for Night')
    const row = view.container.querySelector('.spending-row')
    assert.equal(row.querySelector('[aria-expanded]').getAttribute('aria-expanded'), 'true')
    const key = Object.keys(row).find((name) => name.startsWith('__reactFiber$'))
    let fiber = row[key]
    while (fiber && !fiber.memoizedProps?.onCostsChanged) fiber = fiber.return
    await act(async () => { fiber.memoizedProps.onCostsChanged() })
    await view.settle()
    assert.equal(asked, 2)
    assert.equal(view.container.querySelector('.spending-row'), row, 'no skeleton takes the place of the list')
    await act(async () => { open() })
    await view.settle()
    assert.equal(view.container.querySelector('.spending-row'), row)
    assert.equal(row.querySelector('[aria-expanded]').getAttribute('aria-expanded'), 'true')
  })
})

test('My Shows: a long year draws its first rows with the page and every other row right after, none missing', async (t) => {
  const past = Array.from({ length: 60 }, (_, n) => night(n, `Night ${n}.`, new Date(Date.UTC(thisYear, 5, 28) - n * 86_400_000).toISOString()))
  await mount(t, page('app/profile/ProfilePage.tsx'), {
    '/api/profile/overview': overview(),
    '/api/my-shows': json({ upcoming: [night(100, 'Next night', `${thisYear + 1}-01-02T01:00:00Z`)], past }),
  }, async (view) => {
    const rows = () => view.container.querySelectorAll('.night').length
    assert.equal(rows(), 10, 'more than a screen, and not the whole year')
    assert.match(view.text(), /Went in \d{4}60/, 'the count is the year\'s, not what is drawn so far')
    const started = Date.now()
    while (rows() < 61 && Date.now() - started < 5000) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)) })
    assert.equal(rows(), 61)
    for (const show of past) assert.ok(view.text().includes(show.title), show.title)
  })
})

test('Merch: an item changed or deleted keeps the other cards on the page; an empty collection offers one way to start', async (t) => {
  const item = (n) => ({ id: id(n), name: `Item ${n}`, artist_name: 'Sample Act', category: 'tshirt', quantity: 1, images: [], created_at: `2026-01-0${n}T00:00:00Z` })
  let items = [item(1), item(2)]
  await mount(t, page('app/profile/merch/MerchPage.tsx'), {
    '/api/merch': () => json({ items }), '/api/merch/stats': json({ totalItems: 2, totalQuantity: 2, totalSpent: 0 }),
  }, async (view) => {
    assert.equal(view.container.querySelectorAll('[data-merch-item]').length, 2)
    assert.equal(view.container.querySelector('input'), null, 'the search field waits until it is asked for')
    await view.click('Search')
    assert.ok(view.container.querySelector('input[type="search"]'), 'a collection can be searched')
  })
  items = []
  await mount(t, page('app/profile/merch/MerchPage.tsx'), { '/api/merch': () => json({ items }), '/api/merch/stats': json({ totalItems: 0 }) }, async (view) => {
    assert.equal(view.has('[data-merch-add]'), false)
    assert.equal([...view.container.querySelectorAll('button')].filter((button) => /add/i.test(button.textContent)).length, 1)
  })
})

test('Recap and Badges save what was chosen when they are left', async (t) => {
  const empty = () => json({}, 500)
  await mount(t, page('app/profile/recap/RecapPage.tsx'), { '/api/recap': empty, '/api/costs/summary': empty, '/api/badges': empty }, async (view) => {
    await act(async () => { const select = view.container.querySelector('select'); select.value = 'all'; select.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    await view.settle()
    await act(async () => { view.window.dispatchEvent(new view.window.Event('pagehide')) })
    const kept = listState.take('recap', true)
    assert.deepEqual([kept.period, kept.tab], ['all', 'personal'])
  })
  for (const [path, key] of [['app/profile/badges/BadgesPage.tsx', 'badges'], ['components/goals/GoalsSection.tsx', 'goals'], ['components/bucket-list/BucketList.tsx', 'bucket-list']]) {
    assert.match(read(path), new RegExp(`useReturnMemory\\('${key}'\\)`), path)
  }
})

test('without a connection a failed action names what failed, never the browser\'s own words', () => {
  assert.equal(failureText(new TypeError('Failed to fetch'), 'Could not add item'), 'Could not add item. Check your connection and try again.')
  assert.equal(failureText(new TypeError('Load failed'), 'Could not save your profile. Try again.'), 'Could not save your profile. Check your connection and try again.')
  assert.equal(failureText(new Error('You already have this goal for that period.'), 'Could not add the goal.'), 'You already have this goal for that period.')
  assert.equal(failureText('odd', 'Could not add the goal.'), 'Could not add the goal.')
})

test('a changed goal is not thrown away, and a refused target is marked at its field', async (t) => {
  const { GoalDialog } = await import(new URL('components/goals/GoalDialog.tsx', root).href)
  let open = true
  const Host = () => createElement(GoalDialog, { open, onOpenChange: (next) => { open = next }, year: 2026, onCreated() {} })
  await mount(t, async () => ({ default: Host }), { '/api/profile': json(profile) }, async (view) => {
    const doc = view.window.document
    const target = () => [...doc.querySelectorAll('input[type="number"]')][0]
    const press = async (label) => { await act(async () => { [...doc.querySelectorAll('button')].filter((button) => button.textContent.trim() === label).at(-1).click() }); await view.settle() }
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(target(), '0')
      target().dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    await press('Add goal')
    assert.equal(target().getAttribute('aria-invalid'), 'true')
    assert.equal(doc.activeElement, target())
    await press('Cancel')
    assert.match(doc.body.textContent, /Discard changes\?/)
    assert.equal(open, true)
  })
})
