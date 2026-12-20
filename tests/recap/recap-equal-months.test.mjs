// Equal-count consecutive months in Recap: the pure detection (run length, ties, boundaries, in-progress month), the
// yearly and All time figures on the shared attendance rules and Eastern calendar, and what the highlights, chart,
// story, wrap-up card and copied summary say about it. Synthetic fixtures only.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'

const root = new URL('../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  'next/link': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
}
const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/')
const withExtension = (url) => {
  for (const extension of ['.tsx', '.ts', '/index.ts']) if (existsSync(fileURLToPath(url + extension))) return url + extension
  return url
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL && inRepo(context.parentURL) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!inRepo(url) || !/[.]tsx?$/.test(url)) return next(url, context)
    return transpileTsx(url, { es2022: true })
  },
})

const { buildRecap, buildLifetimeRecap, equalMonthRun, EQUAL_MONTH_RUN_MINIMUM } = await import('../../lib/recap-stats.ts')
const { toStoryRecap, buildRecapSlides, formatRecapSummary } = await import('../../components/recap/stories/buildRecapSlides.ts')
const { describeEqualMonthRun, getMonthlyChartCopy } = await import('../../components/recap/stories/recapCopy.ts')
const { RecapMonthChart } = await import('../../components/recap/RecapMonthChart.tsx')
const { PersonalTab } = await import('../../components/recap/RecapPersonal.tsx')
const { LifetimePersonalTab } = await import('../../components/recap/RecapAllTime.tsx')

// ---- Pure detection ------------------------------------------------------------------------------------------------

/** Month number as the Recap counts them: year * 12 + month index. */
const month = (year, index) => year * 12 + index
/** Counts by consecutive months starting at (year, index). */
const series = (year, index, counts) => new Map(counts.map((count, i) => [month(year, index) + i, count]))
const merge = (...maps) => new Map(maps.flatMap((map) => [...map]))
const summary = (run) => run && [run.showsPerMonth, run.months, run.from.year * 12 + run.from.monthIndex, run.otherRuns]

test('the minimum run is a named constant of three months', () => {
  assert.equal(EQUAL_MONTH_RUN_MINIMUM, 3)
})

test('three months with the same positive count make a run; two months, or a different count, do not', () => {
  assert.deepEqual(summary(equalMonthRun(series(2026, 2, [3, 3, 3]))), [3, 3, month(2026, 2), 0])
  assert.equal(equalMonthRun(series(2026, 2, [3, 3])), null)
  assert.equal(equalMonthRun(series(2026, 2, [3, 3, 2])), null)
  assert.equal(equalMonthRun(series(2026, 2, [3, 2, 3])), null)
  assert.equal(equalMonthRun(new Map()), null)
  assert.equal(equalMonthRun(series(2026, 0, [4])), null, 'a single month is never a run')
})

test('zero never counts: months with no shows are not a run of "equal" months, and break one', () => {
  assert.equal(equalMonthRun(series(2026, 0, [0, 0, 0, 0])), null)
  assert.equal(equalMonthRun(series(2026, 0, [3, 3, 0, 3, 3])), null)
  assert.deepEqual(summary(equalMonthRun(series(2026, 0, [3, 3, 0, 2, 2, 2]))), [2, 3, month(2026, 3), 0])
  assert.equal(equalMonthRun(merge(series(2026, 0, [3, 3]), series(2026, 3, [3]))), null, 'a missing month breaks it too')
})

test('a run is maximal: four equal months are one run of four, not two of three', () => {
  assert.deepEqual(summary(equalMonthRun(series(2026, 0, [3, 3, 3, 3]))), [3, 4, month(2026, 0), 0])
  assert.deepEqual(summary(equalMonthRun(series(2026, 0, [3, 3, 3, 3, 3, 3]))), [3, 6, month(2026, 0), 0])
})

test('one show a month for three months is an equal-count run, and is not the same thing as the nonzero streak', () => {
  assert.deepEqual(summary(equalMonthRun(series(2026, 4, [1, 1, 1]))), [1, 3, month(2026, 4), 0])
  assert.equal(equalMonthRun(series(2026, 0, [1, 2, 3, 4, 5])), null, 'five nonzero months in a row, all different')
})

