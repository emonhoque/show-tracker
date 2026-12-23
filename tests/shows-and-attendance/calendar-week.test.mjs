// FT-0054: the Week view of the Shows calendar. The week arithmetic is Sunday-first and Eastern like the month grid; the view
// reads the one or two months a week covers from the existing month route, lists the same shows with the member's RSVP shapes,
// steps by week and carries the day between Month and Week. Rendered with the shared jsdom harness; nothing reaches a network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { root, json, mount, listShow, page, none } from '../helpers/ui/route-harness.mjs'

const calendar = await import('../../lib/show-calendar.ts')

test('week arithmetic: Sunday first, across month, year and daylight-saving boundaries, and every day appears once', () => {
  assert.deepEqual(calendar.weekDays('2026-12-17'), ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'])
  assert.deepEqual(calendar.weekDays('2026-12-13'), calendar.weekDays('2026-12-19'), 'Sunday and Saturday are the same week')
  assert.deepEqual(calendar.weekDays('2027-01-01').slice(0, 2), ['2026-12-27', '2026-12-28'], 'a week can start in the previous year')
  assert.equal(calendar.weekDays('2028-02-29')[0], '2028-02-27', 'leap day')
  assert.deepEqual(calendar.weekDays('2027-03-14'), ['2027-03-14', '2027-03-15', '2027-03-16', '2027-03-17', '2027-03-18', '2027-03-19', '2027-03-20'], 'the spring-forward week still has seven calendar days')
  assert.equal(calendar.shiftDay('2026-12-31', 1), '2027-01-01')
  assert.equal(calendar.shiftDay('2026-03-01', -1), '2026-02-28')
  assert.equal(calendar.shiftDay('2026-12-17', 7), '2026-12-24')
  assert.deepEqual(calendar.monthsOfDays(calendar.weekDays('2026-12-17')), ['2026-12'])
  assert.deepEqual(calendar.monthsOfDays(calendar.weekDays('2027-01-01')), ['2026-12', '2027-01'])
  assert.deepEqual(calendar.monthsOfDays(calendar.weekDays('2000-01-01')), ['2000-01'], 'a month outside the supported range is never requested')
  // Every day of a year lands in exactly one week, and every week's first day is a Sunday.
  const seen = new Map()
  for (let day = '2026-01-01', n = 0; n < 365; day = calendar.shiftDay(day, 1), n++) {
    const week = calendar.weekDays(day)
    assert.ok(week.includes(day))
    assert.equal(new Date(`${week[0]}T00:00:00Z`).getUTCDay(), 0)
    seen.set(week[0], week)
  }
  assert.ok([...seen.values()].every((week) => week.length === 7))
})

test('week anchor: the chosen day, else today inside the month, else the first of the month', () => {
  assert.equal(calendar.weekAnchor('2026-12', '2026-12-20', '2026-12-17'), '2026-12-20')
  assert.equal(calendar.weekAnchor('2026-12', null, '2026-12-17'), '2026-12-17')
  assert.equal(calendar.weekAnchor('2027-02', null, '2026-12-17'), '2027-02-01')
  assert.equal(calendar.weekAnchor('2027-02', 'not-a-day', '2026-12-17'), '2027-02-01')
})

const showOn = (id, title, iso, extra = {}) => listShow(id, title, '10', { date_time: iso, ...extra })
// Wednesday 7 July 2027 is in the week of Sunday 4 July; 1 August 2027 (a Sunday) starts the week that ends in August.
const JULY = [
  showOn('10000000-0000-4000-8000-0000000000a1', 'Going Night', '2099-07-07T00:00:00Z', { myStatus: 'going' }), // 8 PM Eastern, 6 July
  showOn('10000000-0000-4000-8000-0000000000a2', 'Maybe Night', '2099-07-08T00:00:00Z', { myStatus: 'maybe' }),
  showOn('10000000-0000-4000-8000-0000000000a3', 'Declined Night', '2099-07-09T00:00:00Z', { myStatus: 'not_going' }),
]
const AUGUST = [showOn('10000000-0000-4000-8000-0000000000b1', 'Month Turn', '2099-08-01T01:00:00Z')]

function Host({ ShowCalendar, initial = '2099-07-08', span = 'week', calls }) {
  const [state, setState] = useState({ span, day: initial })
  const month = state.day.slice(0, 7)
  return createElement(ShowCalendar, {
    month, day: state.day, span: state.span,
    onMonthChange: (m) => setState({ span: 'month', day: `${m}-01` }),
    onDayChange: (d) => setState((s) => ({ ...s, day: d ?? s.day })),
    onWeekChange: (d) => { calls.push(['week', d]); setState({ span: 'week', day: d }) },
    onSpanChange: (next, anchor) => { calls.push(['span', next, anchor]); setState({ span: next, day: anchor }) },
  })
}

test('the week view lists seven days with the week\'s shows, the member\'s own RSVP and no agenda rail', async (t) => {
  const { ShowCalendar } = await import(new URL('components/ShowCalendar.tsx', root).href)
  const calls = []
  await mount(t, async () => ({ default: () => createElement(Host, { ShowCalendar, calls }) }), {
    '/api/shows/month': (_init, url) => json({ month: url.searchParams.get('month'), shows: url.searchParams.get('month') === '2099-07' ? JULY : [] }),
  }, async (view) => {
    assert.equal(view.container.querySelector('.cal-title').textContent, 'Jul 5 – 11, 2099')
    const days = [...view.container.querySelectorAll('.cal-week-day')]
    assert.equal(days.length, 7)
    assert.deepEqual(days.map((d) => d.querySelector('.cal-week-heading strong').textContent), ['5', '6', '7', '8', '9', '10', '11'])
    assert.equal(view.container.querySelector('#cal-panel'), null, 'the week is the agenda: no side rail')
    assert.equal(view.container.querySelector('table.cal-grid'), null)
    const titles = [...view.container.querySelectorAll('.cal-week-show .cal-row-title a')].map((a) => a.textContent)
    assert.deepEqual(titles, ['Going Night', 'Maybe Night', 'Declined Night'])
    const row = (title) => [...view.container.querySelectorAll('.cal-week-show')].find((li) => li.textContent.includes(title))
    assert.equal(row('Going Night').querySelector('.cal-rsvp').dataset.status, 'going')
    assert.ok(row('Going Night').querySelector('.cal-rsvp svg'), 'Going is a check, not a colour')
    assert.match(row('Going Night').textContent, /You’re going/)
    assert.equal(row('Maybe Night').querySelector('.cal-rsvp').textContent, '?')
    assert.equal(row('Declined Night').querySelector('.cal-rsvp'), null, 'Not going draws nothing')
    assert.ok(row('Going Night').querySelector('a').getAttribute('href').includes('10000000-0000-4000-8000-0000000000a1'), 'each show links to its page')
    const going = days.find((d) => d.textContent.includes('Going Night'))
    assert.equal(going.querySelector('.cal-week-heading .sr-only').textContent, 'Monday, July 6', 'Eastern day: 8 PM on the 6th, though it is the 7th in UTC')
  })
})

test('the week view steps by week, reads both months of a week that spans them, and Today returns to this week', async (t) => {
  const { ShowCalendar } = await import(new URL('components/ShowCalendar.tsx', root).href)
  const calls = []
  const fetched = []
  const today = calendar.showDay(new Date())
  // Jul 28 (Tue) 2099: the week of Sun Jul 26 runs through Aug 1, so both months are read and the August show appears.
  await mount(t, async () => ({ default: () => createElement(Host, { ShowCalendar, calls, initial: '2099-07-28' }) }), {
    '/api/shows/month': (_init, url) => {
      const month = url.searchParams.get('month')
      fetched.push(month)
      return json({ month, shows: month === '2099-08' ? AUGUST : [] })
    },
  }, async (view) => {
    assert.deepEqual([...fetched].sort(), ['2099-07', '2099-08'])
    assert.equal(view.container.querySelector('.cal-title').textContent, 'Jul 26 – Aug 1, 2099')
    assert.match(view.text(), /Month Turn/, 'a show in the next month shows in the week')
    await view.click('Next week')
    assert.deepEqual(calls.at(-1), ['week', '2099-08-04'])
    assert.equal(view.container.querySelector('.cal-title').textContent, 'Aug 2 – 8, 2099')
    await view.click('Previous week')
    await view.click('Previous week')
    assert.deepEqual(calls.at(-1), ['week', '2099-07-21'])
    assert.equal(view.container.querySelector('.cal-title').textContent, 'Jul 19 – 25, 2099')
    const todayButton = [...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Today')
    assert.equal(todayButton.getAttribute('aria-disabled'), null, 'Today is offered away from this week')
    await view.click('Today')
    assert.deepEqual(calls.at(-1), ['week', today])
    assert.equal([...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Today').getAttribute('aria-disabled'), 'true', 'Today is unavailable on this week, but keeps the keyboard focus')
    assert.equal(view.container.querySelector('.cal-week-day[data-today]')?.querySelector('.cal-week-heading strong').textContent, String(Number(today.slice(8))))
  })
})

test('Month and Week switch with a control that carries the day, and the month view keeps its own controls', async (t) => {
  const { ShowCalendar } = await import(new URL('components/ShowCalendar.tsx', root).href)
  const calls = []
  await mount(t, async () => ({ default: () => createElement(Host, { ShowCalendar, calls, span: 'month', initial: '2099-07-08' }) }), {
    '/api/shows/month': (_init, url) => json({ month: url.searchParams.get('month'), shows: JULY }),
  }, async (view) => {
    const radios = [...view.container.querySelectorAll('[role="radiogroup"][aria-label="Calendar view"] input[type="radio"]')]
    assert.deepEqual(radios.map((r) => [r.value, r.checked]), [['month', true], ['week', false]])
    assert.ok(view.container.querySelector('table.cal-grid'), 'the month grid is the default view')
    assert.ok(view.container.querySelector('button[aria-label="Previous month"]'))
    await act(async () => { radios[1].click() })
    await view.settle()
    assert.deepEqual(calls.at(-1), ['span', 'week', '2099-07-08'], 'the week opens on the chosen day')
    assert.ok(view.container.querySelector('.cal-week'))
    assert.ok(view.container.querySelector('button[aria-label="Previous week"]'))
    assert.equal(view.container.querySelector('button[aria-label="Previous month"]'), null)
    const back = [...view.container.querySelectorAll('input[type="radio"]')].find((r) => r.value === 'month')
    await act(async () => { back.click() })
    await view.settle()
    assert.deepEqual(calls.at(-1), ['span', 'month', '2099-07-08'])
    assert.ok(view.container.querySelector('table.cal-grid'))
  })
})

test('a failed read offers a retry in the week view, and a calendar without the week props is the unchanged month view', async (t) => {
  const { ShowCalendar } = await import(new URL('components/ShowCalendar.tsx', root).href)
  let ok = false
  await mount(t, async () => ({ default: () => createElement(ShowCalendar, { month: '2099-07', day: '2099-07-08', span: 'week', onWeekChange() {}, onSpanChange() {}, onMonthChange() {}, onDayChange() {} }) }), {
    '/api/shows/month': () => (ok ? json({ month: '2099-07', shows: JULY }) : json({ error: 'x' }, 500)),
  }, async (view) => {
    assert.match(view.text(), /Could not load this week/)
    ok = true
    await view.click('Try again')
    assert.match(view.text(), /Going Night/)
  })
  await mount(t, async () => ({ default: () => createElement(ShowCalendar, { month: '2099-07', day: null, onMonthChange() {}, onDayChange() {} }) }), {
    '/api/shows/month': json({ month: '2099-07', shows: JULY }),
  }, async (view) => {
    assert.ok(view.container.querySelector('table.cal-grid'))
    assert.equal(view.container.querySelector('[role="radiogroup"]'), null, 'no toggle unless the page supplies the switch')
    assert.equal(view.container.querySelector('.cal-week'), null)
  })
})

test('the Shows page keeps the week in the address: span=week with the anchor day, Month and Week carry the day, and Back keeps both', async (t) => {
  const reads = (view) => view.requests.filter((path) => path === '/api/shows/month').length
  const routes = { '/api/shows/month': (_init, url) => json({ month: url.searchParams.get('month'), shows: JULY }), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }
  try {
    globalThis.routeStatesSearch = 'view=calendar&span=week&day=2099-07-08'
    globalThis.routeStatesReplaced = []
    await mount(t, page('app/shows/page.tsx'), routes, async (view) => {
      assert.equal(view.container.querySelector('.cal-title').textContent, 'Jul 5 – 11, 2099')
      assert.ok(view.container.querySelector('.cal-week'))
      assert.ok(reads(view) >= 1)
      await view.click('Next week')
      assert.equal(globalThis.routeStatesReplaced.at(-1), '/shows?view=calendar&span=week&day=2099-07-15')
      const month = [...view.container.querySelectorAll('input[type="radio"]')].find((r) => r.value === 'month')
      await act(async () => { month.click() })
      await view.settle()
      assert.equal(globalThis.routeStatesReplaced.at(-1), '/shows?view=calendar&month=2099-07', 'Month opens the month of the week, with no day chosen')
    })
    // An address without a usable day opens the week of today (in the month shown) or of the first of the month.
    globalThis.routeStatesSearch = 'view=calendar&span=week&day=nonsense&month=2099-03'
    await mount(t, page('app/shows/page.tsx'), routes, async (view) => {
      assert.equal(view.container.querySelector('.cal-title').textContent, 'Mar 1 – 7, 2099', 'the week of the first of the month')
    })
    // The month view and its address are unchanged.
    globalThis.routeStatesSearch = 'view=calendar&month=2099-07&day=2099-07-08'
    await mount(t, page('app/shows/page.tsx'), routes, async (view) => {
      assert.ok(view.container.querySelector('table.cal-grid'))
      assert.equal(view.container.querySelector('#cal-panel h3').textContent, 'Wednesday, July 8')
      const week = [...view.container.querySelectorAll('input[type="radio"]')].find((r) => r.value === 'week')
      await act(async () => { week.click() })
      await view.settle()
      assert.equal(globalThis.routeStatesReplaced.at(-1), '/shows?view=calendar&span=week&day=2099-07-08')
    })
  } finally { delete globalThis.routeStatesSearch; delete globalThis.routeStatesReplaced }
})