test('the longest run is chosen, then the higher count, then the earliest, and the others are counted', () => {
  // Three months of 5, then four months of 2: the longer run wins although it has fewer shows a month.
  const longer = merge(series(2026, 0, [5, 5, 5]), series(2026, 4, [2, 2, 2, 2]))
  assert.deepEqual(summary(equalMonthRun(longer)), [2, 4, month(2026, 4), 1])
  // Equal length: the higher count wins.
  const higher = merge(series(2025, 0, [2, 2, 2]), series(2025, 5, [4, 4, 4]))
  assert.deepEqual(summary(equalMonthRun(higher)), [4, 3, month(2025, 5), 1])
  // Equal length and count: the earliest wins; every other qualifying run is counted.
  const equal = merge(series(2024, 0, [3, 3, 3]), series(2024, 5, [3, 3, 3]), series(2025, 0, [3, 3, 3]))
  assert.deepEqual(summary(equalMonthRun(equal)), [3, 3, month(2024, 0), 2])
  // The same answer whatever the order the months were entered in.
  assert.deepEqual(equalMonthRun(new Map([...equal].reverse())), equalMonthRun(equal))
})

test('a run may cross New Year (All time); each year on its own splits it', () => {
  const across = merge(series(2025, 10, [2, 2]), series(2026, 0, [2]))
  assert.deepEqual(summary(equalMonthRun(across)), [2, 3, month(2025, 10), 0])
  assert.deepEqual([equalMonthRun(across).from, equalMonthRun(across).to], [{ year: 2025, monthIndex: 10 }, { year: 2026, monthIndex: 0 }])
  const within2025 = new Map([...across].filter(([m]) => Math.floor(m / 12) === 2025))
  assert.equal(equalMonthRun(within2025), null, 'only two of its months lie inside 2025')
})

test('a month still in progress is not counted: it neither extends nor completes a run', () => {
  const through = (last) => equalMonthRun(series(2026, 2, [2, 2, 2]), month(2026, last))
  assert.deepEqual(summary(through(4)), [2, 3, month(2026, 2), 0])
  assert.equal(through(3), null, 'the third month has not finished')
  assert.deepEqual(summary(equalMonthRun(series(2026, 2, [2, 2, 2, 2]), month(2026, 4))), [2, 3, month(2026, 2), 0], 'the fourth is left out')
  assert.equal(equalMonthRun(series(2026, 2, [2, 2, 2]), month(2026, 1)), null, 'nothing has finished yet')
})

// ---- The year and All time from attendance -------------------------------------------------------------------------

const ME = '20000000-0000-4000-8000-0000000000a1'
const OTHER = '20000000-0000-4000-8000-0000000000b2'
const NOW = new Date('2026-06-15T16:00:00Z')
const going = (user_id, status = 'going') => ({ user_id, name: null, status })
let counter = 0
const show = (date_time, rsvps = [going(ME)]) => ({
  id: `10000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`, title: `Show ${counter}`, date_time,
  venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps,
})
const members = new Map([[ME, { display_name: 'Avery', username: 'avery', avatar_url: null }], [OTHER, { display_name: 'Blake', username: null, avatar_url: null }]])
const base = (shows, extra = {}) => ({ viewerId: ME, now: NOW, shows, lineup: [], artists: new Map(), venues: new Map(), members, ...extra })
const yearly = (shows, year, extra = {}) => buildRecap({ ...base(shows, extra), year })
const lifetime = (shows, extra = {}) => buildLifetimeRecap(base(shows, extra))
/** `count` shows in a month on the 3rd, 10th, ... at 8 PM Eastern (EDT, so 00:00 UTC next day). */
const inMonth = (year, monthNumber, count, rsvps) => Array.from({ length: count }, (_, i) =>
  show(`${year}-${String(monthNumber).padStart(2, '0')}-${String(4 + i * 7).padStart(2, '0')}T00:00:00Z`, rsvps))

test('a year: three shows in each of March, April and May is a run inside the year; the months are Eastern months', () => {
  const shows = [...inMonth(2025, 3, 3), ...inMonth(2025, 4, 3), ...inMonth(2025, 5, 3)]
  const run = yearly(shows, 2025).personal.equalMonthRun
  assert.deepEqual(summary(run), [3, 3, month(2025, 2), 0])
  assert.equal(describeEqualMonthRun(run).sentence, '3 shows a month for 3 months, March to May')
})

test('a year: the Eastern calendar, not UTC, decides the month a late show belongs to', () => {
  // 10 PM EDT on the last night of March, April and May is already the next month in UTC.
  const late = ['2025-04-01T02:00:00Z', '2025-05-01T02:00:00Z', '2025-06-01T02:00:00Z'].map((iso) => show(iso))
  const shows = [...late, ...inMonth(2025, 3, 2), ...inMonth(2025, 4, 2), ...inMonth(2025, 5, 2)]
  const data = yearly(shows, 2025)
  assert.deepEqual(data.personal.monthlyCounts.slice(2, 6), [3, 3, 3, 0])
  assert.deepEqual(summary(data.personal.equalMonthRun), [3, 3, month(2025, 2), 0])
})

test('a year: only attended shows count, as everywhere else in Recap (Maybe, Not going, upcoming Going do not)', () => {
  const shows = [
    ...inMonth(2026, 1, 2), ...inMonth(2026, 2, 2),
    ...inMonth(2026, 3, 1), show('2026-03-20T00:00:00Z', [going(ME, 'maybe')]), show('2026-03-25T00:00:00Z', [going(ME, 'not_going')]),
  ]
  assert.equal(yearly(shows, 2026).personal.equalMonthRun, null, 'March has one attended show, not two')
  const withGoing = [...shows, show('2026-03-29T00:00:00Z')]
  assert.deepEqual(summary(yearly(withGoing, 2026).personal.equalMonthRun), [2, 3, month(2026, 0), 0])
  const upcoming = [...inMonth(2026, 1, 2), ...inMonth(2026, 2, 2), ...inMonth(2026, 4, 2), show('2026-09-05T00:00:00Z')]
  assert.equal(yearly(upcoming, 2026).personal.equalMonthRun, null, 'an upcoming Going show makes nothing')
  const otherMembers = [...inMonth(2026, 1, 2, [going(OTHER)]), ...inMonth(2026, 2, 2, [going(OTHER)]), ...inMonth(2026, 3, 2, [going(OTHER)])]
  assert.equal(yearly(otherMembers, 2026).personal.equalMonthRun, null, 'another member\'s attendance is not mine')
})

test('a year: the month in progress is left out until it finishes', () => {
  // NOW is June 15: June is still open.
  const shows = [...inMonth(2026, 4, 2), ...inMonth(2026, 5, 2), ...inMonth(2026, 6, 2)]
  assert.equal(yearly(shows, 2026).personal.equalMonthRun, null, 'April and May are two finished months')
  const longer = [...inMonth(2026, 3, 2), ...shows]
  assert.deepEqual(summary(yearly(longer, 2026).personal.equalMonthRun), [2, 3, month(2026, 2), 0])
  const later = yearly(shows, 2026, { now: new Date('2026-07-01T16:00:00Z') })
  assert.deepEqual(summary(later.personal.equalMonthRun), [2, 3, month(2026, 3), 0], 'once June has finished it counts')
})

test('a year: a year with no shows, one month, or a plain nonzero streak has no run', () => {
  assert.equal(yearly([], 2025).personal.equalMonthRun, null)
  assert.equal(yearly(inMonth(2025, 5, 4), 2025).personal.equalMonthRun, null)
  const rising = [...inMonth(2025, 1, 1), ...inMonth(2025, 2, 2), ...inMonth(2025, 3, 3), ...inMonth(2025, 4, 4)]
  assert.equal(yearly(rising, 2025).personal.equalMonthRun, null)
})

test('tied top months are not a run unless they are consecutive and at least three', () => {
  const tied = [...inMonth(2025, 1, 3), ...inMonth(2025, 5, 3), ...inMonth(2025, 9, 3)]
  const data = yearly(tied, 2025)
  assert.equal(data.personal.busiestMonth.tiedWith, 2)
  assert.equal(data.personal.equalMonthRun, null)
})

test('All time: a run may cross December and January, and is not limited to one year', () => {
  const shows = [...inMonth(2024, 11, 2), ...inMonth(2024, 12, 2), ...inMonth(2025, 1, 2), ...inMonth(2025, 2, 2)]
  const run = lifetime(shows).personal.equalMonthRun
  assert.deepEqual(summary(run), [2, 4, month(2024, 10), 0])
  assert.deepEqual([run.from, run.to], [{ year: 2024, monthIndex: 10 }, { year: 2025, monthIndex: 1 }])
  assert.equal(describeEqualMonthRun(run, true).range, 'Nov 2024 to Feb 2025')
  // Each annual Recap sees only its own year: 2024 has two months, 2025 has two, so neither has the run.
  assert.equal(yearly(shows.filter((s) => s.date_time.startsWith('2024')), 2024).personal.equalMonthRun, null)
  assert.equal(yearly(shows.filter((s) => s.date_time.startsWith('2025')), 2025).personal.equalMonthRun, null)
})

test('All time: the longest run wins, the earliest on a tie, and the month in progress is left out', () => {
  const shows = [...inMonth(2023, 3, 1), ...inMonth(2023, 4, 1), ...inMonth(2023, 5, 1), ...inMonth(2024, 7, 2), ...inMonth(2024, 8, 2), ...inMonth(2024, 9, 2), ...inMonth(2024, 10, 2)]
  assert.deepEqual(summary(lifetime(shows).personal.equalMonthRun), [2, 4, month(2024, 6), 1])
  const open = [...inMonth(2026, 3, 2), ...inMonth(2026, 4, 2), ...inMonth(2026, 5, 2), ...inMonth(2026, 6, 2)]
  assert.deepEqual(summary(lifetime(open).personal.equalMonthRun), [2, 3, month(2026, 2), 0])
  assert.equal(lifetime([]).personal.equalMonthRun, null)
})

test('the community figures carry no run: it is a personal highlight', () => {
  const data = yearly([...inMonth(2025, 3, 2), ...inMonth(2025, 4, 2), ...inMonth(2025, 5, 2)], 2025)
  assert.ok(!('equalMonthRun' in data.community))
  assert.ok(!('equalMonthRun' in lifetime([]).community))
})

// ---- Wording, story, wrap-up and summary ---------------------------------------------------------------------------

test('wording: one show a month is singular; others are counted once and named', () => {
  const one = { months: 3, showsPerMonth: 1, from: { year: 2026, monthIndex: 0 }, to: { year: 2026, monthIndex: 2 }, otherRuns: 0 }
  assert.deepEqual(describeEqualMonthRun(one), {
    figure: '1 show a month', length: '3 months in a row', range: 'January to March', others: '', sentence: '1 show a month for 3 months, January to March',
  })
  assert.equal(describeEqualMonthRun({ ...one, otherRuns: 1 }).others, '1 other run')
  assert.equal(describeEqualMonthRun({ ...one, otherRuns: 4 }).others, '4 other runs')
})

const yearStory = () => {
  const shows = [...inMonth(2025, 3, 3), ...inMonth(2025, 4, 3), ...inMonth(2025, 5, 3), ...inMonth(2025, 8, 1)]
  return toStoryRecap(yearly(shows, 2025), { id: ME, displayName: 'Avery' }, [])
}

test('the yearly story names the run on the month chart and the wrap-up card, and the copied summary has a line for it', () => {
  const story = yearStory()
  assert.deepEqual(summary(story.equalMonthRun), [3, 3, month(2025, 2), 0])
  const slides = buildRecapSlides(story)
  assert.equal(slides.find((s) => s.id === 'monthly-trend').subtext, '3 shows a month from March to May')
  assert.deepEqual(slides.find((s) => s.id === 'outro').facts.find((f) => f.label === 'Steady months'), { label: 'Steady months', value: '3 a month for 3 months' })
  assert.match(formatRecapSummary(story), /Steady months: 3 shows a month for 3 months, March to May/)
  assert.ok(!slides.some((s) => s.id === 'steady-months'), 'a year keeps its slide count: the run lives on the chart and the wrap-up')
})

test('a story without a run has no mention of one', () => {
  const story = toStoryRecap(yearly(inMonth(2025, 3, 3), 2025), { id: ME, displayName: 'Avery' }, [])
  assert.equal(story.equalMonthRun, null)
  const slides = buildRecapSlides(story)
  assert.doesNotMatch(JSON.stringify(slides), /Steady months|a month from/)
  assert.doesNotMatch(formatRecapSummary(story), /Steady months/)
  assert.doesNotMatch(getMonthlyChartCopy([3, 0, 0, 0], 'March').subtext, /a month/, 'the chart keeps its own wording')
  assert.equal(getMonthlyChartCopy([3, 3, 3, 0], 'March', [], '3 shows a month from March to May').subtext, '3 shows a month from March to May')
})

test('the All time story has a Steady months slide after the busiest month, years on the dates, and a wrap-up fact', () => {
  const shows = [...inMonth(2024, 11, 2), ...inMonth(2024, 12, 2), ...inMonth(2025, 1, 2), ...inMonth(2025, 2, 1)]
  const story = toStoryRecap(lifetime(shows), { id: ME, displayName: 'Avery' }, [])
  const slides = buildRecapSlides(story)
  const slide = slides.find((s) => s.id === 'steady-months')
  assert.ok(slide)
  assert.deepEqual([slide.title, slide.headline, slide.subtext], ['Steady months', '2 shows a month', '3 months in a row, Nov 2024 to Jan 2025.'])
  assert.match(slide.srText, /2 shows a month for 3 months, Nov 2024 to Jan 2025/)
  assert.deepEqual(slides.find((s) => s.id === 'outro').facts.find((f) => f.label === 'Steady months'), { label: 'Steady months', value: '2 a month for 3 months' })
  assert.match(formatRecapSummary(story), /Steady months: 2 shows a month for 3 months, Nov 2024 to Jan 2025/)
  const none = buildRecapSlides(toStoryRecap(lifetime(inMonth(2025, 3, 1)), { id: ME, displayName: 'Avery' }, []))
  assert.ok(!none.some((s) => s.id === 'steady-months'))
})

test('no private data: the story carries only counts and months, never a venue, a show or a badge for the run', () => {
  const story = yearStory()
  assert.deepEqual(Object.keys(story.equalMonthRun).sort(), ['from', 'months', 'otherRuns', 'showsPerMonth', 'to'])
  assert.doesNotMatch(JSON.stringify(buildRecapSlides(story).filter((s) => s.id === 'outro' || s.id === 'monthly-trend')), /\$|spend|expense/i)
})

// ---- Components ----------------------------------------------------------------------------------------------------

const html = (element) => renderToStaticMarkup(element)

test('the month chart names the run in its summary and marks only the months of the run', () => {
  const counts = [0, 0, 3, 3, 3, 0, 1, 0, 0, 0, 0, 0]
  const run = { months: 3, showsPerMonth: 3, from: { year: 2025, monthIndex: 2 }, to: { year: 2025, monthIndex: 4 }, otherRuns: 0 }
  const markup = html(createElement(RecapMonthChart, { id: 'c', counts, year: 2025, monthsCovered: 12, equalRun: run }))
  assert.match(markup, /3 shows a month, March to May/)
  assert.equal((markup.match(/data-run=""/g) ?? []).length, 3)
  for (const name of ['March', 'April', 'May']) assert.match(markup, new RegExp(`title="${name} 2025: 3 shows \\(steady run\\)"`))
  assert.doesNotMatch(markup, /title="June 2025: 1 show \(steady run\)"/)
  const plain = html(createElement(RecapMonthChart, { id: 'c', counts, year: 2025, monthsCovered: 12 }))
  assert.doesNotMatch(plain, /data-run|a month,/)
})

test('the yearly highlights show a Steady months tile only when there is a run', () => {
  const tab = (shows) => html(createElement(PersonalTab, { data: yearly(shows, 2025), hero: null, spending: null, badges: null }))
  const shows = [...inMonth(2025, 3, 3), ...inMonth(2025, 4, 3), ...inMonth(2025, 5, 3)]
  const markup = tab(shows)
  assert.match(markup, /Steady months/)
  assert.match(markup, /3 shows a month/)
  assert.match(markup, /March to May · 3 months in a row/)
  assert.match(markup, /data-run=""/, 'the chart marks the run')
  assert.doesNotMatch(tab(inMonth(2025, 3, 3)), /Steady months/)
})

test('the All time highlights show the run with its years, and the tile is absent without one', () => {
  const tab = (shows) => html(createElement(LifetimePersonalTab, {
    data: lifetime(shows), copied: false, awards: { state: 'ready', data: [] }, onRetryAwards() {}, spending: null,
    onPlay() {}, onCopy() {}, onDownload() {}, onPickYear() {}, onShows() {},
  }))
  const markup = tab([...inMonth(2024, 12, 2), ...inMonth(2025, 1, 2), ...inMonth(2025, 2, 2)])
  assert.match(markup, /Steady months/)
  assert.match(markup, /Dec 2024 to Feb 2025 · 3 months in a row/)
  assert.doesNotMatch(tab(inMonth(2025, 3, 2)), /Steady months/)
})
